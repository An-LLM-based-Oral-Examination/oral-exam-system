using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

// The isolated preload starts a monotonic clock before registering its ephemeral key.
// This is software evidence from the bound kiosk, not hardware attestation.
internal static class OfflineDelivery
{
    internal sealed record Permit(ExamRecoveryIncident? Manual, bool PostShift = false);
    private const string FinalAction = "KIOSK_FINAL_HANDOFF";

    internal static void RecordFinalHandoff(IApplicationDbContext db, StudentExamTicket ticket, DateTime now)
    {
        db.AuditLogs.Add(new AuditLog { Id = Guid.NewGuid(), UserId = ticket.StudentId,
            EntityName = "StudentExamTicket", EntityId = ticket.Id, Action = FinalAction,
            CreatedAt = now, NewValues = Binding(ticket, FinalAction) });
    }

    private const string Action = "KIOSK_SEAL_ANCHOR";
    private static string Binding(StudentExamTicket t, string key) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{t.Id}|{t.DeviceUnlockCount}|{t.DeviceId}|{key}")));

    private static IQueryable<AuditLog> Anchors(IApplicationDbContext db, Guid id, DateTime attemptStartedAtUtc)
    {
        var floorUtc = TicketSectionClockHelper.AsUtc(attemptStartedAtUtc);
        return db.AuditLogs.AsNoTracking().Where(x =>
            x.EntityName == "StudentExamTicket"
            && x.EntityId == id
            && x.Action == Action
            && x.CreatedAt >= floorUtc);
    }

    internal static async Task Register(IApplicationDbContext db, StudentExamTicket ticket, string key, DateTime now, CancellationToken ct)
    {
        if (ticket.ResumeState is "SEALED_SYNC" or "SYNC_ONLY" || key.Length != 124 || !ticket.ExamStartedAt.HasValue || ticket.ExamDeadlineUtc <= now) return;
        var binding = Binding(ticket, key);
        var rows = await Anchors(db, ticket.Id, ticket.ExamStartedAt.Value).Select(x => x.NewValues).Take(32).ToListAsync(ct);
        if (rows.Count >= 32 || rows.Contains(binding)) return;
        db.AuditLogs.Add(new AuditLog { UserId = ticket.StudentId, EntityName = "StudentExamTicket",
            EntityId = ticket.Id, Action = Action, CreatedAt = now, NewValues = binding });
    }

