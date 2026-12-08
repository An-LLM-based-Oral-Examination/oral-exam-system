using System;
using System.Collections.Generic;
using System.Linq;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

public sealed record CalibrationSampleRecord(
    Guid SubmissionId,
    string Scope,
    Guid CourseId,
    string CourseCode,
    Guid QuestionId,
    string QuestionPreview,
    decimal AiScore,
    decimal FinalScore,
    decimal? ConfidenceScore,
    bool IsSuspicious,
    string? OverrideReason,
    DateTime AuditedAtUtc);

public sealed record CriterionAuditSampleRecord(
    Guid SubmissionId,
    Guid CriterionId,
    string CriterionName,
    decimal AiScore,
    decimal AuditedScore);

public static class AiCalibrationCalculator
{
    public const int QwkSampleThreshold = 10;
    public const int DriftSampleThreshold = 5;
    public const int MaxScatterPoints = 300;
    public const int MaxDriftAlerts = 50;
    public const decimal OverrideDifferenceThreshold = 0.01m;

    private const int QwkRatingLevels = 21; // 0.0 .. 10.0 in 0.5-point increments (0..20)

    public static decimal? ComputeQwk(IReadOnlyList<CalibrationSampleRecord> samples)
    {
        if (samples is null || samples.Count < QwkSampleThreshold)
        {
            return null;
        }

        var observed = new double[QwkRatingLevels, QwkRatingLevels];
        var histA = new double[QwkRatingLevels];
        var histB = new double[QwkRatingLevels];

        foreach (var sample in samples)
        {
            var ratingA = ToDiscreteHalfPointBin(sample.AiScore);
            var ratingB = ToDiscreteHalfPointBin(sample.FinalScore);
            observed[ratingA, ratingB] += 1.0;
            histA[ratingA] += 1.0;
            histB[ratingB] += 1.0;
        }

        double n = samples.Count;
        double maxDistSquared = (QwkRatingLevels - 1) * (QwkRatingLevels - 1);
        double numerator = 0.0;
        double denominator = 0.0;

        for (int i = 0; i < QwkRatingLevels; i++)
        {
            for (int j = 0; j < QwkRatingLevels; j++)
            {
                double diff = i - j;
                double weight = (diff * diff) / maxDistSquared;
                double expected = (histA[i] * histB[j]) / n;
                numerator += observed[i, j] * weight;
                denominator += expected * weight;
            }
        }

        if (denominator <= 1e-12)
        {
            return null;
        }

        double rawQwk = 1.0 - (numerator / denominator);
        if (double.IsNaN(rawQwk) || double.IsInfinity(rawQwk))
        {
            return null;
        }

        return Math.Round((decimal)Math.Clamp(rawQwk, -1.0, 1.0), 4, MidpointRounding.AwayFromZero);
    }

    public static AiCalibrationSummaryDto ComputeSummary(IReadOnlyList<CalibrationSampleRecord> samples)
    {
        if (samples is null || samples.Count == 0)
        {
            return new AiCalibrationSummaryDto(
                TotalAuditedSamples: 0,
                OfficialSampleCount: 0,
                InClassSampleCount: 0,
                Qwk: null,
                Mae: 0m,
                MeanBias: 0m,
                OverrideRate: 0m,
                AgreementWithin05Rate: 0m,
                AgreementWithin10Rate: 0m,
                SuspiciousRate: 0m);
        }

        int n = samples.Count;
        int officialCount = 0;
        int inClassCount = 0;
        decimal sumAbsDiff = 0m;
        decimal sumBias = 0m;
        int overrideCount = 0;
        int within05Count = 0;
        int within10Count = 0;
        int suspiciousCount = 0;

        foreach (var sample in samples)
        {
            if (string.Equals(sample.Scope, "official", StringComparison.OrdinalIgnoreCase))
            {
                officialCount++;
            }
            else if (string.Equals(sample.Scope, "in_class", StringComparison.OrdinalIgnoreCase))
            {
                inClassCount++;
            }

            var diff = sample.AiScore - sample.FinalScore;
            var absDiff = Math.Abs(diff);
            sumBias += diff;
            sumAbsDiff += absDiff;

            if (absDiff > OverrideDifferenceThreshold)
            {
                overrideCount++;
            }

            if (absDiff <= 0.50m)
            {
                within05Count++;
            }

            if (absDiff <= 1.00m)
            {
                within10Count++;
            }

            if (sample.IsSuspicious)
            {
                suspiciousCount++;
            }
        }

        return new AiCalibrationSummaryDto(
            TotalAuditedSamples: n,
            OfficialSampleCount: officialCount,
            InClassSampleCount: inClassCount,
            Qwk: ComputeQwk(samples),
            Mae: Round2(sumAbsDiff / n),
            MeanBias: Round2(sumBias / n),
            OverrideRate: Round4((decimal)overrideCount / n),
            AgreementWithin05Rate: Round4((decimal)within05Count / n),
            AgreementWithin10Rate: Round4((decimal)within10Count / n),
            SuspiciousRate: Round4((decimal)suspiciousCount / n));
    }

