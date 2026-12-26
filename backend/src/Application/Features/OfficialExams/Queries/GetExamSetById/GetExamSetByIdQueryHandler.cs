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

namespace OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;

public sealed class GetExamSetByIdQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetExamSetByIdQuery, Result<ExamSetDto>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Lecturer,
        UserRole.DepartmentHead,
        UserRole.ExaminationOfficer
    ];

    public async Task<Result<ExamSetDto>> Handle(GetExamSetByIdQuery request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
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
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var rawExamSet = await context.ExamSets
            .AsNoTracking()
            .AsSplitQuery()
            .Where(es => !es.IsSampleSet && es.Id == request.ExamSetId)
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
                    : (es.Assignment != null && es.Assignment.SessionId.HasValue
                        ? es.Assignment.SessionId
                        : es.SessionSets
                            .Where(ss => ss.RevokedAt == null)
                            .OrderByDescending(ss => ss.HandedOverAt)
                            .Select(ss => (Guid?)ss.SessionId)
                            .FirstOrDefault()),
                es.CreatedBy,
                es.SetCode,
                es.Status,
                es.ApprovedBy,
                es.ReviewNotes,
                es.SubmittedAt,
                es.ApprovedAt,
                HandedOverAt = es.SessionSets
                    .Where(ss => ss.RevokedAt == null)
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
                        RubricName = esq.ExamQuestion.Rubric.Name,
                        RubricDescription = esq.ExamQuestion.Rubric.Description,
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
                        esq.OrderIndex,
                        esq.ExamQuestion.Title,
                        esq.ExamQuestion.Content,
                        esq.ExamQuestion.BloomLevel,
                        esq.ExamQuestion.Difficulty,
                        esq.ExamQuestion.BankCurationStatus,
                        esq.ExamQuestion.CloId
                    })
                    .ToList()
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (rawExamSet is null)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        var examSet = new ExamSetDto
        {
            Id = rawExamSet.Id,
            AssignmentId = rawExamSet.AssignmentId,
            StructureId = rawExamSet.StructureId,
            StructureVersion = rawExamSet.StructureVersion,
            CourseId = rawExamSet.CourseId,
            CourseCode = rawExamSet.CourseCode,
            AcademicProgramCode = rawExamSet.AcademicProgramCode,
            SessionId = rawExamSet.SessionId,
            CreatedBy = rawExamSet.CreatedBy,
            SetCode = rawExamSet.SetCode,
            Status = rawExamSet.Status,
            ApprovedBy = rawExamSet.ApprovedBy,
            ReviewNotes = rawExamSet.ReviewNotes,
            SubmittedAt = rawExamSet.SubmittedAt,
            ApprovedAt = rawExamSet.ApprovedAt,
            HandedOverAt = rawExamSet.HandedOverAt,
            GeneratedAt = rawExamSet.GeneratedAt,
            IsSampleSet = rawExamSet.IsSampleSet,
            IsActive = rawExamSet.IsActive,
            OverlapSeverity = "NONE",
            YellowOverlapRatio = 0m,
            Questions = rawExamSet.Questions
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
                    SampleAnswer = q.SampleAnswer,
                    ImageUrl = q.ImageUrl,
                    ImageDescription = q.ImageDescription,
                    AudioObjectKey = q.AudioObjectKey,
                    HasAudio = q.HasAudio,
                    AuthoringConfigJson = q.AuthoringConfigJson,
                    ItemCount = q.ItemCount,
                    Items = q.Items,
                    RubricName = q.RubricName,
                    RubricDescription = q.RubricDescription,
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
                    OrderIndex = q.OrderIndex,
                    Title = q.Title,
                    Content = q.Content,
                    BloomLevel = q.BloomLevel,
                    Difficulty = q.Difficulty,
                    IsDuplicate = false,
                    DuplicateInSets = new List<string>(),
                    OverlapSeverity = "NONE",
                    BankCurationStatus = q.BankCurationStatus,
                    CloId = q.CloId
                })
                .ToList()
        };

        var detailTypeIds = examSet.Questions
            .Where(q => q.QuestionTypeId.HasValue && q.QuestionTypeId.Value != Guid.Empty)
            .Select(q => q.QuestionTypeId!.Value)
            .Distinct()
            .ToList();
        if (detailTypeIds.Count > 0)
        {
            var typeMeta = await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => detailTypeIds.Contains(qt.Id))
                .ToDictionaryAsync(qt => qt.Id, qt => (qt.Name, qt.ArchetypeCode), cancellationToken);
            foreach (var q in examSet.Questions)
            {
                if (q.QuestionTypeId.HasValue && typeMeta.TryGetValue(q.QuestionTypeId.Value, out var meta))
                {
                    q.QuestionTypeName = meta.Name;
                    q.ArchetypeCode = meta.ArchetypeCode;
                }
            }
        }

        var sourceQuestionIds = examSet.Questions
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
            foreach (var q in examSet.Questions)
            {
                if (q.SourceQuestionId.HasValue
                    && q.SourceQuestionId.Value != q.QuestionId
                    && sourceCurationById.TryGetValue(q.SourceQuestionId.Value, out var srcCuration))
                {
                    q.BankCurationStatus = srcCuration;
                }
            }
        }

        var canAccessCourse = await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(
            context,
            examSet.CourseId,
            actor.Id,
            actor.Role,
            allowExaminationOfficer: true,
            cancellationToken);

        if (!canAccessCourse)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var isExamOfficer = string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);

        if (isExamOfficer)
        {
            if (!examSet.HandedOverAt.HasValue || examSet.IsSampleSet)
            {
                return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
            }

            if (!examSet.IsActive)
            {
                return Result<ExamSetDto>.Failure(OfficialExamErrors.ExamSetNotFound);
            }
        }
        else if (isLecturer)
        {
            // GV xem được mọi bộ đề do mình tạo (cả theo phân công lẫn chủ động assignmentId == null) + Đề mẫu đang hoạt động
            var canLecturerSee = examSet.CreatedBy == actor.Id
                || (examSet.IsSampleSet && examSet.IsActive && examSet.Status != ExamSetStatus.Rejected);
            if (!canLecturerSee)
            {
                return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
            }

            if (!examSet.IsActive && !request.IncludeInactive)
            {
                return Result<ExamSetDto>.Failure(OfficialExamErrors.ExamSetNotFound);
            }
        }
        else if (!examSet.IsActive && !request.IncludeInactive)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        if (isDeptHead && !examSet.IsSampleSet && examSet.Status == ExamSetStatus.Draft && examSet.CreatedBy != actor.Id)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        await ExamSetOverlapEnricher.EnrichAsync(
            context,
            [examSet],
            actor.Id,
            isDeptHead,
            isLecturer,
            cancellationToken);

        if (isDeptHead && !examSet.IsSampleSet)
            examSet.Similarity = await ExamSimilarityRules.Report(context, examSet.Id, cancellationToken);

        else if (isLecturer && examSet.CreatedBy == actor.Id && !examSet.IsSampleSet && examSet.Status != ExamSetStatus.Draft)
        {
            // Only expose the aggregate to the author, never the reference paper or its questions.
            var report = await ExamSimilarityRules.Report(context, examSet.Id, cancellationToken);
            if (report.ComparedPaper != null)
                examSet.OverallSimilarityPercent = report.SimilarityPercent;
        }

        return Result<ExamSetDto>.Success(examSet);
    }
}
