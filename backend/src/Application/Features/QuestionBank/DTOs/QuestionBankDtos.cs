using System;
using System.Collections.Generic;
using OralExamination.Application.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.DTOs;

public sealed record UploadQuestionImageResponseDto(
    string ImageUrl,
    string ObjectKey,
    string FileName,
    string ContentType,
    long SizeBytes,
    string? Description
);

public sealed record UploadQuestionAudioResponseDto(
    string AudioObjectKey,
    string PreviewUrl,
    DateTime ExpiresAt,
    string ContentType,
    long SizeBytes
);

public sealed record QuestionAudioPreviewUrlResponseDto(
    string AudioObjectKey,
    string DownloadUrl,
    DateTime ExpiresAt
);

public sealed record TranscribeStimulusAudioRequestDto(
    Guid CourseId,
    string AudioObjectKey
);

public sealed record TranscribeStimulusAudioResponseDto(
    Guid CourseId,
    string AudioObjectKey,
    string Transcript,
    string RawTranscript,
    string Provider,
    bool UsedFallback,
    double? ConfidenceScore
);

public sealed record ExamQuestionItemInput(
    int OrderIndex,
    string PromptText,
    string? ExpectedAnswer = null,
    string? ScoringNotes = null,
    decimal? InternalWeight = null,
    string? PromptTtsAudioKey = null
);

public sealed record ExamQuestionItemDto(
    Guid Id,
    int OrderIndex,
    string PromptText,
    string? ExpectedAnswer,
    string? ScoringNotes,
    decimal InternalWeight,
    string? PromptTtsAudioKey
);

public sealed record DifficultyDistributionDto(
    int Easy,
    int Medium,
    int Hard
);

public sealed record RubricCriterionDraftDto(
    string CriterionName,
    decimal MaxScore,
    decimal Weight,
    string BloomLevel,
    string Description,
    int OrderIndex = 1,
    string? BandDescriptorsJson = null
);

public sealed record RubricDraftDto(
    string Name,
    string? Description,
    decimal TotalMaxScore,
    List<RubricCriterionDraftDto> Criteria
);

public sealed record GeneratedQuestionDraftDto(
    string TempId,
    string CloCode,
    string Title,
    string Content,
    string Difficulty,
    string BloomLevel,
    string Source,
    string UsageScope,
    string ModelAnswer,
    List<string> KeyPoints,
    bool HasFollowUp,
    string? FollowUpPrompt,
    RubricDraftDto Rubric,
    bool IsFlagged = false,
    string? FlagReason = null,
    Guid? QuestionTypeId = null,
    string? ArchetypeCode = null,
    string? CefrLevel = null,
    string? AudioObjectKey = null,
    string? AuthoringConfigJson = null,
    List<ExamQuestionItemInput>? Items = null
);

public sealed record GenerateQuestionsFromCloResponseDto(
    Guid CourseId,
    string CourseCode,
    int GeneratedCount,
    string Source,
    List<GeneratedQuestionDraftDto> Questions
);

public sealed record BatchSubmitQuestionsForReviewResponseDto(
    Guid CourseId,
    int SubmittedCount,
    string ApprovalStatus,
    Guid SubmittedBy,
    DateTime SubmittedAt,
    string Message
);

public sealed record QuestionReviewDecisionResponseDto(
    Guid QuestionId,
    string ApprovalStatus,
    Guid ReviewedBy,
    DateTime ReviewedAt,
    string? ReviewNotes,
    string Message
);

public sealed record QuestionSummaryDto(
    Guid Id,
    Guid CourseId,
    string CourseCode,
    string Title,
    string Difficulty,
    string BloomLevel,
    string Source,
    string ApprovalStatus,
    Guid? SubmittedBy,
    Guid? ApprovedBy,
    DateTime CreatedAt,
    decimal TotalRubricScore,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? CloId = null,
    Guid? StructureId = null,
    DateTime? ApprovedAt = null,
    string? UsageScope = null,
    bool IsActive = true,
    string? CloCode = null,
    string? BankCurationStatus = null,
    string? ReviewNotes = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeName = null,
    string ArchetypeCode = QuestionArchetype.OralStandard,
    bool HasAudio = false,
    int ItemCount = 0,
    string? QuestionTypeCode = null,
    string? AudioObjectKey = null,
    string? AuthoringConfigJson = null
);

public sealed record QuestionDetailDto(
    Guid Id,
    Guid CourseId,
    string CourseCode,
    Guid RubricId,
    string Title,
    string Content,
    string? SampleAnswer,
    List<string> KeyPoints,
    string Difficulty,
    string BloomLevel,
    string Source,
    string ApprovalStatus,
    Guid? SubmittedBy,
    string? SubmittedByName,
    Guid? ApprovedBy,
    string? ApprovedByName,
    string? ReviewNotes,
    bool IsActive,
    DateTime CreatedAt,
    RubricDetailDto Rubric,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? CloId = null,
    string? CloCode = null,
    Guid? StructureId = null,
    string? UsageScope = null,
    DateTime? ApprovedAt = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeName = null,
    string ArchetypeCode = QuestionArchetype.OralStandard,
    string? AudioObjectKey = null,
    bool HasAudio = false,
    string? AuthoringConfigJson = null,
    int ItemCount = 0,
    List<ExamQuestionItemDto>? Items = null,
    string? AcademicProgramCode = null,
    string? QuestionTypeCode = null,
    string? AudioPreviewUrl = null
);

