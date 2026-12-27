using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;

public sealed class CreateExamSetCommandHandler(IApplicationDbContext db) : IRequestHandler<CreateExamSetCommand, Result<ExamSetDto>>
{
    public Task<Result<ExamSetDto>> Handle(CreateExamSetCommand r, CancellationToken ct) =>
        r.CourseId == Guid.Empty
            ? Create(r, ct)
            : db.ExecuteCourseBlueprintLockAsync(r.CourseId, token => Create(r, token), ct);

    private async Task<Result<ExamSetDto>> Create(CreateExamSetCommand r, CancellationToken ct)
    {
        if (r.ActorRole is not (UserRole.Lecturer or UserRole.DepartmentHead) ||
            !await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, r.ActorUserId, r.ActorRole, r.ActorRole, ct))
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);

        if (!await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(
                db, r.CourseId, r.ActorUserId, r.ActorRole, allowExaminationOfficer: false, ct))
            return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);

        if (r.IsSampleSet)
            return Result<ExamSetDto>.Failure("FORBIDDEN: Tính năng tạo Đề mẫu (IsSampleSet) đã ngừng hỗ trợ.");

        if (r.ActorRole == UserRole.DepartmentHead)
            return Result<ExamSetDto>.Failure("FORBIDDEN: Chỉ giảng viên được tạo bộ đề thi thật.");

        var structure = await db.ExamStructures
            .AsNoTracking()
            .AsSplitQuery()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Sections)
            .Include(s => s.Slots)
                .ThenInclude(sl => sl.QuestionType)
            .FirstOrDefaultAsync(s => s.Id == r.StructureId && s.CourseId == r.CourseId, ct);
        if (structure is null || structure.Course is null || !structure.Course.IsActive)
        {
            return Result<ExamSetDto>.Failure(OfficialExamErrors.StructureNotFound);
        }


        if (structure.StructureKind != ExamStructureKind.Official)
        {
            return Result<ExamSetDto>.Failure("VALIDATION: Chỉ có thể tạo Bộ Đề Thi Thật theo Khung đề loại OFFICIAL.");
        }

        Guid? effectiveSessionId = null;
        if (r.AssignmentId.HasValue)
        {
            var assignment = await db.ExamAuthoringAssignments.AsNoTracking()
                .Include(x => x.Session)
                .FirstOrDefaultAsync(x => x.Id == r.AssignmentId.Value, ct);
            if (assignment is null || assignment.LecturerId != r.ActorUserId || assignment.StructureId != r.StructureId || assignment.CourseId != r.CourseId)
            {
                return Result<ExamSetDto>.Failure(OfficialExamErrors.Forbidden);
            }

            if (assignment.SessionId.HasValue)
            {
                if (assignment.Session is null)
                {
                    return Result<ExamSetDto>.Failure("CONFLICT: Kỳ thi gắn với phân công đã qua giai đoạn chuẩn bị.");
                }

                if (string.Equals(assignment.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(assignment.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result<ExamSetDto>.Failure(
                        "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi gắn với phân công đã kết thúc hoặc đã hủy, không thể tạo bộ đề.");
                }

                if (assignment.Session.Status != "scheduled")
                {
                    return Result<ExamSetDto>.Failure("CONFLICT: Kỳ thi gắn với phân công đã qua giai đoạn chuẩn bị.");
                }

                var assignmentSemesterError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                    db,
                    assignment.Session.SemesterId,
                    assignment.Session.CourseId,
                    ct);
                if (assignmentSemesterError is not null)
                {
                    return Result<ExamSetDto>.Failure(assignmentSemesterError);
                }
            }

            if (assignment.SessionId.HasValue
                && assignment.Session is not null
                && assignment.Session.ExamStructureId.HasValue
                && assignment.StructureId != assignment.Session.ExamStructureId.Value)
            {
                return Result<ExamSetDto>.Failure(
                    "CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi.");
            }

            effectiveSessionId = assignment.SessionId;
        }
        else if (!structure.IsActive)
        {
            return Result<ExamSetDto>.Failure("VALIDATION: Bộ đề chủ động mới phải soạn theo phiên bản Khung đề OFFICIAL đang hoạt động.");
        }

        if (!r.AssignmentId.HasValue && r.SessionId.HasValue && r.SessionId.Value != Guid.Empty)
        {
            var session = await db.OfficialExamSessions.AsNoTracking()
                .Where(s => s.Id == r.SessionId.Value && s.CourseId == r.CourseId)
                .Select(s => new { s.Id, s.Status, s.SemesterId, s.CourseId })
                .FirstOrDefaultAsync(ct);
            if (session is null)
            {
                return Result<ExamSetDto>.Failure("UNPROCESSABLE: Kỳ thi (SessionId) không tồn tại hoặc không thuộc cùng môn học với Bộ đề.");
            }

            if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                return Result<ExamSetDto>.Failure(
                    "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể tạo bộ đề cho kỳ thi này.");
            }

            if (session.Status != "scheduled")
            {
                return Result<ExamSetDto>.Failure("CONFLICT: Kỳ thi đã qua giai đoạn chuẩn bị.");
            }

            var sessionSemesterError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                db,
                session.SemesterId,
                session.CourseId,
                ct);
            if (sessionSemesterError is not null)
            {
                return Result<ExamSetDto>.Failure(sessionSemesterError);
            }

            effectiveSessionId = session.Id;
        }

        var code = string.Empty;
        for (var attempt = 0; attempt < 8; attempt++)
        {
            var candidate = $"BANK-{Convert.ToHexString(RandomNumberGenerator.GetBytes(12))}";
            if (!await db.ExamSets.AsNoTracking().AnyAsync(
                    x => x.CourseId == r.CourseId && x.IsActive && x.SetCode == candidate, ct))
            {
                code = candidate;
                break;
            }
        }

        if (code.Length == 0)
        {
            return Result<ExamSetDto>.Failure("CONFLICT: Không thể cấp mã bộ đề duy nhất. Vui lòng thử lại.");
        }

        var now = DateTime.UtcNow;
        var builtInline = await ExamSetInlineQuestionHelper.BuildAsync(
            db,
            r.CourseId,
            structure.Id,
            r.ActorUserId,
            r.InlineManualQuestions ?? [],
            now,
            ct);
        if (!builtInline.IsSuccess)
        {
            return Result<ExamSetDto>.Failure(builtInline.Error);
        }

        var inlineQuestions = builtInline.Value!.Questions;
        var inlineRubrics = builtInline.Value.Rubrics;

        // Gán Rubric navigation để ExamPaperRules có thể sao chép Paper Copy mà chưa cần SaveChanges trung gian
        var rubricById = inlineRubrics.ToDictionary(x => x.Id);
        var referencedRubricIds = inlineQuestions
            .Where(q => !rubricById.ContainsKey(q.RubricId))
            .Select(q => q.RubricId)
            .Distinct()
            .ToList();
        if (referencedRubricIds.Count > 0)
        {
            var dbRubrics = await db.Rubrics.AsNoTracking()
                .Include(x => x.Criteria)
                .Where(x => referencedRubricIds.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, ct);
            foreach (var kv in dbRubrics) rubricById[kv.Key] = kv.Value;
        }
        foreach (var q in inlineQuestions)
        {
            if (rubricById.TryGetValue(q.RubricId, out var rub))
            {
                q.Rubric = rub;
            }
        }

        var mergedInline = ExamSetInlineQuestionHelper.MergeInlineSlotAssignments(
            structure.Slots,
            r.SlotAssignments,
            r.QuestionIds ?? [],
            r.InlineManualQuestions ?? [],
            inlineQuestions);
        if (!mergedInline.IsSuccess)
        {
            return Result<ExamSetDto>.Failure(mergedInline.Error);
        }

        var effectiveSlotAssignments = mergedInline.Value.SlotAssignments;
        var effectiveQuestionIds = mergedInline.Value.QuestionIds;

        var set = new ExamSet
        {
            Id = Guid.NewGuid(),
            AssignmentId = r.AssignmentId,
            StructureId = structure.Id,
            CourseId = r.CourseId,
            CreatedBy = r.ActorUserId,
            SetCode = code,
            Status = ExamSetStatus.Draft,
            IsSampleSet = false,
            IsActive = true,
            GeneratedAt = now
        };

        var error = await ExamPaperRules.SetQuestionsWithSlots(
            db,
            set,
            effectiveSlotAssignments,
            effectiveQuestionIds,
            r.ActorUserId,
            ct,
            inlineQuestions);
        if (error is not null)
        {
            return Result<ExamSetDto>.Failure(error);
        }

        var capacityBloomError = ExamPaperRules.ValidateDraftCapacityAndBloom(structure, set);
        if (capacityBloomError is not null)
        {
            return Result<ExamSetDto>.Failure(capacityBloomError);
        }

        if (inlineRubrics.Count > 0) db.Rubrics.AddRange(inlineRubrics);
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

            db.ExamQuestions.AddRange(inlineQuestions);
        }
        db.ExamSets.Add(set);
        await ExamPaperRules.Record(db, set, r.ActorUserId, "CREATED", null, ct);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsActiveSetCodeUniqueConflict(ex))
        {
            return Result<ExamSetDto>.Failure("CONFLICT: Mã bộ đề đã tồn tại trong môn học.");
        }

        var sectionMap = structure.Sections.ToDictionary(s => s.Id);
        var slotMap = structure.Slots.ToDictionary(sl => sl.Id);
        var questionTypeIds = set.ExamSetQuestions
            .Select(x => x.ExamQuestion.QuestionTypeId)
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        var questionTypeMetaById = questionTypeIds.Count == 0
            ? new Dictionary<Guid, (string Name, string ArchetypeCode)>()
            : await db.CourseQuestionTypes.AsNoTracking()
                .Where(qt => questionTypeIds.Contains(qt.Id))
                .ToDictionaryAsync(qt => qt.Id, qt => (qt.Name, qt.ArchetypeCode), ct);

        var sourceQuestionIds = set.ExamSetQuestions
            .Where(x => x.SourceQuestionId.HasValue && x.SourceQuestionId.Value != Guid.Empty)
            .Select(x => x.SourceQuestionId!.Value)
            .Distinct()
            .ToList();
        var sourceCurationById = sourceQuestionIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await db.ExamQuestions.AsNoTracking()
                .Where(q => sourceQuestionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, q => q.BankCurationStatus, ct);

        var missingRubricIds = set.ExamSetQuestions
            .Where(x => x.ExamQuestion.Rubric is null && x.ExamQuestion.RubricId != Guid.Empty)
            .Select(x => x.ExamQuestion.RubricId)
            .Distinct()
            .ToList();
        var fallbackRubricsById = missingRubricIds.Count == 0
            ? new Dictionary<Guid, Rubric>()
            : await db.Rubrics.AsNoTracking()
                .Include(rub => rub.Criteria)
                .Where(rub => missingRubricIds.Contains(rub.Id))
                .ToDictionaryAsync(rub => rub.Id, ct);

        return Result<ExamSetDto>.Success(new ExamSetDto
        {
            Id = set.Id,
            AssignmentId = set.AssignmentId,
            StructureId = set.StructureId,
            StructureVersion = structure.Version,
            CourseId = set.CourseId,
            CourseCode = structure.Course.Code,
            AcademicProgramCode = structure.Course.AcademicProgram?.Code,
            SessionId = effectiveSessionId,
            CreatedBy = set.CreatedBy,
            SetCode = set.SetCode,
            Status = set.Status,
            ApprovedBy = set.ApprovedBy,
            ReviewNotes = set.ReviewNotes,
            SubmittedAt = set.SubmittedAt,
            ApprovedAt = set.ApprovedAt,
            HandedOverAt = null,
            GeneratedAt = set.GeneratedAt,
            IsSampleSet = false,
            IsActive = set.IsActive,
            OverlapSeverity = "NONE",
            YellowOverlapRatio = 0m,
            Questions = set.ExamSetQuestions
                .OrderBy(x => x.OrderIndex)
                .Select(x =>
                {
                    var slot = x.StructureSlotId.HasValue && slotMap.TryGetValue(x.StructureSlotId.Value, out var s) ? s : null;
                    var sec = slot is not null && sectionMap.TryGetValue(slot.SectionId, out var sc) ? sc : null;
                    string? resolvedTypeName = slot?.QuestionType?.Name;
                    var resolvedArchetypeCode = slot?.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;
                    if (x.ExamQuestion.QuestionTypeId != Guid.Empty
                        && questionTypeMetaById.TryGetValue(x.ExamQuestion.QuestionTypeId, out var typeMeta))
                    {
                        resolvedTypeName = typeMeta.Name;
                        resolvedArchetypeCode = typeMeta.ArchetypeCode;
                    }
                    var questionRubric = x.ExamQuestion.Rubric
                        ?? (fallbackRubricsById.TryGetValue(x.ExamQuestion.RubricId, out var loadedRubric) ? loadedRubric : null);
                    var resolvedCurationStatus = x.ExamQuestion.IsPaperCopy
                        && x.SourceQuestionId.HasValue
                        && sourceCurationById.TryGetValue(x.SourceQuestionId.Value, out var srcCuration)
                        ? srcCuration
                        : x.ExamQuestion.BankCurationStatus;
                    var subItems = (x.ExamQuestion.Items ?? [])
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
                        QuestionId = x.ExamQuestionId,
                        SourceQuestionId = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                        StructureSlotId = x.StructureSlotId,
                        SectionId = sec?.Id,
                        SectionOrderIndex = sec?.OrderIndex,
                        SectionTitle = sec?.Title,
                        SlotOrderInSection = slot?.SlotOrderInSection,
                        QuestionTypeId = x.ExamQuestion.QuestionTypeId,
                        QuestionTypeName = resolvedTypeName,
                        ArchetypeCode = resolvedArchetypeCode,
                        MaxPoints = slot?.MaxPoints,
                        Source = x.ExamQuestion.Source,
                        IsBankQuestion = x.IsBankQuestion,
                        KeyPoints = x.ExamQuestion.KeyPoints,
                        OrderIndex = x.OrderIndex,
                        Title = x.ExamQuestion.Title,
                        Content = x.ExamQuestion.Content,
                        Difficulty = x.ExamQuestion.Difficulty,
                        BloomLevel = x.ExamQuestion.BloomLevel,
                        CloId = x.ExamQuestion.CloId,
                        SampleAnswer = x.ExamQuestion.SampleAnswer,
                        ImageUrl = x.ExamQuestion.ImageUrl,
                        ImageDescription = x.ExamQuestion.ImageDescription,
                        AudioObjectKey = x.ExamQuestion.AudioObjectKey,
                        HasAudio = !string.IsNullOrWhiteSpace(x.ExamQuestion.AudioObjectKey),
                        AuthoringConfigJson = x.ExamQuestion.AuthoringConfigJson,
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
                        BankCurationStatus = resolvedCurationStatus
                    };
                })
                .ToList()
        });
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
