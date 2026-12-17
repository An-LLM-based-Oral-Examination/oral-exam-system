using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Infrastructure.Services;

public readonly record struct GroundingEvaluationResult(
    int ScoredCriteriaCount,
    int GroundedCount,
    int FabricatedCount,
    int MissingQuoteCount,
    decimal GroundingRatio,
    bool HasFabricatedQuote);

public enum Round1GateDecision
{
    EarlyExit,
    EnterRound2,
    DirectLecturerEscalation
}

public enum CouncilConfidenceBranch
{
    R1Agreement,
    R1Moderate,
    R2Converged,
    EscalatedOrDiverged,
    R2PartialFailure,
    DegradedSingleVendor
}

public sealed record DivergentCriterionInfo(
    string CriterionId,
    string CriterionName,
    decimal ScoreA,
    decimal ScoreB,
    decimal Delta,
    bool GroundingFailedA,
    bool GroundingFailedB);

public sealed record Round1GateEvaluation(
    Round1GateDecision Decision,
    decimal Delta1,
    decimal MaxCriterionDelta,
    bool CrossedPassFail,
    bool GroundingFailedA,
    bool GroundingFailedB,
    IReadOnlyList<DivergentCriterionInfo> DivergentCriteria);

public sealed record Round2ConvergenceEvaluation(
    bool Converged,
    decimal Delta2,
    decimal ShiftA,
    decimal ShiftB,
    bool FlipFlopTriggered,
    bool CrossedPassFail,
    bool GroundingFailedA,
    bool GroundingFailedB,
    bool IsSuspicious,
    string? SuspiciousReason);

public sealed record GroundingWeightedResult(
    List<GradingDetailDto> Details,
    decimal TotalScore,
    decimal WeightA,
    decimal WeightB);

public sealed record NormalizedJudgeScoreResult(
    List<GradingDetailDto> Details,
    decimal TotalScore);

public static class AiGradingReliabilityEvaluator
{
    public const decimal GroundingOverlapThreshold = 0.60m;
    public const decimal DualPassBorderlineMinScore = 3.5m;
    public const decimal DualPassBorderlineMaxScore = 5.5m;
    public const decimal DualPassConfidenceTriggerThreshold = 0.78m;
    public const decimal DualPassAgreementThreshold = 0.50m;
    public const decimal DualPassDisagreementThreshold = 1.00m;
    public const decimal DualPassTransientFallbackCap = 0.68m;
    public const decimal CouncilEscalationDeltaThreshold = 2.00m;
    public const decimal CouncilEarlyExitTotalDeltaThreshold = 1.00m;
    public const decimal CouncilEarlyExitCriterionDeltaThreshold = 1.00m;
    public const decimal CouncilDivergentCriterionThreshold = 0.50m;
    public const decimal CouncilPassFailThreshold = 5.00m;
    public const decimal CouncilFlipFlopThreshold = 1.50m;
    public const decimal CouncilR2ConvergenceThreshold = 1.00m;
    public const decimal CouncilGroundingWeightShiftThreshold = 0.25m;

    private static readonly HashSet<string> FillerStopWords = new(StringComparer.Ordinal)
    {
        "uh", "um", "er", "ah", "mm", "hm", "ừ", "ờ", "ừm", "ờm"
    };

    public static GroundingEvaluationResult EvaluateGrounding(
        string? transcript,
        IReadOnlyList<GradingDetailDto>? details,
        bool strictSingleModel = false)
    {
        if (details is null || details.Count == 0)
        {
            return new GroundingEvaluationResult(0, 0, 0, 0, 1.0m, false);
        }

        var hasTranscript = !string.IsNullOrWhiteSpace(transcript);
        var (exactTranscriptTokens, foldedTranscriptTokens) = BuildTranscriptTokenSets(transcript);

        int scoredCriteriaCount = 0;
        int groundedCount = 0;
        int fabricatedCount = 0;
        int missingQuoteCount = 0;

        foreach (var detail in details)
        {
            if (detail is null || detail.Score <= 0m)
            {
                continue;
            }

            scoredCriteriaCount++;

            if (string.IsNullOrWhiteSpace(detail.EvidenceQuote))
            {
                missingQuoteCount++;
                continue;
            }

            var quoteTokens = TokenizeNormalized(detail.EvidenceQuote);
            if (quoteTokens.Count == 0 || !hasTranscript)
            {
                fabricatedCount++;
                continue;
            }

            int matchedTokens = 0;
            foreach (var token in quoteTokens)
            {
                if (exactTranscriptTokens.Contains(token)
                    || foldedTranscriptTokens.Contains(RemoveVietnameseDiacritics(token)))
                {
                    matchedTokens++;
                }
            }

            var overlap = (decimal)matchedTokens / quoteTokens.Count;
            if (overlap >= GroundingOverlapThreshold)
            {
                groundedCount++;
            }
            else
            {
                fabricatedCount++;
            }
        }

        if (scoredCriteriaCount == 0)
        {
            return new GroundingEvaluationResult(0, 0, 0, 0, 1.0m, false);
        }

        var evaluatedQuotesCount = groundedCount + fabricatedCount;
        decimal groundingRatio;
        if (evaluatedQuotesCount > 0)
        {
            groundingRatio = Math.Round(
                (decimal)groundedCount / scoredCriteriaCount,
                4,
                MidpointRounding.AwayFromZero);
        }
        else if (strictSingleModel && hasTranscript)
        {
            groundingRatio = 0.0m;
        }
        else
        {
            // Backward compatibility: legacy non-strict callers or mocks without EvidenceQuote.
            groundingRatio = 1.0m;
        }

        return new GroundingEvaluationResult(
            ScoredCriteriaCount: scoredCriteriaCount,
            GroundedCount: groundedCount,
            FabricatedCount: fabricatedCount,
            MissingQuoteCount: missingQuoteCount,
            GroundingRatio: groundingRatio,
            HasFabricatedQuote: fabricatedCount > 0);
    }

