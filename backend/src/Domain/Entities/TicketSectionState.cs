using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Trạng thái và đồng hồ server-authoritative cho từng Phần thi của một vé thi thật (MF-04 Kiosk).
/// </summary>
public sealed class TicketSectionState
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TicketId { get; set; }
    public Guid SectionId { get; set; }
    public int SectionOrderIndex { get; set; } = 1;
    public string Status { get; set; } = TicketSectionStatus.NotStarted;
    public int AllocatedSeconds { get; set; }
    public int CarryOverSeconds { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? DeadlineUtc { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? CompletionReason { get; set; }
    public int UnusedSecondsCarriedOut { get; set; }

    public StudentExamTicket Ticket { get; set; } = null!;
    public ExamStructureSection Section { get; set; } = null!;
    public ICollection<TicketSlotState> SlotStates { get; set; } = new List<TicketSlotState>();
}
