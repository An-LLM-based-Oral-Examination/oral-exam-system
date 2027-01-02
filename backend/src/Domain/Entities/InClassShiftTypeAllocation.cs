using System;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Phân bổ số lượng câu hỏi theo từng Loại câu hỏi (Part 1–3) trong Ca thi trên lớp MF-05 (3NF — #59).
/// </summary>
public sealed class InClassShiftTypeAllocation
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ShiftId { get; set; }
    public Guid QuestionTypeId { get; set; }
    public int QuestionCount { get; set; } = 1;

    public InClassExamShift Shift { get; set; } = null!;
    public CourseQuestionType QuestionType { get; set; } = null!;
}