    public static bool IsGroundingFailure(
        GroundingEvaluationResult grounding,
        bool strictSingleModel,
        bool hasNonEmptyTranscript)
    {
        if (grounding.HasFabricatedQuote)
        {
            return true;
        }

        return strictSingleModel
            && hasNonEmptyTranscript
            && grounding.ScoredCriteriaCount > 0
            && grounding.MissingQuoteCount == grounding.ScoredCriteriaCount;
    }

    public static decimal ComputeCompositeConfidence(
        decimal rawLlmConfidence,
        decimal rawLlmDeclaredScore,
        decimal computedDetailsSum,
        GroundingEvaluationResult grounding,
        bool strictSingleModel,
        bool hasNonEmptyTranscript,
        decimal? sttConfidenceScore,
        decimal? transcriptEditRatio,
        decimal? dualPassDelta = null,
        bool enableBorderlineDualPass = false)
    {
        var clampedLlmConfidence = Math.Clamp(rawLlmConfidence, 0.0m, 1.0m);
        var dampedLlmSignal = Math.Min(clampedLlmConfidence, 0.85m);
        var evaluatedQuotesCount = grounding.GroundedCount + grounding.FabricatedCount;
        var groundingFailed = IsGroundingFailure(grounding, strictSingleModel, hasNonEmptyTranscript);

        // 1. Objective grounding-weighted base instead of blindly trusting LLM's self-reported 0.95.
        decimal confidence;
        if (grounding.ScoredCriteriaCount > 0 && evaluatedQuotesCount > 0)
        {
            confidence = (0.35m * dampedLlmSignal) + (0.55m * grounding.GroundingRatio);
        }
        else if (groundingFailed)
        {
            confidence = 0.35m * dampedLlmSignal;
        }
        else if ((strictSingleModel || enableBorderlineDualPass)
            && grounding.ScoredCriteriaCount > 0
            && evaluatedQuotesCount == 0)
        {
            confidence = 0.35m * dampedLlmSignal;
        }
        else
        {
            confidence = clampedLlmConfidence;
        }

        // 2. Internal math consistency penalty between LLM declared score and normalized detail sum.
        var mathDelta = Math.Abs(rawLlmDeclaredScore - computedDetailsSum);
        if (mathDelta >= 1.5m)
        {
            confidence -= 0.18m;
        }
        else if (mathDelta >= 0.75m)
        {
            confidence -= 0.08m;
        }

        // 3. Dual-pass agreement bonus (applied before hard quality/disagreement caps).
        if (dualPassDelta.HasValue && dualPassDelta.Value <= DualPassAgreementThreshold)
        {
            confidence += 0.08m;
        }

        // 4. Hard caps for grounding failure, noisy STT/edited transcripts, and dual-pass divergence.
        if (groundingFailed)
        {
            confidence = Math.Min(confidence, 0.68m);
        }

        if (sttConfidenceScore.HasValue)
        {
            if (sttConfidenceScore.Value < 0.60m)
            {
                confidence = Math.Min(confidence, 0.68m);
            }
            else if (sttConfidenceScore.Value < 0.75m)
            {
                confidence = Math.Min(confidence, 0.78m);
            }
        }

        if (transcriptEditRatio.HasValue)
        {
            if (transcriptEditRatio.Value > 0.30m)
            {
                confidence = Math.Min(confidence, 0.65m);
            }
            else if (transcriptEditRatio.Value > 0.15m)
            {
                confidence = Math.Min(confidence, 0.78m);
            }
        }

        if (dualPassDelta.HasValue && dualPassDelta.Value >= DualPassDisagreementThreshold)
        {
            confidence = Math.Min(confidence, 0.60m);
        }

        return Math.Clamp(Math.Round(confidence, 2, MidpointRounding.AwayFromZero), 0.00m, 1.00m);
    }

    public static bool ShouldRunDualPass(
        AiGradingRequest? request,
        decimal score,
        decimal compositeConfidence,
        GroundingEvaluationResult grounding,
        bool isZeroRefusal)
    {
        if (request is null || !request.EnableBorderlineDualPass || isZeroRefusal)
        {
            return false;
        }

        if (score >= DualPassBorderlineMinScore && score <= DualPassBorderlineMaxScore)
        {
            return true;
        }

        if (compositeConfidence < DualPassConfidenceTriggerThreshold)
        {
            return true;
        }

        return grounding.HasFabricatedQuote;
    }

