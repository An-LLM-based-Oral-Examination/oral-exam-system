using System;

namespace OralExamination.Domain.Entities;

/// <summary>
/// Kết quả đánh giá phát âm âm học 3NF (1:1 với ExamQuestionSubmission) cho luồng thi thật MF-04 môn Tiếng Anh (Azure Speech PA1).
/// </summary>
public class PronunciationAssessment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ExamSubmissionId { get; set; }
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
    public string WordDetailsJson { get; set; } = "[]";
    public DateTime AssessedAt { get; set; } = DateTime.UtcNow;

    public virtual ExamQuestionSubmission ExamSubmission { get; set; } = null!;
}
