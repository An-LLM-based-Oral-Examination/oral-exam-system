using System;
using System.Linq;

namespace OralExamination.Infrastructure.Services;

public sealed class AzureSpeechOptions
{
    public const string SectionName = "AzureSpeech";

    public bool Enabled { get; set; }
    public string SubscriptionKey { get; set; } = string.Empty;
    public string SecondarySubscriptionKey { get; set; } = string.Empty;
    public string Region { get; set; } = "eastasia";
    public string Locale { get; set; } = "en-US";
    public int TimeoutSeconds { get; set; } = 25;
    public int MaxConcurrency { get; set; } = 1;
    public string FfmpegPath { get; set; } = "ffmpeg";
    public string[] EnabledCoursePrefixes { get; set; } = ["ENT"];

    public int GetClampedTimeoutSeconds() => Math.Clamp(TimeoutSeconds, 5, 60);

    public int GetClampedMaxConcurrency() => Math.Clamp(MaxConcurrency, 1, 16);

    public string[] GetCandidateSubscriptionKeys() =>
        new[] { SubscriptionKey?.Trim(), SecondarySubscriptionKey?.Trim() }
            .Where(k => !string.IsNullOrWhiteSpace(k))
            .Select(k => k!)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
}
