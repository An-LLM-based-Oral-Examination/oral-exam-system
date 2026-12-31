using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;
using OralExamination.Application.Common;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

/// <summary>
/// DTO chứa đầy đủ bằng chứng kiểm toán (Evidence Panel) cho từng thí sinh trong ca thi phòng Lab (MF-04).
/// Bao gồm Audio URL trên R2, mã băm SHA-256, bản bóc băng Whisper, điểm AI, độ tin cậy,
/// cờ phát hiện nghi ngờ AI Doubt Guard, chuỗi suy luận CoT và điểm chốt chính thức.
/// </summary>
public sealed class AuditEvidenceItemDto
{
    public Guid TicketId { get; set; }
    public string StudentCode { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public int SeatNumber { get; set; }
    public string Status { get; set; } = string.Empty;
    public string? AudioR2Url { get; set; }
    public string? AudioHashSha256 { get; set; }
    public string? TranscriptWhisper { get; set; }
    public string? TimestampsWhisper { get; set; }
    public decimal? AiScore { get; set; }
    public decimal? ConfidenceScore { get; set; }
    public bool IsSuspicious { get; set; }
    public string? SuspiciousReason { get; set; }
    public string? AiChainOfThought { get; set; }
    public string? CotTrace
    {
        get => AiChainOfThought;
        set => AiChainOfThought = value;
    }
    public DualModelGradingSummaryDto? DualModelGrading { get; set; }
    public decimal? FinalScore { get; set; }
    public bool IsLocked { get; set; }
    public bool IsManuallyReviewed { get; set; }
    public Guid? SubmissionId { get; set; }
    public string? OverrideReason { get; set; }
    public Guid? QuestionId { get; set; }
    public string? QuestionTitle { get; set; }
    public string? QuestionContent { get; set; }
    public string? QuestionImageUrl { get; set; }
    public string? QuestionImageDescription { get; set; }
    public Guid? SectionId { get; set; }
    public int? SectionOrderIndex { get; set; }
    public string? SectionTitle { get; set; }
    public string? QuestionTypeName { get; set; }
    public decimal? MaxPoints { get; set; }
    public decimal? WeightedAiScore { get; set; }
    public decimal? WeightedFinalScore { get; set; }
    public decimal? TicketTotalAiScore { get; set; }
    public decimal? TicketTotalFinalScore { get; set; }
    public bool HasCheckInPhoto { get; set; }
    public DateTime? CheckInPhotoCapturedAtUtc { get; set; }
    public bool HasNoAnswers { get; set; }
    public int AnsweredSubmissionCount { get; set; }
    public List<AuditCriterionEvidenceItemDto>? CriterionDetails { get; set; }
    public List<AuditMainSubmissionEvidenceItemDto>? MissingQuestions { get; set; }
    public List<AuditMainSubmissionEvidenceItemDto>? MainSubmissions { get; set; }
    public List<AuditFollowUpEvidenceItemDto>? FollowUpItems { get; set; }
    public List<EvidenceTimelineMarkerDto> TimelineMarkers { get; set; } = new();
    public PronunciationAssessmentEvidenceDto? PronunciationAssessment { get; set; }
    /// <summary>AVAILABLE | NOT_ENABLED | PENDING | NO_SPEECH | SERVICE_ERROR (xem PronunciationAssessmentStatuses). Additive, tương thích ngược.</summary>
    public string? PronunciationAssessmentStatus { get; set; }
}

public sealed class PronunciationPhonemeIssueEvidenceDto
{
    public string Phoneme { get; set; } = string.Empty;
    public decimal AccuracyScore { get; set; }
}

public sealed class PronunciationWordEvidenceDto
{
    public string Word { get; set; } = string.Empty;
    public int OffsetMs { get; set; }
    public int DurationMs { get; set; }
    public decimal AccuracyScore { get; set; }
    public string ErrorType { get; set; } = "None";
    public List<PronunciationPhonemeIssueEvidenceDto>? PhonemeIssues { get; set; }
    public bool SuspectedMissingEnding { get; set; }
}

public sealed class PronunciationAssessmentEvidenceDto
{
    public string Provider { get; set; } = "azure_speech";
    public string AssessmentMode { get; set; } = "UNSCRIPTED";
    public string Locale { get; set; } = "en-US";
    public decimal AccuracyScore { get; set; }
    public decimal FluencyScore { get; set; }
    public decimal? ProsodyScore { get; set; }
    public decimal? CompletenessScore { get; set; }
    public decimal PronunciationScore { get; set; }
    public decimal? SpeechRateWpm { get; set; }
    public int PauseCount { get; set; }
    public int MispronouncedWordCount { get; set; }
    public int OmissionCount { get; set; }
    public List<PronunciationWordEvidenceDto> Words { get; set; } = new();
    public DateTime AssessedAt { get; set; }
}

public sealed class DualModelGradingSummaryDto
{
    public string StatusCode { get; set; } = string.Empty;
    public string? JudgeARound1Model { get; set; }
    public string? JudgeBRound1Model { get; set; }
    public string? JudgeAModel { get; set; }
    public string? JudgeBModel { get; set; }
    public decimal? JudgeARound1Score { get; set; }
    public decimal? JudgeBRound1Score { get; set; }
    public decimal? Round1Delta { get; set; }
    public bool HasRound2 { get; set; }
    public decimal? JudgeARound2Score { get; set; }
    public decimal? JudgeBRound2Score { get; set; }
    public decimal? Round2Delta { get; set; }
    public decimal? JudgeAShift { get; set; }
    public decimal? JudgeBShift { get; set; }
    public decimal? JudgeAFinalScore { get; set; }
    public decimal? JudgeBFinalScore { get; set; }
    public decimal? JudgeAWeight { get; set; }
    public decimal? JudgeBWeight { get; set; }
    public decimal? FinalScore { get; set; }
    public decimal? ConfidenceScore { get; set; }
    public bool IsDegradedSingleModel { get; set; }
    public string? JudgeAReasoning { get; set; }
    public string? JudgeBReasoning { get; set; }
}

public sealed class EvidenceTimelineMarkerDto
{
    public double StartSec { get; set; }
    public double EndSec { get; set; }
    public string Kind { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public Guid? CriterionId { get; set; }
    public string? CriterionName { get; set; }
    public string? Severity { get; set; }
    public string? Quote { get; set; }
    public string? EventType { get; set; }
}

public sealed class AuditCriterionEvidenceItemDto
{
    public Guid CriterionId { get; set; }
    public string CriterionName { get; set; } = string.Empty;
    public decimal MaxScore { get; set; }
    public decimal? AiScore { get; set; }
    public decimal? AuditedScore { get; set; }
    public string? Comment { get; set; }
    public string? AiComment { get; set; }
    public List<RubricBandDescriptorDto>? BandDescriptors { get; set; }
}

public sealed class AuditMainSubmissionEvidenceItemDto
{
    public bool RequiresPronunciationReview { get; set; }
    public string? AnswerStatus { get; set; }
    public string? GradingStatus { get; set; }
    public string? FollowUpGenerationStatus { get; set; }
    public string? GradingFailureCode { get; set; }
    public Guid? SubmissionId { get; set; }
    public Guid ExamQuestionId { get; set; }
    public int OrderIndex { get; set; }
    public string? QuestionTitle { get; set; }
    public string? QuestionContent { get; set; }
    public string? QuestionImageUrl { get; set; }
    public string? QuestionImageDescription { get; set; }
    public string? AudioR2Url { get; set; }
    public string? AudioHashSha256 { get; set; }
    public string? TranscriptWhisper { get; set; }
    public string? TimestampsWhisper { get; set; }
    public decimal? AiScore { get; set; }
    public decimal? ConfidenceScore { get; set; }
    public bool IsSuspicious { get; set; }
    public string? SuspiciousReason { get; set; }
    public decimal? FinalScore { get; set; }
    public string? CotTrace { get; set; }
    public DualModelGradingSummaryDto? DualModelGrading { get; set; }
    public Guid? SectionId { get; set; }
    public int? SectionOrderIndex { get; set; }
    public string? SectionTitle { get; set; }
    public string? QuestionTypeName { get; set; }
    public decimal? MaxPoints { get; set; }
    public decimal? EffectiveMaxPoints { get; set; }
    public decimal? WeightedAiScore { get; set; }
    public decimal? WeightedFinalScore { get; set; }
    public string? ArchetypeCode { get; set; }
    public string? GradingMode { get; set; }
    public Guid? QuestionItemId { get; set; }
    public int? QuestionItemOrderIndex { get; set; }
    public string? QuestionItemPrompt { get; set; }
    public decimal? QuestionItemWeight { get; set; }
    public string? WrittenAnswerText { get; set; }
    public string? ReviewConfigJson { get; set; }
    public string? QuestionAudioUrl { get; set; }
    public string? ItemAudioUrl { get; set; }
    public string? SampleAnswer { get; set; }
    public string? KeyPoints { get; set; }
    public string? ScoringGuidance { get; set; }
    public string? SourcePrompt { get; set; }
    public string? SourceWriting { get; set; }
    public string? QuestionItemExpectedAnswer { get; set; }
    public string? QuestionItemScoringNotes { get; set; }
    public List<AuditCriterionEvidenceItemDto>? CriterionDetails { get; set; }
    public List<EvidenceTimelineMarkerDto> TimelineMarkers { get; set; } = new();
    public PronunciationAssessmentEvidenceDto? PronunciationAssessment { get; set; }
    /// <summary>AVAILABLE | NOT_ENABLED | PENDING | NO_SPEECH | SERVICE_ERROR (xem PronunciationAssessmentStatuses). Additive, tương thích ngược.</summary>
    public string? PronunciationAssessmentStatus { get; set; }
    public int? ClozeMissingEndingScorePercent { get; set; }
    public int? ClozeFullCreditAccuracyThreshold { get; set; }
    public string? RoleplayResponseMode { get; set; }
    public string? RoleplayReplyText { get; set; }
    public bool RoleplayHasOriginalAudio { get; set; }
}

public sealed record OfficialExamAudioPlaybackUrlResponse(
    Guid TicketId,
    Guid? SubmissionId,
    string DownloadUrl,
    string? AudioHashSha256,
    DateTime ExpiresAt);

public sealed record UploadTicketCheckInPhotoResponse(
    Guid TicketId,
    bool HasCheckInPhoto,
    DateTime CapturedAtUtc,
    string Sha256,
    string PreviewUrl,
    DateTime PreviewExpiresAtUtc,
    string ContentType,
    long SizeBytes);

public sealed record TicketCheckInPhotoUrlResponse(
    Guid TicketId,
    string PreviewUrl,
    DateTime ExpiresAtUtc,
    DateTime? CapturedAtUtc,
    string? Sha256);

public sealed class AuditFollowUpEvidenceItemDto
{
    public Guid SubmissionId { get; set; }
    public Guid? ParentSubmissionId { get; set; }
    public Guid ExamQuestionId { get; set; }
    public Guid? QuestionItemId { get; set; }
    public int FollowUpIndex { get; set; }
    public string? FollowUpPrompt { get; set; }
    public string? GradingStatus { get; set; } = null;
    public string? FollowUpGenerationStatus { get; set; } = null;
    public string? GradingFailureCode { get; set; } = null;
    public bool IsSuspicious { get; set; } = false;
    public string? SuspiciousReason { get; set; } = null;
    public string? TranscriptWhisper { get; set; }
    public string? TimestampsWhisper { get; set; }
    public string? AudioR2Url { get; set; }
    public string? AudioHashSha256 { get; set; }
    public decimal? AiScore { get; set; }
    public decimal? FinalScore { get; set; }
    public string? CotTrace { get; set; }
    public DualModelGradingSummaryDto? DualModelGrading { get; set; }
    public List<AuditCriterionEvidenceItemDto>? CriterionDetails { get; set; }
    public List<EvidenceTimelineMarkerDto> TimelineMarkers { get; set; } = new();
    public PronunciationAssessmentEvidenceDto? PronunciationAssessment { get; set; }
    /// <summary>AVAILABLE | NOT_ENABLED | PENDING | NO_SPEECH | SERVICE_ERROR (xem PronunciationAssessmentStatuses). Additive, tương thích ngược.</summary>
    public string? PronunciationAssessmentStatus { get; set; }
    public string? RoleplayResponseMode { get; set; }
    public string? RoleplayReplyText { get; set; }
    public bool RoleplayHasOriginalAudio { get; set; }
}

/// <summary>
/// DTO phản hồi kết quả công bố điểm toàn bộ ca thi và kích hoạt One-Way Lock.
/// </summary>
public sealed class PublishGradesRequest
{
    public bool ConfirmEarlyPartialPublish { get; set; }
}

public sealed class PublishGradesResponseDto
{
    public Guid ShiftId { get; set; }
    public int TotalPublished { get; set; }
    public DateTime PublishedAt { get; set; }
    public string Message { get; set; } = string.Empty;
}

public sealed record PublishSessionGradesResponseDto(
    Guid SessionId,
    int PublishedShiftCount,
    int TotalPublishedTickets,
    DateTime PublishedAt,
    string SessionStatus,
    string Message);

public sealed class CreateOfficialExamSessionRequest
{
    public Guid CourseId { get; set; }
    public Guid? SemesterId { get; set; }
    public Guid? ExamStructureId { get; set; }
    public string? Title { get; set; }
    public DateOnly ExamDate { get; set; }
    public bool HasFollowUp { get; set; }
    public int MaxFollowUpQuestions { get; set; } = OfficialExamRules.DefaultFollowUpQuestions;
    public string? ExamInputMode { get; set; }
    public int TranscriptBufferSeconds { get; set; } = 60;
    public string? ExamAttemptType { get; set; } = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam;
}

public sealed class UpdateOfficialExamSessionRequest
{
    public Guid? ExamStructureId { get; set; }
    public string? Title { get; set; }
    public DateOnly ExamDate { get; set; }
    public string? ExamInputMode { get; set; }
    public int TranscriptBufferSeconds { get; set; } = 60;
}

public sealed record OfficialExamSessionResponse(
    Guid Id,
    Guid CourseId,
    Guid? ExamStructureId,
    string Title,
    DateOnly ExamDate,
    bool HasFollowUp,
    int MaxFollowUpQuestions,
    string ExamInputMode,
    int TranscriptBufferSeconds,
    string Status,
    Guid? SemesterId = null,
    string ExamAttemptType = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam,
    string? CourseCode = null,
    string? CourseName = null,
    int CandidateCount = 0,
    int AllocatedCandidateCount = 0,
    int? RequiredSetCount = null,
    int? ReusePercent = null,
    DateTime? PreparationDeadline = null,
    string? PreparationStatus = null,
    int HandedOverSetCount = 0,
    int ActiveShiftCount = 0,
    int? BlueprintDurationMinutes = null,
    bool HasShiftDurationMismatch = false,
    string ExamDistributionMode = "UNIQUE_PER_STUDENT",
    Guid? AcademicProgramId = null,
    string? AcademicProgramCode = null,
    string? AcademicProgramName = null,
    string OperationalStage = "PREPARING",
    double? PendingHours = null,
    bool IsOverdueSla = false);

public sealed record SemesterCourseAttemptSessionSummaryDto(
    Guid SessionId,
    string ExamAttemptType,
    string Title,
    string Status,
    int CandidateCount,
    int AllocatedCount);

public sealed record SemesterEligibleExamCourseDto(
    Guid CourseId,
    string CourseCode,
    string CourseName,
    Guid SemesterId,
    string SemesterCode,
    int ActiveClassCount,
    int EligibleStudentCount,
    int MaxStudentsPerRoom,
    int RecommendedRoomCount,
    Guid? ActiveExamStructureId,
    string? ActiveExamStructureName,
    int HandedOverExamSetCount,
    bool HasFollowUp,
    int MaxFollowUpQuestions,
    Guid? ExistingSessionId,
    string? ExistingSessionTitle,
    string? ExistingSessionStatus,
    SemesterCourseAttemptSessionSummaryDto? FeSession = null,
    SemesterCourseAttemptSessionSummaryDto? ReSession = null,
    string ExamDistributionMode = "UNIQUE_PER_STUDENT",
    int? ActiveExamStructureDurationMinutes = null,
    Guid? AcademicProgramId = null,
    string? AcademicProgramCode = null,
    string? AcademicProgramName = null);

public sealed class BatchCreateOfficialExamSessionCourseItemDto
{
    public Guid CourseId { get; set; }
    public string? Title { get; set; }
    public string? ExamAttemptType { get; set; }
}

public sealed class BatchCreateOfficialExamSessionsRequest
{
    public DateOnly ExamDate { get; set; }
    public string? ExamAttemptType { get; set; } = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam;
    public string? ExamInputMode { get; set; } = OralExamination.Domain.Enums.ExamInputMode.VoiceWithTranscriptEdit;
    public int TranscriptBufferSeconds { get; set; } = 60;
    public bool SkipExisting { get; set; } = false;
    public IReadOnlyList<BatchCreateOfficialExamSessionCourseItemDto> Courses { get; set; } = Array.Empty<BatchCreateOfficialExamSessionCourseItemDto>();
}

public sealed record BatchCreateOfficialExamSessionsResponse(
    Guid SemesterId,
    int CreatedCount,
    IReadOnlyList<OfficialExamSessionResponse> Sessions);

public sealed record OfficialExamEnrollmentEstimateDto(
    Guid SessionId,
    Guid CourseId,
    string CourseCode,
    string CourseName,
    Guid SemesterId,
    string SemesterCode,
    int EligibleStudentCount,
    int AllocatedStudentCount,
    int UnallocatedStudentCount,
    int MaxStudentsPerRoom,
    int RecommendedTotalRooms,
    int RecommendedAdditionalRooms,
    int CurrentShiftRoomCount,
    int CurrentTotalCapacity,
    int CurrentAvailableSeats,
    int HandedOverExamSetCount,
    string ExamAttemptType = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam,
    string CandidateSource = "IMPORTED_CANDIDATES",
    bool HasImportedCandidates = false,
    int ImportedCandidateCount = 0,
    int SemesterEnrolledCount = 0);

public sealed record CandidateRosterImportRow(
    int SourceRow,
    string StudentCode,
    string? FullName = null,
    string? ClassCode = null);

public sealed record CandidateRosterImportIssue(
    int? SourceRow,
    string Message);

public sealed record CandidateRosterImportPreviewRowDto(
    int SourceRow,
    string StudentCode,
    Guid? StudentId,
    string? FullName,
    string? Email,
    bool IsEnrolledInSemester,
    bool AlreadyInSession,
    bool IsValid,
    IReadOnlyList<string> Issues);

public sealed record CandidateRosterImportPreviewResponse(
    Guid SessionId,
    string ExamAttemptType,
    string Mode,
    int TotalRows,
    int ValidCount,
    int InvalidCount,
    int DuplicateCount,
    bool CanCommit,
    int ExistingCandidateCount,
    int ProjectedTotalCandidates,
    int MaxStudentsPerRoom,
    int RecommendedTotalRooms,
    IReadOnlyList<CandidateRosterImportIssue> Issues,
    IReadOnlyList<CandidateRosterImportPreviewRowDto> Rows,
    int WillRevokeTicketCount = 0,
    int PreservedTicketCount = 0,
    IReadOnlyList<string>? UnenrolledWarningCodes = null,
    IReadOnlyList<string>? PassedInFeCodes = null);

public sealed record CandidateRosterImportCommitResponse(
    Guid SessionId,
    string ExamAttemptType,
    string Mode,
    int ImportedCount,
    int TotalCandidateCount,
    int RecommendedTotalRooms,
    DateTime ImportedAt,
    int RevokedTicketCount = 0);

public sealed record SessionCandidateItemDto(
    Guid StudentId,
    string StudentCode,
    string FullName,
    string Email,
    DateTime ImportedAt,
    bool IsAllocated,
    Guid? TicketId,
    Guid? ShiftId,
    string? RoomLab,
    int? SeatNumber,
    string? TicketStatus);

public sealed record SessionCandidatesPageResponse(
    Guid SessionId,
    string ExamAttemptType,
    int TotalCount,
    int AllocatedCount,
    int UnallocatedCount,
    int PageNumber,
    int PageSize,
    IReadOnlyList<SessionCandidateItemDto> Items);

public sealed record CandidateRosterTemplateFile(
    byte[] Contents,
    string ContentType,
    string FileName);

public sealed class BatchOpenExamShiftRoomDto
{
    public string? RoomLab { get; set; }
    public int MaxSeats { get; set; } = OfficialExamRules.DefaultShiftCapacity;
    public Guid? ProctorUserId { get; set; }
    public Guid? ExaminerUserId { get; set; }
}

public sealed class BatchOpenExamShiftsRequest
{
    public string? ShiftGroupName { get; set; }
    public DateTime StartTime { get; set; }
    public DateTime EndTime { get; set; }
    public string CheckInPhotoPolicy { get; set; } = OralExamination.Domain.Enums.CheckInPhotoPolicy.RequiredWithProctorFallback;
    public bool AllowMultipleDisplays { get; set; }
    public bool EnforceUniqueDevice { get; set; } = true;
    public bool EnableKeyboardLockdown { get; set; } = true;
    public bool EnableFocusMonitoring { get; set; } = true;
    public IReadOnlyList<BatchOpenExamShiftRoomDto> Rooms { get; set; } = Array.Empty<BatchOpenExamShiftRoomDto>();
}

public sealed record BatchOpenExamShiftsResponse(
    Guid SessionId,
    string ShiftGroupName,
    int CreatedRoomCount,
    int TotalCapacityCreated,
    IReadOnlyList<ExamShiftResponse> Shifts,
    string? BufferWarning = null);

public sealed class AutoAllocateSessionStudentsRequest
{
    public IReadOnlyList<Guid>? ShiftIds { get; set; }
    public bool AssignHandedOverExamSets { get; set; } = false;
    public bool DryRun { get; set; } = false;
}

public sealed record AutoAllocatedRoomDto(
    Guid ShiftId,
    string RoomLab,
    int MaxSeats,
    int AssignedBefore,
    int AssignedNow,
    int TotalAfter);

public sealed record AutoAllocatedShiftGroupDto(
    DateTime StartTime,
    DateTime EndTime,
    bool IsFinalBalancedShift,
    int TotalAssignedInGroup,
    IReadOnlyList<AutoAllocatedRoomDto> Rooms);

public sealed record AutoAllocateSessionStudentsResponse(
    Guid SessionId,
    bool DryRun,
    int TotalEligibleStudents,
    int PreviouslyAllocatedCount,
    int NewlyAllocatedCount,
    IReadOnlyList<AutoAllocatedShiftGroupDto> ShiftGroups,
    string? BufferWarning = null);

public sealed class OpenExamShiftRequest
{
    public Guid SessionId { get; set; }
    public string? ShiftName { get; set; }
    public string? RoomLab { get; set; }
    public DateTime StartTime { get; set; }
    public DateTime EndTime { get; set; }
    public Guid ProctorUserId { get; set; }
    public Guid ExaminerUserId { get; set; }
    public int MaxSeats { get; set; } = OfficialExamRules.DefaultShiftCapacity;
    public string CheckInPhotoPolicy { get; set; } = OralExamination.Domain.Enums.CheckInPhotoPolicy.RequiredWithProctorFallback;
    public bool AllowMultipleDisplays { get; set; }
    public bool EnforceUniqueDevice { get; set; } = true;
    public bool EnableKeyboardLockdown { get; set; } = true;
    public bool EnableFocusMonitoring { get; set; } = true;
}

public sealed record ExamShiftResponse(
    Guid Id,
    Guid SessionId,
    string ShiftName,
    string RoomLab,
    DateTime StartTime,
    DateTime EndTime,
    Guid? ProctorUserId,
    string Status,
    Guid? ExaminerUserId = null,
    string? ExaminerName = null,
    string? ProctorName = null,
    int MaxSeats = OfficialExamRules.DefaultShiftCapacity,
    bool IsExamPublished = false,
    bool IsGradesPublished = false,
    DateTime? GradesPublishedAt = null,
    string? CertificateHash = null,
    string ExamAttemptType = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam,
    int AssignedTicketsCount = 0,
    int RemainingSeats = OfficialExamRules.DefaultShiftCapacity,
    string CheckInPhotoPolicy = OralExamination.Domain.Enums.CheckInPhotoPolicy.RequiredWithProctorFallback,
    bool AllowMultipleDisplays = false,
    bool EnforceUniqueDevice = true,
    bool EnableKeyboardLockdown = true,
    int PolicyVersion = 1,
    bool EnableFocusMonitoring = true,
    DateTime? GradingFinalizedAt = null,
    DateTime? OriginalStartTime = null,
    DateTime? OriginalEndTime = null,
    DateTime? ExtendedEndTime = null,
    string? BufferWarning = null,
    int ExaminerTeachingOverlapCount = 0,
    double? PendingHours = null,
    bool IsOverdueSla = false);

public sealed class ConfigureOfficialExamFollowUpRequest
{
    public bool HasFollowUp { get; set; }
    public int MaxFollowUpQuestions { get; set; } = OfficialExamRules.DefaultFollowUpQuestions;
}

public sealed class AssignExamTicketRequest
{
    public Guid ShiftId { get; set; }
    public Guid StudentId { get; set; }
    public string? StudentCode { get; set; }
    public int SeatNumber { get; set; }
    public string? IpAddress { get; set; }
    public bool AllowWithoutExamSet { get; set; } = false;
    public string? Reason { get; set; }
}

public sealed class UpdateExamTicketRequest
{
    public Guid? TargetShiftId { get; set; }
    public int? SeatNumber { get; set; }
    public string? Reason { get; set; }
}

public sealed record UnpublishExamShiftResponse(
    bool Success,
    Guid ShiftId,
    bool IsExamPublished,
    string Message);

public sealed record CancelShiftSystemFaultRequest(
    string Reason);

public sealed record RetakeCandidateFromFeDto(
    Guid StudentId,
    string StudentCode,
    string FullName,
    string Email,
    decimal? FeScore,
    string RetakeReason);

public sealed record RetakeCandidatesFromFeResponse(
    Guid ReSessionId,
    Guid? FeSessionId,
    string? FeSessionTitle,
    IReadOnlyList<RetakeCandidateFromFeDto> Candidates,
    int UnpublishedFeTicketCount = 0,
    string? WarningMessage = null);

public sealed record KioskQuestionItemDto(
    Guid Id,
    int OrderIndex,
    string PromptText,
    decimal InternalWeight,
    string? PromptTtsAudioKey = null,
    string? PromptTtsPresignedUrl = null,
    DateTime? PromptTtsPresignedExpiresAt = null,
    KioskWritingDraftStateDto? SavedWritingDraft = null);

public sealed record KioskWritingDraftStateDto(
    Guid SubmissionId,
    Guid QuestionId,
    Guid? QuestionItemId,
    string WrittenAnswerText,
    int DraftVersion,
    DateTime SavedAt,
    bool IsSubmitted = false)
{
    public bool IsFinalized => IsSubmitted;
}

public sealed record KioskMediaPreCacheItemDto(
    Guid QuestionId,
    Guid? QuestionItemId,
    string MediaKind,
    string ObjectKey,
    string DownloadUrl,
    DateTime ExpiresAt);

public sealed record KioskSlotStateDto(
    Guid SlotStateId,
    Guid SectionStateId,
    Guid SlotId,
    Guid SectionId,
    int SlotOrderInSection,
    string Status,
    int? AllocatedSeconds,
    int CarryOverSeconds,
    DateTime? StartedAt,
    DateTime? DeadlineUtc,
    DateTime? CompletedAt,
    string? CompletionReason,
    int UnusedSecondsCarriedOut,
    int RemainingSeconds,
    int AudioPlayCount,
    int? MaxAudioPlays,
    int? RemainingAudioPlays,
    DateTime? LastAudioPlayedAt);

public sealed record KioskExamSectionDto(
    Guid SectionId,
    int OrderIndex,
    string Title,
    string? Description,
    int DurationMinutes,
    IReadOnlyList<Guid> QuestionIds,
    bool HasStrictSlotTimers = false,
    bool AllowSlotCarryOver = false,
    IReadOnlyList<Guid>? SlotIds = null);

public sealed record KioskSectionStateDto(
    Guid SectionStateId,
    Guid SectionId,
    int SectionOrderIndex,
    string Status,
    int AllocatedSeconds,
    int CarryOverSeconds,
    DateTime? StartedAt,
    DateTime? DeadlineUtc,
    DateTime? CompletedAt,
    string? CompletionReason,
    int UnusedSecondsCarriedOut,
    int RemainingSeconds);

public sealed class CompleteTicketSectionRequest
{
    public DateTimeOffset? OfflineCompletedAtUtc { get; set; }
    public string Reason { get; set; } = OralExamination.Domain.Enums.SectionCompletionReason.ManualNext;
    public bool ConfirmUnanswered { get; set; }
}

public sealed record CompleteTicketSectionResponse(
    Guid TicketId,
    KioskSectionStateDto CompletedSection,
    KioskSectionStateDto? NextSection,
    int UnusedSecondsCarriedOver,
    Guid? ActiveSectionId,
    bool AllSectionsFinished,
    DateTime ServerUtcNow,
    IReadOnlyList<KioskSectionStateDto> SectionStates,
    Guid? ActiveSlotId = null,
    DateTime? ActiveSlotDeadlineUtc = null,
    int ActiveSlotRemainingSeconds = 0,
    IReadOnlyList<KioskSlotStateDto>? SlotStates = null);

public sealed class CompleteTicketSlotRequest
{
    public string Reason { get; set; } = OralExamination.Domain.Enums.SlotCompletionReason.ManualNext;
    public bool ConfirmUnanswered { get; set; }
}

public sealed record CompleteTicketSlotResponse(
    Guid TicketId,
    KioskSlotStateDto CompletedSlot,
    KioskSlotStateDto? NextSlot,
    int UnusedSecondsCarriedOver,
    Guid? ActiveSlotId,
    Guid? ActiveSectionId,
    bool AllSlotsInSectionFinished,
    DateTime ServerUtcNow,
    IReadOnlyList<KioskSectionStateDto> SectionStates,
    IReadOnlyList<KioskSlotStateDto> SlotStates);

public sealed class ConsumeSlotAudioPlayRequest
{
    public Guid? ClientAttemptId { get; set; }
}

public sealed record ConsumeSlotAudioPlayResponse(
    Guid TicketId,
    Guid SlotId,
    int AudioPlayCount,
    int? MaxAudioPlays,
    int? RemainingAudioPlays,
    DateTime? LastAudioPlayedAt);

public sealed class SaveWritingDraftRequest
{
    public OfflineSeal? Seal { get; init; }
    public Guid? QuestionItemId { get; set; }
    public string? WrittenAnswerText { get; set; }
    public int DraftVersion { get; set; }
    public int TimeSpentSeconds { get; set; }
    public string? ContentHash { get; set; }
}

public sealed record SaveWritingDraftResponse(
    Guid SubmissionId,
    Guid TicketId,
    Guid QuestionId,
    Guid? QuestionItemId,
    int DraftVersion,
    int WordCount,
    DateTime SavedAt,
    bool IdempotentReplay);

public sealed record RefreshTicketMediaUrlsResponse(
    Guid TicketId,
    DateTime ServerUtcNow,
    IReadOnlyList<KioskMediaPreCacheItemDto> MediaPreCache);

public sealed record WorkstationExamQuestionDto(
    Guid QuestionId,
    int OrderIndex,
    string Title,
    string Content,
    string BloomLevel,
    string Difficulty,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? StructureSlotId = null,
    Guid? SectionId = null,
    int SectionOrderIndex = 1,
    int SlotOrderInSection = 1,
    string? QuestionTypeName = null,
    decimal MaxPoints = 10.00m,
    string InputMode = OralExamination.Domain.Enums.ExamInputMode.VoiceWithTranscriptEdit,
    int? TranscriptBufferSeconds = 60,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 0,
    string ArchetypeCode = OralExamination.Domain.Enums.QuestionArchetype.OralStandard,
    string GradingMode = OralExamination.Domain.Enums.SlotGradingMode.TranscriptRubric,
    int? DurationSeconds = null,
    int? PrepSeconds = null,
    int MinSubItems = 0,
    int MaxSubItems = 0,
    Guid? ContextSourceSlotId = null,
    int? MaxAudioPlays = null,
    bool AllowNotepad = false,
    bool KeepStimulusVisible = true,
    string? AudioObjectKey = null,
    string? AudioPresignedUrl = null,
    DateTime? AudioPresignedExpiresAt = null,
    string? AuthoringConfigJson = null,
    IReadOnlyList<KioskQuestionItemDto>? Items = null,
    KioskWritingDraftStateDto? SavedWritingDraft = null,
    bool EnglishStt = false,
    string? QuestionTypeCode = null,
    int MaxReRecordings = 0,
    bool AllowRecordingPlayback = true,
    IReadOnlyList<KioskRecordingStateDto>? RecordingStates = null,
    string? RoleplayResponseMode = null,
    bool RoleplayFinished = false);

public sealed record KioskRecordingTakeDto(int TakeNumber, string? PlaybackUrl);

public sealed record KioskRecordingStateDto(
    Guid? QuestionItemId,
    int RecordingCount,
    string? PlaybackUrl,
    int SelectedTakeNumber = 1,
    bool IsFinalized = false,
    IReadOnlyList<KioskRecordingTakeDto>? Takes = null);

public sealed record ExamTicketResponse(
    Guid Id,
    Guid ShiftId,
    Guid StudentId,
    int SeatNumber,
    string? IpAddress,
    string Status,
    DateTime CheckedInAt,
    Guid? ExamSetId = null,
    string? ExamSetCode = null,
    string? DeviceId = null,
    DateTime? DeviceLockedAt = null,
    int DeviceUnlockCount = 0,
    string? ActiveSessionToken = null,
    Guid? SessionSetId = null,
    Guid? CandidateId = null,
    DateTime? ExamStartedAt = null,
    DateTime? ExamDeadlineUtc = null,
    Guid? ActiveSectionId = null,
    IReadOnlyList<KioskSectionStateDto>? SectionStates = null,
    bool AutoSubmittedOnTimeout = false,
    Guid? ActiveSlotId = null,
    DateTime? ActiveSlotDeadlineUtc = null,
    int ActiveSlotRemainingSeconds = 0,
    IReadOnlyList<KioskSlotStateDto>? SlotStates = null,
    IReadOnlyList<KioskMediaPreCacheItemDto>? MediaPreCache = null,
    string? ExamCode = null,
    bool HasCheckInPhoto = false,
    DateTime? CheckInPhotoCapturedAtUtc = null,
    bool RequireCheckInPhoto = false,
    string CheckInPhotoPolicy = OralExamination.Domain.Enums.CheckInPhotoPolicy.Disabled,
    string DirectCheckInVerificationStatus = OralExamination.Domain.Enums.DirectCheckInVerificationStatus.None,
    DateTime? DirectCheckInVerificationRequestedAtUtc = null,
    DateTime? DirectCheckInVerificationConfirmedAtUtc = null,
    string? StorageNamespace = null);

public sealed class CheckInExamTicketRequest
{
    public string? DeviceId { get; set; }
    public string? KioskVersion { get; set; }
}

public sealed class UnlockExamTicketDeviceRequest
{
    public string Reason { get; set; } = string.Empty;
    public bool DataReconciliationConfirmed { get; set; }
    public bool ReconciliationConfirmed { get; set; }
    public string? ReconciliationNote { get; set; }
    public bool? RequireDeviceChange { get; set; }
    public bool ForceDeadDeviceReplacement { get; set; }
}

public sealed record UnlockExamTicketDeviceResponse(
    Guid TicketId,
    Guid ShiftId,
    string StudentCode,
    int SeatNumber,
    string? PreviousDeviceId,
    int DeviceUnlockCount,
    Guid UnlockedBy,
    DateTime UnlockedAt,
    string Reason,
    bool DeadDeviceReplaced = false,
    bool FreezeApplied = false,
    bool Reconciliation05ARequired = false,
    Guid? RecoveryIncidentId = null);

public sealed record WorkstationFollowUpItemDto(
    Guid SubmissionId,
    Guid? ParentSubmissionId,
    Guid ExamQuestionId,
    int FollowUpIndex,
    string? FollowUpPrompt,
    string? GeneratedFollowUpPrompt,
    string? TranscriptWhisper,
    string? AudioObjectKey,
    string? AudioHashSha256,
    Guid? QuestionItemId = null,
    string? RoleplayResponseMode = null,
    string? FollowUpGenerationStatus = null,
    string RoleplayPlaybackState = "NOT_PLAYED",
    DateTime? TurnSubmittedAtUtc = null,
    bool RoleplayFinished = false,
    int RetryAttempts = 0);

/// <summary>One imported roster row. SourceRow is the human-facing spreadsheet/CSV row number.</summary>
public sealed record BulkExamTicketImportRow(
    int SourceRow,
    string StudentCode,
    int SeatNumber,
    string IpAddress);

public sealed record BulkExamTicketImportIssue(int? SourceRow, string Message);

public sealed record BulkExamTicketImportPreviewRow(
    int SourceRow,
    string StudentCode,
    string? FullName,
    int SeatNumber,
    string IpAddress,
    IReadOnlyList<string> Issues)
{
    public bool IsValid => Issues.Count == 0;
}

public sealed record BulkExamTicketImportPreview(
    Guid ShiftId,
    int ValidRowCount,
    int AvailableHandedOverSetCount,
    IReadOnlyList<BulkExamTicketImportIssue> Issues,
    IReadOnlyList<string> ReservedExamSetCodes,
    IReadOnlyList<BulkExamTicketImportPreviewRow>? Rows = null)
{
    public bool CanCommit => Issues.Count == 0;
    public int TotalRowCount { get; init; } = Rows?.Count ?? ValidRowCount;
    public int ErrorRowCount { get; init; } = CountInvalidRows(Rows);
    public string? BufferWarning { get; init; }

    private static int CountInvalidRows(IReadOnlyList<BulkExamTicketImportPreviewRow>? rows)
    {
        if (rows is null)
        {
            return 0;
        }

        var count = 0;
        for (var i = 0; i < rows.Count; i++)
        {
            if (!rows[i].IsValid)
            {
                count++;
            }
        }

        return count;
    }
}

public sealed record BulkExamTicketImportCommitResult(
    Guid ShiftId,
    int CreatedTicketCount,
    IReadOnlyList<ExamTicketResponse> Tickets,
    string? BufferWarning = null);

public sealed record StudentWorkstationTicketResponse(
    Guid Id,
    Guid ShiftId,
    string ShiftName,
    string RoomLab,
    DateTime StartTime,
    DateTime EndTime,
    string ShiftStatus,
    string SessionTitle,
    Guid StudentId,
    int SeatNumber,
    string Status,
    Guid? ExamSetId = null,
    string? ExamSetCode = null,
    string? ExamInputMode = null,
    int TranscriptBufferSeconds = 60,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 2,
    IReadOnlyList<WorkstationExamQuestionDto>? Questions = null,
    bool IsExamPublished = false,
    bool IsKioskLocked = false,
    string? DeviceId = null,
    DateTime? DeviceLockedAt = null,
    int DeviceUnlockCount = 0,
    int ViolationCount = 0,
    int MaxViolations = OfficialExamRules.MaxAllowedWindowBlurs,
    int LockThreshold = OfficialExamRules.WindowBlurLockThreshold,
    int RemainingStrikes = OfficialExamRules.WindowBlurLockThreshold,
    DateTime? ServerNowUtc = null,
    string ExamAttemptType = OralExamination.Domain.Enums.OfficialExamAttemptType.FinalExam,
    IReadOnlyList<WorkstationFollowUpItemDto>? FollowUps = null,
    Guid? SessionSetId = null,
    DateTime? ExamStartedAt = null,
    DateTime? ExamDeadlineUtc = null,
    int RemainingExamSeconds = 0,
    Guid? ActiveSectionId = null,
    IReadOnlyList<KioskExamSectionDto>? Sections = null,
    IReadOnlyList<KioskSectionStateDto>? SectionStates = null,
    Guid? ActiveSlotId = null,
    DateTime? ActiveSlotDeadlineUtc = null,
    int ActiveSlotRemainingSeconds = 0,
    IReadOnlyList<KioskSlotStateDto>? SlotStates = null,
    IReadOnlyList<KioskMediaPreCacheItemDto>? MediaPreCache = null,
    IReadOnlyList<Guid>? SubmittedQuestionItemIds = null,
    string? ExamCode = null,
    string? CourseCode = null,
    string? CourseName = null,
    bool HasCheckInPhoto = false,
    DateTime? CheckInPhotoCapturedAtUtc = null,
    bool RequireCheckInPhoto = false,
    string CheckInPhotoPolicy = OralExamination.Domain.Enums.CheckInPhotoPolicy.Disabled,
    string DirectCheckInVerificationStatus = OralExamination.Domain.Enums.DirectCheckInVerificationStatus.None,
    DateTime? DirectCheckInVerificationRequestedAtUtc = null,
    DateTime? DirectCheckInVerificationConfirmedAtUtc = null,
    string? ExamDistributionMode = null,
    string? ResumeState = null,
    int CompensatedSeconds = 0,
    string? RequiredKioskVersion = null,
    string? ExamConfigVersion = null,
    string? RecoveryMode = null,
    int? FrozenRemainingSeconds = null,
    int? FrozenRemainingSlotSeconds = null,
    DateTime? ShiftEndTimeUtc = null,
    string? StorageNamespace = null,
    DateTime? CheckedInAt = null);

public sealed record OfficialExamTicketStateResponse(
    Guid TicketId,
    Guid ShiftId,
    string Status,
    bool IsExamPublished,
    bool IsKioskLocked,
    int ViolationCount,
    int MaxViolations,
    int LockThreshold,
    int RemainingStrikes,
    DateTime ServerNowUtc,
    string? DeviceId,
    DateTime? DeviceLockedAt,
    int DeviceUnlockCount,
    IReadOnlyList<WorkstationFollowUpItemDto>? FollowUps = null,
    DateTime? ExamDeadlineUtc = null,
    int RemainingExamSeconds = 0,
    Guid? ActiveSectionId = null,
    DateTime? ActiveSectionDeadlineUtc = null,
    int ActiveSectionRemainingSeconds = 0,
    IReadOnlyList<KioskSectionStateDto>? SectionStates = null,
    Guid? ActiveSlotId = null,
    DateTime? ActiveSlotDeadlineUtc = null,
    int ActiveSlotRemainingSeconds = 0,
    IReadOnlyList<KioskSlotStateDto>? SlotStates = null,
    IReadOnlyList<Guid>? SubmittedQuestionItemIds = null,
    string? ExamCode = null,
    bool HasCheckInPhoto = false,
    DateTime? CheckInPhotoCapturedAtUtc = null,
    bool RequireCheckInPhoto = false,
    string CheckInPhotoPolicy = OralExamination.Domain.Enums.CheckInPhotoPolicy.Disabled,
    string DirectCheckInVerificationStatus = OralExamination.Domain.Enums.DirectCheckInVerificationStatus.None,
    DateTime? DirectCheckInVerificationRequestedAtUtc = null,
    DateTime? DirectCheckInVerificationConfirmedAtUtc = null,
    string? ResumeState = null,
    int CompensatedSeconds = 0,
    string? RecoveryMode = null,
    int? FrozenRemainingSeconds = null,
    int? FrozenRemainingSlotSeconds = null,
    DateTime? ShiftEndTimeUtc = null,
    string? StorageNamespace = null,
    DateTime? CheckedInAt = null);

public sealed record RequestDirectCheckInVerificationRequest(string? Reason);

public sealed record ConfirmDirectCheckInVerificationRequest(string? Note);

public sealed record DirectCheckInVerificationResponse(
    Guid TicketId,
    Guid ShiftId,
    string Status,
    string Reason,
    DateTime RequestedAtUtc,
    Guid? ConfirmedByUserId,
    DateTime? ConfirmedAtUtc,
    string? Note);

public sealed record SaveMockStructureSlotInput(
    int SlotOrderInSection,
    Guid QuestionTypeId,
    Guid? CloId = null,
    string Difficulty = OralExamination.Domain.Enums.QuestionDifficulty.Medium,
    string? BloomLevel = null,
    decimal MaxPoints = 1.00m,
    string? InputMode = null,
    int? TranscriptBufferSeconds = null,
    bool HasFollowUp = false,
    int MaxFollowUpQuestions = 0,
    int MinSubItems = 0,
    int MaxSubItems = 0,
    int? MaxAudioPlays = null,
    bool AllowNotepad = false,
    bool KeepStimulusVisible = true,
    string? GradingMode = null,
    IReadOnlyList<OralExamination.Application.Features.OfficialExams.Common.ItemGroupRule>? ItemGroups = null);

public sealed record SaveMockStructureSectionInput(
    int OrderIndex,
    string Title,
    string? Description = null,
    int DurationMinutes = 10,
    List<SaveMockStructureSlotInput>? Slots = null);

public sealed record MockStructureSlotDto(
    Guid Id,
    Guid SectionId,
    int SlotOrderInSection,
    int GlobalOrderIndex,
    Guid QuestionTypeId,
    string? QuestionTypeCode,
    string QuestionTypeName,
    string ArchetypeCode,
    Guid? CloId,
    string? CloCode,
    string Difficulty,
    string? BloomLevel,
    decimal MaxPoints,
    string InputMode,
    int? TranscriptBufferSeconds,
    bool HasFollowUp,
    int MaxFollowUpQuestions,
    int MinSubItems,
    int MaxSubItems,
    int? MaxAudioPlays,
    bool AllowNotepad,
    bool KeepStimulusVisible,
    string GradingMode,
    IReadOnlyList<OralExamination.Application.Features.OfficialExams.Common.ItemGroupRule>? ItemGroups = null);

public sealed record MockStructureSectionDto(
    Guid Id,
    int OrderIndex,
    string Title,
    string? Description,
    int DurationMinutes,
    List<MockStructureSlotDto> Slots);

public sealed record ExamStructureDto(
    Guid Id,
    Guid CourseId,
    string CourseCode,
    Guid CreatedBy,
    string Name,
    int TotalQuestions,
    int DurationMinutes,
    string BloomDistribution,
    bool IsActive,
    DateTime CreatedAt,
    int RequiredSetCount = 1,
    string SlotDefinitions = "[]")
{
    public int EasyCount { get; init; }
    public int MediumCount { get; init; }
    public int HardCount { get; init; }
    public IReadOnlyList<Guid> CloIds { get; init; } = [];
    public string StructureKind { get; init; } = OralExamination.Domain.Enums.ExamStructureKind.Mock;
    public int Version { get; init; } = 1;
    public IReadOnlyList<MockStructureSectionDto> Sections { get; init; } = [];
}

public sealed record CreateExamStructureRequest(
    Guid CourseId,
    string Name,
    int TotalQuestions = 5,
    int DurationMinutes = 30,
    string? BloomDistribution = "{}",
    bool IsActive = true,
    int RequiredSetCount = 1,
    string? SlotDefinitions = null,
    List<SaveMockStructureSectionInput>? Sections = null);

public sealed record UpdateExamStructureRequest(
    string Name,
    int TotalQuestions = 5,
    int DurationMinutes = 30,
    string? BloomDistribution = "{}",
    bool IsActive = true,
    int RequiredSetCount = 1,
    string? SlotDefinitions = null,
    List<SaveMockStructureSectionInput>? Sections = null);

public sealed record OfficialExamShiftStaffMemberDto(
    Guid UserId,
    string FullName,
    string? Email,
    string? Username,
    string Role,
    string? Detail,
    bool IsCourseAssigned = false,
    int TeachingClassOverlapCount = 0,
    bool HasTeachingClassOverlap = false);

public sealed record OfficialExamShiftStaffResponse(
    IReadOnlyList<OfficialExamShiftStaffMemberDto> Proctors,
    IReadOnlyList<OfficialExamShiftStaffMemberDto> Examiners);
