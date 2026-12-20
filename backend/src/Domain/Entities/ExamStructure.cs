using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

public partial class ExamStructure
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid BlueprintGroupId { get; set; }
    public Guid CourseId { get; set; }
    public Guid CreatedBy { get; set; }
    public string Name { get; set; } = null!;
    public string StructureKind { get; set; } = ExamStructureKind.Mock;
    public int Version { get; set; } = 1;
    public Guid? ParentStructureId { get; set; }
    public int EasyCount { get; set; }
    public int MediumCount { get; set; }
    public int HardCount { get; set; }
    public int TotalQuestions { get; set; } = 5;
    public int DurationMinutes { get; set; } = 30;
    public string BloomDistribution { get; set; } = "{}";
    public int RequiredSetCount { get; set; } = 1;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public virtual Course Course { get; set; } = null!;
    public virtual User CreatedByUser { get; set; } = null!;
    public virtual ExamStructure? ParentStructure { get; set; }
    public virtual ExamStructure? ChildStructure { get; set; }
    public virtual ICollection<ExamStructureSection> Sections { get; set; } = new List<ExamStructureSection>();
    public virtual ICollection<ExamStructureSlot> Slots { get; set; } = new List<ExamStructureSlot>();
    public virtual ICollection<ExamAuthoringAssignment> AuthoringAssignments { get; set; } = new List<ExamAuthoringAssignment>();
    public virtual ICollection<ExamSet> ExamSets { get; set; } = new List<ExamSet>();
    public virtual ICollection<OfficialExamSessionSet> SessionSets { get; set; } = new List<OfficialExamSessionSet>();
    public virtual ICollection<OfficialExamSession> OfficialExamSessions { get; set; } = new List<OfficialExamSession>();
}
