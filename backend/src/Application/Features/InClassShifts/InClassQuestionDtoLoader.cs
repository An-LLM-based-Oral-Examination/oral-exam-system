using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts;

internal static class InClassQuestionDtoLoader
{
    public static async Task<List<InClassAssignedQuestionDto>> LoadOrderedAsync(
        IApplicationDbContext context,
        IStorageService? storageService,
        IReadOnlyList<Guid> questionIds,
        CancellationToken cancellationToken)
    {
        var map = await LoadMapAsync(context, storageService, questionIds, cancellationToken);
        var ordered = new List<InClassAssignedQuestionDto>(questionIds.Count);
        foreach (var id in questionIds)
        {
            if (map.TryGetValue(id, out var dto))
            {
                ordered.Add(dto);
            }
        }

        return ordered;
    }

    public static async Task<Dictionary<Guid, InClassAssignedQuestionDto>> LoadMapAsync(
        IApplicationDbContext context,
        IStorageService? storageService,
        IReadOnlyCollection<Guid> questionIds,
        CancellationToken cancellationToken)
    {
        var distinctIds = questionIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (distinctIds.Count == 0)
        {
            return new Dictionary<Guid, InClassAssignedQuestionDto>();
        }

        var rawQuestions = await context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.Course)
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .AsSplitQuery()
            .Where(q => distinctIds.Contains(q.Id))
            .ToListAsync(cancellationToken);

        var map = new Dictionary<Guid, InClassAssignedQuestionDto>(rawQuestions.Count);
        foreach (var q in rawQuestions)
        {
            var audioPreviewUrl = await PracticeQuestionDtoHelper.TryCreateAudioPreviewUrlAsync(
                storageService,
                q.CourseId,
                q.AudioObjectKey,
                cancellationToken);

            var studentItems = q.Items is { Count: > 0 }
                ? OralExamination.Application.Common.WebCloze.Mask(q.QuestionType?.ArchetypeCode, PracticeQuestionDtoHelper.BuildStudentItems(q.Items))
                : null;

            map[q.Id] = new InClassAssignedQuestionDto(
                q.Id,
                q.Title,
                q.Content,
                q.Difficulty.ToString().ToLowerInvariant(),
                q.BloomLevel.ToString().ToLowerInvariant(),
                q.ImageUrl,
                q.ImageDescription,
                q.QuestionTypeId,
                q.QuestionType?.Code,
                q.QuestionType?.Name,
                q.QuestionType?.ArchetypeCode ?? (q.QuestionTypeId.HasValue ? QuestionArchetype.OralStandard : null),
                audioPreviewUrl,
                q.AuthoringConfigJson,
                studentItems,
                ExamInputMode: q.Course?.ExamInputMode,
                TranscriptBufferSeconds: q.Course?.TranscriptBufferSeconds);
        }

        return map;
    }
}
