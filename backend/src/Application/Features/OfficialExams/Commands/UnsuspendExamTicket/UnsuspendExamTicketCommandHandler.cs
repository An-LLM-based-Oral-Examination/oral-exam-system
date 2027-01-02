using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;

public sealed class UnsuspendExamTicketCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<UnsuspendExamTicketCommand, Result<UnsuspendExamTicketResponseDto>>
{
    private const int MinReasonLength = 10;
    private const int MaxReasonLength = 500;
    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<UnsuspendExamTicketResponseDto>> Handle(
        UnsuspendExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var trimmedReason = request.Reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length < MinReasonLength || trimmedReason.Length > MaxReasonLength)
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure(
                "VALIDATION: Lý do gỡ đình chỉ bắt buộc từ 10 đến 500 ký tự.");
        }

        var shiftId = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue)
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        return await context.ExecuteShiftMutationAsync(
            shiftId.Value,
            isOfficial: true,
            ct => HandleLockedAsync(request, trimmedReason, ct),
            cancellationToken);
    }

    private async Task<Result<UnsuspendExamTicketResponseDto>> HandleLockedAsync(
        UnsuspendExamTicketCommand request,
        string trimmedReason,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticket.IsLocked || ticket.Shift?.GradingFinalizedAt != null
            || (ticket.LecturerAudit?.IsLocked ?? false)
            || ticket.GradesPublishedAt.HasValue
            || ticket.Status == ExamTicketStatus.Published)
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure(
                "LOCKED: Điểm thi đã được chốt khóa một chiều hoặc đã công bố, không thể gỡ đình chỉ (chỉ xử lý qua quy trình Phúc khảo).");
        }

        if (ticket.LecturerAudit is null || !OfficialExamTicketScoreHelper.IsSuspended(ticket))
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure(
                "CONFLICT: Vé thi này hiện không ở trạng thái bị đình chỉ.");
        }

        if (ticket.Shift is null
            || string.Equals(ticket.Shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return Result<UnsuspendExamTicketResponseDto>.Failure(
                "CONFLICT: Ca thi đã bị hủy, không thể gỡ đình chỉ vé thi.");
        }

        var now = _clock.GetUtcNow().UtcDateTime;
        ExamRecoveryIncident? interruption = null;
        var clockReference = now;

        if (request.ReopenForExam)
        {
            var effectiveEndUtc = ExamShiftWindow.EndFor(ticket, ticket.Shift);
            var isActivelyOpened = string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                && ticket.Shift.IsExamPublished;
            var inReopenWindow = isActivelyOpened
                && now >= OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.StartTime)
                && now < OfficialExamSchedulingHelper.NormalizeUtc(effectiveEndUtc);
            if (!inReopenWindow)
            {
                return Result<UnsuspendExamTicketResponseDto>.Failure(
                    "CONFLICT: Ca thi đã hết khung giờ làm bài, không thể mở lại phòng thi. Hãy chọn chế độ khôi phục để chấm lại.");
            }

            if (ticket.ResumeState is "BLOCKED" or "SYNC_ONLY" or "SEALED_SYNC" ||
                await DisciplineReview.Pending(context).AnyAsync(l => l.TicketId == ticket.Id, cancellationToken))
                return Result<UnsuspendExamTicketResponseDto>.Failure(
                    "CONFLICT: Vé thi còn bị khóa hoặc đã chốt bài, không thể cho thi tiếp.");

            if (ticket.ExamStartedAt.HasValue)
            {
                // Suspend closes the current interruption in the same transaction. Never reuse
                // a previous, consumed approval or infer a freeze from an unrelated report.
                var suspendedAt = ticket.LecturerAudit.AuditedAt;
                interruption = await context.OperationalIncidents().Where(i =>
                    i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED" &&
                    i.Status == "RESOLVED" && i.ResolvedAt == suspendedAt && i.ConsumedAt == null)
                    .OrderByDescending(i => i.ReportedAt).ThenBy(i => i.Id)
                    .FirstOrDefaultAsync(cancellationToken);
                var detectedAt = interruption?.DetectedAt ?? suspendedAt;
                clockReference = TicketSectionClockHelper.MaxUtc(ticket.ExamStartedAt.Value,
                    TicketSectionClockHelper.MinUtc(detectedAt, now));
                if (TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) <= clockReference)
                    return Result<UnsuspendExamTicketResponseDto>.Failure(
                        "CONFLICT: Thời gian làm bài của thí sinh đã hết, hãy chọn chế độ khôi phục để chấm lại.");
            }
            var reopenValidationError = ValidateReopenClocks(ticket, clockReference);
            if (reopenValidationError is not null)
            {
                return Result<UnsuspendExamTicketResponseDto>.Failure(reopenValidationError);
            }
        }

        var previousStatus = ticket.Status;
        var previousAuditReason = ticket.LecturerAudit.OverrideReason;

        context.LecturerAudits.Remove(ticket.LecturerAudit);
        ticket.LecturerAudit = null;

        var nonDraftSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        foreach (var submission in nonDraftSubmissions)
        {
            if (submission.SuspiciousReason?.StartsWith("[SUSPENDED", StringComparison.OrdinalIgnoreCase) == true)
            {
                submission.IsSuspicious = false;
                submission.SuspiciousReason = null;
            }

            submission.FinalScore = submission.AiScore;
            var scoredConversation = submission.IsFollowUp && submission.RoleplayResponseMode != null &&
                nonDraftSubmissions.Any(s => s.ExamQuestionId == submission.ExamQuestionId && !s.IsFollowUp && s.AiScore.HasValue);
            submission.GradingStatus = submission.AiScore.HasValue || scoredConversation ? "ai_graded" : "pending";
        }

        var requeuedGradingJobs = 0;

        if (request.ReopenForExam)
        {
            ReopenLockedClocks(ticket, clockReference);
            if (ticket.ExamStartedAt.HasValue)
            {
                if (interruption is null)
                {
                    interruption = new ExamRecoveryIncident
                    {
                        Id = Guid.NewGuid(), TicketId = ticket.Id, Kind = "SESSION_INTERRUPTED",
                        DetectedAt = clockReference, ReportedAt = now
                    };
                    context.ExamRecoveryIncidents.Add(interruption);
                }
                interruption.Status = "APPROVED";
                interruption.ResolvedAt = now;
                interruption.ResolvedBy = request.ActorUserId;
                interruption.Reason = trimmedReason;
                ticket.ResumeState = "RESUME_READY";
                context.AuditLogs.Add(new AuditLog
                {
                    EntityName = "exam_recovery_incidents", EntityId = interruption.Id,
                    UserId = request.ActorUserId, Action = "APPROVE_RESUME", CreatedAt = now,
                    NewValues = JsonSerializer.Serialize(new RecoveryDecision("APPROVE_RESUME", trimmedReason), AuditJsonOptions)
                });
            }

            var latestAntiCheatOccurredAt = await context.ExamAntiCheatLogs
                .AsNoTracking()
                .Where(l => l.TicketId == ticket.Id)
                .Select(l => (DateTime?)l.OccurredAt)
                .MaxAsync(cancellationToken);

            ticket.Status = ExamTicketStatus.InProgress;
            ticket.SubmittedAt = null;
            // A resume decision must not move unsent V3 answers to a different machine.
            var keepDevice = !string.IsNullOrWhiteSpace(ticket.DeviceId) &&
                (ticket.PendingAnswerCount > 0 || await RecoveryGate.BlocksTransfer(context, ticket.Id, cancellationToken));
            ticket.DeviceSessionTokenHash = null;
            if (!keepDevice)
            {
                ticket.DeviceId = null;
                ticket.DeviceLockedAt = null;
                ticket.DeviceUnlockCount += 1;
                ticket.LastDeviceUnlockedBy = request.ActorUserId;
                ticket.LastDeviceUnlockedAt = OfficialExamAntiCheatHelper.ResolveUnlockTimestampUtc(now, latestAntiCheatOccurredAt);
            }

            // Đưa lại vào hàng đợi chấm AI mọi câu đã nộp trước khi đình chỉ nhưng chưa có AiScore
            // (tránh kẹt pending vĩnh viễn khi GradingJob cũ đã bị đóng lúc Suspend).
            requeuedGradingJobs = RequeueUnscoredGradingJobs(context, nonDraftSubmissions
                .Where(s => s.RoleplayResponseMode == null || ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId))
                .ToList(), now);
        }
        else
        {
            var draftSubmissions = ticket.Submissions
                .Where(s => string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                .ToList();

            foreach (var draft in draftSubmissions)
            {
                if (draft.SuspiciousReason?.StartsWith("[SUSPENDED", StringComparison.OrdinalIgnoreCase) == true)
                {
                    draft.IsSuspicious = false;
                    draft.SuspiciousReason = null;
                }
            }

            var hadEnteredExam = ticket.ExamStartedAt.HasValue
                || ticket.SectionStates.Count > 0
                || ticket.SlotStates.Count > 0
                || ticket.Submissions.Count > 0;

            if (!hadEnteredExam)
            {
                ticket.Status = ExamTicketStatus.Scheduled;
                ticket.SubmittedAt = null;
            }
            else
            {
                requeuedGradingJobs = RequeueUnscoredGradingJobs(context, nonDraftSubmissions
                    .Where(s => s.RoleplayResponseMode == null || s.GradingJob != null).ToList(), now);

                var localJobsBeforeFinalize = context.GradingJobs.Local.Count;
                ticket.Status = ExamTicketStatus.InProgress;
                await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(
                    context,
                    ticket,
                    ticket.SessionSet?.ExamSetId,
                    now,
                    cancellationToken);

                requeuedGradingJobs += Math.Max(0, context.GradingJobs.Local.Count - localJobsBeforeFinalize);

                if (requeuedGradingJobs > 0)
                {
                    ticket.Status = ExamTicketStatus.Submitted;
                    ticket.SubmittedAt ??= now;
                }
            }
        }

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "KIOSK_TICKET_UNSUSPENDED",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = JsonSerializer.Serialize(new
            {
                status = previousStatus,
                overrideReason = previousAuditReason
            }, AuditJsonOptions),
            NewValues = JsonSerializer.Serialize(new
            {
                status = ticket.Status,
                reopenedForExam = request.ReopenForExam,
                requeuedGradingJobs,
                reason = trimmedReason
            }, AuditJsonOptions),
            CreatedAt = now
        });

        await context.SaveChangesAsync(cancellationToken);

        var message = request.ReopenForExam
            ? "Đã gỡ đình chỉ. Thí sinh có thể quay lại ứng dụng để tiếp tục thi."
            : requeuedGradingJobs > 0
                ? $"Đã gỡ đình chỉ và đưa {requeuedGradingJobs} câu trả lời vào hàng đợi chấm điểm AI."
                : "Đã gỡ đình chỉ và khôi phục trạng thái vé thi thành công.";

        return Result<UnsuspendExamTicketResponseDto>.Success(new UnsuspendExamTicketResponseDto(
            ticket.Id,
            ticket.ShiftId,
            ticket.Student?.StudentCode ?? string.Empty,
            ticket.Student?.FullName ?? string.Empty,
            ticket.SeatNumber,
            previousStatus,
            ticket.Status,
            request.ReopenForExam,
            requeuedGradingJobs,
            now,
            message));
    }

    private static int RequeueUnscoredGradingJobs(
        IApplicationDbContext context,
        IReadOnlyList<ExamQuestionSubmission> nonDraftSubmissions,
        DateTime now)
    {
        var requeuedCount = 0;
        foreach (var submission in nonDraftSubmissions.Where(s =>
                     OfficialExamTicketScoreHelper.IsScoreTarget(s) && !OfficialExamTicketScoreHelper.IsValidScore(s.AiScore)))
        {
            if (submission.GradingJob is null)
            {
                context.GradingJobs.Add(new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = submission.Id,
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }
            else
            {
                submission.GradingJob.Status = "pending";
                submission.GradingJob.AttemptCount = 0;
                submission.GradingJob.NextAttemptAt = now;
                submission.GradingJob.LockedUntil = null;
                submission.GradingJob.LastError = null;
                submission.GradingJob.CompletedAt = null;
                submission.GradingJob.UpdatedAt = now;
            }

            requeuedCount++;
        }

        return requeuedCount;
    }

    private static string? ValidateReopenClocks(StudentExamTicket ticket, DateTime now)
    {
        var lockedSections = ticket.SectionStates
            .Where(s =>
                string.Equals(s.Status, TicketSectionStatus.Completed, StringComparison.Ordinal)
                && string.Equals(s.CompletionReason, SectionCompletionReason.TicketLocked, StringComparison.Ordinal))
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();

        if (lockedSections.Count > 0)
        {
            var hasResumableStartedSection = lockedSections.Any(s =>
                s.StartedAt.HasValue
                && s.DeadlineUtc.HasValue
                && TicketSectionClockHelper.AsUtc(s.DeadlineUtc.Value) > now);

            if (!hasResumableStartedSection && !HasFutureActiveSectionAfterFastForward(ticket, lockedSections, now))
            {
                return "CONFLICT: Thời gian làm bài của thí sinh đã hết, hãy chọn chế độ khôi phục để chấm lại.";
            }

            return null;
        }

        if (ticket.SectionStates.Count > 0)
        {
            var hasOpenOrUnstartedSection = ticket.SectionStates.Any(s =>
                string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal)
                || string.Equals(s.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal));
            if (!hasOpenOrUnstartedSection)
            {
                return "CONFLICT: Toàn bộ các Phần thi đã hoàn thành trước khi đình chỉ, không thể mở lại phòng thi. Hãy chọn chế độ khôi phục để chấm lại.";
            }
        }

        if (ticket.ExamDeadlineUtc.HasValue && TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value) <= now)
        {
            return "CONFLICT: Thời gian làm bài của thí sinh đã hết, hãy chọn chế độ khôi phục để chấm lại.";
        }

        return null;
    }

    private static bool HasFutureActiveSectionAfterFastForward(
        StudentExamTicket ticket,
        IReadOnlyList<TicketSectionState> lockedSections,
        DateTime now)
    {
        var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            ?? DateTime.MaxValue;
        if (effectiveExamDeadline <= now)
        {
            return false;
        }

        var (afterOrderIndex, cursorUtc) = ResolveFastForwardOrigin(ticket, lockedSections, now);
        var unstartedNext = lockedSections
            .Where(s => s.SectionOrderIndex > afterOrderIndex
                && !s.StartedAt.HasValue
                && !s.DeadlineUtc.HasValue)
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();

        var cursor = TicketSectionClockHelper.AsUtc(cursorUtc);
        foreach (var next in unstartedNext)
        {
            if (cursor >= effectiveExamDeadline)
            {
                return false;
            }

            var nextDeadline = TicketSectionClockHelper.MinUtc(
                cursor.AddSeconds(next.AllocatedSeconds),
                effectiveExamDeadline);
            if (nextDeadline > now)
            {
                return true;
            }

            cursor = nextDeadline;
        }

        return false;
    }

    private static (int AfterOrderIndex, DateTime CursorUtc) ResolveFastForwardOrigin(
        StudentExamTicket ticket,
        IReadOnlyList<TicketSectionState> lockedSections,
        DateTime now)
    {
        var lastExpiredLocked = lockedSections
            .Where(s => s.StartedAt.HasValue
                && s.DeadlineUtc.HasValue
                && TicketSectionClockHelper.AsUtc(s.DeadlineUtc.Value) <= now)
            .OrderByDescending(s => s.SectionOrderIndex)
            .FirstOrDefault();

        if (lastExpiredLocked is not null)
        {
            return (lastExpiredLocked.SectionOrderIndex, TicketSectionClockHelper.AsUtc(lastExpiredLocked.DeadlineUtc!.Value));
        }

        var lastEarlierFinished = ticket.SectionStates
            .Where(s => !lockedSections.Contains(s)
                && (s.Status is TicketSectionStatus.Completed or TicketSectionStatus.TimedOut))
            .OrderByDescending(s => s.SectionOrderIndex)
            .FirstOrDefault();

        if (lastEarlierFinished is not null)
        {
            var finishUtc = lastEarlierFinished.CompletedAt ?? lastEarlierFinished.DeadlineUtc ?? now;
            return (lastEarlierFinished.SectionOrderIndex, TicketSectionClockHelper.AsUtc(finishUtc));
        }

        return (0, now);
    }

    private static void ReopenLockedClocks(StudentExamTicket ticket, DateTime now)
    {
        var lockedSections = ticket.SectionStates
            .Where(s =>
                string.Equals(s.Status, TicketSectionStatus.Completed, StringComparison.Ordinal)
                && string.Equals(s.CompletionReason, SectionCompletionReason.TicketLocked, StringComparison.Ordinal))
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();

        if (lockedSections.Count == 0)
        {
            return;
        }

        var hasActiveSection = ticket.SectionStates.Any(s =>
            string.Equals(s.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal));

        var sectionToResume = lockedSections.FirstOrDefault(s =>
            s.StartedAt.HasValue
            && s.DeadlineUtc.HasValue
            && TicketSectionClockHelper.AsUtc(s.DeadlineUtc.Value) > now);

        var reopenedSectionIds = new HashSet<Guid>();

        if (sectionToResume is not null && !hasActiveSection)
        {
            sectionToResume.Status = TicketSectionStatus.InProgress;
            sectionToResume.CompletedAt = null;
            sectionToResume.CompletionReason = null;
            sectionToResume.UnusedSecondsCarriedOut = 0;
            reopenedSectionIds.Add(sectionToResume.Id);

            foreach (var subsequent in lockedSections.Where(s =>
                s.SectionOrderIndex > sectionToResume.SectionOrderIndex
                && !s.StartedAt.HasValue
                && !s.DeadlineUtc.HasValue))
            {
                subsequent.Status = TicketSectionStatus.NotStarted;
                subsequent.CompletedAt = null;
                subsequent.CompletionReason = null;
                subsequent.UnusedSecondsCarriedOut = 0;
                reopenedSectionIds.Add(subsequent.Id);
            }
        }
        else if (sectionToResume is null)
        {
            var (afterOrderIndex, cursorUtc) = ResolveFastForwardOrigin(ticket, lockedSections, now);

            foreach (var expired in lockedSections.Where(s =>
                s.StartedAt.HasValue
                && s.DeadlineUtc.HasValue
                && TicketSectionClockHelper.AsUtc(s.DeadlineUtc.Value) <= now))
            {
                var expiredDeadlineUtc = TicketSectionClockHelper.AsUtc(expired.DeadlineUtc!.Value);
                expired.Status = TicketSectionStatus.TimedOut;
                expired.CompletedAt = expiredDeadlineUtc;
                expired.CompletionReason = SectionCompletionReason.SectionTimeout;
                expired.UnusedSecondsCarriedOut = 0;

                foreach (var expiredSlot in ticket.SlotStates.Where(slot =>
                    slot.SectionStateId == expired.Id
                    && string.Equals(slot.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
                    && string.Equals(slot.CompletionReason, SlotCompletionReason.TicketLocked, StringComparison.Ordinal)))
                {
                    expiredSlot.Status = TicketSlotStatus.TimedOut;
                    expiredSlot.CompletedAt = expiredDeadlineUtc;
                    expiredSlot.CompletionReason = SlotCompletionReason.SectionTimeout;
                    expiredSlot.UnusedSecondsCarriedOut = 0;
                }
            }

            foreach (var unstarted in lockedSections.Where(s => !s.StartedAt.HasValue && !s.DeadlineUtc.HasValue))
            {
                unstarted.Status = TicketSectionStatus.NotStarted;
                unstarted.CompletedAt = null;
                unstarted.CompletionReason = null;
                unstarted.UnusedSecondsCarriedOut = 0;
                reopenedSectionIds.Add(unstarted.Id);
            }

            foreach (var slot in ticket.SlotStates.Where(s =>
                reopenedSectionIds.Contains(s.SectionStateId)
                && string.Equals(s.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
                && string.Equals(s.CompletionReason, SlotCompletionReason.TicketLocked, StringComparison.Ordinal)
                && !s.StartedAt.HasValue
                && !s.DeadlineUtc.HasValue))
            {
                slot.Status = TicketSlotStatus.NotStarted;
                slot.CompletedAt = null;
                slot.CompletionReason = null;
                slot.UnusedSecondsCarriedOut = 0;
            }

            if (!hasActiveSection && reopenedSectionIds.Count > 0)
            {
                var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
                    ?? DateTime.MaxValue;
                TicketSectionClockHelper.FastForwardFollowingSections(
                    ticket.SectionStates,
                    afterOrderIndex,
                    cursorUtc,
                    effectiveExamDeadline,
                    now,
                    ticket.SlotStates);
            }

            return;
        }

        if (reopenedSectionIds.Count == 0 || ticket.SlotStates.Count == 0)
        {
            return;
        }

        var hasActiveStrictSlot = ticket.SlotStates.Any(s =>
            s.AllocatedSeconds.HasValue
            && string.Equals(s.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal));

        if (sectionToResume is not null)
        {
            var resumeSectionLockedSlots = ticket.SlotStates
                .Where(s =>
                    s.SectionStateId == sectionToResume.Id
                    && string.Equals(s.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
                    && string.Equals(s.CompletionReason, SlotCompletionReason.TicketLocked, StringComparison.Ordinal))
                .OrderBy(s => s.SlotOrderInSection)
                .ToList();

            DateTime? expiredStrictSlotCursor = null;
            var expiredStrictSlotOrder = 0;

            foreach (var slot in resumeSectionLockedSlots)
            {
                if (slot.StartedAt.HasValue)
                {
                    if (!slot.AllocatedSeconds.HasValue)
                    {
                        slot.Status = TicketSlotStatus.InProgress;
                        slot.CompletedAt = null;
                        slot.CompletionReason = null;
                        slot.UnusedSecondsCarriedOut = 0;
                    }
                    else if (!hasActiveStrictSlot
                        && slot.DeadlineUtc.HasValue
                        && TicketSectionClockHelper.AsUtc(slot.DeadlineUtc.Value) > now)
                    {
                        slot.Status = TicketSlotStatus.InProgress;
                        slot.CompletedAt = null;
                        slot.CompletionReason = null;
                        slot.UnusedSecondsCarriedOut = 0;
                        hasActiveStrictSlot = true;
                    }
                    else if (slot.DeadlineUtc.HasValue && TicketSectionClockHelper.AsUtc(slot.DeadlineUtc.Value) <= now)
                    {
                        var slotDeadlineUtc = TicketSectionClockHelper.AsUtc(slot.DeadlineUtc.Value);
                        slot.Status = TicketSlotStatus.TimedOut;
                        slot.CompletedAt = slotDeadlineUtc;
                        slot.CompletionReason = SlotCompletionReason.SlotTimeout;
                        slot.UnusedSecondsCarriedOut = 0;
                        expiredStrictSlotCursor = slotDeadlineUtc;
                        expiredStrictSlotOrder = slot.SlotOrderInSection;
                    }
                }
                else if (!slot.DeadlineUtc.HasValue)
                {
                    slot.Status = TicketSlotStatus.NotStarted;
                    slot.CompletedAt = null;
                    slot.CompletionReason = null;
                    slot.UnusedSecondsCarriedOut = 0;
                }
            }

            if (!hasActiveStrictSlot
                && expiredStrictSlotCursor.HasValue
                && sectionToResume.DeadlineUtc.HasValue)
            {
                TicketSlotClockHelper.ActivateOrFastForwardFollowingSlotsInSection(
                    ticket.SlotStates,
                    sectionToResume.Id,
                    expiredStrictSlotOrder,
                    expiredStrictSlotCursor.Value,
                    TicketSectionClockHelper.AsUtc(sectionToResume.DeadlineUtc.Value),
                    now);
            }
        }

        foreach (var slot in ticket.SlotStates.Where(s =>
            reopenedSectionIds.Contains(s.SectionStateId)
            && (sectionToResume is null || s.SectionStateId != sectionToResume.Id)
            && string.Equals(s.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
            && string.Equals(s.CompletionReason, SlotCompletionReason.TicketLocked, StringComparison.Ordinal)
            && !s.StartedAt.HasValue
            && !s.DeadlineUtc.HasValue))
        {
            slot.Status = TicketSlotStatus.NotStarted;
            slot.CompletedAt = null;
            slot.CompletionReason = null;
            slot.UnusedSecondsCarriedOut = 0;
        }
    }
}
