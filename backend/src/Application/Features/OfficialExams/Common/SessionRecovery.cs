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
        if (item.Status == "RESUMED" && ticket.ResumeState == "ACTIVE") return null;
        if (ticket.ResumeState != "RESUME_READY" || item.Status != "APPROVED" || item.ResolvedAt == null)
            return "RESUME_NOT_APPROVED";
        var detectedAt = TicketSectionClockHelper.AsUtc(item.DetectedAt);
        var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        if (deadline == null || deadline <= detectedAt) return "EXAM_ENDED";
        // Approval alone does not restore access. Compensate until the device resumes.
        var rawSeconds = Math.Max(0, (int)(now - detectedAt).TotalSeconds);

        var maxByNextShift = await SecondsBeforeNextShiftAsync(db, ticket, deadline.Value, ct);
        var priorRecoverySeconds = incidents
            .Where(i => i.Id != item.Id && i.Kind == "SESSION_INTERRUPTED" && i.CompensationSeconds > 0)
            .Sum(i => i.CompensationSeconds);
        var remainingRecoveryCap = Math.Max(0, OfficialExamRules.MaxRecoveryCompensatedSeconds - priorRecoverySeconds);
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
            var minUtc = DateTime.SpecifyKind(DateTime.MinValue, DateTimeKind.Utc);
            var minStartFilter = shiftEndUtc > minUtc.AddDays(1) ? shiftEndUtc.AddDays(-1) : minUtc;
            var shiftRoom = ticket.Shift.RoomLab?.Trim();
            var hasRoom = !string.IsNullOrWhiteSpace(shiftRoom);
            var proctorId = ticket.Shift.ProctorUserId;
            var examinerId = ticket.Shift.ExaminerUserId;

            if (hasRoom || proctorId.HasValue || examinerId.HasValue)
            {
                var candidateShifts = await db.RealExamSessionShifts
                    .AsNoTracking()
                    .Where(s => s.Id != ticket.ShiftId
                        && s.Status.ToLower() != ExamShiftWindow.Cancelled
                        && s.StartTime >= minStartFilter
                        && ((proctorId.HasValue && (s.ProctorUserId == proctorId.Value || s.ExaminerUserId == proctorId.Value))
                            || (examinerId.HasValue && (s.ExaminerUserId == examinerId.Value || s.ProctorUserId == examinerId.Value))
                            || (hasRoom && s.RoomLab != null)))
                    .Select(s => new { s.StartTime, s.RoomLab, s.ProctorUserId, s.ExaminerUserId })
                    .ToListAsync(ct);

                nextShiftStartUtc = candidateShifts
                    .Where(s =>
                        (hasRoom && s.RoomLab != null && s.RoomLab.Trim().Equals(shiftRoom, StringComparison.OrdinalIgnoreCase))
                        || (proctorId.HasValue && (s.ProctorUserId == proctorId.Value || s.ExaminerUserId == proctorId.Value))
                        || (examinerId.HasValue && (s.ExaminerUserId == examinerId.Value || s.ProctorUserId == examinerId.Value)))
                    .Select(s => TicketSectionClockHelper.AsUtc(s.StartTime))
                    .Where(startUtc => startUtc >= shiftEndUtc)
                    .OrderBy(startUtc => startUtc)
                    .Cast<DateTime?>()
                    .FirstOrDefault();
            }
        }

        var maxByNextShift = nextShiftStartUtc.HasValue
            ? Math.Max(0, (int)Math.Floor((nextShiftStartUtc.Value - ExamShiftWindow.SubmissionGracePeriod - deadline).TotalSeconds))
            : int.MaxValue;
        return maxByNextShift;
    }
}
