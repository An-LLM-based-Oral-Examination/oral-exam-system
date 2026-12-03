using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

public partial class ExamQuestion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public bool IsPaperCopy { get; set; }
    /// <summary>Stable original source when a paper question is published into the bank.</summary>
    public Guid? OriginQuestionId { get; set; }
    public Guid CourseId { get; set; }
    public Guid? CloId { get; set; }
    public Guid QuestionTypeId { get; set; }
    public Guid? StructureId { get; set; }
    public Guid RubricId { get; set; }
    public string Title { get; set; } = null!;
    public string Content { get; set; } = null!;
    public string? SampleAnswer { get; set; }
    public string KeyPoints { get; set; } = "[]";
    public string Difficulty { get; set; } = "medium";
    public string BloomLevel { get; set; } = "Understand";
    public Guid? ApprovedBy { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string Source { get; set; } = "manual";
    public string ApprovalStatus { get; set; } = "DRAFT";
    public Guid? SubmittedBy { get; set; }
    public string? ReviewNotes { get; set; }
    public string? ImageUrl { get; set; }
    public string? ImageDescription { get; set; }
    public string? AudioObjectKey { get; set; }
    public string? AuthoringConfigJson { get; set; }
    public string BankCurationStatus { get; set; } = OralExamination.Domain.Enums.BankCurationStatus.BankReady;
    public Guid? CuratedBy { get; set; }
    public DateTime? CuratedAt { get; set; }
    public bool IsActive { get; set; } = true;
    public bool IsDeleted { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public virtual Course Course { get; set; } = null!;
    public virtual CourseClo? Clo { get; set; }
    public virtual CourseQuestionType QuestionType { get; set; } = null!;
    public virtual ExamStructure? Structure { get; set; }
    public virtual Rubric Rubric { get; set; } = null!;
    public virtual User? ApprovedByUser { get; set; }
    public virtual User? SubmittedByUser { get; set; }
    public virtual User? CuratedByUser { get; set; }
    public virtual ICollection<ExamQuestionItem> Items { get; set; } = new List<ExamQuestionItem>();
    public virtual ICollection<ExamSetQuestion> ExamSetQuestions { get; set; } = new List<ExamSetQuestion>();
    public virtual ICollection<ExamQuestionSubmission> Submissions { get; set; } = new List<ExamQuestionSubmission>();
}
