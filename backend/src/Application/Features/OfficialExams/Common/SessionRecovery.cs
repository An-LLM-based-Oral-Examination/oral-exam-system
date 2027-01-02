using OralExamination.Application.Common.Interfaces;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed partial class RecoveryHandler
{
    private static ExamRecoveryIncident? PendingSession(IEnumerable<ExamRecoveryIncident> incidents) =>
        incidents.SingleOrDefault(i => i.Kind == "SESSION_INTERRUPTED" && i.Status is "OPEN" or "FORWARDED" or "APPROVED");

    private const string InvalidCaptureTime = "INVALID_CAPTURE_TIME";
    private const string DeviceEvidence = "ExamDeviceEvidence";
    private const string DeviceReportReceipt = "ExamDeviceReportReceipt";
    private const string CauseEvidence = "ExamRecoveryCause";

    internal static string ResolveRecoveryMode(string? cause) => "FREEZE";

    internal static int ComputeClampedFrozenRemainingSeconds(
        DateTime? targetDeadlineUtc,
        DateTime referenceUtc,
        DateTime? shiftCeilingUtc,
        DateTime nowUtc)
    {
        var rawRemaining = TicketSectionClockHelper.ComputeRemainingSeconds(targetDeadlineUtc, referenceUtc);
        if (!shiftCeilingUtc.HasValue)
        {
            return rawRemaining;
        }

        var remainingUntilShiftEnd = TicketSectionClockHelper.ComputeRemainingSeconds(shiftCeilingUtc, nowUtc);
        return Math.Min(rawRemaining, remainingUntilShiftEnd);
    }

    internal static bool IsSystemFaultEvidence(
        DateTime faultAtUtc,
        DateTime? nextRecoveredAtUtc,
        DateTime windowEndUtc)
    {
        if (!nextRecoveredAtUtc.HasValue)
        {
            return true;
        }

        var recoveredUtc = TicketSectionClockHelper.AsUtc(nextRecoveredAtUtc.Value);
        var retentionCutoff = TicketSectionClockHelper.AsUtc(windowEndUtc)
            .AddSeconds(-OfficialExamRules.ServiceFaultRecoveryEvidenceWindowSeconds);
        return recoveredUtc >= retentionCutoff && faultAtUtc <= recoveredUtc;
    }

    private async Task<DateTime> ComputeVerifiedActivityFloorAsync(
        StudentExamTicket ticket,
        Guid currentIncidentId,
        DateTime upperBoundUtc,
        bool includeLastSyncAt,
        CancellationToken ct)
    {
        var bound = TicketSectionClockHelper.AsUtc(upperBoundUtc);
        var floor = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt!.Value);

        void Consider(DateTime? candidate)
        {
            if (!candidate.HasValue || candidate.Value == default)
            {
                return;
            }

            var utc = TicketSectionClockHelper.AsUtc(candidate.Value);
            if (utc <= bound && utc > floor)
            {
                floor = utc;
            }
        }

        if (includeLastSyncAt)
        {
            Consider(ticket.LastSyncAt);
        }

        var priorConsumed = await db.OperationalIncidents()
            .AsNoTracking()
            .Where(i => i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED" && i.Id != currentIncidentId)
            .MaxAsync(i => i.ConsumedAt, ct);
        Consider(priorConsumed);

        foreach (var section in ticket.SectionStates)
        {
            Consider(section.StartedAt);
            Consider(section.CompletedAt);
        }

        foreach (var slot in ticket.SlotStates)
        {
            Consider(slot.StartedAt);
            Consider(slot.CompletedAt);
            Consider(slot.LastAudioPlayedAt);
        }

        var latestSubmissionAt = await db.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id && s.SubmittedAt <= bound)
            .Select(s => (DateTime?)s.SubmittedAt)
            .MaxAsync(ct);
        Consider(latestSubmissionAt);

        return TicketSectionClockHelper.MinUtc(floor, bound);
    }

    // Freeze the decision at forwarding, while retaining recent outage evidence across brief
    // pre-forward recoveries and blocking post-recovery blips or spoofed rollback timestamps.
    private async Task<string> DetermineCause(StudentExamTicket ticket, ExamRecoveryIncident item,
        DateTime now, CancellationToken ct, bool allowUpgradeUnknown = false,
        DateTime? deviceDetectedAt = null,
        bool hasPendingDeviceEmergencyExit = false,
        bool hasPendingInvalidCaptureTime = false)
    {
        var priorRow = db.AuditLogs.Local
            .Where(a => a.EntityName == CauseEvidence && a.EntityId == item.Id)
            .OrderByDescending(a => a.CreatedAt)
            .FirstOrDefault()
            ?? await db.AuditLogs
                .Where(a => a.EntityName == CauseEvidence && a.EntityId == item.Id)
                .OrderByDescending(a => a.CreatedAt)
                .FirstOrDefaultAsync(ct);
        var priorCause = priorRow?.Action;
        if (priorRow != null)
        {
            if (!allowUpgradeUnknown || priorRow.Action == "ROOM_INFRASTRUCTURE")
            {
                return priorRow.Action;
            }
        }

        var start = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt!.Value);
        var until = item.ReportedAt == default || item.ReportedAt > now
            ? now
            : TicketSectionClockHelper.AsUtc(item.ReportedAt);
        var consumed = await db.OperationalIncidents()
            .Where(i => i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED" && i.Id != item.Id)
            .MaxAsync(i => i.ConsumedAt, ct);
        var lowerBound = consumed.HasValue && TicketSectionClockHelper.AsUtc(consumed.Value) > start
            ? TicketSectionClockHelper.AsUtc(consumed.Value)
            : start;
        var activityFloorUtc = await ComputeVerifiedActivityFloorAsync(
            ticket,
            item.Id,
            until,
            includeLastSyncAt: false,
            ct);

        var latestPersonalExitUtc = await db.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == "student_exam_tickets"
                && a.EntityId == ticket.Id
                && a.Action == "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED"
                && a.CreatedAt >= start
                && a.CreatedAt <= until
                && (consumed == null || a.CreatedAt > consumed))
            .Select(a => (DateTime?)a.CreatedAt)
            .MaxAsync(ct);

        var hasDeviceEmergencyExit = hasPendingDeviceEmergencyExit
            || db.AuditLogs.Local.Any(a => a.EntityName == DeviceEvidence
                && a.EntityId == item.Id
                && a.Action == "EMERGENCY_EXIT")
            || await db.AuditLogs
                .AsNoTracking()
                .AnyAsync(a => a.EntityName == DeviceEvidence
                    && a.EntityId == item.Id
                    && a.Action == "EMERGENCY_EXIT", ct);

        var hasInvalidCaptureTime = hasPendingInvalidCaptureTime
            || db.AuditLogs.Local.Any(l => l.EntityName == Entity
                && l.EntityId == item.Id
                && l.Action == InvalidCaptureTime)
            || await db.AuditLogs
                .AsNoTracking()
                .AnyAsync(l => l.EntityName == Entity
                    && l.EntityId == item.Id
                    && l.Action == InvalidCaptureTime, ct);

        var hasValidCaptureEvidence = !string.IsNullOrWhiteSpace(item.CaptureId)
            && item.QuestionId.HasValue
            && (deviceDetectedAt.HasValue || item.DetectedAt != default)
            && !hasInvalidCaptureTime;

        var faultTimeline = await db.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityName == "ExamSystemFault"
                && a.EntityId == ticket.Id
                && a.UserId == ticket.StudentId
                && (a.Action == "SERVICE_FAILURE" || a.Action == "AI_UNAVAILABLE" || a.Action == "SERVICE_RECOVERED")
                && a.CreatedAt >= lowerBound
                && a.CreatedAt <= until)
            .OrderBy(a => a.CreatedAt)
            .Select(a => new { a.Action, a.CreatedAt })
            .ToListAsync(ct);

        var detectedAnchor = deviceDetectedAt.HasValue
            ? TicketSectionClockHelper.AsUtc(deviceDetectedAt.Value)
            : (item.DetectedAt == default
                ? until
                : TicketSectionClockHelper.AsUtc(item.DetectedAt));
        DateTime? matchedFaultUtc = null;
        for (var idx = 0; idx < faultTimeline.Count; idx++)
        {
            var entry = faultTimeline[idx];
            if (entry.Action is not ("SERVICE_FAILURE" or "AI_UNAVAILABLE"))
            {
                continue;
            }

            if (consumed.HasValue && TicketSectionClockHelper.AsUtc(entry.CreatedAt) <= TicketSectionClockHelper.AsUtc(consumed.Value))
            {
                continue;
            }

            DateTime? nextRecoveryUtc = null;
            for (var rIdx = idx + 1; rIdx < faultTimeline.Count; rIdx++)
            {
                if (faultTimeline[rIdx].Action == "SERVICE_RECOVERED")
                {
                    nextRecoveryUtc = TicketSectionClockHelper.AsUtc(faultTimeline[rIdx].CreatedAt);
                    break;
                }
            }

            var faultUtc = TicketSectionClockHelper.AsUtc(entry.CreatedAt);
            if (!IsSystemFaultEvidence(faultUtc, nextRecoveryUtc, until))
            {
                continue;
            }

            if (nextRecoveryUtc.HasValue)
            {
                if (latestPersonalExitUtc.HasValue
                    && TicketSectionClockHelper.AsUtc(latestPersonalExitUtc.Value) >= nextRecoveryUtc.Value)
                {
                    continue;
                }

                if (hasDeviceEmergencyExit && detectedAnchor >= nextRecoveryUtc.Value)
                {
                    continue;
                }

                if (activityFloorUtc > nextRecoveryUtc.Value)
                {
                    continue;
                }

                if (hasInvalidCaptureTime)
                {
                    continue;
                }

                if (hasValidCaptureEvidence && detectedAnchor > nextRecoveryUtc.Value)
                {
                    continue;
                }
            }

            matchedFaultUtc = faultUtc;
            break;
        }

        var cause = "UNKNOWN";
        if (matchedFaultUtc.HasValue)
        {
            cause = "SYSTEM";
            item.DetectedAt = TicketSectionClockHelper.MaxUtc(matchedFaultUtc.Value, activityFloorUtc);
        }
        else
        {
            if (latestPersonalExitUtc.HasValue || hasDeviceEmergencyExit)
            {
                cause = "PERSONAL";
            }

            if (priorCause == "SYSTEM")
            {
                var forwardAtUtc = db.AuditLogs.Local
                    .Where(a => a.EntityName == Entity && a.EntityId == item.Id && a.Action == "FORWARD")
                    .OrderByDescending(a => a.CreatedAt)
                    .Select(a => (DateTime?)TicketSectionClockHelper.AsUtc(a.CreatedAt))
                    .FirstOrDefault()
                    ?? await db.AuditLogs
                        .AsNoTracking()
                        .Where(a => a.EntityName == Entity && a.EntityId == item.Id && a.Action == "FORWARD")
                        .OrderByDescending(a => a.CreatedAt)
                        .Select(a => (DateTime?)a.CreatedAt)
                        .FirstOrDefaultAsync(ct);

                var fallbackDetectedAt = forwardAtUtc.HasValue
                    ? TicketSectionClockHelper.AsUtc(forwardAtUtc.Value)
                    : (item.ReportedAt != default
                        ? TicketSectionClockHelper.AsUtc(item.ReportedAt)
                        : now);

                item.DetectedAt = !hasInvalidCaptureTime && deviceDetectedAt.HasValue
                    ? TicketSectionClockHelper.MinUtc(fallbackDetectedAt, TicketSectionClockHelper.AsUtc(deviceDetectedAt.Value))
                    : fallbackDetectedAt;
            }
        }

        if (priorRow != null)
        {
            priorRow.Action = cause;
        }
        else
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = CauseEvidence,
                EntityId = item.Id,
                Action = cause,
                CreatedAt = now
            });
        }

        return cause;
    }

    private async Task ApplyRoomInfrastructureCauseAsync(ExamRecoveryIncident item, Guid actor, string reason, DateTime now, CancellationToken ct)
    {
        var priorRow = await db.AuditLogs
            .Where(a => a.EntityName == CauseEvidence && a.EntityId == item.Id)
            .OrderByDescending(a => a.CreatedAt)
            .FirstOrDefaultAsync(ct);
        if (priorRow is null)
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = CauseEvidence,
                EntityId = item.Id,
                Action = "ROOM_INFRASTRUCTURE",
                UserId = actor,
                NewValues = reason,
                CreatedAt = now
            });
        }
        else if (priorRow.Action != "SYSTEM")
        {
            priorRow.Action = "ROOM_INFRASTRUCTURE";
            priorRow.UserId = actor;
            priorRow.NewValues = reason;
        }

        AuditSession(item.Id, actor, new RecoveryDecision("ROOM_INFRASTRUCTURE_CONFIRMED", reason, IsRoomInfrastructureFault: true), now);
    }

    private bool AttachSessionEvidence(
        StudentExamTicket ticket,
        ExamRecoveryIncident item,
        IncidentReport signal,
        DateTime now,
        DateTime activityFloorUtc,
        bool allowFirstForwardedEvidence,
        bool lockServerSystemTimestamp,
        out DateTime? validatedDeviceDetectedAt,
        out bool addedInvalidCaptureTime)
    {
        validatedDeviceDetectedAt = null;
        addedInvalidCaptureTime = false;
        var canAttachStatus = item.Status == "OPEN" || (allowFirstForwardedEvidence && item.Status == "FORWARDED");
        if (!canAttachStatus || item.CaptureId != null || string.IsNullOrWhiteSpace(signal.CaptureId)
            || signal.QuestionId == null) return false;

        // A bad clock does not invalidate the interrupted recording itself.
        item.CaptureId = signal.CaptureId;
        item.QuestionId = signal.QuestionId;
        item.QuestionItemId = signal.QuestionItemId;
        var detected = signal.DetectedAt.UtcDateTime;
        var startedAt = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt!.Value);
        if (detected < startedAt || detected > now)
        {
            AuditSession(item.Id, ticket.StudentId,
                new RecoveryDecision(InvalidCaptureTime, "Thời điểm ghi âm không hợp lệ. Tính từ lúc giám thị chuyển yêu cầu."), now);
            addedInvalidCaptureTime = true;
            return true;
        }

        var verifiedFloorUtc = TicketSectionClockHelper.MaxUtc(startedAt, activityFloorUtc);
        if (detected < verifiedFloorUtc)
        {
            if ((verifiedFloorUtc - detected).TotalSeconds > OfficialExamRules.MaxRecoveryDetectedRollbackSeconds)
            {
                AuditSession(item.Id, ticket.StudentId,
                    new RecoveryDecision(InvalidCaptureTime,
                        $"Thời điểm phát hiện sự cố lùi quá {OfficialExamRules.MaxRecoveryDetectedRollbackSeconds} giây so với hoạt động xác thực gần nhất trên máy chủ. Tính từ lúc giám thị chuyển yêu cầu."), now);
                addedInvalidCaptureTime = true;
                return true;
            }

            detected = verifiedFloorUtc <= now ? verifiedFloorUtc : now;
        }

        if (!lockServerSystemTimestamp)
        {
            item.DetectedAt = item.Status == "FORWARDED" && item.DetectedAt != default
                ? TicketSectionClockHelper.MinUtc(item.DetectedAt, detected)
                : detected;
        }

        validatedDeviceDetectedAt = detected;
        return true;
    }

    private ExamRecoveryIncident OpenSession(StudentExamTicket ticket, Guid id, DateTime now)
    {
        var item = new ExamRecoveryIncident {
            Id = id, TicketId = ticket.Id, Kind = "SESSION_INTERRUPTED",
            DetectedAt = now, ReportedAt = now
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
        if (ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress || ticket.Shift.Status != ExamShiftWindow.InProgress)
            return Fail("INCIDENT_NOT_OPEN");
        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        var items = await db.OperationalIncidents().Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
        var item = PendingSession(items) ?? OpenSession(ticket, Guid.NewGuid(), now);
        return await DecideSession(ticket, item, req.ActorId, req.Decision, false, now, ct);
    }

    private async Task<Result<object>> DecideSession(StudentExamTicket ticket, ExamRecoveryIncident item,
        Guid actor, RecoveryDecision action, bool officer, DateTime now, CancellationToken ct)
    {
        if (ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress || ticket.ExamStartedAt == null ||
            ticket.Shift.Status != ExamShiftWindow.InProgress || ticket.ResumeState is not ("HOLD" or "RESUME_READY"))
            return Fail("INCIDENT_NOT_OPEN");
        if (ticket.ResumeState == "RESUME_READY" && action.Action != "DENY_RESUME")
            return Fail("INCIDENT_NOT_OPEN");
        if (action.IsRoomInfrastructureFault && (!officer || action.Action != "APPROVE_RESUME"))
            return Fail("FORBIDDEN");
        if (action.Action == "APPROVE_RESUME" && action.IsRoomInfrastructureFault)
        {
            var trimmedInfraReason = action.Reason?.Trim() ?? string.Empty;
            if (trimmedInfraReason.Length < OfficialExamRules.MinRoomInfrastructureReasonLength)
            {
                return Fail($"VALIDATION: Khi xác nhận sự cố hạ tầng phòng thi / hệ thống, bắt buộc nhập lý do kiểm toán tối thiểu {OfficialExamRules.MinRoomInfrastructureReasonLength} ký tự.");
            }
        }
        if (officer && action.Action is "APPROVE_RESUME" or "DENY_RESUME" &&
            await DisciplineReview.Actionable(db, now).AnyAsync(l => l.TicketId == ticket.Id, ct))
            return Fail("REVIEW_REQUIRED");
        if (action.BatchId.HasValue && officer)
        {
            if (action.Action != "APPROVE_RESUME" ||
                !await db.AuditLogs.AnyAsync(a => a.EntityName == ReviewEntity && a.EntityId == item.Id && a.Action == GroupReport, ct))
                return Fail("INDIVIDUAL_ONLY");
            if (await RiskTickets().ContainsAsync(ticket.Id, ct))
                return Fail("REVIEW_REQUIRED");
        }
        switch (action.Action)
        {
            case "FORWARD" when !officer && ticket.Shift.ProctorUserId == actor && item.Status == "OPEN":
                if (string.IsNullOrWhiteSpace(item.CaptureId) || item.QuestionId == null ||
                    db.AuditLogs.Local.Any(l => l.EntityName == Entity && l.EntityId == item.Id &&
                        l.Action == InvalidCaptureTime) ||
                    await db.AuditLogs.AnyAsync(l => l.EntityName == Entity && l.EntityId == item.Id &&
                        l.Action == InvalidCaptureTime, ct))
                    item.DetectedAt = now;
                await DetermineCause(ticket, item, now, ct);
                item.Status = "FORWARDED";
                break;
            case "APPROVE_RESUME" when officer && item.Status == "FORWARDED" && ticket.ResumeState == "HOLD":
                if (action.IsRoomInfrastructureFault)
                {
                    await ApplyRoomInfrastructureCauseAsync(item, actor, action.Reason!.Trim(), now, ct);
                }

                var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
                if (deadline == null)
                    return Fail("EXAM_ENDED");
                var deadlineUtc = TicketSectionClockHelper.AsUtc(deadline.Value);
                var shiftEndUtc = ticket.Shift.EndTime != default
                    ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
                    : (DateTime?)null;
                var detectedAtUtc = TicketSectionClockHelper.AsUtc(item.DetectedAt);
                var hadRemainingBeforeShiftEnd = deadlineUtc > detectedAtUtc
                    && (!shiftEndUtc.HasValue || shiftEndUtc.Value > detectedAtUtc);
                if (deadlineUtc <= detectedAtUtc
                    || (shiftEndUtc.HasValue && shiftEndUtc.Value <= now))
                {
                    item.Status = "RESOLVED";
                    ticket.ResumeState = "SEALED_SYNC";
                    item.ResolvedAt = now;
                    item.ResolvedBy = actor;
                    item.ConsumedAt = now;
                    item.Reason = string.IsNullOrWhiteSpace(action.Reason) ? null : action.Reason.Trim();
                    if (hadRemainingBeforeShiftEnd && shiftEndUtc.HasValue && shiftEndUtc.Value <= now)
                    {
                        var lostSeconds = Math.Max(
                            1,
                            (int)Math.Round((TicketSectionClockHelper.MinUtc(deadlineUtc, shiftEndUtc.Value) - detectedAtUtc).TotalSeconds));
                        db.AuditLogs.Add(new AuditLog
                        {
                            EntityName = "student_exam_tickets",
                            EntityId = ticket.Id,
                            UserId = actor,
                            Action = "TIME_TRUNCATED_BY_SHIFT_END",
                            NewValues = JsonSerializer.Serialize(new
                            {
                                incidentId = item.Id,
                                shiftId = ticket.ShiftId,
                                truncatedSeconds = lostSeconds,
                                clampedDeadlineUtc = shiftEndUtc.Value,
                                shiftEndTimeUtc = shiftEndUtc.Value
                            }),
                            CreatedAt = now
                        });
                        await OfficialExamReconciliation05AHelper.EnsureRequiredAuditAsync(
                            db,
                            ticket.Id,
                            actor,
                            "TIME_TRUNCATED_BY_SHIFT_END",
                            new
                            {
                                incidentId = item.Id,
                                shiftId = ticket.ShiftId,
                                truncatedSeconds = lostSeconds,
                                shiftEndTimeUtc = shiftEndUtc.Value
                            },
                            now,
                            ct);
                    }
                    break;
                }
                item.Status = "APPROVED";
                ticket.ResumeState = "RESUME_READY";
                item.ResolvedAt = now;
                item.ResolvedBy = actor;
                item.Reason = string.IsNullOrWhiteSpace(action.Reason) ? null : action.Reason.Trim();
                break;
            case "DENY_RESUME" when officer && ((item.Status == "FORWARDED" && ticket.ResumeState == "HOLD")
                || (item.Status == "APPROVED" && ticket.ResumeState == "RESUME_READY")):
                item.Status = "DENIED";
                ticket.ResumeState = "BLOCKED";
                ticket.Status = ExamTicketStatus.Locked;
                item.ResolvedAt = now;
                item.ResolvedBy = actor;
                item.Reason = string.IsNullOrWhiteSpace(action.Reason) ? null : action.Reason.Trim();
                break;
            case "FORWARD" when !officer && ticket.Shift.ProctorUserId == actor && item.Status == "FORWARDED":
                return Result<object>.Success(item.Id);
            default: return Fail("FORBIDDEN");
        }
        AuditSession(item.Id, actor, action, now);
        if (action.BatchId.HasValue)
            RecordReview(item.Id, actor, officer ? GroupApproval : GroupReport, action.BatchId, now);
        await db.SaveChangesAsync(ct);
        return Result<object>.Success(item.Id);
    }

    private void AuditSession(Guid id, Guid actor, RecoveryDecision decision, DateTime now) =>
        db.AuditLogs.Add(new AuditLog {
            EntityName = Entity, EntityId = id, UserId = actor, CreatedAt = now,
            Action = decision.Action, NewValues = JsonSerializer.Serialize(decision)
        });

    private async Task<string?> ResumeAsync(StudentExamTicket ticket, List<ExamRecoveryIncident> incidents, Guid id, DateTime now, CancellationToken ct)
    {
        var item = incidents.SingleOrDefault(i => i.Id == id && i.Kind == "SESSION_INTERRUPTED");
        if (item == null) return "NOT_FOUND";
        if (item.Status == "RESUMED" && ticket.ResumeState is "ACTIVE" or "SEALED_SYNC" or "SYNC_ONLY") return null;
        if (ticket.ResumeState != "RESUME_READY" || item.Status != "APPROVED" || item.ResolvedAt == null)
            return "RESUME_NOT_APPROVED";
        // A formal request may arrive after approval but before the student clicks Continue.
        if (await DisciplineReview.Actionable(db, now).AnyAsync(l => l.TicketId == ticket.Id, ct))
            return "REVIEW_REQUIRED";
        var cause = await DetermineCause(ticket, item, now, ct);
        var detectedAt = TicketSectionClockHelper.AsUtc(item.DetectedAt);
        var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        if (deadline == null || deadline <= detectedAt) return "EXAM_ENDED";

        var shiftCeilingUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        var oldTicketDeadline = shiftCeilingUtc.HasValue
            ? TicketSectionClockHelper.MinUtc(TicketSectionClockHelper.AsUtc(deadline.Value), shiftCeilingUtc.Value)
            : TicketSectionClockHelper.AsUtc(deadline.Value);
        if (oldTicketDeadline <= detectedAt) return "EXAM_ENDED";

        var isFreezeEligible = ResolveRecoveryMode(cause) == "FREEZE";
        DateTime newTicketDeadline;
        int appliedFreezeSeconds;
        DateTime? unclampedTicketDeadlineUtc = null;
        DateTime? unclampedSectionDeadlineUtc = null;
        DateTime? unclampedSlotDeadlineUtc = null;
        var truncatedSeconds = 0;

        if (isFreezeEligible && now > detectedAt)
        {
            var examEffectiveDetected = ticket.ExamStartedAt.HasValue
                ? TicketSectionClockHelper.MaxUtc(detectedAt, ticket.ExamStartedAt.Value)
                : detectedAt;
            var frozenRemainingExamSeconds = Math.Max(0, (int)Math.Round((oldTicketDeadline - examEffectiveDetected).TotalSeconds));
            // A late HOLD report can cover a service fault already credited by the AI pipeline.
            var uncovered = await ExamSystemFault.UncoveredSecondsAsync(db, ticket.Id, examEffectiveDetected, now, ct);
            var overlap = Math.Max(0, (int)(now - examEffectiveDetected).TotalSeconds - uncovered);
            var unclampedTicketDeadline = now.AddSeconds(Math.Max(0, frozenRemainingExamSeconds - overlap));
            unclampedTicketDeadlineUtc = unclampedTicketDeadline;
            if (shiftCeilingUtc.HasValue && unclampedTicketDeadline > shiftCeilingUtc.Value)
            {
                truncatedSeconds = Math.Max(
                    truncatedSeconds,
                    Math.Max(1, (int)Math.Round((unclampedTicketDeadline - shiftCeilingUtc.Value).TotalSeconds)));
            }

            newTicketDeadline = shiftCeilingUtc.HasValue
                ? TicketSectionClockHelper.MinUtc(unclampedTicketDeadline, shiftCeilingUtc.Value)
                : unclampedTicketDeadline;
            appliedFreezeSeconds = Math.Max(0, (int)Math.Round((newTicketDeadline - oldTicketDeadline).TotalSeconds));

            ticket.CompensatedSeconds += appliedFreezeSeconds;
            ticket.ExamDeadlineUtc = newTicketDeadline;

            foreach (var section in ticket.SectionStates.Where(x =>
                x.Status == TicketSectionStatus.InProgress
                && x.DeadlineUtc.HasValue
                && TicketSectionClockHelper.AsUtc(x.DeadlineUtc.Value) > detectedAt))
            {
                var sectionEffectiveDetected = section.StartedAt.HasValue
                    ? TicketSectionClockHelper.MaxUtc(detectedAt, section.StartedAt.Value)
                    : examEffectiveDetected;
                var rawFrozenSectionSeconds = Math.Max(
                    0,
                    (int)Math.Round((TicketSectionClockHelper.AsUtc(section.DeadlineUtc!.Value) - sectionEffectiveDetected).TotalSeconds) - overlap);
                var frozenRemainingSectionSeconds = section.AllocatedSeconds > 0
                    ? Math.Min(section.AllocatedSeconds + Math.Max(0, section.CarryOverSeconds), rawFrozenSectionSeconds)
                    : rawFrozenSectionSeconds;
                var unclampedSectionDeadline = now.AddSeconds(frozenRemainingSectionSeconds);
                if (!unclampedSectionDeadlineUtc.HasValue || unclampedSectionDeadline > unclampedSectionDeadlineUtc.Value)
                {
                    unclampedSectionDeadlineUtc = unclampedSectionDeadline;
                }

                if (shiftCeilingUtc.HasValue && unclampedSectionDeadline > shiftCeilingUtc.Value)
                {
                    truncatedSeconds = Math.Max(
                        truncatedSeconds,
                        Math.Max(1, (int)Math.Round((unclampedSectionDeadline - shiftCeilingUtc.Value).TotalSeconds)));
                }

                section.DeadlineUtc = TicketSectionClockHelper.MinUtc(
                    unclampedSectionDeadline,
                    newTicketDeadline);
            }

            foreach (var slot in ticket.SlotStates.Where(x =>
                x.Status == TicketSlotStatus.InProgress
                && x.DeadlineUtc.HasValue
                && TicketSectionClockHelper.AsUtc(x.DeadlineUtc.Value) > detectedAt))
            {
                var activeSectionDeadline = ticket.SectionStates.FirstOrDefault(s => s.Id == slot.SectionStateId)?.DeadlineUtc
                    ?? ticket.SectionStates.FirstOrDefault(s => s.Status == TicketSectionStatus.InProgress)?.DeadlineUtc;
                var slotCeiling = activeSectionDeadline.HasValue
                    ? TicketSectionClockHelper.MinUtc(activeSectionDeadline.Value, newTicketDeadline)
                    : newTicketDeadline;
                var slotEffectiveDetected = slot.StartedAt.HasValue
                    ? TicketSectionClockHelper.MaxUtc(detectedAt, slot.StartedAt.Value)
                    : examEffectiveDetected;
                var rawFrozenSlotSeconds = Math.Max(
                    0,
                    (int)Math.Round((TicketSectionClockHelper.AsUtc(slot.DeadlineUtc!.Value) - slotEffectiveDetected).TotalSeconds) - overlap);
                var frozenRemainingSlotSeconds = slot.AllocatedSeconds is > 0
                    ? Math.Min(slot.AllocatedSeconds.Value + Math.Max(0, slot.CarryOverSeconds), rawFrozenSlotSeconds)
                    : rawFrozenSlotSeconds;
                var unclampedSlotDeadline = now.AddSeconds(frozenRemainingSlotSeconds);
                if (!unclampedSlotDeadlineUtc.HasValue || unclampedSlotDeadline > unclampedSlotDeadlineUtc.Value)
                {
                    unclampedSlotDeadlineUtc = unclampedSlotDeadline;
                }

                if (shiftCeilingUtc.HasValue && unclampedSlotDeadline > shiftCeilingUtc.Value)
                {
                    truncatedSeconds = Math.Max(
                        truncatedSeconds,
                        Math.Max(1, (int)Math.Round((unclampedSlotDeadline - shiftCeilingUtc.Value).TotalSeconds)));
                }

                slot.DeadlineUtc = TicketSectionClockHelper.MinUtc(
                    unclampedSlotDeadline,
                    slotCeiling);
            }
        }
        else
        {
            newTicketDeadline = oldTicketDeadline;
            ticket.ExamDeadlineUtc = newTicketDeadline;
            appliedFreezeSeconds = 0;
        }

        if (truncatedSeconds > 0 && shiftCeilingUtc.HasValue)
        {
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                UserId = ticket.StudentId,
                Action = "TIME_TRUNCATED_BY_SHIFT_END",
                OldValues = JsonSerializer.Serialize(new
                {
                    unclampedTicketDeadlineUtc,
                    unclampedSectionDeadlineUtc,
                    unclampedSlotDeadlineUtc
                }),
                NewValues = JsonSerializer.Serialize(new
                {
                    incidentId = item.Id,
                    shiftId = ticket.ShiftId,
                    truncatedSeconds,
                    clampedDeadlineUtc = newTicketDeadline,
                    shiftEndTimeUtc = shiftCeilingUtc.Value
                }),
                CreatedAt = now
            });
            await OfficialExamReconciliation05AHelper.EnsureRequiredAuditAsync(
                db,
                ticket.Id,
                ticket.StudentId,
                "TIME_TRUNCATED_BY_SHIFT_END",
                new
                {
                    incidentId = item.Id,
                    shiftId = ticket.ShiftId,
                    truncatedSeconds,
                    clampedDeadlineUtc = newTicketDeadline,
                    shiftEndTimeUtc = shiftCeilingUtc.Value
                },
                now,
                ct);
        }

        item.CompensationSeconds = appliedFreezeSeconds;
        item.ConsumedAt = now;
        item.Status = "RESUMED";
        // Only an approved, consumed recovery permits restart of interrupted playback.
        if (newTicketDeadline > now)
        {
            var interrupted = await db.ExamQuestionSubmissions
                .Where(row => row.TicketId == ticket.Id && row.RoleplayPlaybackState == "PLAYING")
                .ToListAsync(ct);
            foreach (var row in interrupted)
                row.RoleplayPlaybackState = "NOT_PLAYED";
        }
        ticket.ResumeState = newTicketDeadline <= now ? "SEALED_SYNC" : "ACTIVE";
        var auditSummary = isFreezeEligible
            ? $"Đóng băng đồng hồ trong ca ({cause}, dịch mốc hạn +{appliedFreezeSeconds} giây, trần ca cố định)"
            : $"Tiếp tục theo giờ thực ({cause}, 0 giây đóng băng)";
        AuditSession(item.Id, ticket.StudentId, new RecoveryDecision("RESUME", auditSummary), now);
        return null;
    }

    internal static Task<int> SecondsBeforeNextShiftAsync(IApplicationDbContext db,
        StudentExamTicket ticket, DateTime deadline, CancellationToken ct)
    {
        _ = db;
        _ = ct;
        if (ticket.Shift.EndTime == default)
        {
            return Task.FromResult(int.MaxValue);
        }

        var shiftEndUtc = TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);
        var deadlineUtc = TicketSectionClockHelper.AsUtc(deadline);
        return Task.FromResult(Math.Max(0, (int)Math.Floor((shiftEndUtc - deadlineUtc).TotalSeconds)));
    }
}
