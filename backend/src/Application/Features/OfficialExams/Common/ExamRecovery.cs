using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record IncidentReport(Guid Id, string Kind, DateTimeOffset DetectedAt,
    Guid? QuestionId = null, Guid? QuestionItemId = null, string? CaptureId = null);
public sealed record SyncReport(int PendingCount, IncidentReport? Incident = null);
public sealed record RecoveryDecision(string Action, string Reason);
public sealed record RecoveryRequest(Guid ActorId, Guid TargetId, SyncReport? Report = null,
    RecoveryDecision? Decision = null, string? DeviceId = null, string? SessionToken = null, Guid? ShiftId = null, Guid? ResumeId = null) : IRequest<Result<object>>;

public static class RecoveryGate
{
    // The server must already possess exactly this text. No client timestamp extends the editing window.
    public static bool CanFinalizeSavedDraft(StudentExamTicket ticket, ExamQuestionSubmission? saved,
        string? text, int? version, TicketSectionState? section, TicketSlotState? slot, DateTime now)
    {
        var utcNow = TicketSectionClockHelper.AsUtc(now);
        if (saved == null || saved.GradingStatus != "draft" || ticket.LastSyncAt == null ||
            text == null || text != saved.WrittenAnswerText || !version.HasValue || version < saved.DraftVersion ||
            !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status) || utcNow < TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime) ||
            section?.Status is TicketSectionStatus.Completed or TicketSectionStatus.NotStarted ||
            slot?.Status is TicketSlotStatus.Completed or TicketSlotStatus.NotStarted) return false;
        var deadline = new DateTime?[] { ExamShiftWindow.EndFor(ticket), ticket.ExamDeadlineUtc, section?.DeadlineUtc, slot?.DeadlineUtc }
            .Where(d => d.HasValue)
            .Select(d => TicketSectionClockHelper.AsUtc(d!.Value))
            .Min();
        var submittedAt = TicketSectionClockHelper.AsUtc(saved.SubmittedAt);
        return submittedAt <= deadline && utcNow >= deadline &&
            utcNow <= deadline.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
    }

    public static string WritingHash(string text) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
        System.Text.Encoding.UTF8.GetBytes(text.TrimEnd()))).ToLowerInvariant();

    public static string? DecodeHash(string? encoded)
    {
        Span<byte> hash = stackalloc byte[32];
        return encoded != null && Convert.TryFromBase64String(encoded, hash, out var n) && n == 32
            ? Convert.ToHexString(hash).ToLowerInvariant() : null;
    }

    public static Task<ExamRecoveryIncident?> Approval(IApplicationDbContext db, Guid ticket, Guid question,
        Guid? item, string? hash, CancellationToken ct)
    {
        if (hash is not { Length: 64 }) return Task.FromResult<ExamRecoveryIncident?>(null);
        var normalizedHash = hash.ToLowerInvariant();
        return db.ExamRecoveryIncidents.FirstOrDefaultAsync(i => i.TicketId == ticket && i.QuestionId == question &&
            i.QuestionItemId == item && i.Kind == "SYNC_TIMEOUT" && i.Status == "LATE_ALLOWED" &&
            i.CaptureId != null && i.CaptureId.ToLower() == normalizedHash && i.ConsumedAt == null, ct);
    }

    public static void Consume(ExamRecoveryIncident? approval, DateTime now)
    {
        if (approval == null) return;
        approval.Status = "RESOLVED";
        approval.ConsumedAt = now;
    }

    public static Task<bool> BlocksClose(IApplicationDbContext db, Guid shiftId, CancellationToken ct) =>
        db.StudentExamTickets.AnyAsync(t => t.ShiftId == shiftId &&
            ((t.Status == ExamTicketStatus.InProgress && (t.PendingAnswerCount > 0 || t.LastSyncAt != null)) ||
             db.ExamRecoveryIncidents.Any(i => i.TicketId == t.Id &&
                 (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "APPROVED" || i.Status == "LATE_ALLOWED"))), ct);

    public static Task<bool> BlocksTransfer(IApplicationDbContext db, Guid ticketId, CancellationToken ct) =>
        db.ExamRecoveryIncidents.AnyAsync(i => i.TicketId == ticketId &&
            (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "APPROVED" || i.Status == "DENIED" || i.Status == "LATE_ALLOWED" || (i.Status == "RECORDING_GRANTED" && i.ConsumedAt == null)), ct);

    public static async Task AcceptRecording(IApplicationDbContext db, Guid ticketId, Guid questionId, Guid? itemId,
        DateTime now, CancellationToken ct)
    {
        var matches = await db.ExamRecoveryIncidents.Where(i => i.TicketId == ticketId && i.QuestionId == questionId
            && i.QuestionItemId == itemId && (i.Kind == "RECORDING_INTERRUPTED" || i.Kind == "RECORDING_REFUND") && i.ConsumedAt == null).ToListAsync(ct);
        foreach (var i in matches)
        {
            i.ConsumedAt = now;
            if (i.Status == "OPEN") { i.Status = "RESOLVED"; i.ResolvedAt = now; }
        }
    }
}

