using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts;

public readonly record struct InClassRequiredSlot(Guid QuestionId, Guid? QuestionItemId);

public sealed record InClassSubmissionScoreEntry(
    Guid Id,
    Guid QuestionId,
    Guid? QuestionItemId,
    bool IsFollowUp,
    decimal? AiScore,
    decimal? FinalScore);

public static class InClassScoreAggregator
{
    public static bool HasCompletedGrade(string status, decimal? finalScore, decimal? aiScore) =>
        !string.Equals(status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) &&
        (finalScore.HasValue || aiScore.HasValue);

    public static bool DoesArchetypeForbidFollowUp(string? archetypeCode) =>
        QuestionArchetype.ForbidsFollowUp(archetypeCode)
        || string.Equals(archetypeCode, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase);

    public static async Task<Dictionary<Guid, decimal>> LoadItemWeightsByIdAsync(
        IApplicationDbContext context,
        IEnumerable<Guid?> questionItemIds,
        CancellationToken cancellationToken)
    {
        var ids = questionItemIds
            .Where(id => id.HasValue && id.Value != Guid.Empty)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        if (ids.Count == 0)
        {
            return new Dictionary<Guid, decimal>();
        }

        return await context.PracticeQuestionItems
            .AsNoTracking()
            .Where(i => ids.Contains(i.Id))
            .ToDictionaryAsync(
                i => i.Id,
                i => i.InternalWeight > 0m ? i.InternalWeight : 1.0m,
                cancellationToken);
    }

