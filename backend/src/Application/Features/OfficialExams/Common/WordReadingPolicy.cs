using System;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>Content only. The lecturer assesses pronunciation from the last take.</summary>
public sealed record WordReadingResult(decimal? ContentScore, string Feedback);

public static partial class WordReadingPolicy
{
    public static (bool RequiresReview, string Feedback) EvaluateAutoApproval(
        WordReadingResult reading,
        ItemGroupRule? clozeGroupRule,
        PronunciationAssessmentSnapshot? pronunciationSnapshot,
        string? pronunciationServiceErrorReason,
        string wordTarget)
    {
        var matchedWord = FindTargetPronunciationWord(pronunciationSnapshot, wordTarget);
        if (matchedWord?.SuspectedMissingEnding == true)
        {
            var missingEndingHint = reading.Feedback.Contains("âm cuối", StringComparison.OrdinalIgnoreCase)
                ? reading.Feedback
                : $"Phát hiện nghi thiếu âm cuối (-s/-es/-ed) cho từ '{wordTarget}'. {reading.Feedback}";
            return (true, missingEndingHint);
        }

        if (clozeGroupRule?.AutoApproveClearMatches == true
            && reading.ContentScore == 10m
            && pronunciationSnapshot is not null
            && string.IsNullOrWhiteSpace(pronunciationServiceErrorReason)
            && matchedWord is not null
            && !matchedWord.SuspectedMissingEnding
            && !string.Equals(matchedWord.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(matchedWord.ErrorType, "Mispronunciation", StringComparison.OrdinalIgnoreCase))
        {
            var threshold = clozeGroupRule.FullCreditAccuracyThreshold ?? 70;
            if (matchedWord.AccuracyScore >= threshold)
            {
                return (
                    false,
                    $"Đọc đúng từ và phát âm đạt ngưỡng tự duyệt ({matchedWord.AccuracyScore:0}/100 ≥ {threshold}).");
            }
        }

        return (true, reading.Feedback);
    }
    private static readonly string[] Units = ["zero", "one", "two", "three", "four", "five", "six", "seven",
        "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
        "seventeen", "eighteen", "nineteen"];
    private static readonly string[] Tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty",
        "seventy", "eighty", "ninety"];

    [GeneratedRegex(@"[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)*", RegexOptions.CultureInvariant)]
    private static partial Regex Tokens();

    private static string[] Split(string value) => Tokens()
        .Matches(value.Normalize().Replace('’', '\'').ToLowerInvariant())
        .Select(m => m.Value).ToArray();

    public static WordReadingResult Evaluate(string word, int order, string? transcript, decimal? confidence) =>
        Evaluate(word, order, transcript, confidence, clozeGroupRule: null, pronunciationSnapshot: null);

    public static WordReadingResult Evaluate(
        string word,
        int order,
        string? transcript,
        decimal? confidence,
        ItemGroupRule? clozeGroupRule,
        PronunciationAssessmentSnapshot? pronunciationSnapshot = null)
    {
        var target = Split(word);
        if (target.Length == 0 || word.Trim().Any(char.IsWhiteSpace))
            return new(null, "Cần kiểm tra từ trong đề trước khi chấm.");
        if (string.IsNullOrWhiteSpace(transcript) || confidence is < 0.70m)
            return new(null, "Chưa đủ dữ liệu nhận dạng. Giảng viên cần nghe bản thu và xác nhận điểm.");

        var tokens = Split(transcript).Where(t => target.Contains(t) || t is not ("uh" or "um" or "uhm" or "erm" or "umm")).ToArray();
        if (tokens.Length == 0)
            return new(null, "Không nhận diện được từ. Giảng viên cần kiểm tra bản thu.");

        var start = 0;
        if (tokens.Length > target.Length && order > 0)
        {
            if (tokens[0] == order.ToString(CultureInfo.InvariantCulture))
                start = 1;
            else if (order < 20 && tokens[0] == Units[order])
                start = 1;
            else if (order is >= 20 and < 100 && tokens[0] == Tens[order / 10])
            {
                if (order % 10 == 0) start = 1;
                else if (tokens[1] == Units[order % 10]) start = 2;
            }
        }

        // "two" / "to" and a hesitation / "a" cannot reliably be distinguished from text alone.
        if (tokens.Length - start == target.Length + 1 && tokens.AsSpan(start + 1).SequenceEqual(target) &&
            (tokens[start] == "a" || (start == 0 && (order, tokens[0]) is (1, "won") or (2, "to" or "too") or (4, "for") or (8, "ate"))))
            return new(null, "Âm trước từ có thể là số thứ tự hoặc tiếng ngập ngừng. Giảng viên cần nghe lại.");

        // Only identical repetitions are permitted. Never pick a matching word out of a sentence.
        var remaining = tokens.AsSpan(start);
        if (remaining.IsEmpty || remaining.Length % target.Length != 0)
            return WrongFormat();
        var last = remaining[^target.Length..];
        for (var i = 0; i < remaining.Length - target.Length; i += target.Length)
            if (!remaining.Slice(i, target.Length).SequenceEqual(last)) return WrongFormat();

        var targetWord = target[0];
        var matchedPronunciation = FindTargetPronunciationWord(pronunciationSnapshot, targetWord);
        var azureMissingEnding = matchedPronunciation?.SuspectedMissingEnding == true;

        if (last.SequenceEqual(target))
        {
            if (azureMissingEnding)
            {
                var percent = Math.Clamp(clozeGroupRule?.MissingEndingScorePercent ?? 50, 0, 100);
                var partialScore = Math.Round(10m * percent / 100m, 2, MidpointRounding.AwayFromZero);
                return new(
                    partialScore,
                    $"Phát âm nghi thiếu âm cuối (-s/-es/-ed/-d) cho từ '{targetWord}' theo phân tích âm học Azure Speech. Đề xuất {percent}% điểm ({partialScore:0.##}/10). Giảng viên cần nghe lại trước khi xác nhận.");
            }

            return new(10m, "Đọc đúng từ. Điểm đề xuất chỉ xét nội dung. Giảng viên cần xác nhận phát âm.");
        }

        var hasPolicyContext = clozeGroupRule is not null || pronunciationSnapshot is not null;
        if (hasPolicyContext && (IsMissingEndingStemMatch(targetWord, last[0]) || azureMissingEnding))
        {
            var percent = Math.Clamp(clozeGroupRule?.MissingEndingScorePercent ?? 50, 0, 100);
            var partialScore = Math.Round(10m * percent / 100m, 2, MidpointRounding.AwayFromZero);
            return new(
                partialScore,
                $"Nghi ngờ thiếu âm cuối (-s/-es/-ed/-d) cho từ '{targetWord}' (nhận dạng: '{last[0]}'). Đề xuất {percent}% điểm ({partialScore:0.##}/10). Giảng viên cần nghe lại trước khi xác nhận.");
        }

        return new(0m, "Từ nhận dạng khác từ yêu cầu. Giảng viên cần nghe lại trước khi xác nhận.");
    }

