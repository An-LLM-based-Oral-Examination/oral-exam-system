namespace OralExamination.Domain.Enums;

public static class ApprovalStatus
{
    public const string Draft = "DRAFT";
    public const string SubmittedForReview = "SUBMITTED_FOR_REVIEW";
    public const string Approved = "APPROVED";
    public const string NeedsRevision = "NEEDS_REVISION";
    public const string Rejected = "REJECTED";

    public static readonly string[] All = { Draft, SubmittedForReview, Approved, NeedsRevision, Rejected };
}

public static class BloomLevel
{
    public const string Remember = "Remember";
    public const string Understand = "Understand";
    public const string Apply = "Apply";
    public const string Analyze = "Analyze";
    public const string Evaluate = "Evaluate";
    public const string Create = "Create";

    public static readonly string[] All = { Remember, Understand, Apply, Analyze, Evaluate, Create };
}

public static class QuestionDifficulty
{
    public const string Easy = "easy";
    public const string Medium = "medium";
    public const string Hard = "hard";

    public const string Progressive = "progressive";

    public static readonly string[] All = { Easy, Medium, Hard, Progressive };
}

public static class QuestionSource
{
    public const string Manual = "manual";
    public const string AiGenerated = "ai_generated";
    public const string FlmApi = "flm_api"; // Deprecated: Kept for backwards compatibility

    public static readonly string[] All = { Manual, AiGenerated, FlmApi };
}

public static class UsageScope
{
    public const string Practice = "practice";
    public const string Exam = "exam";

    public static readonly string[] All = { Practice, Exam };
}

public static class UserRole
{
    public const string Admin = "admin";
    public const string DepartmentHead = "department_head";
    public const string ExaminationOfficer = "examination_officer";
    public const string Lecturer = "lecturer";
    public const string Proctor = "proctor";
    public const string Student = "student";

    public static readonly string[] All = { Admin, DepartmentHead, ExaminationOfficer, Lecturer, Proctor, Student };
}

public static class ExamSetStatus
{
    public const string NeedsRevision = "NEEDS_REVISION";
    public const string Draft = "DRAFT";
    public const string SubmittedForReview = "SUBMITTED_FOR_REVIEW";
    public const string Official = "OFFICIAL";
    public const string HandedOver = "HANDED_OVER";
    public const string Rejected = "REJECTED";

    public static readonly string[] All = { Draft, SubmittedForReview, Official, Rejected, NeedsRevision };
}

public static class ExamStructureKind
{
    public const string Mock = "MOCK";
    public const string Official = "OFFICIAL";

    public static readonly string[] All = { Mock, Official };
}

public static class SessionSetSourceType
{
    public const string FromBank = "FROM_BANK";
    public const string NewAuthored = "NEW_AUTHORED";

    public static readonly string[] All = { FromBank, NewAuthored };
}

public static class TicketSectionStatus
{
    public const string NotStarted = "NOT_STARTED";
    public const string InProgress = "IN_PROGRESS";
    public const string Completed = "COMPLETED";
    public const string TimedOut = "TIMED_OUT";

    public static readonly string[] All = { NotStarted, InProgress, Completed, TimedOut };
}

public static class SectionCompletionReason
{
    public const string ManualNext = "MANUAL_NEXT";
    public const string SectionTimeout = "SECTION_TIMEOUT";
    public const string ExamSubmitted = "EXAM_SUBMITTED";
    public const string TicketLocked = "TICKET_LOCKED";

    public static readonly string[] All = { ManualNext, SectionTimeout, ExamSubmitted, TicketLocked };
}

public static class QuestionArchetype
{
    public const string OralStandard = "ORAL_STANDARD";
    public const string StimulusMultiOral = "STIMULUS_MULTI_ORAL";
    public const string OralClozeReadAloud = "ORAL_CLOZE_READ_ALOUD";
    public const string TextWriting = "TEXT_WRITING";
    public const string OralReproduction = "ORAL_REPRODUCTION";
    public const string AiRoleplay = "AI_ROLEPLAY";
    public const string AudioPromptOral = "AUDIO_PROMPT_ORAL";

    public static readonly string[] All =
    {
        OralStandard,
        StimulusMultiOral,
        OralClozeReadAloud,
        TextWriting,
        OralReproduction,
        AiRoleplay,
        AudioPromptOral
    };

    public static bool IsValid(string? value) =>
        value is OralStandard
            or StimulusMultiOral
            or OralClozeReadAloud
            or TextWriting
            or OralReproduction
            or AiRoleplay
            or AudioPromptOral;

