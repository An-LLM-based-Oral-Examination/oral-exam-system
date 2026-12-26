using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;

public sealed class UpdateExamSetCommandHandler(IApplicationDbContext context)
    : IRequestHandler<UpdateExamSetCommand, Result<ExamSetDto>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Lecturer,
        UserRole.DepartmentHead
    ];

    public async Task<Result<ExamSetDto>> Handle(UpdateExamSetCommand request, CancellationToken cancellationToken)
    {
        var courseId = await context.ExamSets.AsNoTracking()
            .Where(es => es.Id == request.ExamSetId)
            .Select(es => (Guid?)es.CourseId)
            .FirstOrDefaultAsync(cancellationToken);

        return courseId.HasValue
            ? await context.ExecuteCourseBlueprintLockAsync(courseId.Value, ct => UpdateAsync(request, ct), cancellationToken)
            : await UpdateAsync(request, cancellationToken);
    }

    private async Task<Result<ExamSetDto>> UpdateAsync(UpdateExamSetCommand request, CancellationToken cancellationToken)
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
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);
        if (actor is null
            || !actor.IsActive
            || !AllowedRoles.Contains(actor.Role, StringComparer.OrdinalIgnoreCase)
            || !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var examSet = await context.ExamSets
            .Include(es => es.Course)
                .ThenInclude(c => c!.AcademicProgram)
            .Include(es => es.Assignment)
            .Include(es => es.Structure)
                .ThenInclude(s => s.Sections)
            .Include(es => es.Structure)
                .ThenInclude(s => s.Slots)
                    .ThenInclude(sl => sl.QuestionType)
            .Include(es => es.ExamSetQuestions)
                .ThenInclude(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Rubric)
                        .ThenInclude(r => r.Criteria)
            .Include(es => es.ExamSetQuestions)
                .ThenInclude(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Items)
            .AsSplitQuery()
            .FirstOrDefaultAsync(es => es.Id == request.ExamSetId, cancellationToken);

        if (examSet is null)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        if (examSet.Course is null || !examSet.Course.IsActive)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.CourseNotFound);
        }

        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);

        if (examSet.IsSampleSet)
        {
            return Result<ExamSetDto>.Failure(
                "FORBIDDEN: Đề mẫu đã được lưu trữ.");
        }

        if (isDeptHead && !examSet.IsSampleSet)
        {
            return Result<ExamSetDto>.Failure("FORBIDDEN: Bộ đề thi thật do giảng viên soạn; Trưởng bộ môn chỉ quản lý khung đề, duyệt bộ đề.");
        }

        if (isDeptHead && request.InlineManualQuestions is { Count: > 0 })
        {
            return Result<ExamSetDto>.Failure("FORBIDDEN: Câu hỏi thi thật do giảng viên soạn; bộ đề mẫu chỉ dùng câu hỏi đã có.");
        }

        var canAccessExamSet = actor.Role switch
        {
            UserRole.DepartmentHead => AcademicCourseOwnership.IsOwnedBy(examSet.Course, actor.Id),
            UserRole.Lecturer => examSet.CreatedBy == actor.Id
                && await OfficialExamAuthorization.CanLecturerAccessCourseAsync(
                    context, examSet.CourseId, actor.Id, cancellationToken),
            _ => false
        };
        if (!canAccessExamSet)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
        }

        if (examSet.AssignmentId.HasValue)
            return Result<ExamSetDto>.Failure("CONFLICT: Bộ đề theo phân công phải được chỉnh sửa/trả về qua luồng chuẩn bị đề để giữ lịch sử phiên bản.");

        if (!examSet.IsActive)
        {
            return Result<ExamSetDto>.Failure("CONFLICT: Bộ đề đã bị xóa mềm và không thể chỉnh sửa.");
        }

        if (!examSet.IsSampleSet && examSet.Status is not (ExamSetStatus.Draft or ExamSetStatus.NeedsRevision or ExamSetStatus.Rejected))
        {
            return Result<ExamSetDto>.Failure(
                "CONFLICT: Chỉ có thể chỉnh sửa bộ đề đang ở trạng thái DRAFT, NEEDS_REVISION hoặc REJECTED.");
        }

        var hasActiveHandover = await context.OfficialExamSessionSets
            .AsNoTracking()
            .AnyAsync(ss => ss.ExamSetId == examSet.Id && ss.RevokedAt == null, cancellationToken);
        if (hasActiveHandover)
        {
            return Result<ExamSetDto>.Failure("CONFLICT: Không thể chỉnh sửa bộ đề đã được bàn giao cho kỳ thi.");
        }

        var targetSetCode = examSet.SetCode;
        if (request.SetCode is not null)
        {
            if (!examSet.IsSampleSet &&
                !string.Equals(request.SetCode.Trim(), examSet.SetCode, StringComparison.OrdinalIgnoreCase))
            {
                return Result<ExamSetDto>.Failure("FORBIDDEN: Giảng viên không được đổi mã bộ đề do hệ thống cấp.");
            }

            if (string.IsNullOrWhiteSpace(request.SetCode))
            {
                return Result<ExamSetDto>.Failure("VALIDATION: Mã bộ đề (SetCode) không được để trống.");
            }

            var normalizedCode = request.SetCode.Trim().ToUpperInvariant();
            if (normalizedCode.Length > 50)
            {
                return Result<ExamSetDto>.Failure("VALIDATION: Mã bộ đề (SetCode) không được vượt quá 50 ký tự.");
            }

            if (!string.Equals(normalizedCode, examSet.SetCode, StringComparison.OrdinalIgnoreCase))
            {
                var codeExists = await context.ExamSets
                    .AsNoTracking()
                    .AnyAsync(es =>
                        es.Id != examSet.Id
                        && es.CourseId == examSet.CourseId
                        && es.IsActive
                        && es.SetCode == normalizedCode,
                        cancellationToken);
                if (codeExists)
                {
                    return Result<ExamSetDto>.Failure($"CONFLICT: Mã bộ đề '{normalizedCode}' đã tồn tại trong môn học này.");
                }
            }

            targetSetCode = normalizedCode;
        }

        var now = DateTime.UtcNow;
        var builtInline = await ExamSetInlineQuestionHelper.BuildAsync(
            context,
            examSet.CourseId,
            examSet.StructureId,
            actor.Id,
            request.InlineManualQuestions ?? [],
            now,
            cancellationToken);
        if (!builtInline.IsSuccess)
        {
            return Result<ExamSetDto>.Failure(builtInline.Error);
        }

        var inlineQuestions = builtInline.Value!.Questions;
        var inlineRubrics = builtInline.Value.Rubrics;

        var rubricById = inlineRubrics.ToDictionary(x => x.Id);
        var referencedRubricIds = inlineQuestions
            .Where(q => !rubricById.ContainsKey(q.RubricId))
            .Select(q => q.RubricId)
            .Distinct()
            .ToList();
        if (referencedRubricIds.Count > 0)
        {
            var dbRubrics = await context.Rubrics.AsNoTracking()
                .Include(x => x.Criteria)
                .Where(x => referencedRubricIds.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, cancellationToken);
            foreach (var kv in dbRubrics) rubricById[kv.Key] = kv.Value;
        }
        foreach (var q in inlineQuestions)
        {
            if (rubricById.TryGetValue(q.RubricId, out var rub))
            {
                q.Rubric = rub;
            }
        }

        var shouldUpdateQuestions = request.SlotAssignments is not null
            || request.QuestionIds is not null
            || inlineQuestions.Count > 0;

        if (shouldUpdateQuestions)
        {
            var effectiveSlotAssignments = request.SlotAssignments;
            if (effectiveSlotAssignments is null && request.QuestionIds is null && inlineQuestions.Count > 0)
            {
                var existingSlotted = examSet.ExamSetQuestions
                    .Where(x => x.StructureSlotId.HasValue)
                    .OrderBy(x => x.OrderIndex)
                    .Select(x => new ExamSetSlotAssignmentInput(x.StructureSlotId!.Value, x.ExamQuestionId))
                    .ToList();
                if (existingSlotted.Count > 0 && existingSlotted.Count == examSet.ExamSetQuestions.Count)
                {
                    effectiveSlotAssignments = existingSlotted;
                }
            }

            var effectiveQuestionIds = request.QuestionIds
                ?? examSet.ExamSetQuestions.OrderBy(x => x.OrderIndex).Select(x => x.ExamQuestionId).ToList();

            var mergedInline = ExamSetInlineQuestionHelper.MergeInlineSlotAssignments(
                examSet.Structure?.Slots ?? [],
                effectiveSlotAssignments,
                effectiveQuestionIds,
                request.InlineManualQuestions ?? [],
                inlineQuestions);
            if (!mergedInline.IsSuccess)
            {
                return Result<ExamSetDto>.Failure(mergedInline.Error);
            }

            effectiveSlotAssignments = mergedInline.Value.SlotAssignments;
            effectiveQuestionIds = mergedInline.Value.QuestionIds;

            var setErr = await ExamPaperRules.SetQuestionsWithSlots(
                context,
                examSet,
                effectiveSlotAssignments,
                effectiveQuestionIds,
                actor.Id,
                cancellationToken,
                inlineQuestions);
            if (setErr is not null)
            {
                return Result<ExamSetDto>.Failure(setErr);
            }
        }

        if (inlineRubrics.Count > 0) context.Rubrics.AddRange(inlineRubrics);
        if (inlineQuestions.Count > 0)
        {
            if (referencedRubricIds.Count > 0)
            {
                var referencedRubricIdSet = referencedRubricIds.ToHashSet();
                foreach (var q in inlineQuestions)
                {
                    if (referencedRubricIdSet.Contains(q.RubricId))
                    {
                        q.Rubric = null!;
                    }
                }
            }

            context.ExamQuestions.AddRange(inlineQuestions);
        }

        examSet.SetCode = targetSetCode;
        if (!examSet.IsSampleSet && examSet.Status is ExamSetStatus.Rejected or ExamSetStatus.NeedsRevision)
        {
            examSet.Status = ExamSetStatus.Draft;
            examSet.SubmittedAt = null;
            examSet.ReviewNotes = null;
        }

        if (!examSet.IsSampleSet && examSet.Status == ExamSetStatus.Draft)
        {
            foreach (var esq in examSet.ExamSetQuestions)
            {
                if (esq.ExamQuestion is not null
                    && !esq.IsBankQuestion
                    && esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision)
                {
                    esq.ExamQuestion.ApprovalStatus = ApprovalStatus.Draft;
                    if (esq.ExamQuestion.IsPaperCopy)
                    {
                        esq.ExamQuestion.IsActive = true;
                    }
                }
            }

            var privateSourceIds = examSet.ExamSetQuestions
                .Where(esq => !esq.IsBankQuestion && esq.SourceQuestionId.HasValue)
                .Select(esq => esq.SourceQuestionId!.Value)
                .Distinct()
                .ToList();
            if (privateSourceIds.Count > 0)
            {
                var returnedSources = await context.ExamQuestions
                    .Where(q => privateSourceIds.Contains(q.Id)
                        && q.CourseId == examSet.CourseId
                        && !q.IsPaperCopy
                        && !q.IsDeleted
                        && q.ApprovalStatus == ApprovalStatus.NeedsRevision)
                    .ToListAsync(cancellationToken);
                foreach (var src in returnedSources)
                {
                    src.ApprovalStatus = ApprovalStatus.Draft;
                }
            }
        }

        await ExamPaperRules.Record(context, examSet, actor.Id, "UPDATED", null, cancellationToken);

        try
        {
            await context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (IsActiveSetCodeUniqueConflict(ex))
        {
            return Result<ExamSetDto>.Failure($"CONFLICT: Mã bộ đề '{targetSetCode}' đã tồn tại trong môn học này.");
        }

        var sectionMap = (examSet.Structure?.Sections ?? []).ToDictionary(s => s.Id);
        var slotMap = (examSet.Structure?.Slots ?? []).ToDictionary(sl => sl.Id);
        var questionTypeIds = examSet.ExamSetQuestions
            .Select(esq => esq.ExamQuestion.QuestionTypeId)
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        var questionTypeMetaById = questionTypeIds.Count == 0
            ? new Dictionary<Guid, (string Name, string ArchetypeCode)>()
            : await context.CourseQuestionTypes.AsNoTracking()
                .Where(qt => questionTypeIds.Contains(qt.Id))
                .ToDictionaryAsync(qt => qt.Id, qt => (qt.Name, qt.ArchetypeCode), cancellationToken);

        var sourceQuestionIds = examSet.ExamSetQuestions
            .Where(esq => esq.SourceQuestionId.HasValue && esq.SourceQuestionId.Value != Guid.Empty)
            .Select(esq => esq.SourceQuestionId!.Value)
            .Distinct()
            .ToList();
        var sourceCurationById = sourceQuestionIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await context.ExamQuestions.AsNoTracking()
                .Where(q => sourceQuestionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, q => q.BankCurationStatus, cancellationToken);

        var missingRubricIds = examSet.ExamSetQuestions
            .Where(esq => esq.ExamQuestion.Rubric is null && esq.ExamQuestion.RubricId != Guid.Empty)
            .Select(esq => esq.ExamQuestion.RubricId)
            .Distinct()
            .ToList();
        var fallbackRubricsById = missingRubricIds.Count == 0
            ? new Dictionary<Guid, Rubric>()
            : await context.Rubrics.AsNoTracking()
                .Include(rub => rub.Criteria)
                .Where(rub => missingRubricIds.Contains(rub.Id))
                .ToDictionaryAsync(rub => rub.Id, cancellationToken);

        var latestSessionSet = await context.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => ss.ExamSetId == examSet.Id && ss.RevokedAt == null)
            .OrderByDescending(ss => ss.HandedOverAt)
            .Select(ss => new { ss.SessionId, ss.HandedOverAt })
            .FirstOrDefaultAsync(cancellationToken);

        var dto = new ExamSetDto
        {
            Id = examSet.Id,
            AssignmentId = examSet.AssignmentId,
            StructureId = examSet.StructureId,
            StructureVersion = examSet.Structure?.Version,
            CourseId = examSet.CourseId,
            CourseCode = examSet.Course.Code,
            AcademicProgramCode = examSet.Course.AcademicProgram?.Code,
            SessionId = examSet.IsSampleSet
                ? null
                : (examSet.Assignment?.SessionId ?? latestSessionSet?.SessionId),
            CreatedBy = examSet.CreatedBy,
            SetCode = examSet.SetCode,
            Status = examSet.Status,
            ApprovedBy = examSet.ApprovedBy,
            ReviewNotes = examSet.ReviewNotes,
            SubmittedAt = examSet.SubmittedAt,
            ApprovedAt = examSet.ApprovedAt,
            HandedOverAt = latestSessionSet?.HandedOverAt,
            GeneratedAt = examSet.GeneratedAt,
            IsSampleSet = examSet.IsSampleSet,
            IsActive = examSet.IsActive,
            OverlapSeverity = "NONE",
            YellowOverlapRatio = 0m,
            Questions = examSet.ExamSetQuestions
                .OrderBy(esq => esq.OrderIndex)
                .Select(esq =>
                {
                    var slot = esq.StructureSlotId.HasValue && slotMap.TryGetValue(esq.StructureSlotId.Value, out var s) ? s : null;
                    var sec = slot is not null && sectionMap.TryGetValue(slot.SectionId, out var sc) ? sc : null;
                    string? resolvedTypeName = slot?.QuestionType?.Name;
                    var resolvedArchetypeCode = slot?.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;
                    if (esq.ExamQuestion.QuestionTypeId != Guid.Empty
                        && questionTypeMetaById.TryGetValue(esq.ExamQuestion.QuestionTypeId, out var typeMeta))
                    {
                        resolvedTypeName = typeMeta.Name;
                        resolvedArchetypeCode = typeMeta.ArchetypeCode;
                    }
                    var questionRubric = esq.ExamQuestion.Rubric
                        ?? (fallbackRubricsById.TryGetValue(esq.ExamQuestion.RubricId, out var loadedRubric) ? loadedRubric : null);
                    var resolvedCurationStatus = esq.ExamQuestion.IsPaperCopy
                        && esq.SourceQuestionId.HasValue
                        && sourceCurationById.TryGetValue(esq.SourceQuestionId.Value, out var srcCuration)
                        ? srcCuration
                        : esq.ExamQuestion.BankCurationStatus;
                    var subItems = (esq.ExamQuestion.Items ?? [])
                        .OrderBy(i => i.OrderIndex)
                        .Select(i => new ExamQuestionItemDto(
                            i.Id,
                            i.OrderIndex,
                            i.PromptText,
                            i.ExpectedAnswer,
                            i.ScoringNotes,
                            i.InternalWeight,
                            i.PromptTtsAudioKey))
                        .ToList();
                    return new ExamSetQuestionItemDto
                    {
                        QuestionId = esq.ExamQuestionId,
                        SourceQuestionId = esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId,
                        StructureSlotId = esq.StructureSlotId,
                        SectionId = sec?.Id,
                        SectionOrderIndex = sec?.OrderIndex,
                        SectionTitle = sec?.Title,
                        SlotOrderInSection = slot?.SlotOrderInSection,
                        QuestionTypeId = esq.ExamQuestion.QuestionTypeId,
                        QuestionTypeName = resolvedTypeName,
                        ArchetypeCode = resolvedArchetypeCode,
                        MaxPoints = slot?.MaxPoints,
                        Source = esq.ExamQuestion.Source,
                        IsBankQuestion = esq.IsBankQuestion,
                        KeyPoints = esq.ExamQuestion.KeyPoints,
                        OrderIndex = esq.OrderIndex,
                        Title = esq.ExamQuestion.Title,
                        Content = esq.ExamQuestion.Content,
                        BloomLevel = esq.ExamQuestion.BloomLevel,
                        Difficulty = esq.ExamQuestion.Difficulty,
                        SampleAnswer = esq.ExamQuestion.SampleAnswer,
                        ImageUrl = esq.ExamQuestion.ImageUrl,
                        ImageDescription = esq.ExamQuestion.ImageDescription,
                        AudioObjectKey = esq.ExamQuestion.AudioObjectKey,
                        HasAudio = !string.IsNullOrWhiteSpace(esq.ExamQuestion.AudioObjectKey),
                        AuthoringConfigJson = esq.ExamQuestion.AuthoringConfigJson,
                        ItemCount = subItems.Count,
                        Items = subItems,
                        RubricName = questionRubric?.Name,
                        RubricDescription = questionRubric?.Description,
                        TotalMaxScore = questionRubric?.TotalMaxScore ?? 0m,
                        Criteria = questionRubric is null
                            ? []
                            : questionRubric.Criteria
                                .OrderBy(c => c.OrderIndex)
                                .Select(c => new PaperCriterionDto(
                                    c.CriterionName,
                                    c.Description,
                                    c.MaxScore,
                                    c.Weight,
                                    c.BloomLevel,
                                    c.OrderIndex,
                                    RubricBandDescriptorHelper.Parse(c.BandDescriptorsJson)))
                                .ToList(),
                        IsDuplicate = false,
                        DuplicateInSets = [],
                        OverlapSeverity = "NONE",
                        BankCurationStatus = resolvedCurationStatus,
                        CloId = esq.ExamQuestion.CloId
                    };
                })
                .ToList()
        };

        return Result<ExamSetDto>.Success(dto);
    }

    private static bool IsActiveSetCodeUniqueConflict(DbUpdateException ex)
    {
        for (Exception? current = ex; current is not null; current = current.InnerException)
        {
            var sqlState = current.GetType().GetProperty("SqlState")?.GetValue(current) as string;
            var constraintName = current.GetType().GetProperty("ConstraintName")?.GetValue(current) as string;
            if (string.Equals(constraintName, "uq_exam_sets_active_course_set_code", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (string.Equals(sqlState, "23505", StringComparison.Ordinal)
                && current.Message.Contains("uq_exam_sets_active_course_set_code", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (current.Message.Contains("uq_exam_sets_active_course_set_code", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }
}