    public static NormalizedJudgeScoreResult NormalizeAdaptiveHybridDetails(
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? rawDetails,
        decimal rawDeclaredScore = 0m,
        bool isEnglishCourse = false)
    {
        if (criteria is null || criteria.Count == 0)
        {
            var fallbackTotal = Math.Clamp(Math.Round(rawDeclaredScore, 2, MidpointRounding.AwayFromZero), 0.00m, 10.00m);
            return new NormalizedJudgeScoreResult([], fallbackTotal);
        }

        var normalizedDetails = new List<GradingDetailDto>(criteria.Count);
        var totalCriteriaMax = 0m;
        foreach (var criterion in criteria)
        {
            if (criterion.MaxScore > 0m)
            {
                totalCriteriaMax += criterion.MaxScore;
            }
        }

        if (rawDetails is not null && rawDetails.Count > 0)
        {
            var matchedByCriterion = MatchDetailsToCriteria(criteria, rawDetails);
            for (var i = 0; i < criteria.Count; i++)
            {
                var criterion = criteria[i];
                var matched = matchedByCriterion[i];
                var maxScore = Math.Max(0m, criterion.MaxScore);
                var (normalizedScore, bandPercent) = NormalizeSingleCriterionHybrid(
                    maxScore,
                    totalCriteriaMax,
                    criteria.Count,
                    matched?.Score ?? 0m,
                    matched?.BandPercent);

                var comment = !string.IsNullOrWhiteSpace(matched?.Comment)
                    ? matched!.Comment.Trim()
                    : BuildDefaultCriterionComment(criterion.Name, normalizedScore, maxScore, isEnglishCourse);

                normalizedDetails.Add(new GradingDetailDto
                {
                    CriterionId = criterion.Id,
                    EvidenceQuote = string.IsNullOrWhiteSpace(matched?.EvidenceQuote) ? null : matched!.EvidenceQuote.Trim(),
                    MissingOrWrongPoints = string.IsNullOrWhiteSpace(matched?.MissingOrWrongPoints) ? null : matched!.MissingOrWrongPoints.Trim(),
                    BandPercent = bandPercent,
                    Score = normalizedScore,
                    Comment = comment
                });
            }
        }
        else
        {
            var targetScaleSum = (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m && rawDeclaredScore > totalCriteriaMax)
                ? rawDeclaredScore * (totalCriteriaMax / 10.0m)
                : rawDeclaredScore;
            var runningSum = 0.0m;

            for (var i = 0; i < criteria.Count; i++)
            {
                var criterion = criteria[i];
                var maxScore = Math.Max(0m, criterion.MaxScore);
                decimal allocatedRaw;
                if (totalCriteriaMax <= 0.0m || targetScaleSum <= 0.0m || maxScore <= 0.0m)
                {
                    allocatedRaw = 0.0m;
                }
                else if (i == criteria.Count - 1)
                {
                    allocatedRaw = Math.Clamp(targetScaleSum - runningSum, 0.0m, maxScore);
                }
                else
                {
                    allocatedRaw = Math.Clamp(targetScaleSum * (maxScore / totalCriteriaMax), 0.0m, maxScore);
                    runningSum += allocatedRaw;
                }

                var (normalizedScore, bandPercent) = NormalizeSingleCriterionHybrid(
                    maxScore,
                    totalCriteriaMax,
                    criteria.Count,
                    allocatedRaw,
                    rawBandPercent: null);

                normalizedDetails.Add(new GradingDetailDto
                {
                    CriterionId = criterion.Id,
                    BandPercent = bandPercent,
                    Score = normalizedScore,
                    Comment = BuildDefaultCriterionComment(criterion.Name, normalizedScore, maxScore, isEnglishCourse)
                });
            }
        }

        var sumNormalized = 0.0m;
        foreach (var detail in normalizedDetails)
        {
            sumNormalized += detail.Score;
        }

        var totalScore = ComputeScaledTotalScore(sumNormalized, totalCriteriaMax);
        return new NormalizedJudgeScoreResult(normalizedDetails, totalScore);
    }

