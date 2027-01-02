using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Phân tích chuỗi CotTrace của Hội đồng chấm 2 mô hình (DualModelGradingOrchestrator)
/// thành DTO có cấu trúc để hiển thị minh bạch cho Giám khảo hậu kiểm và Giảng viên phúc khảo.
/// </summary>
public static partial class DualModelGradingTraceParser
{
    private static readonly HashSet<string> SupportedStatusCodes = new(StringComparer.OrdinalIgnoreCase)
    {
        "COUNCIL_R1_AGREEMENT",
        "COUNCIL_ESCALATED",
        "COUNCIL_R2_CONVERGED",
        "COUNCIL_R2_DIVERGED",
        "ROUND2_PARTIAL_FAILURE",
        "DUAL_MODEL_DEGRADED",
        "DUAL_MODEL_DEGRADED_GEMINI_DOWN"
    };

    [GeneratedRegex(@"^\[(?<tag>[A-Z0-9_]+)\]\s+JudgeA=(?<judgeA>[^,|]+),\s*JudgeB=(?<judgeB>[^|]+)", RegexOptions.CultureInvariant)]
    private static partial Regex HeaderRegex();

    [GeneratedRegex(@"R1Models\(A=([^,|]+), B=([^)]+)\)", RegexOptions.CultureInvariant)]
    private static partial Regex Round1ModelsRegex();

    [GeneratedRegex(@"R1\(\s*A=(?<aVal>N/A|\d+(?:[.,]\d+)?),\s*B=(?<bVal>N/A|\d+(?:[.,]\d+)?)(?:,\s*(?:Δ1|Delta1)=(?<delta1>\d+(?:[.,]\d+)?))?\s*\)", RegexOptions.CultureInvariant)]
    private static partial Regex Round1Regex();

    [GeneratedRegex(@"R2\(\s*A=(?<aVal>\d+(?:[.,]\d+)?),\s*B=(?<bVal>\d+(?:[.,]\d+)?),\s*(?:Δ2|Delta2)=(?<delta2>\d+(?:[.,]\d+)?)(?:,\s*ShiftA=(?<shiftA>[+-]?\d+(?:[.,]\d+)?),\s*ShiftB=(?<shiftB>[+-]?\d+(?:[.,]\d+)?))?\s*\)", RegexOptions.CultureInvariant)]
    private static partial Regex Round2Regex();

    [GeneratedRegex(@"Weights\(\s*(?<wA>\d+(?:[.,]\d+)?)\s*/\s*(?<wB>\d+(?:[.,]\d+)?)\s*\)", RegexOptions.CultureInvariant)]
    private static partial Regex WeightsRegex();

    [GeneratedRegex(@"FinalScore=(?<val>\d+(?:[.,]\d+)?)", RegexOptions.CultureInvariant)]
    private static partial Regex FinalScoreRegex();

    [GeneratedRegex(@"Confidence=(?<val>\d+(?:[.,]\d+)?)", RegexOptions.CultureInvariant)]
    private static partial Regex ConfidenceRegex();

    [GeneratedRegex(@"^\[GEMINI_PASS\] Model=(\S+) Score=([\d.,]+)$", RegexOptions.Multiline)]
    private static partial Regex FirstPassRegex();

    [GeneratedRegex(@"^\[DUAL_PASS\] Lượt 1: ([\d.,]+), Lượt 2: ([\d.,]+), Δ=([\d.,]+)\.(?: Model=(\S+))?$", RegexOptions.Multiline)]
    private static partial Regex VerificationRegex();

    private static DualModelGradingSummaryDto? ParseGeminiPasses(string trace)
    {
        var first = FirstPassRegex().Match(trace);
        var verification = VerificationRegex().Match(trace);
        var skipped = trace.Split('\n').Any(line => line.StartsWith("[DUAL_PASS_SKIPPED]", StringComparison.Ordinal));
        if (!first.Success && !verification.Success && !skipped) return null;
        var score = ParseNullableDecimal(verification.Success ? verification.Groups[1].Value : first.Groups[2].Value);
        var check = ParseNullableDecimal(verification.Groups[2].Value);
        return new DualModelGradingSummaryDto
        {
            StatusCode = verification.Success ? "DUAL_PASS" : skipped ? "DUAL_PASS_SKIPPED" : "GEMINI_PASS",
            JudgeAModel = NormalizeModelName(first.Groups[1].Value),
            JudgeBModel = NormalizeModelName(verification.Groups[4].Value),
            JudgeARound1Score = score,
            JudgeBRound1Score = check,
            JudgeAFinalScore = score,
            JudgeBFinalScore = check,
            Round1Delta = ParseNullableDecimal(verification.Groups[3].Value),
            FinalScore = score
        };
    }