    private static PronunciationWordDetail? FindTargetPronunciationWord(
        PronunciationAssessmentSnapshot? pronunciationSnapshot,
        string wordTarget)
    {
        if (pronunciationSnapshot?.Words is not { Count: > 0 } || string.IsNullOrWhiteSpace(wordTarget))
        {
            return null;
        }

        var targetTokens = pronunciationSnapshot.Words
            .Where(w => !string.Equals(w.ErrorType, "Insertion", StringComparison.OrdinalIgnoreCase))
            .ToList();
        return targetTokens.FirstOrDefault(w =>
                string.Equals(w.Word?.Trim(), wordTarget.Trim(), StringComparison.OrdinalIgnoreCase))
            ?? (targetTokens.Count == 1 ? targetTokens[0] : null);
    }

    private static bool IsMissingEndingStemMatch(string targetWord, string spokenWord)
    {
        if (string.IsNullOrWhiteSpace(targetWord) || string.IsNullOrWhiteSpace(spokenWord) || spokenWord.Length < 2)
        {
            return false;
        }

        if (targetWord.EndsWith("ies", StringComparison.Ordinal)
            && targetWord.Length > 4
            && string.Equals(spokenWord, $"{targetWord[..^3]}y", StringComparison.Ordinal))
        {
            return true;
        }

        if (targetWord.EndsWith("es", StringComparison.Ordinal)
            && targetWord.Length > 3
            && string.Equals(spokenWord, targetWord[..^2], StringComparison.Ordinal))
        {
            return true;
        }

        if (targetWord.EndsWith('s')
            && targetWord.Length > 2
            && !targetWord.EndsWith("ss", StringComparison.Ordinal)
            && string.Equals(spokenWord, targetWord[..^1], StringComparison.Ordinal))
        {
            return true;
        }

        if (targetWord.EndsWith("ied", StringComparison.Ordinal)
            && targetWord.Length > 4
            && string.Equals(spokenWord, $"{targetWord[..^3]}y", StringComparison.Ordinal))
        {
            return true;
        }

        if (targetWord.EndsWith("ed", StringComparison.Ordinal) && targetWord.Length > 3)
        {
            if (string.Equals(spokenWord, targetWord[..^2], StringComparison.Ordinal)
                || string.Equals(spokenWord, targetWord[..^1], StringComparison.Ordinal))
            {
                return true;
            }

            if (targetWord.Length >= 5
                && targetWord[^3] == targetWord[^4]
                && string.Equals(spokenWord, targetWord[..^3], StringComparison.Ordinal))
            {
                return true;
            }
        }

        return targetWord.EndsWith('d')
            && targetWord.Length > 2
            && string.Equals(spokenWord, targetWord[..^1], StringComparison.Ordinal);
    }

    private static WordReadingResult WrongFormat() =>
        new(0m, "Bản nhận dạng có thêm nội dung hoặc sai định dạng. Giảng viên cần nghe lại trước khi xác nhận.");
}
