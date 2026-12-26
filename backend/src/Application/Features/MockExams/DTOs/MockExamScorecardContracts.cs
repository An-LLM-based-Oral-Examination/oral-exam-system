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
    string? CloCode = null
)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public ResultSection? Section { get; init; }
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
    string ExamInputMode = "VoiceWithTranscriptEdit"
);
