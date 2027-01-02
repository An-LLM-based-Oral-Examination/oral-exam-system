using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands;

public sealed record ExamSetSlotAssignmentInput(Guid StructureSlotId, Guid QuestionId);

public static class ExamPaperRules
{
    // A returned paper can later become a draft or be archived. Keep the decision tied
    // to its original assignment, even when the draft is subsequently reassigned.
    public static async Task<HashSet<Guid>> ReturnedAssignmentsAsync(
        IApplicationDbContext db, List<Guid> assignmentIds, CancellationToken ct)
    {
        if (assignmentIds.Count == 0) return [];
        var papers = db.ExamSets.AsNoTracking().Where(p =>
            p.AssignmentId.HasValue && assignmentIds.Contains(p.AssignmentId.Value));
        var returned = (await papers.Where(p => p.Status == ExamSetStatus.NeedsRevision ||
                p.Status == ExamSetStatus.Rejected)
            .Select(p => p.AssignmentId!.Value).Distinct().ToListAsync(ct)).ToHashSet();

        var snapshots = await db.AuditLogs.AsNoTracking()
            .Where(log => log.EntityName == "ExamSet" && log.EntityId.HasValue &&
                (log.Action == "EXAM_SET_NEEDS_REVISION" || log.Action == "EXAM_SET_RETURNED_FOR_REVISION")
                && log.NewValues != null && papers.Any(p => p.Id == log.EntityId.Value &&
                    p.Status == ExamSetStatus.Draft))
            .Select(log => log.NewValues).ToListAsync(ct);
        foreach (var snapshot in snapshots)
        {
            try
            {
                using var json = JsonDocument.Parse(snapshot!);
                if (json.RootElement.ValueKind == JsonValueKind.Object &&
                    json.RootElement.TryGetProperty("AssignmentId", out var key) &&
                    key.ValueKind == JsonValueKind.String && key.TryGetGuid(out var id) &&
                    assignmentIds.Contains(id))
                    returned.Add(id);
            }
            catch (JsonException) { /* Legacy entries may not contain a JSON snapshot. */ }
        }
        return returned;
    }

    public static async Task<string?> ValidateSubmissionCountAsync(
        IApplicationDbContext db, ExamAuthoringAssignment assignment, int count, CancellationToken ct)
    {
        var submitted = await db.ExamSets.AsNoTracking().CountAsync(p =>
            p.AssignmentId == assignment.Id && p.IsActive &&
            (p.Status == ExamSetStatus.SubmittedForReview || p.Status == ExamSetStatus.Official ||
             p.Status == ExamSetStatus.HandedOver), ct);
        var remaining = assignment.SetCount - submitted;
        if (remaining <= 0) return "CONFLICT: Yêu cầu đã nhận đủ bộ đề.";
        if (count > remaining)
            return $"VALIDATION: Số bộ đề đã chọn ({count}) vượt giới hạn còn được gửi ({remaining}). Hãy bỏ bớt {count - remaining} bộ đề.";
        return count == remaining ? null
            : $"VALIDATION: Yêu cầu còn thiếu {remaining} bộ đề. Hãy chọn đúng số bộ còn thiếu trước khi gửi duyệt.";
    }

    public static async Task<bool> CanAuthor(IApplicationDbContext db, ExamSet set, Guid actor, string? role, CancellationToken ct, bool allowInactive = false)
    {
        if (role != UserRole.Lecturer || !await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, actor, role, role, ct)) return false;
        if (set.CreatedBy != actor || (!allowInactive && !set.IsActive)) return false;
        if (!await OfficialExamAuthorization.CanLecturerAccessCourseAsync(db, set.CourseId, actor, ct)) return false;

        // Bộ đề chủ động của giảng viên (AssignmentId == null): chỉ cần thuộc môn đang được gán dạy và chưa bàn giao
        if (!set.AssignmentId.HasValue)
        {
            return !await db.OfficialExamSessionSets.AsNoTracking()
                .AnyAsync(ss => ss.ExamSetId == set.Id && ss.RevokedAt == null, ct);
        }

