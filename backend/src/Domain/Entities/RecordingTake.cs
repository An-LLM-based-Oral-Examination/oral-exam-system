namespace OralExamination.Domain.Entities;

/// <summary>Verified alternatives kept until a choice is sealed. The submission mirrors the selected take.</summary>
public sealed class RecordingTake
{
    public Guid SubmissionId { get; set; }
    public int TakeNumber { get; set; }
    public required string ObjectKey { get; set; }
    public required string Hash { get; set; }
    public DateTime VerifiedAt { get; set; }
    public string? InitialTranscript { get; set; }
    public string? Transcript { get; set; }
    public decimal? EditRatio { get; set; }
    public string? Timestamps { get; set; }
    public int TimeSpentSeconds { get; set; }

    public static RecordingTake Capture(ExamQuestionSubmission source) => new()
    {
        SubmissionId = source.Id,
        TakeNumber = source.RecordingCount,
        ObjectKey = source.AudioObjectKey!,
        Hash = source.AudioHashSha256!,
        VerifiedAt = source.AudioVerifiedAt!.Value,
        InitialTranscript = source.InitialVoiceTranscript,
        Transcript = source.TranscriptWhisper,
        EditRatio = source.TranscriptEditRatio,
        Timestamps = source.TimestampsWhisper,
        TimeSpentSeconds = source.TimeSpentSeconds
    };

    public void SelectFor(ExamQuestionSubmission answer)
    {
        if (answer.Id != SubmissionId || answer.RecordingFinalized)
            throw new InvalidOperationException("Cannot change this recording.");
        answer.SelectedTakeNumber = TakeNumber;
        answer.AudioObjectKey = answer.AudioR2Url = ObjectKey;
        answer.AudioHashSha256 = Hash;
        answer.AudioVerifiedAt = VerifiedAt;
        answer.InitialVoiceTranscript = InitialTranscript;
        answer.TranscriptWhisper = Transcript;
        answer.TranscriptEditRatio = EditRatio;
        answer.TimestampsWhisper = Timestamps;
        answer.TimeSpentSeconds = TimeSpentSeconds;
    }
}
