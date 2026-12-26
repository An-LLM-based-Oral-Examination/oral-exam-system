using System;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Trạng thái hiển thị của Azure Pronunciation Assessment trên Evidence Panel hậu kiểm.
/// Suy ra từ dữ liệu hiện có (bản ghi PronunciationAssessment, audio, transcript, trạng thái job/chấm, cấu hình bật theo môn/slot)
/// nên không cần thêm cột DB.
/// </summary>
public static class PronunciationAssessmentStatuses
{
    public const string Available = "AVAILABLE";
    public const string NotEnabled = "NOT_ENABLED";
    public const string Pending = "PENDING";
    public const string NoSpeech = "NO_SPEECH";
    public const string ServiceError = "SERVICE_ERROR";
    public const string ServiceErrorMarker = "[AZURE_PA_SERVICE_ERROR]";
    public const string OversizedAudioMarker = "[AZURE_PA_AUDIO_OVERSIZED]";
    public const string NoSpeechMarker = "[AZURE_PA_NO_SPEECH]";

    /// <summary>
    /// Slot có chạy Azure PA hay không: AUDIO_NATIVE_RUBRIC, CROSS_BLOCK_CHECK hoặc Part 1 đọc từng từ (ORAL_CLOZE_READ_ALOUD)
    /// kể cả khi gradingMode là TRANSCRIPT_RUBRIC. Worker chấm và Evidence Panel dùng chung quy tắc này.
    /// </summary>
    public static bool IsSlotEligible(string? gradingMode, string? archetypeCode) =>
        string.Equals(gradingMode, SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase)
        || string.Equals(gradingMode, SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase)
        || string.Equals(archetypeCode, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase);

    private static bool IsInFlightGradingStatus(string? status) =>
        string.Equals(status, "pending", StringComparison.OrdinalIgnoreCase)
        || string.Equals(status, "processing", StringComparison.OrdinalIgnoreCase)
        || string.Equals(status, "transcribing", StringComparison.OrdinalIgnoreCase)
        || string.Equals(status, "transcribed", StringComparison.OrdinalIgnoreCase)
        || string.Equals(status, "grading", StringComparison.OrdinalIgnoreCase);

    /// <param name="hasAssessment">Đã có bản ghi pronunciation_assessments.</param>
    /// <param name="serviceEnabledForCourse">AzureSpeech:Enabled + khóa + tiền tố môn khớp.</param>
    /// <param name="slotEligible">Kết quả <see cref="IsSlotEligible"/> của slot chứa bài nộp.</param>
    /// <param name="hasAudio">Bài nộp có audio (khóa R2 riêng hoặc audio master hợp lệ).</param>
    /// <param name="isSharedMasterAudio">Audio dùng chung cả vé (chế độ cũ) — worker không chạy Azure trên loại này.</param>
    /// <param name="jobStatus">Trạng thái GradingJob của bài nộp (null nếu không có).</param>
    /// <param name="gradingStatus">Trạng thái chấm của bài nộp.</param>
    /// <param name="transcript">Transcript STT (Whisper hoặc phục hồi từ Azure).</param>
    public static string Resolve(
        bool hasAssessment,
        bool serviceEnabledForCourse,
        bool slotEligible,
        bool hasAudio,
        bool isSharedMasterAudio,
        string? jobStatus,
        string? gradingStatus,
        string? transcript,
        string? suspiciousReason = null,
        bool isOversizedAudio = false,
        bool isExplicitNoSpeech = false)
    {
        if (hasAssessment)
        {
            return Available;
        }

        if (!serviceEnabledForCourse
            || !slotEligible
            || isSharedMasterAudio
            || isOversizedAudio
            || (!string.IsNullOrWhiteSpace(suspiciousReason)
                && suspiciousReason.Contains(OversizedAudioMarker, StringComparison.OrdinalIgnoreCase)))
        {
            return NotEnabled;
        }

        if (IsInFlightGradingStatus(jobStatus) || IsInFlightGradingStatus(gradingStatus))
        {
            return Pending;
        }

        if (!hasAudio)
        {
            return NoSpeech;
        }

        if (string.Equals(jobStatus, "failed", StringComparison.OrdinalIgnoreCase)
            || string.Equals(gradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
            || (!string.IsNullOrWhiteSpace(suspiciousReason)
                && suspiciousReason.Contains(ServiceErrorMarker, StringComparison.OrdinalIgnoreCase)))
        {
            return ServiceError;
        }

        if (isExplicitNoSpeech
            || (!string.IsNullOrWhiteSpace(suspiciousReason)
                && suspiciousReason.Contains(NoSpeechMarker, StringComparison.OrdinalIgnoreCase)))
        {
            return NoSpeech;
        }

        return string.IsNullOrWhiteSpace(transcript) ? NoSpeech : ServiceError;
    }
}
