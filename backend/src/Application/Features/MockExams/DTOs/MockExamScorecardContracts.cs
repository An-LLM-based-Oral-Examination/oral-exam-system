using OralExamination.Application.Common.Models;
using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.MockExams.DTOs;

/// <summary>
/// Chi tiết điểm tiêu chí rubric con theo chuẩn đầu ra CLO.
/// </summary>
public record MockExamCriterionScoreDto(
    Guid CriterionId,
    string CriterionName,
    string? BloomLevel,
    decimal MaxScore,
    decimal Score,
    string? Comment,
    string? CloCode = null
);

/// <summary>
/// Chi tiết điểm và nhận xét của từng câu hỏi trong đề thi thử.
/// </summary>
public record MockExamQuestionScoreDto(
    Guid QuestionId,
    int OrderIndex,
    string Title,
    string Content,
    string BloomLevel,
    string Difficulty,
    string? Transcript,
    decimal Score,
    string? Feedback,
    decimal? ConfidenceScore,
    List<MockExamCriterionScoreDto> CriteriaScores,
    string? ImageUrl = null,
    string? ImageDescription = null,
    bool IsFollowUp = false,
    Guid? AnswerId = null,
    Guid? ParentAnswerId = null,
    string? CloCode = null,
    Guid? QuestionItemId = null,
    string InputModality = "VOICE",
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null
)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public ResultSection? Section { get; init; }
    public decimal? MaxPoints => IsFollowUp ? null : Section?.MaxPoints;
    public decimal? EarnedPoints => MaxPoints is decimal max ? Common.MockExamPoints.Earned(Score, max) : null;
    public Guid? SectionId => Section?.Id;
    public int? SectionOrderIndex => Section?.Order;
    public string? SectionTitle => Section?.Title;

    public static List<MockExamQuestionScoreDto> WithSections(IEnumerable<MockExamQuestionScoreDto> scores, string? json)
    {
        var slots = ResultSection.Read(json);
        var rows = scores.ToList();
        if (slots.Length == 0) return rows;

        var mains = rows.Where(x => !x.IsFollowUp).ToList();
        return rows.Select(row =>
        {
            var main = row.IsFollowUp
                ? mains.FirstOrDefault(x => row.ParentAnswerId.HasValue
                    ? x.AnswerId == row.ParentAnswerId : x.QuestionId == row.QuestionId)
                : row;
            return row with { Section = slots.ElementAtOrDefault((main?.OrderIndex ?? 0) - 1) };
        }).ToList();
    }
}

/// <summary>
/// Chi tiết điểm từng câu hỏi con trong một Slot của bài thi thử 2 tầng.
/// </summary>
public record MockExamItemScorecardDto(
    Guid AnswerId,
    Guid? QuestionItemId,
    int OrderIndex,
    string PromptText,
    string InputModality,
    string? Transcript,
    decimal Score,
    string? Feedback,
    bool HasClozeAudio = false
);

/// <summary>
/// Chi tiết điểm quy đổi theo trọng số MaxPoints của từng Slot trong bài thi thử 2 tầng.
/// </summary>
public record MockExamSlotScorecardDto(
    Guid SlotId,
    int SlotOrder,
    Guid QuestionId,
    Guid QuestionTypeId,
    string? QuestionTypeCode,
    string QuestionTypeName,
    string ArchetypeCode,
    decimal MaxPoints,
    decimal EarnedPoints,
    decimal RawScore10,
    string? Feedback,
    List<MockExamItemScorecardDto> ItemBreakdowns
);

/// <summary>
/// Chi tiết điểm tổng hợp theo Phần (Section) trong bảng điểm bài thi thử 2 tầng.
/// </summary>
public record MockExamSectionScorecardDto(
    Guid SectionId,
    int OrderIndex,
    string SectionTitle,
    decimal MaxPoints,
    decimal EarnedPoints,
    List<MockExamSlotScorecardDto> Slots
);

/// <summary>
/// DTO Bảng điểm Instant Scorecard đầy đủ phản hồi sau khi nộp bài thi thử (MF-02).
/// </summary>
public record MockExamScorecardDto(
    Guid SessionId,
    Guid CourseId,
    string CourseCode,
    string CourseName,
    decimal TotalScore,
    string Classification,
    int TotalQuestions,
    int AnsweredQuestions,
    int DurationMinutes,
    bool IsOverdue,
    DateTime StartedAt,
    DateTime SubmittedAt,
    List<MockExamQuestionScoreDto> Questions,
    string? CloCode = null,
    bool IsGradingPending = false,
    int TranscriptBufferSeconds = 60,
    int MaxFollowUps = 0,
    string ExamInputMode = "VoiceWithTranscriptEdit",
    List<MockExamSectionScorecardDto>? SectionBreakdowns = null,
    List<MockExamSectionDto>? Sections = null,
    string? AcademicProgramCode = null
);
