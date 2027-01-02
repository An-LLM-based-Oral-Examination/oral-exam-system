using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;


public static class PostShiftDelivery
{
    internal static void Consume(StudentExamTicket ticket, OfflineDelivery.Permit? permit, DateTime now)
    {
        if (permit?.PostShift == true)
        {
            ticket.Status = ExamTicketStatus.Submitted;
            ticket.PendingAnswerCount = Math.Max(0, ticket.PendingAnswerCount - 1);
        }
        RecoveryGate.Consume(permit?.Manual, now);
    }

    // Run under the same ticket decision lock, after persisting the answer and consuming its permit.
    public static async Task CompleteAsync(IApplicationDbContext db, StudentExamTicket ticket,
        DateTime now, CancellationToken ct)
    {
        if (!Candidate(ticket) || ticket.PendingAnswerCount != 0) return;
        var incidents = await db.OperationalIncidents().AsNoTracking().Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        if (incidents.Any(i => Waiting(i) || i.Status is "OPEN" or "APPROVED")) return;
        var verified = await VerifiedIds(db, incidents, ct);
        var deliveries = incidents.Where(i => verified.Contains(i.Id)).ToList();
        if (deliveries.Count == 0 || deliveries.Any(i => i.Status != "RESOLVED" || i.ConsumedAt == null)) return;

        var pending = await OfficialExamReconciliation05AHelper.GetPendingRequiredAuditIdsForTicketAsync(db, ticket.Id, ct);
        if (pending.Count == 0) return;
        var triggers = await db.AuditLogs.AsNoTracking().Where(l => pending.Contains(l.Id))
            .Select(l => l.NewValues).ToListAsync(ct);
        if (!triggers.All(IsDeliveryCase)) return;

        var snapshot = await db.StudentExamTickets.AsNoTracking().Include(t => t.Submissions)
            .Include(t => t.SessionSet).SingleAsync(t => t.Id == ticket.Id, ct);
        var receipts = await OfficialExamReconciliation05AHelper.BuildManifestForTicketAsync(db, snapshot, incidents, ct);
        if (receipts == null || receipts.Count == 0 ||
            receipts.Any(r => r.State == OfficialExamReconciliation05AHelper.StateMissingEvidence) ||
            deliveries.Any(i => !receipts.Any(r => r.QuestionId == i.QuestionId && r.QuestionItemId == i.QuestionItemId
                && r.FollowUpIndex == RecoveryGate.Turn(i.CaptureId)
                && r.State == OfficialExamReconciliation05AHelper.StateReceived
                && string.Equals(r.Sha256, RecoveryGate.Hash(i.CaptureId), StringComparison.OrdinalIgnoreCase)))) return;

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(), EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
            EntityId = ticket.Id, Action = OfficialExamReconciliation05AHelper.ActionResolved, CreatedAt = now,
            NewValues = JsonSerializer.Serialize(new { ticketId = ticket.Id, resolvedRequiredAuditIds = pending,
                resolutionDecision = "AUTO_RECEIVED", received = deliveries.Count })
        });
        await db.SaveChangesAsync(ct);
    }

    private static bool IsDeliveryCase(string? payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return false;
        try
        {
            using var doc = JsonDocument.Parse(payload);
            return doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("trigger", out var trigger)
                && trigger.ToString() is "MISSING_EVIDENCE" or "UNRESOLVED_INCIDENT";
        }
        catch (JsonException) { return false; }
    }

    public const string Proof = "POST_SHIFT_SEAL_VERIFIED";
    internal static bool Eligible(StudentExamTicket t) =>
        t.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded &&
        !t.IsLocked && t.GradesPublishedAt == null && t.Shift?.GradingFinalizedAt == null;

    internal static bool Candidate(StudentExamTicket t) =>
        t.Shift?.Status == ExamShiftWindow.Completed && Eligible(t);

    internal static Task<bool> Verified(IApplicationDbContext db, Guid id, CancellationToken ct) =>
        db.AuditLogs.AnyAsync(x => x.EntityName == "exam_recovery_incidents" && x.EntityId == id && x.Action == Proof, ct);

    internal static async Task<HashSet<Guid>> VerifiedIds(IApplicationDbContext db, IEnumerable<ExamRecoveryIncident> rows, CancellationToken ct)
    {
        var ids = rows.Select(i => i.Id).ToArray();
        if (ids.Length == 0) return [];
        return (await db.AuditLogs.Where(x => x.EntityName == "exam_recovery_incidents" && x.EntityId.HasValue
            && ids.Contains(x.EntityId.Value) && x.Action == Proof).Select(x => x.EntityId!.Value).ToListAsync(ct)).ToHashSet();
    }
    internal static bool Waiting(ExamRecoveryIncident row) =>
        row.ConsumedAt == null && row.Status is "FORWARDED" or "LATE_ALLOWED" or "UPLOAD_REJECTED";
}