    public static List<ConfidenceCalibrationBucketDto> ComputeConfidenceBuckets(
        IReadOnlyList<CalibrationSampleRecord> samples)
    {
        var list = samples ?? Array.Empty<CalibrationSampleRecord>();

        var highSamples = list.Where(s => s.ConfidenceScore.HasValue && s.ConfidenceScore.Value >= 0.85m).ToList();
        var mediumSamples = list.Where(s => s.ConfidenceScore.HasValue && s.ConfidenceScore.Value >= 0.70m && s.ConfidenceScore.Value < 0.85m).ToList();
        var lowSamples = list.Where(s => s.ConfidenceScore.HasValue && s.ConfidenceScore.Value < 0.70m).ToList();
        var unknownSamples = list.Where(s => !s.ConfidenceScore.HasValue).ToList();

        var buckets = new List<ConfidenceCalibrationBucketDto>(4)
        {
            BuildBucket("high", "Cao (≥ 0.85)", 0.85m, 1.00m, highSamples),
            BuildBucket("medium", "Trung bình (0.70 – 0.84)", 0.70m, 0.8499m, mediumSamples),
            BuildBucket("low", "Thấp (< 0.70)", 0.00m, 0.6999m, lowSamples)
        };

        if (unknownSamples.Count > 0)
        {
            buckets.Add(BuildBucket("unknown", "Chưa có độ tin cậy", null, null, unknownSamples));
        }

        return buckets;
    }

    public static List<CalibrationScatterPointDto> BuildScatterPoints(
        IReadOnlyList<CalibrationSampleRecord> samples)
    {
        if (samples is null || samples.Count == 0)
        {
            return new List<CalibrationScatterPointDto>();
        }

        return samples
            .OrderByDescending(s => s.AuditedAtUtc)
            .ThenBy(s => s.SubmissionId)
            .Take(MaxScatterPoints)
            .Select(s =>
            {
                var diff = Round2(s.AiScore - s.FinalScore);
                var absDiff = Round2(Math.Abs(diff));
                return new CalibrationScatterPointDto(
                    SubmissionId: s.SubmissionId,
                    Scope: s.Scope,
                    CourseId: s.CourseId,
                    CourseCode: s.CourseCode,
                    QuestionId: s.QuestionId,
                    QuestionPreview: s.QuestionPreview,
                    AiScore: Round2(s.AiScore),
                    FinalScore: Round2(s.FinalScore),
                    Diff: diff,
                    AbsDiff: absDiff,
                    ConfidenceScore: s.ConfidenceScore.HasValue ? Round2(s.ConfidenceScore.Value) : null,
                    IsSuspicious: s.IsSuspicious,
                    OverrideReason: s.OverrideReason,
                    AuditedAtUtc: s.AuditedAtUtc);
            })
            .ToList();
    }

