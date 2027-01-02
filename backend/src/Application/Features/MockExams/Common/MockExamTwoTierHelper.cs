using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.MockExams.Common;

internal static class MockExamTwoTierHelper
{
    public static bool IsTwoTierBlueprint(
        Course? course,
        ExamStructure? structure)
    {
        if (structure is null || structure.Sections.Count == 0)
        {
            return false;
        }

        if (SpeechCourseLanguage.IsEnglishAcademicCourse(course?.AcademicProgram?.Code, course?.Code))
        {
            return true;
        }

        return structure.Sections
            .SelectMany(sec => sec.Slots)
            .Any(sl => sl.QuestionType is not null &&
                (sl.QuestionType.ArchetypeCode != QuestionArchetype.OralStandard ||
                 !string.Equals(sl.QuestionType.Code, "MOCK_STD", StringComparison.OrdinalIgnoreCase) ||
                 sl.MinSubItems > 0 ||
                 sl.MaxSubItems > 0 ||
                 sl.MaxAudioPlays.HasValue ||
                 sl.AllowNotepad));
    }

    public static string ResolveSlotInputModality(string? archetypeCode) =>
        string.Equals(archetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase)
            ? "TEXT"
            : "VOICE";

    public static async Task<ExamStructure?> ResolveSessionMockStructureAsync(
        IApplicationDbContext context,
        MockExamSession session,
        CancellationToken cancellationToken)
    {
        var resultSections = ResultSection.Read(session.ResultSectionsJson);
        if (resultSections.Length > 0)
        {
            var sectionIds = resultSections
                .Select(r => r.Id)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();

            if (sectionIds.Count > 0)
            {
                var matchedStructure = await context.ExamStructures
                    .AsNoTracking()
                    .Include(s => s.Sections)
                        .ThenInclude(sec => sec.Slots)
                            .ThenInclude(sl => sl.QuestionType)
                    .AsSplitQuery()
                    .Where(s => s.CourseId == session.CourseId &&
                                s.Sections.Any(sec => sectionIds.Contains(sec.Id)))
                    .FirstOrDefaultAsync(cancellationToken);

                if (matchedStructure is not null && matchedStructure.Sections.Count > 0)
                {
                    return matchedStructure;
                }
            }
        }

        var isLikelyTwoTier =
            SpeechCourseLanguage.IsEnglishAcademicCourse(session.Course?.AcademicProgram?.Code, session.Course?.Code) ||
            session.Answers.Any(a =>
                a.QuestionItemId.HasValue ||
                string.Equals(a.InputModality, "TEXT", StringComparison.OrdinalIgnoreCase));

        if (!isLikelyTwoTier)
        {
            return null;
        }

        var activeStructure = await context.ExamStructures
            .AsNoTracking()
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Slots)
                    .ThenInclude(sl => sl.QuestionType)
            .AsSplitQuery()
            .Where(s => s.CourseId == session.CourseId && s.IsActive)
            .WhereMockOnly(context)
            .OrderByDescending(s => s.CreatedAt)
            .FirstOrDefaultAsync(cancellationToken);

