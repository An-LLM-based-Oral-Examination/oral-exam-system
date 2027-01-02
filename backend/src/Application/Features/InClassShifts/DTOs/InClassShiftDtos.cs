using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.DTOs;
using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.InClassShifts.DTOs;

public sealed record ClassPart(string Title, int Minutes, IReadOnlyList<Guid> QuestionTypeIds, int? QuestionCount = null);

public sealed record InClassShiftTypeAllocationInput(
    Guid QuestionTypeId,
    int QuestionCount
);

public sealed record InClassShiftTypeAllocationDto(
    Guid QuestionTypeId,
    string? QuestionTypeCode,
    string QuestionTypeName,
    string ArchetypeCode,
    int QuestionCount
);

public sealed record InClassPoolQuestionTypeStatsDto(
    Guid QuestionTypeId,
    string? Code,
    string Name,
    string ArchetypeCode,
    InClassDifficultyCountsDto Counts
);

public sealed record InClassExamShiftResponse(
    Guid Id,
    Guid ClassId,
    string ClassCode,
    string ClassName,
    Guid LecturerId,
    string? LecturerName,
    string ShiftName,
    DateTime StartTime,
    DateTime EndTime,
    string Status,
    bool IsLocked,
    DateTime? FinalizedAt,
    DateTime CreatedAt,
    int ParticipantsCount,
    int SubmissionsCount,
    string? Description = null,
    string QuestionPoolMode = "ALL_COURSE_BANK",
    IReadOnlyList<Guid>? SelectedQuestionIds = null,
    int TotalQuestionsPerStudent = 1,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 2,
    bool IsAutoPublishGrades = true,
    int? ExamDurationMinutes = null,
    string? MyParticipationStatus = null,
    DateTime? MyJoinedAt = null,
    DateTime? MyExamEndsAt = null,
    int? MyRemainingSeconds = null,
    IReadOnlyList<string>? SelectedDifficulties = null,
    IReadOnlyList<Guid>? SelectedCloIds = null,
    IReadOnlyList<string>? SelectedCloCodes = null,
    string? CourseCode = null,
    string? CourseName = null,
    decimal? MyFinalScore = null,
    IReadOnlyList<InClassShiftTypeAllocationDto>? TypeAllocations = null, IReadOnlyList<ClassPart>? Blueprint = null
);

public sealed record InClassShiftDetailResponse(
    Guid Id,
    Guid ClassId,
    string ClassCode,
    string ClassName,
    Guid LecturerId,
    string? LecturerName,
    string ShiftName,
    DateTime StartTime,
    DateTime EndTime,
    string Status,
    bool IsLocked,
    DateTime? FinalizedAt,
    DateTime CreatedAt,
    IReadOnlyList<InClassShiftParticipantResponse> Participants,
    IReadOnlyList<InClassExamSubmissionResponse> Submissions,
    string? Description = null,
    string QuestionPoolMode = "ALL_COURSE_BANK",
    IReadOnlyList<Guid>? SelectedQuestionIds = null,
    int TotalQuestionsPerStudent = 1,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 2,
    bool IsAutoPublishGrades = true,
    int? ExamDurationMinutes = null,
    IReadOnlyList<string>? SelectedDifficulties = null,
    IReadOnlyList<Guid>? SelectedCloIds = null,
    IReadOnlyList<string>? SelectedCloCodes = null,
    string? CourseCode = null,
    string? CourseName = null,
    bool EnglishStt = false,
    IReadOnlyList<InClassSecurityAlertDto>? SecurityAlerts = null,
    IReadOnlyList<InClassShiftTypeAllocationDto>? TypeAllocations = null, IReadOnlyList<ClassPart>? Blueprint = null
);

public sealed record InClassDifficultyCountsDto(
    int Easy,
    int Medium,
    int Hard,
    int Total
);

public sealed record InClassCloPoolStatDto(
    Guid CloId,
    string CloCode,
    string Description,
    int OrderIndex,
    InClassDifficultyCountsDto Counts
);

public sealed record InClassShiftPoolStatsResponse(
    Guid ClassId,
    string ClassCode,
    string ClassName,
    Guid CourseId,
    string CourseCode,
    string CourseName,
    InClassDifficultyCountsDto CourseBankCounts,
    IReadOnlyList<InClassCloPoolStatDto> Clos,
    bool IsEnglishCourse = false,
    IReadOnlyList<InClassPoolQuestionTypeStatsDto>? QuestionTypes = null
);

public sealed record InClassAssignedQuestionDto(
    Guid QuestionId,
    string Title,
    string Content,
    string Difficulty,
    string BloomLevel,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    string? AudioPreviewUrl = null,
    string? AuthoringConfigJson = null,
    IReadOnlyList<PracticeStudentQuestionItemDto>? Items = null, string? PartTitle = null, int? PartOrder = null, int? StartSeconds = null, int? EndSeconds = null,
    string? ExamInputMode = null, int? TranscriptBufferSeconds = null
);

public sealed record InClassShiftParticipantResponse(
    Guid Id,
    Guid ShiftId,
    Guid StudentId,
    string? StudentName,
    string? StudentEmail,
    string Status,
    DateTime JoinedAt,
    Guid? AssignedQuestionId = null,
    InClassAssignedQuestionDto? AssignedQuestion = null,
    IReadOnlyList<Guid>? AssignedQuestionIds = null,
    IReadOnlyList<InClassAssignedQuestionDto>? AssignedQuestions = null,
    decimal? TotalAiScore = null,
    decimal? TotalFinalScore = null,
    string? StudentCode = null,
    string? SuspensionReason = null,
    bool IsOnHold = false,
    string? HoldReason = null
);