public sealed partial class RecoveryHandler
{
    private async Task<string?> RegisterPostShift(StudentExamTicket ticket, List<ExamRecoveryIncident> incidents,
        IncidentReport input, DateTime now, CancellationToken ct)
    {
        if (input.Kind is not ("UPLOAD_PENDING" or "SYNC_TIMEOUT") || input.QuestionId is not Guid question ||
            input.Seal == null || input.CaptureId is not { Length: 64 } hash || !hash.All(Uri.IsHexDigit)
            || await OfflineDelivery.Check(db, ticket, question, input.QuestionItemId, hash, input.Seal, now, ct,
                input.FollowUpIndex, reporting: true) == null)
            return "INVALID_SEAL";
        var key = RecoveryGate.DeliveryKey(hash, input.FollowUpIndex);
        var row = incidents.FirstOrDefault(i => i.QuestionId == question && i.QuestionItemId == input.QuestionItemId &&
            i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" && RecoveryGate.Turn(i.CaptureId) == input.FollowUpIndex);
        if (row != null && (row.CaptureId != key || row.Status is "REJECTED" or "RESOLVED" || row.ConsumedAt != null))
            return "INCIDENT_CONFLICT";
        if (row != null && await PostShiftDelivery.Verified(db, row.Id, ct)) return null;
        if (await db.ExamQuestionSubmissions.AnyAsync(s => s.TicketId == ticket.Id && s.ExamQuestionId == question &&
            s.QuestionItemId == input.QuestionItemId && s.FollowUpIndex == input.FollowUpIndex && s.GradingStatus != "draft", ct)
            || await db.AuditLogs.AnyAsync(l => l.EntityId == ticket.Id && l.Action == OfficialExamReconciliation05AHelper.ActionResolved, ct))
            return "INCIDENT_CONFLICT";
        if (row == null)
        {
            row = new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = ticket.Id, Kind = input.Kind,
                QuestionId = question, QuestionItemId = input.QuestionItemId, CaptureId = key,
                DetectedAt = now, ReportedAt = now };
            incidents.Add(row);
            db.ExamRecoveryIncidents.Add(row);
        }
        var verified = await PostShiftDelivery.VerifiedIds(db, incidents, ct);
        var previous = incidents.Where(i => verified.Contains(i.Id)).ToList();
        var approval = previous.FirstOrDefault(i => i.Status == "LATE_ALLOWED" && i.ConsumedAt == null)
            ?? (ticket.PendingAnswerCount > 0 ? previous.FirstOrDefault(i => i.ConsumedAt != null) : null);
        if (approval != null && !previous.Any(i => i.Status == "REJECTED"))
        {
            row.Status = "LATE_ALLOWED";
            row.ResolvedBy = approval.ResolvedBy;
            row.ResolvedAt = now;
            db.AuditLogs.Add(new AuditLog { EntityName = Entity, EntityId = row.Id, Action = "POST_SHIFT_AUTO_ALLOWED",
                CreatedAt = now, NewValues = JsonSerializer.Serialize(new { sourceIncidentId = approval.Id }) });
        }
        else row.Status = "FORWARDED";
        ticket.PendingAnswerCount = Math.Max(ticket.PendingAnswerCount,
            incidents.Count(i => PostShiftDelivery.Waiting(i) && (verified.Contains(i.Id) || i.Id == row.Id)));
        db.AuditLogs.Add(new AuditLog { Id = Guid.NewGuid(), UserId = ticket.StudentId, Action = PostShiftDelivery.Proof,
            EntityName = Entity, EntityId = row.Id, CreatedAt = now, NewValues = JsonSerializer.Serialize(input.Seal) });
        await OfficialExamReconciliation05AHelper.EnsureRequiredAuditAsync(db, ticket.Id, ticket.StudentId,
            "MISSING_EVIDENCE", new { incidentId = row.Id }, now, ct);
        await db.SaveChangesAsync(ct);
        return null;
    }

    private async Task<Result<object>> DecideAfterClose(StudentExamTicket ticket, ExamRecoveryIncident incident,
        Guid actor, RecoveryDecision decision, DateTime now, CancellationToken ct)
    {
        var rows = await db.OperationalIncidents().Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        var ids = await PostShiftDelivery.VerifiedIds(db, rows, ct);
        var group = rows.Where(i => ids.Contains(i.Id) && PostShiftDelivery.Waiting(i)).ToArray();
        if (!group.Any(i => i.Id == incident.Id) || decision.Action is not ("ALLOW_LATE" or "REJECT")
            || (decision.Action == "ALLOW_LATE" && group.All(i => i.Status == "LATE_ALLOWED"))
            || (await OfficialExamReconciliation05AHelper.GetPendingRequiredAuditIdsForTicketAsync(db, ticket.Id, ct)).Count == 0)
            return Fail("INCIDENT_NOT_OPEN");
        foreach (var row in group)
        {
            row.Status = decision.Action == "ALLOW_LATE" ? "LATE_ALLOWED" : "REJECTED";
            row.Reason = decision.Reason;
            row.ResolvedBy = actor;
            row.ResolvedAt = now;
            db.AuditLogs.Add(new AuditLog { EntityName = Entity, EntityId = row.Id, UserId = actor,
                CreatedAt = now, Action = decision.Action, NewValues = JsonSerializer.Serialize(decision) });
        }
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(incident.Id);
    }
}
