using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace OralExamination.Application.Common;

/// <summary>
/// Trích xuất danh sách từ mục tiêu cho Part 1 Cloze (ORAL_CLOZE_READ_ALOUD) từ SampleAnswer
/// (định dạng "[Key: (1) city, (2) brightly, ...]") và nhận diện các từ đệm chỉ số thứ tự
/// ("one", "two", "number", "blank"...) để lọc bỏ lỗi Insertion giả trên Azure Speech Scripted Mode.
/// </summary>
public static partial class ClozeTargetWordsExtractor
{
    private static readonly HashSet<string> OrdinalIndexFillers = new(StringComparer.OrdinalIgnoreCase)
    {
        "1", "2", "3", "4", "5", "6", "7", "8", "9", "10",
        "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
        "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
        "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
        "number", "blank", "blanks", "item", "question", "gap", "word", "answer", "no",
        "uh", "um", "uhm", "umm", "erm", "hmm"
    };

    [GeneratedRegex(@"\[\s*(?:[A-Za-z0-9_-]+\s+)?Keys?\s*:(?<body>[^\]]+)\]", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex BracketKeyBlockRegex();

    [GeneratedRegex(@"(?:\(\s*\d+\s*\)|\b\d+\s*[\.\)\:])\s*(?<term>(?:(?!(?:\(\s*\d+\s*\)|\b\d+\s*[\.\)\:]))[^,;\r\n])+)", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex NumberedTermRegex();

    [GeneratedRegex(@"\[\s*(?:[A-Za-z0-9_-]+\s+)?Keys?\s*:[\s\S]*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex TrailingKeyBlockRegex();

    [GeneratedRegex(@"(?:\s*\([^)]*\))+\s*$", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex TrailingParentheticalNoteRegex();

    [GeneratedRegex(@"\s*(?:/|\|)\s*|\s+or\s+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex AlternativeSeparatorRegex();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex MultiWhitespaceRegex();

    [GeneratedRegex(@"^\s*(?:\(\s*\d{1,2}\s*\)|\d{1,2}\s*[\.\)\:\-\s])\s*(?<word>[A-Za-z][A-Za-z'-]{0,30})(?:\s|$|[,;:\-\(\[])", RegexOptions.Multiline | RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex NumberedLineFirstWordRegex();

    [GeneratedRegex(@"^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex EdgePunctuationRegex();

    /// <summary>
    /// Trích các từ/cụm từ đáp án mục tiêu từ khối [Key: (1) ..., (5) ...] của SampleAnswer.
    /// Trả về danh sách rỗng nếu SampleAnswer không chứa khối [Key: ...].
    /// </summary>
    public static IReadOnlyList<string> ExtractTargetWords(string? sampleAnswer)
    {
        if (string.IsNullOrWhiteSpace(sampleAnswer))
        {
            return [];
        }

        var keyMatch = BracketKeyBlockRegex().Match(sampleAnswer);
        if (!keyMatch.Success)
        {
            // Fallback cho đáp án bảng/danh sách đánh số từng dòng (ví dụ: "1 gestures Vocabulary: manners...")
            var lineMatches = NumberedLineFirstWordRegex().Matches(sampleAnswer);
            if (lineMatches.Count >= 2)
            {
                var lineWords = new List<string>(lineMatches.Count);
                foreach (Match lm in lineMatches)
                {
                    var w = NormalizeTargetTerm(lm.Groups["word"].Value);
                    if (!string.IsNullOrWhiteSpace(w) && !IsOrdinalIndexFiller(w))
                    {
                        lineWords.Add(w);
                    }
                }

                if (lineWords.Count >= 2)
                {
                    return lineWords;
                }
            }

            return [];
        }

        var body = keyMatch.Groups["body"].Value.Trim();
        if (string.IsNullOrWhiteSpace(body))
        {
            return [];
        }

        var results = new List<string>();
        var numberedMatches = NumberedTermRegex().Matches(body);
        if (numberedMatches.Count > 0)
        {
            foreach (Match m in numberedMatches)
            {
                var term = NormalizeTargetTerm(m.Groups["term"].Value);
                if (!string.IsNullOrWhiteSpace(term))
                {
                    results.Add(term);
                }
            }

            return results;
        }

        foreach (var raw in body.Split([',', ';', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var term = NormalizeTargetTerm(raw);
            if (!string.IsNullOrWhiteSpace(term))
            {
                results.Add(term);
            }
        }

        return results;
    }

    /// <summary>
    /// Tạo ReferenceText cho Azure Speech Scripted Mode ở Part 1 Cloze:
    /// Ưu tiên danh sách từ mục tiêu tách từ [Key: (1)...(5)...] để thí sinh chỉ cần đọc
    /// "one [từ], two [từ]...". Nếu không có [Key: ...], fallback về đoạn văn đã làm sạch.
    /// </summary>
    public static string? BuildScriptedReferenceText(string? sampleAnswer, out IReadOnlyList<string> targetWords)
    {
        targetWords = ExtractTargetWords(sampleAnswer);
        if (targetWords.Count > 0)
        {
            return string.Join(" ", targetWords);
        }

        var cleanPassage = ExtractCleanPassage(sampleAnswer);
        return cleanPassage;
    }

    /// <summary>
    /// Loại bỏ đuôi [Key: ...] và chuẩn hóa khoảng trắng từ SampleAnswer.
    /// </summary>
    public static string? ExtractCleanPassage(string? sampleAnswer)
    {
        if (string.IsNullOrWhiteSpace(sampleAnswer))
        {
            return null;
        }

        var cleaned = TrailingKeyBlockRegex().Replace(sampleAnswer, string.Empty);
        cleaned = MultiWhitespaceRegex().Replace(cleaned, " ").Trim();
        return cleaned.Length >= 3 ? cleaned : null;
    }

    public static bool IsOrdinalIndexFiller(string? word)
    {
        if (string.IsNullOrWhiteSpace(word))
        {
            return false;
        }

        var normalized = EdgePunctuationRegex().Replace(word.Trim(), string.Empty);
        return normalized.Length > 0 && OrdinalIndexFillers.Contains(normalized);
    }

    private static string NormalizeTargetTerm(string raw)
    {
        var trimmed = raw.Trim();
        trimmed = TrailingParentheticalNoteRegex().Replace(trimmed, string.Empty).Trim();

        var altMatch = AlternativeSeparatorRegex().Match(trimmed);
        if (altMatch.Success && altMatch.Index > 0)
        {
            trimmed = trimmed[..altMatch.Index].Trim();
            trimmed = TrailingParentheticalNoteRegex().Replace(trimmed, string.Empty).Trim();
        }

        trimmed = EdgePunctuationRegex().Replace(trimmed, string.Empty);
        return MultiWhitespaceRegex().Replace(trimmed, " ").Trim();
    }
}
