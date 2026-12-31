using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

public partial class PracticeQuestion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CourseId { get; set; }
    public Guid? CloId { get; set; }
    public Guid? QuestionTypeId { get; set; }
    public Guid RubricId { get; set; }
    public string Title { get; set; } = null!;
    public string Content { get; set; } = null!;
    public string? SampleAnswer { get; set; }
    public string KeyPoints { get; set; } = "[]";
    public string Difficulty { get; set; } = "medium";
    public string BloomLevel { get; set; } = "Understand";
    public bool HasFollowUp { get; set; } = false;
    public string? FollowUpPrompt { get; set; }
    public string? ImageUrl { get; set; }
    public string? ImageDescription { get; set; }
    public string? AudioObjectKey { get; set; }
    public string? AuthoringConfigJson { get; set; }
    public string ApprovalStatus { get; set; } = OralExamination.Domain.Enums.ApprovalStatus.Approved;
    public string Source { get; set; } = OralExamination.Domain.Enums.QuestionSource.Manual;
    public Guid? ApprovedBy { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public Guid? SubmittedBy { get; set; }
    public string? ReviewNotes { get; set; }
    public bool IsActive { get; set; } = true;
    public bool IsDeleted { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public virtual Course Course { get; set; } = null!;
    public virtual CourseClo? Clo { get; set; }
    public virtual CourseQuestionType? QuestionType { get; set; }
    public virtual Rubric Rubric { get; set; } = null!;
    public virtual User? ApprovedByUser { get; set; }
    public virtual User? SubmittedByUser { get; set; }
    public virtual ICollection<PracticeQuestionItem> Items { get; set; } = new List<PracticeQuestionItem>();
    public virtual ICollection<PracticeAnswer> PracticeAnswers { get; set; } = new List<PracticeAnswer>();
    public virtual ICollection<MockExamAnswer> MockExamAnswers { get; set; } = new List<MockExamAnswer>();
}