        // Bộ đề theo phân công TBM (gắn kỳ hoặc bồi đắp kho đầu kỳ)
        return await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(a =>
            a.Id == set.AssignmentId
            && a.LecturerId == actor
            && a.StructureId == set.StructureId
            && a.CourseId == set.CourseId
            && (a.SessionId == null || (a.Session != null && (a.Session.Status == "scheduled" || a.Session.Status == "in_progress"))), ct);
    }

    private static bool IsEnglishCourse(Course? course) =>
        course is not null
        && SpeechCourseLanguage.IsEnglishAcademicCourse(course.AcademicProgram?.Code, course.Code);

    public static async Task<string?> Validate(IApplicationDbContext db, ExamSet set, CancellationToken ct)
    {
        if (!set.IsActive)
            return "VALIDATION: Bộ đề không hợp lệ hoặc đã bị lưu trữ.";

        var structure = await db.ExamStructures
            .AsNoTracking()
            .AsSplitQuery()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Sections.OrderBy(sec => sec.OrderIndex))
                .ThenInclude(sec => sec.Slots.OrderBy(sl => sl.SlotOrderInSection))
                    .ThenInclude(sl => sl.QuestionType)
            .Include(s => s.Slots.OrderBy(sl => sl.GlobalOrderIndex))
                .ThenInclude(sl => sl.QuestionType)
            .FirstOrDefaultAsync(s => s.Id == set.StructureId && s.CourseId == set.CourseId, ct);
        if (structure is null || structure.StructureKind != ExamStructureKind.Official)
            return "VALIDATION: Không tìm thấy Khung đề thi thật (OFFICIAL) khớp với môn học.";

        var isEnglishCourse = IsEnglishCourse(structure.Course);

        if (set.AssignmentId.HasValue)
        {
            var a = await db.ExamAuthoringAssignments.AsNoTracking()
                .Include(x => x.Session)
                .FirstOrDefaultAsync(x => x.Id == set.AssignmentId.Value, ct);
            if (a is null || a.StructureId != set.StructureId || a.LecturerId != set.CreatedBy || a.CourseId != set.CourseId
                || (a.SessionId.HasValue && (a.Session is null || a.Session.CourseId != set.CourseId
                    || (set.Status != ExamSetStatus.Official && a.Session.Status == "cancelled"))))
            {
                return "VALIDATION: Phân công soạn đề không khớp môn học hoặc phiên bản Khung đề.";
            }
        }

        var items = set.ExamSetQuestions.OrderBy(x => x.OrderIndex).ToList();
        var slots = structure.Slots.OrderBy(sl => sl.GlobalOrderIndex).ToList();
        var expectedCount = slots.Count > 0 ? slots.Count : structure.TotalQuestions;
        if (items.Count != expectedCount || items.Select(x => x.SourceQuestionId ?? x.ExamQuestionId).Distinct().Count() != items.Count)
            return $"UNPROCESSABLE: Đề phải có đúng {expectedCount} câu khác nhau.";

        if (slots.Count == 0)
        {
            var bloomErr = ValidateBloomDistribution(structure, items.Select(x => x.ExamQuestion?.BloomLevel).ToList());
            if (bloomErr is not null)
            {
                return bloomErr;
            }
        }

        var slotById = slots.ToDictionary(s => s.Id);
        var coveredSlotIds = new HashSet<Guid>();
        var paperQuestionIds = items.Select(x => x.ExamQuestionId).Distinct().ToList();
        var dbItemsByQuestionId = paperQuestionIds.Count == 0
            ? new Dictionary<Guid, List<ExamQuestionItem>>()
            : (await db.ExamQuestionItems.AsNoTracking()
                .Where(i => paperQuestionIds.Contains(i.ExamQuestionId))
                .OrderBy(i => i.OrderIndex)
                .ToListAsync(ct))
                .GroupBy(i => i.ExamQuestionId)
                .ToDictionary(g => g.Key, g => g.ToList());

        foreach (var item in items)
        {
            var q = item.ExamQuestion;
            if (q is null || !q.IsPaperCopy || !q.IsActive || q.IsDeleted || q.CourseId != set.CourseId
                || string.IsNullOrWhiteSpace(q.Title) || string.IsNullOrWhiteSpace(q.Content)
                || string.IsNullOrWhiteSpace(q.SampleAnswer)
                || !BloomLevel.All.Contains(q.BloomLevel))
            {
                return "VALIDATION: Mỗi câu phải đủ nội dung, đáp án mẫu và mức độ Bloom hợp lệ.";
            }

            var (_, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(q.AudioObjectKey, set.CourseId);
            if (audioErrCode is not null)
            {
                return $"UNPROCESSABLE:{audioErrCode}: {audioErrMsg}";
            }

            var (_, cfgErrCode, cfgErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(q.AuthoringConfigJson);
            if (cfgErrCode is not null)
            {
                return $"UNPROCESSABLE:{cfgErrCode}: {cfgErrMsg}";
            }

            var subItems = dbItemsByQuestionId.GetValueOrDefault(q.Id) ?? q.Items?.ToList() ?? [];
            var itemTtsKeys = subItems.Select(i => i.PromptTtsAudioKey).ToList();
            foreach (var ttsKey in itemTtsKeys)
            {
                var (_, ttsErrCode, ttsErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(ttsKey, set.CourseId);
                if (ttsErrCode is not null)
                {
                    return $"UNPROCESSABLE:INVALID_QUESTION_ITEMS: {ttsErrMsg}";
                }
            }

            var rubric = q.Rubric;
            if (rubric is null || !rubric.IsActive || rubric.CourseId != set.CourseId || rubric.TotalMaxScore != 10 || rubric.Criteria.Count < 2
                || rubric.Criteria.Any(x => x.MaxScore <= 0 || !RubricNormalization.HasValidScorePrecision(x.MaxScore)
                    || string.IsNullOrWhiteSpace(x.CriterionName) || x.CriterionName.Trim().Length > RubricNormalization.MaxNameLength)
                || rubric.Criteria.Sum(x => x.MaxScore) != rubric.TotalMaxScore)
            {
                return "VALIDATION: Mỗi câu phải có rubric hợp lệ với tổng điểm tiêu chí bằng 10.00.";
            }

            if (slots.Count > 0)
            {
                if (!item.StructureSlotId.HasValue || !slotById.TryGetValue(item.StructureSlotId.Value, out var slot))
                {
                    return "VALIDATION: Mỗi câu trong bộ đề phải gắn với đúng 1 Slot thuộc Khung đề.";
                }

                if (!coveredSlotIds.Add(slot.Id))
                {
                    return "VALIDATION: Mỗi Slot của Khung đề chỉ được gán đúng 1 câu hỏi.";
                }

                if (q.QuestionTypeId != slot.QuestionTypeId)
                {
                    return $"VALIDATION: Câu hỏi ở vị trí #{slot.GlobalOrderIndex} không khớp Loại câu hỏi của Slot.";
                }

                if (!isEnglishCourse && !string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase))
                {
                    return $"VALIDATION: Câu hỏi ở vị trí #{slot.GlobalOrderIndex} không khớp độ khó ({slot.Difficulty}) của Slot.";
                }

                if (slot.CloId.HasValue && q.CloId != slot.CloId)
                {
                    return $"VALIDATION: Câu hỏi ở vị trí #{slot.GlobalOrderIndex} không khớp CLO mục tiêu của Slot.";
                }

                if (!isEnglishCourse
                    && !string.IsNullOrWhiteSpace(slot.BloomLevel)
                    && !string.Equals(q.BloomLevel, slot.BloomLevel, StringComparison.OrdinalIgnoreCase))
                {
                    return $"VALIDATION: Câu hỏi ở vị trí #{slot.GlobalOrderIndex} không khớp mức độ Bloom ({slot.BloomLevel}) của Slot.";
                }

                var ruleError = SlotPresentationRules.CheckQuestion(slot, q.AuthoringConfigJson, subItems, q.Content);
                if (ruleError != null) return ruleError;
                var slotIsTextWriting = string.Equals(slot.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.Ordinal)
                    || string.Equals(slot.GradingMode, SlotGradingMode.TextRubric, StringComparison.Ordinal);
                var prepErr = KioskQuestionPresentation.ValidateAuthoringPrepSeconds(
                    q.AuthoringConfigJson, slot.DurationSeconds, slot.GlobalOrderIndex, slotIsTextWriting);
                if (prepErr is not null) return prepErr;
                var actualItemCount = itemTtsKeys.Count;
                var compat = ExamSetStructureValidator.ValidateSlotCompatibility(slot, actualItemCount, q.AudioObjectKey, itemTtsKeys);
                if (!compat.IsSuccess)
                {
                    return compat.Error;
                }
            }
        }

        if (slots.Count > 0 && coveredSlotIds.Count != slots.Count)
        {
            return "VALIDATION: Bộ đề chưa điền đủ tất cả các Slot của Khung đề.";
        }

        if (slots.Count == 0 && (items.Count(x => x.ExamQuestion.Difficulty == "easy") != structure.EasyCount
                || items.Count(x => x.ExamQuestion.Difficulty == "medium") != structure.MediumCount
                || items.Count(x => x.ExamQuestion.Difficulty == "hard") != structure.HardCount))
        {
            return "VALIDATION: Phân bổ độ khó của đề chưa khớp cấu trúc được giao.";
        }

        return null;
    }

    public static string? ValidateDraftCapacityAndBloom(ExamStructure structure, ExamSet set)
    {
        var slotCount = structure.Slots?.Count ?? 0;
        var expectedCount = slotCount > 0 ? slotCount : structure.TotalQuestions;
        if (expectedCount > 0 && set.ExamSetQuestions.Count > expectedCount)
        {
            return $"UNPROCESSABLE: Bộ đề chứa {set.ExamSetQuestions.Count} câu, vượt quá số lượng tối đa của cấu trúc đề ({expectedCount} câu).";
        }

        if (slotCount == 0 && expectedCount > 0 && set.ExamSetQuestions.Count == expectedCount)
        {
            return ValidateBloomDistribution(
                structure,
                set.ExamSetQuestions.Select(x => x.ExamQuestion?.BloomLevel).ToList());
        }

        return null;
    }

    public static string? ValidateBloomDistribution(ExamStructure structure, IReadOnlyList<string?> bloomLevels)
    {
        if (string.IsNullOrWhiteSpace(structure.BloomDistribution) || structure.BloomDistribution.Trim() == "{}")
        {
            return null;
        }

        Dictionary<string, int>? requiredBloom;
        try
        {
            requiredBloom = JsonSerializer.Deserialize<Dictionary<string, int>>(structure.BloomDistribution.Trim());
        }
        catch (JsonException)
        {
            return null;
        }

        if (requiredBloom is null || requiredBloom.Count == 0 || requiredBloom.Values.Sum() <= 0)
        {
            return null;
        }

        var actualCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var level in bloomLevels)
        {
            if (string.IsNullOrWhiteSpace(level)) continue;
            var key = level.Trim();
            actualCounts[key] = actualCounts.GetValueOrDefault(key) + 1;
        }

        foreach (var (level, expected) in requiredBloom)
        {
            if (expected <= 0) continue;
            var actual = actualCounts.GetValueOrDefault(level.Trim());
            if (actual != expected)
            {
                return $"UNPROCESSABLE: Phân bổ mức độ Bloom không khớp cấu trúc đề (mức '{level}' yêu cầu {expected} câu, hiện có {actual} câu).";
            }
        }

        return null;
    }

    public static Task<string?> SetQuestions(
        IApplicationDbContext db,
        ExamSet set,
        List<Guid>? ids,
        Guid actor,
        CancellationToken ct) =>
        SetQuestionsWithSlots(db, set, slotAssignments: null, fallbackQuestionIds: ids, actor, ct);

    /// <summary>
    /// Gán câu hỏi vào bộ đề theo từng Slot (hoặc danh sách ID tuần tự), giữ nguyên Paper Copy của các Slot không đổi
    /// để giảm ~80% rác bảng exam_questions/rubrics khi Lưu nháp nhiều lần (FPT-Scale).
    /// </summary>
    public static async Task<string?> SetQuestionsWithSlots(
        IApplicationDbContext db,
        ExamSet set,
        IReadOnlyList<ExamSetSlotAssignmentInput>? slotAssignments,
        List<Guid>? fallbackQuestionIds,
        Guid actor,
        CancellationToken ct,
        IReadOnlyCollection<ExamQuestion>? stagedQuestions = null)
    {
        var structure = await db.ExamStructures
            .AsNoTracking()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Rubric)
                    .ThenInclude(r => r!.Criteria)
            .Include(s => s.Slots)
                .ThenInclude(sl => sl.QuestionType)
            .Include(s => s.Slots)
                .ThenInclude(sl => sl.Rubric)
                    .ThenInclude(r => r!.Criteria)
            .Include(s => s.Slots)
                .ThenInclude(sl => sl.Section)
                    .ThenInclude(sec => sec!.Rubric)
                        .ThenInclude(r => r!.Criteria)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == set.StructureId, ct);
        var isEnglishCourse = IsEnglishCourse(structure?.Course);
        var structureSlots = (structure?.Slots ?? [])
            .OrderBy(s => s.GlobalOrderIndex)
            .ToList();

        List<(Guid? SlotId, Guid QuestionId, int OrderIndex)> desired;
        if (slotAssignments is { Count: > 0 })
        {
            var slotLookup = structureSlots.ToDictionary(s => s.Id);
            if (slotAssignments.Any(x => !slotLookup.ContainsKey(x.StructureSlotId)))
            {
                return "VALIDATION: Một hoặc nhiều StructureSlotId không thuộc Khung đề của bộ đề này.";
            }

            if (slotAssignments.Select(x => x.StructureSlotId).Distinct().Count() != slotAssignments.Count)
            {
                return "VALIDATION: Không được gán trùng StructureSlotId trong cùng một bộ đề.";
            }

            desired = slotAssignments
                .Select(x => ((Guid?)x.StructureSlotId, x.QuestionId, slotLookup[x.StructureSlotId].GlobalOrderIndex))
                .OrderBy(x => x.GlobalOrderIndex)
                .ToList();
        }
        else
        {
            if (fallbackQuestionIds is null || fallbackQuestionIds.Count != fallbackQuestionIds.Distinct().Count())
                return "VALIDATION: Danh sách câu hỏi không hợp lệ hoặc có câu bị lặp.";

            desired = fallbackQuestionIds
                .Select((qId, idx) => (
                    SlotId: idx < structureSlots.Count ? (Guid?)structureSlots[idx].Id : null,
                    QuestionId: qId,
                    OrderIndex: idx < structureSlots.Count ? structureSlots[idx].GlobalOrderIndex : idx + 1))
                .ToList();
        }

        var desiredIds = desired.Select(d => d.QuestionId).ToList();
        if (desiredIds.Count != desiredIds.Distinct().Count())
        {
            return "VALIDATION: Danh sách câu hỏi có câu bị lặp.";
        }

        var old = set.ExamSetQuestions.ToList();
        var oldByQuestionId = old.ToDictionary(x => x.ExamQuestionId);

        var stagedById = (stagedQuestions ?? [])
            .Where(q => q.CourseId == set.CourseId && !q.IsDeleted)
            .ToDictionary(q => q.Id);
        var dbLookupIds = desiredIds.Where(id => !stagedById.ContainsKey(id)).ToList();

        var dbSources = dbLookupIds.Count == 0
            ? []
            : await db.ExamQuestions.AsNoTracking()
                .Include(x => x.Rubric).ThenInclude(x => x.Criteria)
                .Include(x => x.Items)
                .AsSplitQuery()
                .Where(x => dbLookupIds.Contains(x.Id) && x.CourseId == set.CourseId && !x.IsDeleted)
                .ToListAsync(ct);

        var sources = dbSources
            .Concat(desiredIds.Where(stagedById.ContainsKey).Select(id => stagedById[id]))
            .ToList();

        if (sources.Any(q => !q.IsPaperCopy
                && q.ApprovalStatus != ApprovalStatus.Approved
                && q.SubmittedBy != actor))
        {
            return "FORBIDDEN: Bạn không có quyền sử dụng câu hỏi nháp hoặc riêng tư của giảng viên khác.";
        }

        if (sources.Count != desiredIds.Count || sources.Any(q => q.IsPaperCopy
                ? !oldByQuestionId.ContainsKey(q.Id)
                : q.BankCurationStatus == BankCurationStatus.ExcludedFromBank
                    || (!(q.ApprovalStatus == ApprovalStatus.Approved && q.IsActive)
                        && !(q.SubmittedBy == actor && q.ApprovalStatus is ApprovalStatus.Draft or ApprovalStatus.NeedsRevision or ApprovalStatus.SubmittedForReview or ApprovalStatus.Approved))))
        {
            return "VALIDATION: Chỉ chọn câu đã duyệt hoặc câu do bạn soạn thuộc môn học này.";
        }

        if (sources.Any(q => q.Rubric is null || q.Rubric.CourseId != set.CourseId))
            return "VALIDATION: Câu hỏi chưa có rubric thuộc môn học.";

        var origins = sources
            .Select(q => oldByQuestionId.TryGetValue(q.Id, out var prev)
                ? prev.SourceQuestionId ?? q.OriginQuestionId ?? q.Id
                : q.OriginQuestionId ?? q.Id)
            .ToList();
        if (origins.Distinct().Count() != origins.Count)
            return "VALIDATION: Không được lặp câu hỏi nguồn trong cùng đề.";

        if (origins.Count > 0)
        {
            var isBankAuthoringMode = !set.AssignmentId.HasValue;
            if (set.AssignmentId.HasValue)
            {
                var assignmentSessionId = await db.ExamAuthoringAssignments.AsNoTracking()
                    .Where(a => a.Id == set.AssignmentId.Value)
                    .Select(a => a.SessionId)
                    .FirstOrDefaultAsync(ct);
                isBankAuthoringMode = !assignmentSessionId.HasValue;
            }

            if (isBankAuthoringMode)
            {
                if (await db.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                        esq.ExamSet.StructureId == set.StructureId &&
                        esq.ExamSetId != set.Id &&
                        esq.ExamSet.IsActive &&
                        esq.ExamSet.Status != ExamSetStatus.Rejected &&
                        esq.ExamSet.CreatedBy == actor &&
                        origins.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId), ct))
                {
                    return "UNPROCESSABLE: Bạn đã chọn câu hỏi này trong một bộ đề khác cùng cấu trúc. Vui lòng chọn câu khác.";
                }

                if (await db.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                        esq.ExamSet.StructureId == set.StructureId &&
                        esq.ExamSetId != set.Id &&
                        esq.ExamSet.IsActive &&
                        esq.ExamSet.Status == ExamSetStatus.Official &&
                        origins.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId), ct))
                {
                    return "UNPROCESSABLE: Câu hỏi đã thuộc bộ đề chính thức (OFFICIAL) trong cùng cấu trúc và đã bị ẩn khỏi kho chọn.";
                }
            }
        }

        var sourceById = sources.ToDictionary(x => x.Id);
        var structureSlotById = structureSlots.ToDictionary(s => s.Id);

        var reusableBySourceId = old
            .Where(x => x.SourceQuestionId.HasValue)
            .GroupBy(x => x.SourceQuestionId!.Value)
            .ToDictionary(g => g.Key, g => g.First());

        var reusablePaperIds = old
            .Select(x => x.ExamQuestionId)
            .Distinct()
            .ToList();
        var reusablePaperItemsByQuestionId = reusablePaperIds.Count == 0
            ? new Dictionary<Guid, List<ExamQuestionItem>>()
            : (await db.ExamQuestionItems.AsNoTracking()
                .Where(i => reusablePaperIds.Contains(i.ExamQuestionId))
                .OrderBy(i => i.OrderIndex)
                .ToListAsync(ct))
                .GroupBy(i => i.ExamQuestionId)
                .ToDictionary(g => g.Key, g => g.ToList());

        var directPrevSourceIds = desired
            .Where(d => oldByQuestionId.TryGetValue(d.QuestionId, out var dp)
                && !dp.IsBankQuestion
                && dp.SourceQuestionId.HasValue
                && dp.SourceQuestionId.Value != dp.ExamQuestionId)
            .Select(d => oldByQuestionId[d.QuestionId].SourceQuestionId!.Value)
            .Distinct()
            .ToList();
        var freshDraftSourceById = directPrevSourceIds.Count == 0
            ? new Dictionary<Guid, ExamQuestion>()
            : await db.ExamQuestions.AsNoTracking()
                .Include(x => x.Rubric).ThenInclude(x => x.Criteria)
                .Include(x => x.Items)
                .AsSplitQuery()
                .Where(x => directPrevSourceIds.Contains(x.Id)
                    && x.CourseId == set.CourseId
                    && !x.IsPaperCopy
                    && !x.IsDeleted
                    && x.SubmittedBy == actor
                    && (x.ApprovalStatus == ApprovalStatus.Draft || x.ApprovalStatus == ApprovalStatus.NeedsRevision))
                .ToDictionaryAsync(x => x.Id, ct);

        var refreshedDirectSourceByPaperId = new Dictionary<Guid, ExamQuestion>();
        foreach (var (_, questionId, _) in desired)
        {
            if (oldByQuestionId.TryGetValue(questionId, out var directPrev)
                && !directPrev.IsBankQuestion
                && directPrev.SourceQuestionId.HasValue
                && freshDraftSourceById.TryGetValue(directPrev.SourceQuestionId.Value, out var freshSource)
                && freshSource.Rubric is not null
                && freshSource.Rubric.CourseId == set.CourseId
                && !IsPaperCopyMatchingSource(
                    directPrev.ExamQuestion,
                    reusablePaperItemsByQuestionId.GetValueOrDefault(directPrev.ExamQuestionId),
                    freshSource))
            {
                refreshedDirectSourceByPaperId[questionId] = freshSource;
            }
        }

        // Kiểm định trần số câu, Bloom & bám sát Khung đề TRƯỚC khi chạy bất kỳ Pha 1 SaveChanges nào (tránh commit dang dở)
        if (structure is not null)
        {
            var expectedCount = structureSlots.Count > 0 ? structureSlots.Count : structure.TotalQuestions;
            if (expectedCount > 0 && desired.Count > expectedCount)
            {
                return $"UNPROCESSABLE: Bộ đề chứa {desired.Count} câu, vượt quá số lượng tối đa của cấu trúc đề ({expectedCount} câu).";
            }

            if (structureSlots.Count == 0 && expectedCount > 0 && desired.Count == expectedCount)
            {
                var effectiveBloomLevels = desired
                    .Select(d => (refreshedDirectSourceByPaperId.GetValueOrDefault(d.QuestionId) ?? sourceById[d.QuestionId]).BloomLevel)
                    .ToList();
                var bloomErr = ValidateBloomDistribution(structure, effectiveBloomLevels);
                if (bloomErr is not null)
                {
                    return bloomErr;
                }
            }
        }

        // Kiểm định tương thích MF-04 v4.1 theo từng Slot (hành lang câu con & Audio bắt buộc) TRƯỚC khi chạy Pha 1 SaveChanges
        foreach (var (slotId, questionId, _) in desired)
        {
            var q = refreshedDirectSourceByPaperId.GetValueOrDefault(questionId) ?? sourceById[questionId];
            var (_, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(q.AudioObjectKey, set.CourseId);
            if (audioErrCode is not null)
            {
                return $"UNPROCESSABLE:{audioErrCode}: {audioErrMsg}";
            }

            if (q.Items is { Count: > 0 })
            {
                foreach (var subItem in q.Items)
                {
                    var (_, ttsErrCode, ttsErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(subItem.PromptTtsAudioKey, set.CourseId);
                    if (ttsErrCode is not null)
                    {
                        return $"UNPROCESSABLE:INVALID_QUESTION_ITEMS: {ttsErrMsg}";
                    }
                }
            }

            var (_, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(q.AuthoringConfigJson);
            if (configErrCode is not null)
            {
                return $"UNPROCESSABLE:{configErrCode}: {configErrMsg}";
            }

            if (slotId.HasValue && structureSlotById.TryGetValue(slotId.Value, out var targetSlot))
            {
                var ruleError = SlotPresentationRules.CheckQuestion(targetSlot, q.AuthoringConfigJson, q.Items ?? [], q.Content);
                if (ruleError != null) return ruleError;
                var slotIsTextWriting = string.Equals(targetSlot.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.Ordinal)
                    || string.Equals(targetSlot.GradingMode, SlotGradingMode.TextRubric, StringComparison.Ordinal);
                var prepErr = KioskQuestionPresentation.ValidateAuthoringPrepSeconds(
                    q.AuthoringConfigJson, targetSlot.DurationSeconds, targetSlot.GlobalOrderIndex, slotIsTextWriting);
                if (prepErr is not null) return prepErr;
                var itemCount = q.Items?.Count ?? 0;
                var compat = ExamSetStructureValidator.ValidateSlotCompatibility(targetSlot, itemCount, q.AudioObjectKey, q.Items?.Select(i => i.PromptTtsAudioKey).ToList() ?? []);
                if (!compat.IsSuccess)
                {
                    return compat.Error;
                }
            }
        }

        var retainedOldLinks = new HashSet<Guid>();
        var retainedPlan = new List<(ExamSetQuestion Link, Guid? TargetSlotId, int TargetOrderIndex, Guid ResolvedSourceId)>();
        var newPlan = new List<(Guid? TargetSlotId, ExamQuestion Source, int TargetOrderIndex, Guid ResolvedSourceId)>();

        foreach (var (slotId, questionId, orderIndex) in desired)
        {
            var q = refreshedDirectSourceByPaperId.TryGetValue(questionId, out var refreshedSource)
                ? refreshedSource
                : sourceById[questionId];
            var resolvedSourceId = oldByQuestionId.TryGetValue(questionId, out var prevById)
                ? prevById.SourceQuestionId ?? q.OriginQuestionId ?? q.Id
                : q.OriginQuestionId ?? q.Id;

            var targetSlotForReuse = slotId.HasValue && structureSlotById.TryGetValue(slotId.Value, out var matchedReuseSlot)
                ? matchedReuseSlot
                : null;
            var expectedRubricForSlot = ResolveEffectiveSlotRubric(targetSlotForReuse, q.Rubric);

            // Tái sử dụng Paper Copy hiện hữu khi client truyền trực tiếp ID Paper Copy (và nguồn DRAFT/NEEDS_REVISION chưa đổi)
            // hoặc nguồn không đổi nội dung/Items/Audio/Rubric
            ExamSetQuestion? existingMatch = null;
            if (refreshedSource is null
                && oldByQuestionId.TryGetValue(questionId, out var directPrev)
                && IsRubricMatching(directPrev.ExamQuestion?.Rubric, expectedRubricForSlot))
            {
                existingMatch = directPrev;
            }
            else if (reusableBySourceId.TryGetValue(resolvedSourceId, out var sourcePrev)
                && !retainedOldLinks.Contains(sourcePrev.Id)
                && sourcePrev.IsBankQuestion == (q.ApprovalStatus == ApprovalStatus.Approved)
                && IsPaperCopyMatchingSource(
                    sourcePrev.ExamQuestion,
                    reusablePaperItemsByQuestionId.GetValueOrDefault(sourcePrev.ExamQuestionId),
                    q,
                    expectedRubricForSlot))
            {
                existingMatch = sourcePrev;
            }

            if (existingMatch is not null && (existingMatch.ExamQuestion?.IsPaperCopy ?? false))
            {
                retainedOldLinks.Add(existingMatch.Id);
                retainedPlan.Add((existingMatch, slotId, orderIndex, resolvedSourceId));
                continue;
            }

            newPlan.Add((slotId, q, orderIndex, resolvedSourceId));
        }

        var removedLinks = old.Where(x => !retainedOldLinks.Contains(x.Id)).ToList();
        var hasDisplacedRetained = retainedPlan.Any(p => p.Link.OrderIndex != p.TargetOrderIndex || p.Link.StructureSlotId != p.TargetSlotId);
        var needsTwoPhaseFlush = old.Count > 0 && (removedLinks.Count > 0 || hasDisplacedRetained);

        if (needsTwoPhaseFlush)
        {
            // Pha 1 trong cùng transaction khóa môn: xóa link cũ và đỗ tạm các link đổi vị trí sang OrderIndex dương (>= 100_000)
            // + StructureSlotId = null để tránh lỗi transient 23505 trên uq_exam_set_questions_order & uq_exam_set_questions_slot trên PG16.
            if (removedLinks.Count > 0)
            {
                db.ExamSetQuestions.RemoveRange(removedLinks);
                foreach (var rem in removedLinks)
                {
                    set.ExamSetQuestions.Remove(rem);
                }
                await RetireUnreferencedPaperCopiesAsync(db, set.Id, removedLinks, ct);
                var keepSourceIds = retainedPlan.Select(p => p.ResolvedSourceId)
                    .Concat(retainedPlan.Select(p => p.Link.ExamQuestionId))
                    .Concat(newPlan.Select(p => p.ResolvedSourceId))
                    .Concat(newPlan.Select(p => p.Source.Id))
                    .ToHashSet();
                await RetireOrphanedInlineDraftSourcesAsync(db, set.Id, removedLinks, ct, keepSourceIds);
            }

            var tempOrder = 100_000;
            foreach (var item in retainedPlan)
            {
                if (item.Link.OrderIndex != item.TargetOrderIndex || item.Link.StructureSlotId != item.TargetSlotId)
                {
                    item.Link.StructureSlotId = null;
                    item.Link.OrderIndex = tempOrder++;
                }
            }

            await db.SaveChangesAsync(ct);
        }

        var finalMemberships = new List<ExamSetQuestion>(desired.Count);

        foreach (var (link, targetSlotId, targetOrderIndex, resolvedSourceId) in retainedPlan)
        {
            link.StructureSlotId = targetSlotId;
            link.SourceQuestionId ??= resolvedSourceId;
            link.OrderIndex = targetOrderIndex;
            finalMemberships.Add(link);
        }

        foreach (var (targetSlotId, q, targetOrderIndex, resolvedSourceId) in newPlan)
        {
            var targetSlotForCopy = targetSlotId.HasValue && structureSlotById.TryGetValue(targetSlotId.Value, out var matchedSlot)
                ? matchedSlot
                : null;
            var sourceRubric = ResolveEffectiveSlotRubric(targetSlotForCopy, q.Rubric);
            var rubric = new Rubric
            {
                CourseId = q.CourseId,
                Name = sourceRubric.Name,
                Description = sourceRubric.Description,
                TotalMaxScore = sourceRubric.TotalMaxScore,
                Criteria = sourceRubric.Criteria.Select(x => new RubricCriterion
                {
                    CriterionName = x.CriterionName,
                    Description = x.Description,
                    MaxScore = x.MaxScore,
                    Weight = x.Weight,
                    BloomLevel = x.BloomLevel,
                    OrderIndex = x.OrderIndex,
                    BandDescriptorsJson = x.BandDescriptorsJson
                }).ToList()
            };
            var copyId = Guid.NewGuid();
            var copy = new ExamQuestion
            {
                Id = copyId,
                CourseId = q.CourseId,
                CloId = q.CloId,
                QuestionTypeId = q.QuestionTypeId,
                StructureId = set.StructureId,
                RubricId = rubric.Id,
                Rubric = rubric,
                Title = q.Title,
                Content = q.Content,
                SampleAnswer = q.SampleAnswer,
                KeyPoints = q.KeyPoints,
                Difficulty = q.Difficulty,
                BloomLevel = q.BloomLevel,
                Source = q.Source,
                ImageUrl = q.ImageUrl,
                ImageDescription = q.ImageDescription,
                AudioObjectKey = q.AudioObjectKey,
                AuthoringConfigJson = q.AuthoringConfigJson,
                Items = (q.Items ?? [])
                    .OrderBy(i => i.OrderIndex)
                    .Select(i => new ExamQuestionItem
                    {
                        Id = Guid.NewGuid(),
                        ExamQuestionId = copyId,
                        OrderIndex = i.OrderIndex,
                        PromptText = i.PromptText,
                        ExpectedAnswer = i.ExpectedAnswer,
                        ScoringNotes = i.ScoringNotes,
                        InternalWeight = i.InternalWeight,
                        PromptTtsAudioKey = i.PromptTtsAudioKey
                    })
                    .ToList(),
                SubmittedBy = actor,
                IsPaperCopy = true,
                BankCurationStatus = BankCurationStatus.ExcludedFromBank
            };
            db.ExamQuestions.Add(copy);

            var membership = new ExamSetQuestion
            {
                ExamSetId = set.Id,
                StructureSlotId = targetSlotId,
                ExamQuestionId = copy.Id,
                ExamQuestion = copy,
                IsBankQuestion = q.ApprovalStatus == ApprovalStatus.Approved,
                SourceQuestionId = resolvedSourceId,
                OrderIndex = targetOrderIndex
            };
            db.ExamSetQuestions.Add(membership);
            finalMemberships.Add(membership);
        }

        foreach (var item in finalMemberships)
        {
            if (!set.ExamSetQuestions.Contains(item))
            {
                set.ExamSetQuestions.Add(item);
            }
        }

        return null;
    }

    private static Rubric ResolveEffectiveSlotRubric(ExamStructureSlot? slot, Rubric fallbackRubric)
    {
        if (slot is null)
        {
            return fallbackRubric;
        }

        var isCloze = string.Equals(
            slot.QuestionType?.ArchetypeCode,
            QuestionArchetype.OralClozeReadAloud,
            StringComparison.OrdinalIgnoreCase);
        if (isCloze)
        {
            return fallbackRubric;
        }

        var blueprintRubric = slot.Rubric ?? slot.Section?.Rubric;
        return blueprintRubric is { Criteria.Count: >= 2 } ? blueprintRubric : fallbackRubric;
    }

    private static bool IsRubricMatching(Rubric? left, Rubric? right)
    {
        if (left is null || right is null
            || !string.Equals(left.Name, right.Name, StringComparison.Ordinal)
            || !string.Equals(left.Description, right.Description, StringComparison.Ordinal)
            || left.TotalMaxScore != right.TotalMaxScore)
        {
            return false;
        }

        var leftCriteria = (left.Criteria ?? [])
            .OrderBy(c => c.OrderIndex)
            .ThenBy(c => c.CriterionName, StringComparer.Ordinal)
            .ToList();
        var rightCriteria = (right.Criteria ?? [])
            .OrderBy(c => c.OrderIndex)
            .ThenBy(c => c.CriterionName, StringComparer.Ordinal)
            .ToList();
        if (leftCriteria.Count != rightCriteria.Count)
        {
            return false;
        }

        for (var i = 0; i < leftCriteria.Count; i++)
        {
            var lc = leftCriteria[i];
            var rc = rightCriteria[i];
            if (lc.OrderIndex != rc.OrderIndex
                || !string.Equals(lc.CriterionName, rc.CriterionName, StringComparison.Ordinal)
                || !string.Equals(lc.Description, rc.Description, StringComparison.Ordinal)
                || lc.MaxScore != rc.MaxScore
                || lc.Weight != rc.Weight
                || !string.Equals(lc.BloomLevel, rc.BloomLevel, StringComparison.Ordinal)
                || !string.Equals(lc.BandDescriptorsJson, rc.BandDescriptorsJson, StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    private static bool IsPaperCopyMatchingSource(
        ExamQuestion? paperCopy,
        IReadOnlyList<ExamQuestionItem>? persistedPaperItems,
        ExamQuestion source,
        Rubric? expectedRubricOverride = null)
    {
        if (paperCopy is null || !paperCopy.IsPaperCopy)
        {
            return false;
        }

        if (paperCopy.CourseId != source.CourseId
            || paperCopy.CloId != source.CloId
            || paperCopy.QuestionTypeId != source.QuestionTypeId
            || !string.Equals(paperCopy.Title, source.Title, StringComparison.Ordinal)
            || !string.Equals(paperCopy.Content, source.Content, StringComparison.Ordinal)
            || !string.Equals(paperCopy.SampleAnswer, source.SampleAnswer, StringComparison.Ordinal)
            || !string.Equals(paperCopy.KeyPoints, source.KeyPoints, StringComparison.Ordinal)
            || !string.Equals(paperCopy.Difficulty, source.Difficulty, StringComparison.Ordinal)
            || !string.Equals(paperCopy.BloomLevel, source.BloomLevel, StringComparison.Ordinal)
            || !string.Equals(paperCopy.Source, source.Source, StringComparison.Ordinal)
            || !string.Equals(paperCopy.ImageUrl, source.ImageUrl, StringComparison.Ordinal)
            || !string.Equals(paperCopy.ImageDescription, source.ImageDescription, StringComparison.Ordinal)
            || !string.Equals(paperCopy.AudioObjectKey, source.AudioObjectKey, StringComparison.Ordinal)
            || !string.Equals(paperCopy.AuthoringConfigJson, source.AuthoringConfigJson, StringComparison.Ordinal))
        {
            return false;
        }

        if (!IsRubricMatching(paperCopy.Rubric, expectedRubricOverride ?? source.Rubric))
        {
            return false;
        }

        var paperItems = persistedPaperItems is not null
            ? persistedPaperItems.OrderBy(i => i.OrderIndex).ToList()
            : (paperCopy.Items ?? []).OrderBy(i => i.OrderIndex).ToList();
        var sourceItems = (source.Items ?? []).OrderBy(i => i.OrderIndex).ToList();
        if (paperItems.Count != sourceItems.Count)
        {
            return false;
        }

        for (var i = 0; i < paperItems.Count; i++)
        {
            var pi = paperItems[i];
            var si = sourceItems[i];
            if (pi.OrderIndex != si.OrderIndex
                || !string.Equals(pi.PromptText, si.PromptText, StringComparison.Ordinal)
                || !string.Equals(pi.ExpectedAnswer, si.ExpectedAnswer, StringComparison.Ordinal)
                || !string.Equals(pi.ScoringNotes, si.ScoringNotes, StringComparison.Ordinal)
                || pi.InternalWeight != si.InternalWeight
                || !string.Equals(pi.PromptTtsAudioKey, si.PromptTtsAudioKey, StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    public static async Task RetireUnreferencedPaperCopiesAsync(
        IApplicationDbContext db,
        Guid examSetId,
        IReadOnlyCollection<ExamSetQuestion> removedLinks,
        CancellationToken ct)
    {
        var removedQuestionIds = removedLinks
            .Select(x => x.ExamQuestionId)
            .Distinct()
            .ToList();
        if (removedQuestionIds.Count == 0) return;

        var referencedElsewhere = (await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => removedQuestionIds.Contains(x.ExamQuestionId) && x.ExamSetId != examSetId)
            .Select(x => x.ExamQuestionId)
            .Distinct()
            .ToListAsync(ct))
            .ToHashSet();

        var orphanedCopyIds = removedQuestionIds.Where(id => !referencedElsewhere.Contains(id)).ToList();
        if (orphanedCopyIds.Count == 0) return;

        var trackedCopies = await db.ExamQuestions
            .Where(q => orphanedCopyIds.Contains(q.Id) && q.IsPaperCopy && !q.IsDeleted)
            .ToListAsync(ct);

        foreach (var copy in trackedCopies)
        {
            copy.IsActive = false;
            copy.IsDeleted = true;
        }
    }

    public static async Task RetireOrphanedInlineDraftSourcesAsync(
        IApplicationDbContext db,
        Guid examSetId,
        IReadOnlyCollection<ExamSetQuestion> removedLinks,
        CancellationToken ct,
        IReadOnlySet<Guid>? keepQuestionIds = null,
        IReadOnlySet<Guid>? excludeExamSetIds = null)
    {
        if (removedLinks.Count == 0)
        {
            return;
        }

        var candidateIds = removedLinks
            .Where(x => x.SourceQuestionId.HasValue)
            .Select(x => x.SourceQuestionId!.Value)
            .Concat(removedLinks.Select(x => x.ExamQuestionId))
            .Where(id => id != Guid.Empty && (keepQuestionIds is null || !keepQuestionIds.Contains(id)))
            .Distinct()
            .ToList();

        if (candidateIds.Count == 0)
        {
            return;
        }

        var eligibleDrafts = await db.ExamQuestions
            .Where(q => candidateIds.Contains(q.Id)
                && !q.IsPaperCopy
                && !q.IsDeleted
                && (q.ApprovalStatus == ApprovalStatus.Draft
                    || q.ApprovalStatus == ApprovalStatus.NeedsRevision
                    || q.ApprovalStatus == ApprovalStatus.Rejected)
                && q.BankCurationStatus == BankCurationStatus.PendingCuration
                && q.OriginQuestionId == null)
            .ToListAsync(ct);

        if (eligibleDrafts.Count == 0)
        {
            return;
        }

        var eligibleIds = eligibleDrafts.Select(q => q.Id).ToHashSet();
        var removedExamQuestionIds = removedLinks
            .Select(x => x.ExamQuestionId)
            .Where(id => id != Guid.Empty)
            .ToHashSet();

        var excludedSetList = excludeExamSetIds is { Count: > 0 }
            ? excludeExamSetIds.ToList()
            : [];
        var referencedInOtherSets = (await db.ExamSetQuestions.AsNoTracking()
            .Where(x => x.ExamSetId != examSetId
                && (excludedSetList.Count == 0 || !excludedSetList.Contains(x.ExamSetId))
                && ((x.SourceQuestionId.HasValue && eligibleIds.Contains(x.SourceQuestionId.Value))
                    || eligibleIds.Contains(x.ExamQuestionId)))
            .Select(x => new { x.ExamQuestionId, x.SourceQuestionId })
            .ToListAsync(ct))
            .SelectMany(x => x.SourceQuestionId.HasValue
                ? new[] { x.ExamQuestionId, x.SourceQuestionId.Value }
                : new[] { x.ExamQuestionId })
            .ToHashSet();

        var referencedInReviews = (await db.QuestionReviewRequestItems.AsNoTracking()
            .Where(r => eligibleIds.Contains(r.QuestionId))
            .Select(r => r.QuestionId)
            .Distinct()
            .ToListAsync(ct))
            .ToHashSet();

        var referencedInSubmissions = (await db.ExamQuestionSubmissions.AsNoTracking()
            .Where(s => eligibleIds.Contains(s.ExamQuestionId))
            .Select(s => s.ExamQuestionId)
            .Distinct()
            .ToListAsync(ct))
            .ToHashSet();

        var referencedAsOrigin = (await db.ExamQuestions.AsNoTracking()
            .Where(q => !q.IsDeleted
                && !removedExamQuestionIds.Contains(q.Id)
                && q.OriginQuestionId.HasValue
                && eligibleIds.Contains(q.OriginQuestionId.Value))
            .Select(q => q.OriginQuestionId!.Value)
            .Distinct()
            .ToListAsync(ct))
            .ToHashSet();

        foreach (var draft in eligibleDrafts)
        {
            if (referencedInOtherSets.Contains(draft.Id)
                || referencedInReviews.Contains(draft.Id)
                || referencedInSubmissions.Contains(draft.Id)
                || referencedAsOrigin.Contains(draft.Id))
            {
                continue;
            }

            draft.IsActive = false;
            draft.IsDeleted = true;
        }
    }

    /// <summary>
    /// Ghi lịch sử sửa/duyệt/bàn giao Bộ đề hợp nhất vào bảng audit_logs (xóa bảng thừa exam_set_revisions).
    /// </summary>
    public static async Task Record(IApplicationDbContext db, ExamSet set, Guid actor, string action, string? notes, CancellationToken ct, Guid? submissionBatchId = null)
    {
        var sequence = await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.EntityName == "ExamSet" && a.EntityId == set.Id, ct) + 1;
        var structure = await db.ExamStructures.AsNoTracking()
            .Include(s => s.Slots)
            .FirstOrDefaultAsync(x => x.Id == set.StructureId, ct);

        var snapshot = JsonSerializer.Serialize(new
        {
            Sequence = sequence,
            SubmissionBatchId = submissionBatchId,
            Action = action,
            Notes = notes,
            set.Id,
            set.AssignmentId,
            set.StructureId,
            set.SetCode,
            set.Status,
            Structure = structure is null ? null : new
            {
                structure.Name,
                structure.Version,
                structure.TotalQuestions,
                structure.DurationMinutes,
                structure.EasyCount,
                structure.MediumCount,
                structure.HardCount,
                CloIds = structure.Slots.Where(sl => sl.CloId.HasValue).Select(sl => sl.CloId!.Value).Distinct().ToList()
            },
            Questions = set.ExamSetQuestions.OrderBy(x => x.OrderIndex).Select(x => new
            {
                x.ExamQuestionId,
                x.StructureSlotId,
                x.SourceQuestionId,
                x.IsBankQuestion,
                x.OrderIndex,
                x.ExamQuestion?.Title,
                x.ExamQuestion?.CloId,
                x.ExamQuestion?.QuestionTypeId,
                x.ExamQuestion?.BloomLevel,
                x.ExamQuestion?.Difficulty
            })
        });

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor == Guid.Empty ? null : actor,
            Action = $"EXAM_SET_{action.ToUpperInvariant()}",
            EntityName = "ExamSet",
            EntityId = set.Id,
            NewValues = snapshot,
            CreatedAt = DateTime.UtcNow
        });
    }

    public static async Task<List<DuplicateExamQuestion>> Duplicates(IApplicationDbContext db, ExamSet set, CancellationToken ct)
    {
        var ids = set.ExamSetQuestions.Select(x => x.SourceQuestionId ?? x.ExamQuestionId).Distinct().ToList();
        if (ids.Count == 0) return [];

        var matches = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => ids.Contains(x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId)
                && x.ExamSetId != set.Id
                && x.ExamSet.CourseId == set.CourseId
                && x.ExamSet.IsActive
                && x.ExamSet.Status == ExamSetStatus.Official)
            .Select(x => new
            {
                SourceId = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamSetId,
                x.ExamSet.SetCode,
                x.ExamQuestion.Title
            })
            .ToListAsync(ct);

        if (matches.Count == 0) return [];

        var matchedSetIds = matches.Select(m => m.ExamSetId).Distinct().ToList();
        var sessionMap = (await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => matchedSetIds.Contains(ss.ExamSetId) && ss.RevokedAt == null)
            .Select(ss => new { ss.ExamSetId, ss.SessionId, SessionTitle = ss.Session.Title, SemesterCode = ss.Semester.Code, ss.HandedOverAt })
            .ToListAsync(ct))
            .GroupBy(x => x.ExamSetId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.HandedOverAt).First());

        return matches
            .Select(m =>
            {
                sessionMap.TryGetValue(m.ExamSetId, out var sInfo);
                return new DuplicateExamQuestion(
                    m.SourceId,
                    m.SetCode,
                    sInfo?.SessionId ?? Guid.Empty,
                    sInfo?.SessionTitle ?? "Ngân hàng Bộ Đề",
                    sInfo?.SemesterCode ?? "BANK",
                    m.Title);
            })
            .Distinct()
            .ToList();
    }

    internal sealed record RoomDemand(Guid SessionId, int MaxSeats, DateTime StartTime, DateTime EndTime,
        bool IsExamPublished, DateTime OriginalStart, DateTime OriginalEnd, int Assigned, Guid ShiftId = default);

    internal static IQueryable<RoomDemand> ActiveRooms(IApplicationDbContext db, List<Guid> sessionIds) =>
        db.RealExamSessionShifts.AsNoTracking()
            .Where(s => sessionIds.Contains(s.SessionId) && s.Status != "cancelled")
            .Select(s => new RoomDemand(s.SessionId, s.MaxSeats, s.StartTime, s.EndTime, s.IsExamPublished,
                s.OriginalStartTime ?? s.StartTime, s.OriginalEndTime ?? s.EndTime, s.StudentExamTickets.Count, s.Id));

    internal static (int Minimum, int Suggested, bool IsEstimate) SetDemand(
        string mode, List<RoomDemand> rooms, int candidateCount)
    {
        var groups = rooms.GroupBy(r => (r.OriginalStart, r.OriginalEnd))
            .OrderBy(g => g.Key.OriginalStart).ThenBy(g => g.Key.OriginalEnd).ToList();
        if (mode == ExamDistributionModes.SharedPerShift) return (groups.Count, groups.Count, false);

        var assigned = rooms.Sum(r => r.Assigned);
        var remaining = Math.Max(0, candidateCount - assigned);
        var useCapacity = candidateCount == 0 && assigned == 0;
        var minimum = 0;
        var suggested = 0;
        foreach (var group in groups)
        {
            var peak = group.Max(r => r.Assigned);
            var planned = peak;
            var capacities = group.Select(r => Math.Max(r.Assigned, Math.Clamp(r.MaxSeats, 1, OfficialExamRules.MaxSeat))).ToArray();
            if (useCapacity) planned = capacities.Max();
            else if (remaining > 0)
            {
                // Fill earlier groups first, balancing new seats without moving existing tickets.
                var occupied = group.Sum(r => r.Assigned);
                var extra = Math.Min(remaining, capacities.Sum() - occupied);
                remaining -= extra;
                var high = capacities.Max();
                while (planned < high)
                {
                    var mid = (planned + high) / 2;
                    if (capacities.Sum(cap => Math.Min(cap, mid)) >= occupied + extra) high = mid;
                    else planned = mid + 1;
                }
            }

            minimum = mode == ExamDistributionModes.Legacy ? Math.Max(minimum, peak) : minimum + peak;
            suggested = mode == ExamDistributionModes.Legacy ? Math.Max(suggested, planned) : suggested + planned;
        }
        return (minimum, suggested, rooms.Count == 0 || useCapacity || candidateCount > assigned);
    }

    internal static int? MaxAllowedSets(string mode, List<RoomDemand> rooms, int candidateCount)
    {
        if (mode == ExamDistributionModes.Legacy)
            return null;

        var groups = rooms.GroupBy(r => (r.OriginalStart, r.OriginalEnd)).ToList();
        if (mode == ExamDistributionModes.SharedPerShift)
            return groups.Count > 0 ? groups.Count : 20;

        if (groups.Count == 0)
            return Math.Max(OfficialExamRules.MaxSeat, candidateCount);

        var slotPeakCapacitySum = groups.Sum(g =>
            g.Max(r => Math.Max(r.Assigned, Math.Clamp(r.MaxSeats, 1, OfficialExamRules.MaxSeat))));
        var totalRoomSeats = rooms.Sum(r =>
            Math.Max(r.Assigned, Math.Clamp(r.MaxSeats, 1, OfficialExamRules.MaxSeat)));
        return candidateCount > totalRoomSeats
            ? slotPeakCapacitySum + (candidateCount - totalRoomSeats)
            : slotPeakCapacitySum;
    }

    internal static async Task<int?> ResolveBlueprintDurationMinutesAsync(
        IApplicationDbContext db,
        Guid sessionId,
        Guid? examStructureId,
        CancellationToken ct)
    {
        if (examStructureId.HasValue)
        {
            var structureDuration = await db.ExamStructures.AsNoTracking()
                .Where(s => s.Id == examStructureId.Value)
                .Select(s => (int?)s.DurationMinutes)
                .FirstOrDefaultAsync(ct);
            if (structureDuration is > 0)
            {
                return structureDuration.Value;
            }
        }

        var maxHandedOverDuration = await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => ss.SessionId == sessionId && ss.RevokedAt == null && ss.Structure != null)
            .Select(ss => (int?)ss.Structure!.DurationMinutes)
            .MaxAsync(ct);

        return maxHandedOverDuration is > 0 ? maxHandedOverDuration.Value : null;
    }

    internal static string BuildShortShiftDurationHumanMessage(double shiftDurationMinutes, int blueprintMinutes)
    {
        var shiftMinutes = (int)Math.Floor(shiftDurationMinutes);
        return $"Thời lượng ca thi ({shiftMinutes} phút) ngắn hơn tổng thời lượng khung đề ({blueprintMinutes} phút).";
    }

    internal static string BuildShortShiftDurationIssue(double shiftDurationMinutes, int blueprintMinutes)
        => $"SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: {BuildShortShiftDurationHumanMessage(shiftDurationMinutes, blueprintMinutes)}";

    internal static string BuildShortShiftDurationError(double shiftDurationMinutes, int blueprintMinutes)
        => $"UNPROCESSABLE: {BuildShortShiftDurationIssue(shiftDurationMinutes, blueprintMinutes)}";

    internal static string? BuildBufferWarning(double shiftDurationMinutes, int blueprintMinutes)
    {
        var diff = shiftDurationMinutes - blueprintMinutes;
        if (diff < 0 || diff >= 15)
        {
            return null;
        }

        var buffer = Math.Max(0, (int)Math.Floor(shiftDurationMinutes) - blueprintMinutes);
        return $"Thời lượng ca thi chỉ dư {buffer} phút so với khung đề ({blueprintMinutes} phút); khuyến nghị đệm tối thiểu 15–30 phút để tránh thiếu giờ nộp bài/sự cố.";
    }

    internal static string? BuildAdvisoryBufferWarning(double shiftDurationMinutes, int advisoryBlueprintMinutes)
    {
        if (shiftDurationMinutes < advisoryBlueprintMinutes)
        {
            var shiftMinutes = (int)Math.Floor(shiftDurationMinutes);
            return $"Khung đề chính thức hiện hành của môn là {advisoryBlueprintMinutes} phút (dài hơn thời lượng ca {shiftMinutes} phút); hãy nới thời lượng ca hoặc cập nhật khung đề trước khi bàn giao đề.";
        }

        return BuildBufferWarning(shiftDurationMinutes, advisoryBlueprintMinutes);
    }

    internal static string? BuildTightBufferWarning(IEnumerable<double> shiftDurationsMinutes, int blueprintMinutes)
    {
        double? tightestDuration = null;
        foreach (var duration in shiftDurationsMinutes)
        {
            var diff = duration - blueprintMinutes;
            if (diff >= 0 && diff < 15 && (!tightestDuration.HasValue || duration < tightestDuration.Value))
            {
                tightestDuration = duration;
            }
        }

        return tightestDuration.HasValue
            ? BuildBufferWarning(tightestDuration.Value, blueprintMinutes)
            : null;
    }

    internal static string? BuildAdvisoryTightBufferWarning(IEnumerable<double> shiftDurationsMinutes, int advisoryBlueprintMinutes)
    {
        double? tightestDuration = null;
        foreach (var duration in shiftDurationsMinutes)
        {
            if (duration < advisoryBlueprintMinutes + 15 && (!tightestDuration.HasValue || duration < tightestDuration.Value))
            {
                tightestDuration = duration;
            }
        }

        return tightestDuration.HasValue
            ? BuildAdvisoryBufferWarning(tightestDuration.Value, advisoryBlueprintMinutes)
            : null;
    }

    internal static async Task<int?> ResolveAdvisoryCourseBlueprintDurationMinutesAsync(
        IApplicationDbContext db,
        Guid sessionId,
        Guid? courseId,
        CancellationToken ct)
    {
        var resolvedCourseId = courseId;
        if (!resolvedCourseId.HasValue || resolvedCourseId.Value == Guid.Empty)
        {
            resolvedCourseId = await db.OfficialExamSessions.AsNoTracking()
                .Where(s => s.Id == sessionId)
                .Select(s => (Guid?)s.CourseId)
                .FirstOrDefaultAsync(ct);
        }

        if (!resolvedCourseId.HasValue || resolvedCourseId.Value == Guid.Empty)
        {
            return null;
        }

        var activeBlueprintDuration = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == resolvedCourseId.Value
                && s.StructureKind == ExamStructureKind.Official
                && s.IsActive)
            .OrderByDescending(s => s.Version)
            .Select(s => (int?)s.DurationMinutes)
            .FirstOrDefaultAsync(ct);

        return activeBlueprintDuration is > 0 ? activeBlueprintDuration.Value : null;
    }

    internal static async Task<string?> ResolveShiftBufferWarningAsync(
        IApplicationDbContext db,
        Guid sessionId,
        int? boundBlueprintMinutes,
        Guid? courseId,
        double shiftDurationMinutes,
        CancellationToken ct)
    {
        if (boundBlueprintMinutes.HasValue)
        {
            return BuildBufferWarning(shiftDurationMinutes, boundBlueprintMinutes.Value);
        }

        var advisoryMinutes = await ResolveAdvisoryCourseBlueprintDurationMinutesAsync(db, sessionId, courseId, ct);
        return advisoryMinutes.HasValue
            ? BuildAdvisoryBufferWarning(shiftDurationMinutes, advisoryMinutes.Value)
            : null;
    }

    internal static async Task<string?> ResolveTightShiftBufferWarningAsync(
        IApplicationDbContext db,
        Guid sessionId,
        int? boundBlueprintMinutes,
        Guid? courseId,
        IEnumerable<double> shiftDurationsMinutes,
        CancellationToken ct)
    {
        if (boundBlueprintMinutes.HasValue)
        {
            return BuildTightBufferWarning(shiftDurationsMinutes, boundBlueprintMinutes.Value);
        }

        var advisoryMinutes = await ResolveAdvisoryCourseBlueprintDurationMinutesAsync(db, sessionId, courseId, ct);
        return advisoryMinutes.HasValue
            ? BuildAdvisoryTightBufferWarning(shiftDurationsMinutes, advisoryMinutes.Value)
            : null;
    }
}
