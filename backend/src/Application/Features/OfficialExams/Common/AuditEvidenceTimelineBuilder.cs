using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class EvidenceTimelineMarkerKind
{
    public const string RubricMatch = "RUBRIC_MATCH";
    public const string SilenceGap = "SILENCE_GAP";
    public const string Suspicious = "SUSPICIOUS";
    public const string AntiCheat = "ANTI_CHEAT";
}

/// <summary>
/// Trình tổng hợp mốc sự kiện thông minh (Smart Evidence Timeline) thuần logic, không gọi DB/LLM.
/// Kết hợp TimestampsWhisper, AiEvaluationDetails và ExamAntiCheatLogs để đánh dấu các đoạn cần nghe lại trên Waveform.
/// </summary>
public static partial class AuditEvidenceTimelineBuilder
{
    public const double SilenceGapThresholdSeconds = 8.0;
    public const double HighSeveritySilenceSeconds = 15.0;
    private const double AntiCheatMarkerDefaultSpanSeconds = 2.0;
    private const double LowConfidenceThreshold = 0.70;
    private const double MaxCheckInLeadMinutes = 15.0;
    private const double MaxSubmissionClockDriftSeconds = 5.0;
    private const double MaxReasonableAudioDurationSeconds = 14_400.0;
    private const int MaxSuspiciousSegmentMarkers = 5;

    private static readonly PropertyInfo? DetailEvidenceQuoteProperty =
        typeof(AiEvaluationDetail).GetProperty("EvidenceQuote", BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);

    private static readonly HashSet<string> StopWords = new(StringComparer.Ordinal)
    {
        // Vietnamese common & grading boilerplate stop words
        "va", "cua", "cac", "nhung", "trong", "cho", "voi", "khi", "nhu", "tai", "tu", "den", "ve",
        "la", "duoc", "khong", "chua", "co", "rat", "kha", "tot", "dung", "sai", "thieu", "day", "du",
        "chi", "tiet", "phan", "tich", "trinh", "bay", "tra", "loi", "cau", "hoi", "sinh", "vien",
        "thi", "em", "ban", "minh", "nay", "kia", "do", "day", "roi", "neu", "thi", "nhung", "hoac",
        "hay", "can", "nen", "phai", "mot", "hai", "ba", "cac", "tieu", "chi", "diem", "muc", "dat",
        "ro", "rang", "chinh", "xac", "noi", "dung", "vi", "du", "nhac", "neu", "giai", "thich", "mo",
        "ta", "nham", "de", "theo", "bang", "qua", "sau", "truoc", "giua", "hon", "nhat", "them", "lai",
        "da", "dang", "se", "bi", "boi", "nhieu", "it", "toan", "bo", "chung", "rieng", "cu", "the",
        // English common stop words
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "had",
        "not", "but", "you", "your", "they", "their", "student", "answer", "answered", "explained",
        "explain", "explanation", "correctly", "correct", "missing", "good", "clear", "clearly",
        "criterion", "score", "points", "about", "into", "when", "where", "what", "which", "while",
        "also", "very", "more", "most", "some", "such", "only", "than", "then", "there", "here", "been",
        "being", "does", "did", "can", "could", "should", "would", "will", "just", "well", "because"
    };

