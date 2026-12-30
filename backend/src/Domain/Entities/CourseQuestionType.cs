using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Danh mục Loại câu hỏi theo từng môn học do Trưởng Bộ Môn quản lý (MF-04 Redesign v3/v4.1 — 3NF).
/// </summary>
public sealed class CourseQuestionType
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid CourseId { get; set; }
    public string? Code { get; set; }
    public string Name { get; set; } = null!;
    public string? Description { get; set; }
    public string ArchetypeCode { get; set; } = QuestionArchetype.OralStandard;
    public int DisplayOrder { get; set; } = 1;
    public bool IsActive { get; set; } = true;
    public Guid CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public Course Course { get; set; } = null!;
    public User CreatedByUser { get; set; } = null!;
    public ICollection<ExamQuestion> ExamQuestions { get; set; } = new List<ExamQuestion>();
    public ICollection<PracticeQuestion> PracticeQuestions { get; set; } = new List<PracticeQuestion>();
    public ICollection<ExamStructureSlot> StructureSlots { get; set; } = new List<ExamStructureSlot>();
    public ICollection<InClassShiftTypeAllocation> InClassShiftTypeAllocations { get; set; } = new List<InClassShiftTypeAllocation>();
}
