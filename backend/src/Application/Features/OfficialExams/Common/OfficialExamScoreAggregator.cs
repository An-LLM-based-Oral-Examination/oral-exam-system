using System;
using System.Collections.Generic;
using System.Linq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Aggregates official exam ticket scores across main questions, multi-item sub-questions (MF-04 v4.1),
/// and optional follow-up turns (1..5), keeping full decimal precision across weighted sub-item / slot
/// calculations and rounding to 2 decimal places (<see cref="MidpointRounding.AwayFromZero"/>) only at
/// displayed question score and final ticket total.
/// </summary>
public static class OfficialExamScoreAggregator
{
    public static decimal? ComputeTicketAiScore(IEnumerable<ExamQuestionSubmission>? submissions) =>
        ComputeEqualWeightTicketScoreCore(submissions, useFinalScore: false);

    public static decimal? ComputeTicketFinalScore(IEnumerable<ExamQuestionSubmission>? submissions) =>
        ComputeEqualWeightTicketScoreCore(submissions, useFinalScore: true);

    /// <summary>
    /// Tổng hợp điểm AI theo trọng số Slot (max_points tổng = 10.00) trên TOÀN BỘ ExamSetQuestions.
    /// Câu bỏ trống tính 0.00đ; vé nộp trống hoàn toàn trả 0.00đ khi treatEmptyAsZero = true.
    /// </summary>
    public static decimal? ComputeWeightedTicketAiScore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        IReadOnlyCollection<ExamSetQuestion>? examSetQuestions,
        bool treatEmptyAsZero = false) =>
        ComputeWeightedTicketScoreCore(submissions, examSetQuestions, questionMap: null, useFinalScore: false, treatEmptyAsZero);

    public static decimal? ComputeWeightedTicketAiScore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        IReadOnlyCollection<ExamSetQuestion>? examSetQuestions,
        IReadOnlyDictionary<Guid, ExamQuestion>? questionMap,
        bool treatEmptyAsZero = false) =>
        ComputeWeightedTicketScoreCore(submissions, examSetQuestions, questionMap, useFinalScore: false, treatEmptyAsZero);

    /// <summary>
    /// Tổng hợp điểm cuối cùng theo trọng số Slot (max_points tổng = 10.00) trên TOÀN BỘ ExamSetQuestions.
    /// Giám khảo/Phúc khảo chấm từng câu trên thang 0..10, hệ thống quy đổi tự động theo max_points / 10.
    /// </summary>
    public static decimal? ComputeWeightedTicketFinalScore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        IReadOnlyCollection<ExamSetQuestion>? examSetQuestions,
        bool treatEmptyAsZero = false) =>
        ComputeWeightedTicketScoreCore(submissions, examSetQuestions, questionMap: null, useFinalScore: true, treatEmptyAsZero);

    public static decimal? ComputeWeightedTicketFinalScore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        IReadOnlyCollection<ExamSetQuestion>? examSetQuestions,
        IReadOnlyDictionary<Guid, ExamQuestion>? questionMap,
        bool treatEmptyAsZero = false) =>
        ComputeWeightedTicketScoreCore(submissions, examSetQuestions, questionMap, useFinalScore: true, treatEmptyAsZero);

    public static decimal? ComputeWeightedQuestionScore(decimal? rawScore0To10, decimal? slotMaxPoints)
    {
        if (!rawScore0To10.HasValue)
        {
            return null;
        }

        if (!slotMaxPoints.HasValue || slotMaxPoints.Value <= 0m)
        {
            return Math.Clamp(Math.Round(rawScore0To10.Value, 2, MidpointRounding.AwayFromZero), 0m, 10m);
        }

        var clamped = Math.Clamp(rawScore0To10.Value, 0m, 10m);
        var maxDisplayedPoints = Math.Round(slotMaxPoints.Value, 2, MidpointRounding.AwayFromZero);
        return Math.Clamp(Math.Round(clamped * slotMaxPoints.Value / 10m, 2, MidpointRounding.AwayFromZero), 0m, maxDisplayedPoints);
    }

    /// <summary>
    /// Tính điểm gốc câu hỏi (thang 0..10) ở độ chính xác decimal đầy đủ (KHÔNG làm tròn trung gian)
    /// cho cả câu đơn ORAL_STANDARD lẫn câu đa ý có ExamQuestionItems.
    /// </summary>
    public static decimal ComputeQuestionRawEffectiveScore(
        IReadOnlyCollection<ExamQuestionSubmission>? questionSubmissions,
        IReadOnlyCollection<ExamQuestionItem>? questionItems,
        bool useFinalScore)
    {
        var nonDraftSubs = FilterNonDraftSubmissions(questionSubmissions);
        var resolvedItems = ResolveQuestionItemsFromInputs(nonDraftSubs, questionItems);

        if (resolvedItems.Count > 0)
        {
            var subsByItemId = nonDraftSubs
                .Where(s => s.QuestionItemId.HasValue)
                .GroupBy(s => s.QuestionItemId!.Value)
                .ToDictionary(
                    g => g.Key,
                    g => g.OrderBy(s => s.FollowUpIndex).ThenBy(s => s.SubmittedAt).ToList());

            decimal weightedItemScoreSum = 0m;
            decimal totalWeight = 0m;

            foreach (var item in resolvedItems)
            {
                var weight = item.InternalWeight > 0m ? item.InternalWeight : 1.00m;
                totalWeight += weight;

                if (!subsByItemId.TryGetValue(item.Id, out var itemSubs) || itemSubs.Count == 0)
                {
                    // Câu con bỏ trống = 0m, vẫn cộng trọng số vào mẫu số.
                    continue;
                }

                var (itemMain, itemFollowUps) = SplitMainAndFollowUps(itemSubs);
                var effectiveItemScore = ComputeSubItemEffectiveScore(itemMain, itemFollowUps, useFinalScore);
                weightedItemScoreSum += effectiveItemScore * weight;
            }

            if (totalWeight <= 0m)
            {
                return 0m;
            }

            return Math.Clamp(weightedItemScoreSum / totalWeight, 0m, 10m);
        }

        // Fallback khi không tải ExamQuestionItems nhưng bản nộp có phân tách QuestionItemId
        var itemIdGroups = nonDraftSubs
            .Where(s => s.QuestionItemId.HasValue)
            .GroupBy(s => s.QuestionItemId!.Value)
            .ToList();
        if (itemIdGroups.Count > 0)
        {
            decimal weightedItemScoreSum = 0m;
            decimal totalWeight = 0m;

            foreach (var itemGroup in itemIdGroups)
            {
                var orderedItemSubs = itemGroup
                    .OrderBy(s => s.FollowUpIndex)
                    .ThenBy(s => s.SubmittedAt)
                    .ToList();
                var weight = orderedItemSubs
                    .Select(s => s.QuestionItem?.InternalWeight)
                    .FirstOrDefault(w => w is > 0m) ?? 1.00m;
                totalWeight += weight;

                var (itemMain, itemFollowUps) = SplitMainAndFollowUps(orderedItemSubs);
                var effectiveItemScore = ComputeSubItemEffectiveScore(itemMain, itemFollowUps, useFinalScore);
                weightedItemScoreSum += effectiveItemScore * weight;
            }

            if (totalWeight <= 0m)
            {
                return 0m;
            }

            return Math.Clamp(weightedItemScoreSum / totalWeight, 0m, 10m);
        }

        if (nonDraftSubs.Count == 0)
        {
            return 0m;
        }

        var (main, followUps) = SplitMainAndFollowUps(nonDraftSubs);
        return ComputeQuestionEffectiveScore(main, followUps, useFinalScore);
    }

    /// <summary>
    /// Điểm hiển thị của một câu hỏi gốc (thang 0..10), chỉ làm tròn 2 chữ số thập phân tại bước cuối cùng.
    /// </summary>
    public static decimal ComputeQuestionEffectiveScore(
        IReadOnlyCollection<ExamQuestionSubmission>? questionSubmissions,
        IReadOnlyCollection<ExamQuestionItem>? questionItems,
        bool useFinalScore)
    {
        var raw = ComputeQuestionRawEffectiveScore(questionSubmissions, questionItems, useFinalScore);
        return Math.Clamp(Math.Round(raw, 2, MidpointRounding.AwayFromZero), 0m, 10m);
    }

    /// <summary>
    /// Điểm hiệu lực của một câu hỏi con (thang 0..10): tôn trọng hậu kiểm giảng viên nếu câu con chính
    /// đã được chỉnh sửa thủ công; ngược lại lấy giá trị cao hơn giữa lượt chính và các lượt follow-up của câu con đó (bỏ trống = 0m).
    /// </summary>
    public static decimal ComputeSubItemEffectiveScore(
        ExamQuestionSubmission? itemMain,
        IReadOnlyList<ExamQuestionSubmission> itemFollowUps,
        bool useFinalScore)
    {
        if (itemMain is null && itemFollowUps.Count == 0)
        {
            return 0m;
        }

        if (itemMain?.RoleplayResponseMode is not null || itemFollowUps.Count == 0)
        {
            return Math.Clamp(ResolveSubmissionScore(itemMain, useFinalScore) ?? 0m, 0m, 10m);
        }

        if (useFinalScore && itemMain is not null && itemMain.FinalScore.HasValue)
        {
            var mainWasManuallyOverridden = IsSubmissionManuallyOverridden(itemMain);
            var anyDivergentFollowUpOverride = itemFollowUps.Any(fu =>
                IsSubmissionManuallyOverridden(fu)
                && fu.FinalScore.HasValue
                && fu.FinalScore.Value != itemMain.FinalScore.Value);
            if (mainWasManuallyOverridden && !anyDivergentFollowUpOverride)
            {
                return Math.Clamp(itemMain.FinalScore.Value, 0m, 10m);
            }
        }

        var mainScore = ResolveSubmissionScore(itemMain, useFinalScore);
        var bestDirectScore = mainScore ?? 0m;
        foreach (var followUp in itemFollowUps)
        {
            var fuScore = ResolveSubmissionScore(followUp, useFinalScore);
            if (fuScore.HasValue && fuScore.Value > bestDirectScore)
            {
                bestDirectScore = fuScore.Value;
            }
        }

        var evaluatedScore = ComputeQuestionEffectiveScore(itemMain, itemFollowUps, useFinalScore);
        return Math.Clamp(Math.Max(bestDirectScore, evaluatedScore), 0m, 10m);
    }

    public static decimal ComputeQuestionEffectiveScore(
        ExamQuestionSubmission? main,
        IReadOnlyList<ExamQuestionSubmission> followUps,
        bool useFinalScore)
    {
        // When an examiner explicitly overrode the main submission's FinalScore (differs from AiScore) and there is no follow-up override,
        // or when there are no follow-ups at all, respect the direct score cleanly.
        if (main?.RoleplayResponseMode is not null || followUps.Count == 0)
        {
            return Math.Clamp(ResolveSubmissionScore(main, useFinalScore) ?? 0m, 0m, 10m);
        }

        if (useFinalScore && main is not null && main.FinalScore.HasValue)
        {
            var mainWasManuallyOverridden = IsSubmissionManuallyOverridden(main);
            var anyDivergentFollowUpOverride = followUps.Any(fu =>
                IsSubmissionManuallyOverridden(fu)
                && fu.FinalScore.HasValue
                && fu.FinalScore.Value != main.FinalScore.Value);
            if (mainWasManuallyOverridden && !anyDivergentFollowUpOverride)
            {
                return Math.Clamp(main.FinalScore.Value, 0m, 10m);
            }
        }

        var mainEval = ToEvaluation(main, useFinalScore);
        var followUpEvals = followUps
            .Select(fu => ToEvaluation(fu, useFinalScore))
            .Where(e => e is not null)
            .Select(e => e!)
            .ToList();

        return FollowUpPromptBuilder.ComputeEffectiveQuestionScore(mainEval, followUpEvals);
    }

    public static IReadOnlyList<(Guid ExamQuestionId, ExamQuestionSubmission? Main, IReadOnlyList<ExamQuestionSubmission> FollowUps)> GroupByMainQuestion(
        IEnumerable<ExamQuestionSubmission> submissions)
    {
        var result = new List<(Guid, ExamQuestionSubmission?, IReadOnlyList<ExamQuestionSubmission>)>();
        foreach (var group in submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .GroupBy(s => s.ExamQuestionId)
            .OrderBy(g => g.Min(s => s.SubmittedAt)))
        {
            var (main, followUps) = SplitMainAndFollowUps(group);
            result.Add((group.Key, main, followUps));
        }

        return result;
    }

    private static decimal? ComputeEqualWeightTicketScoreCore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        bool useFinalScore)
    {
        var list = FilterNonDraftSubmissions(submissions);
        if (list.Count == 0)
        {
            return null;
        }

        if (!HasAnyScore(list, useFinalScore))
        {
            return null;
        }

        var groups = list
            .GroupBy(s => s.ExamQuestionId)
            .OrderBy(g => g.Min(s => s.SubmittedAt))
            .ToList();
        if (groups.Count == 0)
        {
            return null;
        }

        decimal sum = 0m;
        foreach (var group in groups)
        {
            var qSubs = group.ToList();
            var questionItems = ResolveQuestionItems(group.Key, examSetQuestion: null, qSubs, questionMap: null);
            sum += ComputeQuestionRawEffectiveScore(qSubs, questionItems, useFinalScore);
        }

        return Math.Clamp(Math.Round(sum / groups.Count, 2, MidpointRounding.AwayFromZero), 0m, 10m);
    }

    private static decimal? ComputeWeightedTicketScoreCore(
        IEnumerable<ExamQuestionSubmission>? submissions,
        IReadOnlyCollection<ExamSetQuestion>? examSetQuestions,
        IReadOnlyDictionary<Guid, ExamQuestion>? questionMap,
        bool useFinalScore,
        bool treatEmptyAsZero)
    {
        var setQuestions = examSetQuestions?.OrderBy(q => q.OrderIndex).ToList() ?? [];
        var list = FilterNonDraftSubmissions(submissions);

        if (setQuestions.Count == 0)
        {
            var fallback = useFinalScore ? ComputeTicketFinalScore(list) : ComputeTicketAiScore(list);
            return fallback ?? (treatEmptyAsZero ? 0.00m : null);
        }

        if (list.Count == 0)
        {
            return treatEmptyAsZero ? 0.00m : null;
        }

        if (!HasAnyScore(list, useFinalScore))
        {
            return treatEmptyAsZero ? 0.00m : null;
        }

        var subsByQuestionId = list
            .GroupBy(s => s.ExamQuestionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var hasExplicitWeights = setQuestions.All(q => q.StructureSlot is { MaxPoints: > 0m });
        if (hasExplicitWeights)
        {
            decimal weightedSum = 0m;
            foreach (var esq in setQuestions)
            {
                var maxPoints = esq.StructureSlot!.MaxPoints;
                if (subsByQuestionId.TryGetValue(esq.ExamQuestionId, out var qSubs) && qSubs.Count > 0)
                {
                    var questionItems = ResolveQuestionItems(esq.ExamQuestionId, esq, qSubs, questionMap);
                    var raw = ComputeQuestionRawEffectiveScore(qSubs, questionItems, useFinalScore);
                    weightedSum += raw * maxPoints / 10m;
                }
            }

            return Math.Clamp(Math.Round(weightedSum, 2, MidpointRounding.AwayFromZero), 0m, 10m);
        }

        // Không có StructureSlot (fixture phẳng): chia đều theo tổng số câu trong bộ đề (câu bỏ trống = 0đ).
        var denominator = Math.Max(setQuestions.Count, subsByQuestionId.Count);
        decimal equalSum = 0m;
        foreach (var esq in setQuestions)
        {
            if (subsByQuestionId.TryGetValue(esq.ExamQuestionId, out var qSubs) && qSubs.Count > 0)
            {
                var questionItems = ResolveQuestionItems(esq.ExamQuestionId, esq, qSubs, questionMap);
                equalSum += ComputeQuestionRawEffectiveScore(qSubs, questionItems, useFinalScore);
            }
        }

        return Math.Clamp(Math.Round(equalSum / denominator, 2, MidpointRounding.AwayFromZero), 0m, 10m);
    }

    private static bool IsSubmissionManuallyOverridden(ExamQuestionSubmission submission) =>
        submission.FinalScore.HasValue
        && (!submission.AiScore.HasValue
            || submission.FinalScore.Value != submission.AiScore.Value
            || string.Equals(submission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase));

    private static List<ExamQuestionSubmission> FilterNonDraftSubmissions(
        IEnumerable<ExamQuestionSubmission>? submissions)
    {
        if (submissions is null)
        {
            return [];
        }

        return submissions
            .Where(s => !s.IsFollowUp || s.RoleplayResponseMode == null)
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();
    }

    private static bool HasAnyScore(IReadOnlyCollection<ExamQuestionSubmission> list, bool useFinalScore) =>
        useFinalScore
            ? list.Any(s => s.FinalScore.HasValue || s.AiScore.HasValue || (s.AiEvaluations is { Count: > 0 }))
            : list.Any(s => s.AiScore.HasValue || (s.AiEvaluations is { Count: > 0 }));

    private static IReadOnlyList<ExamQuestionItem> ResolveQuestionItems(
        Guid examQuestionId,
        ExamSetQuestion? examSetQuestion,
        IReadOnlyCollection<ExamQuestionSubmission> questionSubmissions,
        IReadOnlyDictionary<Guid, ExamQuestion>? questionMap)
    {
        if (examSetQuestion?.ExamQuestion?.Items is { Count: > 0 } esqItems)
        {
            return esqItems.OrderBy(i => i.OrderIndex).ThenBy(i => i.Id).ToList();
        }

        if (questionMap is not null
            && questionMap.TryGetValue(examQuestionId, out var mappedQuestion)
            && mappedQuestion.Items is { Count: > 0 } mappedItems)
        {
            return mappedItems.OrderBy(i => i.OrderIndex).ThenBy(i => i.Id).ToList();
        }

        return ResolveQuestionItemsFromInputs(questionSubmissions, explicitItems: null);
    }

    private static IReadOnlyList<ExamQuestionItem> ResolveQuestionItemsFromInputs(
        IReadOnlyCollection<ExamQuestionSubmission> questionSubmissions,
        IReadOnlyCollection<ExamQuestionItem>? explicitItems)
    {
        if (explicitItems is { Count: > 0 })
        {
            return explicitItems.OrderBy(i => i.OrderIndex).ThenBy(i => i.Id).ToList();
        }

        var fromQuestionNav = questionSubmissions
            .Select(s => s.ExamQuestion)
            .FirstOrDefault(q => q?.Items is { Count: > 0 })
            ?.Items;
        if (fromQuestionNav is { Count: > 0 })
        {
            return fromQuestionNav.OrderBy(i => i.OrderIndex).ThenBy(i => i.Id).ToList();
        }

        var fromItemNav = questionSubmissions
            .Where(s => s.QuestionItem is not null)
            .Select(s => s.QuestionItem!)
            .GroupBy(i => i.Id)
            .Select(g => g.First())
            .OrderBy(i => i.OrderIndex)
            .ThenBy(i => i.Id)
            .ToList();

        return fromItemNav;
    }

    private static (ExamQuestionSubmission? Main, IReadOnlyList<ExamQuestionSubmission> FollowUps) SplitMainAndFollowUps(
        IEnumerable<ExamQuestionSubmission> submissions)
    {
        var ordered = submissions
            .OrderBy(s => s.FollowUpIndex)
            .ThenBy(s => s.SubmittedAt)
            .ToList();

        var main = ordered.FirstOrDefault(s => !s.IsFollowUp && s.FollowUpIndex == 0)
            ?? ordered.FirstOrDefault(s => !s.IsFollowUp);

        var followUps = ordered
            .Where(s => main is null || s.Id != main.Id)
            .OrderBy(s => s.FollowUpIndex)
            .ThenBy(s => s.SubmittedAt)
            .ToList();

        return (main, followUps);
    }

    private static decimal? ResolveSubmissionScore(ExamQuestionSubmission? submission, bool useFinalScore)
    {
        if (submission is null)
        {
            return null;
        }

        if (useFinalScore && submission.FinalScore.HasValue)
        {
            return submission.FinalScore.Value;
        }

        if (submission.AiScore.HasValue)
        {
            return submission.AiScore.Value;
        }

        var latestEval = submission.AiEvaluations?
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault();

        return latestEval?.TotalScore;
    }

    private static AiEvaluation? ToEvaluation(ExamQuestionSubmission? submission, bool useFinalScore)
    {
        if (submission is null)
        {
            return null;
        }

        var latestEval = submission.AiEvaluations?
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault();

        var resolvedScore = ResolveSubmissionScore(submission, useFinalScore);
        if (!resolvedScore.HasValue)
        {
            return latestEval;
        }

        if (latestEval is not null && latestEval.TotalScore == resolvedScore.Value)
        {
            return latestEval;
        }

        return new AiEvaluation
        {
            TotalScore = resolvedScore.Value,
            Details = new List<AiEvaluationDetail>()
        };
    }
}