    public static Round1GateEvaluation EvaluateRound1Gate(
        IReadOnlyList<AiGradingCriterion>? criteria,
        decimal scoreA,
        IReadOnlyList<GradingDetailDto>? detailsA,
        GroundingEvaluationResult groundingA,
        decimal scoreB,
        IReadOnlyList<GradingDetailDto>? detailsB,
        GroundingEvaluationResult groundingB,
        bool hasNonEmptyTranscript,
        string? transcript = null)
    {
        var delta1 = Math.Round(Math.Abs(scoreA - scoreB), 2, MidpointRounding.AwayFromZero);
        var crossedPassFail = (scoreA < CouncilPassFailThreshold) != (scoreB < CouncilPassFailThreshold);
        var groundingFailedA = IsGroundingFailure(groundingA, strictSingleModel: true, hasNonEmptyTranscript);
        var groundingFailedB = IsGroundingFailure(groundingB, strictSingleModel: true, hasNonEmptyTranscript);

        var comparisons = BuildCriterionComparisons(
            criteria,
            detailsA,
            detailsB,
            groundingFailedA,
            groundingFailedB,
            hasNonEmptyTranscript,
            transcript);

        var maxCriterionDelta = 0.00m;
        foreach (var item in comparisons)
        {
            if (item.Delta > maxCriterionDelta)
            {
                maxCriterionDelta = item.Delta;
            }
        }

        Round1GateDecision decision;
        if (delta1 >= CouncilEscalationDeltaThreshold || crossedPassFail)
        {
            decision = Round1GateDecision.DirectLecturerEscalation;
        }
        else if (delta1 < CouncilEarlyExitTotalDeltaThreshold
            && maxCriterionDelta <= CouncilEarlyExitCriterionDeltaThreshold
            && !crossedPassFail
            && !groundingFailedA
            && !groundingFailedB)
        {
            decision = Round1GateDecision.EarlyExit;
        }
        else
        {
            decision = Round1GateDecision.EnterRound2;
        }

        var divergentCriteria = new List<DivergentCriterionInfo>();
        foreach (var item in comparisons)
        {
            if (item.Delta > CouncilDivergentCriterionThreshold || item.GroundingFailedA || item.GroundingFailedB)
            {
                divergentCriteria.Add(item);
            }
        }

        if (decision == Round1GateDecision.EnterRound2 && divergentCriteria.Count == 0)
        {
            foreach (var item in comparisons)
            {
                if (item.Delta > 0m)
                {
                    divergentCriteria.Add(item);
                }
            }

            if (divergentCriteria.Count == 0 && comparisons.Count > 0)
            {
                divergentCriteria.AddRange(comparisons);
            }
        }

        return new Round1GateEvaluation(
            Decision: decision,
            Delta1: delta1,
            MaxCriterionDelta: maxCriterionDelta,
            CrossedPassFail: crossedPassFail,
            GroundingFailedA: groundingFailedA,
            GroundingFailedB: groundingFailedB,
            DivergentCriteria: divergentCriteria);
    }

    public static Round2ConvergenceEvaluation EvaluateRound2Convergence(
        decimal r1ScoreA,
        decimal r1ScoreB,
        decimal r2ScoreA,
        GroundingEvaluationResult r2GroundingA,
        decimal r2ScoreB,
        GroundingEvaluationResult r2GroundingB,
        bool hasNonEmptyTranscript)
    {
        var shiftA = Math.Round(Math.Abs(r2ScoreA - r1ScoreA), 2, MidpointRounding.AwayFromZero);
        var shiftB = Math.Round(Math.Abs(r2ScoreB - r1ScoreB), 2, MidpointRounding.AwayFromZero);
        var flipFlopTriggered = shiftA >= CouncilFlipFlopThreshold || shiftB >= CouncilFlipFlopThreshold;
        var delta2 = Math.Round(Math.Abs(r2ScoreA - r2ScoreB), 2, MidpointRounding.AwayFromZero);
        var crossedPassFail = (r2ScoreA < CouncilPassFailThreshold) != (r2ScoreB < CouncilPassFailThreshold);
        var groundingFailedA = IsGroundingFailure(r2GroundingA, strictSingleModel: true, hasNonEmptyTranscript);
        var groundingFailedB = IsGroundingFailure(r2GroundingB, strictSingleModel: true, hasNonEmptyTranscript);

        var diverged = flipFlopTriggered
            || delta2 >= CouncilR2ConvergenceThreshold
            || crossedPassFail
            || groundingFailedA
            || groundingFailedB;

        string? suspiciousReason = null;
        if (diverged)
        {
            var reasons = new List<string>(4);
            if (flipFlopTriggered)
            {
                reasons.Add($"dao động điểm bất thường ở Round 2 (ShiftA={shiftA:0.00}, ShiftB={shiftB:0.00} >= {CouncilFlipFlopThreshold:0.00})");
            }

            if (delta2 >= CouncilR2ConvergenceThreshold)
            {
                reasons.Add($"hai giám khảo vẫn chênh lệch sau Round 2 (Δ2={delta2:0.00} >= {CouncilR2ConvergenceThreshold:0.00})");
            }

            if (crossedPassFail)
            {
                reasons.Add($"hai giám khảo khác ngưỡng đạt/rớt {CouncilPassFailThreshold:0.0} sau Round 2 ({r2ScoreA:0.00} vs {r2ScoreB:0.00})");
            }

            if (groundingFailedA || groundingFailedB)
            {
                reasons.Add("trích dẫn bằng chứng (EvidenceQuote) ở Round 2 không khớp câu trả lời gốc");
            }

            suspiciousReason = $"Hội đồng chấm hai mô hình chưa hội tụ sau Round 2: {string.Join("; ", reasons)}.";
        }

        return new Round2ConvergenceEvaluation(
            Converged: !diverged,
            Delta2: delta2,
            ShiftA: shiftA,
            ShiftB: shiftB,
            FlipFlopTriggered: flipFlopTriggered,
            CrossedPassFail: crossedPassFail,
            GroundingFailedA: groundingFailedA,
            GroundingFailedB: groundingFailedB,
            IsSuspicious: diverged,
            SuspiciousReason: suspiciousReason);
    }

