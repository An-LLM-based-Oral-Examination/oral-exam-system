using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands;

internal static class ShiftMutationGuard
{
    public const string MakeupAuditDeleteBlockedError =
        "CONFLICT: MAKEUP_AUDIT_HISTORY_PROTECTED: Vé thi đang lưu giữ hồ sơ kiểm toán của lượt thi trước đã hủy để xếp thi bù. Vui lòng chuyển vé sang phòng thi khác thay vì xóa vé hoặc hủy phòng.";

    public static async Task<string?> Conflict(IApplicationDbContext context, RealExamSessionShift shift,
        bool deleting, CancellationToken cancellationToken,
        bool allowRevokeUnusedTickets = false,
        bool allowPastStartWhenUnopened = false)
    {
        if (shift.IsExamPublished || shift.PublishedAt.HasValue) return ShiftMutationErrors.Published;
        if (!string.Equals(shift.Status, "scheduled", StringComparison.OrdinalIgnoreCase)) return ShiftMutationErrors.NotScheduled;
        var startCutoffUtc = deleting
            ? OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime).AddMinutes(-15)
            : OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime);
        if (!allowPastStartWhenUnopened && startCutoffUtc <= DateTime.UtcNow) return ShiftMutationErrors.AlreadyStarted;
        var tickets = context.StudentExamTickets.Where(ticket => ticket.ShiftId == shift.Id);
        if (await context.ExamQuestionSubmissions.AnyAsync(submission => tickets.Any(ticket => ticket.Id == submission.TicketId), cancellationToken))
            return ShiftMutationErrors.HasSubmissions;
        if (await context.ExamAntiCheatLogs.AnyAsync(log => log.ShiftId == shift.Id || tickets.Any(ticket => ticket.Id == log.TicketId), cancellationToken))
            return ShiftMutationErrors.HasAntiCheatLogs;
        if (deleting && !allowRevokeUnusedTickets && await tickets.AnyAsync(cancellationToken)) return ShiftMutationErrors.HasTickets;
        if (await HasProtectedTicketActivityAsync(context, tickets, cancellationToken))
            return ShiftMutationErrors.HasUsedTickets;
        if (deleting && allowRevokeUnusedTickets && await HasMakeupAuditHistoryAsync(context, tickets, cancellationToken))
            return MakeupAuditDeleteBlockedError;
        return null;
    }

    internal static async Task<bool> HasMakeupAuditHistoryAsync(
        IApplicationDbContext context,
        IQueryable<StudentExamTicket> tickets,
        CancellationToken cancellationToken)
    {
        if (await context.ExamRecoveryIncidents.AsNoTracking().AnyAsync(
                incident => incident.Status == RecoveryGate.VoidedMakeupStatus
                    && tickets.Any(ticket => ticket.Id == incident.TicketId),
                cancellationToken))
        {
            return true;
        }

        return await context.AuditLogs.AsNoTracking().AnyAsync(
            log => log.Action == "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP"
                && log.EntityName == "student_exam_tickets"
                && log.EntityId.HasValue
                && tickets.Any(ticket => ticket.Id == log.EntityId.Value),
            cancellationToken);
    }

    internal static async Task<bool> HasProtectedTicketActivityAsync(
        IApplicationDbContext context,
        IQueryable<StudentExamTicket> tickets,
        CancellationToken cancellationToken)
    {
        if (await tickets.AnyAsync(ticket => ticket.Status != ExamTicketStatus.Scheduled
                || ticket.IsLocked
                || ticket.ExamStartedAt.HasValue
                || ticket.CheckInPhotoObjectKey != null
                || ticket.CheckInPhotoCapturedAt.HasValue
                || ticket.DirectCheckInVerificationRequestedAt.HasValue
                || ticket.DirectCheckInVerificationConfirmedAt.HasValue
                || (ticket.DirectCheckInVerificationStatus != null
                    && ticket.DirectCheckInVerificationStatus != ""
                    && ticket.DirectCheckInVerificationStatus != "NONE")
                || ticket.SubmittedAt.HasValue
                || ticket.GradesPublishedAt.HasValue
                || ticket.AudioObjectKey != null
                || ticket.AudioR2Url != null
                || ticket.AudioHashSha256 != null
                || ticket.AudioVerifiedAt.HasValue
                || ticket.LecturerAudit != null
                || ticket.DeviceId != null
                || ticket.DeviceLockedAt.HasValue
                || ticket.DeviceSessionTokenHash != null
                || ticket.DeviceUnlockCount > 0, cancellationToken))
        {
            return true;
        }

        if (await context.OperationalIncidents().AsNoTracking().AnyAsync(
            incident => tickets.Any(ticket => ticket.Id == incident.TicketId), cancellationToken))
        {
            return true;
        }

        if (await context.KioskEmergencyExitChallenges.AsNoTracking().AnyAsync(
            challenge => tickets.Any(ticket => ticket.Id == challenge.TicketId), cancellationToken))
        {
            return true;
        }

        if (await context.AppealRequests.AsNoTracking().AnyAsync(
            appeal => tickets.Any(ticket => ticket.Id == appeal.TicketId), cancellationToken))
        {
            return true;
        }

        return await HasInProgressAttendanceHistoryForTicketsAsync(context, tickets, cancellationToken);
    }

    public static async Task<bool> HasInProgressAttendanceHistoryAsync(
        IApplicationDbContext context,
        Guid ticketId,
        CancellationToken cancellationToken)
    {
        var inProgressStatus = "status=" + ExamTicketStatus.InProgress;
        var latestMakeupVoidAt = await context.AuditLogs.AsNoTracking()
            .Where(log => log.Action == "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP"
                && log.EntityName == "student_exam_tickets"
                && log.EntityId == ticketId)
            .Select(log => (DateTime?)log.CreatedAt)
            .MaxAsync(cancellationToken);

        // Old/NewValues use a JSONB value converter. Filter by ticket in SQL,
        // then inspect decoded strings; SQL LIKE on the JSONB column is not supported.
        var attendanceHistory = await context.AuditLogs.AsNoTracking()
            .Where(log => log.Action == "PROCTOR_ATTENDANCE_UPDATED"
                && log.EntityName == "student_exam_tickets"
                && log.EntityId == ticketId
                && (!latestMakeupVoidAt.HasValue || log.CreatedAt > latestMakeupVoidAt.Value))
            .Select(log => new { log.OldValues, log.NewValues })
            .ToListAsync(cancellationToken);

        return attendanceHistory.Any(log => MatchesInProgressAttendance(log.OldValues, log.NewValues, inProgressStatus));
    }

    internal static async Task<bool> HasInProgressAttendanceHistoryForTicketsAsync(
        IApplicationDbContext context,
        IQueryable<StudentExamTicket> tickets,
        CancellationToken cancellationToken)
    {
        var inProgressStatus = "status=" + ExamTicketStatus.InProgress;
        // Old/NewValues use a JSONB value converter. Filter by this shift's tickets in SQL,
        // then inspect decoded strings; SQL LIKE on the JSONB column is not supported.
        var attendanceHistory = await context.AuditLogs.AsNoTracking()
            .Where(log => log.Action == "PROCTOR_ATTENDANCE_UPDATED"
                && log.EntityName == "student_exam_tickets"
                && log.EntityId.HasValue
                && tickets.Any(ticket => ticket.Id == log.EntityId.Value))
            .Select(log => new { TicketId = log.EntityId!.Value, log.CreatedAt, log.OldValues, log.NewValues })
            .ToListAsync(cancellationToken);
        if (attendanceHistory.Count == 0)
        {
            return false;
        }

        var makeupVoidCutoffs = (await context.AuditLogs.AsNoTracking()
            .Where(log => log.Action == "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP"
                && log.EntityName == "student_exam_tickets"
                && log.EntityId.HasValue
                && tickets.Any(ticket => ticket.Id == log.EntityId.Value))
            .Select(log => new { TicketId = log.EntityId!.Value, log.CreatedAt })
            .ToListAsync(cancellationToken))
            .GroupBy(log => log.TicketId)
            .ToDictionary(g => g.Key, g => g.Max(x => x.CreatedAt));

        return attendanceHistory.Any(log =>
            (!makeupVoidCutoffs.TryGetValue(log.TicketId, out var voidAt) || log.CreatedAt > voidAt)
            && MatchesInProgressAttendance(log.OldValues, log.NewValues, inProgressStatus));
    }

    private static bool MatchesInProgressAttendance(string? oldValues, string? newValues, string inProgressStatus) =>
        string.Equals(oldValues, inProgressStatus, StringComparison.Ordinal)
        || string.Equals(newValues, inProgressStatus, StringComparison.Ordinal)
        || (newValues?.StartsWith(inProgressStatus + ";", StringComparison.Ordinal) ?? false);
}