public sealed record InClassCriterionScoreResponse(
    Guid CriterionId,
    string CriterionName,
    decimal Score,
    decimal MaxScore,
    string? Comment
);

public sealed record InClassExamSubmissionResponse(
    Guid Id,
    Guid ShiftId,
    Guid StudentId,
    string? StudentName,
    string? StudentEmail,
    Guid QuestionId,
    string Transcript,
    decimal? AiScore,
    string? AiFeedback,
    decimal? FinalScore,
    string? LecturerNotes,
    string Status,
    DateTime SubmittedAt,
    DateTime? GradedAt,
    string? QuestionTitle = null,
    string? QuestionContent = null,
    bool IsFollowUp = false,
    Guid? ParentSubmissionId = null,
    int FollowUpIndex = 0,
    string? FollowUpPrompt = null,
    decimal? AiConfidenceScore = null,
    string? StudentCode = null,
    Guid? QuestionItemId = null,
    int? QuestionItemOrderIndex = null,
    string? QuestionItemPromptText = null,
    string InputModality = "VOICE",
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    bool HasClozeAudio = false
)
{
    [System.Text.Json.Serialization.JsonIgnore]
    public ResultSection? Section { get; init; }
    public Guid? SectionId => Section?.Id;
    public int? SectionOrderIndex => Section?.Order;
    public string? SectionTitle => Section?.Title;
    public IReadOnlyList<InClassCriterionScoreResponse> CriteriaScores { get; init; } = [];
}

public sealed record ActiveShiftPasswordResponse(
    Guid ShiftId,
    string CurrentPassword,
    int RemainingSeconds,
    DateTime ValidFrom,
    DateTime ValidTo,
    int GracePeriodSeconds = OralExamination.Application.Common.Security.TotpPasswordHelper.DefaultGracePeriodSeconds
);

public sealed record JoinInClassShiftResponse(
    Guid ShiftId,
    Guid StudentId,
    string ShiftName,
    string Status,
    DateTime JoinedAt,
    Guid? AssignedQuestionId = null,
    InClassAssignedQuestionDto? AssignedQuestion = null,
    IReadOnlyList<Guid>? AssignedQuestionIds = null,
    IReadOnlyList<InClassAssignedQuestionDto>? AssignedQuestions = null,
    int TotalQuestionsPerStudent = 1,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 0,
    DateTime? ExamEndsAt = null,
    int RemainingSeconds = 0,
    bool TimedOut = false,
    bool IsOnHold = false,
    string? HoldReason = null,
    DateTime? PartClockStart = null,
    IReadOnlyDictionary<Guid, string>? WritingDrafts = null
);

public sealed record SubmitInClassAnswerResponse(
    Guid SubmissionId,
    Guid ShiftId,
    Guid StudentId,
    Guid QuestionId,
    string Status,
    DateTime SubmittedAt,
    bool IsFollowUp = false,
    Guid? ParentSubmissionId = null,
    int FollowUpIndex = 0,
    Guid? QuestionItemId = null,
    string InputModality = "VOICE"
);

public sealed record FinalizeInClassGradesResponse(
    Guid ShiftId,
    string ShiftName,
    string Status,
    bool IsLocked,
    DateTime? FinalizedAt
);

public sealed record InClassNextFollowUpResponse(
    bool HasMoreFollowUp,
    int FollowUpIndex,
    int MaxFollowUpQuestions,
    Guid ParentSubmissionId,
    Guid QuestionId,
    string? FollowUpPrompt
);

public sealed record InClassShiftGradeReportRow(
    int Index,
    string StudentCode,
    string FullName,
    string Email,
    string Status,
    decimal? AiScore,
    decimal? FinalScore,
    string? LecturerNotes,
    DateTime? JoinedAtUtc,
    DateTime? FinishedAtUtc
);

public sealed record InClassShiftGradeReport(
    Guid ShiftId,
    string SemesterCode,
    string CourseCode,
    string CourseName,
    string ClassCode,
    string ClassName,
    string ShiftName,
    string LecturerName,
    string ShiftStatus,
    bool IsLocked,
    DateTime StartTimeUtc,
    DateTime EndTimeUtc,
    DateTime ExportedAtUtc,
    IReadOnlyList<InClassShiftGradeReportRow> Rows
);

public sealed record InClassShiftExportFileDto(
    byte[] FileContents,
    string ContentType,
    string FileName
);

public sealed record InClassSecurityAlertDto(
    Guid AlertId,
    Guid ShiftId,
    Guid StudentId,
    string? StudentCode,
    string? StudentName,
    string AlertType,
    string Severity,
    string Message,
    int OccurrenceCount,
    int? AwayDurationSeconds,
    string? DeviceId,
    string? IpAddress,
    DateTime OccurredAtUtc
);

public sealed record InClassParticipantHoldStateDto(
    Guid ShiftId,
    Guid StudentId,
    bool IsOnHold,
    string? Reason,
    Guid? UpdatedByUserId,
    DateTime UpdatedAtUtc
);

public sealed record ReportInClassSecurityEventResponse(
    bool Recorded,
    bool AlertTriggered,
    int OccurrenceCount,
    InClassSecurityAlertDto? Alert = null
);
