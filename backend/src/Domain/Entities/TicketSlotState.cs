using System;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Trạng thái đồng hồ cứng cấp Vị trí (Slot) và bộ đếm lượt nghe Audio server-authoritative cho một vé thi thật (MF-04 v4.1).
/// </summary>
public sealed class TicketSlotState
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TicketId { get; set; }
    public Guid SectionStateId { get; set; }
    public Guid SlotId { get; set; }
    public int SlotOrderInSection { get; set; } = 1;
    public string Status { get; set; } = TicketSlotStatus.NotStarted;
    public int? AllocatedSeconds { get; set; }
    public int CarryOverSeconds { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? DeadlineUtc { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? CompletionReason { get; set; }
    public int UnusedSecondsCarriedOut { get; set; }
    public int AudioPlayCount { get; set; }
    public int? MaxAudioPlays { get; set; }
    public DateTime? LastAudioPlayedAt { get; set; }

    public StudentExamTicket Ticket { get; set; } = null!;
    public TicketSectionState SectionState { get; set; } = null!;
    public ExamStructureSlot Slot { get; set; } = null!;
}
