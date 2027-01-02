using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static partial class RecoveryGate
{
    // Keep existing turn-zero keys. Scope later permissions to one Roleplay turn.
    internal static string DeliveryKey(string hash, int turn) =>
        (turn == 0 ? "" : FormattableString.Invariant($"{turn}:")) + hash.ToLowerInvariant();

    internal static int Turn(string? key)
    {
        var separator = key?.IndexOf(':') ?? -1;
        return separator > 0 && int.TryParse(key![..separator], out var turn) ? turn : 0;
    }

    internal static string? Hash(string? key) => key == null || Turn(key) == 0 ? key : key[(key.IndexOf(':') + 1)..];

    internal static async Task<bool> BlocksUpload(IApplicationDbContext db, Guid ticket, Guid question,
        Guid? item, int turn, string? hash, CancellationToken ct)
    {
        var locks = await db.OperationalIncidents().AsNoTracking().Where(i =>
            i.TicketId == ticket && i.QuestionId == question && i.QuestionItemId == item &&
            (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING") && i.CaptureId != null)
            .Select(i => new { i.CaptureId, i.Status, i.ConsumedAt }).ToListAsync(ct);
        return locks.Any(i => Turn(i.CaptureId) == turn &&
            ((i.Status != "LATE_ALLOWED" && !i.ConsumedAt.HasValue) || hash == null ||
             !string.Equals(Hash(i.CaptureId), hash, StringComparison.OrdinalIgnoreCase)));
    }
}

public sealed partial class RecoveryHandler
{
    private static bool Groupable(string kind, string status) =>
        kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" or "NO_VALID_RECORDING" &&
        status is "OPEN" or "FORWARDED" or "UPLOAD_REJECTED" or "LATE_ALLOWED";

    private async Task<Result<object>> DecideDelivery(StudentExamTicket ticket, ExamRecoveryIncident incident,
        Guid actor, RecoveryDecision decision, bool officer, DateTime now, CancellationToken ct)
    {
        if (officer && PostShiftDelivery.Candidate(ticket))
            return await DecideAfterClose(ticket, incident, actor, decision, now, ct);
        if (ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
            return Fail("INCIDENT_NOT_OPEN");
        if (!officer && decision.Action == "FORWARD" && incident.Status == "FORWARDED")
            return Result<object>.Success(incident.Id);
        if (officer && incident.Status is not ("FORWARDED" or "UPLOAD_REJECTED") || !officer && incident.Status != "OPEN")
            return Fail("INCIDENT_NOT_OPEN");

        var next = decision.Action switch
        {
            "FORWARD" when !officer => "FORWARDED",
            "ALLOW_LATE" when officer && incident.Kind != "NO_VALID_RECORDING" => "LATE_ALLOWED",
            "RESOLVE" when officer && incident.Kind == "NO_VALID_RECORDING" => "RESOLVED",
            "REJECT" when officer => "REJECTED",
            _ => null
        };
        if (next == null) return Fail("INVALID_DECISION");
        // One operational request per ticket/kind/stage. Each answer keeps its own single-use permit and audit.
        var group = await db.OperationalIncidents().Where(i => i.TicketId == ticket.Id && i.Kind == incident.Kind &&
            i.Status == incident.Status).ToListAsync(ct);
        if (next == "LATE_ALLOWED" && group.Any(i => i.QuestionId.HasValue &&
            (RecoveryGate.Hash(i.CaptureId) is not { Length: 64 } hash || !hash.All(Uri.IsHexDigit))))
            return Fail("INVALID_HASH");
        foreach (var row in group)
        {
            row.Status = next;
            row.Reason = decision.Reason;
            if (officer)
            {
                row.ResolvedBy = actor;
                row.ResolvedAt = now;
            }
            db.AuditLogs.Add(new AuditLog { EntityName = Entity, EntityId = row.Id, UserId = actor,
                CreatedAt = now, Action = decision.Action, NewValues = JsonSerializer.Serialize(decision) });
        }
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(incident.Id);
    }
}
