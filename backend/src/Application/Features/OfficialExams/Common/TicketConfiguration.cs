using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class TicketConfiguration
{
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
}
