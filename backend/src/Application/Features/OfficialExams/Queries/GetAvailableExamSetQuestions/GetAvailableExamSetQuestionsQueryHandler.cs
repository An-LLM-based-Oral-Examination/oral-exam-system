using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;

public sealed class GetAvailableExamSetQuestionsQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetAvailableExamSetQuestionsQuery, Result<AvailableExamSetQuestionsResponseDto>>
{
    private const string YellowWarningText = "Đã có người chọn, đang chờ duyệt";

    private static readonly string[] AllowedRoles =
    [
        UserRole.Lecturer,
        UserRole.DepartmentHead
    ];

    public async Task<Result<AvailableExamSetQuestionsResponseDto>> Handle(
        GetAvailableExamSetQuestionsQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<AvailableExamSetQuestionsResponseDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<AvailableExamSetQuestionsResponseDto>.Failure(OfficialExamErrors.Forbidden);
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
            return Result<AvailableExamSetQuestionsResponseDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var structure = await context.ExamStructures
            .AsNoTracking()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Slots).ThenInclude(sl => sl.QuestionType)
            .FirstOrDefaultAsync(s => s.Id == request.StructureId, cancellationToken);

        if (structure is null || structure.Course is null || !structure.Course.IsActive)
        {
            return Result<AvailableExamSetQuestionsResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy cấu trúc đề thi hoặc môn học đã ngừng hoạt động.");
        }

        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var canAccessCourse = isLecturer
            ? await OfficialExamAuthorization.CanLecturerAccessCourseAsync(
                context, structure.CourseId, actor.Id, cancellationToken)
            : AcademicCourseOwnership.IsOwnedBy(structure.Course, actor.Id);

        if (!canAccessCourse)
        {
            return Result<AvailableExamSetQuestionsResponseDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(
            structure.Course.AcademicProgram?.Code,
            structure.Course.Code);

        // Nếu chỉ định SlotId -> tự động khớp Loại câu, Độ khó (trừ Tiếng Anh), CLO, BloomLevel (trừ Tiếng Anh), hành lang sub-items & yêu cầu Audio (v4.1)
        ExamStructureSlot? targetSlot = null;
        Guid? effectiveQuestionTypeId = request.QuestionTypeId;
        Guid? effectiveCloId = request.CloId;
        string? effectiveDifficulty = request.Difficulty;
        string? effectiveBloomLevel = request.BloomLevel;
        if (request.SlotId.HasValue && request.SlotId.Value != Guid.Empty)
        {
            targetSlot = structure.Slots.FirstOrDefault(sl => sl.Id == request.SlotId.Value);
            if (targetSlot is null)
            {
                return Result<AvailableExamSetQuestionsResponseDto>.Failure(
                    "VALIDATION: SlotId không thuộc Khung đề thi thật này.");
            }

            // Ràng buộc bắt buộc trên Slot (QuestionTypeId, và Difficulty/CloId/BloomLevel nếu môn không phải Tiếng Anh hoặc Slot đã khóa)
            // luôn được áp dụng nghiêm ngặt, không cho query param ghi đè trả về câu sai chuẩn Slot.
            effectiveQuestionTypeId = targetSlot.QuestionTypeId;
            if (isEnglishCourse)
            {
                effectiveDifficulty = null;
                effectiveBloomLevel = null;
            }
            else
            {
                effectiveDifficulty = targetSlot.Difficulty;
                if (!string.IsNullOrWhiteSpace(targetSlot.BloomLevel))
                {
                    effectiveBloomLevel = targetSlot.BloomLevel;
                }
            }
            if (targetSlot.CloId.HasValue)
            {
                effectiveCloId = targetSlot.CloId;
            }
        }

        // 1. Nhãn vàng ẩn danh: câu đang nằm trong bộ đề SUBMITTED_FOR_REVIEW của GV khác cùng Blueprint
        var yellowPendingIds = (await context.ExamSetQuestions
            .AsNoTracking()
            .Where(esq =>
                esq.ExamSet.StructureId == structure.Id
                && esq.ExamSet.IsActive
                && esq.ExamSet.Status == ExamSetStatus.SubmittedForReview
                && (!esq.ExamSet.CreatedBy.HasValue || esq.ExamSet.CreatedBy.Value != actor.Id))
            .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId)
            .Distinct()
            .ToListAsync(cancellationToken))
            .ToHashSet();

