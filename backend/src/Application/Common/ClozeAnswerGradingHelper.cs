using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Common;

public sealed record ClozeBlankEvaluation(
    int OrderIndex,
    string ExpectedAnswer,
    string SubmittedAnswer,
    bool IsCorrect,
    decimal Weight);

public sealed record ClozeGradingOutcome(
    decimal Score,
    string Feedback,
    string CotTrace,
    int CorrectCount,
    int TotalCount,
    IReadOnlyList<ClozeBlankEvaluation> Blanks);

/// <summary>
/// Bộ chấm điểm xác định (deterministic) cho dạng bài Part 1 Cloze (ORAL_CLOZE_READ_ALOUD)
/// dùng chung cho MF-01 (Luyện tập), MF-02 (Thi thử) và MF-05 (Kiểm tra trên lớp).
/// Không gọi Azure Speech PA1 hay LLM.
/// </summary>
public static partial class ClozeAnswerGradingHelper
{
    private static readonly Dictionary<string, string> NumberWordToDigit = new(StringComparer.OrdinalIgnoreCase)
    {
        ["zero"] = "0", ["one"] = "1", ["two"] = "2", ["three"] = "3", ["four"] = "4",
        ["five"] = "5", ["six"] = "6", ["seven"] = "7", ["eight"] = "8", ["nine"] = "9",
        ["ten"] = "10", ["eleven"] = "11", ["twelve"] = "12", ["thirteen"] = "13", ["fourteen"] = "14",
        ["fifteen"] = "15", ["sixteen"] = "16", ["seventeen"] = "17", ["eighteen"] = "18", ["nineteen"] = "19",
        ["twenty"] = "20", ["thirty"] = "30", ["forty"] = "40", ["fifty"] = "50",
        ["sixty"] = "60", ["seventy"] = "70", ["eighty"] = "80", ["ninety"] = "90",
        ["first"] = "1", ["second"] = "2", ["third"] = "3", ["fourth"] = "4", ["fifth"] = "5",
        ["sixth"] = "6", ["seventh"] = "7", ["eighth"] = "8", ["ninth"] = "9", ["tenth"] = "10"
    };

    private static readonly HashSet<string> HesitationFillers = new(StringComparer.OrdinalIgnoreCase)
    {
        "uh", "um", "uhm", "erm", "umm", "hmm"
    };

    private static readonly HashSet<string> BlankLabelFillers = new(StringComparer.OrdinalIgnoreCase)
    {
        "number", "blank", "blanks", "item", "question", "gap", "word", "answer", "no"
    };

    [GeneratedRegex(@"[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)*", RegexOptions.CultureInvariant)]
    private static partial Regex TokenRegex();

    [GeneratedRegex(@"(?:^|[\s,;\|])(?:\(\s*(?<idx>\d{1,2})\s*\)|(?<idx>\d{1,2})\s*[\.\)\:\-])\s*(?<val>[^,;\r\n\(\)\|]+?)(?=(?:[\s,;\|]+(?:\(\s*\d{1,2}\s*\)|\d{1,2}\s*[\.\)\:\-]))|$)", RegexOptions.CultureInvariant | RegexOptions.Singleline)]
    private static partial Regex NumberedSubmissionRegex();

