using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

public partial class OfficialExamSession
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CourseId { get; set; }
    public Guid SemesterId { get; set; }
    public Guid? ExamStructureId { get; set; }
    public string Title { get; set; } = null!;
    public string ExamAttemptType { get; set; } = OfficialExamAttemptType.FinalExam;
    public DateOnly ExamDate { get; set; }
    public string Status { get; set; } = "scheduled";
    public string ExamDistributionMode { get; set; } = ExamDistributionModes.UniquePerStudent;
    public int? RequiredSetCount { get; set; }
    public int ReusePercent { get; set; } = 30;
    public DateTime? PreparationDeadline { get; set; }
    public string? PreparationNotes { get; set; }
    public Guid? PreparationRequestedBy { get; set; }
    public DateTime? PreparationRequestedAt { get; set; }
    public DateTime? HandedOverAt { get; set; }
    public Guid? HandedOverBy { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public virtual Course Course { get; set; } = null!;
    public virtual Semester? Semester { get; set; }
    public virtual ExamStructure? ExamStructure { get; set; }
    public virtual User? CreatedByUser { get; set; }
    public virtual User? PreparationRequestedByUser { get; set; }
    public virtual User? HandedOverByUser { get; set; }
    public virtual ICollection<RealExamSessionShift> Shifts { get; set; } = new List<RealExamSessionShift>();
    public virtual ICollection<OfficialExamSessionSet> SessionSets { get; set; } = new List<OfficialExamSessionSet>();
    public virtual ICollection<ExamAuthoringAssignment> AuthoringAssignments { get; set; } = new List<ExamAuthoringAssignment>();
    public virtual ICollection<OfficialExamCandidate> Candidates { get; set; } = new List<OfficialExamCandidate>();
}