    public static DualModelGradingSummaryDto? TryParse(string? cotTrace)
    {
        if (string.IsNullOrWhiteSpace(cotTrace))
        {
            return null;
        }

        var normalized = cotTrace.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var firstNewLine = normalized.IndexOf('\n');
        var headerLine = (firstNewLine >= 0 ? normalized[..firstNewLine] : normalized).Trim();

        var headerMatch = HeaderRegex().Match(headerLine);
        if (!headerMatch.Success)
        {
            return ParseGeminiPasses(normalized);
        }

        var statusCode = headerMatch.Groups["tag"].Value.Trim().ToUpperInvariant();
        if (!SupportedStatusCodes.Contains(statusCode))
        {
            return null;
        }

        var round1Models = Round1ModelsRegex().Match(headerLine);
        var judgeAModel = NormalizeModelName(headerMatch.Groups["judgeA"].Value);
        var judgeBModel = NormalizeModelName(headerMatch.Groups["judgeB"].Value);

        decimal? r1A = null;
        decimal? r1B = null;
        decimal? delta1 = null;
        var r1Match = Round1Regex().Match(headerLine);
        if (r1Match.Success)
        {
            r1A = ClampScore(ParseNullableDecimal(r1Match.Groups["aVal"].Value));
            r1B = ClampScore(ParseNullableDecimal(r1Match.Groups["bVal"].Value));
            delta1 = ClampScore(ParseNullableDecimal(r1Match.Groups["delta1"].Value));
            if (!delta1.HasValue && r1A.HasValue && r1B.HasValue)
            {
                delta1 = Math.Round(Math.Abs(r1A.Value - r1B.Value), 2, MidpointRounding.AwayFromZero);
            }
        }

        decimal? r2A = null;
        decimal? r2B = null;
        decimal? delta2 = null;
        decimal? shiftA = null;
        decimal? shiftB = null;
        var hasRound2 = false;
        var r2Match = Round2Regex().Match(headerLine);
        if (r2Match.Success)
        {
            r2A = ClampScore(ParseNullableDecimal(r2Match.Groups["aVal"].Value));
            r2B = ClampScore(ParseNullableDecimal(r2Match.Groups["bVal"].Value));
            delta2 = ClampScore(ParseNullableDecimal(r2Match.Groups["delta2"].Value));
            shiftA = ParseNullableDecimal(r2Match.Groups["shiftA"].Value);
            shiftB = ParseNullableDecimal(r2Match.Groups["shiftB"].Value);
            hasRound2 = r2A.HasValue || r2B.HasValue;
        }

        decimal? weightA = null;
        decimal? weightB = null;
        var weightsMatch = WeightsRegex().Match(headerLine);
        if (weightsMatch.Success)
        {
            weightA = ClampUnit(ParseNullableDecimal(weightsMatch.Groups["wA"].Value));
            weightB = ClampUnit(ParseNullableDecimal(weightsMatch.Groups["wB"].Value));
        }

        var isDegradedSingleModel = statusCode is "DUAL_MODEL_DEGRADED" or "DUAL_MODEL_DEGRADED_GEMINI_DOWN";
        if (statusCode == "DUAL_MODEL_DEGRADED_GEMINI_DOWN"
            && judgeAModel is null
            && judgeBModel is not null
            && weightA == 1.00m
            && weightB == 0.00m)
        {
            weightA = 0.00m;
            weightB = 1.00m;
        }

        var finalScore = ClampScore(ParseRegexDecimal(FinalScoreRegex(), headerLine));
        var confidenceScore = ClampUnit(ParseRegexDecimal(ConfidenceRegex(), headerLine));

        var body = firstNewLine >= 0 ? normalized[(firstNewLine + 1)..] : string.Empty;
        var (judgeAReasoning, judgeBReasoning) = ExtractJudgeReasonings(body, statusCode, judgeAModel, judgeBModel);

        return new DualModelGradingSummaryDto
        {
            StatusCode = statusCode,
            JudgeARound1Model = NormalizeModelName(round1Models.Groups[1].Value),
            JudgeBRound1Model = NormalizeModelName(round1Models.Groups[2].Value),
            JudgeAModel = judgeAModel,
            JudgeBModel = judgeBModel,
            JudgeARound1Score = r1A,
            JudgeBRound1Score = r1B,
            Round1Delta = delta1,
            HasRound2 = hasRound2,
            JudgeARound2Score = r2A,
            JudgeBRound2Score = r2B,
            Round2Delta = delta2,
            JudgeAShift = shiftA,
            JudgeBShift = shiftB,
            JudgeAFinalScore = r2A ?? r1A,
            JudgeBFinalScore = r2B ?? r1B,
            JudgeAWeight = weightA,
            JudgeBWeight = weightB,
            FinalScore = finalScore,
            ConfidenceScore = confidenceScore,
            IsDegradedSingleModel = isDegradedSingleModel,
            JudgeAReasoning = judgeAReasoning,
            JudgeBReasoning = judgeBReasoning
        };
    }