public sealed record RubricDetailDto(
    Guid Id,
    string Name,
    string? Description,
    decimal TotalMaxScore,
    List<RubricCriterionDetailDto> Criteria
);

public sealed record RubricCriterionDetailDto(
    Guid Id,
    string CriterionName,
    string? Description,
    decimal MaxScore,
    decimal Weight,
    string? BloomLevel,
    int OrderIndex,
    IReadOnlyList<RubricBandDescriptorDto>? BandDescriptors = null
);

public sealed record PagedResult<T>(
    List<T> Items,
    int TotalCount,
    int PageNumber,
    int PageSize,
    int TotalPages
);

public sealed record GenerateQuestionsFromCloRequestDto(
    Guid CourseId,
    List<string>? SelectedCloCodes = null,
    List<string>? Topics = null,
    int NumberOfQuestions = 1,
    string? UsageScope = null,
    List<string>? TargetBloomLevels = null,
    DifficultyDistributionDto? DifficultyDistribution = null,
    Guid? RequesterUserId = null,
    string? TargetBank = null,
    Guid? QuestionTypeId = null,
    string? CefrLevel = null,
    string? Topic = null,
    int? SubItemCount = null,
    string? SourcePassage = null,
    string? AudioObjectKey = null,
    string? VerifiedTranscript = null,
    string? ImageObjectKey = null
);

public sealed record CreateDraftQuestionRequestDto(
    Guid CourseId,
    string Title,
    string Content,
    string? SampleAnswer,
    List<string> KeyPoints,
    string Difficulty,
    string BloomLevel,
    string? Source,
    string? UsageScope,
    bool HasFollowUp,
    string? FollowUpPrompt,
    RubricDraftDto? Rubric = null,
    Guid? LecturerId = null,
    Guid? RubricId = null,
    Guid? ApprovedBy = null,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? CloId = null,
    Guid? StructureId = null,
    bool IsPaperPrivate = false,
    Guid? QuestionTypeId = null,
    string? AudioObjectKey = null,
    string? AuthoringConfigJson = null,
    List<ExamQuestionItemInput>? Items = null
);

public sealed record BatchSubmitQuestionsForReviewRequestDto(
    Guid CourseId,
    List<Guid> QuestionIds,
    string? SubmissionNotes,
    Guid? LecturerId = null
);

public sealed record QuestionReviewDecisionRequestDto(
    string Decision,
    string? ReviewNotes = null,
    string? TargetUsageScope = null,
    Guid? ReviewerId = null
);

public sealed record FlmCloDto(
    string CloCode,
    string Description,
    string TargetBloomLevel
);

public sealed record FlmTopicDto(
    string TopicId,
    int SessionNumber,
    string TopicName,
    List<string> MappedClos
);

public sealed record FlmPaginationMetadataDto(
    int PageNumber,
    int PageSize,
    int TotalTopics,
    int TotalPages
);

public sealed record FlmSyllabusResponseDto(
    Guid CourseId,
    string CourseCode,
    string CourseName,
    string SyllabusCode,
    int TotalCredits,
    List<FlmCloDto> Clos,
    List<FlmTopicDto> Topics,
    FlmPaginationMetadataDto Pagination
);

public sealed record CreateRubricRequestDto(
    Guid CourseId,
    string Name,
    string? Description,
    List<RubricCriterionDraftDto> Criteria
);

public sealed record UpdateRubricRequestDto(
    string Name,
    string? Description,
    List<RubricCriterionDraftDto> Criteria
);

public sealed record CreateRubricResponseDto(
    Guid Id,
    Guid CourseId,
    string Name,
    string? Description,
    decimal TotalMaxScore,
    int CriteriaCount,
    DateTime CreatedAt,
    List<RubricCriterionDetailDto> Criteria
);

public sealed record ApprovedQuestionItemDto(
    string Title,
    string Content,
    string Difficulty,
    string BloomLevel,
    string UsageScope,
    string Source,
    string ModelAnswer,
    List<string> KeyPoints,
    bool HasFollowUp,
    string? FollowUpPrompt,
    RubricDraftDto Rubric,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? CloId = null,
    Guid? StructureId = null,
    bool IsPaperPrivate = false,
    Guid? QuestionTypeId = null,
    string? AudioObjectKey = null,
    string? AuthoringConfigJson = null,
    List<ExamQuestionItemInput>? Items = null
);

public sealed record ApprovedQuestionResultDto(
    Guid QuestionId,
    Guid RubricId,
    string Title,
    string UsageScope,
    string Source,
    string Status,
    Guid ApprovedBy,
    DateTime CreatedAt
);

public sealed record BatchApproveQuestionsRequestDto(
    Guid CourseId,
    List<ApprovedQuestionItemDto> Questions,
    Guid? ApproverId = null
);

public sealed record BatchApproveQuestionsResponseDto(
    Guid CourseId,
    int TotalApproved,
    List<ApprovedQuestionResultDto> ApprovedQuestions
);
