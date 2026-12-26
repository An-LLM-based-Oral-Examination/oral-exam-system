using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class ExamSetStructureValidator
{
    public static Result Validate(
        ExamStructure? structure,
        IReadOnlyCollection<string> questionBloomLevels,
        bool enforceExactTotal = true,
        bool enforceBloomDistribution = true)
    {
        if (structure is null)
        {
            return Result.Success();
        }

        var count = questionBloomLevels.Count;
        if (structure.TotalQuestions > 0)
        {
            if (enforceExactTotal && count != structure.TotalQuestions)
            {
                return Result.Failure(
                    $"UNPROCESSABLE: Tổng số câu hỏi trong bộ đề ({count}) phải khớp chính xác với cấu trúc đề ({structure.TotalQuestions} câu).");
            }

            if (!enforceExactTotal && count > structure.TotalQuestions)
            {
                return Result.Failure(
                    $"UNPROCESSABLE: Tổng số câu hỏi trong bộ đề ({count}) không được vượt quá cấu trúc đề ({structure.TotalQuestions} câu).");
            }
        }

        if (!enforceBloomDistribution)
        {
            return Result.Success();
        }

        var rawBloom = structure.BloomDistribution?.Trim();
        if (string.IsNullOrWhiteSpace(rawBloom) || rawBloom == "{}")
        {
            return Result.Success();
        }

        Dictionary<string, int>? parsedMap;
        try
        {
            parsedMap = JsonSerializer.Deserialize<Dictionary<string, int>>(rawBloom);
        }
        catch (JsonException)
        {
            return Result.Failure("UNPROCESSABLE: Phân bổ Bloom của cấu trúc đề không hợp lệ.");
        }

        if (parsedMap is null)
        {
            return Result.Failure("UNPROCESSABLE: Phân bổ Bloom của cấu trúc đề không hợp lệ.");
        }

        var requiredByLevel = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in parsedMap)
        {
            var level = kv.Key?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(level))
            {
                continue;
            }

            if (kv.Value < 0)
            {
                return Result.Failure("UNPROCESSABLE: Phân bổ Bloom của cấu trúc đề không hợp lệ.");
            }

            requiredByLevel[level] = requiredByLevel.GetValueOrDefault(level) + kv.Value;
        }

        var configuredTotal = requiredByLevel.Values.Where(v => v > 0).Sum();
        if (configuredTotal == 0)
        {
            return Result.Success();
        }

        var actualByLevel = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var bloom in questionBloomLevels)
        {
            var normalized = bloom?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(normalized))
            {
                continue;
            }

            actualByLevel[normalized] = actualByLevel.GetValueOrDefault(normalized) + 1;
        }

        foreach (var (level, required) in requiredByLevel)
        {
            if (required <= 0)
            {
                continue;
            }

            var actual = actualByLevel.GetValueOrDefault(level, 0);
            var exactBloomMatchRequired = structure.TotalQuestions > 0 && configuredTotal == structure.TotalQuestions;
            if (actual < required || (exactBloomMatchRequired && actual != required))
            {
                return Result.Failure(
                    $"UNPROCESSABLE: Số lượng câu hỏi mức Bloom '{level}' ({actual}) không khớp cấu trúc đề (yêu cầu {required} câu).");
            }
        }

        return Result.Success();
    }

    public static bool IsUnconfiguredLegacyClozeSlot(ExamStructureSlot slot) =>
        slot.MinSubItems == 0
        && slot.MaxSubItems == 0
        && string.IsNullOrWhiteSpace(slot.ItemGroupsJson)
        && (string.Equals(slot.QuestionType?.ArchetypeCode, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase)
            || string.Equals(slot.QuestionType?.Code, "READ_ALOUD_CLOZE", StringComparison.OrdinalIgnoreCase));

    public static Result ValidateSlotCompatibility(
        ExamStructureSlot slot,
        int itemCount,
        string? audioObjectKey,
        IReadOnlyList<string?> itemTtsKeys)
    {
        var effectiveMaxSubItems = IsUnconfiguredLegacyClozeSlot(slot)
            ? QuestionAuthoringV4Validator.MaxSubItemsPerQuestion
            : slot.MaxSubItems;
        if (itemCount < slot.MinSubItems || itemCount > effectiveMaxSubItems)
        {
            return Result.Failure(
                $"UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE: Câu hỏi ở vị trí #{slot.GlobalOrderIndex} có {itemCount} câu hỏi con, ngoài hành lang cho phép [{slot.MinSubItems}..{effectiveMaxSubItems}] của Slot.");
        }

        if (string.Equals(slot.QuestionType?.Code, "AUDIO_QA", StringComparison.OrdinalIgnoreCase)
            || string.Equals(slot.QuestionType?.ArchetypeCode, QuestionArchetype.AudioPromptOral, StringComparison.OrdinalIgnoreCase))
        {
            if (itemCount == 0 || itemTtsKeys.Count != itemCount
                || itemTtsKeys.Any(string.IsNullOrWhiteSpace)
                || itemTtsKeys.Distinct(StringComparer.Ordinal).Count() != itemCount)
            {
                return Result.Failure(
                    $"UNPROCESSABLE:QUESTION_ITEM_AUDIO_REQUIRED: Vị trí #{slot.GlobalOrderIndex} yêu cầu tệp âm thanh riêng cho mỗi câu con.");
            }

            return Result.Success();
        }

        var requiresAudio = slot.MaxAudioPlays.HasValue
            || string.Equals(slot.QuestionType?.Code, "LISTENING_SPEAKING", StringComparison.OrdinalIgnoreCase);
        if (requiresAudio && string.IsNullOrWhiteSpace(audioObjectKey))
        {
            var reason = slot.MaxAudioPlays.HasValue
                ? $"Slot giới hạn lượt nghe Audio (maxAudioPlays={slot.MaxAudioPlays.Value})"
                : string.Equals(slot.QuestionType?.Code, "LISTENING_SPEAKING", StringComparison.OrdinalIgnoreCase)
                    ? "Slot thuộc loại bài nghe LISTENING_SPEAKING"
                    : "Slot thuộc kiểu bài nghe Audio ngữ liệu (AUDIO_PROMPT_ORAL)";
            return Result.Failure(
                $"UNPROCESSABLE:QUESTION_AUDIO_REQUIRED_FOR_SLOT: Vị trí #{slot.GlobalOrderIndex} yêu cầu tệp âm thanh ngữ liệu (audioObjectKey) vì {reason}.");
        }

        return Result.Success();
    }
}
