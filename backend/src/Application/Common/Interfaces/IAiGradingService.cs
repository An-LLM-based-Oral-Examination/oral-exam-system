using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Common.Interfaces;

public class AiGradingCriterion
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public decimal MaxScore { get; set; }
    public decimal Weight { get; set; }
    public string? BandDescriptorsJson { get; set; }
}

public class AiGradingRequest
{
    public string Transcript { get; set; } = string.Empty;
    public string QuestionContent { get; set; } = string.Empty;
    public string SampleAnswer { get; set; } = string.Empty;
    public string? CourseCode { get; set; }
    public string? AcademicProgramCode { get; set; }
    public string? QuestionImageUrl { get; set; }
    public string? QuestionImageDescription { get; set; }
    public string? QuestionImageBase64 { get; set; }
    public string? QuestionImageMimeType { get; set; }
    public bool IsFollowUp { get; set; }
    public string? FollowUpPrompt { get; set; }
    public int FollowUpIndex { get; set; }
    public string? OriginalAnswerTranscript { get; set; }
    public List<string> PreviousFollowUpPrompts { get; set; } = new();
    public List<AiGradingCriterion> Criteria { get; set; } = new();
    public bool ThrowOnTransientFailure { get; set; } = true;
    public bool StrictSingleModel { get; set; } = false;
    public bool EnableBorderlineDualPass { get; set; } = false;
    public bool EnableCrossFamilyCouncil { get; set; } = false;
    public decimal? SttConfidenceScore { get; set; }
    public decimal? TranscriptEditRatio { get; set; }
    public string? GradingMode { get; set; }
    public string? QuestionArchetype { get; set; }
    public string? CrossBlockSourceText { get; set; }
    public string? CrossBlockSourcePrompt { get; set; }
    public string? SlotScoringRuleNotes { get; set; }
    public int? ClozeMissingEndingScorePercent { get; set; }
    public int? ClozeFullCreditAccuracyThreshold { get; set; }
    public PronunciationAssessmentSnapshot? PronunciationAssessment { get; set; }
}

public class AiGradingResult
{
    public decimal Score { get; set; }
    public decimal ConfidenceScore { get; set; }
    public bool IsSuspicious { get; set; }
    public string SuspiciousReason { get; set; } = string.Empty;
    public string CotTrace { get; set; } = string.Empty;
    public string Feedback { get; set; } = string.Empty;
    public string? FollowUpPrompt { get; set; }
    public List<GradingDetailDto> Details { get; set; } = new();
}

public class GradingDetailDto
{
    public string CriterionId { get; set; } = string.Empty;
    public string? EvidenceQuote { get; set; }
    public string? MissingOrWrongPoints { get; set; }
    public int? BandPercent { get; set; }
    public decimal Score { get; set; }
    public string Comment { get; set; } = string.Empty;
}

public interface IAiGradingService
{
    Task<AiGradingResult> GradeAnswerAsync(AiGradingRequest request, CancellationToken cancellationToken);
}

public interface IAudioNativeGradingService
{
    Task<AiGradingResult> GradeAudioNativeAsync(
        AiGradingRequest request,
        string audioBase64,
        string audioMimeType,
        CancellationToken cancellationToken);
}

public static class FollowUpPromptBuilder
{
    public const string CotFollowUpTag = "[FOLLOW_UP_PROMPT]:";

    private static readonly HashSet<string> GenericBoilerplatePrompts = new(StringComparer.OrdinalIgnoreCase)
    {
        "Could you share a specific real-life example to further explain your point?",
        "Could you elaborate more on your main point and give a specific real-life example to support your answer?",
        "Could you elaborate further and provide a concrete real-life example to support your answer?",
        "Hãy phân tích rõ hơn cơ chế hoạt động và tình huống ngoại lệ thực tế cho luận điểm vừa nêu?",
        "Hãy làm rõ hơn luận điểm kỹ thuật và ví dụ thực tế liên quan đến câu trả lời của bạn.",
        "Hãy phân tích sâu hơn cơ chế hoạt động và đưa ra một ví dụ thực tế cho câu trả lời của bạn.",
        "Câu mẫu tĩnh không được ưu tiên"
    };

    public static bool ContainsVietnameseDiacritics(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        const string vietnameseChars = "ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵĂÂĐÊÔƠƯÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ";
        foreach (var ch in text)
        {
            if (vietnameseChars.IndexOf(ch) >= 0)
            {
                return true;
            }
        }

        return false;
    }

    private static bool ContainsLatinLetters(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        foreach (var ch in text)
        {
            if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'))
            {
                return true;
            }
        }

        return false;
    }