    [GeneratedRegex(@"\s*(?:/|\|)\s*|\s+or\s+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AlternativeSplitRegex();

    public static ClozeGradingOutcome Evaluate(
        PracticeQuestion question,
        PracticeQuestionItem? questionItem,
        string? studentInput,
        string? inputModality)
    {
        ArgumentNullException.ThrowIfNull(question);

        var isVoice = !string.Equals(inputModality?.Trim(), "TEXT", StringComparison.OrdinalIgnoreCase);

        if (questionItem is not null)
        {
            return EvaluateSingleBlank(questionItem, studentInput, isVoice);
        }

        var orderedItems = (question.Items ?? [])
            .OrderBy(i => i.OrderIndex)
            .ToList();

        if (orderedItems.Count > 0)
        {
            return EvaluateMultipleBlanks(orderedItems, studentInput, isVoice);
        }

        var extractedTargets = ClozeTargetWordsExtractor.ExtractTargetWords(question.SampleAnswer);
        if (extractedTargets.Count > 0)
        {
            var syntheticItems = extractedTargets
                .Select((word, idx) => new PracticeQuestionItem
                {
                    Id = Guid.Empty,
                    PracticeQuestionId = question.Id,
                    OrderIndex = idx + 1,
                    PromptText = $"Blank ({idx + 1})",
                    ExpectedAnswer = word,
                    InternalWeight = 1.0000m
                })
                .ToList();
            return EvaluateMultipleBlanks(syntheticItems, studentInput, isVoice);
        }

        return new ClozeGradingOutcome(
            0.0m,
            "Câu hỏi Cloze chưa có đáp án chuẩn để chấm tự động (0.0/10đ).",
            "[CLOZE_DETERMINISTIC] Missing expected items and SampleAnswer [Key: ...].",
            0,
            0,
            []);
    }

    private static ClozeGradingOutcome EvaluateSingleBlank(
        PracticeQuestionItem item,
        string? studentInput,
        bool isVoice)
    {
        var rawSubmitted = (studentInput ?? string.Empty).Trim();
        var weight = item.InternalWeight > 0m ? item.InternalWeight : 1.0m;

        if (string.IsNullOrWhiteSpace(rawSubmitted))
        {
            return new ClozeGradingOutcome(
                0.0m,
                $"Chỗ trống ({item.OrderIndex}): Bỏ trống (đáp án chuẩn: '{item.ExpectedAnswer}'). Điểm: 0.0/10đ.",
                $"[CLOZE_DETERMINISTIC] Blank #{item.OrderIndex} empty.",
                0,
                1,
                [new ClozeBlankEvaluation(item.OrderIndex, item.ExpectedAnswer, string.Empty, false, weight)]);
        }

        var isCorrect = IsSingleBlankMatch(rawSubmitted, item.ExpectedAnswer, item.OrderIndex, isVoice);
        var score = isCorrect ? 10.0m : 0.0m;
        var modalityLabel = isVoice ? "giọng nói (STT)" : "văn bản";
        var feedback = isCorrect
            ? $"Chỗ trống ({item.OrderIndex}): Chính xác qua {modalityLabel} ('{item.ExpectedAnswer}'). Điểm: 10.0/10đ."
            : $"Chỗ trống ({item.OrderIndex}): Chưa chính xác qua {modalityLabel} (nhận: '{rawSubmitted}', đáp án chuẩn: '{item.ExpectedAnswer}'). Điểm: 0.0/10đ.";
        var cot = $"[CLOZE_DETERMINISTIC] Modality={(isVoice ? "VOICE" : "TEXT")}, Blank=#{item.OrderIndex}, Expected='{item.ExpectedAnswer}', Submitted='{rawSubmitted}', Match={isCorrect}.";

        return new ClozeGradingOutcome(
            score,
            feedback,
            cot,
            isCorrect ? 1 : 0,
            1,
            [new ClozeBlankEvaluation(item.OrderIndex, item.ExpectedAnswer, rawSubmitted, isCorrect, weight)]);
    }

    private static ClozeGradingOutcome EvaluateMultipleBlanks(
        IReadOnlyList<PracticeQuestionItem> orderedItems,
        string? studentInput,
        bool isVoice)
    {
        var rawSubmitted = (studentInput ?? string.Empty).Trim();
        var totalWeight = orderedItems.Sum(i => i.InternalWeight > 0m ? i.InternalWeight : 1.0m);
        if (totalWeight <= 0m)
        {
            totalWeight = orderedItems.Count;
        }

        if (string.IsNullOrWhiteSpace(rawSubmitted))
        {
            var emptyBlanks = orderedItems
                .Select(i => new ClozeBlankEvaluation(
                    i.OrderIndex,
                    i.ExpectedAnswer,
                    string.Empty,
                    false,
                    i.InternalWeight > 0m ? i.InternalWeight : 1.0m))
                .ToList();
            return new ClozeGradingOutcome(
                0.0m,
                $"Đúng 0/{orderedItems.Count} chỗ trống (0.0/10đ). Sinh viên chưa nhập/đọc đáp án.",
                "[CLOZE_DETERMINISTIC] Empty multi-blank submission.",
                0,
                orderedItems.Count,
                emptyBlanks);
        }

        var mappedInputs = ParseMultiBlankSubmission(rawSubmitted, orderedItems, isVoice);
        var evaluations = new List<ClozeBlankEvaluation>(orderedItems.Count);
        decimal earnedWeight = 0m;
        int correctCount = 0;

        for (int i = 0; i < orderedItems.Count; i++)
        {
            var item = orderedItems[i];
            var weight = item.InternalWeight > 0m ? item.InternalWeight : 1.0m;
            var candidate = mappedInputs[i] ?? string.Empty;
            var isCorrect = !string.IsNullOrWhiteSpace(candidate)
                && IsSingleBlankMatch(candidate, item.ExpectedAnswer, item.OrderIndex, isVoice);

            if (isCorrect)
            {
                correctCount++;
                earnedWeight += weight;
            }

            evaluations.Add(new ClozeBlankEvaluation(
                item.OrderIndex,
                item.ExpectedAnswer,
                candidate,
                isCorrect,
                weight));
        }

        var score = Math.Clamp(
            Math.Round((earnedWeight / totalWeight) * 10.0m, 2, MidpointRounding.AwayFromZero),
            0.0m,
            10.0m);

        var detailParts = evaluations.Select(b =>
            b.IsCorrect
                ? $"({b.OrderIndex}) Đúng ('{b.ExpectedAnswer}')"
                : string.IsNullOrWhiteSpace(b.SubmittedAnswer)
                    ? $"({b.OrderIndex}) Bỏ trống (đáp án: '{b.ExpectedAnswer}')"
                    : $"({b.OrderIndex}) Sai (nhận: '{b.SubmittedAnswer}', đáp án: '{b.ExpectedAnswer}')");

        var feedback = $"Đúng {correctCount}/{orderedItems.Count} chỗ trống ({score:0.##}/10đ). Chi tiết: {string.Join("; ", detailParts)}.";
        var cot = $"[CLOZE_DETERMINISTIC] Modality={(isVoice ? "VOICE" : "TEXT")}, Correct={correctCount}/{orderedItems.Count}, Score={score:0.00}.";

        return new ClozeGradingOutcome(score, feedback, cot, correctCount, orderedItems.Count, evaluations);
    }

    private static string?[] ParseMultiBlankSubmission(
        string rawSubmitted,
        IReadOnlyList<PracticeQuestionItem> orderedItems,
        bool isVoice)
    {
        var count = orderedItems.Count;
        var slots = new string?[count];

        // 1. JSON array ["w1","w2",...] or object {"1":"w1",...}
        if ((rawSubmitted.StartsWith('[') && rawSubmitted.EndsWith(']')) ||
            (rawSubmitted.StartsWith('{') && rawSubmitted.EndsWith('}')))
        {
            try
            {
                using var doc = JsonDocument.Parse(rawSubmitted);
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    int idx = 0;
                    foreach (var elem in doc.RootElement.EnumerateArray())
                    {
                        if (idx >= count) break;
                        slots[idx++] = elem.ValueKind == JsonValueKind.String
                            ? elem.GetString()?.Trim()
                            : elem.ToString().Trim();
                    }
                    return slots;
                }

                if (doc.RootElement.ValueKind == JsonValueKind.Object)
                {
                    for (int i = 0; i < count; i++)
                    {
                        var orderKey = orderedItems[i].OrderIndex.ToString(CultureInfo.InvariantCulture);
                        if (doc.RootElement.TryGetProperty(orderKey, out var prop) ||
                            doc.RootElement.TryGetProperty($"blank_{orderKey}", out prop) ||
                            doc.RootElement.TryGetProperty($"item_{orderKey}", out prop))
                        {
                            slots[i] = prop.ValueKind == JsonValueKind.String
                                ? prop.GetString()?.Trim()
                                : prop.ToString().Trim();
                        }
                    }
                    return slots;
                }
            }
            catch (JsonException)
            {
                // Fallback to text parsing below
            }
        }

        // 2. Numbered markers: (1) routine, (2) focus... or 1. routine\n2. focus...
        var numberedMatches = NumberedSubmissionRegex().Matches(rawSubmitted);
        if (numberedMatches.Count > 0)
        {
            var matchedAny = false;
            var orderToSlotIndex = new Dictionary<int, int>(count);
            for (int i = 0; i < count; i++)
            {
                orderToSlotIndex[orderedItems[i].OrderIndex] = i;
            }

            foreach (Match m in numberedMatches)
            {
                if (int.TryParse(m.Groups["idx"].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedIdx)
                    && orderToSlotIndex.TryGetValue(parsedIdx, out var slotIdx))
                {
                    slots[slotIdx] = m.Groups["val"].Value.Trim();
                    matchedAny = true;
                }
            }

            if (matchedAny)
            {
                return slots;
            }
        }

        // 3. Spoken/written ordinal words: "one routine two focus three share..."
        var spokenSlots = TryParseOrdinalWordDelimitedSlots(rawSubmitted, orderedItems);
        if (spokenSlots is not null)
        {
            return spokenSlots;
        }

        // 4. Delimiter-separated list (newlines, commas, semicolons, pipes)
        // Khi VOICE Whisper tự chèn dấu phẩy ngăn mệnh đề trong đoạn văn đọc liền, không tách Step 4 nếu các đoạn dài hơn độ dài đáp án kỳ vọng (để rớt xuống Step 6 FindOrderedTargetInTokens).
        var delimited = rawSubmitted
            .Split(['\r', '\n', ',', ';', '|'], StringSplitOptions.RemoveEmptyEntries)
            .Select(s => s.Trim())
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .ToList();
        var shouldAcceptDelimited = !isVoice
            ? (delimited.Count == count || (delimited.Count > 1 && delimited.Count <= count))
            : delimited.Count == count && IsVoiceDelimitedIsolatedBlanks(delimited, orderedItems);
        if (shouldAcceptDelimited)
        {
            for (int i = 0; i < Math.Min(delimited.Count, count); i++)
            {
                slots[i] = delimited[i];
            }
            return slots;
        }

        // 5. Whitespace-separated exact token count
        var rawTokens = TokenizeCanonical(rawSubmitted, stripHesitations: isVoice);
        if (rawTokens.Length == count)
        {
            for (int i = 0; i < count; i++)
            {
                slots[i] = rawTokens[i];
            }
            return slots;
        }

        // 6. Voice read-aloud of the full passage: ordered subsequence alignment for target words
        if (isVoice && rawTokens.Length > count)
        {
            int searchFrom = 0;
            for (int i = 0; i < count; i++)
            {
                var matched = FindOrderedTargetInTokens(rawTokens, orderedItems[i].ExpectedAnswer, ref searchFrom);
                slots[i] = matched ?? string.Empty;
            }
            return slots;
        }

        return slots;
    }

    private static bool IsVoiceDelimitedIsolatedBlanks(
        IReadOnlyList<string> delimited,
        IReadOnlyList<PracticeQuestionItem> orderedItems)
    {
        if (delimited.Count != orderedItems.Count)
        {
            return false;
        }

        for (int i = 0; i < orderedItems.Count; i++)
        {
            var maxExpectedTokens = SplitAlternatives(orderedItems[i].ExpectedAnswer)
                .Select(alt => TokenizeCanonical(alt, stripHesitations: false).Length)
                .DefaultIfEmpty(1)
                .Max();
            var allowedTokens = Math.Max(1, maxExpectedTokens);
            var actualTokens = TokenizeCanonical(delimited[i], stripHesitations: true).Length;
            if (actualTokens == 0 || actualTokens > allowedTokens)
            {
                return false;
            }
        }

        return true;
    }

    private static string?[]? TryParseOrdinalWordDelimitedSlots(
        string rawSubmitted,
        IReadOnlyList<PracticeQuestionItem> orderedItems)
    {
        var tokens = TokenizeRaw(rawSubmitted);
        if (tokens.Length < orderedItems.Count * 2)
        {
            return null;
        }

        var expectedOrderMap = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < orderedItems.Count; i++)
        {
            var orderStr = orderedItems[i].OrderIndex.ToString(CultureInfo.InvariantCulture);
            expectedOrderMap[orderStr] = i;
        }

        var markerPositions = new List<(int TokenIndex, int SlotIndex)>();
        int nextExpectedSlot = 0;
        for (int t = 0; t < tokens.Length && nextExpectedSlot < orderedItems.Count; t++)
        {
            var token = tokens[t];
            var normalizedDigit = NumberWordToDigit.TryGetValue(token, out var digit) ? digit : token;
            if (expectedOrderMap.TryGetValue(normalizedDigit, out var slotIdx) && slotIdx == nextExpectedSlot)
            {
                markerPositions.Add((t, slotIdx));
                nextExpectedSlot++;
            }
        }

        if (markerPositions.Count < 2)
        {
            return null;
        }

        var slots = new string?[orderedItems.Count];
        for (int m = 0; m < markerPositions.Count; m++)
        {
            var startToken = markerPositions[m].TokenIndex + 1;
            var endToken = (m + 1 < markerPositions.Count) ? markerPositions[m + 1].TokenIndex : tokens.Length;
            while (startToken < endToken && BlankLabelFillers.Contains(tokens[startToken]))
            {
                startToken++;
            }

            if (startToken < endToken)
            {
                slots[markerPositions[m].SlotIndex] = string.Join(' ', tokens[startToken..endToken]);
            }
        }

        return slots;
    }

