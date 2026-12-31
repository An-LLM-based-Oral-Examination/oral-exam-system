using OralExamination.Application.Features.MockExams.Common;
using System;
using System.Collections.Generic;
using System.Linq;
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

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;

internal static class MockStructureBlueprintHelper
{
    internal sealed record PreparedSlot(
        SaveMockStructureSlotInput Input,
        int SlotOrderInSection,
        int GlobalOrderIndex,
        string CanonicalDifficulty,
        string? CanonicalBloom,
        string CanonicalInputMode,
        string ResolvedGradingMode);

    internal sealed record PreparedSection(
        SaveMockStructureSectionInput Input,
        int OrderIndex,
        List<PreparedSlot> Slots);

    internal sealed record PreparedBlueprint(
        List<PreparedSection> Sections,
        int TotalSlots,
        int TotalDurationMinutes,
        int EasyCount,
        int MediumCount,
        int HardCount,
        List<Guid> DistinctCloIds);

    public static void SyncCourse(Course course, PreparedBlueprint plan)
    {
        course.MockExamTotalQuestions = plan.TotalSlots;
        course.MockExamDurationMinutes = plan.TotalDurationMinutes;
        course.MockExamDifficultyDistribution = System.Text.Json.JsonSerializer.Serialize(new
        {
            easy = plan.EasyCount, medium = plan.MediumCount, hard = plan.HardCount
        });
    }