    public static bool IsPronunciationCriterion(string? criterionName)
    {
        if (string.IsNullOrWhiteSpace(criterionName))
        {
            return false;
        }

        var normalized = criterionName.Trim().ToLowerInvariant();
        return normalized.Contains("pronunciation", StringComparison.Ordinal)
            || normalized.Contains("phát âm", StringComparison.Ordinal)
            || normalized.Contains("phat am", StringComparison.Ordinal);
    }

    public static (bool IsDiscrepant, string? Reason) EvaluatePronunciationAzureDiscrepancy(
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? weightedDetails,
        PronunciationAssessmentSnapshot? assessment)
    {
        if (assessment is null || criteria is null || criteria.Count == 0 || weightedDetails is null || weightedDetails.Count == 0)
        {
            return (false, null);
        }

        var matched = MatchDetailsToCriteria(criteria, weightedDetails);
        for (var i = 0; i < criteria.Count; i++)
        {
            var criterion = criteria[i];
            if (!IsPronunciationCriterion(criterion.Name) || criterion.MaxScore <= 0m)
            {
                continue;
            }

            var detail = matched[i];
            if (detail is null)
            {
                continue;
            }

            var (minRatio, maxRatio) = assessment.PronunciationScore switch
            {
                >= 85m => (0.875m, 1.000m),
                >= 70m => (0.625m, 0.875m),
                >= 55m => (0.375m, 0.625m),
                >= 40m => (0.125m, 0.375m),
                _ => (0.000m, 0.125m)
            };

            var expectedMin = Math.Round(criterion.MaxScore * minRatio, 2, MidpointRounding.AwayFromZero);
            var expectedMax = Math.Round(criterion.MaxScore * maxRatio, 2, MidpointRounding.AwayFromZero);
            var tolerance = Math.Round(criterion.MaxScore * 0.25m, 2, MidpointRounding.AwayFromZero);

            if (detail.Score < expectedMin - tolerance || detail.Score > expectedMax + tolerance)
            {
                var reason = FormattableString.Invariant(
                    $"[AZURE_PRONUNCIATION_DELTA] Điểm tiêu chí '{criterion.Name}' ({detail.Score:0.00}/{criterion.MaxScore:0.00}đ) lệch quá {tolerance:0.00}đ (25% thang điểm) so với khung Azure Speech ({expectedMin:0.00}–{expectedMax:0.00}đ, PronScore={assessment.PronunciationScore:0.0}/100); cần Giảng viên hậu kiểm.");
                return (true, reason);
            }
        }

        return (false, null);
    }

    public static GroundingWeightedResult ComputeGroundingWeightedDetails(
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? detailsA,
        GroundingEvaluationResult groundingA,
        IReadOnlyList<GradingDetailDto>? detailsB,
        GroundingEvaluationResult groundingB,
        bool preferAudioNativeJudgeForPronunciation = false)
    {
        decimal weightA;
        decimal weightB;
        if (Math.Abs(groundingA.GroundingRatio - groundingB.GroundingRatio) >= CouncilGroundingWeightShiftThreshold)
        {
            weightA = groundingA.GroundingRatio > groundingB.GroundingRatio ? 0.60m : 0.40m;
            weightB = 1.00m - weightA;
        }
        else
        {
            weightA = 0.50m;
            weightB = 0.50m;
        }

        if (criteria is null || criteria.Count == 0)
        {
            return new GroundingWeightedResult([], 0.00m, weightA, weightB);
        }

        var matchedA = MatchDetailsToCriteria(criteria, detailsA);
        var matchedB = MatchDetailsToCriteria(criteria, detailsB);
        var weightedDetails = new List<GradingDetailDto>(criteria.Count);
        var totalCriteriaMax = 0.0m;
        var sumWeighted = 0.0m;

        for (var i = 0; i < criteria.Count; i++)
        {
            var criterion = criteria[i];
            var maxScore = Math.Max(0m, criterion.MaxScore);
            totalCriteriaMax += maxScore;

            var dA = matchedA[i];
            var dB = matchedB[i];
            var scoreA = dA?.Score ?? 0m;
            var scoreB = dB?.Score ?? 0m;
            var useAudioPronWeights = preferAudioNativeJudgeForPronunciation && IsPronunciationCriterion(criterion.Name);
            var criterionWeightA = useAudioPronWeights ? 0.80m : weightA;
            var criterionWeightB = useAudioPronWeights ? 0.20m : weightB;
            var finalDetailScore = Math.Clamp(
                Math.Round((criterionWeightA * scoreA) + (criterionWeightB * scoreB), 2, MidpointRounding.AwayFromZero),
                0.0m,
                maxScore);

            sumWeighted += finalDetailScore;

            var preferA = criterionWeightA >= criterionWeightB;
            var primaryDetail = preferA ? dA : dB;
            var secondaryDetail = preferA ? dB : dA;

            var evidenceQuote = !string.IsNullOrWhiteSpace(primaryDetail?.EvidenceQuote)
                ? primaryDetail!.EvidenceQuote!.Trim()
                : (!string.IsNullOrWhiteSpace(secondaryDetail?.EvidenceQuote) ? secondaryDetail!.EvidenceQuote!.Trim() : null);

            var missingOrWrong = CombineNonEmptyText(primaryDetail?.MissingOrWrongPoints, secondaryDetail?.MissingOrWrongPoints);
            var comment = !string.IsNullOrWhiteSpace(primaryDetail?.Comment)
                ? primaryDetail!.Comment.Trim()
                : (!string.IsNullOrWhiteSpace(secondaryDetail?.Comment)
                    ? secondaryDetail!.Comment.Trim()
                    : $"Đạt {finalDetailScore:0.00}/{maxScore:0.00}đ cho tiêu chí '{criterion.Name}'.");

            weightedDetails.Add(new GradingDetailDto
            {
                CriterionId = criterion.Id,
                EvidenceQuote = evidenceQuote,
                MissingOrWrongPoints = missingOrWrong,
                BandPercent = primaryDetail?.BandPercent ?? secondaryDetail?.BandPercent,
                Score = finalDetailScore,
                Comment = comment
            });
        }

        var totalScore = ComputeScaledTotalScore(sumWeighted, totalCriteriaMax);
        return new GroundingWeightedResult(weightedDetails, totalScore, weightA, weightB);
    }