public sealed partial class RecoveryHandler(IApplicationDbContext db, TimeProvider? clock = null)
    : IRequestHandler<RecoveryRequest, Result<object>>
{
    private const string Entity = "exam_recovery_incidents";
    private static Result<object> Fail(string message) => Result<object>.Failure(message);

    public async Task<Result<object>> Handle(RecoveryRequest req, CancellationToken ct)
    {
        var role = await db.Users.Where(u => u.Id == req.ActorId && u.IsActive).Select(u => u.Role).SingleOrDefaultAsync(ct);
        if (req.Report is not null)
        {
            if (role != UserRole.Student) return Fail("FORBIDDEN");
            return await db.ExecuteTicketDecisionAsync(req.TargetId, token => Report(req, token), ct);
        }
        if (role is not (UserRole.Proctor or UserRole.ExaminationOfficer)) return Fail("FORBIDDEN");
        var eo = role == UserRole.ExaminationOfficer;
        if (req.ShiftId.HasValue && req.Decision?.Action == "FORWARD" && !eo)
            return await db.ExecuteTicketDecisionAsync(req.TargetId, token => ForwardFromRoom(req, token), ct);
        if (req.Decision is not null)
        {
            var ticketId = await db.ExamRecoveryIncidents.Where(i => i.Id == req.TargetId)
                .Select(i => i.TicketId).SingleOrDefaultAsync(ct);
            if (ticketId == Guid.Empty) return Fail("NOT_FOUND");
            return await db.ExecuteTicketDecisionAsync(ticketId, token => Decide(req, ticketId, eo, token), ct);
        }

        var shift = await db.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.Id == req.TargetId)
            .Select(s => new { s.ProctorUserId })
            .SingleOrDefaultAsync(ct);
        if (shift is null) return Fail("NOT_FOUND");
        if (!eo && shift.ProctorUserId != req.ActorId) return Fail("FORBIDDEN");

        var tickets = await db.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == req.TargetId)
            .OrderBy(t => t.SeatNumber).ToListAsync(ct);
        var ids = tickets.Select(t => t.Id).ToArray();
        var incidents = await db.ExamRecoveryIncidents.AsNoTracking().Where(i => ids.Contains(i.TicketId)).ToListAsync(ct);
        var keys = incidents.Select(i => i.Id).ToArray();
        var logs = await db.AuditLogs.AsNoTracking().Where(l => l.EntityName == Entity && l.EntityId.HasValue &&
            keys.Contains(l.EntityId.Value)).OrderBy(l => l.CreatedAt).ToListAsync(ct);
        return Result<object>.Success(tickets.Select(t => new {
            ticketId = t.Id, t.ResumeState, t.ExamDeadlineUtc, t.SeatNumber, t.StudentId, t.Status, pendingCount = t.PendingAnswerCount, t.LastSyncAt,
            incidents = incidents.Where(i => i.TicketId == t.Id).Select(i => new {
                i.Id, i.Kind, i.QuestionId, i.QuestionItemId, i.CaptureId, i.DetectedAt, i.ReportedAt,
                i.Status, i.CompensationSeconds, i.ResolvedBy, i.ResolvedAt, i.Reason, i.ConsumedAt,
                history = logs.Where(l => l.EntityId == i.Id).Select(l => new {
                    action = l.Action, actorId = l.UserId, at = l.CreatedAt,
                    reason = SafeReadReason(l.NewValues)
                })
            })
        }));
    }

    private static string SafeReadReason(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return string.Empty;
        try
        {
            return JsonSerializer.Deserialize<RecoveryDecision>(json)?.Reason ?? string.Empty;
        }
        catch (JsonException)
        {
            return string.Empty;
        }
    }

    private async Task<string?> ValidateIncidentQuestionAsync(
        StudentExamTicket ticket, Guid? questionId, Guid? questionItemId, CancellationToken ct)
    {
        if (questionItemId.HasValue && !questionId.HasValue) return "INVALID_ITEM";
        if (questionId.HasValue && (ticket.SessionSet == null || !await db.ExamSetQuestions.AnyAsync(q =>
            q.ExamSetId == ticket.SessionSet.ExamSetId && q.ExamQuestionId == questionId, ct)))
            return "INVALID_QUESTION";
        if (questionItemId.HasValue && !await db.ExamQuestionItems.AnyAsync(i =>
            i.ExamQuestionId == questionId && i.Id == questionItemId, ct))
            return "INVALID_ITEM";
        return null;
    }

    private async Task<Result<object>> Report(RecoveryRequest req, CancellationToken ct)
    {
        var ticket = await db.StudentExamTickets.Include(t => t.Shift).Include(t => t.SectionStates).Include(t => t.SlotStates).AsSplitQuery()
            .Include(t => t.SessionSet).SingleOrDefaultAsync(t => t.Id == req.TargetId, ct);
        if (ticket == null || ticket.StudentId != req.ActorId ||
            OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, req.DeviceId, req.SessionToken,
                requireSessionToken: true, requireBoundDevice: true, allowRecovery: true) != null) return Fail("FORBIDDEN");
        var report = req.Report!;
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var blockedReadOnly = ticket.Status == ExamTicketStatus.Locked
            && ticket.ResumeState == "BLOCKED"
            && !ticket.IsLocked
            && ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)
            && req.ResumeId is null
            && (report.Incident is null || report.Incident.Kind == "SESSION_INTERRUPTED");
        if (!blockedReadOnly && (ticket.Status != ExamTicketStatus.InProgress || ticket.IsLocked || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)))
            return Fail("TICKET_NOT_IN_PROGRESS");
        if (ticket.ExamStartedAt is null) return Fail("EXAM_NOT_STARTED");
        if (report.PendingCount is < 0 or > 10000) return Fail("INVALID_COUNT");
        var incidents = await db.ExamRecoveryIncidents.Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        if (req.ResumeId is Guid resumeId)
        {
            var error = await ResumeAsync(ticket, incidents, resumeId, now, ct);
            if (error != null) return Fail(error);
        }
        if (report.Incident is { Kind: "SESSION_INTERRUPTED" } interruption)
        {
            if (ticket.ResumeState is not ("HOLD" or "BLOCKED" or "RESUME_READY")) return Fail("SESSION_NOT_HELD");
            if (interruption.Id == Guid.Empty || interruption.CaptureId?.Length > 128 || interruption.DetectedAt.UtcDateTime > now.AddMinutes(5))
                return Fail("INVALID_INCIDENT");
            if (await ValidateIncidentQuestionAsync(ticket, interruption.QuestionId, interruption.QuestionItemId, ct) is { } questionError)
                return Fail(questionError);
            if (ticket.ResumeState != "BLOCKED")
            {
                var current = PendingSession(incidents);
                if (current == null)
                {
                    if (await db.ExamRecoveryIncidents.AnyAsync(x => x.Id == interruption.Id, ct)) return Fail("INCIDENT_CONFLICT");
                    current = OpenSession(ticket, interruption.Id, now, interruption);
                    incidents.Add(current);
                }
                if (current.Status == "OPEN" && current.CaptureId == null && interruption.CaptureId != null)
                {
                    current.CaptureId = interruption.CaptureId;
                    current.QuestionId = interruption.QuestionId;
                    current.QuestionItemId = interruption.QuestionItemId;
                }
            }
        }
        else if (report.Incident is { } input)
        {
            var recording = input.Kind is "RECORDING_INTERRUPTED" or "RECORDING_REFUND";
            if (ticket.ResumeState is not (null or "ACTIVE") && recording) return Fail("SESSION_WORKFLOW_REQUIRED");
            if (input.Id == Guid.Empty || input.Kind is not ("RECORDING_INTERRUPTED" or "RECORDING_REFUND" or "SYNC_TIMEOUT" or "STORAGE_ERROR" or "VERSION_CONFLICT")
                || input.CaptureId?.Length > 128 || input.DetectedAt.UtcDateTime > now.AddMinutes(5)
                || (recording && (!input.QuestionId.HasValue || string.IsNullOrWhiteSpace(input.CaptureId))))
                return Fail("INVALID_INCIDENT");
            if (input.Kind == "SYNC_TIMEOUT" && input.QuestionId != null &&
                (input.CaptureId is not { Length: 64 } || !input.CaptureId.All(Uri.IsHexDigit)))
                return Fail("INVALID_HASH");
            var normalizedCaptureId = input.Kind == "SYNC_TIMEOUT"
                ? input.CaptureId?.ToLowerInvariant()
                : input.CaptureId;
            var existing = incidents.FirstOrDefault(i => i.Id == input.Id);
            if (existing != null && (existing.Kind != input.Kind || existing.QuestionId != input.QuestionId ||
                existing.QuestionItemId != input.QuestionItemId ||
                !string.Equals(existing.CaptureId, normalizedCaptureId, input.Kind == "SYNC_TIMEOUT" ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal)))
                return Fail("INCIDENT_CONFLICT");
            if (existing == null)
            {
                if (recording && (ticket.IsLocked || await db.ExamQuestionSubmissions.AnyAsync(a =>
                    a.TicketId == ticket.Id && a.ExamQuestionId == input.QuestionId && a.QuestionItemId == input.QuestionItemId &&
                    !a.IsFollowUp && a.GradingStatus != "draft" && a.RecordingFinalized, ct))) return Fail("ANSWER_FINALIZED");
                if (recording && incidents.Any(i => i.CaptureId == normalizedCaptureId))
                    return Fail("INCIDENT_CONFLICT");
                if (incidents.Count >= 200 || await db.ExamRecoveryIncidents.AnyAsync(i => i.Id == input.Id, ct))
                    return Fail("INCIDENT_CONFLICT");
                if (await ValidateIncidentQuestionAsync(ticket, input.QuestionId, input.QuestionItemId, ct) is { } questionError)
                    return Fail(questionError);
                if (input.Kind == "SYNC_TIMEOUT")
                {
                    var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) ?? ticket.ExamDeadlineUtc;
                    if (input.QuestionId.HasValue && ticket.SessionSet != null && (ticket.SectionStates.Count > 0 || ticket.SlotStates.Count > 0))
                    {
                        var slotRef = await db.ExamSetQuestions
                            .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId && q.ExamQuestionId == input.QuestionId && q.StructureSlot != null)
                            .Select(q => new { q.StructureSlot!.SectionId, SlotId = q.StructureSlotId })
                            .FirstOrDefaultAsync(ct);
                        if (slotRef is not null)
                        {
                            var sectionEnd = ticket.SectionStates.FirstOrDefault(s => s.SectionId == slotRef.SectionId)?.DeadlineUtc;
                            if (sectionEnd.HasValue && (!deadline.HasValue || TicketSectionClockHelper.AsUtc(sectionEnd.Value) < TicketSectionClockHelper.AsUtc(deadline.Value)))
                                deadline = TicketSectionClockHelper.AsUtc(sectionEnd.Value);

                            if (slotRef.SlotId.HasValue)
                            {
                                var slotEnd = ticket.SlotStates.FirstOrDefault(s => s.SlotId == slotRef.SlotId.Value)?.DeadlineUtc;
                                if (slotEnd.HasValue && (!deadline.HasValue || TicketSectionClockHelper.AsUtc(slotEnd.Value) < TicketSectionClockHelper.AsUtc(deadline.Value)))
                                    deadline = TicketSectionClockHelper.AsUtc(slotEnd.Value);
                            }
                        }
                    }
                    if (!deadline.HasValue || now < TicketSectionClockHelper.AsUtc(deadline.Value).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds))
                        return Fail("SYNC_WINDOW_ACTIVE");
                }
                var incident = new ExamRecoveryIncident {
                    Id = input.Id, TicketId = ticket.Id, Kind = input.Kind, QuestionId = input.QuestionId,
                    QuestionItemId = input.QuestionItemId, CaptureId = normalizedCaptureId, ReportedAt = now,
                    DetectedAt = input.DetectedAt.UtcDateTime
                };
                db.ExamRecoveryIncidents.Add(incident);
                incidents.Add(incident);
            }
        }
        if (!blockedReadOnly)
        {
            if (req.ResumeId == null) ticket.PendingAnswerCount = report.PendingCount;
            ticket.LastSyncAt = now;
            await db.SaveChangesAsync(ct);
        }
        var hasResumedSessionCapture = incidents.Any(i =>
            i.Kind == "SESSION_INTERRUPTED" && i.Status == "RESUMED" && i.CaptureId != null);
        var ticketSubmissions = hasResumedSessionCapture
            ? await db.ExamQuestionSubmissions.AsNoTracking()
                .Where(s => s.TicketId == ticket.Id)
                .Select(s => new { s.ExamQuestionId, s.QuestionItemId, s.SubmittedAt })
                .ToListAsync(ct)
            : [];
        return Result<object>.Success(new {
            ticketId = ticket.Id, ticket.Status, pendingCount = ticket.PendingAnswerCount, ticket.LastSyncAt,
            ticket.ResumeState, resumeIncidentId = PendingSession(incidents)?.Id ?? req.ResumeId,
            compensationSeconds = incidents.FirstOrDefault(i => i.Id == req.ResumeId)?.CompensationSeconds ?? 0,
            ticket.ExamDeadlineUtc, serverNow = now,
            offlineSections = Schedule(ticket),
            incidents = incidents.Select(i => new { i.Id, i.Kind, i.QuestionId, i.QuestionItemId, i.CaptureId,
                i.DetectedAt, i.ReportedAt, i.Status, i.ResolvedAt, i.ConsumedAt,
                canUseGrant = (i.Status == "RECORDING_GRANTED" && i.ConsumedAt == null) ||
                    (i.Kind == "SESSION_INTERRUPTED" && i.Status == "RESUMED" && i.CaptureId != null
                        && i.QuestionId.HasValue && i.ConsumedAt.HasValue
                        && !ticketSubmissions.Any(s =>
                            s.ExamQuestionId == i.QuestionId.Value
                            && s.QuestionItemId == i.QuestionItemId
                            && TicketSectionClockHelper.AsUtc(s.SubmittedAt) >= TicketSectionClockHelper.AsUtc(i.ConsumedAt.Value))) })
        });
    }

    private static IEnumerable<object> Schedule(StudentExamTicket ticket)
    {
        var cursor = ticket.SectionStates.SingleOrDefault(s => s.Status == TicketSectionStatus.InProgress)?.DeadlineUtc;
        if (cursor == null || ticket.ExamDeadlineUtc == null) yield break;
        var end = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) ?? ticket.ExamDeadlineUtc.Value;
        foreach (var s in ticket.SectionStates.Where(s => s.Status == TicketSectionStatus.NotStarted).OrderBy(s => s.SectionOrderIndex))
        {
            if (cursor >= end || s.AllocatedSeconds <= 0) yield break;
            var deadlineUtc = TicketSectionClockHelper.MinUtc(cursor.Value.AddSeconds(s.AllocatedSeconds), end);
            yield return new { s.SectionId, startsAt = cursor, deadlineUtc };
            cursor = deadlineUtc;
        }
    }

    private async Task<Result<object>> Decide(RecoveryRequest req, Guid ticketId, bool eo, CancellationToken ct)
    {
        var ticket = await db.StudentExamTickets.Include(t => t.Shift).Include(t => t.SessionSet).SingleAsync(t => t.Id == ticketId, ct);
        var input = req.Decision!;
        if (!eo && (ticket.Shift.ProctorUserId != req.ActorId || input.Action is not ("GRANT_RECORDING" or "FORWARD"))) return Fail("FORBIDDEN");
        if (string.IsNullOrWhiteSpace(input.Reason) || input.Reason.Trim().Length > 500) return Fail("REASON_REQUIRED");
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var i = await db.ExamRecoveryIncidents.SingleAsync(x => x.Id == req.TargetId, ct);
        if (i.Kind == "SESSION_INTERRUPTED")
            return await DecideSession(ticket, i, req.ActorId, input, eo, now, ct);
        if (input.Action == "FORWARD" || (ticket.ResumeState is not (null or "ACTIVE") && input.Action == "GRANT_RECORDING")) return Fail("FORBIDDEN");
        if ((i.Status != "OPEN" && !(eo && input.Action == "RESOLVE" && i.Status == "LATE_ALLOWED")) || ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress ||
            !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)) return Fail("INCIDENT_NOT_OPEN");
        switch (input.Action)
        {
            case "GRANT_RECORDING" when i.Kind is "RECORDING_INTERRUPTED" or "RECORDING_REFUND":
                if (i.ConsumedAt.HasValue) return Fail("INCIDENT_NOT_OPEN");
                var effectiveShiftEnd = TicketSectionClockHelper.AsUtc(ExamShiftWindow.EndFor(ticket, ticket.Shift));
                var effectiveDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) ?? effectiveShiftEnd;
                if (now >= effectiveDeadline || now >= effectiveShiftEnd) return Fail("EXAM_ENDED");
                if (ticket.SessionSet == null) return Fail("INVALID_QUESTION");
                if (!await db.TicketSectionStates.AnyAsync(s => s.TicketId == ticket.Id &&
                    s.Status == TicketSectionStatus.InProgress && s.DeadlineUtc > now &&
                    db.ExamSetQuestions.Any(q => q.ExamQuestionId == i.QuestionId &&
                        q.ExamSetId == ticket.SessionSet.ExamSetId && q.StructureSlot != null && q.StructureSlot.SectionId == s.SectionId), ct))
                    return Fail("SECTION_CLOSED");
                await db.LockRecordingQuotaAsync(ticket.Shift.SessionId, ticket.StudentId, ct);
                var scope = db.StudentExamTickets.Where(t => t.StudentId == ticket.StudentId &&
                    t.Shift.SessionId == ticket.Shift.SessionId).Select(t => t.Id);
                var grants = db.ExamRecoveryIncidents.Where(x => scope.Contains(x.TicketId) && x.Status == "RECORDING_GRANTED");
                if (!eo && (await grants.CountAsync(ct) >= 2 || await grants.AnyAsync(x => x.QuestionId == i.QuestionId, ct)))
                    return Fail("RECORDING_GRANT_LIMIT_EXCEEDED: Vượt giới hạn cấp lại lượt ghi âm (tối đa 2 lượt/sinh viên/kỳ thi và 1 lượt/câu hỏi). Chuyển Khảo thí xử lý.");
                i.Status = "RECORDING_GRANTED";
                break;
            case "ALLOW_LATE" when i.Kind == "SYNC_TIMEOUT":
                if (i.QuestionId != null && (i.CaptureId is not { Length: 64 } || !i.CaptureId.All(Uri.IsHexDigit)))
                    return Fail("INVALID_HASH");
                i.Status = "LATE_ALLOWED";
                break;
            case "RESOLVE":
                i.Status = "RESOLVED";
                break;
            default: return Fail("INVALID_DECISION");
        }
        i.ResolvedBy = req.ActorId;
        i.ResolvedAt = now;
        i.Reason = input.Reason.Trim();
        db.AuditLogs.Add(new AuditLog {
            EntityName = Entity, EntityId = i.Id, UserId = req.ActorId, CreatedAt = now,
            Action = input.Action, NewValues = JsonSerializer.Serialize(input)
        });
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(i.Id);
    }
}