    private static (string? JudgeAReasoning, string? JudgeBReasoning) ExtractJudgeReasonings(
        string body,
        string statusCode,
        string? judgeAModel,
        string? judgeBModel)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return (null, null);
        }

        var cleanedBody = StripFollowUpPromptTag(body).Trim();
        if (string.IsNullOrWhiteSpace(cleanedBody))
        {
            return (null, null);
        }

        var lines = cleanedBody.Split('\n');
        var judgeALines = new List<string>();
        var judgeBLines = new List<string>();
        var currentTarget = 0; // 0 = unassigned, 1 = JudgeA, 2 = JudgeB

        foreach (var rawLine in lines)
        {
            var trimmedStart = rawLine.TrimStart();
            if (trimmedStart.StartsWith("[JudgeA]", StringComparison.OrdinalIgnoreCase))
            {
                currentTarget = 1;
                var rest = trimmedStart["[JudgeA]".Length..].Trim();
                if (!string.IsNullOrWhiteSpace(rest))
                {
                    judgeALines.Add(rest);
                }
                continue;
            }

            if (trimmedStart.StartsWith("[JudgeB]", StringComparison.OrdinalIgnoreCase))
            {
                currentTarget = 2;
                var rest = trimmedStart["[JudgeB]".Length..].Trim();
                if (!string.IsNullOrWhiteSpace(rest))
                {
                    judgeBLines.Add(rest);
                }
                continue;
            }

            if (currentTarget == 1)
            {
                judgeALines.Add(rawLine);
            }
            else if (currentTarget == 2)
            {
                judgeBLines.Add(rawLine);
            }
        }

        if (judgeALines.Count == 0 && judgeBLines.Count == 0)
        {
            if (statusCode == "DUAL_MODEL_DEGRADED" && judgeAModel is not null)
            {
                return (cleanedBody, null);
            }

            if (statusCode == "DUAL_MODEL_DEGRADED_GEMINI_DOWN" && judgeBModel is not null)
            {
                return (null, cleanedBody);
            }
        }

        var reasoningA = judgeALines.Count > 0 ? string.Join("\n", judgeALines).Trim() : null;
        var reasoningB = judgeBLines.Count > 0 ? string.Join("\n", judgeBLines).Trim() : null;
        return (
            string.IsNullOrWhiteSpace(reasoningA) ? null : reasoningA,
            string.IsNullOrWhiteSpace(reasoningB) ? null : reasoningB);
    }

    private static string StripFollowUpPromptTag(string text)
    {
        var idx = text.IndexOf(FollowUpPromptBuilder.CotFollowUpTag, StringComparison.OrdinalIgnoreCase);
        if (idx < 0)
        {
            return text;
        }

        var lineStart = text.LastIndexOf('\n', idx);
        var before = lineStart >= 0 ? text[..lineStart] : text[..idx];
        var nextLine = text.IndexOf('\n', idx);
        if (nextLine < 0)
        {
            return before;
        }

        var after = text[(nextLine + 1)..];
        return string.IsNullOrWhiteSpace(before)
            ? after
            : string.IsNullOrWhiteSpace(after)
                ? before
                : $"{before}\n{after}";
    }

    private static string? NormalizeModelName(string raw)
    {
        var trimmed = raw.Trim();
        if (string.IsNullOrWhiteSpace(trimmed)
            || string.Equals(trimmed, "UNAVAILABLE", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "N/A", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        return trimmed;
    }

    private static decimal? ParseRegexDecimal(Regex regex, string input)
    {
        var match = regex.Match(input);
        return match.Success ? ParseNullableDecimal(match.Groups["val"].Value) : null;
    }

    private static decimal? ParseNullableDecimal(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (string.Equals(trimmed, "N/A", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var normalized = trimmed.Replace(',', '.');
        return decimal.TryParse(
            normalized,
            NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture,
            out var parsed)
            ? parsed
            : null;
    }

    private static decimal? ClampScore(decimal? value) =>
        value.HasValue
            ? Math.Clamp(Math.Round(value.Value, 2, MidpointRounding.AwayFromZero), 0.00m, 10.00m)
            : null;

    private static decimal? ClampUnit(decimal? value) =>
        value.HasValue
            ? Math.Clamp(Math.Round(value.Value, 2, MidpointRounding.AwayFromZero), 0.00m, 1.00m)
            : null;
}