    public static bool IsEnglishCourse(
        string? courseCode,
        IEnumerable<string>? criterionNames = null,
        string? questionContent = null,
        string? academicProgramCode = null)
    {
        if (OralExamination.Domain.Enums.ExamDistributionModes.IsEnglishDistributionCode(academicProgramCode))
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(courseCode))
        {
            return OralExamination.Domain.Enums.ExamDistributionModes.IsEnglishCourseCode(courseCode);
        }

        if (criterionNames != null)
        {
            var names = criterionNames
                .Where(n => !string.IsNullOrWhiteSpace(n))
                .Select(n => n.Trim().ToLowerInvariant())
                .ToList();

            if (names.Count > 0)
            {
                if (names.Any(n => n.Contains("pronunciation") || n.Contains("phát âm")) ||
                    names.Any(n => n.Contains("fluency") || n.Contains("lưu loát") || n.Contains("trôi chảy")) ||
                    (names.Any(n => n.Contains("grammar") || n.Contains("ngữ pháp")) &&
                     names.Any(n => n.Contains("vocabulary") || n.Contains("từ vựng"))))
                {
                    return true;
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(questionContent))
        {
            if (ContainsVietnameseDiacritics(questionContent))
            {
                return false;
            }

            if (ContainsLatinLetters(questionContent))
            {
                return true;
            }
        }

        return false;
    }

    public static string ResolveFollowUpPrompt(
        string? courseCode,
        string? questionFollowUpPrompt,
        string? aiGeneratedFollowUpPrompt,
        int followUpSequence,
        string? weakestCriterionName = null,
        string? weakestCriterionDescription = null,
        IEnumerable<string>? criterionNames = null,
        string? questionContent = null,
        string? sampleAnswer = null,
        string? studentTranscript = null,
        string? originalAnswerTranscript = null,
        IEnumerable<string>? previousFollowUpPrompts = null,
        string? academicProgramCode = null)
    {
        var cleanQuestionContent = string.IsNullOrWhiteSpace(questionContent) ? null : questionContent.Trim();
        var isEnglish = IsEnglishCourse(courseCode, criterionNames, cleanQuestionContent, academicProgramCode);
        var cleanAiPrompt = string.IsNullOrWhiteSpace(aiGeneratedFollowUpPrompt) ? null : aiGeneratedFollowUpPrompt.Trim();

        // Nếu sinh viên vừa báo "không biết" / "I don't know" ở lượt hiện tại, trả về rỗng ngay lập tức
        if (!string.IsNullOrWhiteSpace(studentTranscript) && IsRefusalClause(studentTranscript))
        {
            return string.Empty;
        }

        var previousSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (previousFollowUpPrompts != null)
        {
            foreach (var prev in previousFollowUpPrompts)
            {
                if (!string.IsNullOrWhiteSpace(prev))
                {
                    previousSet.Add(prev.Trim());
                }
            }
        }

        // 1. Chỉ chấp nhận câu hỏi phụ do AI sinh thực tế từ ngữ cảnh câu trả lời và chủ đề câu hỏi
        // (Tuyệt đối không tự cắt ghép chuỗi cơ học từ câu trả lời của sinh viên khi AI không trả về câu hỏi phụ)
        // Đối với môn Tiếng Anh (ENT/ENG), câu hỏi phụ bắt buộc phải bằng Tiếng Anh (không chứa dấu Tiếng Việt).
        if (!string.IsNullOrWhiteSpace(cleanAiPrompt) &&
            !cleanAiPrompt.StartsWith('<') &&
            !GenericBoilerplatePrompts.Contains(cleanAiPrompt) &&
            !previousSet.Contains(cleanAiPrompt) &&
            !string.Equals(cleanAiPrompt, cleanQuestionContent, StringComparison.OrdinalIgnoreCase) &&
            (!isEnglish || !ContainsVietnameseDiacritics(cleanAiPrompt)))
        {
            return cleanAiPrompt;
        }

        return string.Empty;
    }

    private static readonly char[] TrimPunctuationAndSpaceChars =
    [
        '.', '!', '?', ',', ';', ':', '"', '\'', '…', '“', '”', '‘', '’', '(', ')', '[', ']', ' '
    ];

    private static readonly TimeSpan RefusalRegexTimeout = TimeSpan.FromMilliseconds(500);

    private static readonly Regex WhitespaceCollapseRegex = new(
        @"\s+",
        RegexOptions.CultureInvariant | RegexOptions.Compiled,
        RefusalRegexTimeout);

    private static readonly Regex SkipOrPassRefusalRegex = new(
        @"^(?:(?:please|sorry|uh|um)[,\s]+)*(?:i(?:'ll|\s+will|\s+would\s+like\s+to|\s+want\s+to)?\s+)?(?:skip|pass)(?:\s+(?:this|it|question|this\s+question|the\s+question|on\s+this))?(?:[,\s]+please)?$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        RefusalRegexTimeout);

    private static readonly Regex EnglishSelfRefusalRegex = new(
        @"^(?:(?:sorry|honestly|well|uh|um)[,\s]+)*(?:(?:i(?:'m|\s+am)?(?:\s+(?:really|honestly|just))?|i(?:\s+(?:really|honestly|just))?(?:'ve|\s+have)?(?:\s+got)?)\s+)?(?:(?:do\s+not|don'?t)\s+know|not\s+sure|no\s+idea)(?:[,\s]+(?:this|it|that|this\s+question|the\s+question|the\s+answer|about\s+(?:this|it|that)(?:\s+question)?|at\s+all|sorry|sir|ma'?am|teacher|professor))*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        RefusalRegexTimeout);

    private static readonly Regex VietnameseSelfRefusalRegex = new(
        @"^(?:(?:dạ|thưa\s+thầy(?:\s+cô)?|thưa\s+cô|thầy\s+ơi|cô\s+ơi|xin\s+lỗi|câu\s+này|phần\s+này|ý\s+này)[,\s]+)*(?:(?:(?:cho\s+em|em\s+xin|mình\s+xin|tôi\s+xin|em|mình|tôi)\s+)?(?:(?:thật\s+sự\s+)?(?:không|ko|k|chưa)\s+biết(?:\s+rõ)?|(?:xin\s+)?bỏ\s+qua)|(?:em|mình|tôi)\s+(?:chịu(?:\s+thua)?|bó\s+tay))(?:[,\s]+(?:câu\s+này|phần\s+này|ý\s+này|câu\s+hỏi\s+này|đáp\s+án|rồi|thôi|luôn|ạ|nhé|nha|thầy\s+ơi|cô\s+ơi|thầy\s+ạ|cô\s+ạ))*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        RefusalRegexTimeout);

    private static readonly Regex NaturalContinuationMarkerRegex = new(
        @"\b(?:but|however|though|although|if|whether|maybe|perhaps|probably|because|so|could|can\s+you|would\s+you|what\s+about|actually|instead)\b|(?:\bnhưng\b|\btuy\s+nhiên\b|\bcó\s+lẽ\b|\bcó\s+thể\b|\bnếu\b|\bcho\s+em\s+hỏi\b)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled,
        RefusalRegexTimeout);

    private const int MaxShortRefusalWordCount = 12;
    private const int MaxShortRefusalCharLength = 240;

    public static bool IsStudentRefusalOrBlank(string? transcript)
    {
        return string.IsNullOrWhiteSpace(transcript) || IsRefusalClause(transcript);
    }

    private static bool IsRefusalClause(string clause)
    {
        var trimmedInput = clause.Trim();
        if (trimmedInput.Length == 0)
        {
            return true;
        }

        if (trimmedInput.Length > MaxShortRefusalCharLength)
        {
            var trimmedPunctuationOnly = trimmedInput.Trim(TrimPunctuationAndSpaceChars);
            return string.IsNullOrWhiteSpace(trimmedPunctuationOnly);
        }

        try
        {
            var collapsedWhitespace = WhitespaceCollapseRegex.Replace(trimmedInput, " ");
            var normalizedSpacing = collapsedWhitespace.Trim(TrimPunctuationAndSpaceChars);
            if (string.IsNullOrWhiteSpace(normalizedSpacing))
            {
                return true;
            }

            var wordCount = normalizedSpacing.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
            if (wordCount > MaxShortRefusalWordCount
                || NaturalContinuationMarkerRegex.IsMatch(normalizedSpacing))
            {
                return false;
            }

            return SkipOrPassRefusalRegex.IsMatch(normalizedSpacing)
                || EnglishSelfRefusalRegex.IsMatch(normalizedSpacing)
                || VietnameseSelfRefusalRegex.IsMatch(normalizedSpacing);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    public static string AppendFollowUpTagToCot(string? cotTrace, string? followUpPrompt)
    {
        if (string.IsNullOrWhiteSpace(followUpPrompt))
        {
            return cotTrace ?? string.Empty;
        }

        var singleLinePrompt = followUpPrompt.Replace("\r", " ").Replace("\n", " ").Trim();
        if (string.IsNullOrWhiteSpace(cotTrace))
        {
            return $"{CotFollowUpTag} {singleLinePrompt}";
        }

        if (cotTrace.Contains(CotFollowUpTag, StringComparison.OrdinalIgnoreCase))
        {
            return cotTrace;
        }

        return $"{cotTrace}\n{CotFollowUpTag} {singleLinePrompt}";
    }

    public static string? TryExtractFollowUpFromCot(string? cotTrace)
    {
        if (string.IsNullOrWhiteSpace(cotTrace))
        {
            return null;
        }

        var idx = cotTrace.IndexOf(CotFollowUpTag, StringComparison.OrdinalIgnoreCase);
        if (idx < 0)
        {
            return null;
        }

        var start = idx + CotFollowUpTag.Length;
        var remainder = cotTrace[start..];
        var newlineIdx = remainder.IndexOfAny(new[] { '\r', '\n' });
        var extracted = (newlineIdx >= 0 ? remainder[..newlineIdx] : remainder).Trim();
        return string.IsNullOrWhiteSpace(extracted) ? null : extracted;
    }

    public static string? ResolveEvaluationFollowUpPrompt(AiEvaluation? evaluation)
    {
        if (evaluation == null)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(evaluation.FollowUpPrompt))
        {
            return evaluation.FollowUpPrompt.Trim();
        }

        return TryExtractFollowUpFromCot(evaluation.CotTrace);
    }

    public static decimal ComputeEffectiveQuestionScore(
        AiEvaluation? mainEvaluation,
        IReadOnlyList<AiEvaluation> followUpEvaluations)
    {
        if (mainEvaluation == null)
        {
            if (followUpEvaluations != null && followUpEvaluations.Count > 0)
            {
                return Math.Clamp(
                    Math.Round(followUpEvaluations.Average(e => e.TotalScore), 2, MidpointRounding.AwayFromZero),
                    0.0m,
                    10.0m);
            }

            return 0.0m;
        }

        var originalMainScore = Math.Clamp(mainEvaluation.TotalScore, 0.0m, 10.0m);
        if (followUpEvaluations == null || followUpEvaluations.Count == 0)
        {
            return originalMainScore;
        }

        var avgFollowUpScore = followUpEvaluations.Average(e => e.TotalScore);
        var weightedScore = Math.Round(
            originalMainScore * 0.7m + avgFollowUpScore * 0.3m,
            2,
            MidpointRounding.AwayFromZero);

        var mainDetails = mainEvaluation.Details?.ToList();
        if (mainDetails != null && mainDetails.Count > 0)
        {
            decimal mergedSum = 0.0m;
            foreach (var mainDetail in mainDetails)
            {
                decimal bestCritScore = mainDetail.Score;
                decimal maxCritScore = mainDetail.Criterion?.MaxScore > 0m
                    ? mainDetail.Criterion.MaxScore
                    : 10.0m;

                foreach (var fuEval in followUpEvaluations)
                {
                    if (fuEval.Details == null || fuEval.Details.Count == 0)
                    {
                        continue;
                    }

                    var matchedFuDetail = fuEval.Details.FirstOrDefault(
                        d => d.CriterionId == mainDetail.CriterionId && mainDetail.CriterionId != Guid.Empty);
                    if (matchedFuDetail != null && matchedFuDetail.Score > bestCritScore)
                    {
                        bestCritScore = Math.Clamp(
                            Math.Round(matchedFuDetail.Score, 2, MidpointRounding.AwayFromZero),
                            0.0m,
                            maxCritScore);
                    }
                }

                mergedSum += bestCritScore;
            }

            mergedSum = Math.Round(mergedSum, 2, MidpointRounding.AwayFromZero);
            if (mergedSum > originalMainScore)
            {
                return Math.Clamp(mergedSum, 0.0m, 10.0m);
            }

            if (avgFollowUpScore >= originalMainScore)
            {
                return mainDetails.Count > 1
                    ? Math.Clamp(Math.Max(originalMainScore, mergedSum), 0.0m, 10.0m)
                    : Math.Clamp(Math.Max(originalMainScore, followUpEvaluations.Max(e => e.TotalScore)), 0.0m, 10.0m);
            }

            return Math.Clamp(Math.Max(originalMainScore, weightedScore), 0.0m, 10.0m);
        }

        if (avgFollowUpScore >= originalMainScore)
        {
            return Math.Clamp(Math.Max(originalMainScore, followUpEvaluations.Max(e => e.TotalScore)), 0.0m, 10.0m);
        }

        return Math.Clamp(Math.Max(originalMainScore, weightedScore), 0.0m, 10.0m);
    }
}