    public static async Task<Dictionary<Guid, List<Guid>>> LoadMultiItemIdsByQuestionAsync(
        IApplicationDbContext context,
        IEnumerable<Guid> questionIds,
        CancellationToken cancellationToken)
    {
        var ids = questionIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (ids.Count == 0)
        {
            return new Dictionary<Guid, List<Guid>>();
        }

        var questions = await context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .AsSplitQuery()
            .Where(q => ids.Contains(q.Id))
            .Select(q => new
            {
                q.Id,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : QuestionArchetype.OralStandard,
                ItemIds = q.Items
                    .OrderBy(i => i.OrderIndex)
                    .Select(i => i.Id)
                    .ToList()
            })
            .ToListAsync(cancellationToken);

        var map = new Dictionary<Guid, List<Guid>>(questions.Count);
        foreach (var q in questions)
        {
            if ((string.Equals(q.ArchetypeCode, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(q.ArchetypeCode, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
                && q.ItemIds.Count > 0)
            {
                map[q.Id] = q.ItemIds;
            }
        }

        return map;
    }

    public static List<InClassRequiredSlot> BuildRequiredMainSlots(
        IEnumerable<Guid> assignedQuestionIds,
        IReadOnlyDictionary<Guid, List<Guid>> multiItemIdsByQuestion)
    {
        var slots = new List<InClassRequiredSlot>();
        foreach (var qid in assignedQuestionIds.Where(id => id != Guid.Empty).Distinct())
        {
            if (multiItemIdsByQuestion.TryGetValue(qid, out var itemIds) && itemIds.Count > 0)
            {
                foreach (var itemId in itemIds)
                {
                    slots.Add(new InClassRequiredSlot(qid, itemId));
                }
            }
            else
            {
                slots.Add(new InClassRequiredSlot(qid, null));
            }
        }

        return slots;
    }

    public static (decimal? TotalAiScore, decimal? TotalFinalScore) ComputeParticipantTotals(
        IEnumerable<InClassExamSubmission> submissions,
        IReadOnlyDictionary<Guid, decimal>? itemWeightsById = null) =>
        ComputeParticipantTotals(
            submissions.Select(s => new InClassSubmissionScoreEntry(
                s.Id,
                s.QuestionId,
                s.QuestionItemId,
                s.IsFollowUp,
                s.AiScore,
                s.FinalScore)),
            itemWeightsById);

    public static (decimal? TotalAiScore, decimal? TotalFinalScore) ComputeParticipantTotals(
        IEnumerable<InClassSubmissionScoreEntry> submissions,
        IReadOnlyDictionary<Guid, decimal>? itemWeightsById = null)
    {
        var questionGroups = submissions.GroupBy(s => s.QuestionId).ToList();
        var effectiveAiScores = new List<decimal>(questionGroups.Count);
        var effectiveFinalScores = new List<decimal>(questionGroups.Count);

        foreach (var group in questionGroups)
        {
            var isMultiItem = group.Any(s => s.QuestionItemId.HasValue);
            if (isMultiItem)
            {
                var aiWeighted = ComputeMultiItemWeightedAverage(
                    group.Where(s => !s.IsFollowUp && s.AiScore.HasValue)
                         .Select(s => (s.QuestionItemId, s.AiScore!.Value)),
                    itemWeightsById);
                if (aiWeighted.HasValue)
                {
                    effectiveAiScores.Add(aiWeighted.Value);
                }

                var finalWeighted = ComputeMultiItemWeightedAverage(
                    group.Where(s => !s.IsFollowUp && (s.FinalScore ?? s.AiScore).HasValue)
                         .Select(s => (s.QuestionItemId, (s.FinalScore ?? s.AiScore)!.Value)),
                    itemWeightsById);
                if (finalWeighted.HasValue)
                {
                    effectiveFinalScores.Add(finalWeighted.Value);
                }

                continue;
            }

            var mainSub = group.FirstOrDefault(s => !s.IsFollowUp) ?? group.First();
            var followUps = group.Where(s => s.IsFollowUp && s.Id != mainSub.Id).ToList();

            if (mainSub.AiScore.HasValue)
            {
                decimal bestAi = mainSub.AiScore.Value;
                foreach (var fu in followUps)
                {
                    if (fu.AiScore.HasValue && fu.AiScore.Value > bestAi)
                    {
                        bestAi = fu.AiScore.Value;
                    }
                }
                effectiveAiScores.Add(bestAi);
            }
            else
            {
                var anyFuAi = followUps.Where(f => f.AiScore.HasValue).Select(f => f.AiScore!.Value).ToList();
                if (anyFuAi.Count > 0)
                {
                    effectiveAiScores.Add(anyFuAi.Max());
                }
            }

            decimal? mainFinal = mainSub.FinalScore ?? mainSub.AiScore;
            if (mainFinal.HasValue)
            {
                decimal bestFinal = mainFinal.Value;
                foreach (var fu in followUps)
                {
                    var fuFinal = fu.FinalScore ?? fu.AiScore;
                    if (fuFinal.HasValue && fuFinal.Value > bestFinal)
                    {
                        bestFinal = fuFinal.Value;
                    }
                }
                effectiveFinalScores.Add(bestFinal);
            }
            else
            {
                var anyFuFinal = followUps
                    .Select(f => f.FinalScore ?? f.AiScore)
                    .Where(sc => sc.HasValue)
                    .Select(sc => sc!.Value)
                    .ToList();
                if (anyFuFinal.Count > 0)
                {
                    effectiveFinalScores.Add(anyFuFinal.Max());
                }
            }
        }

        var totalAi = effectiveAiScores.Count > 0
            ? Math.Round(effectiveAiScores.Average(), 2, MidpointRounding.AwayFromZero)
            : (decimal?)null;
        var totalFinal = effectiveFinalScores.Count > 0
            ? Math.Round(effectiveFinalScores.Average(), 2, MidpointRounding.AwayFromZero)
            : (decimal?)null;

        return (totalAi, totalFinal);
    }

    public static decimal? ComputeFinalizedAverageAcrossTotalQuestions(
        IEnumerable<InClassSubmissionScoreEntry> submissions,
        int totalQuestionsPerStudent,
        IReadOnlyDictionary<Guid, decimal>? itemWeightsById = null)
    {
        var questionGroups = submissions.GroupBy(s => s.QuestionId).ToList();
        if (questionGroups.Count == 0)
        {
            return null;
        }

        decimal sumQuestionScores = 0m;
        foreach (var group in questionGroups)
        {
            var isMultiItem = group.Any(s => s.QuestionItemId.HasValue);
            if (isMultiItem)
            {
                var weighted = ComputeMultiItemWeightedAverage(
                    group.Where(s => !s.IsFollowUp && (s.FinalScore ?? s.AiScore).HasValue)
                         .Select(s => (s.QuestionItemId, (s.FinalScore ?? s.AiScore)!.Value)),
                    itemWeightsById);
                sumQuestionScores += weighted ?? 0m;
            }
            else
            {
                var best = group
                    .Select(s => s.FinalScore ?? s.AiScore)
                    .Where(sc => sc.HasValue)
                    .Select(sc => sc!.Value)
                    .DefaultIfEmpty(0m)
                    .Max();
                sumQuestionScores += best;
            }
        }

        return Math.Round(
            sumQuestionScores / Math.Max(1, totalQuestionsPerStudent),
            2,
            MidpointRounding.AwayFromZero);
    }

    private static decimal? ComputeMultiItemWeightedAverage(
        IEnumerable<(Guid? QuestionItemId, decimal Score)> entries,
        IReadOnlyDictionary<Guid, decimal>? itemWeightsById)
    {
        decimal totalWeight = 0m;
        decimal weightedSum = 0m;
        var count = 0;

        foreach (var (itemId, score) in entries)
        {
            var weight = itemId.HasValue && itemWeightsById is not null && itemWeightsById.TryGetValue(itemId.Value, out var w) && w > 0m
                ? w
                : 1.0m;
            totalWeight += weight;
            weightedSum += Math.Clamp(score, 0.0m, 10.0m) * weight;
            count++;
        }

        if (count == 0 || totalWeight <= 0m)
        {
            return null;
        }

        return Math.Clamp(
            Math.Round(weightedSum / totalWeight, 2, MidpointRounding.AwayFromZero),
            0.0m,
            10.0m);
    }
}