        // 2b. Chế độ soạn MF-03 độc lập (không gắn SessionId ReusePercent): ẩn câu đã chọn bởi chính GV & câu đã thuộc đề OFFICIAL cùng Structure
        HashSet<Guid> standaloneHiddenIds = [];
        if (!request.SessionId.HasValue || request.SessionId.Value == Guid.Empty)
        {
            var ownUsedIds = await context.ExamSetQuestions
                .AsNoTracking()
                .Where(esq =>
                    esq.ExamSet.StructureId == structure.Id
                    && (!request.ExcludeExamSetId.HasValue || esq.ExamSetId != request.ExcludeExamSetId.Value)
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status != ExamSetStatus.Rejected
                    && esq.ExamSet.CreatedBy == actor.Id)
                .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId)
                .Distinct()
                .ToListAsync(cancellationToken);

            var approvedLockedIds = await context.ExamSetQuestions
                .AsNoTracking()
                .Where(esq =>
                    esq.ExamSet.StructureId == structure.Id
                    && (!request.ExcludeExamSetId.HasValue || esq.ExamSetId != request.ExcludeExamSetId.Value)
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status == ExamSetStatus.Official)
                .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId)
                .Distinct()
                .ToListAsync(cancellationToken);

            standaloneHiddenIds = ownUsedIds.Concat(approvedLockedIds).ToHashSet();
        }

        // 3. Đếm số bộ đề trong Ngân hàng môn đang dùng mỗi câu hỏi gốc (badge kho đề)
        var bankUsageCounts = await ExamReuseRules.BankUsageCountsAsync(
            context,
            structure.CourseId,
            cancellationToken,
            isLecturer ? actor.Id : null,
            request.ExcludeExamSetId);

        // 4. Nếu gắn SessionId cụ thể -> tính đồng thời định mức ReusePercent riêng đợt thi AND xuyên suốt học kỳ (FE + RE)
        int requiredSetCount = structure.RequiredSetCount;
        int? sessionOnlyLimit = null;
        int? semesterLimit = null;
        Dictionary<Guid, int> sessionOnlyUsageCounts = [];
        Dictionary<Guid, int> semesterUsageCounts = [];
        if (request.SessionId.HasValue && request.SessionId.Value != Guid.Empty)
        {
            var session = await context.OfficialExamSessions.AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == request.SessionId.Value && s.CourseId == structure.CourseId, cancellationToken);
            if (session is not null && session.RequiredSetCount.HasValue)
            {
                requiredSetCount = session.RequiredSetCount.Value;
                sessionOnlyLimit = ExamReuseRules.Limit(session.RequiredSetCount.Value, session.ReusePercent);
                var semesterDenominator = await ExamReuseRules.GetEffectiveSemesterSetDenominatorAsync(
                    context,
                    session,
                    [],
                    cancellationToken);
                semesterLimit = ExamReuseRules.Limit(
                    Math.Max(session.RequiredSetCount.Value, semesterDenominator),
                    session.ReusePercent);
                sessionOnlyUsageCounts = await ExamReuseRules.SessionOnlyCountsAsync(
                    context,
                    session.Id,
                    cancellationToken,
                    isLecturer ? actor.Id : null,
                    request.ExcludeExamSetId);
                semesterUsageCounts = await ExamReuseRules.Counts(
                    context,
                    session.Id,
                    cancellationToken,
                    isLecturer ? actor.Id : null,
                    request.ExcludeExamSetId);
            }
        }

        // 5. Truy vấn kho câu hỏi thi thật khả dụng (chỉ lấy nguồn, không lấy Paper Copy)
        var questionQuery = context.ExamQuestions
            .AsNoTracking()
            .Where(q =>
                q.CourseId == structure.CourseId
                && !q.IsPaperCopy
                && !q.IsDeleted
                && q.BankCurationStatus != BankCurationStatus.ExcludedFromBank
                && (q.BankCurationStatus == BankCurationStatus.BankReady
                    || q.BankCurationStatus == BankCurationStatus.CuratedIntoBank
                    || (q.BankCurationStatus == BankCurationStatus.PendingCuration && q.SubmittedBy == actor.Id))
                && ((q.ApprovalStatus == ApprovalStatus.Approved && q.IsActive)
                    || (q.SubmittedBy == actor.Id
                        && (q.ApprovalStatus == ApprovalStatus.Draft || q.ApprovalStatus == ApprovalStatus.SubmittedForReview))));

        if (effectiveQuestionTypeId.HasValue && effectiveQuestionTypeId.Value != Guid.Empty)
        {
            questionQuery = questionQuery.Where(q => q.QuestionTypeId == effectiveQuestionTypeId.Value);
        }

        if (effectiveCloId.HasValue && effectiveCloId.Value != Guid.Empty)
        {
            questionQuery = questionQuery.Where(q => q.CloId == effectiveCloId.Value);
        }

        if (!string.IsNullOrWhiteSpace(effectiveDifficulty))
        {
            var normalizedDifficulty = effectiveDifficulty.Trim().ToLowerInvariant();
            questionQuery = questionQuery.Where(q => q.Difficulty.ToLower() == normalizedDifficulty);
        }

        if (!string.IsNullOrWhiteSpace(effectiveBloomLevel))
        {
            var normalizedBloom = effectiveBloomLevel.Trim().ToLowerInvariant();
            questionQuery = questionQuery.Where(q => q.BloomLevel.ToLower() == normalizedBloom);
        }

        if (targetSlot is not null)
        {
            var minSubItems = targetSlot.MinSubItems;
            var maxSubItems = ExamSetStructureValidator.IsUnconfiguredLegacyClozeSlot(targetSlot)
                ? QuestionAuthoringV4Validator.MaxSubItemsPerQuestion
                : targetSlot.MaxSubItems;
            questionQuery = questionQuery.Where(q => q.Items.Count() >= minSubItems && q.Items.Count() <= maxSubItems);

            if (string.Equals(targetSlot.QuestionType?.Code, "AUDIO_QA", StringComparison.OrdinalIgnoreCase)
                || string.Equals(targetSlot.QuestionType?.ArchetypeCode, QuestionArchetype.AudioPromptOral, StringComparison.OrdinalIgnoreCase))
            {
                questionQuery = questionQuery.Where(q => q.Items.Any()
                    && q.Items.All(i => i.PromptTtsAudioKey != null && i.PromptTtsAudioKey.Trim() != "")
                    && q.Items.Select(i => i.PromptTtsAudioKey).Distinct().Count() == q.Items.Count());
            }
            else if (targetSlot.MaxAudioPlays.HasValue || string.Equals(targetSlot.QuestionType?.Code, "LISTENING_SPEAKING", StringComparison.OrdinalIgnoreCase))
            {
                questionQuery = questionQuery.Where(q => q.AudioObjectKey != null && q.AudioObjectKey.Trim() != "");
            }
        }

        if (targetSlot?.ItemGroupsJson != null || targetSlot?.RoleplayRulesJson != null)
        {
            var candidates = await questionQuery.Select(q => new
            {
                q.Id, q.Content, q.AuthoringConfigJson,
                Items = q.Items.Select(i => new ExamQuestionItem
                    { OrderIndex = i.OrderIndex, InternalWeight = i.InternalWeight, PromptText = i.PromptText, ExpectedAnswer = i.ExpectedAnswer, PromptTtsAudioKey = i.PromptTtsAudioKey }).ToList()
            }).ToListAsync(cancellationToken);
            var matches = candidates.Where(q => SlotPresentationRules.CheckQuestion(targetSlot, q.AuthoringConfigJson, q.Items, q.Content) == null)
                .Select(q => q.Id).ToList();
            questionQuery = questionQuery.Where(q => matches.Contains(q.Id));
        }

        var rawQuestions = await questionQuery
            .OrderByDescending(q => q.CreatedAt)
            .Select(q => new
            {
                q.Id,
                q.OriginQuestionId,
                q.Title,
                q.Content,
                q.Difficulty,
                q.BloomLevel,
                q.CloId,
                CloCode = q.Clo != null ? q.Clo.CloCode : null,
                q.QuestionTypeId,
                q.RubricId,
                q.Source,
                q.ApprovalStatus,
                q.BankCurationStatus,
                q.SubmittedBy,
                q.ImageUrl,
                q.ImageDescription,
                HasAudio = q.AudioObjectKey != null && q.AudioObjectKey.Trim() != "",
                ItemCount = q.Items.Count(),
                q.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var questionTypeIds = rawQuestions
            .Where(q => q.QuestionTypeId != Guid.Empty)
            .Select(q => q.QuestionTypeId)
            .Distinct()
            .ToList();
        var questionTypeMeta = questionTypeIds.Count == 0
            ? new Dictionary<Guid, (string Name, string ArchetypeCode)>()
            : await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => questionTypeIds.Contains(qt.Id))
                .ToDictionaryAsync(qt => qt.Id, qt => (qt.Name, qt.ArchetypeCode), cancellationToken);

        var search = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();
        var items = new List<AvailableExamSetQuestionDto>(rawQuestions.Count);

        foreach (var q in rawQuestions)
        {
            var sourceId = q.OriginQuestionId ?? q.Id;
            if (standaloneHiddenIds.Contains(q.Id) || standaloneHiddenIds.Contains(sourceId))
            {
                continue;
            }

            if (search is not null
                && !q.Title.Contains(search, StringComparison.OrdinalIgnoreCase)
                && !q.Content.Contains(search, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var isYellow = yellowPendingIds.Contains(q.Id) || yellowPendingIds.Contains(sourceId);
            var bankUsage = bankUsageCounts.GetValueOrDefault(sourceId);

            int usedCount = bankUsage;
            int maxUses = 0;
            int remainingUses = 99;
            bool canSelect = true;
            string? disabledReason = null;

            if (sessionOnlyLimit.HasValue && semesterLimit.HasValue)
            {
                var sessionUsed = sessionOnlyUsageCounts.GetValueOrDefault(sourceId);
                var semesterUsed = semesterUsageCounts.GetValueOrDefault(sourceId);
                var sessionRemaining = Math.Max(0, sessionOnlyLimit.Value - sessionUsed);
                var semesterRemaining = Math.Max(0, semesterLimit.Value - semesterUsed);
                var semesterIsTighter = semesterRemaining < sessionRemaining;

                usedCount = semesterIsTighter ? semesterUsed : sessionUsed;
                maxUses = semesterIsTighter ? semesterLimit.Value : sessionOnlyLimit.Value;
                remainingUses = Math.Min(sessionRemaining, semesterRemaining);
                canSelect = remainingUses > 0;
                disabledReason = canSelect
                    ? null
                    : semesterIsTighter
                        ? $"Đã dùng {semesterUsed}/{semesterLimit.Value} đề trong học kỳ (FE + RE){(isLecturer ? " (gồm bản nháp của bạn)" : "")}."
                        : $"Đã dùng {sessionUsed}/{sessionOnlyLimit.Value} đề trong kỳ thi{(isLecturer ? " (gồm bản nháp của bạn)" : "")}.";
            }

            var hasTypeMeta = questionTypeMeta.TryGetValue(q.QuestionTypeId, out var typeInfo);
            items.Add(new AvailableExamSetQuestionDto
            {
                QuestionId = q.Id,
                SourceQuestionId = sourceId,
                UsedCount = usedCount,
                MaxUses = maxUses,
                RemainingUses = remainingUses,
                CanSelect = canSelect,
                DisabledReason = disabledReason,
                Title = q.Title,
                Content = q.Content,
                Difficulty = q.Difficulty,
                BloomLevel = q.BloomLevel,
                CloId = q.CloId,
                CloCode = q.CloCode,
                QuestionTypeId = q.QuestionTypeId,
                QuestionTypeName = hasTypeMeta ? typeInfo.Name : null,
                ArchetypeCode = hasTypeMeta ? typeInfo.ArchetypeCode : QuestionArchetype.OralStandard,
                BankUsageCount = bankUsage,
                RubricId = q.RubricId,
                Source = q.Source,
                ApprovalStatus = q.ApprovalStatus,
                BankCurationStatus = q.BankCurationStatus,
                IsOwnQuestion = q.SubmittedBy == actor.Id,
                IsYellowPendingByOtherLecturer = isYellow,
                YellowWarningLabel = isYellow ? YellowWarningText : null,
                ImageUrl = q.ImageUrl,
                ImageDescription = q.ImageDescription,
                HasAudio = q.HasAudio,
                ItemCount = q.ItemCount,
                CreatedAt = q.CreatedAt
            });
        }

        return Result<AvailableExamSetQuestionsResponseDto>.Success(new AvailableExamSetQuestionsResponseDto
        {
            StructureId = structure.Id,
            CourseId = structure.CourseId,
            CourseCode = structure.Course.Code,
            RequiredSetCount = requiredSetCount,
            YellowThresholdPercent = 70,
            TotalAvailable = items.Count(i => i.CanSelect),
            YellowCount = items.Count(i => i.IsYellowPendingByOtherLecturer),
            Items = items
        });
    }
}