    private static readonly IReadOnlyDictionary<string, string> AntiCheatEventLabels =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            [AntiCheatEventType.WindowBlur] = "Rời khỏi cửa sổ thi",
            [AntiCheatEventType.TabSwitch] = "Chuyển thẻ trình duyệt",
            [AntiCheatEventType.TabSwitchOrBlur] = "Rời khỏi cửa sổ / chuyển thẻ",
            [AntiCheatEventType.FullscreenExit] = "Thoát chế độ toàn màn hình",
            [AntiCheatEventType.MultiMonitor] = "Phát hiện nhiều màn hình",
            ["MULTIPLE_DISPLAYS"] = "Phát hiện nhiều màn hình",
            [AntiCheatEventType.CameraUnavailableAtCheckIn] = "Không khả dụng camera lúc điểm danh",
            [AntiCheatEventType.MultipleFaces] = "Phát hiện nhiều khuôn mặt",
            [AntiCheatEventType.VoiceDetected] = "Phát hiện giọng nói bất thường",
            [AntiCheatEventType.DeviceDisconnection] = "Ngắt kết nối thiết bị ngoại vi",
            [AntiCheatEventType.DisallowedProcess] = "Phát hiện ứng dụng bị cấm",
            [AntiCheatEventType.VmDetected] = "Phát hiện môi trường máy ảo",
            [AntiCheatEventType.RemoteControl] = "Phát hiện phần mềm điều khiển từ xa",
            [AntiCheatEventType.RemoteToolBackground] = "Công cụ điều khiển từ xa chạy nền",
            [AntiCheatEventType.AudioTamper] = "Bất thường nguồn âm thanh",
            [AntiCheatEventType.HeartbeatTimeout] = "Mất tín hiệu kết nối Kiosk",
            [AntiCheatEventType.ProctorReportedViolation] = "Giám thị ghi nhận vi phạm",
            [AntiCheatEventType.UnauthorizedDevice] = "Thiết bị không được phép",
            [AntiCheatEventType.IdentityMismatch] = "Sai lệch danh tính thí sinh"
        };

    public sealed record TranscriptTimingSegment(
        double StartSec,
        double EndSec,
        string Text,
        double? Confidence = null);

    public sealed record SubmissionTimelineInput(
        ExamQuestionSubmission Submission,
        AiEvaluation? LatestEvaluation,
        StudentExamTicket Ticket,
        IReadOnlyList<ExamAntiCheatLog>? AntiCheatLogs,
        bool HasAudio,
        bool IsTextWithoutAudio,
        bool IsSharedMasterAudio,
        bool IsFirstOralSubmission,
        DateTime? PreviousSubmissionSubmittedAtUtc,
        DateTime? NextSubmissionSubmittedAtUtc = null,
        bool HasSubsequentActiveOralSubmission = false);

    public static List<EvidenceTimelineMarkerDto> BuildForSubmission(SubmissionTimelineInput input)
    {
        ArgumentNullException.ThrowIfNull(input);

        if (input.IsTextWithoutAudio || !input.HasAudio)
        {
            return [];
        }

        var (segments, gapItems) = ParseTimestampsWhisper(input.Submission.TimestampsWhisper);
        var (durationSec, questionWindowSpanSec) = ResolveDurations(input, segments);

        // Nếu bài cũ hoàn toàn không có dữ liệu mốc thời gian và cũng không tính được thời lượng thực tế -> trả [] sạch sẽ.
        if (segments.Count == 0 && durationSec <= 0.0)
        {
            return [];
        }

        var markers = new List<EvidenceTimelineMarkerDto>();

        if (segments.Count > 0)
        {
            var allowTrailingSilence = input.IsSharedMasterAudio
                && !HasLaterSubmission(input)
                && !input.HasSubsequentActiveOralSubmission;
            AppendRubricMatchMarkers(markers, segments, input.LatestEvaluation, durationSec);
            AppendSilenceGapMarkers(markers, gapItems, durationSec, allowTrailingSilence);
            AppendSuspiciousMarkers(markers, segments, input.Submission, input.LatestEvaluation, durationSec);
        }

        if (durationSec > 0.0 && input.AntiCheatLogs is { Count: > 0 })
        {
            AppendAntiCheatMarkers(markers, input, durationSec, questionWindowSpanSec);
        }

        if (markers.Count == 0)
        {
            return [];
        }

        return markers
            .OrderBy(m => m.StartSec)
            .ThenBy(m => GetKindSortOrder(m.Kind))
            .ThenBy(m => m.EndSec)
            .ToList();
    }

    public static (List<TranscriptTimingSegment> Segments, List<TranscriptTimingSegment> GapItems) ParseTimestampsWhisper(
        string? rawTimestamps)
    {
        if (string.IsNullOrWhiteSpace(rawTimestamps))
        {
            return ([], []);
        }

        var trimmed = rawTimestamps.Trim();
        if (trimmed.StartsWith("WEBVTT", StringComparison.OrdinalIgnoreCase))
        {
            var vttSegments = ParseWebVtt(trimmed);
            return (vttSegments, vttSegments);
        }

        try
        {
            using var doc = JsonDocument.Parse(trimmed);
            var root = doc.RootElement;

            if (root.ValueKind == JsonValueKind.String)
            {
                var inner = root.GetString();
                if (string.IsNullOrWhiteSpace(inner))
                {
                    return ([], []);
                }

                var innerTrimmed = inner.Trim();
                if (innerTrimmed.StartsWith("WEBVTT", StringComparison.OrdinalIgnoreCase)
                    || innerTrimmed.Contains("-->", StringComparison.Ordinal))
                {
                    var vttSegments = ParseWebVtt(innerTrimmed);
                    return (vttSegments, vttSegments);
                }

                if (innerTrimmed.StartsWith('[') || innerTrimmed.StartsWith('{'))
                {
                    return ParseTimestampsWhisper(innerTrimmed);
                }

                return ([], []);
            }

            if (root.ValueKind == JsonValueKind.Array)
            {
                return ParseJsonTimingArray(root);
            }

            if (root.ValueKind == JsonValueKind.Object)
            {
                if (TryGetArrayProperty(root, "segments", out var segmentsEl)
                    || TryGetArrayProperty(root, "chunks", out segmentsEl)
                    || TryGetArrayProperty(root, "items", out segmentsEl))
                {
                    return ParseJsonTimingArray(segmentsEl);
                }

                if (TryGetArrayProperty(root, "words", out var wordsEl))
                {
                    return ParseJsonTimingArray(wordsEl);
                }

                if (root.TryGetProperty("vtt", out var vttEl) && vttEl.ValueKind == JsonValueKind.String)
                {
                    var vttSegments = ParseWebVtt(vttEl.GetString() ?? string.Empty);
                    return (vttSegments, vttSegments);
                }
            }
        }
        catch (JsonException)
        {
            if (trimmed.Contains("-->", StringComparison.Ordinal))
            {
                var vttSegments = ParseWebVtt(trimmed);
                return (vttSegments, vttSegments);
            }
        }

        return ([], []);
    }

    private static (List<TranscriptTimingSegment> Segments, List<TranscriptTimingSegment> GapItems) ParseJsonTimingArray(
        JsonElement arrayElement)
    {
        var rawItems = new List<(TranscriptTimingSegment Segment, bool IsWordLike)>();

        foreach (var item in arrayElement.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            if (!TryExtractTimeRange(item, out var startSec, out var endSec))
            {
                continue;
            }

            var isWordLike = false;
            var text = TryReadStringProperty(item, "text")
                ?? TryReadStringProperty(item, "transcript")
                ?? TryReadStringProperty(item, "content");

            if (text is null)
            {
                var word = TryReadStringProperty(item, "word") ?? TryReadStringProperty(item, "token");
                if (word is not null)
                {
                    text = word;
                    isWordLike = true;
                }
            }

            text = (text ?? string.Empty).Trim();
            var confidence = TryComputeSegmentConfidence(item);

            rawItems.Add((new TranscriptTimingSegment(startSec, endSec, text, confidence), isWordLike));
        }

        if (rawItems.Count == 0)
        {
            return ([], []);
        }

        var ordered = rawItems
            .OrderBy(x => x.Segment.StartSec)
            .ThenBy(x => x.Segment.EndSec)
            .ToList();

        var gapItems = ordered.Select(x => x.Segment).ToList();
        var wordLikeCount = ordered.Count(x => x.IsWordLike);

        if (wordLikeCount > ordered.Count / 2)
        {
            var grouped = GroupWordsIntoSegments(gapItems);
            return (grouped, gapItems);
        }

        return (gapItems, gapItems);
    }

    private static List<TranscriptTimingSegment> GroupWordsIntoSegments(List<TranscriptTimingSegment> words)
    {
        var segments = new List<TranscriptTimingSegment>();
        var buffer = new List<TranscriptTimingSegment>();

        void Flush()
        {
            if (buffer.Count == 0)
            {
                return;
            }

            var start = buffer[0].StartSec;
            var end = buffer.Max(w => w.EndSec);
            var text = string.Join(" ", buffer.Select(w => w.Text).Where(t => !string.IsNullOrWhiteSpace(t))).Trim();
            var confs = buffer.Where(w => w.Confidence.HasValue).Select(w => w.Confidence!.Value).ToList();
            double? avgConf = confs.Count > 0 ? confs.Average() : null;
            segments.Add(new TranscriptTimingSegment(start, end, text, avgConf));
            buffer.Clear();
        }

        foreach (var word in words)
        {
            if (buffer.Count > 0)
            {
                var prevEnd = buffer[^1].EndSec;
                var gap = word.StartSec - prevEnd;
                var prevText = buffer[^1].Text;
                var endsSentence = prevText.EndsWith('.') || prevText.EndsWith('?') || prevText.EndsWith('!');

                if (gap >= 1.5 || endsSentence || buffer.Count >= 18)
                {
                    Flush();
                }
            }

            buffer.Add(word);
        }

        Flush();
        return segments;
    }

    private static List<TranscriptTimingSegment> ParseWebVtt(string vttText)
    {
        if (string.IsNullOrWhiteSpace(vttText))
        {
            return [];
        }

        var lines = vttText.Replace("\r\n", "\n", StringComparison.Ordinal).Split('\n');
        var segments = new List<TranscriptTimingSegment>();

        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i].Trim();
            var arrowIdx = line.IndexOf("-->", StringComparison.Ordinal);
            if (arrowIdx <= 0)
            {
                continue;
            }

            var leftToken = line[..arrowIdx].Trim();
            var rightPart = line[(arrowIdx + 3)..].Trim();
            var rightToken = rightPart.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? string.Empty;

            if (!TryParseVttTimestamp(leftToken, out var startSec) || !TryParseVttTimestamp(rightToken, out var endSec))
            {
                continue;
            }

            if (startSec > MaxReasonableAudioDurationSeconds)
            {
                continue;
            }

            if (endSec < startSec)
            {
                endSec = startSec;
            }

            endSec = Math.Min(endSec, MaxReasonableAudioDurationSeconds);

            var textLines = new List<string>();
            while (i + 1 < lines.Length && !string.IsNullOrWhiteSpace(lines[i + 1]))
            {
                var nextTrimmed = lines[i + 1].Trim();
                if (nextTrimmed.Contains("-->", StringComparison.Ordinal))
                {
                    break;
                }

                // Compact SRT cue without a blank line: numeric cue index immediately preceding a timestamp line.
                if (i + 2 < lines.Length
                    && int.TryParse(nextTrimmed, NumberStyles.None, CultureInfo.InvariantCulture, out _)
                    && lines[i + 2].Contains("-->", StringComparison.Ordinal))
                {
                    break;
                }

                i++;
                textLines.Add(nextTrimmed);
            }

            var cueText = string.Join(" ", textLines).Trim();
            segments.Add(new TranscriptTimingSegment(startSec, endSec, cueText));
        }

        return segments
            .OrderBy(s => s.StartSec)
            .ThenBy(s => s.EndSec)
            .ToList();
    }

    private static bool TryParseVttTimestamp(string token, out double seconds)
    {
        seconds = 0;
        if (string.IsNullOrWhiteSpace(token))
        {
            return false;
        }

        var normalized = token.Trim().Replace(',', '.');
        var parts = normalized.Split(':');
        if (parts.Length is not (2 or 3))
        {
            return false;
        }

        if (parts.Length == 2)
        {
            if (int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var mins)
                && double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var secs)
                && mins >= 0 && secs >= 0 && double.IsFinite(secs))
            {
                seconds = mins * 60.0 + secs;
                return true;
            }

            return false;
        }

        if (int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var hours)
            && int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var m)
            && double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out var s)
            && hours >= 0 && m >= 0 && s >= 0 && double.IsFinite(s))
        {
            seconds = hours * 3600.0 + m * 60.0 + s;
            return true;
        }

        return false;
    }

    private static bool TryExtractTimeRange(JsonElement item, out double startSec, out double endSec)
    {
        startSec = 0;
        endSec = 0;

        var hasStart = TryReadFiniteDouble(item, "start", out startSec)
            || TryReadFiniteDouble(item, "startSec", out startSec)
            || TryReadFiniteDouble(item, "start_sec", out startSec)
            || TryReadFiniteDouble(item, "start_time", out startSec)
            || TryReadFiniteDouble(item, "from", out startSec);

        var hasEnd = TryReadFiniteDouble(item, "end", out endSec)
            || TryReadFiniteDouble(item, "endSec", out endSec)
            || TryReadFiniteDouble(item, "end_sec", out endSec)
            || TryReadFiniteDouble(item, "end_time", out endSec)
            || TryReadFiniteDouble(item, "to", out endSec);

        if ((!hasStart || !hasEnd)
            && item.TryGetProperty("timestamp", out var tsEl)
            && tsEl.ValueKind == JsonValueKind.Array
            && tsEl.GetArrayLength() >= 2)
        {
            var e0 = tsEl[0];
            var e1 = tsEl[1];
            if (!hasStart && e0.ValueKind == JsonValueKind.Number && e0.TryGetDouble(out var s0) && double.IsFinite(s0))
            {
                startSec = s0;
                hasStart = true;
            }

            if (!hasEnd && e1.ValueKind == JsonValueKind.Number && e1.TryGetDouble(out var s1) && double.IsFinite(s1))
            {
                endSec = s1;
                hasEnd = true;
            }
        }

        if (!hasStart)
        {
            return false;
        }

        if (!hasEnd)
        {
            endSec = startSec;
        }

        if (startSec < 0)
        {
            startSec = 0;
        }

        if (endSec < startSec)
        {
            endSec = startSec;
        }

        if (startSec > MaxReasonableAudioDurationSeconds)
        {
            return false;
        }

        endSec = Math.Min(endSec, MaxReasonableAudioDurationSeconds);
        return true;
    }

    private static double? TryComputeSegmentConfidence(JsonElement item)
    {
        if (TryReadFiniteDouble(item, "confidence", out var directConf)
            || TryReadFiniteDouble(item, "probability", out directConf))
        {
            return Math.Clamp(directConf, 0.0, 1.0);
        }

        var hasLogprob = TryReadFiniteDouble(item, "avg_logprob", out var avgLogprob);
        var hasNoSpeech = TryReadFiniteDouble(item, "no_speech_prob", out var noSpeechProb);
        if (!hasLogprob && !hasNoSpeech)
        {
            return null;
        }

        var effLogprob = hasLogprob ? Math.Clamp(avgLogprob, -50.0, 0.0) : -0.20;
        var effNoSpeech = hasNoSpeech ? Math.Clamp(noSpeechProb, 0.0, 1.0) : 0.0;
        var computed = Math.Exp(effLogprob) * (1.0 - effNoSpeech);
        return double.IsFinite(computed) ? Math.Clamp(computed, 0.0, 1.0) : 0.0;
    }

    private static (double AudioDurationSec, double QuestionWindowSpanSec) ResolveDurations(
        SubmissionTimelineInput input,
        List<TranscriptTimingSegment> segments)
    {
        var maxSegmentEnd = segments.Count > 0
            ? Math.Min(segments.Max(s => s.EndSec), MaxReasonableAudioDurationSeconds)
            : 0.0;
        var timeSpent = input.Submission.TimeSpentSeconds > 0
            ? Math.Min((double)input.Submission.TimeSpentSeconds, MaxReasonableAudioDurationSeconds)
            : 0.0;

        // Độ dài thực tế của tệp audio ưu tiên maxSegmentEnd từ Whisper (nếu có); chỉ fallback sang timeSpent khi thiếu timestamps.
        var audioDuration = maxSegmentEnd > 0.0 ? maxSegmentEnd : timeSpent;
        var questionWindowSpan = Math.Max(audioDuration, timeSpent);

        if (input.IsSharedMasterAudio)
        {
            var startUtc = AsUtc(input.Ticket.ExamStartedAt ?? input.Ticket.CheckedInAt);
            var endUtc = input.Ticket.SubmittedAt.HasValue
                ? AsUtc(input.Ticket.SubmittedAt.Value)
                : AsUtc(input.Submission.SubmittedAt);

            var span = (endUtc - startUtc).TotalSeconds;
            if (double.IsFinite(span) && span > 0)
            {
                var clampedSpan = Math.Min(span, MaxReasonableAudioDurationSeconds);
                audioDuration = Math.Max(audioDuration, clampedSpan);
                questionWindowSpan = Math.Max(questionWindowSpan, clampedSpan);
            }
        }

        return (
            Math.Round(Math.Max(0.0, audioDuration), 2, MidpointRounding.AwayFromZero),
            Math.Round(Math.Max(0.0, questionWindowSpan), 2, MidpointRounding.AwayFromZero));
    }

    private static void AppendRubricMatchMarkers(
        List<EvidenceTimelineMarkerDto> markers,
        List<TranscriptTimingSegment> segments,
        AiEvaluation? eval,
        double durationSec)
    {
        if (eval?.Details is null || eval.Details.Count == 0)
        {
            return;
        }

        var preparedSegments = segments
            .Select(s => new PreparedSegment(
                s,
                NormalizeForSearch(s.Text),
                ExtractMeaningfulTokens(s.Text)))
            .ToList();

        foreach (var detail in eval.Details)
        {
            var criterionName = !string.IsNullOrWhiteSpace(detail.Criterion?.CriterionName)
                ? detail.Criterion!.CriterionName.Trim()
                : "Tiêu chí đánh giá";

            var explicitQuote = ExtractEvidenceQuote(detail);
            var match = FindBestSegmentForCriterion(preparedSegments, explicitQuote, detail.Comment, criterionName, detail.Score);
            if (match is null)
            {
                continue;
            }

            var startSec = ClampSec(match.StartSec, durationSec);
            var endSec = ClampSec(Math.Max(match.EndSec, startSec), durationSec);
            var quote = !string.IsNullOrWhiteSpace(match.MatchedText)
                ? TrimQuote(match.MatchedText)
                : (!string.IsNullOrWhiteSpace(explicitQuote) ? TrimQuote(explicitQuote) : null);

            markers.Add(new EvidenceTimelineMarkerDto
            {
                StartSec = startSec,
                EndSec = endSec,
                Kind = EvidenceTimelineMarkerKind.RubricMatch,
                Label = $"Khớp tiêu chí: {criterionName}",
                CriterionId = detail.CriterionId,
                CriterionName = criterionName,
                Severity = "info",
                Quote = quote
            });
        }
    }

    private static string? ExtractEvidenceQuote(AiEvaluationDetail detail)
    {
        // Tương thích mượt với Phase 1 khi thuộc tính EvidenceQuote được bổ sung lên AiEvaluationDetail.
        if (DetailEvidenceQuoteProperty is not null
            && DetailEvidenceQuoteProperty.GetValue(detail) is string propQuote
            && !string.IsNullOrWhiteSpace(propQuote))
        {
            return propQuote.Trim();
        }

        var comment = detail.Comment?.Trim();
        if (string.IsNullOrWhiteSpace(comment))
        {
            return null;
        }

        if (comment.StartsWith('{') && comment.EndsWith('}'))
        {
            try
            {
                using var doc = JsonDocument.Parse(comment);
                if (doc.RootElement.ValueKind == JsonValueKind.Object)
                {
                    var fromJson = TryReadStringProperty(doc.RootElement, "evidenceQuote")
                        ?? TryReadStringProperty(doc.RootElement, "evidence_quote")
                        ?? TryReadStringProperty(doc.RootElement, "evidence")
                        ?? TryReadStringProperty(doc.RootElement, "quote");
                    if (!string.IsNullOrWhiteSpace(fromJson))
                    {
                        return fromJson.Trim();
                    }
                }
            }
            catch (JsonException)
            {
                // Comment là text thường, tiếp tục trích xuất bằng regex.
            }
        }

        var prefixed = EvidencePrefixRegex().Match(comment);
        if (prefixed.Success)
        {
            var extracted = ExtractPrefixedQuoteValue(prefixed.Groups["quote"].Value);
            if (extracted.Length >= 6)
            {
                return extracted;
            }
        }

        var quotedMatches = QuotedSnippetRegex().Matches(comment);
        string? longestQuote = null;
        foreach (Match m in quotedMatches)
        {
            var candidate = m.Groups["text"].Value.Trim();
            if (candidate.Length >= 8 && (longestQuote is null || candidate.Length > longestQuote.Length))
            {
                longestQuote = candidate;
            }
        }

        return longestQuote;
    }

    private static string ExtractPrefixedQuoteValue(string rawValue)
    {
        var trimmed = rawValue.Trim();
        if (trimmed.Length == 0)
        {
            return string.Empty;
        }

        var firstChar = trimmed[0];
        if (firstChar is '"' or '“')
        {
            var closeIdx = trimmed.IndexOfAny(['"', '”'], 1);
            if (closeIdx > 0)
            {
                return trimmed[1..closeIdx].Trim();
            }
        }
        else if (firstChar == '\'')
        {
            var closeIdx = trimmed.IndexOf('\'', 1);
            if (closeIdx > 0)
            {
                return trimmed[1..closeIdx].Trim();
            }
        }

        return trimmed.Trim('"', '“', '”', '\'', ' ');
    }

    private sealed record PreparedSegment(
        TranscriptTimingSegment Segment,
        string NormalizedText,
        HashSet<string> Tokens);

    private sealed record SegmentMatchResult(
        double StartSec,
        double EndSec,
        string MatchedText,
        double Score);

    private static SegmentMatchResult? FindBestSegmentForCriterion(
        List<PreparedSegment> segments,
        string? explicitQuote,
        string? comment,
        string criterionName,
        decimal criterionScore)
    {
        // 1. Ưu tiên tuyệt đối đối chiếu bằng EvidenceQuote nếu có
        if (!string.IsNullOrWhiteSpace(explicitQuote))
        {
            var normalizedQuote = NormalizeForSearch(explicitQuote);
            var quoteTokens = ExtractMeaningfulTokens(explicitQuote);
            SegmentMatchResult? bestQuoteMatch = null;

            for (var i = 0; i < segments.Count; i++)
            {
                // Xét đơn segment và cửa sổ 2 segment liên tiếp (trường hợp câu nói bị ngắt ngang giữa 2 segment Whisper)
                for (var window = 1; window <= 2 && i + window <= segments.Count; window++)
                {
                    var windowText = window == 1
                        ? segments[i].Segment.Text
                        : $"{segments[i].Segment.Text} {segments[i + 1].Segment.Text}".Trim();
                    var windowNorm = window == 1
                        ? segments[i].NormalizedText
                        : $"{segments[i].NormalizedText} {segments[i + 1].NormalizedText}".Trim();

                    if (string.IsNullOrWhiteSpace(windowNorm))
                    {
                        continue;
                    }

                    double score;
                    if (!string.IsNullOrWhiteSpace(normalizedQuote)
                        && normalizedQuote.Length >= 6
                        && windowNorm.Contains(normalizedQuote, StringComparison.Ordinal))
                    {
                        score = window == 1 ? 1.0 : 0.96;
                    }
                    else
                    {
                        var windowTokens = window == 1
                            ? segments[i].Tokens
                            : UnionTokens(segments[i].Tokens, segments[i + 1].Tokens);
                        var tokenRecall = ComputeTokenRecall(quoteTokens, windowTokens);
                        var trigramDice = ComputeTrigramDice(normalizedQuote, windowNorm);
                        score = Math.Max(tokenRecall, trigramDice) - (window == 2 ? 0.04 : 0.0);
                    }

                    if (score >= 0.35 && (bestQuoteMatch is null || score > bestQuoteMatch.Score))
                    {
                        var endSec = segments[i + window - 1].Segment.EndSec;
                        var matchedSnippet = !string.IsNullOrWhiteSpace(explicitQuote)
                            && windowNorm.Contains(normalizedQuote, StringComparison.Ordinal)
                            ? explicitQuote
                            : windowText;
                        bestQuoteMatch = new SegmentMatchResult(
                            segments[i].Segment.StartSec,
                            endSec,
                            matchedSnippet,
                            score);
                    }
                }
            }

            if (bestQuoteMatch is not null)
            {
                return bestQuoteMatch;
            }
        }

        // 2. Fallback mượt cho develop hiện tại (chưa có EvidenceQuote): đối chiếu từ khóa từ Comment + CriterionName
        if (criterionScore <= 0m)
        {
            return null;
        }

        var keywordSource = $"{criterionName} {comment}".Trim();
        var criterionTokens = ExtractMeaningfulTokens(keywordSource);
        if (criterionTokens.Count == 0)
        {
            return null;
        }

        SegmentMatchResult? bestFallback = null;
        foreach (var seg in segments)
        {
            if (seg.Tokens.Count == 0)
            {
                continue;
            }

            var matchedCount = 0;
            var hasStrongDomainToken = false;
            foreach (var token in criterionTokens)
            {
                if (seg.Tokens.Contains(token))
                {
                    matchedCount++;
                    if (token.Length >= 5)
                    {
                        hasStrongDomainToken = true;
                    }
                }
            }

            if (matchedCount == 0)
            {
                continue;
            }

            var ratio = (double)matchedCount / criterionTokens.Count;
            var isQualifying = matchedCount >= 2 || (hasStrongDomainToken && ratio >= 0.25);
            if (!isQualifying)
            {
                continue;
            }

            var score = matchedCount * 0.35 + ratio;
            if (bestFallback is null || score > bestFallback.Score)
            {
                bestFallback = new SegmentMatchResult(
                    seg.Segment.StartSec,
                    seg.Segment.EndSec,
                    seg.Segment.Text,
                    score);
            }
        }

        return bestFallback;
    }

    private static void AppendSilenceGapMarkers(
        List<EvidenceTimelineMarkerDto> markers,
        List<TranscriptTimingSegment> gapItems,
        double durationSec,
        bool allowTrailingSilence)
    {
        if (gapItems.Count == 0)
        {
            return;
        }

        // Khoảng lặng kéo dài trước khi thí sinh bắt đầu nói
        var firstStart = gapItems[0].StartSec;
        if (firstStart >= SilenceGapThresholdSeconds)
        {
            var clampedEnd = ClampSec(firstStart, durationSec);
            markers.Add(new EvidenceTimelineMarkerDto
            {
                StartSec = 0.0,
                EndSec = clampedEnd,
                Kind = EvidenceTimelineMarkerKind.SilenceGap,
                Label = $"Khoảng lặng đầu bài ({clampedEnd:0.#}s)",
                Severity = clampedEnd >= HighSeveritySilenceSeconds ? AntiCheatSeverity.High : AntiCheatSeverity.Medium
            });
        }

        var runningMaxEnd = gapItems[0].EndSec;
        for (var i = 1; i < gapItems.Count; i++)
        {
            var next = gapItems[i];
            var gap = next.StartSec - runningMaxEnd;
            if (gap >= SilenceGapThresholdSeconds)
            {
                var startSec = ClampSec(runningMaxEnd, durationSec);
                var endSec = ClampSec(next.StartSec, durationSec);
                var actualGap = Math.Round(Math.Max(0.0, endSec - startSec), 1, MidpointRounding.AwayFromZero);
                if (actualGap >= SilenceGapThresholdSeconds)
                {
                    markers.Add(new EvidenceTimelineMarkerDto
                    {
                        StartSec = startSec,
                        EndSec = endSec,
                        Kind = EvidenceTimelineMarkerKind.SilenceGap,
                        Label = $"Khoảng lặng kéo dài ({actualGap:0.#}s)",
                        Severity = actualGap >= HighSeveritySilenceSeconds ? AntiCheatSeverity.High : AntiCheatSeverity.Medium
                    });
                }
            }

            if (next.EndSec > runningMaxEnd)
            {
                runningMaxEnd = next.EndSec;
            }
        }

        if (allowTrailingSilence && durationSec - runningMaxEnd >= SilenceGapThresholdSeconds)
        {
            var startSec = ClampSec(runningMaxEnd, durationSec);
            var endSec = ClampSec(durationSec, durationSec);
            var actualGap = Math.Round(Math.Max(0.0, endSec - startSec), 1, MidpointRounding.AwayFromZero);
            if (actualGap >= SilenceGapThresholdSeconds)
            {
                markers.Add(new EvidenceTimelineMarkerDto
                {
                    StartSec = startSec,
                    EndSec = endSec,
                    Kind = EvidenceTimelineMarkerKind.SilenceGap,
                    Label = $"Khoảng lặng cuối bài ({actualGap:0.#}s)",
                    Severity = actualGap >= HighSeveritySilenceSeconds ? AntiCheatSeverity.High : AntiCheatSeverity.Medium
                });
            }
        }
    }

    private static void AppendSuspiciousMarkers(
        List<EvidenceTimelineMarkerDto> markers,
        List<TranscriptTimingSegment> segments,
        ExamQuestionSubmission submission,
        AiEvaluation? eval,
        double durationSec)
    {
        if (AuditEvidenceItemBuilder.IsLegacyBlank(submission)) return;

        var hasExplicitSuspiciousReason = !string.IsNullOrWhiteSpace(submission.SuspiciousReason);
        var lowConfSegments = segments
            .Where(s => s.Confidence.HasValue && s.Confidence.Value < LowConfidenceThreshold)
            .ToList();

        if (lowConfSegments.Count > 0)
        {
            var merged = new List<(double Start, double End, double MinConf, string Text)>();
            foreach (var seg in lowConfSegments)
            {
                if (merged.Count > 0 && seg.StartSec - merged[^1].End <= 2.0)
                {
                    var last = merged[^1];
                    merged[^1] = (
                        last.Start,
                        Math.Max(last.End, seg.EndSec),
                        Math.Min(last.MinConf, seg.Confidence!.Value),
                        string.IsNullOrWhiteSpace(last.Text) ? seg.Text : $"{last.Text} {seg.Text}".Trim());
                }
                else
                {
                    merged.Add((seg.StartSec, seg.EndSec, seg.Confidence!.Value, seg.Text));
                }
            }

            foreach (var region in merged.Take(MaxSuspiciousSegmentMarkers))
            {
                var pct = (int)Math.Round(region.MinConf * 100.0, MidpointRounding.AwayFromZero);
                markers.Add(new EvidenceTimelineMarkerDto
                {
                    StartSec = ClampSec(region.Start, durationSec),
                    EndSec = ClampSec(Math.Max(region.End, region.Start), durationSec),
                    Kind = EvidenceTimelineMarkerKind.Suspicious,
                    Label = $"Độ tin cậy nhận dạng thấp ({pct}%)",
                    Severity = submission.IsSuspicious ? AntiCheatSeverity.High : AntiCheatSeverity.Medium,
                    Quote = TrimQuote(region.Text)
                });
            }

            if (hasExplicitSuspiciousReason)
            {
                var anchor = segments[0];
                var anchorStart = ClampSec(anchor.StartSec, durationSec);
                var anchorEnd = ClampSec(Math.Min(durationSec, Math.Max(anchor.EndSec, anchorStart + 3.0)), durationSec);

                markers.Add(new EvidenceTimelineMarkerDto
                {
                    StartSec = anchorStart,
                    EndSec = anchorEnd,
                    Kind = EvidenceTimelineMarkerKind.Suspicious,
                    Label = TrimLabel(submission.SuspiciousReason!),
                    Severity = AntiCheatSeverity.High,
                    Quote = TrimQuote(anchor.Text)
                });
            }

            return;
        }

        var isLowEvalConfidence = eval?.ConfidenceScore is < 0.70m;
        if (!submission.IsSuspicious && !hasExplicitSuspiciousReason && !isLowEvalConfidence)
        {
            return;
        }

        var fallbackAnchor = segments[0];
        var fallbackStart = ClampSec(fallbackAnchor.StartSec, durationSec);
        var fallbackEnd = ClampSec(Math.Min(durationSec, Math.Max(fallbackAnchor.EndSec, fallbackStart + 3.0)), durationSec);

        var reason = hasExplicitSuspiciousReason
            ? TrimLabel(submission.SuspiciousReason!)
            : isLowEvalConfidence
                ? $"Độ tin cậy AI thấp ({(int)Math.Round(eval!.ConfidenceScore!.Value * 100m, MidpointRounding.AwayFromZero)}%)"
                : "Bài nộp bị AI đánh dấu cần rà soát kỹ";

        markers.Add(new EvidenceTimelineMarkerDto
        {
            StartSec = fallbackStart,
            EndSec = fallbackEnd,
            Kind = EvidenceTimelineMarkerKind.Suspicious,
            Label = reason,
            Severity = (submission.IsSuspicious || hasExplicitSuspiciousReason) ? AntiCheatSeverity.High : AntiCheatSeverity.Medium,
            Quote = TrimQuote(fallbackAnchor.Text)
        });
    }

    private static void AppendAntiCheatMarkers(
        List<EvidenceTimelineMarkerDto> markers,
        SubmissionTimelineInput input,
        double durationSec,
        double questionWindowSpanSec)
    {
        var logs = input.AntiCheatLogs!
            .Where(l => l is not null && l.TicketId == input.Ticket.Id)
            .OrderBy(l => l.OccurredAt)
            .ToList();

        if (logs.Count == 0)
        {
            return;
        }

        var examStartUtc = input.Ticket.ExamStartedAt.HasValue
            ? AsUtc(input.Ticket.ExamStartedAt.Value)
            : AsUtc(input.Ticket.CheckedInAt);

        DateTime windowStartUtc;
        DateTime windowEndUtc;
        DateTime recordingStartUtc;
        var allowTrailingDrift = input.IsSharedMasterAudio || !HasLaterSubmission(input);

        if (input.IsSharedMasterAudio)
        {
            windowStartUtc = examStartUtc;
            var rawEnd = input.Ticket.SubmittedAt.HasValue
                ? AsUtc(input.Ticket.SubmittedAt.Value)
                : AsUtc(input.Submission.SubmittedAt);
            windowEndUtc = rawEnd > windowStartUtc ? rawEnd : windowStartUtc.AddSeconds(durationSec);
            recordingStartUtc = windowStartUtc;
        }
        else
        {
            windowEndUtc = AsUtc(input.Submission.SubmittedAt);
            var windowSpanSec = Math.Max(durationSec, questionWindowSpanSec);
            windowStartUtc = windowEndUtc.AddSeconds(-windowSpanSec);
            recordingStartUtc = windowEndUtc.AddSeconds(-durationSec);

            if (input.PreviousSubmissionSubmittedAtUtc.HasValue)
            {
                var prevUtc = AsUtc(input.PreviousSubmissionSubmittedAtUtc.Value);
                if (prevUtc > windowStartUtc && prevUtc < windowEndUtc)
                {
                    windowStartUtc = prevUtc;
                }
            }
            else if (input.IsFirstOralSubmission && examStartUtc > windowStartUtc && examStartUtc <= windowEndUtc)
            {
                windowStartUtc = examStartUtc;
            }
        }

        foreach (var log in logs)
        {
            var occurredUtc = AsUtc(log.OccurredAt);
            var isCheckInCameraEvent = string.Equals(
                log.EventType,
                AntiCheatEventType.CameraUnavailableAtCheckIn,
                StringComparison.OrdinalIgnoreCase);

            double relativeSec;
            var notePrefix = string.Empty;

            if (isCheckInCameraEvent
                && (input.IsSharedMasterAudio || input.IsFirstOralSubmission)
                && occurredUtc >= examStartUtc.AddMinutes(-MaxCheckInLeadMinutes)
                && occurredUtc <= examStartUtc.AddSeconds(MaxSubmissionClockDriftSeconds))
            {
                relativeSec = 0.0;
                notePrefix = "Lúc điểm danh · ";
            }
            else
            {
                var afterStart = input.PreviousSubmissionSubmittedAtUtc.HasValue && !input.IsSharedMasterAudio
                    ? occurredUtc > windowStartUtc
                    : occurredUtc >= windowStartUtc;

                // Chỉ cho phép dung sai trễ +5s ở bài nộp cuối cùng (hoặc Master Audio); các bài trung gian khóa cứng <= windowEndUtc để tránh trùng log giữa 2 câu liên tiếp.
                var upperBoundUtc = allowTrailingDrift
                    ? windowEndUtc.AddSeconds(MaxSubmissionClockDriftSeconds)
                    : windowEndUtc;
                var beforeEnd = occurredUtc <= upperBoundUtc;
                if (!afterStart || !beforeEnd)
                {
                    continue;
                }

                if (occurredUtc < recordingStartUtc)
                {
                    relativeSec = 0.0;
                    notePrefix = "Trước ghi âm · ";
                }
                else
                {
                    relativeSec = (occurredUtc - recordingStartUtc).TotalSeconds;
                }
            }

            var startSec = ClampSec(relativeSec, durationSec);
            var endSec = ClampSec(Math.Min(durationSec, startSec + AntiCheatMarkerDefaultSpanSeconds), durationSec);
            var eventLabel = FormatAntiCheatLabel(log, notePrefix);

            markers.Add(new EvidenceTimelineMarkerDto
            {
                StartSec = startSec,
                EndSec = endSec,
                Kind = EvidenceTimelineMarkerKind.AntiCheat,
                Label = eventLabel,
                Severity = NormalizeSeverity(log.Severity),
                EventType = log.EventType
            });
        }
    }

    private static bool HasLaterSubmission(SubmissionTimelineInput input)
    {
        if (!input.NextSubmissionSubmittedAtUtc.HasValue)
        {
            return false;
        }

        return AsUtc(input.NextSubmissionSubmittedAtUtc.Value) > AsUtc(input.Submission.SubmittedAt);
    }

    private static string FormatAntiCheatLabel(ExamAntiCheatLog log, string notePrefix)
    {
        var baseLabel = AntiCheatEventLabels.TryGetValue(log.EventType ?? string.Empty, out var mapped)
            ? mapped
            : (string.IsNullOrWhiteSpace(log.EventType) ? "Cảnh báo chống gian lận" : log.EventType.Trim());

        var suffix = log.ViolationCount > 1 ? $" (lần #{log.ViolationCount})" : string.Empty;
        return $"{notePrefix}{baseLabel}{suffix}";
    }

    private static string NormalizeSeverity(string? severity)
    {
        if (string.IsNullOrWhiteSpace(severity))
        {
            return AntiCheatSeverity.High;
        }

        var normalized = severity.Trim().ToLowerInvariant();
        return normalized is AntiCheatSeverity.Low or AntiCheatSeverity.Medium or AntiCheatSeverity.High or AntiCheatSeverity.Critical
            ? normalized
            : AntiCheatSeverity.High;
    }

    private static int GetKindSortOrder(string kind) => kind switch
    {
        EvidenceTimelineMarkerKind.AntiCheat => 0,
        EvidenceTimelineMarkerKind.Suspicious => 1,
        EvidenceTimelineMarkerKind.SilenceGap => 2,
        EvidenceTimelineMarkerKind.RubricMatch => 3,
        _ => 4
    };

    private static double ClampSec(double value, double durationSec)
    {
        if (!double.IsFinite(value) || value < 0.0)
        {
            return 0.0;
        }

        var ceiling = double.IsFinite(durationSec) && durationSec > 0.0 ? durationSec : 0.0;
        var clamped = Math.Clamp(value, 0.0, ceiling);
        return Math.Round(clamped, 2, MidpointRounding.AwayFromZero);
    }

    private static DateTime AsUtc(DateTime value) =>
        value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };

    private static string? TrimQuote(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var normalized = WhitespaceRegex().Replace(text.Trim(), " ");
        return normalized.Length <= 220 ? normalized : $"{normalized[..217].TrimEnd()}…";
    }

    private static string TrimLabel(string text)
    {
        var normalized = WhitespaceRegex().Replace(text.Trim(), " ");
        return normalized.Length <= 140 ? normalized : $"{normalized[..137].TrimEnd()}…";
    }

    private static string NormalizeForSearch(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var decomposed = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        var prevWasSpace = true;

        foreach (var ch in decomposed)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (category == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            var mapped = ch switch
            {
                'đ' or 'Đ' => 'd',
                _ => char.ToLowerInvariant(ch)
            };

            if (char.IsLetterOrDigit(mapped))
            {
                sb.Append(mapped);
                prevWasSpace = false;
            }
            else if (!prevWasSpace)
            {
                sb.Append(' ');
                prevWasSpace = true;
            }
        }

        return sb.ToString().Trim();
    }

    private static HashSet<string> ExtractMeaningfulTokens(string? text)
    {
        var normalized = NormalizeForSearch(text);
        var tokens = new HashSet<string>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(normalized))
        {
            return tokens;
        }

        foreach (var raw in normalized.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            if (raw.Length < 2 || StopWords.Contains(raw))
            {
                continue;
            }

            tokens.Add(raw);
        }

        return tokens;
    }

    private static HashSet<string> UnionTokens(HashSet<string> first, HashSet<string> second)
    {
        var union = new HashSet<string>(first, StringComparer.Ordinal);
        union.UnionWith(second);
        return union;
    }

    private static double ComputeTokenRecall(HashSet<string> needleTokens, HashSet<string> haystackTokens)
    {
        if (needleTokens.Count == 0 || haystackTokens.Count == 0)
        {
            return 0.0;
        }

        var hits = 0;
        foreach (var token in needleTokens)
        {
            if (haystackTokens.Contains(token))
            {
                hits++;
            }
        }

        return (double)hits / needleTokens.Count;
    }

    private static double ComputeTrigramDice(string a, string b)
    {
        if (a.Length < 3 || b.Length < 3)
        {
            return 0.0;
        }

        var setA = BuildTrigrams(a);
        var setB = BuildTrigrams(b);
        if (setA.Count == 0 || setB.Count == 0)
        {
            return 0.0;
        }

        var intersection = 0;
        foreach (var g in setA)
        {
            if (setB.Contains(g))
            {
                intersection++;
            }
        }

        return (2.0 * intersection) / (setA.Count + setB.Count);
    }

    private static HashSet<string> BuildTrigrams(string s)
    {
        var trigrams = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i <= s.Length - 3; i++)
        {
            trigrams.Add(s.Substring(i, 3));
        }

        return trigrams;
    }

    private static bool TryGetArrayProperty(JsonElement obj, string name, out JsonElement arrayElement)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, name, StringComparison.OrdinalIgnoreCase)
                && prop.Value.ValueKind == JsonValueKind.Array)
            {
                arrayElement = prop.Value;
                return true;
            }
        }

        arrayElement = default;
        return false;
    }

    private static string? TryReadStringProperty(JsonElement obj, string name)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, name, StringComparison.OrdinalIgnoreCase)
                && prop.Value.ValueKind == JsonValueKind.String)
            {
                return prop.Value.GetString();
            }
        }

        return null;
    }

    private static bool TryReadFiniteDouble(JsonElement obj, string name, out double value)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (!string.Equals(prop.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (prop.Value.ValueKind == JsonValueKind.Number
                && prop.Value.TryGetDouble(out var parsed)
                && double.IsFinite(parsed))
            {
                value = parsed;
                return true;
            }

            if (prop.Value.ValueKind == JsonValueKind.String
                && double.TryParse(prop.Value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var strParsed)
                && double.IsFinite(strParsed))
            {
                value = strParsed;
                return true;
            }
        }

        value = 0;
        return false;
    }

    [GeneratedRegex(@"(?:\[EVIDENCE\]|EvidenceQuote|Evidence|Bằng chứng|Trích dẫn)\s*:\s*(?<quote>[^\r\n]+)", RegexOptions.IgnoreCase)]
    private static partial Regex EvidencePrefixRegex();

    [GeneratedRegex(@"[""“](?<text>[^""”]{8,260})[""”]")]
    private static partial Regex QuotedSnippetRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex WhitespaceRegex();
}
