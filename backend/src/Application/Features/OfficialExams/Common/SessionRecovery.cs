using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed partial class RecoveryHandler
{
    private static ExamRecoveryIncident? PendingSession(IEnumerable<ExamRecoveryIncident> incidents) =>
        incidents.SingleOrDefault(i => i.Kind == "SESSION_INTERRUPTED" && i.Status is "OPEN" or "FORWARDED" or "APPROVED");

    private ExamRecoveryIncident OpenSession(StudentExamTicket ticket, Guid id, DateTime now, IncidentReport? signal)
    {
        // Bound untrusted device time by the latest server contact. A long offline period
        // alone is not evidence that the student was unable to work.
        var last = ticket.LastSyncAt ?? now;
        var detected = signal?.CaptureId is not null ? signal.DetectedAt.UtcDateTime : last;
        if (detected < last || detected > now) detected = last;
        if (last < now.AddSeconds(-45) && signal?.CaptureId == null) detected = now;
        if (detected < ticket.ExamStartedAt || detected > now) detected = now;
        var item = new ExamRecoveryIncident {
            Id = id, TicketId = ticket.Id, Kind = "SESSION_INTERRUPTED",
            DetectedAt = detected, ReportedAt = now
        };
        db.ExamRecoveryIncidents.Add(item);
        ticket.ResumeState = "HOLD";
        return item;
    }

    private async Task<Result<object>> ForwardFromRoom(RecoveryRequest req, CancellationToken ct)
    {
        var ticket = await db.StudentExamTickets.Include(t => t.Shift)
            .SingleOrDefaultAsync(t => t.Id == req.TargetId && t.ShiftId == req.ShiftId, ct);
        if (ticket == null || ticket.Shift.ProctorUserId != req.ActorId) return Fail("FORBIDDEN");
        if (ticket.ResumeState is not ("ACTIVE" or "HOLD") || ticket.ExamStartedAt == null ||
            string.IsNullOrWhiteSpace(req.Decision?.Reason) || req.Decision.Reason.Trim().Length > 500)
            return Fail("INVALID_REQUEST");
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var items = await db.ExamRecoveryIncidents.Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        var item = PendingSession(items) ?? OpenSession(ticket, Guid.NewGuid(), now, null);
        return await DecideSession(ticket, item, req.ActorId, req.Decision, false, now, ct);
    }

    private async Task<Result<object>> DecideSession(StudentExamTicket ticket, ExamRecoveryIncident item,
        Guid actor, RecoveryDecision action, bool officer, DateTime now, CancellationToken ct)
    {
        if (ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress || ticket.ExamStartedAt == null ||
            ticket.Shift.Status != ExamShiftWindow.InProgress || ticket.ResumeState != "HOLD")
            return Fail("INCIDENT_NOT_OPEN");
        switch (action.Action)
        {
            case "FORWARD" when !officer && ticket.Shift.ProctorUserId == actor && item.Status == "OPEN":
                item.Status = "FORWARDED";
                break;
            case "APPROVE_RESUME" or "DENY_RESUME" when officer && item.Status == "FORWARDED":
                var approved = action.Action == "APPROVE_RESUME";
                item.Status = approved ? "APPROVED" : "DENIED";
                ticket.ResumeState = approved ? "RESUME_READY" : "BLOCKED";
                item.ResolvedAt = now;
                item.ResolvedBy = actor;
                item.Reason = action.Reason.Trim();
                break;
            default: return Fail("FORBIDDEN");
        }
        AuditSession(item.Id, actor, action, now);
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(item.Id);
    }

    private void AuditSession(Guid id, Guid actor, RecoveryDecision decision, DateTime now) =>
        db.AuditLogs.Add(new AuditLog {
            EntityName = Entity, EntityId = id, UserId = actor, CreatedAt = now,
            Action = decision.Action, NewValues = JsonSerializer.Serialize(decision)
        });

    private string? Resume(StudentExamTicket ticket, List<ExamRecoveryIncident> incidents, Guid id, DateTime now)
    {
        var item = incidents.SingleOrDefault(i => i.Id == id && i.Kind == "SESSION_INTERRUPTED");
        if (item == null) return "INVALID_INCIDENT";
        if (item.Status == "RESUMED" && ticket.ResumeState == "ACTIVE") return null;
        if (ticket.ResumeState != "RESUME_READY" || item.Status != "APPROVED" || item.ResolvedAt == null)
            return "RESUME_NOT_APPROVED";
        var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        if (deadline == null || deadline <= item.DetectedAt) return "EXAM_ENDED";
        // At most two minutes of hand-off after approval. Waiting longer does not add exam time.
        var end = TicketSectionClockHelper.MinUtc(now, item.ResolvedAt.Value.AddMinutes(2));
        var seconds = Math.Max(0, (int)(end - item.DetectedAt).TotalSeconds);
        ticket.CompensatedSeconds += seconds;
        ticket.ExamDeadlineUtc = deadline.Value.AddSeconds(seconds);
        foreach (var section in ticket.SectionStates.Where(x => x.Status == TicketSectionStatus.InProgress && x.DeadlineUtc > item.DetectedAt))
            section.DeadlineUtc = section.DeadlineUtc?.AddSeconds(seconds);
        foreach (var slot in ticket.SlotStates.Where(x => x.Status == TicketSlotStatus.InProgress && x.DeadlineUtc > item.DetectedAt))
            slot.DeadlineUtc = slot.DeadlineUtc?.AddSeconds(seconds);
        item.CompensationSeconds = seconds;
        item.ConsumedAt = now;
        item.Status = "RESUMED";
        ticket.ResumeState = "ACTIVE";
        AuditSession(item.Id, ticket.StudentId, new RecoveryDecision("RESUME", $"Bù {seconds} giây"), now);
        return null;
    }
}
