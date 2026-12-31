using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class TicketConfiguration
{
    // Scheduled tickets can carry the allocation timestamp in this non-nullable column.
    public static DateTime? AttendanceTime(StudentExamTicket ticket) =>
        ticket.Status == OralExamination.Domain.Enums.ExamTicketStatus.Scheduled ||
        ticket.CheckedInAt == default || OfficialExamTicketScoreHelper.IsAbsent(ticket)
            ? null : TicketSectionClockHelper.AsUtc(ticket.CheckedInAt);

    // The handed-over structure is versioned. A lobby may precede paper allocation.
    public static string? Version(StudentExamTicket ticket, ExamStructure? fallbackStructure = null)
    {
        var set = ticket.SessionSet;
        var structure = ticket.SessionSetId.HasValue
            ? set?.Structure
            : (ticket.Shift?.Session?.ExamStructure ?? fallbackStructure);
        if (structure is null || structure.Id == Guid.Empty || structure.Version <= 0) return null;
        if (ticket.SessionSetId.HasValue && (set?.Id != ticket.SessionSetId ||
            set.RevokedAt.HasValue || set.StructureId != structure.Id)) return null;
        return $"{structure.Id:N}.{structure.Version}";
    }

    public static string StorageNamespace(Guid ticketId, Guid shiftId) =>
        shiftId == Guid.Empty
            ? ticketId.ToString("D")
            : $"{ticketId:D}_{shiftId:D}";

    public static string StorageNamespace(StudentExamTicket ticket) =>
        StorageNamespace(ticket.Id, ticket.ShiftId);
}
