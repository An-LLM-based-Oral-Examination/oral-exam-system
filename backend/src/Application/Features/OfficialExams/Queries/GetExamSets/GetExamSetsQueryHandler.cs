using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;

public sealed class GetExamSetsQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetExamSetsQuery, Result<List<ExamSetDto>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Lecturer,
        UserRole.DepartmentHead,
        UserRole.ExaminationOfficer
    ];

    public async Task<Result<List<ExamSetDto>>> Handle(GetExamSetsQuery request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null
            || !AllowedRoles.Contains(actor.Role, StringComparer.OrdinalIgnoreCase)
            || !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var hasCourseId = request.CourseId.HasValue && request.CourseId.Value != Guid.Empty;
        var hasStructureId = request.StructureId.HasValue && request.StructureId.Value != Guid.Empty;
        if (!hasCourseId && !hasStructureId)
        {
            return Result<List<ExamSetDto>>.Failure(
                "VALIDATION: Cần cung cấp ít nhất CourseId hoặc StructureId để tra cứu bộ đề.");
        }

        if (hasCourseId)
        {
            var canAccessCourse = await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(
                context,
                request.CourseId!.Value,
                actor.Id,
                actor.Role,
                allowExaminationOfficer: true,
                cancellationToken);

            if (!canAccessCourse)
            {
                return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
            }
        }

        Guid effectiveCourseId;
        if (hasStructureId)
        {
            var structure = await context.ExamStructures
                .AsNoTracking()
                .Where(s => s.Id == request.StructureId!.Value)
                .Select(s => new { s.Id, s.CourseId })
                .FirstOrDefaultAsync(cancellationToken);

            if (structure is null || (hasCourseId && structure.CourseId != request.CourseId!.Value))
            {
                return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.StructureNotFound);
            }

            effectiveCourseId = hasCourseId ? request.CourseId!.Value : structure.CourseId;

            if (!hasCourseId)
            {
                var canAccessResolvedCourse = await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(
                    context,
                    effectiveCourseId,
                    actor.Id,
                    actor.Role,
                    allowExaminationOfficer: true,
                    cancellationToken);

                if (!canAccessResolvedCourse)
                {
                    return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
                }
            }
        }
        else
        {
            effectiveCourseId = request.CourseId!.Value;
        }

        var query = context.ExamSets
            .AsNoTracking()
            .Where(es => !es.IsSampleSet && es.CourseId == effectiveCourseId);

        if (hasStructureId)
        {
            query = query.Where(es => es.StructureId == request.StructureId!.Value);
        }

        var isExamOfficer = string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);

        if (!request.IncludeInactive || isExamOfficer)
        {
            query = query.Where(es => es.IsActive);
        }

        var normalizedStatus = string.IsNullOrWhiteSpace(request.Status)
            ? null
            : request.Status.Trim().ToUpperInvariant();

        if (isExamOfficer)
        {
            if (normalizedStatus is not null
                && !string.Equals(normalizedStatus, ExamSetStatus.HandedOver, StringComparison.OrdinalIgnoreCase)
                && !string.Equals(normalizedStatus, ExamSetStatus.Official, StringComparison.OrdinalIgnoreCase))
            {
                return Result<List<ExamSetDto>>.Failure(OfficialExamErrors.Forbidden);
            }

            query = query.Where(es => !es.IsSampleSet && es.SessionSets.Any(ss => ss.RevokedAt == null));
        }
        else if (isLecturer)
        {
            query = query.Where(es =>
                es.CreatedBy == actor.Id
                || (es.IsSampleSet && es.IsActive && es.Status != ExamSetStatus.Rejected));
        }

        if (isDeptHead)
        {
            query = query.Where(es =>
                (es.IsSampleSet && es.IsActive && es.Status != ExamSetStatus.Rejected)
                || (!es.IsSampleSet && (es.Status != ExamSetStatus.Draft || es.CreatedBy == actor.Id)));
        }

        var hasSessionId = request.SessionId.HasValue && request.SessionId.Value != Guid.Empty;
        Guid? effectiveSessionIdFilter = hasSessionId ? request.SessionId!.Value : null;
        if (effectiveSessionIdFilter.HasValue)
        {
            var sid = effectiveSessionIdFilter.Value;
            if (isExamOfficer)
            {
                query = query.Where(es => es.SessionSets.Any(ss => ss.SessionId == sid && ss.RevokedAt == null));
            }
            else
            {
                query = query.Where(es =>
                    es.SessionSets.Any(ss => ss.SessionId == sid && ss.RevokedAt == null)
                    || (es.Assignment != null && es.Assignment.SessionId == sid)
                    || es.IsSampleSet);
            }
        }

        if (normalizedStatus is not null)
        {
            if (string.Equals(normalizedStatus, ExamSetStatus.HandedOver, StringComparison.OrdinalIgnoreCase))
            {
                query = effectiveSessionIdFilter.HasValue
                    ? query.Where(es => es.SessionSets.Any(ss => ss.SessionId == effectiveSessionIdFilter.Value && ss.RevokedAt == null))
                    : query.Where(es => es.SessionSets.Any(ss => ss.RevokedAt == null));
            }
            else
            {
                query = query.Where(es => es.Status == normalizedStatus);
            }
        }

        var rawExamSets = await query
            .AsSplitQuery()
            .OrderBy(es => es.SetCode)
            .Select(es => new
            {
                es.Id,
                es.AssignmentId,
                es.StructureId,
                StructureVersion = es.Structure.Version,
                es.CourseId,
                CourseCode = es.Course.Code,
                AcademicProgramCode = es.Course.AcademicProgram != null ? es.Course.AcademicProgram.Code : null,
                SessionId = es.IsSampleSet
                    ? (Guid?)null
                    : (effectiveSessionIdFilter
                        ?? (es.Assignment != null && es.Assignment.SessionId.HasValue
                            ? es.Assignment.SessionId
                            : es.SessionSets
                                .Where(ss => ss.RevokedAt == null)
                                .OrderByDescending(ss => ss.HandedOverAt)
                                .Select(ss => (Guid?)ss.SessionId)
                                .FirstOrDefault())),
                es.CreatedBy,
                es.SetCode,
                es.Status,
                es.ApprovedBy,
                es.ReviewNotes,
                es.SubmittedAt,
                es.ApprovedAt,
                HandedOverAt = es.SessionSets
                    .Where(ss => ss.RevokedAt == null && (effectiveSessionIdFilter == null || ss.SessionId == effectiveSessionIdFilter))
                    .OrderByDescending(ss => ss.HandedOverAt)
                    .Select(ss => (DateTime?)ss.HandedOverAt)
                    .FirstOrDefault(),
                es.GeneratedAt,
                es.IsSampleSet,
                es.IsActive,
                Questions = es.ExamSetQuestions
                    .OrderBy(esq => esq.OrderIndex)
                    .Select(esq => new
                    {
                        QuestionId = esq.ExamQuestionId,
                        SourceQuestionId = esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId,
                        esq.StructureSlotId,
                        ContextSourceSlotId = esq.StructureSlot == null ? (Guid?)null : esq.StructureSlot.ContextSourceSlotId,
                        SectionId = esq.StructureSlot != null ? (Guid?)esq.StructureSlot.SectionId : null,
                        SectionOrderIndex = esq.StructureSlot != null ? (int?)esq.StructureSlot.Section.OrderIndex : null,
                        SectionTitle = esq.StructureSlot != null ? esq.StructureSlot.Section.Title : null,
                        SectionScoringRuleNotes = esq.StructureSlot != null ? esq.StructureSlot.Section.ScoringRuleNotes : null,
                        SectionAuthoringGuidelineNotes = esq.StructureSlot != null ? esq.StructureSlot.Section.AuthoringGuidelineNotes : null,
                        SlotOrderInSection = esq.StructureSlot != null ? (int?)esq.StructureSlot.SlotOrderInSection : null,
                        SlotScoringRuleNotes = esq.StructureSlot != null ? esq.StructureSlot.ScoringRuleNotes : null,
                        SlotAuthoringGuidelineNotes = esq.StructureSlot != null ? esq.StructureSlot.AuthoringGuidelineNotes : null,
                        QuestionTypeId = (Guid?)esq.ExamQuestion.QuestionTypeId,
                        MaxPoints = esq.StructureSlot != null ? (decimal?)esq.StructureSlot.MaxPoints : null,
                        esq.ExamQuestion.Source,
                        esq.IsBankQuestion,
                        esq.ExamQuestion.KeyPoints,
                        esq.OrderIndex,
                        esq.ExamQuestion.Title,
                        esq.ExamQuestion.Content,
                        esq.ExamQuestion.BloomLevel,
                        esq.ExamQuestion.Difficulty,
                        esq.ExamQuestion.CloId,
                        esq.ExamQuestion.SampleAnswer,
                        esq.ExamQuestion.ImageUrl,
                        esq.ExamQuestion.ImageDescription,
                        esq.ExamQuestion.AudioObjectKey,
                        HasAudio = esq.ExamQuestion.AudioObjectKey != null && esq.ExamQuestion.AudioObjectKey.Trim() != "",
                        esq.ExamQuestion.AuthoringConfigJson,
                        ItemCount = esq.ExamQuestion.Items.Count(),
                        Items = esq.ExamQuestion.Items
                            .OrderBy(i => i.OrderIndex)
                            .Select(i => new ExamQuestionItemDto(
                                i.Id,
                                i.OrderIndex,
                                i.PromptText,
                                i.ExpectedAnswer,
                                i.ScoringNotes,
                                i.InternalWeight,
                                i.PromptTtsAudioKey))
                            .ToList(),
                        RubricDescription = esq.ExamQuestion.Rubric.Description,
                        RubricName = esq.ExamQuestion.Rubric.Name,
                        TotalMaxScore = esq.ExamQuestion.Rubric.TotalMaxScore,
                        Criteria = esq.ExamQuestion.Rubric.Criteria
                            .OrderBy(r => r.OrderIndex)
                            .Select(r => new
                            {
                                r.CriterionName,
                                r.Description,
                                r.MaxScore,
                                r.Weight,
                                r.BloomLevel,
                                r.OrderIndex,
                                r.BandDescriptorsJson
                            })
                            .ToList(),
                        esq.ExamQuestion.BankCurationStatus
                    })
                    .ToList()
            })
            .ToListAsync(cancellationToken);

        var examSets = rawExamSets
            .Select(es => new ExamSetDto
            {
                Id = es.Id,
                AssignmentId = es.AssignmentId,
                StructureId = es.StructureId,
                StructureVersion = es.StructureVersion,
                CourseId = es.CourseId,
                CourseCode = es.CourseCode,
                AcademicProgramCode = es.AcademicProgramCode,
                SessionId = es.SessionId,
                CreatedBy = es.CreatedBy,
                SetCode = es.SetCode,
                Status = es.Status,
                ApprovedBy = es.ApprovedBy,
                ReviewNotes = es.ReviewNotes,
                SubmittedAt = es.SubmittedAt,
                ApprovedAt = es.ApprovedAt,
                HandedOverAt = es.HandedOverAt,
                GeneratedAt = es.GeneratedAt,
                IsSampleSet = es.IsSampleSet,
                IsActive = es.IsActive,
                OverlapSeverity = "NONE",
                YellowOverlapRatio = 0m,
                Questions = es.Questions
                    .Select(q => new ExamSetQuestionItemDto
                    {
                        QuestionId = q.QuestionId,
                        SourceQuestionId = q.SourceQuestionId,
                        StructureSlotId = q.StructureSlotId,
                    ContextSourceSlotId = q.ContextSourceSlotId,
                        SectionId = q.SectionId,
                        SectionOrderIndex = q.SectionOrderIndex,
                        SectionTitle = q.SectionTitle,
                        SectionScoringRuleNotes = q.SectionScoringRuleNotes,
                        SectionAuthoringGuidelineNotes = q.SectionAuthoringGuidelineNotes,
                        SlotOrderInSection = q.SlotOrderInSection,
                        SlotScoringRuleNotes = q.SlotScoringRuleNotes,
                        SlotAuthoringGuidelineNotes = q.SlotAuthoringGuidelineNotes,
                        QuestionTypeId = q.QuestionTypeId,
                        QuestionTypeName = null,
                        ArchetypeCode = QuestionArchetype.OralStandard,
                        MaxPoints = q.MaxPoints,
                        Source = q.Source,
                        IsBankQuestion = q.IsBankQuestion,
                        KeyPoints = q.KeyPoints,
                        OrderIndex = q.OrderIndex,
                        Title = q.Title,
                        Content = q.Content,
                        BloomLevel = q.BloomLevel,
                        Difficulty = q.Difficulty,
                        CloId = q.CloId,
                        SampleAnswer = q.SampleAnswer,
                        ImageUrl = q.ImageUrl,
                        ImageDescription = q.ImageDescription,
                        AudioObjectKey = q.AudioObjectKey,
                        HasAudio = q.HasAudio,
                        AuthoringConfigJson = q.AuthoringConfigJson,
                        ItemCount = q.ItemCount,
                        Items = q.Items,
                        RubricDescription = q.RubricDescription,
                        RubricName = q.RubricName,
                        TotalMaxScore = q.TotalMaxScore,
                        Criteria = q.Criteria
                            .Select(r => new PaperCriterionDto(
                                r.CriterionName,
                                r.Description,
                                r.MaxScore,
                                r.Weight,
                                r.BloomLevel,
                                r.OrderIndex,
                                RubricBandDescriptorHelper.Parse(r.BandDescriptorsJson)))
                            .ToList(),
                        IsDuplicate = false,
                        DuplicateInSets = new List<string>(),
                        OverlapSeverity = "NONE",
                        BankCurationStatus = q.BankCurationStatus
                    })
                    .ToList()
            })
            .ToList();

        var examSetTypeIds = examSets
            .SelectMany(es => es.Questions)
            .Where(q => q.QuestionTypeId.HasValue && q.QuestionTypeId.Value != Guid.Empty)
            .Select(q => q.QuestionTypeId!.Value)
            .Distinct()
            .ToList();
        if (examSetTypeIds.Count > 0)
        {
            var typeMeta = await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => examSetTypeIds.Contains(qt.Id))
                .ToDictionaryAsync(qt => qt.Id, qt => (qt.Name, qt.ArchetypeCode), cancellationToken);
            foreach (var es in examSets)
            {
                foreach (var q in es.Questions)
                {
                    if (q.QuestionTypeId.HasValue && typeMeta.TryGetValue(q.QuestionTypeId.Value, out var meta))
                    {
                        q.QuestionTypeName = meta.Name;
                        q.ArchetypeCode = meta.ArchetypeCode;
                    }
                }
            }
        }

        var sourceQuestionIds = examSets
            .SelectMany(es => es.Questions)
            .Where(q => q.SourceQuestionId.HasValue && q.SourceQuestionId.Value != Guid.Empty && q.SourceQuestionId.Value != q.QuestionId)
            .Select(q => q.SourceQuestionId!.Value)
            .Distinct()
            .ToList();
        if (sourceQuestionIds.Count > 0)
        {
            var sourceCurationById = await context.ExamQuestions
                .AsNoTracking()
                .Where(q => sourceQuestionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, q => q.BankCurationStatus, cancellationToken);
            foreach (var es in examSets)
            {
                foreach (var q in es.Questions)
                {
                    if (q.SourceQuestionId.HasValue
                        && q.SourceQuestionId.Value != q.QuestionId
                        && sourceCurationById.TryGetValue(q.SourceQuestionId.Value, out var srcCuration))
                    {
                        q.BankCurationStatus = srcCuration;
                    }
                }
            }
        }

        await ExamSetOverlapEnricher.EnrichAsync(
            context,
            examSets,
            actor.Id,
            isDeptHead,
            isLecturer,
            cancellationToken);

        return Result<List<ExamSetDto>>.Success(examSets);
    }
}