        return activeStructure is { Sections.Count: > 0 } ? activeStructure : null;
    }

    public static async Task<List<MockExamQuestionDto>> BuildQuestionDtosAsync(
        IReadOnlyList<MockExamAnswer> orderedMainAnswers,
        IStorageService? storageService,
        Guid courseId,
        CancellationToken cancellationToken,
        IReadOnlyDictionary<Guid, PracticeQuestion>? questionsById = null)
    {
        var seenSlots = new HashSet<(int OrderIndex, Guid QuestionId)>();
        var result = new List<MockExamQuestionDto>();

        for (var i = 0; i < orderedMainAnswers.Count; i++)
        {
            var answer = orderedMainAnswers[i];
            var question = answer.Question ?? questionsById?.GetValueOrDefault(answer.QuestionId);
            if (question is null)
            {
                continue;
            }

            var orderIndex = answer.OrderIndex > 0 ? answer.OrderIndex : i + 1;
            if (!seenSlots.Add((orderIndex, question.Id)))
            {
                continue;
            }

            var criteriaDtos = question.Rubric?.Criteria != null
                ? question.Rubric.Criteria
                    .OrderBy(c => c.OrderIndex)
                    .Select(c => new MockExamRubricCriterionDto(c.CriterionName, c.MaxScore))
                    .ToList()
                : new List<MockExamRubricCriterionDto>();

            var audioPreviewUrl = await PracticeQuestionDtoHelper.TryCreateAudioPreviewUrlAsync(
                storageService,
                courseId,
                question.AudioObjectKey,
                cancellationToken);

            var studentItems = question.Items is { Count: > 0 }
                ? OralExamination.Application.Common.WebCloze.Mask(question.QuestionType?.ArchetypeCode, PracticeQuestionDtoHelper.BuildStudentItems(question.Items))
                : null;

            result.Add(new MockExamQuestionDto(
                Id: question.Id,
                OrderIndex: orderIndex,
                Title: question.Title,
                Content: question.Content,
                BloomLevel: question.BloomLevel,
                Difficulty: question.Difficulty,
                RubricCriteria: criteriaDtos,
                ImageUrl: question.ImageUrl,
                ImageDescription: question.ImageDescription,
                FollowUpPrompt: null,
                CloCode: question.Clo?.CloCode,
                QuestionTypeId: question.QuestionTypeId,
                QuestionTypeCode: question.QuestionType?.Code,
                QuestionTypeName: question.QuestionType?.Name,
                ArchetypeCode: question.QuestionType?.ArchetypeCode,
                AudioPreviewUrl: audioPreviewUrl,
                AuthoringConfigJson: question.AuthoringConfigJson,
                Items: studentItems));
        }

        return result;
    }

    public static async Task<List<MockExamSectionDto>> BuildSectionsDtoAsync(
        ExamStructure structure,
        IReadOnlyList<MockExamAnswer> orderedAnswers,
        IStorageService? storageService,
        Guid courseId,
        CancellationToken cancellationToken,
        IReadOnlyDictionary<Guid, PracticeQuestion>? questionsById = null)
    {
        var mainAnswersByOrder = orderedAnswers
            .Where(a => !a.IsFollowUp)
            .GroupBy(a => a.OrderIndex)
            .ToDictionary(g => g.Key, g => g.ToList());

        var sectionDtos = new List<MockExamSectionDto>(structure.Sections.Count);
        foreach (var section in structure.Sections.OrderBy(s => s.OrderIndex))
        {
            var slotDtos = new List<MockExamSlotDto>(section.Slots.Count);
            foreach (var slot in section.Slots.OrderBy(sl => sl.SlotOrderInSection))
            {
                var slotAnswers = mainAnswersByOrder.GetValueOrDefault(slot.GlobalOrderIndex) ?? [];
                var firstAnswer = slotAnswers.FirstOrDefault();
                var question = firstAnswer?.Question
                    ?? (firstAnswer is not null ? questionsById?.GetValueOrDefault(firstAnswer.QuestionId) : null);
                if (question is null)
                {
                    continue;
                }

                var archetype = slot.QuestionType?.ArchetypeCode
                    ?? question.QuestionType?.ArchetypeCode
                    ?? QuestionArchetype.OralStandard;

                var audioPreviewUrl = await PracticeQuestionDtoHelper.TryCreateAudioPreviewUrlAsync(
                    storageService,
                    courseId,
                    question.AudioObjectKey,
                    cancellationToken);

                var studentItems = OralExamination.Application.Common.WebCloze.Mask(question.QuestionType?.ArchetypeCode, PracticeQuestionDtoHelper.BuildStudentItems(question.Items));
                var itemsById = (question.Items ?? []).ToDictionary(i => i.Id);
                var answerBriefs = slotAnswers
                    .OrderBy(a =>
                    {
                        if (a.QuestionItem is not null) return a.QuestionItem.OrderIndex;
                        if (a.QuestionItemId.HasValue && itemsById.TryGetValue(a.QuestionItemId.Value, out var matchedItem))
                        {
                            return matchedItem.OrderIndex;
                        }
                        return int.MaxValue;
                    })
                    .ThenBy(a => a.AnsweredAt)
                    .Select(a =>
                    {
                        var latestEval = a.AiEvaluations?
                            .OrderByDescending(e => e.EvaluatedAt)
                            .FirstOrDefault();
                        return new MockExamAnswerBriefDto(
                            AnswerId: a.Id,
                            QuestionItemId: a.QuestionItemId,
                            Status: a.Status,
                            Transcript: a.AnswerText,
                            Score: latestEval?.TotalScore,
                            Feedback: latestEval?.Feedback,
                            InputModality: a.InputModality);
                    })
                    .ToList();

                slotDtos.Add(new MockExamSlotDto(
                    SlotId: slot.Id,
                    GlobalOrderIndex: slot.GlobalOrderIndex,
                    QuestionId: question.Id,
                    QuestionTypeId: slot.QuestionTypeId,
                    QuestionTypeCode: slot.QuestionType?.Code ?? question.QuestionType?.Code,
                    QuestionTypeName: slot.QuestionType?.Name ?? question.QuestionType?.Name ?? string.Empty,
                    ArchetypeCode: archetype,
                    MaxPoints: slot.MaxPoints,
                    InputModality: ResolveSlotInputModality(archetype),
                    MaxAudioPlays: slot.MaxAudioPlays,
                    AllowNotepad: slot.AllowNotepad,
                    KeepStimulusVisible: slot.KeepStimulusVisible,
                    Title: question.Title,
                    Content: question.Content,
                    ImageUrl: question.ImageUrl,
                    ImageDescription: question.ImageDescription,
                    AudioPreviewUrl: audioPreviewUrl,
                    AuthoringConfigJson: question.AuthoringConfigJson,
                    Items: studentItems,
                    Answers: answerBriefs));
            }

            sectionDtos.Add(new MockExamSectionDto(
                SectionId: section.Id,
                OrderIndex: section.OrderIndex,
                Title: section.Title,
                DurationMinutes: section.DurationMinutes,
                Slots: slotDtos));
        }

        return sectionDtos;
    }

    public static (List<MockExamSectionScorecardDto> SectionBreakdowns, decimal TotalScore) BuildSectionBreakdowns(
        ExamStructure structure,
        IReadOnlyList<(MockExamAnswer Answer, MockExamQuestionScoreDto Score)> mainResults)
    {
        var resultsByOrder = mainResults
            .GroupBy(r => r.Answer.OrderIndex)
            .ToDictionary(g => g.Key, g => g.ToList());

        var sectionBreakdowns = new List<MockExamSectionScorecardDto>(structure.Sections.Count);
        decimal totalEarned = 0m;

        foreach (var section in structure.Sections.OrderBy(s => s.OrderIndex))
        {
            var slotBreakdowns = new List<MockExamSlotScorecardDto>(section.Slots.Count);
            foreach (var slot in section.Slots.OrderBy(sl => sl.SlotOrderInSection))
            {
                var slotResults = resultsByOrder.GetValueOrDefault(slot.GlobalOrderIndex) ?? [];
                var firstQuestion = slotResults.FirstOrDefault().Answer?.Question;
                var questionId = firstQuestion?.Id ?? Guid.Empty;
                var archetype = slot.QuestionType?.ArchetypeCode
                    ?? firstQuestion?.QuestionType?.ArchetypeCode
                    ?? QuestionArchetype.OralStandard;

                decimal rawScore10;
                if (slotResults.Count == 0)
                {
                    rawScore10 = 0m;
                }
                else if (slotResults.Any(r => r.Answer.QuestionItemId.HasValue))
                {
                    decimal totalWeight = 0m;
                    decimal weightedScoreSum = 0m;
                    foreach (var r in slotResults)
                    {
                        var item = r.Answer.QuestionItem
                            ?? firstQuestion?.Items?.FirstOrDefault(i => i.Id == r.Answer.QuestionItemId);
                        var weight = item is { InternalWeight: > 0m } ? item.InternalWeight : 1.0000m;
                        totalWeight += weight;
                        weightedScoreSum += r.Score.Score * weight;
                    }

                    rawScore10 = totalWeight > 0m
                        ? Math.Clamp(Math.Round(weightedScoreSum / totalWeight, 2, MidpointRounding.AwayFromZero), 0m, 10.0m)
                        : 0m;
                }
                else
                {
                    rawScore10 = Math.Clamp(slotResults[0].Score.Score, 0m, 10.0m);
                }

                var earnedPoints = Math.Clamp(
                    Math.Round((rawScore10 / 10.0m) * slot.MaxPoints, 2, MidpointRounding.AwayFromZero),
                    0m,
                    slot.MaxPoints);

                var itemBreakdowns = slotResults
                    .OrderBy(r => r.Answer.QuestionItem?.OrderIndex ?? int.MaxValue)
                    .ThenBy(r => r.Answer.AnsweredAt)
                    .Select(r =>
                    {
                        var item = r.Answer.QuestionItem
                            ?? firstQuestion?.Items?.FirstOrDefault(i => i.Id == r.Answer.QuestionItemId);
                        return new MockExamItemScorecardDto(
                            AnswerId: r.Answer.Id,
                            QuestionItemId: r.Answer.QuestionItemId,
                            OrderIndex: item?.OrderIndex ?? 1,
                            PromptText: item?.PromptText ?? r.Score.Title,
                            InputModality: r.Answer.InputModality,
                            Transcript: r.Answer.AnswerText,
                            Score: r.Score.Score,
                            Feedback: r.Score.Feedback,
                            HasClozeAudio: r.Answer.ClozeAudio != null);
                    })
                    .ToList();

                var distinctFeedbacks = slotResults
                    .Select(r => r.Score.Feedback)
                    .Where(f => !string.IsNullOrWhiteSpace(f))
                    .Select(f => f!.Trim())
                    .Distinct(StringComparer.Ordinal)
                    .ToList();
                var slotFeedback = distinctFeedbacks.Count switch
                {
                    0 => null,
                    1 => distinctFeedbacks[0],
                    _ => string.Join(" | ", distinctFeedbacks)
                };

                slotBreakdowns.Add(new MockExamSlotScorecardDto(
                    SlotId: slot.Id,
                    SlotOrder: slot.GlobalOrderIndex,
                    QuestionId: questionId,
                    QuestionTypeId: slot.QuestionTypeId,
                    QuestionTypeCode: slot.QuestionType?.Code ?? firstQuestion?.QuestionType?.Code,
                    QuestionTypeName: slot.QuestionType?.Name ?? firstQuestion?.QuestionType?.Name ?? string.Empty,
                    ArchetypeCode: archetype,
                    MaxPoints: slot.MaxPoints,
                    EarnedPoints: earnedPoints,
                    RawScore10: rawScore10,
                    Feedback: slotFeedback,
                    ItemBreakdowns: itemBreakdowns));
            }

            var sectionMax = Math.Round(slotBreakdowns.Sum(s => s.MaxPoints), 2, MidpointRounding.AwayFromZero);
            var sectionEarned = Math.Round(slotBreakdowns.Sum(s => s.EarnedPoints), 2, MidpointRounding.AwayFromZero);
            totalEarned += sectionEarned;

            sectionBreakdowns.Add(new MockExamSectionScorecardDto(
                SectionId: section.Id,
                OrderIndex: section.OrderIndex,
                SectionTitle: section.Title,
                MaxPoints: sectionMax,
                EarnedPoints: sectionEarned,
                Slots: slotBreakdowns));
        }

        var totalScore = Math.Clamp(
            Math.Round(totalEarned, 2, MidpointRounding.AwayFromZero),
            0.0m,
            10.00m);

        return (sectionBreakdowns, totalScore);
    }
}
