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
    bool IsIndividualWord = false);

public interface IPronunciationAssessmentService
{
    bool IsEnabledForCourse(string? courseCode);

    Task<PronunciationAssessmentSnapshot?> AssessAsync(
        PronunciationAssessmentRequest request,
        CancellationToken cancellationToken = default);
}
