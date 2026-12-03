using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Phân công giảng viên soạn bộ đề thi thật (có thể gắn kỳ thi cụ thể hoặc bồi đắp kho đầu kỳ khi SessionId = null).
/// </summary>
public sealed class ExamAuthoringAssignment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CourseId { get; set; }
    public Guid? SessionId { get; set; }
    public Guid StructureId { get; set; }
    public Guid LecturerId { get; set; }
    public Guid AssignedBy { get; set; }
    public int SetCount { get; set; }
    public DateTime Deadline { get; set; }
    public string? Notes { get; set; }
    public DateTime AssignedAt { get; set; } = DateTime.UtcNow;

    public Course Course { get; set; } = null!;
    public OfficialExamSession? Session { get; set; }
    public ExamStructure Structure { get; set; } = null!;
    public User Lecturer { get; set; } = null!;
    public User AssignedByUser { get; set; } = null!;
    public ICollection<ExamSet> ExamSets { get; set; } = new List<ExamSet>();
}
