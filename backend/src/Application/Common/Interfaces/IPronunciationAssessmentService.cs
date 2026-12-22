using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Common.Interfaces;

public sealed record PronunciationPhonemeIssue(
    string Phoneme,
    decimal AccuracyScore);

public sealed record PronunciationWordDetail(
    string Word,
    int OffsetMs,
    int DurationMs,
    decimal AccuracyScore,
    string ErrorType,
    IReadOnlyList<PronunciationPhonemeIssue>? PhonemeIssues = null,
    bool SuspectedMissingEnding = false);

public sealed record PronunciationAssessmentSnapshot(
    string Provider,
    string AssessmentMode,
    string Locale,
    decimal AccuracyScore,
    decimal FluencyScore,
    decimal? ProsodyScore,
    decimal? CompletenessScore,
    decimal PronunciationScore,
    decimal? SpeechRateWpm,
    int PauseCount,
    int MispronouncedWordCount,
    int OmissionCount,
    IReadOnlyList<PronunciationWordDetail> Words,
    DateTime AssessedAtUtc);

public sealed record PronunciationAssessmentRequest(
    byte[] AudioBytes,
    string FileName,
    string? CourseCode,
    string? QuestionArchetype,
    string? ReferenceText,
    bool IsIndividualWord = false,
    string? AcademicProgramCode = null);

public enum PronunciationAssessmentFailureKind
{
    None = 0,
    NotEnabled = 1,
    NoSpeech = 2,
    ServiceError = 3
}

public sealed record PronunciationAssessmentOutcome(
    PronunciationAssessmentSnapshot? Snapshot,
    PronunciationAssessmentFailureKind FailureKind = PronunciationAssessmentFailureKind.None,
    string? FailureReason = null);

public interface IPronunciationAssessmentService
{
    bool IsEnabledForCourse(string? courseCode);

    bool IsEnabledForCourse(string? courseCode, string? academicProgramCode) =>
        IsEnabledForCourse(courseCode);

    Task<PronunciationAssessmentSnapshot?> AssessAsync(
        PronunciationAssessmentRequest request,
        CancellationToken cancellationToken = default);

    async Task<PronunciationAssessmentOutcome> AssessDetailedAsync(
        PronunciationAssessmentRequest request,
        CancellationToken cancellationToken = default)
    {
        var snapshot = await AssessAsync(request, cancellationToken);
        return snapshot is not null
            ? new PronunciationAssessmentOutcome(snapshot, PronunciationAssessmentFailureKind.None)
            : new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech);
    }
}