    public static string GetDefaultGradingMode(string? archetypeCode) =>
        archetypeCode switch
        {
            TextWriting => SlotGradingMode.TextRubric,
            OralReproduction => SlotGradingMode.CrossBlockCheck,
            OralClozeReadAloud => SlotGradingMode.AudioNativeRubric,
            _ => SlotGradingMode.TranscriptRubric
        };

    public static string GetDefaultGradingMode(string? archetypeCode, bool isEnglishProgram, string? questionTypeCode = null) =>
        archetypeCode switch
        {
            TextWriting => SlotGradingMode.TextRubric,
            OralReproduction => SlotGradingMode.CrossBlockCheck,
            OralClozeReadAloud or AiRoleplay or AudioPromptOral => SlotGradingMode.AudioNativeRubric,
            StimulusMultiOral when isEnglishProgram
                || string.Equals(questionTypeCode, "READING_MULTI_ORAL", StringComparison.OrdinalIgnoreCase)
                || string.Equals(questionTypeCode, "LISTENING_SPEAKING", StringComparison.OrdinalIgnoreCase)
                || string.Equals(questionTypeCode, "CUE_CARD_MULTI", StringComparison.OrdinalIgnoreCase)
                => SlotGradingMode.AudioNativeRubric,
            _ => SlotGradingMode.TranscriptRubric
        };

    public static bool RequiresVoiceOnly(string? archetypeCode, string? gradingMode) =>
        archetypeCode is TextWriting or OralClozeReadAloud or OralReproduction or AiRoleplay or AudioPromptOral
        || string.Equals(gradingMode, SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase);

    public static bool ForbidsFollowUp(string? archetypeCode) =>
        archetypeCode is TextWriting or OralClozeReadAloud or OralReproduction or AudioPromptOral;

    public static bool IsCompatibleWithGradingMode(string? archetypeCode, string? gradingMode) =>
        archetypeCode switch
        {
            OralStandard => gradingMode is SlotGradingMode.TranscriptRubric or SlotGradingMode.AudioNativeRubric,
            StimulusMultiOral => gradingMode is SlotGradingMode.TranscriptRubric or SlotGradingMode.AudioNativeRubric,
            TextWriting => gradingMode == SlotGradingMode.TextRubric,
            OralClozeReadAloud => gradingMode is SlotGradingMode.AudioNativeRubric or SlotGradingMode.TranscriptRubric,
            OralReproduction => gradingMode == SlotGradingMode.CrossBlockCheck,
            AiRoleplay => gradingMode is SlotGradingMode.TranscriptRubric or SlotGradingMode.AudioNativeRubric,
            AudioPromptOral => gradingMode is SlotGradingMode.TranscriptRubric or SlotGradingMode.AudioNativeRubric,
            _ => false
        };
}

public static class SlotGradingMode
{
    public const string TranscriptRubric = "TRANSCRIPT_RUBRIC";
    public const string AudioNativeRubric = "AUDIO_NATIVE_RUBRIC";
    public const string TextRubric = "TEXT_RUBRIC";
    public const string CrossBlockCheck = "CROSS_BLOCK_CHECK";

    public static readonly string[] All =
    {
        TranscriptRubric,
        AudioNativeRubric,
        TextRubric,
        CrossBlockCheck
    };

    public static bool IsValid(string? value) =>
        value is TranscriptRubric or AudioNativeRubric or TextRubric or CrossBlockCheck;
}

public static class TicketSlotStatus
{
    public const string NotStarted = "NOT_STARTED";
    public const string InProgress = "IN_PROGRESS";
    public const string Completed = "COMPLETED";
    public const string TimedOut = "TIMED_OUT";

    public static readonly string[] All = { NotStarted, InProgress, Completed, TimedOut };

    public static bool IsValid(string? value) =>
        value is NotStarted or InProgress or Completed or TimedOut;
}

public static class SlotCompletionReason
{
    public const string ManualNext = "MANUAL_NEXT";
    public const string SlotTimeout = "SLOT_TIMEOUT";
    public const string SectionTimeout = "SECTION_TIMEOUT";
    public const string ExamSubmitted = "EXAM_SUBMITTED";
    public const string TicketLocked = "TICKET_LOCKED";

    public static readonly string[] All = { ManualNext, SlotTimeout, SectionTimeout, ExamSubmitted, TicketLocked };

    public static bool IsValid(string? value) =>
        value is ManualNext or SlotTimeout or SectionTimeout or ExamSubmitted or TicketLocked;
}

