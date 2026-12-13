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
            return Result<ExamShiftResponse>.Failure($"BAD_REQUEST: Trạng thái ca thi '{request.Status}' không hợp lệ. Chỉ chấp nhận: scheduled, in_progress, completed, cancelled.");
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
                return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã hoàn thành (completed), không thể chuyển đổi trạng thái.");
            }

            if (oldStatus == ExamShiftWindow.Cancelled)
            {
                return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã bị hủy (cancelled), không thể chuyển đổi trạng thái.");
            }

            if (targetStatus == ExamShiftWindow.InProgress)
            {
                if (oldStatus != ExamShiftWindow.Scheduled)
                {
                    return Result<ExamShiftResponse>.Failure($"CONFLICT: Không thể chuyển ca thi từ trạng thái '{oldStatus}' sang '{ExamShiftWindow.InProgress}'.");
                }

                var openAtUtc = DateTime.UtcNow;
                if (shift.EndTime != default && openAtUtc >= TicketSectionClockHelper.AsUtc(shift.EndTime))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Ca thi đã quá thời điểm kết thúc (EndTime), không thể mở sang trạng thái đang diễn ra (in_progress).");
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
                            slotState => context.TicketSlotStates.Add(slotState));
                    }
                }
            }
            else if (targetStatus == ExamShiftWindow.Completed)
            {
                if (oldStatus is not (ExamShiftWindow.InProgress or ExamShiftWindow.Completed))
                {
                    return Result<ExamShiftResponse>.Failure(
                        $"CONFLICT: Không thể chuyển ca thi từ trạng thái '{oldStatus}' sang '{ExamShiftWindow.Completed}'. Ca thi phải được mở (in_progress) trước khi kết thúc.");
                }

                var inProgressTickets = await context.StudentExamTickets
                    .Include(ticket => ticket.SessionSet)
                    .Include(ticket => ticket.LecturerAudit)
                    .Include(ticket => ticket.Submissions)
                    .Include(ticket => ticket.SectionStates)
                        .ThenInclude(section => section.SlotStates)
                    .Include(ticket => ticket.SlotStates)
                    .AsSplitQuery()
                    .Where(ticket => ticket.ShiftId == shift.Id
                        && ticket.Status == ExamTicketStatus.InProgress)
                    .ToListAsync(ct);
                var closedAtUtc = DateTime.UtcNow;
                foreach (var ticket in inProgressTickets)
                {
                    var hasExamInteraction = !string.IsNullOrWhiteSpace(ticket.DeviceId)
                        || ticket.DeviceUnlockCount > 0
                        || ticket.ExamStartedAt.HasValue
                        || ticket.SectionStates.Count > 0
                        || ticket.Submissions.Count > 0;

                    if (hasExamInteraction)
                    {
                        await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(
                            context, ticket, ticket.SessionSet?.ExamSetId, closedAtUtc, ct);
                    }
                    else if (!ticket.IsLocked && ticket.LecturerAudit is null && !ticket.SubmittedAt.HasValue)
                    {
                        // Vé mới chỉ được Giám thị điểm danh vật lý (chưa từng check-in Kiosk, 0 tương tác thi):
                        // hạ sạch về SCHEDULED khi đóng ca để không gây deadlock công bố điểm và đủ điều kiện chốt vắng thi.
                        ticket.Status = ExamTicketStatus.Scheduled;
                        context.AuditLogs.Add(new AuditLog
                        {
                            Id = Guid.NewGuid(),
                            UserId = request.ActorUserId,
                            Action = "SHIFT_CLOSE_DEMOTE_UNCHECKED_IN_TICKET",
                            EntityName = "student_exam_tickets",
                            EntityId = ticket.Id,
                            OldValues = "status=IN_PROGRESS",
                            NewValues = "status=SCHEDULED",
                            CreatedAt = closedAtUtc
                        });
                    }
                }

                shift.Status = ExamShiftWindow.Completed;
            }
            else if (targetStatus == ExamShiftWindow.Cancelled)
            {
                var shiftTicketsQuery = context.StudentExamTickets.Where(t => t.ShiftId == shift.Id);
                var hasActiveOrSubmittedTickets = await shiftTicketsQuery
                    .AsNoTracking()
                    .AnyAsync(t => t.Submissions.Any()
                        || t.IsLocked
                        || t.DeviceId != null
                        || t.DeviceUnlockCount > 0
                        || t.SubmittedAt.HasValue
                        || t.GradesPublishedAt.HasValue
                        || t.AudioObjectKey != null
                        || t.AudioR2Url != null
                        || t.AudioHashSha256 != null
                        || t.AudioVerifiedAt.HasValue
                        || t.LecturerAudit != null
                        || t.Status != ExamTicketStatus.Scheduled, ct);

                var hasAntiCheatLogs = await context.ExamAntiCheatLogs
                    .AsNoTracking()
                    .AnyAsync(log => log.ShiftId == shift.Id || shiftTicketsQuery.Any(t => t.Id == log.TicketId), ct);

                var hasAppeals = await context.AppealRequests
                    .AsNoTracking()
                    .AnyAsync(a => shiftTicketsQuery.Any(t => t.Id == a.TicketId), ct);

                var inProgressStatus = "status=" + ExamTicketStatus.InProgress;
                var attendanceHistory = await context.AuditLogs
                    .AsNoTracking()
                    .Where(log => log.Action == "PROCTOR_ATTENDANCE_UPDATED"
                        && log.EntityName == "student_exam_tickets"
                        && shiftTicketsQuery.Any(t => t.Id == log.EntityId))
                    .Select(log => new { log.OldValues, log.NewValues })
                    .ToListAsync(ct);
                var hasInProgressAttendance = attendanceHistory.Any(log =>
                    string.Equals(log.OldValues, inProgressStatus, StringComparison.Ordinal)
                    || string.Equals(log.NewValues, inProgressStatus, StringComparison.Ordinal)
                    || (log.NewValues?.StartsWith(inProgressStatus + ";", StringComparison.Ordinal) ?? false));

                if (hasActiveOrSubmittedTickets || hasAntiCheatLogs || hasAppeals || hasInProgressAttendance)
                {
                    return Result<ExamShiftResponse>.Failure("CONFLICT: Ca thi đã có thí sinh đang thi, đã nộp bài, có nhật ký giám sát, đơn phúc khảo hoặc vé đã khóa, không thể hủy.");
                }

                var scheduledTickets = await shiftTicketsQuery.ToListAsync(ct);
                if (scheduledTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(scheduledTickets);
                }

                shift.Status = ExamShiftWindow.Cancelled;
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
                return Result<ExamShiftResponse>.Failure($"CONFLICT: Không thể chuyển ca thi từ trạng thái '{oldStatus}' về '{ExamShiftWindow.Scheduled}'.");
            }

            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "OFFICIAL_EXAM_SHIFT_STATUS_UPDATED",
                EntityName = nameof(RealExamSessionShift),
                EntityId = shift.Id,
                OldValues = JsonSerializer.Serialize(new { status = oldStatus, isExamPublished = oldIsExamPublished }),
                NewValues = JsonSerializer.Serialize(new { status = shift.Status, isExamPublished = shift.IsExamPublished, publishedAt = shift.PublishedAt }),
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
            shift.PolicyVersion, shift.EnableFocusMonitoring);
    }
}