    private static string? FindOrderedTargetInTokens(
        string[] transcriptTokens,
        string expectedAnswer,
        ref int searchFrom)
    {
        foreach (var alternative in SplitAlternatives(expectedAnswer))
        {
            var targetTokens = TokenizeCanonical(alternative, stripHesitations: false);
            if (targetTokens.Length == 0)
            {
                continue;
            }

            for (int i = searchFrom; i <= transcriptTokens.Length - targetTokens.Length; i++)
            {
                bool match = true;
                for (int j = 0; j < targetTokens.Length; j++)
                {
                    if (!TokensMatch(transcriptTokens[i + j], targetTokens[j]))
                    {
                        match = false;
                        break;
                    }
                }

                if (match)
                {
                    var matchedText = string.Join(' ', transcriptTokens[i..(i + targetTokens.Length)]);
                    searchFrom = i + targetTokens.Length;
                    return matchedText;
                }
            }
        }

        return null;
    }

    private static bool IsSingleBlankMatch(string submitted, string expectedAnswer, int orderIndex, bool isVoice)
    {
        var submittedTokens = TokenizeCanonical(submitted, stripHesitations: isVoice);
        if (submittedTokens.Length == 0)
        {
            return false;
        }

        foreach (var alternative in SplitAlternatives(expectedAnswer))
        {
            var targetTokens = TokenizeCanonical(alternative, stripHesitations: false);
            if (targetTokens.Length == 0)
            {
                continue;
            }

            var start = StripLeadingOrdinalPrefix(submittedTokens, targetTokens.Length, orderIndex);
            var remaining = submittedTokens.AsSpan(start);
            if (remaining.IsEmpty)
            {
                continue;
            }

            if (remaining.Length == targetTokens.Length && TokenSpanEquals(remaining, targetTokens))
            {
                return true;
            }

            // Cho phép lặp lại nguyên văn từ vừa đọc (nhất quán với WordReadingPolicy) khi nói VOICE
            if (isVoice && remaining.Length > targetTokens.Length && remaining.Length % targetTokens.Length == 0)
            {
                bool allChunksMatch = true;
                for (int offset = 0; offset < remaining.Length; offset += targetTokens.Length)
                {
                    if (!TokenSpanEquals(remaining.Slice(offset, targetTokens.Length), targetTokens))
                    {
                        allChunksMatch = false;
                        break;
                    }
                }

                if (allChunksMatch)
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static int StripLeadingOrdinalPrefix(string[] submittedTokens, int targetLength, int orderIndex)
    {
        int start = 0;
        if (submittedTokens.Length > targetLength && orderIndex > 0)
        {
            var orderStr = orderIndex.ToString(CultureInfo.InvariantCulture);
            if (string.Equals(submittedTokens[start], orderStr, StringComparison.OrdinalIgnoreCase))
            {
                start++;
            }
            else if (BlankLabelFillers.Contains(submittedTokens[start])
                     && start + 1 < submittedTokens.Length
                     && string.Equals(submittedTokens[start + 1], orderStr, StringComparison.OrdinalIgnoreCase)
                     && submittedTokens.Length - (start + 2) >= targetLength)
            {
                start += 2;
            }
        }

        return start;
    }

    private static bool TokenSpanEquals(ReadOnlySpan<string> actual, string[] expected)
    {
        if (actual.Length != expected.Length)
        {
            return false;
        }

        for (int i = 0; i < expected.Length; i++)
        {
            if (!TokensMatch(actual[i], expected[i]))
            {
                return false;
            }
        }

        return true;
    }

    private static bool TokensMatch(string actual, string expected) =>
        string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase);

    private static IEnumerable<string> SplitAlternatives(string expectedAnswer)
    {
        if (string.IsNullOrWhiteSpace(expectedAnswer))
        {
            return [];
        }

        return AlternativeSplitRegex()
            .Split(expectedAnswer.Trim())
            .Select(s => s.Trim())
            .Where(s => !string.IsNullOrWhiteSpace(s));
    }

    private static string[] TokenizeRaw(string value) =>
        TokenRegex()
            .Matches(value.Normalize(NormalizationForm.FormKC).Replace('’', '\'').ToLowerInvariant())
            .Select(m => m.Value)
            .ToArray();

    private static string[] TokenizeCanonical(string value, bool stripHesitations)
    {
        var raw = TokenizeRaw(value);
        var result = new List<string>(raw.Length);
        foreach (var token in raw)
        {
            if (stripHesitations && HesitationFillers.Contains(token))
            {
                continue;
            }

            result.Add(NumberWordToDigit.TryGetValue(token, out var digit) ? digit : token);
        }

        return [.. result];
    }
}
