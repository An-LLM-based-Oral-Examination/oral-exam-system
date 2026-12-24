using System;
using System.Globalization;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Common.Helpers;

/// <summary>
/// Quy tắc dùng chung cho cấu hình học tập theo môn học ở MF-01 và MF-02:
/// ưu tiên TranscriptBufferSeconds của môn học trước SystemConfigs và chuẩn hóa ExamInputMode.
/// </summary>
public static class CourseLearningPolicyHelper
{
    public const int DefaultTranscriptBufferSeconds = 60;
    public const int MinTranscriptBufferSeconds = 10;
    public const int MaxTranscriptBufferSeconds = 300;

    public static int ResolveTranscriptBufferSeconds(int? courseBufferSeconds, string? systemConfigValue)
    {
        if (courseBufferSeconds is > 0)
        {
            return Math.Clamp(courseBufferSeconds.Value, MinTranscriptBufferSeconds, MaxTranscriptBufferSeconds);
        }

        if (int.TryParse(systemConfigValue, NumberStyles.Integer, CultureInfo.InvariantCulture, out var sysVal))
        {
            return Math.Clamp(sysVal, MinTranscriptBufferSeconds, MaxTranscriptBufferSeconds);
        }

        return DefaultTranscriptBufferSeconds;
    }

    public static string NormalizeExamInputMode(string? raw) =>
        string.Equals(raw?.Trim(), ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase)
            ? ExamInputMode.VoiceOnly
            : ExamInputMode.VoiceWithTranscriptEdit;

    public static bool IsVoiceOnly(string? raw) =>
        string.Equals(NormalizeExamInputMode(raw), ExamInputMode.VoiceOnly, StringComparison.Ordinal);
}
