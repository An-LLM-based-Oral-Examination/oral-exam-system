using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts;

internal sealed record ValidatedTypeAllocation(
    CourseQuestionType QuestionType,
    int QuestionCount);

internal sealed record ValidatedQuestionTypesPlan(
    IReadOnlyList<ValidatedTypeAllocation> OrderedAllocations,
    IReadOnlyList<Guid> DistinctSelectedQuestionIds,
    bool ForbidsFollowUp)
{
    public IReadOnlyList<InClassShiftTypeAllocationDto> ToDtos() =>
        OrderedAllocations
            .Select(a => new InClassShiftTypeAllocationDto(
                a.QuestionType.Id,
                a.QuestionType.Code,
                a.QuestionType.Name,
                a.QuestionType.ArchetypeCode,
                a.QuestionCount))
            .ToList();

    public IReadOnlyList<ResultSectionInput> ToResultSectionInputs() =>
        OrderedAllocations
            .Select(a => new ResultSectionInput(a.QuestionType.Name, a.QuestionCount))
            .ToList();
}

internal static class InClassTypeAllocationValidator
{
    public static async Task<Result<ValidatedQuestionTypesPlan>> ValidateAndBuildPlanAsync(
        IApplicationDbContext context,
        Guid courseId,
        int totalQuestionsPerStudent,
        IReadOnlyList<string> selectedDifficulties,
        IReadOnlyList<InClassShiftTypeAllocationInput>? requestedAllocations,
        IReadOnlyList<Guid>? requestedSelectedQuestionIds,
        CancellationToken cancellationToken)
    {
        if (requestedAllocations is null || requestedAllocations.Count == 0)
        {
            return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.EmptyTypeAllocations);
        }

        var countByTypeId = new Dictionary<Guid, int>();
        foreach (var alloc in requestedAllocations)
        {
            if (alloc is null || alloc.QuestionTypeId == Guid.Empty)
            {
                return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.InvalidCourseQuestionType);
            }

            if (alloc.QuestionCount is < 1 or > 10)
            {
                return Result<ValidatedQuestionTypesPlan>.Failure(
                    "UNPROCESSABLE: Số lượng câu hỏi cho mỗi Loại câu hỏi (TypeAllocations) phải từ 1 đến 10.");
            }

            if (!countByTypeId.TryAdd(alloc.QuestionTypeId, alloc.QuestionCount))
            {
                return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.DuplicateTypeAllocation);
            }
        }

        if (countByTypeId.Values.Sum() != totalQuestionsPerStudent)
        {
            return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.TypeAllocationCountMismatch);
        }

        var requestedTypeIds = countByTypeId.Keys.ToList();
        var matchedTypes = await context.CourseQuestionTypes
            .AsNoTracking()
            .Where(qt => qt.CourseId == courseId && qt.IsActive && requestedTypeIds.Contains(qt.Id))
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.Name)
            .ThenBy(qt => qt.Id)
            .ToListAsync(cancellationToken);

        if (matchedTypes.Count != requestedTypeIds.Count)
        {
            return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.InvalidCourseQuestionType);
        }

        if (matchedTypes.Any(qt => PracticeQuestionDtoHelper.IsPart4Archetype(qt.ArchetypeCode)))
        {
            return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.Part4ArchetypeNotAllowed);
        }

        var orderedAllocations = matchedTypes
            .Select(qt => new ValidatedTypeAllocation(qt, countByTypeId[qt.Id]))
            .ToList();

        var distinctSelectedIds = new List<Guid>();
        if (requestedSelectedQuestionIds is { Count: > 0 })
        {
            if (requestedSelectedQuestionIds.Any(id => id == Guid.Empty))
            {
                return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.InvalidSelectedQuestionIds);
            }

            distinctSelectedIds = requestedSelectedQuestionIds.Distinct().ToList();
            var basketQuestions = await context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Where(q => distinctSelectedIds.Contains(q.Id))
                .Select(q => new
                {
                    q.Id,
                    q.CourseId,
                    q.ApprovalStatus,
                    q.IsActive,
                    q.IsDeleted,
                    q.QuestionTypeId,
                    ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
                })
                .ToListAsync(cancellationToken);

            if (basketQuestions.Count != distinctSelectedIds.Count ||
                basketQuestions.Any(q =>
                    q.CourseId != courseId ||
                    q.ApprovalStatus != ApprovalStatus.Approved ||
                    !q.IsActive ||
                    q.IsDeleted ||
                    !q.QuestionTypeId.HasValue ||
                    PracticeQuestionDtoHelper.IsPart4Archetype(q.ArchetypeCode)))
            {
                return Result<ValidatedQuestionTypesPlan>.Failure(InClassShiftErrors.InvalidSelectedQuestionIds);
            }
        }

        var diffSet = selectedDifficulties.ToHashSet(StringComparer.Ordinal);
        var candidateQuery = context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Where(q =>
                q.CourseId == courseId &&
                q.ApprovalStatus == ApprovalStatus.Approved &&
                q.IsActive &&
                !q.IsDeleted &&
                q.QuestionTypeId.HasValue &&
                requestedTypeIds.Contains(q.QuestionTypeId.Value));

        if (distinctSelectedIds.Count > 0)
        {
            candidateQuery = candidateQuery.Where(q => distinctSelectedIds.Contains(q.Id));
        }

        var rawCandidates = await candidateQuery
            .Select(q => new
            {
                q.Id,
                q.QuestionTypeId,
                q.Difficulty,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
            })
            .ToListAsync(cancellationToken);

        var countByType = requestedTypeIds.ToDictionary(id => id, _ => 0);
        foreach (var q in rawCandidates)
        {
            if (PracticeQuestionDtoHelper.IsPart4Archetype(q.ArchetypeCode))
            {
                continue;
            }

            if (q.QuestionTypeId.HasValue &&
                InClassShiftPoolConfig.TryNormalizeDifficulty(q.Difficulty, out var normDiff) &&
                diffSet.Contains(normDiff))
            {
                countByType[q.QuestionTypeId.Value]++;
            }
        }

        foreach (var alloc in orderedAllocations)
        {
            var available = countByType.GetValueOrDefault(alloc.QuestionType.Id, 0);
            if (available < alloc.QuestionCount)
            {
                var scopeLabel = distinctSelectedIds.Count > 0 ? "Giỏ câu hỏi đã chọn" : "Ngân hàng câu hỏi";
                return Result<ValidatedQuestionTypesPlan>.Failure(
                    $"UNPROCESSABLE: {scopeLabel} cho loại '{alloc.QuestionType.Name}' không đủ câu hỏi đã duyệt (cần {alloc.QuestionCount} câu, hiện có {available} câu).");
            }
        }

        var forbidsFollowUp = orderedAllocations.Any(a =>
            InClassScoreAggregator.DoesArchetypeForbidFollowUp(a.QuestionType.ArchetypeCode));

        return Result<ValidatedQuestionTypesPlan>.Success(new ValidatedQuestionTypesPlan(
            orderedAllocations,
            distinctSelectedIds,
            forbidsFollowUp));
    }
}
