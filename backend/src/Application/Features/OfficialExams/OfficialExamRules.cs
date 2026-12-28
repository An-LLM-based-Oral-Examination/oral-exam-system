namespace OralExamination.Application.Features.OfficialExams;

public static class OfficialExamRules
{
    public const int MinSeat = 1;
    public const int MaxSeat = 40;
    public const int DefaultShiftCapacity = 24;
    public const int MinShiftDurationMinutes = 45;
    public const int MinShiftTurnaroundMinutes = 15;
    public const int MinFollowUpQuestions = 1;
    public const int DefaultFollowUpQuestions = 2;
    public const int MaxFollowUpQuestions = 5;
    public const int MinTranscriptBufferSeconds = 10;
    public const int MaxTranscriptBufferSeconds = 300;
    public const int AudioUploadUrlLifetimeMinutes = 10;
    public const long MaxOfficialExamAudioBytes = 500L * 1024L * 1024L;
    public const long MaxCandidateRosterBytes = 2L * 1024L * 1024L;
    public const int MaxCandidateRosterRows = 2000;
    public const decimal SuspiciousConfidenceThreshold = 0.70m;
    public const decimal MaxTranscriptEditRatio = 0.35m;
    public const int MinUnlockDeviceReasonLength = 10;
    public const int MaxUnlockDeviceReasonLength = 500;
    public const int MaxAllowedWindowBlurs = 3;
    public const int WindowBlurLockThreshold = 4;
    public const int ProctorSeverityEscalationThreshold = 3;
    public const int FollowUpGradingDeferralSeconds = 60;
    public const int FollowUpInFlightLeaseExtensionSeconds = 90;
    public const int SectionSubmissionGraceSeconds = 5;
    public const int SlotSubmissionGraceSeconds = 5;
    public const int SealedAudioUploadGraceSeconds = 120;
    public const int FollowUpCutoffSeconds = 15;
    public const string FollowUpStatusProcessing = "PROCESSING";
    public const string FollowUpStatusGenerated = "GENERATED";
    public const string FollowUpStatusSkippedSystemError = "SKIPPED_SYSTEM_ERROR";
    public const string FollowUpStatusSkippedNoFollowUp = "SKIPPED_NO_FOLLOWUP";
    public const int KioskMediaPreCacheUrlLifetimeMinutes = 5;
    public const int MaxWrittenAnswerLength = 50_000;
    public const int MaxRecoveryCompensatedSeconds = 300;
    public const int MaxRecoveryDetectedRollbackSeconds = 45;
    public const int MinRoomInfrastructureReasonLength = 15;
    public const int ServiceFaultRecoveryEvidenceWindowSeconds = 300;
}
