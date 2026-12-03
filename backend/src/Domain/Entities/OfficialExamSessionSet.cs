using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Bản ghi bàn giao một Bộ đề (ExamSet) từ Ngân hàng môn vào một Kỳ thi thật (FE/RE) cụ thể.
/// Khóa cứng UNIQUE(semester_id, exam_set_id) WHERE revoked_at IS NULL để cấm trùng giữa FE và RE cùng học kỳ.
/// </summary>
public sealed class OfficialExamSessionSet
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SessionId { get; set; }
    public Guid SemesterId { get; set; }
    public Guid CourseId { get; set; }
    public Guid ExamSetId { get; set; }
    public Guid StructureId { get; set; }
    public string SourceType { get; set; } = SessionSetSourceType.FromBank;
    public Guid HandedOverBy { get; set; }
    public DateTime HandedOverAt { get; set; } = DateTime.UtcNow;
    public DateTime? RevokedAt { get; set; }
    public Guid? RevokedBy { get; set; }
    public string? RevokeReason { get; set; }

    public OfficialExamSession Session { get; set; } = null!;
    public Semester Semester { get; set; } = null!;
    public Course Course { get; set; } = null!;
    public ExamSet ExamSet { get; set; } = null!;
    public ExamStructure Structure { get; set; } = null!;
    public User HandedOverByUser { get; set; } = null!;
    public User? RevokedByUser { get; set; }
    public ICollection<StudentExamTicket> StudentExamTickets { get; set; } = new List<StudentExamTicket>();
}
