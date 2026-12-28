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
    private const string CauseEvidence = "ExamRecoveryCause";

    // Freeze the decision at forwarding, independent of device claims and later polling.
    // An old fault, or one already used by a previous resume, must never buy another extension.
    private async Task<string> DetermineCause(StudentExamTicket ticket, ExamRecoveryIncident item,
        DateTime now, CancellationToken ct)
    {
        var prior = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == CauseEvidence && a.EntityId == item.Id)
            .Select(a => a.Action).FirstOrDefaultAsync(ct);
        if (prior != null) return prior;

        var start = TicketSectionClockHelper.AsUtc(ticket.ExamStartedAt!.Value);
        var until = item.ReportedAt == default || item.ReportedAt > now ? now : item.ReportedAt;
        var consumed = await db.ExamRecoveryIncidents.Where(i => i.TicketId == ticket.Id &&
            i.Kind == "SESSION_INTERRUPTED" && i.Id != item.Id).MaxAsync(i => i.ConsumedAt, ct);
        // A retry that succeeded ends the fault interval. A prolonged outage is still
        // evidence even when it took longer to report than the maximum award.
        var recovered = await db.AuditLogs.Where(a => a.EntityName == "ExamSystemFault" &&
            a.EntityId == ticket.Id && a.UserId == ticket.StudentId && a.Action == "SERVICE_RECOVERED" &&
            a.CreatedAt <= until).MaxAsync(a => (DateTime?)a.CreatedAt, ct);
        var fault = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == "ExamSystemFault" && a.EntityId == ticket.Id &&
                a.UserId == ticket.StudentId && a.Action == "SERVICE_FAILURE" &&
                a.CreatedAt >= start && a.CreatedAt <= until && (recovered == null || a.CreatedAt > recovered) &&
                (consumed == null || a.CreatedAt > consumed))
            .OrderBy(a => a.CreatedAt).Select(a => (DateTime?)a.CreatedAt).FirstOrDefaultAsync(ct);
        var cause = "UNKNOWN";
        if (fault.HasValue)
        {
            cause = "SYSTEM";
            item.DetectedAt = fault.Value;
        }
        else if (await db.AuditLogs.AnyAsync(a => a.EntityName == "student_exam_tickets" &&
            a.EntityId == ticket.Id && a.Action == "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED" &&
            a.CreatedAt >= start && a.CreatedAt <= until &&
            (consumed == null || a.CreatedAt > consumed), ct))
            cause = "PERSONAL";
        db.AuditLogs.Add(new AuditLog { EntityName = CauseEvidence, EntityId = item.Id,
            Action = cause, CreatedAt = now });
        return cause;
    }

    private void AttachSessionEvidence(StudentExamTicket ticket, ExamRecoveryIncident item, IncidentReport signal, DateTime now)
    {
        if (item.Status != "OPEN" || item.CaptureId != null || string.IsNullOrWhiteSpace(signal.CaptureId)
            || signal.QuestionId == null) return;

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
            return;
        }
        if (ticket.LastSyncAt.HasValue)
        {
            var lastSyncUtc = TicketSectionClockHelper.AsUtc(ticket.LastSyncAt.Value);
            if (detected < lastSyncUtc)
            {
                if ((lastSyncUtc - detected).TotalSeconds > OfficialExamRules.MaxRecoveryDetectedRollbackSeconds)
                {
                    AuditSession(item.Id, ticket.StudentId,
                        new RecoveryDecision(InvalidCaptureTime,
                            $"Thời điểm phát hiện sự cố lùi quá {OfficialExamRules.MaxRecoveryDetectedRollbackSeconds} giây so với lần đồng bộ gần nhất. Tính từ lúc giám thị chuyển yêu cầu."), now);
                    return;
                }

                detected = lastSyncUtc <= now ? lastSyncUtc : now;
            }
        }
        item.DetectedAt = detected;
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
        var items = await db.ExamRecoveryIncidents.Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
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
        if (action.BatchId.HasValue && officer)
        {
            if (action.Action != "APPROVE_RESUME" ||
                !await db.AuditLogs.AnyAsync(a => a.EntityName == ReviewEntity && a.EntityId == item.Id && a.Action == GroupReport, ct))
                return Fail("INDIVIDUAL_ONLY");
            if (await DisciplineReview.Pending(db).AnyAsync(l => l.TicketId == ticket.Id, ct)
                || await RiskTickets().ContainsAsync(ticket.Id, ct))
                return Fail("REVIEW_REQUIRED");
        }
        switch (action.Action)
        {
            case "FORWARD" when !officer && ticket.Shift.ProctorUserId == actor && item.Status == "OPEN":
                if (string.IsNullOrWhiteSpace(item.CaptureId) || item.QuestionId == null ||
                    await db.AuditLogs.AnyAsync(l => l.EntityName == Entity && l.EntityId == item.Id &&
                        l.Action == InvalidCaptureTime, ct))
                    item.DetectedAt = now;
                await DetermineCause(ticket, item, now, ct);
                item.Status = "FORWARDED";
                break;
            case "APPROVE_RESUME" when officer && item.Status == "FORWARDED" && ticket.ResumeState == "HOLD":
                var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
                if (deadline == null)
                    return Fail("EXAM_ENDED");
                var deadlineUtc = TicketSectionClockHelper.AsUtc(deadline.Value);
                if (deadlineUtc <= TicketSectionClockHelper.AsUtc(item.DetectedAt))
                {
                    item.Status = "RESOLVED";
                    ticket.ResumeState = "SEALED_SYNC";
                    item.ResolvedAt = now;
                    item.ResolvedBy = actor;
                    item.ConsumedAt = now;
                    item.Reason = string.IsNullOrWhiteSpace(action.Reason) ? null : action.Reason.Trim();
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
        var cause = await DetermineCause(ticket, item, now, ct);
        var detectedAt = TicketSectionClockHelper.AsUtc(item.DetectedAt);
        var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        if (deadline == null || deadline <= detectedAt) return "EXAM_ENDED";
        // Approval alone does not restore access. Compensate until the device resumes.
        var rawSeconds = cause == "SYSTEM" ? await ExamSystemFault.UncoveredSecondsAsync(db, ticket.Id, detectedAt, now, ct) : 0;

        var maxByNextShift = await SecondsBeforeNextShiftAsync(db, ticket, deadline.Value, ct);
        var remainingRecoveryCap = await ExamSystemFault.RemainingSecondsAsync(db, ticket.Id, ct);
        var seconds = Math.Min(rawSeconds, Math.Min(maxByNextShift, remainingRecoveryCap));

        var newTicketDeadline = deadline.Value.AddSeconds(seconds);
        ticket.CompensatedSeconds += seconds;
        ticket.ExamDeadlineUtc = newTicketDeadline;
        foreach (var section in ticket.SectionStates.Where(x =>
            x.Status == TicketSectionStatus.InProgress
            && x.DeadlineUtc.HasValue
            && TicketSectionClockHelper.AsUtc(x.DeadlineUtc.Value) > detectedAt))
        {
            var shiftedSectionDeadline = TicketSectionClockHelper.AsUtc(section.DeadlineUtc!.Value).AddSeconds(seconds);
            section.DeadlineUtc = TicketSectionClockHelper.MinUtc(shiftedSectionDeadline, newTicketDeadline);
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
            var shiftedSlotDeadline = TicketSectionClockHelper.AsUtc(slot.DeadlineUtc!.Value).AddSeconds(seconds);
            slot.DeadlineUtc = TicketSectionClockHelper.MinUtc(shiftedSlotDeadline, slotCeiling);
        }

        item.CompensationSeconds = seconds;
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
        AuditSession(item.Id, ticket.StudentId, new RecoveryDecision("RESUME", $"Bù {seconds} giây"), now);
        return null;
    }

    internal static async Task<int> SecondsBeforeNextShiftAsync(IApplicationDbContext db,
        StudentExamTicket ticket, DateTime deadline, CancellationToken ct)
    {
        DateTime? nextShiftStartUtc = null;
        if (ticket.Shift.EndTime != default)
        {
            var shiftEndUtc = TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);
            var shiftRoom = ticket.Shift.RoomLab?.Trim();
            var hasRoom = !string.IsNullOrWhiteSpace(shiftRoom);
            var shiftRoomLower = hasRoom ? shiftRoom!.ToLowerInvariant() : string.Empty;
            var proctorId = ticket.Shift.ProctorUserId;
            var hasProctor = proctorId.HasValue;
            var proctorValue = proctorId.GetValueOrDefault();

            var studentId = ticket.StudentId;
            // Reviewers work after the exam. Only the student, proctor or room can overlap.
            var nextStart = await db.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id != ticket.ShiftId
                    && s.Status.ToLower() != ExamShiftWindow.Cancelled
                    && s.Status.ToLower() != ExamShiftWindow.Completed
                    && (ticket.Shift.StartTime != default ? s.StartTime > ticket.Shift.StartTime : s.StartTime >= shiftEndUtc)
                    && (s.StudentExamTickets.Any(t => t.StudentId == studentId)
                        || (hasProctor && s.ProctorUserId == proctorValue)
                        || (hasRoom && s.RoomLab != null && s.RoomLab.Trim().ToLower() == shiftRoomLower)))
                .MinAsync(s => (DateTime?)s.StartTime, ct);
            if (nextStart.HasValue) nextShiftStartUtc = TicketSectionClockHelper.AsUtc(nextStart.Value);
        }
        var maxByNextShift = nextShiftStartUtc.HasValue
            ? Math.Max(0, (int)Math.Floor((nextShiftStartUtc.Value - ExamShiftWindow.PreShiftCheckInLeadTime - ExamShiftWindow.SubmissionGracePeriod - deadline).TotalSeconds))
            : int.MaxValue;
        return maxByNextShift;
    }
}
