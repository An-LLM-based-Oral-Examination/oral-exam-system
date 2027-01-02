using System.Text.Json;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record IncidentReport(Guid Id, string Kind, DateTimeOffset DetectedAt,
    Guid? QuestionId = null, Guid? QuestionItemId = null, string? CaptureId = null, string? EvidenceCode = null, int FollowUpIndex = 0, DTOs.OfflineSeal? Seal = null);
public sealed record SyncReport(int PendingCount, IncidentReport? Incident = null, string? SealKey = null);
public sealed record RecoveryDecision(string Action, string? Reason = null, bool IsRoomInfrastructureFault = false)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public Guid? BatchId { get; init; }
}
public sealed record RecoveryRequest(Guid ActorId, Guid TargetId, SyncReport? Report = null,
    RecoveryDecision? Decision = null, string? DeviceId = null, string? SessionToken = null, Guid? ShiftId = null, Guid? ResumeId = null) : IRequest<Result<object>>;

public static partial class RecoveryGate
{
    // Run inside the existing ticket decision lock. An automatic deadline always wins.
    public static async Task<bool> HasUnfinishedDialogueAsync(IApplicationDbContext db, StudentExamTicket ticket,
        Guid setId, DateTime now, CancellationToken ct, Guid? sectionId = null, Guid? slotId = null)
    {
        if (ticket.ResumeState is "SEALED_SYNC" or "SYNC_ONLY" || ticket.ExamDeadlineUtc <= now) return false;
        var turns = await (from s in db.ExamQuestionSubmissions.AsNoTracking()
            join q in db.ExamSetQuestions on s.ExamQuestionId equals q.ExamQuestionId
            where s.TicketId == ticket.Id && s.RoleplayResponseMode != null && q.ExamSetId == setId &&
                q.StructureSlot != null && (!sectionId.HasValue || q.StructureSlot.SectionId == sectionId) &&
                (!slotId.HasValue || q.StructureSlotId == slotId)
            select new { s.ExamQuestionId, q.StructureSlotId, q.StructureSlot!.SectionId }).Distinct().ToListAsync(ct);
        return turns.Any(turn => !ticket.FinishedRoleplayQuestionIds.Contains(turn.ExamQuestionId) &&
            !ticket.SectionStates.Any(part => part.SectionId == turn.SectionId &&
                (part.Status != TicketSectionStatus.InProgress || part.DeadlineUtc <= now)) &&
            !ticket.SlotStates.Any(slot => slot.SlotId == turn.StructureSlotId &&
                (slot.Status != TicketSlotStatus.InProgress || slot.DeadlineUtc <= now)));
    }

    // Transport grace never extends the editing window.
    internal static string? AnswerDeadlineError(StudentExamTicket ticket, TicketSectionState? section,
        TicketSlotState? slot, DateTime nowUtc)
    {
        bool Expired(DateTime? end) => end.HasValue && nowUtc > TicketSectionClockHelper.AsUtc(end.Value);
        if (Expired(ticket.ExamDeadlineUtc) || Expired(section?.DeadlineUtc)) return OfficialExamErrors.SectionLocked;
        return Expired(slot?.DeadlineUtc) ? OfficialExamErrors.SlotLocked : null;
    }

