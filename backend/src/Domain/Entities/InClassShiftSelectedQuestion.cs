using System;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Giỏ câu hỏi được giảng viên chọn lọc từ Kho luyện tập đã duyệt cho Ca thi trên lớp MF-05 (3NF — #60).
/// </summary>
public sealed class InClassShiftSelectedQuestion
{
    public Guid ShiftId { get; set; }
    public Guid PracticeQuestionId { get; set; }

    public InClassExamShift Shift { get; set; } = null!;
    public PracticeQuestion PracticeQuestion { get; set; } = null!;
}