public static class AntiCheatEventType
{
    public const string TabSwitch = "TAB_SWITCH";
    public const string WindowBlur = "WINDOW_BLUR";
    public const string FullscreenExit = "FULLSCREEN_EXIT";
    public const string MultipleFaces = "MULTIPLE_FACES";
    public const string VoiceDetected = "VOICE_DETECTED";
    public const string DeviceDisconnection = "DEVICE_DISCONNECTION";
    public const string DisallowedProcess = "DISALLOWED_PROCESS";
    public const string MultiMonitor = "MULTI_MONITOR";
    public const string VmDetected = "VM_DETECTED";
    public const string RemoteControl = "REMOTE_CONTROL";
    public const string RemoteToolBackground = "REMOTE_TOOL_BACKGROUND";
    public const string AudioTamper = "AUDIO_TAMPER";
    public const string HeartbeatTimeout = "HEARTBEAT_TIMEOUT";
    public const string CameraUnavailableAtCheckIn = "CAMERA_UNAVAILABLE_AT_CHECKIN";
    public const string ProctorReportedViolation = "PROCTOR_REPORTED_VIOLATION";
    public const string TabSwitchOrBlur = "TAB_SWITCH_OR_BLUR";
    public const string UnauthorizedDevice = "UNAUTHORIZED_DEVICE";
    public const string IdentityMismatch = "IDENTITY_MISMATCH";

    public static readonly string[] All =
    {
        TabSwitch,
        WindowBlur,
        FullscreenExit,
        MultipleFaces,
        VoiceDetected,
        DeviceDisconnection,
        DisallowedProcess,
        MultiMonitor,
        VmDetected,
        RemoteControl,
        RemoteToolBackground,
        AudioTamper,
        HeartbeatTimeout,
        CameraUnavailableAtCheckIn
    };

    public static readonly string[] ProctorAllowed =
    {
        TabSwitch,
        FullscreenExit,
        MultipleFaces,
        VoiceDetected,
        DeviceDisconnection,
        DisallowedProcess,
        MultiMonitor,
        VmDetected,
        RemoteControl,
        AudioTamper,
        HeartbeatTimeout,
        ProctorReportedViolation,
        TabSwitchOrBlur,
        UnauthorizedDevice,
        IdentityMismatch
    };
}

public static class AntiCheatSeverity
{
    public const string Low = "low";
    public const string Medium = "medium";
    public const string High = "high";
    public const string Critical = "critical";

    public static readonly string[] All = { Low, Medium, High, Critical };
}

public static class AppealStatus
{
    public const string SubmittedToExamOffice = "SUBMITTED_TO_EXAM_OFFICE";
    public const string AssignedToLecturer = "ASSIGNED_TO_LECTURER";
    public const string RegradedByLecturer = "REGRADED_BY_LECTURER";
    public const string Approved = "APPROVED";
    public const string Rejected = "REJECTED";
    public const string Cancelled = "CANCELLED";

    // Source compatibility only. Persisted values follow the mandatory five-step workflow above.
    public const string Pending = SubmittedToExamOffice;
    public const string InReview = AssignedToLecturer;

    public static readonly string[] All =
        { SubmittedToExamOffice, AssignedToLecturer, RegradedByLecturer, Approved, Rejected, Cancelled };

    public static bool IsOpen(string? status) =>
        status is SubmittedToExamOffice or AssignedToLecturer or RegradedByLecturer;
}

public static class StudentAcknowledgementStatus
{
    public const string Pending = "PENDING";
    public const string Acknowledged = "ACKNOWLEDGED";
    public const string Appealed = "APPEALED";

    public static readonly string[] All = { Pending, Acknowledged, Appealed };
}

public static class ExamTicketStatus
{
    public const string Scheduled = "SCHEDULED";
    public const string InProgress = "IN_PROGRESS";
    public const string Submitted = "SUBMITTED";
    public const string AiGraded = "AI_GRADED";
    public const string Audited = "AUDITED";
    public const string Published = "PUBLISHED";
    public const string Locked = "LOCKED";

    public static readonly string[] All = { Scheduled, InProgress, Submitted, AiGraded, Audited, Published, Locked };
}

public static class ExamInputMode
{
    public const string VoiceOnly = "VoiceOnly";
    public const string VoiceWithTranscriptEdit = "VoiceWithTranscriptEdit";

    public static readonly string[] All = { VoiceOnly, VoiceWithTranscriptEdit };
}


public static class PracticeMode
{
    public const string PerQuestion = "per_question";
    public const string FullSession = "full_session";
    public static readonly string[] All = { PerQuestion, FullSession };
}

public static class PracticeSessionStatus
{
    public const string InProgress = "in_progress";
    public const string Completed = "completed";
    public const string Abandoned = "abandoned";
    public const string TimedOut = "timed_out";
    public static readonly string[] All = { InProgress, Completed, Abandoned, TimedOut };
}

public static class PracticeAnswerStatus
{
    public const string Pending = "pending";
    public const string Grading = "grading";
    public const string Graded = "graded";
    public const string Failed = "failed";
    public static readonly string[] All = { Pending, Grading, Graded, Failed };
}