    // The server must already possess exactly this text. No client timestamp extends the editing window.
    public static bool CanFinalizeSavedDraft(StudentExamTicket ticket, ExamQuestionSubmission? saved,
        string? text, int? version, TicketSectionState? section, TicketSlotState? slot, DateTime now)
    {
        var utcNow = TicketSectionClockHelper.AsUtc(now);
        if (saved == null || saved.GradingStatus != "draft" || ticket.LastSyncAt == null ||
            text == null || text != saved.WrittenAnswerText || !version.HasValue || version < saved.DraftVersion ||
            ticket.Shift == null ||
            !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status) || utcNow < TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime) ||
            section?.Status is TicketSectionStatus.Completed or TicketSectionStatus.NotStarted ||
            slot?.Status is TicketSlotStatus.Completed or TicketSlotStatus.NotStarted) return false;
        var shiftEndUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        var retryCutoffUtc = shiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        if (retryCutoffUtc.HasValue && utcNow > retryCutoffUtc.Value) return false;
        var candidates = new DateTime?[] { shiftEndUtc, ticket.ExamDeadlineUtc, section?.DeadlineUtc, slot?.DeadlineUtc }
            .Where(d => d.HasValue)
            .Select(d => TicketSectionClockHelper.AsUtc(d!.Value))
            .ToList();
        if (candidates.Count == 0) return false;
        var deadline = candidates.Min();
        var submittedAt = TicketSectionClockHelper.AsUtc(saved.SubmittedAt);
        var effectiveCutoff = retryCutoffUtc ?? deadline.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        return submittedAt <= deadline && utcNow >= deadline && utcNow <= effectiveCutoff;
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
        Guid? item, string? hash, CancellationToken ct, int followUpIndex = 0)
    {
        if (hash is not { Length: 64 }) return Task.FromResult<ExamRecoveryIncident?>(null);
        var normalizedHash = DeliveryKey(hash, followUpIndex);
        return db.OperationalIncidents().FirstOrDefaultAsync(i => i.TicketId == ticket && i.QuestionId == question &&
            i.QuestionItemId == item && (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING") && i.Status == "LATE_ALLOWED" &&
            i.CaptureId != null && i.CaptureId.ToLower() == normalizedHash && i.ConsumedAt == null, ct);
    }

    public static void Consume(ExamRecoveryIncident? approval, DateTime now)
    {
        if (approval == null) return;
        approval.Status = "RESOLVED";
        approval.ConsumedAt = now;
    }

    public static async Task<bool> BlocksClose(IApplicationDbContext db, Guid shiftId, CancellationToken ct, DateTime? utcNow = null)
    {
        var effectiveNow = TicketSectionClockHelper.AsUtc(utcNow ?? DateTime.UtcNow);
        var shift = await db.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.Id == shiftId)
            .Select(s => new { s.EndTime })
            .FirstOrDefaultAsync(ct);
        if (shift is not null && shift.EndTime != default)
        {
            var retryCutoffUtc = TicketSectionClockHelper.AsUtc(shift.EndTime)
                .AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
            if (effectiveNow > retryCutoffUtc)
            {
                return false;
            }
        }

        var incidents = db.OperationalIncidents();
        var hasActiveIncidentOrHold = await db.StudentExamTickets.AnyAsync(t => t.ShiftId == shiftId
            && t.Status == ExamTicketStatus.InProgress
            && ((t.ResumeState == "HOLD" || t.ResumeState == "RESUME_READY") ||
                incidents.Any(i => i.TicketId == t.Id &&
                    (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "APPROVED" || i.Status == "UPLOAD_REJECTED" || i.Status == "LATE_ALLOWED"))), ct);
        if (hasActiveIncidentOrHold) return true;

        var syncingTickets = await db.StudentExamTickets.AsNoTracking()
            .Where(t => t.ShiftId == shiftId
                && t.Status == ExamTicketStatus.InProgress
                && (t.PendingAnswerCount > 0 || t.LastSyncAt != null || t.CompensatedSeconds > 0 || t.ResumeState == "SYNC_ONLY" || t.ResumeState == "SEALED_SYNC"))
            .Select(t => new { t.ExamDeadlineUtc, ShiftEndTime = t.Shift.EndTime })
            .ToListAsync(ct);
        if (syncingTickets.Count == 0) return false;

        foreach (var ticket in syncingTickets)
        {
            if (ticket.ShiftEndTime == default && !ticket.ExamDeadlineUtc.HasValue) return true;
            var shiftEnd = ticket.ShiftEndTime != default ? TicketSectionClockHelper.AsUtc(ticket.ShiftEndTime) : DateTime.MinValue;
            var ticketDeadline = ticket.ExamDeadlineUtc.HasValue ? TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value) : (DateTime?)null;
            var effectiveEnd = ticket.ShiftEndTime != default ? shiftEnd : ticketDeadline!.Value;
            if (effectiveNow <= effectiveEnd.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds))
                return true;
        }

        return false;
    }

    public static Task<bool> BlocksTransfer(IApplicationDbContext db, Guid ticketId, CancellationToken ct) =>
        db.OperationalIncidents().AnyAsync(i => i.TicketId == ticketId &&
            ((i.Kind == "SESSION_INTERRUPTED" && (i.Status == "OPEN" || i.Status == "FORWARDED")) ||
             ((i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING" || i.Kind == "NO_VALID_RECORDING") && (i.Status == "OPEN" || i.Status == "UPLOAD_REJECTED" || i.Status == "FORWARDED" || i.Status == "LATE_ALLOWED"))), ct);

    // Legacy recording requests are retained only for audit.
    public static IQueryable<ExamRecoveryIncident> OperationalIncidents(this IApplicationDbContext db) =>
        db.ExamRecoveryIncidents.Where(i =>
            i.Kind != "RECORDING_INTERRUPTED"
            && i.Kind != "RECORDING_REFUND");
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
            if (req.ResumeId.HasValue)
            {
                return await db.ExecuteOfficialShiftScheduleBatchAsync(
                    batchCt => db.ExecuteTicketDecisionAsync(req.TargetId, token => Report(req, token), batchCt),
                    ct);
            }
            return await db.ExecuteTicketDecisionAsync(req.TargetId, token => Report(req, token), ct);
        }
        if (role is not (UserRole.Proctor or UserRole.Lecturer or UserRole.ExaminationOfficer)) return Fail("FORBIDDEN");
        var eo = role == UserRole.ExaminationOfficer;
        if (req.ShiftId.HasValue && req.Decision?.Action == "FORWARD" && !eo)
            return await db.ExecuteTicketDecisionAsync(req.TargetId, token => ForwardFromRoom(req, token), ct);
        if (req.Decision is not null)
        {
            var ticketId = await db.OperationalIncidents().Where(i => i.Id == req.TargetId)
                .Select(i => i.TicketId).SingleOrDefaultAsync(ct);
            if (ticketId == Guid.Empty) return Fail("NOT_FOUND");
            return await db.ExecuteTicketDecisionAsync(ticketId, token => Decide(req, ticketId, eo, token), ct);
        }

        var shift = await db.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.Id == req.TargetId)
            .SingleOrDefaultAsync(ct);
        if (shift is null) return Fail("NOT_FOUND");
        if (!eo && shift.ProctorUserId != req.ActorId) return Fail("FORBIDDEN");

        var tickets = await db.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == req.TargetId)
            .OrderBy(t => t.SeatNumber).ToListAsync(ct);
        var ids = tickets.Select(t => t.Id).ToArray();
        var incidents = await db.OperationalIncidents().AsNoTracking().Where(i => ids.Contains(i.TicketId)).ToListAsync(ct);
        var keys = incidents.Select(i => i.Id).ToArray();
        var logs = await db.AuditLogs.AsNoTracking().Where(l => l.EntityName == Entity && l.EntityId.HasValue &&
            keys.Contains(l.EntityId.Value)).OrderBy(l => l.CreatedAt).ToListAsync(ct);
        var evidence = await db.AuditLogs.AsNoTracking().Where(l =>
            (l.EntityName == CauseEvidence || l.EntityName == DeviceEvidence) &&
            l.EntityId.HasValue && keys.Contains(l.EntityId.Value))
            .OrderByDescending(l => l.CreatedAt)
            .Select(l => new { l.EntityId, l.EntityName, l.Action }).ToListAsync(ct);
        var causes = evidence.Where(l => l.EntityName == CauseEvidence).ToLookup(l => l.EntityId, l => l.Action);
        var devices = evidence.Where(l => l.EntityName == DeviceEvidence).ToLookup(l => l.EntityId, l => l.Action);
        var heldIds = tickets.Where(t => t.ResumeState is "HOLD" or "RESUME_READY").Select(t => t.Id).ToArray();
        var serverNow = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var pendingDiscipline = eo && heldIds.Length > 0
            ? (await DisciplineReview.Actionable(db, serverNow).Where(l => heldIds.Contains(l.TicketId))
                .OrderBy(l => l.OccurredAt).ThenBy(l => l.Id)
                .Select(l => new { l.TicketId, l.Id }).ToListAsync(ct))
                .GroupBy(l => l.TicketId).ToDictionary(g => g.Key, g => g.First().Id)
            : new Dictionary<Guid, Guid>();
        var risks = eo && heldIds.Length > 0
            ? (await RiskTickets().Where(id => heldIds.Contains(id)).Distinct().ToListAsync(ct)).ToHashSet()
            : new HashSet<Guid>();
        return Result<object>.Success(tickets.Select(t => new {
            serverNow, shiftEndUtc = TicketSectionClockHelper.AsUtc(shift.EndTime),
            hasUnresolvedRisk = risks.Contains(t.Id),
            ticketId = t.Id, t.ResumeState, t.ExamDeadlineUtc, t.CompensatedSeconds, t.SeatNumber, t.StudentId, t.Status, pendingCount = t.PendingAnswerCount, t.LastSyncAt,
            hasUnverifiedIncidents = eo && incidents.Any(i => i.TicketId == t.Id && i.Status == "OPEN" &&
                i.Kind is "SESSION_INTERRUPTED" or "SYNC_TIMEOUT" or "UPLOAD_PENDING" or "NO_VALID_RECORDING"),
            incidents = incidents.Where(i => i.TicketId == t.Id && (!eo || i.Status != "OPEN" ||
                i.Kind is not ("SESSION_INTERRUPTED" or "SYNC_TIMEOUT" or "UPLOAD_PENDING" or "NO_VALID_RECORDING")))
                .GroupBy(i => (i.Kind, i.Status, Key: Groupable(i.Kind, i.Status) ? Guid.Empty : i.Id))
                .Select(g => (Incident: g.OrderBy(r => r.ReportedAt).ThenBy(r => r.Id).First(), Count: g.Count()))
                .Select(row => {
                var i = row.Incident;
                var resolvedCause = i.Kind == "SESSION_INTERRUPTED" ? causes[i.Id].FirstOrDefault() ?? "UNKNOWN" : null;
                return new {
                i.Id, i.Kind, affectedCount = row.Count,
                pendingDisciplineId = i.Kind == "SESSION_INTERRUPTED" && i.Status is "FORWARDED" or "APPROVED"
                    && pendingDiscipline.TryGetValue(t.Id, out var proposalId) ? (Guid?)proposalId : null,
                remainingAtInterruptionSeconds = eo && i.Kind == "SESSION_INTERRUPTED" &&
                    i.Status is "FORWARDED" or "APPROVED" && t.ResumeState is "HOLD" or "RESUME_READY" &&
                    TicketSectionClockHelper.ResolveEffectiveExamDeadline(t, shift) is DateTime deadline
                    ? (int?)Math.Max(0, (int)Math.Round((deadline - TicketSectionClockHelper.MaxUtc(
                        i.DetectedAt, t.ExamStartedAt ?? i.DetectedAt)).TotalSeconds))
                    : null,
                questionId = eo ? i.QuestionId : null, questionItemId = eo ? i.QuestionItemId : null,
                captureId = eo ? i.CaptureId : null, i.DetectedAt, i.ReportedAt,
                i.Status, i.CompensationSeconds, i.ResolvedBy, i.ResolvedAt, i.Reason, i.ConsumedAt,
                cause = resolvedCause,
                isRoomInfrastructureFault = resolvedCause == "ROOM_INFRASTRUCTURE",
                recoveryMode = resolvedCause != null ? ResolveRecoveryMode(resolvedCause) : null,
                evidenceCode = devices[i.Id].FirstOrDefault(),
                history = logs.Where(l => l.EntityId == i.Id).Select(l => new {
                    action = l.Action, actorId = l.UserId, at = l.CreatedAt,
                    reason = SafeReadReason(l.NewValues)
                })
            }; })
        }));
    }

    internal static string SafeReadReason(string? json)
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
        var postShift = req.ResumeId == null && ticket.Shift.Status == ExamShiftWindow.Completed
            && PostShiftDelivery.Eligible(ticket);
        var blockedReadOnly = ticket.Status == ExamTicketStatus.Locked
            && ticket.ResumeState == "BLOCKED"
            && !ticket.IsLocked
            && ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)
            && req.ResumeId is null
            && (report.Incident is null || report.Incident.Kind == "SESSION_INTERRUPTED");
        if (!postShift && !blockedReadOnly && (ticket.Status != ExamTicketStatus.InProgress || ticket.IsLocked || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)))
            return Fail("TICKET_NOT_IN_PROGRESS");
        if (ticket.ExamStartedAt is null) return Fail("EXAM_NOT_STARTED");
        if (report.PendingCount is < 0 or > 10000) return Fail("INVALID_COUNT");
        var incidents = await db.OperationalIncidents().Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        if (req.ResumeId is Guid resumeId)
        {
            var error = await ResumeAsync(ticket, incidents, resumeId, now, ct);
            if (error != null) return Fail(error);
        }
        if (postShift)
        {
            if (report.Incident is { } proof)
            {
                var error = await ValidateIncidentQuestionAsync(ticket, proof.QuestionId, proof.QuestionItemId, ct)
                    ?? await RegisterPostShift(ticket, incidents, proof, now, ct);
                if (error != null) return Fail(error);
            }
        }
        else if (report.Incident is { Kind: "SESSION_INTERRUPTED" } interruption)
        {
            if (ticket.ResumeState is not ("HOLD" or "BLOCKED" or "RESUME_READY" or "SEALED_SYNC")) return Fail("SESSION_NOT_HELD");
            if (interruption.Id == Guid.Empty || interruption.CaptureId?.Length > 128 || interruption.DetectedAt.UtcDateTime > now.AddMinutes(5))
                return Fail("INVALID_INCIDENT");
            if (await ValidateIncidentQuestionAsync(ticket, interruption.QuestionId, interruption.QuestionItemId, ct) is { } questionError)
                return Fail(questionError);
            if (ticket.ResumeState is not ("BLOCKED" or "SEALED_SYNC"))
            {
                var current = PendingSession(incidents);
                if (current == null)
                {
                    if (await db.ExamRecoveryIncidents.AnyAsync(x => x.Id == interruption.Id, ct)) return Fail("INCIDENT_CONFLICT");
                    current = OpenSession(ticket, interruption.Id, now);
                    incidents.Add(current);
                }

                var hadPriorDeviceReport = await db.AuditLogs.AnyAsync(
                    a => a.EntityName == DeviceReportReceipt && a.EntityId == current.Id,
                    ct);
                var priorForwardedCause = current.Status == "FORWARDED"
                    ? await db.AuditLogs.AsNoTracking()
                        .Where(a => a.EntityName == CauseEvidence && a.EntityId == current.Id)
                        .OrderByDescending(a => a.CreatedAt)
                        .Select(a => a.Action)
                        .FirstOrDefaultAsync(ct)
                    : null;
                var activityFloorUtc = await ComputeVerifiedActivityFloorAsync(
                    ticket,
                    current.Id,
                    now,
                    includeLastSyncAt: !hadPriorDeviceReport,
                    ct);
                var allowFirstForwardedEvidence = !hadPriorDeviceReport && current.Status == "FORWARDED";
                var attachedEvidence = AttachSessionEvidence(
                    ticket,
                    current,
                    interruption,
                    now,
                    activityFloorUtc,
                    allowFirstForwardedEvidence,
                    lockServerSystemTimestamp: priorForwardedCause == "SYSTEM",
                    out var validatedDeviceDetectedAt,
                    out var addedInvalidCaptureTime);

                if (!hadPriorDeviceReport && current.Status is "OPEN" or "FORWARDED")
                {
                    db.AuditLogs.Add(new AuditLog
                    {
                        EntityName = DeviceReportReceipt,
                        EntityId = current.Id,
                        Action = "DEVICE_REPORT_RECEIVED",
                        UserId = ticket.StudentId,
                        CreatedAt = now
                    });
                }

                var addedDeviceEmergencyExit = false;
                if ((current.Status == "OPEN" || allowFirstForwardedEvidence) &&
                    interruption.EvidenceCode is "APP_CRASH" or "EMERGENCY_EXIT" or "DEVICE_POWER" or "NETWORK_LOSS" &&
                    !await db.AuditLogs.AnyAsync(a => a.EntityName == DeviceEvidence && a.EntityId == current.Id, ct))
                {
                    db.AuditLogs.Add(new AuditLog
                    {
                        EntityName = DeviceEvidence,
                        EntityId = current.Id,
                        Action = interruption.EvidenceCode,
                        UserId = ticket.StudentId,
                        CreatedAt = now
                    });
                    addedDeviceEmergencyExit = interruption.EvidenceCode == "EMERGENCY_EXIT";
                }

                if ((attachedEvidence || addedDeviceEmergencyExit) && current.Status == "FORWARDED")
                {
                    var effectiveDeviceDetectedAt = validatedDeviceDetectedAt;
                    if (!effectiveDeviceDetectedAt.HasValue && addedDeviceEmergencyExit && !addedInvalidCaptureTime)
                    {
                        var startedAt = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt!.Value);
                        var verifiedFloorUtc = TicketSectionClockHelper.MaxUtc(startedAt, activityFloorUtc);
                        var reportedDetectedAt = interruption.DetectedAt.UtcDateTime;
                        if (reportedDetectedAt >= startedAt && reportedDetectedAt <= now)
                        {
                            if (reportedDetectedAt >= verifiedFloorUtc)
                            {
                                effectiveDeviceDetectedAt = reportedDetectedAt;
                            }
                            else if ((verifiedFloorUtc - reportedDetectedAt).TotalSeconds <= OfficialExamRules.MaxRecoveryDetectedRollbackSeconds)
                            {
                                effectiveDeviceDetectedAt = verifiedFloorUtc <= now ? verifiedFloorUtc : now;
                            }
                            else
                            {
                                effectiveDeviceDetectedAt = now;
                            }
                        }
                        else
                        {
                            effectiveDeviceDetectedAt = now;
                        }
                    }

                    await DetermineCause(
                        ticket,
                        current,
                        now,
                        ct,
                        allowUpgradeUnknown: true,
                        deviceDetectedAt: effectiveDeviceDetectedAt,
                        hasPendingDeviceEmergencyExit: addedDeviceEmergencyExit,
                        hasPendingInvalidCaptureTime: addedInvalidCaptureTime);
                }
            }
        }
        else if (report.Incident is { } input)
        {
            if (input.Id == Guid.Empty || input.Kind is not ("SYNC_TIMEOUT" or "UPLOAD_PENDING" or "NO_VALID_RECORDING" or "STORAGE_ERROR" or "VERSION_CONFLICT")
                || input.CaptureId?.Length > 128 || input.DetectedAt.UtcDateTime > now.AddMinutes(5))
                return Fail("INVALID_INCIDENT");
            var upload = input.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING";
            if (input.FollowUpIndex is < 0 or > 100 || (input.FollowUpIndex != 0 && !input.QuestionId.HasValue) ||
                (input.Kind is "UPLOAD_PENDING" or "NO_VALID_RECORDING" && input.QuestionId == null))
                return Fail("INVALID_INCIDENT");
            if (upload && input.QuestionId != null &&
                (input.CaptureId is not { Length: 64 } || !input.CaptureId.All(Uri.IsHexDigit)))
                return Fail("INVALID_HASH");
            var normalizedCaptureId = upload && input.CaptureId != null
                ? RecoveryGate.DeliveryKey(input.CaptureId, input.FollowUpIndex)
                : input.CaptureId;
            var existing = incidents.FirstOrDefault(i => i.Id == input.Id);
            if (existing != null && (existing.Kind != input.Kind || existing.QuestionId != input.QuestionId ||
                existing.QuestionItemId != input.QuestionItemId ||
                !string.Equals(existing.CaptureId, normalizedCaptureId, upload ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal)))
                return Fail("INCIDENT_CONFLICT");
            if (upload)
            {
                // The same sealed answer may cross the deadline while awaiting a decision.
                var sameTurn = incidents.FirstOrDefault(i => i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" &&
                    i.QuestionId == input.QuestionId && i.QuestionItemId == input.QuestionItemId &&
                    RecoveryGate.Turn(i.CaptureId) == input.FollowUpIndex);
                if (sameTurn != null && !string.Equals(sameTurn.CaptureId, normalizedCaptureId, StringComparison.OrdinalIgnoreCase))
                    return Fail("INCIDENT_CONFLICT");
                existing ??= sameTurn;
                if (input.EvidenceCode == "UPLOAD_REJECTED")
                {
                    if (existing == null || existing.Status is not ("LATE_ALLOWED" or "UPLOAD_REJECTED"))
                        return Fail("INCIDENT_NOT_OPEN");
                    if (existing.Status == "LATE_ALLOWED")
                    {
                        existing.Status = "UPLOAD_REJECTED";
                        db.AuditLogs.Add(new AuditLog { EntityName = Entity, EntityId = existing.Id,
                            UserId = ticket.StudentId, CreatedAt = now, Action = "UPLOAD_REJECTED" });
                    }
                }
                if (existing == null && input.Kind == "UPLOAD_PENDING" &&
                    (input.DetectedAt.UtcDateTime < ticket.ExamStartedAt || input.DetectedAt.UtcDateTime > now.AddSeconds(-120)))
                    return Fail("RETRY_WINDOW_ACTIVE");
            }
            else if (input.Kind == "NO_VALID_RECORDING")
            {
                existing ??= incidents.FirstOrDefault(i => i.Kind == input.Kind && i.QuestionId == input.QuestionId &&
                    i.QuestionItemId == input.QuestionItemId && i.CaptureId == input.CaptureId && i.Status is "OPEN" or "FORWARDED");
            }
            if (existing == null)
            {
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
                    if (!deadline.HasValue || now <= TicketSectionClockHelper.AsUtc(deadline.Value).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds))
                        return Fail("SYNC_WINDOW_ACTIVE");
                }
                var incident = new ExamRecoveryIncident {
                    Id = input.Id, TicketId = ticket.Id, Kind = input.Kind, QuestionId = input.QuestionId,
                    QuestionItemId = input.QuestionItemId, CaptureId = normalizedCaptureId, ReportedAt = now,
                    DetectedAt = input.DetectedAt.UtcDateTime
                };
                if (upload && input.QuestionId.HasValue)
                {
                    // The answer may already have been committed before the connection dropped.
                    var saved = await db.ExamQuestionSubmissions.AsNoTracking().Where(s => s.TicketId == ticket.Id &&
                        s.ExamQuestionId == input.QuestionId && s.QuestionItemId == input.QuestionItemId &&
                        s.FollowUpIndex == input.FollowUpIndex && s.GradingStatus != "draft")
                        .Select(s => new { s.AudioHashSha256, s.WrittenAnswerText }).FirstOrDefaultAsync(ct);
                    if (saved != null && string.Equals(saved.AudioHashSha256 ??
                        (saved.WrittenAnswerText == null ? null : RecoveryGate.WritingHash(saved.WrittenAnswerText)),
                        input.CaptureId, StringComparison.OrdinalIgnoreCase))
                        RecoveryGate.Consume(incident, now);
                }
                db.ExamRecoveryIncidents.Add(incident);
                incidents.Add(incident);
            }
        }
        if (!blockedReadOnly && !postShift)
        {
            if (ticket.ResumeState == "ACTIVE" && report.SealKey != null)
                await OfflineDelivery.Register(db, ticket, report.SealKey, now, ct);
            if (req.ResumeId == null) ticket.PendingAnswerCount = report.PendingCount;
            ticket.LastSyncAt = now;
            await db.SaveChangesAsync(ct);
        }
        var verifiedIds = postShift ? await PostShiftDelivery.VerifiedIds(db, incidents, ct) : [];
        var hasResumedSessionCapture = incidents.Any(i =>
            i.Kind == "SESSION_INTERRUPTED" && i.Status == "RESUMED" && i.CaptureId != null);
        var ticketSubmissions = hasResumedSessionCapture
            ? await db.ExamQuestionSubmissions.AsNoTracking()
                .Where(s => s.TicketId == ticket.Id)
                .Select(s => new { s.ExamQuestionId, s.QuestionItemId, s.SubmittedAt, s.RecordingFinalized })
                .ToListAsync(ct)
            : [];
        var activeSection = ticket.SectionStates.FirstOrDefault(s => s.Status == TicketSectionStatus.InProgress);
        var activeSlot = activeSection is not null
            ? ticket.SlotStates.FirstOrDefault(s => s.SectionStateId == activeSection.Id && s.Status == TicketSlotStatus.InProgress && s.DeadlineUtc.HasValue)
            : ticket.SlotStates.FirstOrDefault(s => s.Status == TicketSlotStatus.InProgress && s.DeadlineUtc.HasValue);
        var trackedSessionIncident = PendingSession(incidents)
            ?? (req.ResumeId.HasValue
                ? incidents.FirstOrDefault(i => i.Id == req.ResumeId.Value && i.Kind == "SESSION_INTERRUPTED")
                : incidents
                    .Where(i => i.Kind == "SESSION_INTERRUPTED" && i.Status == "RESUMED")
                    .OrderByDescending(i => i.ConsumedAt ?? i.ReportedAt)
                    .FirstOrDefault());
        string? trackedCause = null;
        if (trackedSessionIncident is not null)
        {
            trackedCause = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == CauseEvidence && a.EntityId == trackedSessionIncident.Id)
                .OrderByDescending(a => a.CreatedAt)
                .Select(a => a.Action)
                .FirstOrDefaultAsync(ct);
        }

        var recoveryMode = trackedSessionIncident is null
            ? "NONE"
            : ResolveRecoveryMode(trackedCause);
        var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) ?? ticket.ExamDeadlineUtc;
        var shiftEndTimeUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        var shiftCeilingUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ExamShiftWindow.EndFor(ticket, ticket.Shift))
            : (DateTime?)null;
        var referenceTimeForRemaining = trackedSessionIncident is not null
            && ticket.ResumeState is "HOLD" or "RESUME_READY"
            && recoveryMode == "FREEZE"
            ? TicketSectionClockHelper.AsUtc(trackedSessionIncident.DetectedAt)
            : now;
        // Keep an existing approval on the server, but do not offer Continue during a review.
        var awaitingReview = ticket.ResumeState == "RESUME_READY" &&
            await DisciplineReview.Actionable(db, now).AnyAsync(l => l.TicketId == ticket.Id, ct);
        int? frozenRemainingSeconds = trackedSessionIncident is null
            ? null
            : ComputeClampedFrozenRemainingSeconds(
                activeSection?.DeadlineUtc ?? effectiveExamDeadline,
                referenceTimeForRemaining,
                shiftCeilingUtc,
                now);
        int? frozenRemainingSlotSeconds = trackedSessionIncident is null || activeSlot?.DeadlineUtc is null
            ? null
            : ComputeClampedFrozenRemainingSeconds(
                activeSlot.DeadlineUtc,
                referenceTimeForRemaining,
                shiftCeilingUtc,
                now);

        return Result<object>.Success(new {
            postShift, ticketId = ticket.Id,
            storageNamespace = TicketConfiguration.StorageNamespace(ticket),
            ticket.Status, pendingCount = ticket.PendingAnswerCount, ticket.LastSyncAt,
            ResumeState = awaitingReview ? "HOLD" : ticket.ResumeState,
            resumeIncidentId = PendingSession(incidents)?.Id ?? req.ResumeId,
            compensationSeconds = incidents.FirstOrDefault(i => i.Id == req.ResumeId)?.CompensationSeconds ?? 0,
            compensatedSeconds = ticket.CompensatedSeconds,
            ticket.ExamDeadlineUtc,
            deadlineUtc = activeSection?.DeadlineUtc ?? effectiveExamDeadline,
            shiftEndTimeUtc,
            recoveryMode,
            frozenRemainingSeconds,
            frozenRemainingSlotSeconds,
            serverNow = now,
            offlineSections = Schedule(ticket),
            incidents = incidents.Select(i => new { i.Id, i.Kind, i.QuestionId, i.QuestionItemId,
                postShiftVerified = verifiedIds.Contains(i.Id), captureId = i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" ? RecoveryGate.Hash(i.CaptureId) : i.CaptureId,
                followUpIndex = i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" ? RecoveryGate.Turn(i.CaptureId) :
                    i.Kind == "NO_VALID_RECORDING" && i.CaptureId?.StartsWith("turn-", StringComparison.Ordinal) == true &&
                    int.TryParse(i.CaptureId[5..], out var n) ? n : 0,
                i.DetectedAt, i.ReportedAt, i.Status, i.ResolvedAt, i.ConsumedAt,
                canReplaceInterruptedRecording = ticket.ResumeState == "ACTIVE" && i.Kind == "SESSION_INTERRUPTED" && i.Status == "RESUMED" && i.CaptureId != null
                        && i.QuestionId.HasValue && i.ConsumedAt.HasValue
                        && !ticketSubmissions.Any(s =>
                            s.ExamQuestionId == i.QuestionId.Value
                            && s.QuestionItemId == i.QuestionItemId
                            && (s.RecordingFinalized
                                || TicketSectionClockHelper.AsUtc(s.SubmittedAt) >= TicketSectionClockHelper.AsUtc(i.ConsumedAt.Value))) })
        });
    }

    private static IEnumerable<object> Schedule(StudentExamTicket ticket)
    {
        var previous = ticket.SectionStates.SingleOrDefault(s => s.Status == TicketSectionStatus.InProgress);
        if (previous?.DeadlineUtc == null || ticket.ExamDeadlineUtc == null) yield break;
        var cursor = previous.DeadlineUtc;
        var timedSections = ticket.SlotStates.Where(s => s.AllocatedSeconds.HasValue)
            .Select(s => s.SectionStateId).ToHashSet();
        var end = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) ?? ticket.ExamDeadlineUtc.Value;
        foreach (var s in ticket.SectionStates.Where(s => s.Status == TicketSectionStatus.NotStarted).OrderBy(s => s.SectionOrderIndex))
        {
            if (cursor >= end || s.AllocatedSeconds <= 0) yield break;
            var deadlineUtc = TicketSectionClockHelper.MinUtc(cursor.Value.AddSeconds(s.AllocatedSeconds), end);
            var allowManualNext = !timedSections.Contains(previous.Id) &&
                !timedSections.Contains(s.Id) && previous.SectionOrderIndex < s.SectionOrderIndex;
            yield return new { s.SectionId, startsAt = cursor, deadlineUtc, s.AllocatedSeconds, allowManualNext };
            previous = s;
            cursor = deadlineUtc;
        }
    }

    private async Task<Result<object>> Decide(RecoveryRequest req, Guid ticketId, bool eo, CancellationToken ct)
    {
        var ticket = await db.StudentExamTickets.Include(t => t.Shift).Include(t => t.SessionSet).SingleAsync(t => t.Id == ticketId, ct);
        var input = req.Decision!;
        if (!eo && (ticket.Shift.ProctorUserId != req.ActorId || input.Action != "FORWARD")) return Fail("FORBIDDEN");
        var optionalNote = eo && (input.Action == "APPROVE_RESUME" || (input.Action == "ALLOW_LATE" && ticket.Shift.Status == ExamShiftWindow.Completed)) && !input.IsRoomInfrastructureFault;
        var reason = input.Reason?.Trim() ?? string.Empty;
        if (eo && input.Action == "APPROVE_RESUME" && input.IsRoomInfrastructureFault &&
            reason.Length < OfficialExamRules.MinRoomInfrastructureReasonLength)
        {
            return Fail($"VALIDATION: Khi xác nhận sự cố hạ tầng phòng thi / hệ thống, bắt buộc nhập lý do kiểm toán tối thiểu {OfficialExamRules.MinRoomInfrastructureReasonLength} ký tự.");
        }
        if ((!optionalNote && reason.Length == 0) || reason.Length > 500) return Fail("REASON_REQUIRED");
        input = input with { Reason = reason };
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var i = await db.OperationalIncidents().SingleAsync(x => x.Id == req.TargetId, ct);
        if (i.Kind == "SESSION_INTERRUPTED")
            return await DecideSession(ticket, i, req.ActorId, input, eo, now, ct);
        if (i.Kind is "UPLOAD_PENDING" or "SYNC_TIMEOUT" or "NO_VALID_RECORDING")
            return await DecideDelivery(ticket, i, req.ActorId, input, eo, now, ct);
        if (input.Action == "FORWARD") return Fail("FORBIDDEN");
        if ((i.Status != "OPEN" && !(eo && input.Action == "RESOLVE" && i.Status == "LATE_ALLOWED")) || ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress ||
            !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)) return Fail("INCIDENT_NOT_OPEN");
        switch (input.Action)
        {
            case "RESOLVE":
                i.Status = "RESOLVED";
                break;
            default: return Fail("INVALID_DECISION");
        }
        i.ResolvedBy = req.ActorId;
        i.ResolvedAt = now;
        i.Reason = reason;
        db.AuditLogs.Add(new AuditLog {
            EntityName = Entity, EntityId = i.Id, UserId = req.ActorId, CreatedAt = now,
            Action = input.Action, NewValues = JsonSerializer.Serialize(input)
        });
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(i.Id);
    }
}
