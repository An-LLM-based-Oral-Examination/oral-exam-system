using System;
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

namespace OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;

public sealed class FinalizeShiftGradingCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<FinalizeShiftGradingCommand, Result<FinalizeShiftGradingResponseDto>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<FinalizeShiftGradingResponseDto>> Handle(
        FinalizeShiftGradingCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
        }

        return await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: true,
            async ct =>
            {
                var shift = await context.RealExamSessionShifts
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift is null)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
                }

                if (!await OfficialExamAuthorization.CanAuditShiftAsync(context, actor.Id, shift, ct))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
                }

                if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Không thể chốt điểm cho ca thi đã bị hủy.");
                }

                var now = _clock.GetUtcNow().UtcDateTime;
                var maxEnd = await ExamShiftWindow.MaxEndForShiftAsync(context, shift, ct);
                var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                    || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                        && shift.EndTime != default
                        && now >= maxEnd.Add(ExamShiftWindow.SubmissionGracePeriod));

                if (!isEnded)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Không thể chốt điểm khi ca thi chưa kết thúc.");
                }

                if (await RecoveryGate.BlocksClose(context, shift.Id, ct, now))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Ca thi vẫn còn sự cố khôi phục hoặc bài thi đang đồng bộ chưa xử lý xong.");
                }

                // Khi ca vẫn đang in_progress nhưng đã qua EndTime + ân hạn, bắt buộc chạy bước đóng ca
                // để hạ vé chỉ mới điểm danh vật lý (chưa vào Kiosk) về SCHEDULED và chốt vé đã tương tác
                // trước khi gom absentTickets / kiểm tra incompleteCount.
                var closeResult = new ShiftCloseFinalizationResult(0, 0);
                if (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    closeResult = await OfficialExamShiftCloseHelper.FinalizeInProgressTicketsAsync(
                        context,
                        shift.Id,
                        actor.Id,
                        now,
                        ct);
                }

                var tickets = await context.StudentExamTickets
                    .AsSplitQuery()
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.SectionStates)
                    .Include(t => t.SlotStates)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.GradingJob)
                    .Where(t => t.ShiftId == shift.Id)
                    .ToListAsync(ct);

                if (tickets.Count == 0)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Ca thi không có vé thi nào để chốt điểm.");
                }

                if (tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Ca thi đã được công bố điểm trước đó.");
                }

                var shiftTicketIds = tickets.Select(t => t.Id).ToList();
                var pending05ATicketIds = await OfficialExamReconciliation05AHelper
                    .GetPendingTicketIdsAsync(context, shiftTicketIds, ct);

                if (pending05ATicketIds.Count > 0)
                {
                    var affected = tickets
                        .Where(t => pending05ATicketIds.Contains(t.Id))
                        .Select(t => t.Id.ToString("D"))
                        .ToList();
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        $"CONFLICT: UNRESOLVED_05A_RECONCILIATION — Còn {pending05ATicketIds.Count} vé thi có hồ sơ bất thường 05-A chưa đối soát ({string.Join(", ", affected)}). Vui lòng xử lý đối soát trước khi khóa sổ toàn ca.");
                }

                var denyResumeTicketIds = (await context.OperationalIncidents()
                    .AsNoTracking()
                    .Where(i => shiftTicketIds.Contains(i.TicketId)
                        && i.Kind == "SESSION_INTERRUPTED"
                        && i.Status == "DENIED")
                    .Select(i => i.TicketId)
                    .Distinct()
                    .ToListAsync(ct))
                    .ToHashSet();

                // Only scheduled tickets with no submission qualify as absent.
                // Record them in the same mutation as finalization.
                var absentTickets = tickets.Where(OfficialExamTicketScoreHelper.IsEligibleForAbsentMarking).ToList();
                foreach (var ticket in absentTickets)
                {
                    ticket.Status = ExamTicketStatus.Audited;
                    ticket.SubmittedAt = now;
                    ticket.LecturerAudit = new LecturerAudit
                    {
                        Id = Guid.NewGuid(),
                        TicketId = ticket.Id,
                        LecturerId = actor.Id,
                        OriginalAiScore = 0m,
                        AuditedScore = 0m,
                        OverrideReason = "[ABSENT] Thí sinh chưa vào phòng và không có bài nộp khi ca thi kết thúc.",
                        IsLocked = false,
                        AuditedAt = now
                    };
                    context.LecturerAudits.Add(ticket.LecturerAudit);
                }

                // Vé bị Kiosk tự khóa (Status == LOCKED && !IsLocked) nhưng không có bài nộp non-draft,
                // không có master audio, không phải vé bị từ chối khôi phục (DENY_RESUME), không vướng 05-A và chưa bị đình chỉ:
                // tự động chốt 0đ [KIOSK_LOCKED] sau khi ca thi kết thúc; giữ nguyên CONFLICT cho DENY_RESUME hoặc vé đã có bài nộp/audio.
                var kioskLockedZeroTickets = tickets
                    .Where(t =>
                        t.Status == ExamTicketStatus.Locked
                        && !t.IsLocked
                        && t.LecturerAudit is null
                        && !denyResumeTicketIds.Contains(t.Id)
                        && !pending05ATicketIds.Contains(t.Id)
                        && !OfficialExamTicketScoreHelper.IsSuspended(t)
                        && !t.Submissions.Any(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                        && string.IsNullOrWhiteSpace(t.AudioObjectKey)
                        && string.IsNullOrWhiteSpace(t.AudioR2Url)
                        && !t.AudioVerifiedAt.HasValue)
                    .ToList();

                foreach (var ticket in kioskLockedZeroTickets)
                {
                    ticket.Status = ExamTicketStatus.Audited;
                    ticket.LecturerAudit = new LecturerAudit
                    {
                        Id = Guid.NewGuid(),
                        TicketId = ticket.Id,
                        LecturerId = actor.Id,
                        OriginalAiScore = 0m,
                        AuditedScore = 0m,
                        OverrideReason = "[KIOSK_LOCKED] Vé thi bị Kiosk tự khóa và chưa có câu trả lời khi ca thi kết thúc.",
                        IsLocked = false,
                        AuditedAt = now
                    };
                    context.LecturerAudits.Add(ticket.LecturerAudit);
                }

                var incompleteCount = tickets.Count(t => !t.IsLocked && !OfficialExamTicketScoreHelper.HasCompleteScore(t));
                if (incompleteCount > 0)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        $"CONFLICT: Còn {incompleteCount} thí sinh chưa có điểm hoàn chỉnh (hoặc vắng thi chưa chốt / vé bị khóa Kiosk chưa xử lý). Vui lòng hoàn tất trước khi chốt điểm toàn ca.");
                }

                var pendingOutageReviewCount = tickets.Count(OfficialExamTicketScoreHelper.HasPendingAiRoleplayOutageReview);
                if (pendingOutageReviewCount > 0)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        $"CONFLICT: AI_ROLEPLAY_OUTAGE_REVIEW_REQUIRED: Còn {pendingOutageReviewCount} bài thi hội thoại AI gặp sự cố gián đoạn hệ thống chưa được Giám khảo chấm hoặc xác nhận điểm riêng trước khi chốt điểm toàn ca.");
                }

                var alreadyFinalizedCount = tickets.Count(t => t.IsLocked);
                var finalizedCount = 0;

                foreach (var ticket in tickets.Where(t => !t.IsLocked))
                {
                    foreach (var submission in ticket.Submissions.Where(s =>
                        !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                    {
                        submission.FinalScore ??= submission.AiScore;
                    }

                    await RecordingPolicy.SealPendingAsync(context, ticket.Id, null, now, ct);

                    if (ticket.SectionStates.Count > 0)
                    {
                        TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                            ticket.SectionStates,
                            now,
                            SectionCompletionReason.TicketLocked);
                    }

                    if (ticket.SlotStates.Count > 0)
                    {
                        TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                            ticket.SlotStates,
                            now,
                            SlotCompletionReason.TicketLocked);
                    }

                    ticket.IsLocked = true;
                    ticket.Status = ExamTicketStatus.Locked;

                    if (ticket.LecturerAudit is not null && !ticket.LecturerAudit.IsLocked)
                    {
                        ticket.LecturerAudit.IsLocked = true;
                    }

                    finalizedCount++;
                }

                var statusUpdatedToCompleted = string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase);
                if (statusUpdatedToCompleted)
                {
                    shift.Status = ExamShiftWindow.Completed;
                }

                // Record the explicit handoff even when every ticket was confirmed individually.
                var needsHandoffRecord = !shift.GradingFinalizedAt.HasValue;
                if (needsHandoffRecord)
                {
                    shift.GradingFinalizedAt = now;
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actor.Id,
                        Action = "SHIFT_GRADING_FINALIZED",
                        EntityName = "real_exam_session_shifts",
                        EntityId = shift.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            finalizedCount,
                            alreadyFinalizedCount,
                            absentCount = absentTickets.Count,
                            kioskLockedZeroCount = kioskLockedZeroTickets.Count,
                            totalTickets = tickets.Count
                        }),
                        CreatedAt = now
                    });
                }

                if (statusUpdatedToCompleted || needsHandoffRecord || finalizedCount > 0 || absentTickets.Count > 0
                    || kioskLockedZeroTickets.Count > 0
                    || closeResult.AutoSubmittedCount > 0 || closeResult.DemotedToScheduledCount > 0)
                {
                    await context.SaveChangesAsync(ct);
                }

                var finalizedAt = shift.GradingFinalizedAt ?? now;
                return Result<FinalizeShiftGradingResponseDto>.Success(
                    new FinalizeShiftGradingResponseDto(
                        shift.Id,
                        finalizedCount,
                        alreadyFinalizedCount,
                        tickets.Count,
                        finalizedAt,
                        "Đã hoàn tất hậu kiểm toàn ca. Phòng Khảo thí có thể công bố điểm."));
            },
            cancellationToken);
    }
}