    public static decimal ComputeCouncilCompositeConfidence(
        CouncilConfidenceBranch branch,
        decimal rawConfidenceA,
        decimal? rawConfidenceB,
        GroundingEvaluationResult groundingA,
        GroundingEvaluationResult? groundingB,
        decimal delta,
        decimal? sttConfidenceScore,
        decimal? transcriptEditRatio)
    {
        var clampedA = Math.Clamp(rawConfidenceA, 0.0m, 1.0m);
        var avgRawLlm = rawConfidenceB.HasValue
            ? (clampedA + Math.Clamp(rawConfidenceB.Value, 0.0m, 1.0m)) / 2m
            : clampedA;
        var dampedLlm = Math.Min(avgRawLlm, 0.90m);
        var avgGrounding = groundingB.HasValue
            ? (groundingA.GroundingRatio + groundingB.Value.GroundingRatio) / 2m
            : groundingA.GroundingRatio;
        var nonNegativeDelta = Math.Max(0.0m, delta);

        decimal confidence = branch switch
        {
            CouncilConfidenceBranch.R1Agreement => Math.Clamp(
                0.85m + (0.04m * dampedLlm) + (0.04m * avgGrounding) + (0.02m * (1.0m - (Math.Min(nonNegativeDelta, 0.50m) / 0.50m))),
                0.85m,
                0.95m),

            CouncilConfidenceBranch.R1Moderate => Math.Clamp(
                0.75m + (0.03m * dampedLlm) + (0.02m * avgGrounding) + (0.02m * Math.Clamp(1.0m - ((nonNegativeDelta - 0.50m) / 0.50m), 0m, 1m)),
                0.75m,
                0.82m),

            CouncilConfidenceBranch.R2Converged => Math.Clamp(
                0.75m + (0.02m * dampedLlm) + (0.02m * avgGrounding) + (0.03m * Math.Clamp(1.0m - (Math.Min(nonNegativeDelta, 1.00m) / 1.00m), 0m, 1m)),
                0.75m,
                0.82m),

            CouncilConfidenceBranch.EscalatedOrDiverged => Math.Clamp(
                0.45m + (0.10m * avgGrounding) + (0.05m * dampedLlm),
                0.35m,
                0.60m),

            CouncilConfidenceBranch.R2PartialFailure => Math.Clamp(
                0.55m + (0.06m * avgGrounding) + (0.04m * dampedLlm),
                0.45m,
                0.65m),

            CouncilConfidenceBranch.DegradedSingleVendor => Math.Clamp(
                0.58m + (0.06m * groundingA.GroundingRatio) + (0.04m * dampedLlm),
                0.45m,
                0.68m),

            _ => 0.60m
        };

        // Post-Band STT & TranscriptEditRatio Hard Caps (strictly AFTER branch band clamping).
        if (sttConfidenceScore.HasValue)
        {
            if (sttConfidenceScore.Value < 0.60m)
            {
                confidence = Math.Min(confidence, 0.68m);
            }
            else if (sttConfidenceScore.Value < 0.75m)
            {
                confidence = Math.Min(confidence, 0.78m);
            }
        }

        if (transcriptEditRatio.HasValue)
        {
            if (transcriptEditRatio.Value > 0.30m)
            {
                confidence = Math.Min(confidence, 0.65m);
            }
            else if (transcriptEditRatio.Value > 0.15m)
            {
                confidence = Math.Min(confidence, 0.78m);
            }
        }

        return Math.Clamp(Math.Round(confidence, 2, MidpointRounding.AwayFromZero), 0.00m, 1.00m);
    }

