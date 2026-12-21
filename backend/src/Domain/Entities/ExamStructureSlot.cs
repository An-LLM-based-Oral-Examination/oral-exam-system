using System;
using System.Collections.Generic;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Vị trí từng câu hỏi trong một Phần của Khung đề thi thật kèm loại câu, CLO, trọng số điểm và cấu hình thu âm/follow-up.
/// </summary>
public sealed class ExamStructureSlot
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SectionId { get; set; }
    public Guid StructureId { get; set; }
    public int SlotOrderInSection { get; set; } = 1;
    public int GlobalOrderIndex { get; set; } = 1;
    public Guid QuestionTypeId { get; set; }
    public Guid? CloId { get; set; }
    public string Difficulty { get; set; } = QuestionDifficulty.Medium;
    public string? BloomLevel { get; set; }
    private string _inputMode = ExamInputMode.VoiceWithTranscriptEdit;

    public decimal MaxPoints { get; set; }
    public string InputMode
    {
        get => _inputMode;
        set
        {
            _inputMode = value;
            if (string.Equals(value, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase))
            {
                TranscriptBufferSeconds = null;
            }
        }
    }
    public int? TranscriptBufferSeconds { get; set; } = 60;
    public bool HasFollowUp { get; set; }
    public int MaxFollowUpQuestions { get; set; }
    public int? DurationSeconds { get; set; }
    public int? PrepSeconds { get; set; }
    public int MinSubItems { get; set; }
    public int MaxSubItems { get; set; }
    public string? ItemGroupsJson { get; set; }
    public string? RoleplayRulesJson { get; set; }
    public Guid? ContextSourceSlotId { get; set; }
    public string GradingMode { get; set; } = SlotGradingMode.TranscriptRubric;
    public int? MaxAudioPlays { get; set; }
    public int MaxReRecordings { get; set; } = 1;
    public bool AllowRecordingPlayback { get; set; } = true;
    public bool AllowNotepad { get; set; }
    public bool KeepStimulusVisible { get; set; } = true;
    public string? ScoringRuleNotes { get; set; }
    public string? AuthoringGuidelineNotes { get; set; }
    public Guid? RubricId { get; set; }

    public ExamStructureSection Section { get; set; } = null!;
    public ExamStructure Structure { get; set; } = null!;
    public CourseQuestionType QuestionType { get; set; } = null!;
    public CourseClo? Clo { get; set; }
    public ExamStructureSlot? ContextSourceSlot { get; set; }
    public Rubric? Rubric { get; set; }
    public ICollection<ExamSetQuestion> ExamSetQuestions { get; set; } = new List<ExamSetQuestion>();
    public ICollection<TicketSlotState> TicketSlotStates { get; set; } = new List<TicketSlotState>();
}
