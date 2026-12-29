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
    internal sealed record Permit(ExamRecoveryIncident? Manual);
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
        if (key.Length != 124 || !ticket.ExamStartedAt.HasValue || ticket.ExamDeadlineUtc <= now) return;
        var binding = Binding(ticket, key);
        var rows = await Anchors(db, ticket.Id, ticket.ExamStartedAt.Value).Select(x => x.NewValues).Take(32).ToListAsync(ct);
        if (rows.Count >= 32 || rows.Contains(binding)) return;
        db.AuditLogs.Add(new AuditLog { UserId = ticket.StudentId, EntityName = "StudentExamTicket",
            EntityId = ticket.Id, Action = Action, CreatedAt = now, NewValues = binding });
    }

    internal static bool Verify(OfflineSeal seal, Guid ticket, Guid question, Guid? item, string hash)
    {
        if (seal.Key is not { Length: 124 } || seal.Signature is not { Length: 88 } ||
            seal.ElapsedMs is < 0 or > 86400000) return false;
        try
        {
            using var verifier = ECDsa.Create();
            var bytes = Convert.FromBase64String(seal.Key);
            verifier.ImportSubjectPublicKeyInfo(bytes, out var read);
            var payload = FormattableString.Invariant($"{ticket}|{question}|{item?.ToString() ?? "-"}|{hash.ToLowerInvariant()}|{seal.ElapsedMs}");
            return read == bytes.Length && verifier.KeySize == 256 &&
                verifier.VerifyData(Encoding.UTF8.GetBytes(payload), Convert.FromBase64String(seal.Signature),
                    HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or ArgumentException) { return false; }
    }

    internal static async Task<Permit?> Check(IApplicationDbContext db, StudentExamTicket ticket, Guid question,
        Guid? item, string? hash, OfflineSeal? seal, DateTime now, CancellationToken ct, int turn = 0)
    {
        var manual = await RecoveryGate.Approval(db, ticket.Id, question, item, hash, ct, turn);
        if (manual != null) return new Permit(manual);
        if (seal == null || hash is not { Length: 64 } || ticket.ExamStartedAt == null ||
            ticket.ResumeState is not ("ACTIVE" or "SEALED_SYNC" or "SYNC_ONLY") || !Verify(seal, ticket.Id, question, item, hash))
            return null;
        var slot = await db.ExamSetQuestions.Where(q => db.OfficialExamSessionSets.Any(s => s.Id == ticket.SessionSetId && s.ExamSetId == q.ExamSetId) &&
            q.ExamQuestionId == question && q.StructureSlot != null)
            .Select(q => new { q.StructureSlot!.SectionId, q.StructureSlotId }).FirstOrDefaultAsync(ct);
        if (slot == null) return null;
        var section = await db.TicketSectionStates.AsNoTracking().SingleOrDefaultAsync(s =>
            s.TicketId == ticket.Id && s.SectionId == slot.SectionId, ct);
        if (section?.StartedAt == null || section.Status is not (TicketSectionStatus.InProgress or TicketSectionStatus.TimedOut)) return null;
        var task = await db.TicketSlotStates.AsNoTracking().SingleOrDefaultAsync(s =>
            s.TicketId == ticket.Id && s.SlotId == slot.StructureSlotId, ct);
        if (task?.AllocatedSeconds != null && (task.StartedAt == null || task.DeadlineUtc == null)) return null;
        if (task != null && task.Status is not (TicketSlotStatus.InProgress or TicketSlotStatus.TimedOut)) return null;
        var deadline = new DateTime?[] { ExamShiftWindow.EndFor(ticket), ticket.ExamDeadlineUtc, section.DeadlineUtc, task?.DeadlineUtc }
            .Where(x => x.HasValue).Select(x => TicketSectionClockHelper.AsUtc(x!.Value)).Min();
        if (now < deadline || now > deadline.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds)) return null;
        var binding = Binding(ticket, seal.Key);
        var anchors = await Anchors(db, ticket.Id, ticket.ExamStartedAt.Value).Select(x => new { x.CreatedAt, x.NewValues }).Take(32).ToListAsync(ct);
        var anchor = anchors.OrderBy(x => x.CreatedAt).FirstOrDefault(x => x.NewValues == binding);
        if (anchor == null || anchor.CreatedAt < ticket.ExamStartedAt) return null;
        var captured = TicketSectionClockHelper.AsUtc(anchor.CreatedAt).AddMilliseconds(seal.ElapsedMs);
        if (captured < section.StartedAt || captured < task?.StartedAt || captured > deadline) return null;
        return new Permit(null);
    }
}