    private static (decimal Score, int? BandPercent) NormalizeSingleCriterionHybrid(
        decimal maxScore,
        decimal totalCriteriaMax,
        int criteriaCount,
        decimal rawScore,
        int? rawBandPercent)
    {
        if (maxScore <= 0m)
        {
            return (0.00m, 0);
        }

        if (maxScore <= 5.0m)
        {
            int bandPercent;
            if (rawBandPercent.HasValue)
            {
                var clampedPct = Math.Clamp(rawBandPercent.Value, 0, 100);
                bandPercent = Math.Clamp((int)(Math.Round(clampedPct / 25m, 0, MidpointRounding.AwayFromZero) * 25m), 0, 100);
            }
            else
            {
                var adjustedRaw = rawScore;
                if (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m && criteriaCount == 1
                    && adjustedRaw > maxScore && adjustedRaw <= 10.0m)
                {
                    adjustedRaw *= maxScore / 10.0m;
                }

                var clampedRaw = Math.Clamp(adjustedRaw, 0m, maxScore);
                var ratio = clampedRaw / maxScore;
                bandPercent = Math.Clamp((int)(Math.Round((ratio * 100m) / 25m, 0, MidpointRounding.AwayFromZero) * 25m), 0, 100);
            }

            var snappedScore = Math.Clamp(
                Math.Round(maxScore * (bandPercent / 100m), 2, MidpointRounding.AwayFromZero),
                0.00m,
                maxScore);
            return (snappedScore, bandPercent);
        }

        var continuousRaw = rawScore;
        if (continuousRaw == 0m && rawBandPercent is > 0)
        {
            continuousRaw = maxScore * (Math.Clamp(rawBandPercent.Value, 0, 100) / 100m);
        }

        var clampedContinuous = Math.Clamp(continuousRaw, 0m, maxScore);
        var halfStepScore = Math.Clamp(
            Math.Round(clampedContinuous * 2m, 0, MidpointRounding.AwayFromZero) / 2m,
            0.00m,
            maxScore);
        return (halfStepScore, rawBandPercent);
    }

    private static decimal ComputeScaledTotalScore(decimal detailsSum, decimal totalCriteriaMax)
    {
        if (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m)
        {
            return Math.Clamp(
                Math.Round((detailsSum / totalCriteriaMax) * 10.0m, 2, MidpointRounding.AwayFromZero),
                0.00m,
                10.00m);
        }

        return Math.Clamp(
            Math.Round(detailsSum, 2, MidpointRounding.AwayFromZero),
            0.00m,
            10.00m);
    }

    private static GradingDetailDto?[] MatchDetailsToCriteria(
        IReadOnlyList<AiGradingCriterion> criteria,
        IReadOnlyList<GradingDetailDto>? rawDetails)
    {
        var matched = new GradingDetailDto?[criteria.Count];
        if (rawDetails is null || rawDetails.Count == 0)
        {
            return matched;
        }

        var usedIndices = new HashSet<int>();

        for (var i = 0; i < criteria.Count; i++)
        {
            var criterion = criteria[i];
            var matchedIdx = -1;

            if (!string.IsNullOrWhiteSpace(criterion.Id))
            {
                var targetId = criterion.Id.Trim();
                for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                {
                    if (usedIndices.Contains(rIdx)) continue;
                    var candidateId = rawDetails[rIdx]?.CriterionId?.Trim();
                    if (string.Equals(candidateId, targetId, StringComparison.OrdinalIgnoreCase))
                    {
                        matchedIdx = rIdx;
                        break;
                    }
                }
            }

            if (matchedIdx < 0 && !string.IsNullOrWhiteSpace(criterion.Name))
            {
                var targetName = criterion.Name.Trim();
                for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                {
                    if (usedIndices.Contains(rIdx)) continue;
                    var candidateId = rawDetails[rIdx]?.CriterionId?.Trim();
                    if (string.Equals(candidateId, targetName, StringComparison.OrdinalIgnoreCase))
                    {
                        matchedIdx = rIdx;
                        break;
                    }
                }
            }

            if (matchedIdx >= 0)
            {
                usedIndices.Add(matchedIdx);
                matched[i] = rawDetails[matchedIdx];
            }
        }

        for (var i = 0; i < criteria.Count; i++)
        {
            if (matched[i] is null && i < rawDetails.Count && !usedIndices.Contains(i))
            {
                usedIndices.Add(i);
                matched[i] = rawDetails[i];
            }
        }

        return matched;
    }