    public static async Task<(PreparedBlueprint? Plan, string? Error)> ValidateAndPrepareAsync(
        IApplicationDbContext context,
        Course course,
        IReadOnlyList<SaveMockStructureSectionInput> sections,
        CancellationToken cancellationToken)
    {
        if (sections.Any(s => s is null))
        {
            return (null, "VALIDATION: Danh sách Phần thi (Sections) không được chứa phần tử null.");
        }

        var seenSectionOrders = new HashSet<int>();
        var orderedSections = sections.OrderBy(s => s.OrderIndex).ToList();
        var requestedTypeIds = new HashSet<Guid>();
        var requestedCloIds = new HashSet<Guid>();

        for (var i = 0; i < orderedSections.Count; i++)
        {
            var sec = orderedSections[i];
            if (sec.OrderIndex < 1)
            {
                return (null, $"VALIDATION: Thứ tự Phần #{i + 1} (OrderIndex) phải >= 1.");
            }

            if (!seenSectionOrders.Add(sec.OrderIndex))
            {
                return (null, $"VALIDATION: Thứ tự Phần (OrderIndex = {sec.OrderIndex}) bị trùng lặp.");
            }

            if (string.IsNullOrWhiteSpace(sec.Title) || sec.Title.Trim().Length > 150)
            {
                return (null, $"VALIDATION: Tiêu đề Phần #{sec.OrderIndex} không hợp lệ (1–150 ký tự).");
            }

            if (!string.IsNullOrWhiteSpace(sec.Description) && sec.Description.Trim().Length > 1000)
            {
                return (null, $"VALIDATION: Mô tả Phần \"{sec.Title.Trim()}\" tối đa 1000 ký tự.");
            }

            if (sec.DurationMinutes is < 1 or > 180)
            {
                return (null, $"VALIDATION: Thời lượng Phần \"{sec.Title.Trim()}\" phải nằm trong khoảng 1–180 phút.");
            }

            if (sec.Slots is null || sec.Slots.Count == 0)
            {
                return (null, $"VALIDATION: Phần \"{sec.Title.Trim()}\" phải có ít nhất 1 Slot câu hỏi.");
            }

            if (sec.Slots.Any(sl => sl is null))
            {
                return (null, "VALIDATION: Danh sách Slot không được chứa phần tử null.");
            }

            foreach (var slot in sec.Slots)
            {
                if (slot.QuestionTypeId == Guid.Empty)
                {
                    return (null, "VALIDATION: Mỗi Slot bắt buộc phải chọn Loại câu hỏi (questionTypeId).");
                }

                requestedTypeIds.Add(slot.QuestionTypeId);
                if (slot.CloId.HasValue && slot.CloId.Value != Guid.Empty)
                {
                    requestedCloIds.Add(slot.CloId.Value);
                }
            }
        }

        var activeTypesById = await context.CourseQuestionTypes
            .AsNoTracking()
            .Where(qt => requestedTypeIds.Contains(qt.Id) && qt.CourseId == course.Id && qt.IsActive)
            .ToDictionaryAsync(qt => qt.Id, cancellationToken);

        if (activeTypesById.Count != requestedTypeIds.Count)
        {
            return (null, "VALIDATION: INVALID_QUESTION_TYPE: Một hoặc nhiều Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
        }

        foreach (var qt in activeTypesById.Values)
        {
            if (PracticeQuestionAuthoringHelper.IsPart4Archetype(qt.ArchetypeCode))
            {
                return (null, "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong cấu trúc Thi thử (MOCK).");
            }
        }

        if (requestedCloIds.Count > 0)
        {
            var activeCloIds = (await context.CourseClos
                .AsNoTracking()
                .Where(c => requestedCloIds.Contains(c.Id) && c.CourseId == course.Id && c.IsActive)
                .Select(c => c.Id)
                .ToListAsync(cancellationToken))
                .ToHashSet();

            if (activeCloIds.Count != requestedCloIds.Count)
            {
                return (null, "VALIDATION: Một hoặc nhiều CLO không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }
        }

        var isEnglishProgram = SpeechCourseLanguage.UsesEnglishStt(course.AcademicProgram?.Code, course.Code);
        var preparedSections = new List<PreparedSection>(orderedSections.Count);
        var totalDuration = 0;
        var totalSlots = 0;
        var easyCount = 0;
        var mediumCount = 0;
        var hardCount = 0;
        var sumPoints = 0m;
        var globalCursor = 1;

        for (var sIdx = 0; sIdx < orderedSections.Count; sIdx++)
        {
            var sec = orderedSections[sIdx];
            totalDuration += sec.DurationMinutes;

            var orderedSlots = sec.Slots!.OrderBy(sl => sl.SlotOrderInSection).ToList();
            var seenSlotOrders = new HashSet<int>();
            var preparedSlots = new List<PreparedSlot>(orderedSlots.Count);

            for (var slIdx = 0; slIdx < orderedSlots.Count; slIdx++)
            {
                var slot = orderedSlots[slIdx];
                if (slot.SlotOrderInSection < 1 || !seenSlotOrders.Add(slot.SlotOrderInSection))
                {
                    return (null, $"VALIDATION: Thứ tự Slot (SlotOrderInSection = {slot.SlotOrderInSection}) trong Phần \"{sec.Title.Trim()}\" phải >= 1 và không trùng lặp.");
                }

                var currentGlobalOrder = globalCursor++;
                var qt = activeTypesById[slot.QuestionTypeId];
                var archetypeCode = qt.ArchetypeCode;

                var diff = (slot.Difficulty ?? string.Empty).Trim().ToLowerInvariant();
                if (diff == QuestionDifficulty.Easy) easyCount++;
                else if (diff == QuestionDifficulty.Medium) mediumCount++;
                else if (diff == QuestionDifficulty.Hard) hardCount++;
                else
                {
                    return (null, "VALIDATION: Độ khó của Slot chỉ chấp nhận 'easy', 'medium' hoặc 'hard'.");
                }

                string? canonicalBloom = null;
                if (!string.IsNullOrWhiteSpace(slot.BloomLevel))
                {
                    canonicalBloom = BloomLevel.All.FirstOrDefault(b =>
                        string.Equals(b, slot.BloomLevel.Trim(), StringComparison.OrdinalIgnoreCase));
                    if (canonicalBloom is null)
                    {
                        return (null, $"VALIDATION: Mức Bloom '{slot.BloomLevel}' không hợp lệ.");
                    }
                }

                if (slot.MaxPoints <= 0m || slot.MaxPoints > 10.00m || !RubricNormalization.HasValidScorePrecision(slot.MaxPoints))
                {
                    return (null, "VALIDATION: Trọng số điểm của mỗi Slot phải > 0, <= 10.00 và tối đa 2 chữ số thập phân.");
                }

                sumPoints += slot.MaxPoints;

                var resolvedGradingMode = string.IsNullOrWhiteSpace(slot.GradingMode)
                    ? QuestionArchetype.GetDefaultGradingMode(archetypeCode, isEnglishProgram, qt.Code)
                    : slot.GradingMode.Trim().ToUpperInvariant();
                if (!SlotGradingMode.IsValid(resolvedGradingMode)
                    || !QuestionArchetype.IsCompatibleWithGradingMode(archetypeCode, resolvedGradingMode))
                {
                    return (null, $"VALIDATION: ARCHETYPE_GRADING_MODE_MISMATCH: Chế độ chấm '{resolvedGradingMode}' không tương thích với kiểu bài '{archetypeCode}' tại vị trí #{currentGlobalOrder}.");
                }

                var requiresVoiceOnly = QuestionArchetype.RequiresVoiceOnly(archetypeCode, resolvedGradingMode);
                var rawInputMode = (slot.InputMode ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(rawInputMode))
                {
                    rawInputMode = !requiresVoiceOnly && slot.TranscriptBufferSeconds.HasValue
                        ? ExamInputMode.VoiceWithTranscriptEdit
                        : ExamInputMode.VoiceOnly;
                }

                string canonicalInputMode;
                if (string.Equals(rawInputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase))
                {
                    if (slot.TranscriptBufferSeconds.HasValue)
                    {
                        return (null, "VALIDATION: Slot ở chế độ VoiceOnly không được cấu hình transcriptBufferSeconds (phải là null).");
                    }

                    canonicalInputMode = ExamInputMode.VoiceOnly;
                }
                else if (string.Equals(rawInputMode, ExamInputMode.VoiceWithTranscriptEdit, StringComparison.OrdinalIgnoreCase))
                {
                    if (requiresVoiceOnly)
                    {
                        return (null, $"VALIDATION: VOICE_ONLY_REQUIRED_FOR_ARCHETYPE: Vị trí #{currentGlobalOrder} ({archetypeCode}/{resolvedGradingMode}) bắt buộc chế độ ghi âm trực tiếp (VoiceOnly).");
                    }

                    if (!slot.TranscriptBufferSeconds.HasValue || slot.TranscriptBufferSeconds.Value is < 10 or > 300)
                    {
                        return (null, "VALIDATION: Slot ở chế độ VoiceWithTranscriptEdit yêu cầu transcriptBufferSeconds từ 10 đến 300 giây.");
                    }

                    canonicalInputMode = ExamInputMode.VoiceWithTranscriptEdit;
                }
                else
                {
                    return (null, "VALIDATION: InputMode chỉ chấp nhận 'VoiceOnly' hoặc 'VoiceWithTranscriptEdit'.");
                }

                if (QuestionArchetype.ForbidsFollowUp(archetypeCode) && (slot.HasFollowUp || slot.MaxFollowUpQuestions != 0))
                {
                    return (null, $"VALIDATION: ARCHETYPE_FOLLOW_UP_FORBIDDEN: Kiểu bài {archetypeCode} tại vị trí #{currentGlobalOrder} không hỗ trợ câu hỏi phụ (bắt buộc hasFollowUp = false, maxFollowUpQuestions = 0).");
                }

                if (!slot.HasFollowUp)
                {
                    if (slot.MaxFollowUpQuestions != 0)
                    {
                        return (null, "VALIDATION: Khi hasFollowUp = false thì maxFollowUpQuestions phải bằng 0.");
                    }
                }
                else if (slot.MaxFollowUpQuestions is < 1 or > 5)
                {
                    return (null, "VALIDATION: Khi hasFollowUp = true thì maxFollowUpQuestions phải từ 1 đến 5.");
                }

                if (slot.MinSubItems < 0 || slot.MaxSubItems < slot.MinSubItems || slot.MaxSubItems > 20)
                {
                    return (null, $"VALIDATION: INVALID_SUB_ITEMS_CORRIDOR: Hành lang số câu hỏi con [{slot.MinSubItems}..{slot.MaxSubItems}] tại vị trí #{currentGlobalOrder} không hợp lệ (0 <= min <= max <= 20).");
                }

                if (slot.MaxAudioPlays.HasValue)
                {
                    if (archetypeCode == QuestionArchetype.TextWriting)
                    {
                        return (null, $"VALIDATION: INVALID_MAX_AUDIO_PLAYS: Kiểu bài '{archetypeCode}' tại vị trí #{currentGlobalOrder} không hỗ trợ giới hạn lượt nghe Audio.");
                    }

                    if (slot.MaxAudioPlays.Value is < 1 or > 5)
                    {
                        return (null, $"VALIDATION: INVALID_MAX_AUDIO_PLAYS: Số lượt nghe Audio tối đa (maxAudioPlays) tại vị trí #{currentGlobalOrder} phải từ 1 đến 5.");
                    }
                }

                if (slot.ItemGroups is { Count: > 0 })
                {
                    var ruleError = SlotPresentationRules.Validate(
                        qt.Code,
                        slot.MinSubItems,
                        slot.MaxSubItems,
                        slot.ItemGroups,
                        null,
                        qt.ArchetypeCode);
                    if (ruleError is not null)
                    {
                        return (null, $"VALIDATION: INVALID_SLOT_PRESENTATION: Vị trí #{currentGlobalOrder}. {ruleError}");
                    }
                }

                preparedSlots.Add(new PreparedSlot(
                    slot,
                    slIdx + 1,
                    currentGlobalOrder,
                    diff,
                    canonicalBloom,
                    canonicalInputMode,
                    resolvedGradingMode));
                totalSlots++;
            }

            preparedSections.Add(new PreparedSection(sec, sIdx + 1, preparedSlots));
        }

        if (totalSlots is < ExamStructureBounds.MockMinTotalQuestions or > ExamStructureBounds.MockMaxTotalQuestions)
        {
            return (null, $"VALIDATION: Tổng số câu hỏi của cấu trúc MOCK phải từ {ExamStructureBounds.MockMinTotalQuestions} đến {ExamStructureBounds.MockMaxTotalQuestions}.");
        }

        if (totalDuration is < ExamStructureBounds.MockMinDurationMinutes or > ExamStructureBounds.MockMaxDurationMinutes)
        {
            return (null, $"VALIDATION: Tổng thời lượng các Phần phải từ {ExamStructureBounds.MockMinDurationMinutes} đến {ExamStructureBounds.MockMaxDurationMinutes} phút.");
        }

        var roundedSum = Math.Round(sumPoints, 2, MidpointRounding.AwayFromZero);
        if (roundedSum != 10.00m)
        {
            return (null, $"UNPROCESSABLE: BLUEPRINT_POINTS_SUM_INVALID: Tổng trọng số điểm toàn đề MOCK hiện tại là {roundedSum:0.00}, bắt buộc phải bằng chính xác 10.00 điểm.");
        }

        var requirements = preparedSections.SelectMany(section => section.Slots)
            .Select(s => new MockQuestionBank.Requirement(activeTypesById[s.Input.QuestionTypeId],
                s.CanonicalDifficulty, s.Input.MinSubItems, s.Input.MaxSubItems)).ToList();
        var shortage = await MockQuestionBank.ValidateAsync(context, course, requirements, cancellationToken);
        if (shortage != null) return (null, shortage);

        return (new PreparedBlueprint(
            preparedSections,
            totalSlots,
            totalDuration,
            easyCount,
            mediumCount,
            hardCount,
            requestedCloIds.ToList()), null);
    }

    public static (List<ExamStructureSection> Sections, List<ExamStructureSlot> Slots) BuildEntities(
        Guid structureId,
        PreparedBlueprint plan)
    {
        var sections = new List<ExamStructureSection>(plan.Sections.Count);
        var slots = new List<ExamStructureSlot>(plan.TotalSlots);

        foreach (var secPlan in plan.Sections)
        {
            var secEntity = new ExamStructureSection
            {
                Id = Guid.NewGuid(),
                StructureId = structureId,
                OrderIndex = secPlan.OrderIndex,
                Title = secPlan.Input.Title.Trim(),
                Description = string.IsNullOrWhiteSpace(secPlan.Input.Description) ? null : secPlan.Input.Description.Trim(),
                DurationMinutes = secPlan.Input.DurationMinutes,
                HasStrictSlotTimers = false,
                AllowSlotCarryOver = false
            };
            sections.Add(secEntity);

            foreach (var slPlan in secPlan.Slots)
            {
                var slIn = slPlan.Input;
                var slotEntity = new ExamStructureSlot
                {
                    Id = Guid.NewGuid(),
                    SectionId = secEntity.Id,
                    StructureId = structureId,
                    SlotOrderInSection = slPlan.SlotOrderInSection,
                    GlobalOrderIndex = slPlan.GlobalOrderIndex,
                    QuestionTypeId = slIn.QuestionTypeId,
                    CloId = slIn.CloId.HasValue && slIn.CloId.Value != Guid.Empty ? slIn.CloId.Value : null,
                    Difficulty = slPlan.CanonicalDifficulty,
                    BloomLevel = slPlan.CanonicalBloom,
                    MaxPoints = Math.Round(slIn.MaxPoints, 2, MidpointRounding.AwayFromZero),
                    InputMode = slPlan.CanonicalInputMode,
                    TranscriptBufferSeconds = slPlan.CanonicalInputMode == ExamInputMode.VoiceOnly ? null : slIn.TranscriptBufferSeconds,
                    HasFollowUp = slIn.HasFollowUp,
                    MaxFollowUpQuestions = slIn.HasFollowUp ? slIn.MaxFollowUpQuestions : 0,
                    DurationSeconds = null,
                    PrepSeconds = null,
                    ItemGroupsJson = SlotPresentationRules.Serialize(slIn.ItemGroups is { Count: > 0 } ? slIn.ItemGroups : null),
                    MinSubItems = slIn.MinSubItems,
                    MaxSubItems = slIn.MaxSubItems,
                    GradingMode = slPlan.ResolvedGradingMode,
                    MaxAudioPlays = slIn.MaxAudioPlays,
                    MaxReRecordings = 1,
                    AllowRecordingPlayback = true,
                    AllowNotepad = slIn.AllowNotepad,
                    KeepStimulusVisible = slIn.KeepStimulusVisible
                };
                slots.Add(slotEntity);
            }
        }

        return (sections, slots);
    }

    public static async Task<Dictionary<Guid, List<MockStructureSectionDto>>> LoadSectionsMapAsync(
        IApplicationDbContext context,
        IReadOnlyCollection<Guid> structureIds,
        CancellationToken cancellationToken)
    {
        if (structureIds.Count == 0)
        {
            return new Dictionary<Guid, List<MockStructureSectionDto>>();
        }

        var sections = await context.ExamStructureSections
            .AsNoTracking()
            .Where(s => structureIds.Contains(s.StructureId))
            .OrderBy(s => s.OrderIndex)
            .ToListAsync(cancellationToken);

        if (sections.Count == 0)
        {
            return new Dictionary<Guid, List<MockStructureSectionDto>>();
        }

        var slots = await context.ExamStructureSlots
            .AsNoTracking()
            .Include(sl => sl.QuestionType)
            .Include(sl => sl.Clo)
            .Where(sl => structureIds.Contains(sl.StructureId))
            .OrderBy(sl => sl.GlobalOrderIndex)
            .ToListAsync(cancellationToken);

        var slotsBySectionId = slots
            .GroupBy(sl => sl.SectionId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(sl => sl.SlotOrderInSection)
                    .Select(sl => new MockStructureSlotDto(
                        sl.Id,
                        sl.SectionId,
                        sl.SlotOrderInSection,
                        sl.GlobalOrderIndex,
                        sl.QuestionTypeId,
                        sl.QuestionType?.Code,
                        sl.QuestionType?.Name ?? string.Empty,
                        sl.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard,
                        sl.CloId,
                        sl.Clo?.CloCode,
                        sl.Difficulty,
                        sl.BloomLevel,
                        sl.MaxPoints,
                        sl.InputMode,
                        sl.TranscriptBufferSeconds,
                        sl.HasFollowUp,
                        sl.MaxFollowUpQuestions,
                        sl.MinSubItems,
                        sl.MaxSubItems,
                        sl.MaxAudioPlays,
                        sl.AllowNotepad,
                        sl.KeepStimulusVisible,
                        sl.GradingMode,
                        SlotPresentationRules.ReadGroups(sl.ItemGroupsJson)))
                    .ToList());

        return sections
            .GroupBy(sec => sec.StructureId)
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(sec => sec.OrderIndex)
                    .Select(sec => new MockStructureSectionDto(
                        sec.Id,
                        sec.OrderIndex,
                        sec.Title,
                        sec.Description,
                        sec.DurationMinutes,
                        slotsBySectionId.GetValueOrDefault(sec.Id) ?? []))
                    .ToList());
    }
}
