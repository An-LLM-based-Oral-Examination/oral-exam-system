using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class ExamSystemFault
{
    private const string RoleplayAward = "ROLEPLAY_CLOCK_CREDIT";
    private sealed record Interval(DateTime Start, DateTime End);

    // Only legacy *successful* follow-up processing pauses its own independent clock.
    // An opted-in turn may have received a fault credit before a later retry succeeded.
    internal static async Task<int> RemainingSecondsAsync(IApplicationDbContext db, Guid ticketId, CancellationToken ct)
    {
        var interrupted = await db.ExamRecoveryIncidents
            .Where(i => i.TicketId == ticketId && i.Kind == "SESSION_INTERRUPTED" && i.CompensationSeconds > 0)
            .SumAsync(i => i.CompensationSeconds, ct);
        var unavailable = await db.ExamQuestionSubmissions
            .Where(s => s.TicketId == ticketId &&
                (s.RoleplayResponseMode != null || s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusSkippedSystemError) &&
                s.FollowUpCompensatedSeconds > 0)
            .SumAsync(s => s.FollowUpCompensatedSeconds, ct);
        return Math.Max(0, OfficialExamRules.MaxRecoveryCompensatedSeconds - interrupted - unavailable);
    }

    // Called only from the server-side STT/dialogue/speech pipeline on a failed operation.
    // Neither the client nor its clock can choose a fault start, end or duration.
    public static Task RecordRoleplayFaultAsync(IApplicationDbContext db, Guid ticketId, Guid submissionId,
        Guid? sectionId, Guid? slotId, DateTime start, DateTime end, CancellationToken ct) =>
        db.ExecuteTicketDecisionAsync(ticketId, async token =>
        {
            var turn = await db.ExamQuestionSubmissions.FirstOrDefaultAsync(s => s.TicketId == ticketId &&
                s.Id == submissionId && s.RoleplayResponseMode != null &&
                s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing, token);
            if (turn?.FollowUpGenerationStartedAt is not DateTime claimed || end <= claimed) return false;
            if (start < claimed) start = claimed;
            var ticket = await db.StudentExamTickets.Include(t => t.Shift).Include(t => t.SessionSet)
                .FirstAsync(t => t.Id == ticketId, token);
            if (ticket.Status != ExamTicketStatus.InProgress || ticket.IsLocked || ticket.SubmittedAt.HasValue ||
                ticket.ResumeState is not (null or "ACTIVE") || ticket.FinishedRoleplayQuestionIds.Contains(turn.ExamQuestionId) ||
                ticket.Shift.Status != ExamShiftWindow.InProgress ||
                TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) is not DateTime deadline ||
                deadline <= start) return false;

            var sections = await db.TicketSectionStates.Where(s => s.TicketId == ticketId).ToListAsync(token);
            var slots = await db.TicketSlotStates.Where(s => s.TicketId == ticketId).ToListAsync(token);
            if (!TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(sections, sectionId, start, deadline, true)
                || !TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(slots, slotId, start, true)) return false;

            var section = sections.SingleOrDefault(s => s.SectionId == sectionId);
            var slot = slots.SingleOrDefault(s => s.SlotId == slotId);
            // Submission time is the earliest server receipt of this sealed turn. Never reset
            // the point at which another task becomes available when a retry starts.
            var alternateAt = (turn.SubmittedAt < claimed ? turn.SubmittedAt : claimed)
                .AddSeconds(OfficialExamRules.FollowUpCutoffSeconds);
            if (end > alternateAt && slot?.AllocatedSeconds == null && ticket.SessionSet is not null)
            {
                var otherQuestions = await db.ExamSetQuestions.AsNoTracking()
                    .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId && q.StructureSlot != null &&
                        q.StructureSlot.SectionId == sectionId && q.StructureSlotId != slotId)
                    .Select(q => new { q.ExamQuestionId, q.StructureSlotId, Items = q.ExamQuestion.Items.Count })
                    .ToListAsync(token);
                var answers = await db.ExamQuestionSubmissions.AsNoTracking()
                    .Where(s => s.TicketId == ticketId && !s.IsFollowUp && s.GradingStatus != "draft"
                        && s.SubmittedAt <= alternateAt && s.RoleplayResponseMode == null)
                    .Select(s => s.ExamQuestionId).ToListAsync(token);
                if (otherQuestions.Any(q => !ticket.FinishedRoleplayQuestionIds.Contains(q.ExamQuestionId) &&
                    !slots.Any(s => s.SlotId == q.StructureSlotId && s.Status is TicketSlotStatus.Completed or TicketSlotStatus.TimedOut) &&
                    answers.Count(id => id == q.ExamQuestionId) < Math.Max(1, q.Items)))
                    end = alternateAt;
            }
            if (end <= start) return false;

            var seconds = await UncoveredSecondsAsync(db, ticketId, start, end, token);
            var remaining = await RemainingSecondsAsync(db, ticketId, token);
            var headroom = await RecoveryHandler.SecondsBeforeNextShiftAsync(db, ticket, deadline, token);
            seconds = Math.Min(seconds, Math.Min(remaining, headroom));
            if (seconds <= 0) return false;

            ticket.ExamDeadlineUtc = deadline.AddSeconds(seconds);
            ticket.CompensatedSeconds += seconds;
            turn.FollowUpCompensatedSeconds += seconds;
            if (section?.DeadlineUtc is DateTime partEnd)
                section.DeadlineUtc = TicketSectionClockHelper.MinUtc(partEnd.AddSeconds(seconds), ticket.ExamDeadlineUtc.Value);
            if (slot?.DeadlineUtc is DateTime slotEnd)
                slot.DeadlineUtc = TicketSectionClockHelper.MinUtc(slotEnd.AddSeconds(seconds), section?.DeadlineUtc ?? ticket.ExamDeadlineUtc.Value);
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "ExamSystemFault", Action = RoleplayAward, EntityId = ticketId, UserId = ticket.StudentId,
                CreatedAt = end, NewValues = JsonSerializer.Serialize(new { Start = start, End = end, submissionId, seconds })
            });
            await db.SaveChangesAsync(token);
            return true;
        }, ct);

    // All awards are serialized by the ticket lock. Subtract the union of covered intervals,
    // not their durations, because retries and interrupted sessions can overlap each other.
    internal static async Task<int> UncoveredSecondsAsync(IApplicationDbContext db, Guid ticketId,
        DateTime start, DateTime end, CancellationToken ct)
    {
        if (end <= start) return 0;
        var payloads = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == "ExamSystemFault" && a.Action == RoleplayAward &&
                a.EntityId == ticketId && a.CreatedAt > start && a.NewValues != null)
            .Select(a => a.NewValues!).ToListAsync(ct);
        var covered = await db.ExamRecoveryIncidents.AsNoTracking()
            .Where(i => i.TicketId == ticketId && i.Kind == "SESSION_INTERRUPTED" &&
                i.CompensationSeconds > 0 && i.ConsumedAt > start && i.DetectedAt < end)
            .Select(i => new Interval(i.DetectedAt, i.ConsumedAt!.Value)).ToListAsync(ct);
        foreach (var payload in payloads)
            if (JsonSerializer.Deserialize<Interval>(payload) is { } interval) covered.Add(interval);
        var cursor = start;
        var ticks = 0L;
        foreach (var interval in covered.OrderBy(i => i.Start))
        {
            if (interval.Start >= end) break;
            if (interval.End <= cursor) continue;
            if (interval.Start > cursor) ticks += (interval.Start - cursor).Ticks;
            cursor = interval.End;
        }
        if (cursor < end) ticks += (end - cursor).Ticks;
        return (int)Math.Min(OfficialExamRules.MaxRecoveryCompensatedSeconds, ticks / TimeSpan.TicksPerSecond);
    }
}