    private static List<DivergentCriterionInfo> BuildCriterionComparisons(
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? detailsA,
        IReadOnlyList<GradingDetailDto>? detailsB,
        bool overallGroundingFailedA,
        bool overallGroundingFailedB,
        bool hasNonEmptyTranscript,
        string? transcript)
    {
        var list = new List<DivergentCriterionInfo>();
        if (criteria is not null && criteria.Count > 0)
        {
            var matchedA = MatchDetailsToCriteria(criteria, detailsA);
            var matchedB = MatchDetailsToCriteria(criteria, detailsB);

            for (var i = 0; i < criteria.Count; i++)
            {
                var c = criteria[i];
                var dA = matchedA[i];
                var dB = matchedB[i];
                var sA = dA?.Score ?? 0m;
                var sB = dB?.Score ?? 0m;
                var delta = Math.Round(Math.Abs(sA - sB), 2, MidpointRounding.AwayFromZero);

                var failA = IsCriterionGroundingFailure(dA, overallGroundingFailedA, hasNonEmptyTranscript, transcript);
                var failB = IsCriterionGroundingFailure(dB, overallGroundingFailedB, hasNonEmptyTranscript, transcript);

                list.Add(new DivergentCriterionInfo(
                    CriterionId: c.Id,
                    CriterionName: c.Name,
                    ScoreA: sA,
                    ScoreB: sB,
                    Delta: delta,
                    GroundingFailedA: failA,
                    GroundingFailedB: failB));
            }

            return list;
        }

        var count = Math.Max(detailsA?.Count ?? 0, detailsB?.Count ?? 0);
        for (var i = 0; i < count; i++)
        {
            var dA = detailsA is not null && i < detailsA.Count ? detailsA[i] : null;
            var dB = detailsB is not null && i < detailsB.Count ? detailsB[i] : null;
            var sA = dA?.Score ?? 0m;
            var sB = dB?.Score ?? 0m;
            var delta = Math.Round(Math.Abs(sA - sB), 2, MidpointRounding.AwayFromZero);
            var id = !string.IsNullOrWhiteSpace(dA?.CriterionId) ? dA!.CriterionId : (dB?.CriterionId ?? $"criterion_{i}");

            list.Add(new DivergentCriterionInfo(
                CriterionId: id,
                CriterionName: id,
                ScoreA: sA,
                ScoreB: sB,
                Delta: delta,
                GroundingFailedA: IsCriterionGroundingFailure(dA, overallGroundingFailedA, hasNonEmptyTranscript, transcript),
                GroundingFailedB: IsCriterionGroundingFailure(dB, overallGroundingFailedB, hasNonEmptyTranscript, transcript)));
        }

        return list;
    }

    private static bool IsCriterionGroundingFailure(
        GradingDetailDto? detail,
        bool overallGroundingFailed,
        bool hasNonEmptyTranscript,
        string? transcript)
    {
        if (detail is null || detail.Score <= 0m || !hasNonEmptyTranscript)
        {
            return false;
        }

        if (!string.IsNullOrEmpty(transcript))
        {
            var singleGrounding = EvaluateGrounding(transcript, [detail], strictSingleModel: true);
            return IsGroundingFailure(singleGrounding, strictSingleModel: true, hasNonEmptyTranscript);
        }

        return overallGroundingFailed && string.IsNullOrWhiteSpace(detail.EvidenceQuote);
    }

    private static string BuildDefaultCriterionComment(
        string criterionName,
        decimal score,
        decimal maxScore,
        bool isEnglishCourse)
    {
        if (score > 0.0m)
        {
            return $"Đạt {score:0.0#}/{maxScore:0.0#}đ cho tiêu chí '{criterionName}'.";
        }

        return isEnglishCourse
            ? $"Chưa thể hiện được năng lực cho tiêu chí '{criterionName}' (0.0/{maxScore:0.0#}đ)."
            : $"Chưa trình bày được nội dung kiến thức của tiêu chí '{criterionName}' (0.0/{maxScore:0.0#}đ).";
    }

    private static string? CombineNonEmptyText(string? primary, string? secondary)
    {
        var p = string.IsNullOrWhiteSpace(primary) ? null : primary.Trim();
        var s = string.IsNullOrWhiteSpace(secondary) ? null : secondary.Trim();
        if (p is null) return s;
        if (s is null) return p;
        if (string.Equals(p, s, StringComparison.OrdinalIgnoreCase)) return p;
        return $"{p} | {s}";
    }

    internal static List<string> TokenizeNormalized(string? text)
    {
        var tokens = new List<string>();
        if (string.IsNullOrWhiteSpace(text))
        {
            return tokens;
        }

        var buffer = new StringBuilder();
        foreach (var ch in text)
        {
            if (char.IsLetterOrDigit(ch))
            {
                buffer.Append(char.ToLowerInvariant(ch));
            }
            else if (buffer.Length > 0)
            {
                FlushToken(buffer, tokens);
            }
        }

        if (buffer.Length > 0)
        {
            FlushToken(buffer, tokens);
        }

        return tokens;
    }

    private static void FlushToken(StringBuilder buffer, List<string> tokens)
    {
        var token = buffer.ToString();
        buffer.Clear();

        if (token.Length >= 1 && !FillerStopWords.Contains(token))
        {
            tokens.Add(token);
        }
    }

    private static (HashSet<string> Exact, HashSet<string> Folded) BuildTranscriptTokenSets(string? transcript)
    {
        var exact = new HashSet<string>(StringComparer.Ordinal);
        var folded = new HashSet<string>(StringComparer.Ordinal);

        foreach (var token in TokenizeNormalized(transcript))
        {
            exact.Add(token);
            folded.Add(RemoveVietnameseDiacritics(token));
        }

        return (exact, folded);
    }

    internal static string RemoveVietnameseDiacritics(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        var normalized = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(normalized.Length);
        foreach (var ch in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            sb.Append(ch switch
            {
                'đ' => 'd',
                'Đ' => 'd',
                _ => ch
            });
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }
}
