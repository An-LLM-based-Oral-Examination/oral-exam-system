using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Câu hỏi con thuộc một câu hỏi luyện tập / thi thử / kiểm tra trên lớp đa ý hoặc có ngữ liệu (3NF — #58).
/// Giữ bất biến 1 PracticeQuestion = 1 Rubric gốc (∑ = 10.0).
/// </summary>
public sealed class PracticeQuestionItem
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid PracticeQuestionId { get; set; }
    public int OrderIndex { get; set; } = 1;
    public string PromptText { get; set; } = null!;
    public string ExpectedAnswer { get; set; } = null!;
    public string? ScoringNotes { get; set; }
    public decimal InternalWeight { get; set; } = 1.0000m;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public PracticeQuestion PracticeQuestion { get; set; } = null!;
    public ICollection<PracticeAnswer> PracticeAnswers { get; set; } = new List<PracticeAnswer>();
    public ICollection<MockExamAnswer> MockExamAnswers { get; set; } = new List<MockExamAnswer>();
    public ICollection<InClassExamSubmission> InClassExamSubmissions { get; set; } = new List<InClassExamSubmission>();
}
