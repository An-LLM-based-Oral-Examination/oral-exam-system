using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.DTOs;
using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.MockExams.DTOs;

/// <summary>
/// DTO tiếp nhận yêu cầu khởi tạo bài thi thử từ Client (MF-02).
/// Sinh viên chỉ chọn Môn và tùy chọn Có/Không Follow-up.
/// </summary>
public record StartMockExamRequest(
    Guid CourseId,
    bool HasFollowUp = false
);

/// <summary>
/// Tiêu chí chấm điểm rubric con rút gọn hiển thị cho sinh viên khi làm bài thi thử.
/// </summary>
public record MockExamRubricCriterionDto(
    string Name,
    decimal MaxScore
);

/// <summary>
/// Chi tiết câu hỏi trong đề thi thử rút từ kho practice_questions.
/// </summary>
public record MockExamQuestionDto(
    Guid Id,
    int OrderIndex,
    string Title,
    string Content,
    string BloomLevel,
    string Difficulty,
    List<MockExamRubricCriterionDto> RubricCriteria,
    string? ImageUrl = null,
    string? ImageDescription = null,
    string? FollowUpPrompt = null,
    string? CloCode = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    string? AudioPreviewUrl = null,
    string? AuthoringConfigJson = null,
    List<PracticeStudentQuestionItemDto>? Items = null
);

/// <summary>
/// Trạng thái tóm tắt từng câu trả lời (hoặc câu hỏi con) thuộc một Slot trong bài thi thử 2 tầng.
/// </summary>
public record MockExamAnswerBriefDto(
    Guid AnswerId,
    Guid? QuestionItemId,
    string Status,
    string? Transcript,
    decimal? Score,
    string? Feedback,
    string InputModality = "VOICE"
);

/// <summary>
/// Chi tiết một Slot trong cấu trúc đề thi thử 2 tầng (Part 1 / Part 2.1 / Part 2.2 / Part 3).
/// </summary>
public record MockExamSlotDto(
    Guid SlotId,
    int GlobalOrderIndex,
    Guid QuestionId,
    Guid QuestionTypeId,
    string? QuestionTypeCode,
    string QuestionTypeName,
    string ArchetypeCode,
    decimal MaxPoints,
    string InputModality,
    int? MaxAudioPlays,
    bool AllowNotepad,
    bool KeepStimulusVisible,
    string Title,
    string Content,
    string? ImageUrl,
    string? ImageDescription,
    string? AudioPreviewUrl,
    string? AuthoringConfigJson,
    List<PracticeStudentQuestionItemDto> Items,
    List<MockExamAnswerBriefDto> Answers
);

/// <summary>
/// Chi tiết một Phần (Section) trong cấu trúc đề thi thử 2 tầng (MF-02 Tiếng Anh).
/// </summary>
public record MockExamSectionDto(
    Guid SectionId,
    int OrderIndex,
    string Title,
    int DurationMinutes,
    List<MockExamSlotDto> Slots,
    int? EndsAtRemainingSeconds = null
);

/// <summary>
/// DTO phản hồi khởi tạo bài thi thử thành công (200 OK).
/// </summary>
public record StartMockExamResponse(
    Guid SessionId,
    Guid CourseId,
    string CourseCode,
    string CourseName,
    bool HasFollowUp,
    int DurationMinutes,
    DateTime StartedAt,
    DateTime ExpiresAt,
    int UsedQuota,
    int RemainingQuota,
    int MaxDailyQuota,
    List<MockExamQuestionDto> Questions,
    int TranscriptBufferSeconds = 60,
    int MaxFollowUps = 0,
    DateTime ServerNowUtc = default,
    int RemainingSeconds = 0,
    bool EnglishStt = false,
    string ExamInputMode = "VoiceWithTranscriptEdit",
    List<MockExamSectionDto>? Sections = null,
    List<OralMockPart>? OralParts = null
);

/// <summary>
/// Câu trả lời đã nộp trong ca thi thử (dùng khi resume).
/// </summary>
public record MockExamStoredAnswerDto(
    Guid AnswerId,
    Guid QuestionId,
    string Transcript,
    int TimeTakenSeconds,
    string Status,
    DateTime AnsweredAt,
    bool IsFollowUp = false,
    Guid? ParentAnswerId = null,
    string? PromptText = null,
    Guid? QuestionItemId = null,
    string InputModality = "VOICE"
);

/// <summary>
/// Câu hỏi phụ đang chờ trả lời khi khôi phục ca thi.
/// </summary>
public record MockExamActiveFollowUpDto(
    Guid AnswerId,
    Guid QuestionId,
    Guid ParentAnswerId,
    string Prompt,
    int FollowUpIndex,
    int MaxFollowUps
);

/// <summary>
/// DTO khôi phục ca thi thử đang in_progress (câu hỏi + đáp án đã làm).
/// </summary>
public record ResumeMockExamResponse(
    Guid SessionId,
    Guid CourseId,
    string CourseCode,
    string CourseName,
    bool HasFollowUp,
    int DurationMinutes,
    DateTime StartedAt,
    DateTime ExpiresAt,
    int UsedQuota,
    int RemainingQuota,
    int MaxDailyQuota,
    List<MockExamQuestionDto> Questions,
    List<MockExamStoredAnswerDto> Answers,
    MockExamActiveFollowUpDto? ActiveFollowUp = null,
    int TranscriptBufferSeconds = 60,
    int MaxFollowUps = 0,
    DateTime ServerNowUtc = default,
    int RemainingSeconds = 0,
    bool EnglishStt = false,
    string ExamInputMode = "VoiceWithTranscriptEdit",
    List<MockExamSectionDto>? Sections = null,
    List<OralMockPart>? OralParts = null
);

public record OralMockPart(string Title, int QuestionCount, int Minutes);
