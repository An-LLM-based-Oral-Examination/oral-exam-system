namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record CreateAudioUploadAuthorizationRequest(
    string? ExpectedSha256Base64 = null);

public sealed record OfficialExamAudioUploadAuthorizationResponse(
    string ObjectKey,
    string FileName,
    string UploadUrl,
    DateTime ExpiresAt,
    IReadOnlyDictionary<string, string> RequiredHeaders,
    string? RecordingLeaseToken = null,
    DateTime? RecordingLeaseExpiresAtUtc = null);

public sealed record SealOfficialExamAudioRequest(string? ObjectKey, string? Sha256);

public sealed record OfficialExamAudioSealResponse(
    Guid TicketId,
    string ObjectKey,
    string Sha256,
    long ContentLength,
    DateTime VerifiedAt);

public sealed record OfficialExamAnswerSubmissionRequest(
    Guid ExamQuestionId,
    string? TranscriptWhisper,
    string? TimestampsWhisper,
    int TimeSpentSeconds,
    string? InitialVoiceTranscript = null,
    bool IsManuallyEdited = false);

public sealed record SubmitOfficialExamRequest(
    IReadOnlyList<OfficialExamAnswerSubmissionRequest>? Answers,
    bool FinalizePerTurn = false);

public sealed record SubmitOfficialExamResponse(
    Guid TicketId,
    string Status,
    DateTime SubmittedAt,
    int SubmissionCount,
    bool IsKioskLocked = true,
    IReadOnlyList<RequiredAnswerReceipt>? RequiredAnswers = null);

public sealed record OfflineSeal(string Key, long ElapsedMs, string Signature, int FollowUpIndex = 0, Guid? ParentSubmissionId = null);

public sealed record CreateQuestionAudioUploadAuthorizationRequest(
    int FollowUpIndex = 0,
    string? ExpectedSha256Base64 = null,
    Guid? QuestionItemId = null,
    int? ExpectedRecordingCount = null,
    OfflineSeal? Seal = null);

public sealed record SubmitOfficialQuestionAnswerRequest(
    int FollowUpIndex = 0,
    Guid? ParentSubmissionId = null,
    string? AudioObjectKey = null,
    string? AudioHashSha256 = null,
    string? InitialVoiceTranscript = null,
    string? TranscriptWhisper = null,
    string? TimestampsWhisper = null,
    int TimeSpentSeconds = 0,
    bool IsManuallyEdited = false,
    Guid? QuestionItemId = null,
    string? WrittenAnswerText = null,
    int? DraftVersion = null,
    string? RecordingLeaseToken = null,
    bool EnableTakeSelection = false,
    int? LocalRecordingCount = null,
    int? ConfirmedTakeNumber = null,
    IReadOnlyList<DateTimeOffset?>? LocalTakeTimesUtc = null,
    OfflineSeal? Seal = null);

public sealed record SubmitOfficialQuestionAnswerResponse(
    Guid SubmissionId,
    Guid TicketId,
    Guid ExamQuestionId,
    int FollowUpIndex,
    string? AudioObjectKey,
    string? AudioHashSha256,
    string Status,
    bool CanRequestFollowUp,
    Guid? QuestionItemId = null,
    string? WrittenAnswerText = null,
    int RecordingCount = 0,
    string? PlaybackUrl = null,
    string? WritingSha256 = null);

public sealed record OfficialExamNextFollowUpResponse(
    bool HasMoreFollowUp,
    int FollowUpIndex,
    int MaxFollowUpQuestions,
    Guid ParentSubmissionId,
    Guid QuestionId,
    string? FollowUpPrompt,
    Guid? QuestionItemId = null,
    bool IsProcessing = false,
    string? Outcome = null,
    string RoleplayPlaybackState = "NOT_PLAYED",
    int RetryAttempts = 0);

public static class OfficialExamFollowUpOutcome
{
    public const string Processing = "PROCESSING";
    public const string Generated = "GENERATED";
    public const string NotRequired = "NOT_REQUIRED";
    public const string SystemError = "SYSTEM_ERROR";
    public const string TimeExpired = "TIME_EXPIRED";
}

public sealed record OfficialExamSubmissionStatusResponse(
    Guid TicketId,
    string Status,
    DateTime? SubmittedAt,
    int TotalSubmissions,
    int PendingSubmissions,
    int GradedSubmissions,
    int FailedSubmissions,
    string? ExamConfigVersion = null,
    IReadOnlyList<RequiredAnswerReceipt>? RequiredAnswers = null,
    string? StorageNamespace = null);

public sealed record RequiredAnswerReceipt(
    Guid QuestionId, Guid? QuestionItemId, int FollowUpIndex, string State,
    Guid? SubmissionId = null, string? Sha256 = null, string? AnswerKind = null);
