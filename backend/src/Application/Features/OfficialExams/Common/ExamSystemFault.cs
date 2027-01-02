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
    private enum FailureStage { Generation, SpeechRetry, SpeechFallback }

    // Called only from the server-side STT/dialogue/speech pipeline on a failed operation.
    // Neither the client nor its clock can choose a fault start, end or duration.
    public static Task RecordRoleplayFaultAsync(IApplicationDbContext db, Guid ticketId, Guid submissionId,
        Guid? sectionId, Guid? slotId, DateTime start, DateTime end, Guid correlation, CancellationToken ct) =>
        RecordFaultAsync(db, ticketId, submissionId, sectionId, slotId, start, end, FailureStage.Generation, correlation, ct);

    internal static Task RecordDualSpeechFaultAsync(IApplicationDbContext db, Guid ticketId, Guid submissionId,
        ResolvedSlotRuntimeConfig slot, DateTime start, DateTime end, bool fallback, CancellationToken ct) =>
        RecordFaultAsync(db, ticketId, submissionId, slot.SectionId, slot.StructureSlotId, start, end,
            fallback ? FailureStage.SpeechFallback : FailureStage.SpeechRetry, null, ct);

    private static Task RecordFaultAsync(IApplicationDbContext db, Guid ticketId, Guid submissionId,
        Guid? sectionId, Guid? slotId, DateTime start, DateTime end, FailureStage stage, Guid? correlation, CancellationToken ct) =>
        db.ExecuteTicketDecisionAsync(ticketId, async token =>
        {
            // Audio + Text synthesis happens after a successful text reply, under its own reservation.
            var turn = await db.ExamQuestionSubmissions.FirstOrDefaultAsync(s => s.TicketId == ticketId &&
                s.Id == submissionId && s.RoleplayResponseMode != null &&
                (stage == FailureStage.Generation
                    ? s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing &&
                      s.FollowUpCorrelationId == correlation
                    : s.RoleplayResponseMode == "AUDIO_AND_TEXT" && s.RoleplayPlaybackState == "NOT_PLAYED" &&
                      s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusGenerated &&
                      s.GeneratedFollowUpAudioObjectKey == null), token);
            if (turn is null) return false;
            var reservation = stage == FailureStage.Generation
                ? turn.FollowUpGenerationStartedAt : turn.RoleplayAudioAttemptedAt;
            if (reservation is not DateTime claimed || end < claimed) return false;
            if (start < claimed) start = claimed;
            var ticket = await db.StudentExamTickets.Include(t => t.Shift)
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

            // Keep an audit trail even if the failure was shorter than a second or the shift has no headroom.
            if (stage == FailureStage.SpeechFallback)
            {
                db.AuditLogs.Add(new AuditLog
                {
                    EntityName = "ExamSystemFault", Action = "ROLEPLAY_TTS_FALLBACK",
                    EntityId = ticketId, UserId = ticket.StudentId, CreatedAt = end,
                    NewValues = JsonSerializer.Serialize(new { submissionId, Start = start, End = end })
                });
                await db.SaveChangesAsync(token);
            }

            var section = sections.SingleOrDefault(s => s.SectionId == sectionId);
            var slot = slots.SingleOrDefault(s => s.SlotId == slotId);
            // A different task is not available during an active conversation.
            var shiftEnd = TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);
            if (end > shiftEnd) end = shiftEnd;
            if (end <= start) return false;

            var seconds = await UncoveredSecondsAsync(db, ticketId, start, end, token);
            var headroom = Math.Max(0, (int)Math.Floor((shiftEnd - deadline).TotalSeconds));
            seconds = Math.Min(seconds, headroom);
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
        var covered = await db.OperationalIncidents().AsNoTracking()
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
        return (int)(ticks / TimeSpan.TicksPerSecond);
    }
}
