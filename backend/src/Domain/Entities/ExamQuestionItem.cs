using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Câu hỏi con thuộc một câu hỏi thi thật đa ý / có ngữ liệu (MF-04 v4.1 — 8 cột thuần 3NF).
/// Giữ bất biến 1 ExamQuestion = 1 Rubric gốc (∑ = 10.0), không có rubric_id riêng và không có đồng hồ riêng từng câu con.
/// </summary>
public sealed class ExamQuestionItem
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ExamQuestionId { get; set; }
    public int OrderIndex { get; set; } = 1;
    public string PromptText { get; set; } = null!;
    public string? ExpectedAnswer { get; set; }
    public string? ScoringNotes { get; set; }
    public decimal InternalWeight { get; set; } = 1.00m;
    public string? PromptTtsAudioKey { get; set; }

    public ExamQuestion ExamQuestion { get; set; } = null!;
    public ICollection<ExamQuestionSubmission> Submissions { get; set; } = new List<ExamQuestionSubmission>();
}
