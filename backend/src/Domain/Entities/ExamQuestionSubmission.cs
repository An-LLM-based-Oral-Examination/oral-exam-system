using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

public partial class ExamQuestionSubmission
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TicketId { get; set; }
    public Guid ExamQuestionId { get; set; }
    public Guid? QuestionItemId { get; set; }
    public bool IsFollowUp { get; set; } = false;
    public Guid? ParentSubmissionId { get; set; }
    public int FollowUpIndex { get; set; } = 0;
    public string? FollowUpPrompt { get; set; }
    // Pinned at delivery. A missing mode identifies legacy, bounded follow-ups.
    public string? RoleplayResponseMode { get; set; }
    public string? GeneratedFollowUpAudioObjectKey { get; set; }
    public int RoleplayRetryAttempts { get; set; }
    // Server-only checkpoint. Never project an unfinished Audio Only reply to the client.
    public string? PendingRoleplayPrompt { get; set; }
    public bool RoleplaySpeakSlowly { get; set; }
    public string RoleplayPlaybackState { get; set; } = "NOT_PLAYED";
    public DateTime? RoleplayAudioAttemptedAt { get; set; }
    public string? GeneratedFollowUpPrompt { get; set; }
    public string? FollowUpGenerationStatus { get; set; }
    public Guid? FollowUpCorrelationId { get; set; }
    public DateTime? FollowUpGenerationStartedAt { get; set; }
    public DateTime? FollowUpGenerationCompletedAt { get; set; }
    public int FollowUpCompensatedSeconds { get; set; }
    public string? InitialVoiceTranscript { get; set; }
    public decimal? TranscriptEditRatio { get; set; }
    public string? WrittenAnswerText { get; set; }
    public int DraftVersion { get; set; }
    public int? SelectedTakeNumber { get; set; }
    public bool RecordingFinalized { get; set; }
    public ICollection<RecordingTake> RecordingTakes { get; } = new List<RecordingTake>();
    public int RecordingCount { get; set; } = 1;
    public string? AudioObjectKey { get; set; }
    public DateTime? AudioVerifiedAt { get; set; }
    public string? AudioR2Url { get; set; }
    public string? AudioHashSha256 { get; set; }
    public string? TranscriptWhisper { get; set; }
    public string? TimestampsWhisper { get; set; }
    public int TimeSpentSeconds { get; set; } = 0;
    public decimal? AiScore { get; set; }
    public decimal? FinalScore { get; set; }
    public string GradingStatus { get; set; } = "pending";
    public bool RequiresPronunciationReview { get; set; }
    public bool IsSuspicious { get; set; }
    public string? SuspiciousReason { get; set; }
    public DateTime? GradingStartedAt { get; set; }
    public DateTime SubmittedAt { get; set; } = DateTime.UtcNow;

    public bool HasAnswerEvidence() =>
        !string.IsNullOrWhiteSpace(TranscriptWhisper)
        || !string.IsNullOrWhiteSpace(InitialVoiceTranscript)
        || !string.IsNullOrWhiteSpace(WrittenAnswerText)
        || !string.IsNullOrWhiteSpace(AudioObjectKey)
        || !string.IsNullOrWhiteSpace(AudioR2Url)
        || AudioVerifiedAt.HasValue;

    public virtual StudentExamTicket Ticket { get; set; } = null!;
    public virtual ExamQuestion ExamQuestion { get; set; } = null!;
    public virtual ExamQuestionItem? QuestionItem { get; set; }
    public virtual ExamQuestionSubmission? ParentSubmission { get; set; }
    public virtual ICollection<ExamQuestionSubmission> FollowUpSubmissions { get; set; } = new List<ExamQuestionSubmission>();
    public virtual ICollection<AiEvaluation> AiEvaluations { get; set; } = new List<AiEvaluation>();
    public virtual GradingJob? GradingJob { get; set; }
    public virtual PronunciationAssessment? PronunciationAssessment { get; set; }
}
