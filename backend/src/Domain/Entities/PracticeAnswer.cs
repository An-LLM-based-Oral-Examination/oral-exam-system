using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

public partial class PracticeAnswer
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SessionId { get; set; }
    public Guid QuestionId { get; set; }
    public Guid? QuestionItemId { get; set; }
    public Guid StudentId { get; set; }
    public int OrderIndex { get; set; } = 1;
    public string AnswerText { get; set; } = null!;
    public string InputModality { get; set; } = "VOICE";
    public bool IsFollowUp { get; set; } = false;
    public Guid? ParentAnswerId { get; set; }

    /// <summary>
    /// Nội dung câu hỏi phụ (Follow-up) hiển thị cho sinh viên (null với câu hỏi chính).
    /// </summary>
    public string? PromptText { get; set; }

    public string Status { get; set; } = "pending";
    public DateTime? ProcessingStartedAt { get; set; }
    public DateTime SubmittedAt { get; set; } = DateTime.UtcNow;

    public virtual PracticeSession Session { get; set; } = null!;
    public virtual PracticeQuestion Question { get; set; } = null!;
    public virtual PracticeQuestionItem? QuestionItem { get; set; }
    public virtual User Student { get; set; } = null!;
    public virtual PracticeAnswer? ParentAnswer { get; set; }
    public virtual ICollection<PracticeAnswer> FollowUpAnswers { get; set; } = new List<PracticeAnswer>();
    public virtual ICollection<AiEvaluation> AiEvaluations { get; set; } = new List<AiEvaluation>();
}
