using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Phần thi độc lập thuộc một phiên bản Khung đề thi thật (OFFICIAL ExamStructure).
/// </summary>
public sealed class ExamStructureSection
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid StructureId { get; set; }
    public int OrderIndex { get; set; } = 1;
    public string Title { get; set; } = null!;
    public string? Description { get; set; }
    public int DurationMinutes { get; set; } = 10;
    public bool HasStrictSlotTimers { get; set; }
    public bool AllowSlotCarryOver { get; set; }
    public string? ScoringRuleNotes { get; set; }
    public string? AuthoringGuidelineNotes { get; set; }
    public Guid? RubricId { get; set; }

    public ExamStructure Structure { get; set; } = null!;
    public Rubric? Rubric { get; set; }
    public ICollection<ExamStructureSlot> Slots { get; set; } = new List<ExamStructureSlot>();
    public ICollection<TicketSectionState> TicketSectionStates { get; set; } = new List<TicketSectionState>();
}