    internal static bool Verify(OfflineSeal seal, Guid ticket, Guid question, Guid? item, string hash)
    {
        if (seal.FollowUpIndex < 0 || (seal.FollowUpIndex > 0) != seal.ParentSubmissionId.HasValue ||
            seal.ParentSubmissionId == Guid.Empty || seal.Key is not { Length: 124 } || seal.Signature is not { Length: 88 } ||
            seal.ElapsedMs is < 0 or > 86400000) return false;
        try
        {
            using var verifier = ECDsa.Create();
            var bytes = Convert.FromBase64String(seal.Key);
            verifier.ImportSubjectPublicKeyInfo(bytes, out var read);
            var payload = FormattableString.Invariant($"{ticket}|{question}|{item?.ToString() ?? "-"}|{hash.ToLowerInvariant()}|{seal.ElapsedMs}");
            // Root answers retain the V3 payload. A child seal is specific to its exact predecessor.
            if (seal.FollowUpIndex > 0)
                payload += FormattableString.Invariant($"|{seal.FollowUpIndex}|{seal.ParentSubmissionId:D}");
            return read == bytes.Length && verifier.KeySize == 256 &&
                verifier.VerifyData(Encoding.UTF8.GetBytes(payload), Convert.FromBase64String(seal.Signature),
                    HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or ArgumentException) { return false; }
    }

    internal static async Task<Permit?> Check(IApplicationDbContext db, StudentExamTicket ticket, Guid question,
        Guid? item, string? hash, OfflineSeal? seal, DateTime now, CancellationToken ct, int turn = 0, bool reporting = false)
    {
        var shift = ticket.Shift;
        if (shift is null && ticket.ShiftId != Guid.Empty)
        {
            shift = await db.RealExamSessionShifts
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, ct);
        }

        var closed = shift?.Status == ExamShiftWindow.Completed;
        if (closed && (!PostShiftDelivery.Eligible(ticket) || shift!.GradingFinalizedAt.HasValue)) return null;
        if (shift is null || (!closed && !ExamShiftWindow.IsOpenStatus(shift.Status)))
        {
            return null;
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(now);
        var shiftEndUtc = shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(shift.EndTime)
            : (DateTime?)null;
        var retryCutoffUtc = shiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        if (!closed && retryCutoffUtc.HasValue && nowUtc > retryCutoffUtc.Value)
        {
            return null;
        }

        var manual = await RecoveryGate.Approval(db, ticket.Id, question, item, hash, ct, turn);
        if (!closed && manual != null) return new Permit(manual);
        if (closed && !reporting && (manual == null || !await PostShiftDelivery.Verified(db, manual.Id, ct))) return null;
        if (seal == null || seal.FollowUpIndex != turn || hash is not { Length: 64 } || ticket.ExamStartedAt == null ||
            ticket.ResumeState is not ("ACTIVE" or "SEALED_SYNC" or "SYNC_ONLY") || !Verify(seal, ticket.Id, question, item, hash))
            return null;
        var slot = await db.ExamSetQuestions.Where(q => db.OfficialExamSessionSets.Any(s => s.Id == ticket.SessionSetId && s.ExamSetId == q.ExamSetId) &&
            q.ExamQuestionId == question && q.StructureSlot != null)
            .Select(q => new { q.StructureSlot!.SectionId, q.StructureSlotId }).FirstOrDefaultAsync(ct);
        if (slot == null) return null;
        var section = await db.TicketSectionStates.AsNoTracking().SingleOrDefaultAsync(s =>
            s.TicketId == ticket.Id && s.SectionId == slot.SectionId, ct);
        if (section?.StartedAt == null || (!closed || section.Status != TicketSectionStatus.Completed) && section.Status is not (TicketSectionStatus.InProgress or TicketSectionStatus.TimedOut)) return null;
        var task = await db.TicketSlotStates.AsNoTracking().SingleOrDefaultAsync(s =>
            s.TicketId == ticket.Id && s.SlotId == slot.StructureSlotId, ct);
        if (task?.AllocatedSeconds != null && (task.StartedAt == null || task.DeadlineUtc == null)) return null;
        if (task != null && (!closed || task.Status != TicketSlotStatus.Completed) && task.Status is not (TicketSlotStatus.InProgress or TicketSlotStatus.TimedOut)) return null;
        var deadlineCandidates = new DateTime?[] { shiftEndUtc, ticket.ExamDeadlineUtc, section.DeadlineUtc, task?.DeadlineUtc }
            .Where(x => x.HasValue)
            .Select(x => TicketSectionClockHelper.AsUtc(x!.Value))
            .ToList();
        if (deadlineCandidates.Count == 0) return null;
        var deadline = deadlineCandidates.Min();
        var effectiveCutoff = retryCutoffUtc ?? deadline.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        if (closed)
        {
            foreach (var end in new[] { section.CompletedAt, task?.CompletedAt, ticket.SubmittedAt })
                if (end.HasValue && TicketSectionClockHelper.AsUtc(end.Value) < deadline)
                    deadline = TicketSectionClockHelper.AsUtc(end.Value);
        }
        if (!closed && nowUtc > effectiveCutoff) return null;
        // An early final handoff can only shorten the existing capture window.
        if (ticket.ResumeState == "SEALED_SYNC")
        {
            var device = Binding(ticket, FinalAction);
            var started = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt.Value);
            var handoff = await db.AuditLogs.AsNoTracking().Where(x => x.EntityName == "StudentExamTicket"
                && x.EntityId == ticket.Id && x.Action == FinalAction && x.NewValues == device && x.CreatedAt >= started)
                .OrderBy(x => x.CreatedAt).Select(x => (DateTime?)x.CreatedAt).FirstOrDefaultAsync(ct);
            if (handoff.HasValue && handoff.Value < deadline) deadline = TicketSectionClockHelper.AsUtc(handoff.Value);
        }
        if (nowUtc < deadline) return null;
        var binding = Binding(ticket, seal.Key);
        var anchors = await Anchors(db, ticket.Id, ticket.ExamStartedAt.Value).Select(x => new { x.CreatedAt, x.NewValues }).Take(32).ToListAsync(ct);
        var anchor = anchors.OrderBy(x => x.CreatedAt).FirstOrDefault(x => x.NewValues == binding);
        if (anchor == null || TicketSectionClockHelper.AsUtc(anchor.CreatedAt) < TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt.Value)) return null;
        var captured = TicketSectionClockHelper.AsUtc(anchor.CreatedAt).AddMilliseconds(seal.ElapsedMs);
        if (captured < TicketSectionClockHelper.AsUtc(section.StartedAt.Value)
            || (task?.StartedAt != null && captured < TicketSectionClockHelper.AsUtc(task.StartedAt.Value))
            || captured > deadline)
            return null;
        if (turn > 0 && !await db.ExamQuestionSubmissions.AsNoTracking().AnyAsync(p =>
            p.Id == seal.ParentSubmissionId && p.TicketId == ticket.Id && p.ExamQuestionId == question &&
            p.QuestionItemId == item && p.FollowUpIndex == turn - 1 && p.RoleplayResponseMode != null &&
            p.GeneratedFollowUpPrompt != null && p.GeneratedFollowUpPrompt.Trim() != "" &&
            p.AudioVerifiedAt != null && p.SubmittedAt <= captured, ct)) return null;
        return closed ? new Permit(manual, true) : new Permit(null);
    }
}
