using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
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

        if (request.CancelDueToSystemFault && targetStatus != ExamShiftWindow.Cancelled)
        {
            return Result<ExamShiftResponse>.Failure("BAD_REQUEST: Chế độ hủy do sự cố hệ thống chỉ áp dụng khi chuyển trạng thái sang 'cancelled'.");
        }

        if (targetStatus == ExamShiftWindow.Cancelled
            && request.CancelDueToSystemFault
            && (trimmedReason is null || trimmedReason.Length < 15))
        {
            return Result<ExamShiftResponse>.Failure(
                "UNPROCESSABLE: SYSTEM_FAULT_REASON_TOO_SHORT: Khi hủy phòng thi do sự cố hệ thống, bắt buộc nhập biên bản lý do kiểm toán tối thiểu 15 ký tự.");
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
                if (!(targetStatus == ExamShiftWindow.Cancelled && request.CancelDueToSystemFault))
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã kết thúc, không thể thay đổi trạng thái.");
                }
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
                if (plan.HasExposedAssignment(shift.Id))
                    return Result<ExamShiftResponse>.Failure(ExamSetAllocationPlan.ExposedPaperAssigned);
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
                if (oldStatus == ExamShiftWindow.InProgress)
                {
                    var end = TicketSectionClockHelper.AsUtc(shift.EndTime);
                    if (closedAtUtc >= end && closedAtUtc <= end.Add(ExamShiftWindow.SubmissionGracePeriod))
                        return Result<ExamShiftResponse>.Failure("CONFLICT: Hệ thống đang kết thúc ca thi.");

                    if (closedAtUtc < end)
                    {
                        // Attendance is inclusive at +10:00. A checked-in ticket still owns its exam time.
                        var pastAttendance = closedAtUtc > ExamShiftWindow.AttendanceClosesAtUtc(shift);
                        var unfinished = await context.StudentExamTickets.AsNoTracking().AnyAsync(t =>
                            t.ShiftId == shift.Id &&
                            (t.PendingAnswerCount > 0 ||
                             (t.Status != ExamTicketStatus.Submitted && t.Status != ExamTicketStatus.AiGraded
                              && t.Status != ExamTicketStatus.Audited && t.Status != ExamTicketStatus.Published
                              && !(pastAttendance && t.Status == ExamTicketStatus.Scheduled
                                   && t.CheckedInAt == default && t.ExamStartedAt == null && !t.IsLocked
                                   && t.SubmittedAt == null && t.LecturerAudit == null
                                   && !t.Submissions.Any(s => s.GradingStatus != "draft")))), ct);
                        if (unfinished)
                            return Result<ExamShiftResponse>.Failure(
                                "CONFLICT: Còn thí sinh có quyền làm bài hoặc bài chưa đồng bộ.");
                    }
                }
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
                            ct,
                            _clock);
                        if (semesterOpenError is not null)
                        {
                            return Result<ExamShiftResponse>.Failure(semesterOpenError);
                        }
                    }
                }

                if (request.CancelDueToSystemFault)
                {
                    return await CancelShiftDueToSystemFaultAsync(
                        request,
                        shift,
                        oldStatus,
                        oldIsExamPublished,
                        trimmedReason!,
                        ct);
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
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã có thí sinh điểm danh/đang thi, có ảnh xác minh, bài nộp, nhật ký giám sát, đơn phúc khảo hoặc vé đã khóa, không thể hủy thường. Nếu phòng gặp sự cố diện rộng, hãy dùng chức năng hủy phòng do sự cố hệ thống.");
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
                        demotedToScheduledCount = closeFinalization.Value.DemotedToScheduledCount,
                        forcedZeroUnstartedCount = closeFinalization.Value.ForcedZeroUnstartedCount
                    })
                    : JsonSerializer.Serialize(new { status = shift.Status, isExamPublished = shift.IsExamPublished, publishedAt = shift.PublishedAt }),
                CreatedAt = DateTime.UtcNow
            });

            await context.SaveChangesAsync(ct);

            return Result<ExamShiftResponse>.Success(await BuildShiftResponseAsync(shift, ct));
    }

    public const string SystemFaultCancelledAuditAction = "OFFICIAL_EXAM_SHIFT_CANCELLED_SYSTEM_FAULT";
    public const string ExposedExamSetAuditAction = "EXAM_SET_EXPOSED_ON_SYSTEM_FAULT_SHIFT";

    private async Task<Result<ExamShiftResponse>> CancelShiftDueToSystemFaultAsync(
        UpdateExamShiftStatusCommand request,
        RealExamSessionShift shift,
        string oldStatus,
        bool oldIsExamPublished,
        string trimmedReason,
        CancellationToken ct)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var shiftTickets = await context.StudentExamTickets
            .Include(t => t.LecturerAudit)
            .Where(t => t.ShiftId == shift.Id)
            .OrderBy(t => t.SeatNumber)
            .ThenBy(t => t.Id)
            .ToListAsync(ct);

        var shiftTicketIds = shiftTickets.Select(t => t.Id).ToList();

        if (shiftTickets.Any(t =>
                t.IsLocked
                || t.GradesPublishedAt.HasValue
                || t.Status == ExamTicketStatus.Published
                || t.LecturerAudit?.IsLocked == true))
        {
            return Result<ExamShiftResponse>.Failure(
                "LOCKED: SHIFT_HAS_LOCKED_OR_PUBLISHED_TICKETS: Phòng thi đã có vé khóa điểm một chiều hoặc đã công bố điểm, tuyệt đối không thể hủy.");
        }

        if (shiftTicketIds.Count > 0
            && await context.AppealRequests.AsNoTracking().AnyAsync(a => shiftTicketIds.Contains(a.TicketId), ct))
        {
            return Result<ExamShiftResponse>.Failure(
                "CONFLICT: SHIFT_HAS_APPEALS: Phòng thi đã phát sinh đơn phúc khảo, không thể hủy.");
        }

        var submissions = shiftTicketIds.Count == 0
            ? []
            : await context.ExamQuestionSubmissions
                .AsSplitQuery()
                .Include(s => s.RecordingTakes)
                .Include(s => s.GradingJob)
                .Include(s => s.PronunciationAssessment)
                .Include(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                .Where(s => shiftTicketIds.Contains(s.TicketId))
                .ToListAsync(ct);

        var incidents = shiftTicketIds.Count == 0
            ? []
            : await context.ExamRecoveryIncidents
                .Where(i => shiftTicketIds.Contains(i.TicketId))
                .ToListAsync(ct);

        var challenges = shiftTicketIds.Count == 0
            ? []
            : await context.KioskEmergencyExitChallenges
                .Where(c => shiftTicketIds.Contains(c.TicketId))
                .ToListAsync(ct);

        var antiCheatLogs = await context.ExamAntiCheatLogs
            .Where(l => l.ShiftId == shift.Id || (shiftTicketIds.Count > 0 && shiftTicketIds.Contains(l.TicketId)))
            .ToListAsync(ct);

        var slotStates = shiftTicketIds.Count == 0
            ? []
            : await context.TicketSlotStates
                .Where(s => shiftTicketIds.Contains(s.TicketId))
                .ToListAsync(ct);

        var sectionStates = shiftTicketIds.Count == 0
            ? []
            : await context.TicketSectionStates
                .Where(s => shiftTicketIds.Contains(s.TicketId))
                .ToListAsync(ct);

        var unlockedAudits = shiftTickets
            .Where(t => t.LecturerAudit is not null)
            .Select(t => t.LecturerAudit!)
            .ToList();
        var unlockedAuditIds = unlockedAudits.Select(a => a.Id).ToList();
        var auditDetails = unlockedAuditIds.Count == 0
            ? []
            : await context.LecturerAuditDetails
                .Where(d => unlockedAuditIds.Contains(d.AuditId))
                .ToListAsync(ct);

        var candidateR2Keys = submissions
            .Select(s => s.AudioObjectKey)
            .Concat(submissions.SelectMany(s => s.RecordingTakes).Select(rt => rt.ObjectKey))
            .Concat(shiftTickets.Select(t => t.AudioObjectKey))
            .Concat(shiftTickets.Select(t => t.CheckInPhotoObjectKey))
            .Where(k => !string.IsNullOrWhiteSpace(k))
            .Select(k => k!.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var existingQueuedKeys = candidateR2Keys.Count == 0
            ? new HashSet<string>(StringComparer.Ordinal)
            : (await context.PendingRecordingDeletions
                .AsNoTracking()
                .Where(p => candidateR2Keys.Contains(p.ObjectKey))
                .Select(p => p.ObjectKey)
                .ToListAsync(ct))
                .ToHashSet(StringComparer.Ordinal);

        var keysToEnqueue = candidateR2Keys
            .Where(k => !existingQueuedKeys.Contains(k))
            .ToList();

        foreach (var key in keysToEnqueue)
        {
            context.PendingRecordingDeletions.Add(new PendingRecordingDeletion
            {
                Id = Guid.NewGuid(),
                ObjectKey = key,
                DeleteAfterUtc = nowUtc
            });
        }

        var wasPaperExposed = oldIsExamPublished
            || shift.PublishedAt.HasValue
            || !string.Equals(oldStatus, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
            || submissions.Count > 0
            || shiftTickets.Any(t => t.Status != ExamTicketStatus.Scheduled || t.ExamStartedAt.HasValue || t.DeviceId != null);

        var assignedSessionSetIds = shiftTickets
            .Where(t => t.SessionSetId.HasValue)
            .Select(t => t.SessionSetId!.Value)
            .Distinct()
            .ToList();

        var sessionSetsById = assignedSessionSetIds.Count == 0
            ? new Dictionary<Guid, OfficialExamSessionSet>()
            : await context.OfficialExamSessionSets
                .Include(ss => ss.ExamSet)
                .Where(ss => assignedSessionSetIds.Contains(ss.Id))
                .ToDictionaryAsync(ss => ss.Id, ct);

        var exposedExamSetIds = wasPaperExposed
            ? sessionSetsById.Values.Select(ss => ss.ExamSetId).Distinct().ToList()
            : [];

        var correlationIds = submissions.Select(s => s.Id).Concat(shiftTicketIds).ToList();
        if (correlationIds.Count > 0)
        {
            var pendingDlqs = await context.DeadLetterQueues
                .Where(d => d.Status == "pending"
                    && d.CorrelationId.HasValue
                    && correlationIds.Contains(d.CorrelationId.Value))
                .ToListAsync(ct);

            foreach (var dlq in pendingDlqs)
            {
                dlq.Status = "abandoned";
                dlq.ResolvedByUserId = request.ActorUserId;
                dlq.ResolvedAt = nowUtc;
                dlq.ResolutionNotes = "Shift cancelled due to system fault.";
            }
        }

        var submissionsByTicketId = submissions.ToLookup(s => s.TicketId);
        var incidentsByTicketId = incidents.ToLookup(i => i.TicketId);
        var ticketsSnapshot = shiftTickets.Select(t => new
        {
            t.Id,
            t.StudentId,
            t.CandidateId,
            t.SeatNumber,
            t.Status,
            t.SessionSetId,
            ExamSetId = t.SessionSetId.HasValue && sessionSetsById.TryGetValue(t.SessionSetId.Value, out var ss) ? (Guid?)ss.ExamSetId : null,
            ExamSetCode = t.SessionSetId.HasValue && sessionSetsById.TryGetValue(t.SessionSetId.Value, out var ssCode) ? ssCode.ExamSet?.SetCode : null,
            t.ExamCode,
            t.DeviceId,
            t.ExamStartedAt,
            t.SubmittedAt,
            t.AudioObjectKey,
            t.CheckInPhotoObjectKey,
            Submissions = submissionsByTicketId[t.Id].Select(s => new
            {
                s.Id,
                s.ExamQuestionId,
                s.QuestionItemId,
                s.IsFollowUp,
                s.FollowUpIndex,
                s.AudioObjectKey,
                s.AudioHashSha256,
                s.TranscriptWhisper,
                s.WrittenAnswerText,
                s.AiScore,
                s.FinalScore,
                Takes = s.RecordingTakes.Select(rt => new { rt.TakeNumber, rt.ObjectKey }).ToList()
            }).ToList(),
            Incidents = incidentsByTicketId[t.Id].Select(i => new
            {
                i.Id,
                i.Kind,
                i.Status,
                i.CompensationSeconds,
                i.DetectedAt,
                i.ReportedAt,
                i.Reason
            }).ToList()
        }).ToList();

        // Delete follow-up submissions first, then parent submissions (preserving self-referencing FK & follow-up check constraint on PG16).
        var followUpSubmissions = submissions.Where(s => s.IsFollowUp).ToList();
        if (followUpSubmissions.Count > 0)
        {
            context.ExamQuestionSubmissions.RemoveRange(followUpSubmissions);
            await context.SaveChangesAsync(ct);
        }

        var parentSubmissions = submissions.Where(s => !s.IsFollowUp).ToList();
        if (parentSubmissions.Count > 0)
        {
            context.ExamQuestionSubmissions.RemoveRange(parentSubmissions);
            await context.SaveChangesAsync(ct);
        }

        if (auditDetails.Count > 0) context.LecturerAuditDetails.RemoveRange(auditDetails);
        if (unlockedAudits.Count > 0)
        {
            foreach (var ticket in shiftTickets)
            {
                ticket.LecturerAudit = null;
            }
            context.LecturerAudits.RemoveRange(unlockedAudits);
        }

        if (incidents.Count > 0) context.ExamRecoveryIncidents.RemoveRange(incidents);
        if (challenges.Count > 0) context.KioskEmergencyExitChallenges.RemoveRange(challenges);
        if (antiCheatLogs.Count > 0) context.ExamAntiCheatLogs.RemoveRange(antiCheatLogs);
        if (slotStates.Count > 0) context.TicketSlotStates.RemoveRange(slotStates);
        if (sectionStates.Count > 0) context.TicketSectionStates.RemoveRange(sectionStates);
        if (shiftTickets.Count > 0) context.StudentExamTickets.RemoveRange(shiftTickets);

        shift.Status = ExamShiftWindow.Cancelled;
        shift.IsExamPublished = false;
        shift.PublishedAt = null;
        shift.GradingFinalizedAt = null;

        var revokedSessionSetIds = new List<Guid>();
        var reopenedHandoverDemand = false;

        if (wasPaperExposed && shift.SessionId != Guid.Empty && exposedExamSetIds.Count > 0)
        {
            var existingExposedStrings = await context.AuditLogs
                .AsNoTracking()
                .Where(a => a.EntityName == "official_exam_sessions"
                    && a.EntityId == shift.SessionId
                    && a.Action == ExposedExamSetAuditAction)
                .Select(a => a.NewValues)
                .ToListAsync(ct);
            var alreadyLoggedExamSetIds = new HashSet<Guid>();
            foreach (var rawValue in existingExposedStrings)
            {
                if (Guid.TryParse(rawValue, out var parsedExamSetId) && parsedExamSetId != Guid.Empty)
                {
                    alreadyLoggedExamSetIds.Add(parsedExamSetId);
                }
            }

            foreach (var exposedExamSetId in exposedExamSetIds)
            {
                if (alreadyLoggedExamSetIds.Add(exposedExamSetId))
                {
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = request.ActorUserId,
                        Action = ExposedExamSetAuditAction,
                        EntityName = "official_exam_sessions",
                        EntityId = shift.SessionId,
                        NewValues = exposedExamSetId.ToString(),
                        CreatedAt = nowUtc
                    });
                }
            }

            var otherExposedTickets = await context.StudentExamTickets
                .Include(t => t.Shift)
                .Include(t => t.SessionSet)
                .Where(t => t.ShiftId != shift.Id
                    && t.Shift.SessionId == shift.SessionId
                    && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled
                    && t.SessionSetId.HasValue
                    && exposedExamSetIds.Contains(t.SessionSet!.ExamSetId))
                .ToListAsync(ct);

            var sessionSetIdsStillUsedByOpenedShifts = new HashSet<Guid>();
            foreach (var otherTicket in otherExposedTickets)
            {
                var otherShift = otherTicket.Shift;
                var isOtherShiftStillPreOpen = !otherShift.IsExamPublished
                    && !otherShift.PublishedAt.HasValue
                    && string.Equals(otherShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase);
                if (isOtherShiftStillPreOpen)
                {
                    otherTicket.SessionSetId = null;
                    otherTicket.SessionSet = null;
                    otherTicket.ClearExamCodeForUnassignedPaper();
                }
                else if (otherTicket.SessionSetId.HasValue)
                {
                    sessionSetIdsStillUsedByOpenedShifts.Add(otherTicket.SessionSetId.Value);
                }
            }

            var sessionSetsForExposedPapers = await context.OfficialExamSessionSets
                .Where(ss => ss.SessionId == shift.SessionId
                    && ss.RevokedAt == null
                    && exposedExamSetIds.Contains(ss.ExamSetId))
                .ToListAsync(ct);

            foreach (var ss in sessionSetsForExposedPapers)
            {
                if (!sessionSetIdsStillUsedByOpenedShifts.Contains(ss.Id))
                {
                    var revokeTimestamp = nowUtc < ss.HandedOverAt ? ss.HandedOverAt : nowUtc;
                    ss.RevokedAt = revokeTimestamp;
                    ss.RevokedBy = request.ActorUserId;
                    ss.RevokeReason = $"Thu hồi tự động do hủy phòng thi '{shift.RoomLab}' vì sự cố hệ thống: {trimmedReason}";
                    revokedSessionSetIds.Add(ss.Id);
                }
            }

            var trackedSession = await context.OfficialExamSessions
                .Include(s => s.Course)
                    .ThenInclude(c => c.AcademicProgram)
                .FirstOrDefaultAsync(s => s.Id == shift.SessionId, ct);

            if (trackedSession is not null && trackedSession.RequiredSetCount.HasValue)
            {
                var revokedSet = revokedSessionSetIds.ToHashSet();
                var activeDeliveredAfterRevoke = await context.OfficialExamSessionSets
                    .AsNoTracking()
                    .CountAsync(ss => ss.SessionId == shift.SessionId
                        && ss.RevokedAt == null
                        && !revokedSet.Contains(ss.Id)
                        && !exposedExamSetIds.Contains(ss.ExamSetId), ct);

                if (activeDeliveredAfterRevoke < trackedSession.RequiredSetCount.Value && trackedSession.HandedOverAt.HasValue)
                {
                    trackedSession.HandedOverAt = null;
                    trackedSession.HandedOverBy = null;
                    reopenedHandoverDemand = true;

                    var departmentHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(trackedSession.Course);
                    if (departmentHeadId.HasValue
                        && departmentHeadId.Value != request.ActorUserId
                        && await context.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, ct))
                    {
                        var missingSets = trackedSession.RequiredSetCount.Value - activeDeliveredAfterRevoke;
                        context.Notifications.Add(WorkflowNotificationFactory.Create(
                            departmentHeadId.Value,
                            WorkflowNotificationTypes.ExamPreparationRequested,
                            $"Cần bàn giao bổ sung {missingSets} bộ đề {trackedSession.Course.Code}",
                            $"Phòng thi '{shift.RoomLab}' ({trackedSession.Title}) bị hủy do sự cố hệ thống nên bộ đề cũ đã khóa chống lộ. Vui lòng bàn giao bổ sung {missingSets} bộ đề mới cho ca thi lại.",
                            "official_exam_session",
                            trackedSession.Id,
                            new Dictionary<string, string?>
                            {
                                ["sessionId"] = trackedSession.Id.ToString(),
                                ["courseCode"] = trackedSession.Course.Code
                            }));
                    }
                }
            }
        }

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = SystemFaultCancelledAuditAction,
            EntityName = nameof(RealExamSessionShift),
            EntityId = shift.Id,
            OldValues = JsonSerializer.Serialize(new
            {
                status = oldStatus,
                isExamPublished = oldIsExamPublished,
                ticketCount = shiftTickets.Count
            }),
            NewValues = JsonSerializer.Serialize(new
            {
                status = shift.Status,
                cancelDueToSystemFault = true,
                reason = trimmedReason,
                wasPaperExposed,
                exposedExamSetIds,
                revokedSessionSetIds,
                reopenedHandoverDemand,
                returnedCandidateCount = shiftTickets.Count,
                queuedR2DeletionCount = keysToEnqueue.Count,
                orphanedR2Keys = candidateR2Keys,
                tickets = ticketsSnapshot
            }),
            CreatedAt = nowUtc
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
                GradesPublishedAt = g.Where(t => t.GradesPublishedAt != null).Max(t => t.GradesPublishedAt)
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
            ExtendedEndTime: shift.EndTime);
    }
}