    public static List<RubricDriftAlertDto> ComputeRubricDriftAlerts(
        IReadOnlyList<CalibrationSampleRecord> samples,
        IReadOnlyList<CriterionAuditSampleRecord>? criterionAudits = null)
    {
        if (samples is null || samples.Count == 0)
        {
            return new List<RubricDriftAlertDto>();
        }

        var criterionLookup = (criterionAudits ?? Array.Empty<CriterionAuditSampleRecord>())
            .GroupBy(c => c.SubmissionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var alerts = new List<RubricDriftAlertDto>();

        foreach (var group in samples.GroupBy(s => (s.Scope, s.QuestionId)))
        {
            var groupSamples = group.ToList();
            if (groupSamples.Count < DriftSampleThreshold)
            {
                continue;
            }

            decimal mae = Round2(groupSamples.Average(s => Math.Abs(s.AiScore - s.FinalScore)));
            decimal meanBias = Round2(groupSamples.Average(s => s.AiScore - s.FinalScore));
            int overrideCount = groupSamples.Count(s => Math.Abs(s.AiScore - s.FinalScore) > OverrideDifferenceThreshold);
            decimal overrideRate = Round4((decimal)overrideCount / groupSamples.Count);

            if (mae < 1.50m && overrideRate <= 0.30m)
            {
                continue;
            }

            var severity = (mae >= 2.00m || overrideRate >= 0.50m) ? "critical" : "warning";
            var representative = groupSamples
                .OrderByDescending(s => s.AuditedAtUtc)
                .First();

            var topReasons = groupSamples
                .Where(s => !string.IsNullOrWhiteSpace(s.OverrideReason))
                .Select(s => s.OverrideReason!.Trim())
                .GroupBy(r => r, StringComparer.OrdinalIgnoreCase)
                .OrderByDescending(g => g.Count())
                .ThenBy(g => g.First(), StringComparer.OrdinalIgnoreCase)
                .Take(3)
                .Select(g => g.First())
                .ToList();

            var criterionRecords = new List<CriterionAuditSampleRecord>();
            if (criterionLookup.Count > 0)
            {
                foreach (var sample in groupSamples)
                {
                    if (criterionLookup.TryGetValue(sample.SubmissionId, out var items))
                    {
                        criterionRecords.AddRange(items);
                    }
                }
            }

            var criterionDrifts = criterionRecords
                .GroupBy(c => (c.CriterionName ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase)
                .Select(cg =>
                {
                    var representativeCriterion = cg.OrderBy(x => x.CriterionId).First();
                    var displayName = string.IsNullOrWhiteSpace(representativeCriterion.CriterionName)
                        ? cg.Key
                        : representativeCriterion.CriterionName.Trim();
                    return new CriterionDriftDto(
                        CriterionId: representativeCriterion.CriterionId,
                        CriterionName: displayName,
                        SampleCount: cg.Count(),
                        Mae: Round2(cg.Average(x => Math.Abs(x.AiScore - x.AuditedScore))),
                        MeanBias: Round2(cg.Average(x => x.AiScore - x.AuditedScore)));
                })
                .OrderByDescending(c => c.Mae)
                .ThenBy(c => c.CriterionName, StringComparer.OrdinalIgnoreCase)
                .ToList();

            alerts.Add(new RubricDriftAlertDto(
                QuestionId: group.Key.QuestionId,
                Scope: group.Key.Scope,
                CourseId: representative.CourseId,
                CourseCode: representative.CourseCode,
                QuestionPreview: representative.QuestionPreview,
                SampleCount: groupSamples.Count,
                Mae: mae,
                MeanBias: meanBias,
                OverrideRate: overrideRate,
                Severity: severity,
                TopOverrideReasons: topReasons,
                CriterionDrifts: criterionDrifts));
        }

        return alerts
            .OrderByDescending(a => a.Mae)
            .ThenByDescending(a => a.OverrideRate)
            .ThenByDescending(a => a.SampleCount)
            .Take(MaxDriftAlerts)
            .ToList();
    }

    public static bool IsDriftCandidate(IReadOnlyCollection<CalibrationSampleRecord> groupSamples)
    {
        if (groupSamples is null || groupSamples.Count < DriftSampleThreshold)
        {
            return false;
        }

        decimal mae = Round2(groupSamples.Average(s => Math.Abs(s.AiScore - s.FinalScore)));
        int overrideCount = groupSamples.Count(s => Math.Abs(s.AiScore - s.FinalScore) > OverrideDifferenceThreshold);
        decimal overrideRate = Round4((decimal)overrideCount / groupSamples.Count);

        return mae >= 1.50m || overrideRate > 0.30m;
    }

    public static string BuildQuestionPreview(string? title, string? content, int maxLength = 140)
    {
        var source = !string.IsNullOrWhiteSpace(title)
            ? title.Trim()
            : (content?.Trim() ?? string.Empty);

        if (source.Length <= maxLength)
        {
            return source;
        }

        return $"{source[..(maxLength - 3)].TrimEnd()}...";
    }

    private static ConfidenceCalibrationBucketDto BuildBucket(
        string bucketKey,
        string label,
        decimal? minConfidence,
        decimal? maxConfidence,
        List<CalibrationSampleRecord> bucketSamples)
    {
        if (bucketSamples.Count == 0)
        {
            return new ConfidenceCalibrationBucketDto(
                BucketKey: bucketKey,
                Label: label,
                MinConfidence: minConfidence,
                MaxConfidence: maxConfidence,
                SampleCount: 0,
                Mae: 0m,
                OverrideRate: 0m);
        }

        var mae = Round2(bucketSamples.Average(s => Math.Abs(s.AiScore - s.FinalScore)));
        var overrideCount = bucketSamples.Count(s => Math.Abs(s.AiScore - s.FinalScore) > OverrideDifferenceThreshold);
        var overrideRate = Round4((decimal)overrideCount / bucketSamples.Count);

        return new ConfidenceCalibrationBucketDto(
            BucketKey: bucketKey,
            Label: label,
            MinConfidence: minConfidence,
            MaxConfidence: maxConfidence,
            SampleCount: bucketSamples.Count,
            Mae: mae,
            OverrideRate: overrideRate);
    }

    private static int ToDiscreteHalfPointBin(decimal score)
    {
        var clampedScore = Math.Clamp(score, 0m, 10m);
        var scaled = Math.Round(clampedScore * 2m, MidpointRounding.AwayFromZero);
        return Math.Clamp((int)scaled, 0, QwkRatingLevels - 1);
    }

    private static decimal Round2(decimal value) =>
        Math.Round(value, 2, MidpointRounding.AwayFromZero);

    private static decimal Round4(decimal value) =>
        Math.Round(value, 4, MidpointRounding.AwayFromZero);
}
