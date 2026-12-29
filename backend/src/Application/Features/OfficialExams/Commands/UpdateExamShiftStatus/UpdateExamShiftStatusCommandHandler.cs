using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;

public sealed class UpdateExamShiftStatusCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<UpdateExamShiftStatusCommand, Result<ExamShiftResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ExamShiftResponse>> Handle(
        UpdateExamShiftStatusCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorRole is not null
            && !string.Equals(request.ActorRole, UserRole.ExaminationOfficer, StringComparison.Ordinal))
        {
            return Result<ExamShiftResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<ExamShiftResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<ExamShiftResponse>.Failure("Mã ca thi không được để trống.");
        }

        var targetStatus = request.Status?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(targetStatus))
        {
            return Result<ExamShiftResponse>.Failure("Trạng thái ca thi không được để trống.");
        }

        if (targetStatus is not (ExamShiftWindow.Scheduled or ExamShiftWindow.InProgress or ExamShiftWindow.Completed or ExamShiftWindow.Cancelled))
        {
            return Result<ExamShiftResponse>.Failure("BAD_REQUEST: Trạng thái ca thi yêu cầu không hợp lệ.");
        }

        var trimmedReason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        if (trimmedReason is { Length: > 500 })
        {
            return Result<ExamShiftResponse>.Failure("VALIDATION: Lý do cập nhật trạng thái ca thi không được vượt quá 500 ký tự.");
        }

        if (targetStatus == ExamShiftWindow.Cancelled && string.IsNullOrWhiteSpace(trimmedReason))
        {
            return Result<ExamShiftResponse>.Failure("VALIDATION: Vui lòng nhập lý do hủy phòng thi để lưu vết kiểm toán.");
        }

        if (targetStatus == ExamShiftWindow.Cancelled)
        {
            var cancelSessionId = await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == request.ShiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(cancellationToken);

            if (cancelSessionId.HasValue && cancelSessionId.Value != Guid.Empty)
            {
                return await context.ExecuteOfficialSessionAllocationAsync(
                    cancelSessionId.Value,
                    sessionCt => context.ExecuteShiftMutationAsync(
                        request.ShiftId,
                        true,
                        ct => UpdateShiftStatusLockedAsync(request, targetStatus, trimmedReason, ct),
                        sessionCt),
                    cancellationToken);
            }
        }

        return await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            true,
            ct => UpdateShiftStatusLockedAsync(request, targetStatus, trimmedReason, ct),
            cancellationToken);
    }

    private async Task<Result<ExamShiftResponse>> UpdateShiftStatusLockedAsync(
        UpdateExamShiftStatusCommand request,
        string targetStatus,
        string? trimmedReason,
        CancellationToken ct)
    {
            var shift = await context.RealExamSessionShifts
                .Include(s => s.ProctorUser)
                .Include(s => s.ExaminerUser)
                .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

            if (shift is null)
            {
                return Result<ExamShiftResponse>.Failure(OfficialExamErrors.ShiftNotFound);
            }

            var oldStatus = shift.Status?.Trim().ToLowerInvariant() ?? ExamShiftWindow.Scheduled;
            var oldIsExamPublished = shift.IsExamPublished;
            ShiftCloseFinalizationResult? closeFinalization = null;

            if (string.Equals(oldStatus, targetStatus, StringComparison.OrdinalIgnoreCase))
            {
                var hasStaleActiveTickets = targetStatus == ExamShiftWindow.Completed
                    && await context.StudentExamTickets.AsNoTracking().AnyAsync(
                        ticket => ticket.ShiftId == shift.Id
                            && ticket.Status == ExamTicketStatus.InProgress, ct);
                if (!hasStaleActiveTickets)
                {
                    return Result<ExamShiftResponse>.Success(await BuildShiftResponseAsync(shift, ct));
                }
            }

            if (oldStatus == ExamShiftWindow.Completed && targetStatus != ExamShiftWindow.Completed)
            {
                return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã kết thúc, không thể thay đổi trạng thái.");
            }

            if (oldStatus == ExamShiftWindow.Cancelled)
            {
                return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã bị hủy, không thể thay đổi trạng thái.");
            }

            if (targetStatus == ExamShiftWindow.InProgress)
            {
                if (oldStatus != ExamShiftWindow.Scheduled)
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Chỉ có thể bắt đầu ca thi đang ở trạng thái Đã lên lịch.");
                }

                if (shift.SessionId != Guid.Empty)
                {
                    var sessionInfo = await context.OfficialExamSessions
                        .AsNoTracking()
                        .Where(s => s.Id == shift.SessionId)
                        .Select(s => new { s.Status, s.SemesterId, s.CourseId })
                        .FirstOrDefaultAsync(ct);

                    if (sessionInfo is not null)
                    {
                        if (string.Equals(sessionInfo.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(sessionInfo.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            return Result<ExamShiftResponse>.Failure(
                                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể bắt đầu ca thi.");
                        }

                        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                            context,
                            sessionInfo.SemesterId,
                            sessionInfo.CourseId,
                            ct);
                        if (semesterOpenError is not null)
                        {
                            return Result<ExamShiftResponse>.Failure(semesterOpenError);
                        }
                    }
                }

                var openAtUtc = _clock.GetUtcNow().UtcDateTime;
                if (shift.EndTime != default && openAtUtc >= TicketSectionClockHelper.AsUtc(shift.EndTime))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Ca thi đã quá giờ kết thúc dự kiến nên không thể bắt đầu. Vui lòng cập nhật lại khung giờ ca thi ở Bước 2.");
                }

                var ticketCount = await context.StudentExamTickets
                    .AsNoTracking()
                    .CountAsync(t => t.ShiftId == shift.Id, ct);

                if (ticketCount == 0)
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi chưa có thí sinh nào được phân bổ vé. Không thể mở ca thi khi có 0 sinh viên.");
                }

                var hasUnassignedTicket = await context.StudentExamTickets
                    .AsNoTracking()
                    .AnyAsync(t => t.ShiftId == shift.Id && t.SessionSetId == null, ct);

                if (hasUnassignedTicket)
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Còn thí sinh chưa được phân bổ bộ đề thi. Vui lòng chạy phát đề trước khi mở ca thi.");
                }

                var plan = await ExamSetAllocationPlan.LoadAsync(context, shift.SessionId, ct);
                if (!plan.IsValid)
                    return Result<ExamShiftResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);

                var maxBlueprintDuration = await context.StudentExamTickets
                    .AsNoTracking()
                    .Where(t => t.ShiftId == shift.Id && t.SessionSetId.HasValue)
                    .Select(t => (int?)t.SessionSet!.Structure.DurationMinutes)
                    .MaxAsync(ct);
                var shiftDurationMinutes = (shift.EndTime - shift.StartTime).TotalMinutes;
                if (maxBlueprintDuration.HasValue
                    && maxBlueprintDuration.Value > 0
                    && shiftDurationMinutes < maxBlueprintDuration.Value)
                {
                    return Result<ExamShiftResponse>.Failure(
                        $"UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) ngắn hơn thời lượng Khung đề thi ({maxBlueprintDuration.Value} phút).");
                }

                if (shift.StartTime != default
                    && openAtUtc < TicketSectionClockHelper.AsUtc(shift.StartTime).AddMinutes(-30))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Chỉ có thể bắt đầu ca thi trước giờ dự kiến tối đa 30 phút.");
                }

                if (!shift.ProctorUserId.HasValue || !shift.ExaminerUserId.HasValue)
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Ca thi phải được phân công đầy đủ Giám thị và Giám khảo trước khi bắt đầu.");
                }

                var proctorActive = await context.Users
                    .AsNoTracking()
                    .AnyAsync(
                        u => u.Id == shift.ProctorUserId.Value
                            && u.IsActive
                            && (u.Role == UserRole.Proctor || u.Role == UserRole.Lecturer),
                        ct);
                if (!proctorActive)
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Giám thị được phân công cho ca thi không hợp lệ hoặc đã ngừng hoạt động. Vui lòng phân công lại trước khi bắt đầu.");
                }

                var examinerActive = await context.Users
                    .AsNoTracking()
                    .AnyAsync(
                        u => u.Id == shift.ExaminerUserId.Value && u.IsActive && u.Role == UserRole.Lecturer,
                        ct);
                if (!examinerActive)
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Giám khảo được phân công cho ca thi không hợp lệ hoặc đã ngừng hoạt động. Vui lòng phân công lại trước khi bắt đầu.");
                }

                shift.IsExamPublished = true;
                shift.PublishedAt ??= openAtUtc;
                shift.Status = ExamShiftWindow.InProgress;
            }
            else if (targetStatus == ExamShiftWindow.Completed)
            {
                if (oldStatus is not (ExamShiftWindow.InProgress or ExamShiftWindow.Completed))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Ca thi phải đang diễn ra trước khi kết thúc.");
                }

                var closedAtUtc = _clock.GetUtcNow().UtcDateTime;
                if (await RecoveryGate.BlocksClose(context, shift.Id, ct, closedAtUtc))
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Còn vé đang đồng bộ, chưa nộp xong hoặc có sự cố chưa xử lý. Kiểm tra danh sách nhận bài trước khi đóng ca.");
                closeFinalization = await OfficialExamShiftCloseHelper.FinalizeInProgressTicketsAsync(
                    context,
                    shift.Id,
                    request.ActorUserId,
                    closedAtUtc,
                    ct);

                shift.Status = ExamShiftWindow.Completed;
            }
            else if (targetStatus == ExamShiftWindow.Cancelled)
            {
                if (shift.SessionId != Guid.Empty)
                {
                    var sessionInfo = await context.OfficialExamSessions
                        .AsNoTracking()
                        .Where(s => s.Id == shift.SessionId)
                        .Select(s => new { s.Status, s.SemesterId, s.CourseId })
                        .FirstOrDefaultAsync(ct);

                    if (sessionInfo is not null)
                    {
                        if (string.Equals(sessionInfo.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(sessionInfo.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            return Result<ExamShiftResponse>.Failure(
                                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể hủy ca thi.");
                        }

                        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                            context,
                            sessionInfo.SemesterId,
                            sessionInfo.CourseId,
                            ct);
                        if (semesterOpenError is not null)
                        {
                            return Result<ExamShiftResponse>.Failure(semesterOpenError);
                        }
                    }
                }

                var shiftTicketsQuery = context.StudentExamTickets.Where(t => t.ShiftId == shift.Id);
                var hasProtectedActivity = await ShiftMutationGuard.HasProtectedTicketActivityAsync(
                    context, shiftTicketsQuery, ct);

                var hasSubmissions = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .AnyAsync(sub => shiftTicketsQuery.Any(t => t.Id == sub.TicketId), ct);

                var hasAntiCheatLogs = await context.ExamAntiCheatLogs
                    .AsNoTracking()
                    .AnyAsync(log => log.ShiftId == shift.Id || shiftTicketsQuery.Any(t => t.Id == log.TicketId), ct);

                var hasAppeals = await context.AppealRequests
                    .AsNoTracking()
                    .AnyAsync(a => shiftTicketsQuery.Any(t => t.Id == a.TicketId), ct);

                if (hasProtectedActivity || hasSubmissions || hasAntiCheatLogs || hasAppeals)
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã có thí sinh điểm danh/đang thi, có ảnh xác minh, bài nộp, nhật ký giám sát, đơn phúc khảo hoặc vé đã khóa, không thể hủy.");
                }

                if (await ShiftMutationGuard.HasMakeupAuditHistoryAsync(context, shiftTicketsQuery, ct))
                {
                    return Result<ExamShiftResponse>.Failure(ShiftMutationGuard.MakeupAuditDeleteBlockedError);
                }

                var scheduledTickets = await shiftTicketsQuery.ToListAsync(ct);
                if (scheduledTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(scheduledTickets);
                }

                shift.Status = ExamShiftWindow.Cancelled;
                shift.IsExamPublished = false;
                shift.PublishedAt = null;

                int? previousRequiredSetCount = null;
                int? updatedRequiredSetCount = null;
                if (shift.SessionId != Guid.Empty)
                {
                    var trackedSession = await context.OfficialExamSessions
                        .FirstOrDefaultAsync(s => s.Id == shift.SessionId, ct);
                    if (trackedSession is not null
                        && trackedSession.RequiredSetCount is int requiredCount
                        && trackedSession.ExamDistributionMode == ExamDistributionModes.SharedPerShift)
                    {
                        var hasActiveHandover = trackedSession.HandedOverAt.HasValue
                            || await context.OfficialExamSessionSets.AsNoTracking()
                                .AnyAsync(x => x.SessionId == shift.SessionId && x.RevokedAt == null, ct);
                        if (!hasActiveHandover)
                        {
                            var remainingRooms = await ExamPaperRules.ActiveRooms(context, [shift.SessionId])
                                .Where(r => r.ShiftId != shift.Id)
                                .ToListAsync(ct);
                            var remainingSlots = remainingRooms
                                .GroupBy(r => (r.OriginalStart, r.OriginalEnd))
                                .Count();
                            if (remainingSlots >= 1 && requiredCount > remainingSlots)
                            {
                                previousRequiredSetCount = requiredCount;
                                trackedSession.RequiredSetCount = remainingSlots;
                                updatedRequiredSetCount = remainingSlots;
                            }
                        }
                    }
                }

                context.AuditLogs.Add(new AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "OFFICIAL_EXAM_SHIFT_STATUS_UPDATED",
                    EntityName = nameof(RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(new
                    {
                        status = oldStatus,
                        isExamPublished = oldIsExamPublished,
                        previousRequiredSetCount
                    }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        status = shift.Status,
                        isExamPublished = shift.IsExamPublished,
                        publishedAt = shift.PublishedAt,
                        reason = trimmedReason,
                        revokedTicketCount = scheduledTickets.Count,
                        revokedTicketIds = scheduledTickets.Select(t => t.Id).ToArray(),
                        updatedRequiredSetCount
                    }),
                    CreatedAt = _clock.GetUtcNow().UtcDateTime
                });

                await context.SaveChangesAsync(ct);

                return Result<ExamShiftResponse>.Success(await BuildShiftResponseAsync(shift, ct));
            }
            else if (targetStatus == ExamShiftWindow.Scheduled)
            {
                return Result<ExamShiftResponse>.Failure("CONFLICT: Không thể chuyển ngược ca thi về trạng thái Đã lên lịch.");
            }

            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "OFFICIAL_EXAM_SHIFT_STATUS_UPDATED",
                EntityName = nameof(RealExamSessionShift),
                EntityId = shift.Id,
                OldValues = JsonSerializer.Serialize(new { status = oldStatus, isExamPublished = oldIsExamPublished }),
                NewValues = closeFinalization.HasValue
                    ? JsonSerializer.Serialize(new
                    {
                        status = shift.Status,
                        isExamPublished = shift.IsExamPublished,
                        publishedAt = shift.PublishedAt,
                        autoSubmittedCount = closeFinalization.Value.AutoSubmittedCount,
                        demotedToScheduledCount = closeFinalization.Value.DemotedToScheduledCount
                    })
                    : JsonSerializer.Serialize(new { status = shift.Status, isExamPublished = shift.IsExamPublished, publishedAt = shift.PublishedAt }),
                CreatedAt = DateTime.UtcNow
            });

            await context.SaveChangesAsync(ct);

            return Result<ExamShiftResponse>.Success(await BuildShiftResponseAsync(shift, ct));
    }

    private async Task<ExamShiftResponse> BuildShiftResponseAsync(RealExamSessionShift shift, CancellationToken ct)
    {
        var ticketStats = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id)
            .GroupBy(_ => 1)
            .Select(g => new
            {
                AssignedTicketsCount = g.Count(),
                IsGradesPublished = g.Any(t => t.Status == ExamTicketStatus.Published),
                GradesPublishedAt = g.Where(t => t.GradesPublishedAt != null).Max(t => t.GradesPublishedAt),
                MaxCompensatedDeadline = g.Where(t => t.CompensatedSeconds > 0 && t.ExamDeadlineUtc != null).Max(t => t.ExamDeadlineUtc)
            })
            .FirstOrDefaultAsync(ct);

        var assignedTicketsCount = ticketStats?.AssignedTicketsCount ?? 0;
        var isGradesPublished = ticketStats?.IsGradesPublished ?? false;
        var gradesPublishedAt = ticketStats?.GradesPublishedAt;
        var remainingSeats = Math.Max(0, shift.MaxSeats - assignedTicketsCount);
        var attemptTypeRaw = shift.Session?.ExamAttemptType;
        if (string.IsNullOrWhiteSpace(attemptTypeRaw))
        {
            attemptTypeRaw = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == shift.SessionId)
                .Select(s => s.ExamAttemptType)
                .FirstOrDefaultAsync(ct);
        }

        var attemptType = string.IsNullOrWhiteSpace(attemptTypeRaw)
            ? OfficialExamAttemptType.FinalExam
            : attemptTypeRaw;

        return new ExamShiftResponse(
            shift.Id,
            shift.SessionId,
            shift.ShiftName,
            shift.RoomLab,
            shift.StartTime,
            shift.EndTime,
            shift.ProctorUserId,
            shift.Status,
            shift.ExaminerUserId,
            shift.ExaminerUser?.FullName,
            shift.ProctorUser?.FullName,
            shift.MaxSeats,
            shift.IsExamPublished,
            isGradesPublished,
            gradesPublishedAt,
            shift.CertificateHash,
            attemptType,
            assignedTicketsCount,
            remainingSeats,
            shift.CheckInPhotoPolicy,
            shift.AllowMultipleDisplays,
            shift.EnforceUniqueDevice,
            shift.EnableKeyboardLockdown,
            shift.PolicyVersion,
            shift.EnableFocusMonitoring,
            GradingFinalizedAt: shift.GradingFinalizedAt,
            OriginalStartTime: shift.OriginalStartTime,
            OriginalEndTime: shift.OriginalEndTime,
            ExtendedEndTime: ticketStats?.MaxCompensatedDeadline is DateTime maxDeadline && maxDeadline > shift.EndTime
                ? maxDeadline
                : shift.EndTime);
    }
}
