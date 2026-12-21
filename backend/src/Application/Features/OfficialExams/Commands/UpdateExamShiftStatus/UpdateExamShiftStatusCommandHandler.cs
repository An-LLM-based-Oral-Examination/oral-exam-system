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

public sealed class UpdateExamShiftStatusCommandHandler(IApplicationDbContext context)
    : IRequestHandler<UpdateExamShiftStatusCommand, Result<ExamShiftResponse>>
{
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

        return await context.ExecuteShiftMutationAsync(request.ShiftId, true, async ct =>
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
                    var sessionStatus = await context.OfficialExamSessions
                        .AsNoTracking()
                        .Where(s => s.Id == shift.SessionId)
                        .Select(s => s.Status)
                        .FirstOrDefaultAsync(ct);

                    if (string.Equals(sessionStatus, "concluded", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<ExamShiftResponse>.Failure(
                            "CONFLICT: Kỳ thi đã kết thúc hoặc đã hủy, không thể bắt đầu ca thi.");
                    }
                }

                var openAtUtc = DateTime.UtcNow;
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
                        u => u.Id == shift.ProctorUserId.Value && u.IsActive && u.Role == UserRole.Proctor,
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

                // Khởi tạo đồng hồ 2 tầng (Section → Slot) theo lô (batch-load chống N+1) chỉ cho các vé đã check-in thiết bị Kiosk sớm tại Lobby trước khi ca mở.
                // Không chạy đồng hồ cho vé mới chỉ được Giám thị điểm danh vật lý (DeviceId == null).
                var alreadyCheckedInTickets = await context.StudentExamTickets
                    .Where(t => t.ShiftId == shift.Id
                        && t.Status == ExamTicketStatus.InProgress
                        && t.DeviceId != null
                        && t.DeviceId != string.Empty
                        && !t.IsLocked
                        && t.SessionSetId.HasValue
                        && !t.SectionStates.Any())
                    .ToListAsync(ct);

                if (alreadyCheckedInTickets.Count > 0)
                {
                    var shiftEndUtc = shift.EndTime != default
                        ? TicketSectionClockHelper.AsUtc(shift.EndTime)
                        : openAtUtc.AddMinutes(60);

                    var distinctSessionSetIds = alreadyCheckedInTickets
                        .Select(t => t.SessionSetId!.Value)
                        .Distinct()
                        .ToList();

                    var sessionSetsById = await context.OfficialExamSessionSets
                        .AsNoTracking()
                        .Include(ss => ss.Structure)
                            .ThenInclude(st => st.Sections)
                                .ThenInclude(sec => sec.Slots)
                        .AsSplitQuery()
                        .Where(ss => distinctSessionSetIds.Contains(ss.Id))
                        .ToDictionaryAsync(ss => ss.Id, ct);

                    var checkedInTicketIds = alreadyCheckedInTickets.Select(t => t.Id).ToList();
                    var existingSlotStatesByTicket = (await context.TicketSlotStates
                        .Where(s => checkedInTicketIds.Contains(s.TicketId))
                        .OrderBy(s => s.SlotOrderInSection)
                        .ToListAsync(ct))
                        .GroupBy(s => s.TicketId)
                        .ToDictionary(g => g.Key, g => g.ToList());

                    foreach (var checkedInTicket in alreadyCheckedInTickets)
                    {
                        sessionSetsById.TryGetValue(checkedInTicket.SessionSetId!.Value, out var sessionSet);
                        var orderedSections = sessionSet?.Structure?.Sections
                            ?.OrderBy(s => s.OrderIndex)
                            .ToList() ?? [];

                        var totalDurationMinutes = orderedSections.Count > 0
                            ? orderedSections.Sum(s => s.DurationMinutes)
                            : (sessionSet?.Structure?.DurationMinutes > 0 ? sessionSet.Structure.DurationMinutes : 0);

                        checkedInTicket.ExamStartedAt ??= openAtUtc;
                        if (!checkedInTicket.ExamDeadlineUtc.HasValue)
                        {
                            checkedInTicket.ExamDeadlineUtc = totalDurationMinutes > 0
                                ? TicketSectionClockHelper.MinUtc(
                                    TicketSectionClockHelper.AsUtc(checkedInTicket.ExamStartedAt.Value).AddMinutes(totalDurationMinutes),
                                    shiftEndUtc)
                                : shiftEndUtc;
                        }

                        var effectiveExamDeadline = TicketSectionClockHelper.MinUtc(checkedInTicket.ExamDeadlineUtc.Value, shiftEndUtc);
                        var effectiveExamDeadlineWithGrace = effectiveExamDeadline.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds);

                        if (openAtUtc > effectiveExamDeadlineWithGrace)
                        {
                            await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                                context,
                                checkedInTicket,
                                shift,
                                openAtUtc,
                                ct);
                            continue;
                        }

                        if (orderedSections.Count == 0)
                        {
                            continue;
                        }

                        var newSectionStates = new List<TicketSectionState>(orderedSections.Count);
                        for (var i = 0; i < orderedSections.Count; i++)
                        {
                            var section = orderedSections[i];
                            var allocatedSeconds = Math.Max(60, section.DurationMinutes * 60);
                            var state = new TicketSectionState
                            {
                                Id = Guid.NewGuid(),
                                TicketId = checkedInTicket.Id,
                                SectionId = section.Id,
                                SectionOrderIndex = section.OrderIndex,
                                AllocatedSeconds = allocatedSeconds,
                                CarryOverSeconds = 0,
                                UnusedSecondsCarriedOut = 0
                            };

                            if (i == 0)
                            {
                                var sectionDeadline = TicketSectionClockHelper.MinUtc(
                                    openAtUtc.AddSeconds(allocatedSeconds),
                                    effectiveExamDeadline);
                                if (sectionDeadline < openAtUtc)
                                {
                                    sectionDeadline = openAtUtc;
                                }

                                state.Status = TicketSectionStatus.InProgress;
                                state.StartedAt = openAtUtc;
                                state.DeadlineUtc = sectionDeadline;
                            }
                            else
                            {
                                state.Status = TicketSectionStatus.NotStarted;
                            }

                            context.TicketSectionStates.Add(state);
                            newSectionStates.Add(state);
                        }

                        var ticketSlotStates = existingSlotStatesByTicket.TryGetValue(checkedInTicket.Id, out var existingSlots)
                            ? existingSlots
                            : new List<TicketSlotState>();

                        TicketSlotClockHelper.EnsureSlotStatesForSections(
                            checkedInTicket.Id,
                            newSectionStates,
                            orderedSections,
                            ticketSlotStates,
                            openAtUtc,
                            slotState => context.TicketSlotStates.Add(slotState),
                            initializingTicket: true);
                    }
                }
            }
            else if (targetStatus == ExamShiftWindow.Completed)
            {
                if (oldStatus is not (ExamShiftWindow.InProgress or ExamShiftWindow.Completed))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Ca thi phải đang diễn ra trước khi kết thúc.");
                }

                if (await RecoveryGate.BlocksClose(context, shift.Id, ct))
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Còn vé đang đồng bộ, chưa nộp xong hoặc có sự cố chưa xử lý. Kiểm tra danh sách nhận bài trước khi đóng ca.");
                var closedAtUtc = DateTime.UtcNow;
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

                var scheduledTickets = await shiftTicketsQuery.ToListAsync(ct);
                if (scheduledTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(scheduledTickets);
                }

                shift.Status = ExamShiftWindow.Cancelled;
                shift.IsExamPublished = false;
                shift.PublishedAt = null;
                context.AuditLogs.Add(new AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "OFFICIAL_EXAM_SHIFT_STATUS_UPDATED",
                    EntityName = nameof(RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(new { status = oldStatus, isExamPublished = oldIsExamPublished }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        status = shift.Status,
                        isExamPublished = shift.IsExamPublished,
                        publishedAt = shift.PublishedAt,
                        revokedTicketCount = scheduledTickets.Count,
                        revokedTicketIds = scheduledTickets.Select(t => t.Id).ToArray()
                    }),
                    CreatedAt = DateTime.UtcNow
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
        }, cancellationToken);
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
