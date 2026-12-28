using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>Only the public portion of a paper's authoring metadata may reach a student.</summary>
public static class KioskQuestionPresentation
{
    internal sealed record Group(string Label, int Count);
    internal sealed record Presentation(
        int Version, Group[]? Groups, string? TextFormat, string? StudentRole, string? ExaminerRole, string[]? Cues);
    internal sealed record Config(Presentation? Presentation);
    internal sealed record WritingConfig(int? MinWords, int? MaxWords);

    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static string? ForTicket(string? json, string? typeCode, string? archetype, int itemCount)
    {
        var normalizedType = typeCode?.Trim().ToUpperInvariant();
        var normalizedArchetype = archetype?.Trim().ToUpperInvariant();

        if (normalizedType is "AUDIO_QA" or "READ_ALOUD_CLOZE"
            || normalizedArchetype is QuestionArchetype.AudioPromptOral or QuestionArchetype.OralClozeReadAloud)
            return null;

        var writing = normalizedType == "ENGLISH_WRITING" || normalizedArchetype == QuestionArchetype.TextWriting;
        if (writing)
            return SanitizeWritingConfig(json);

        var roleplay = normalizedType == "AI_ROLEPLAY" || normalizedArchetype == QuestionArchetype.AiRoleplay;
        var multiOral = normalizedType is "READING_MULTI_ORAL" or "LISTENING_SPEAKING" or "CUE_CARD_MULTI"
            || normalizedArchetype == QuestionArchetype.StimulusMultiOral;
        if (!roleplay && !multiOral)
            return null;

        var data = Read(json);
        if (data is null) return null;
        if (roleplay)
        {
            var card = data with { Groups = null, TextFormat = null };
            return JsonSerializer.Serialize(new Config(card), Options);
        }

        var groups = data.Groups;
        if (groups is null || groups.Any(g => g is null || string.IsNullOrWhiteSpace(g.Label) || g.Count < 1)
            || groups.Sum(g => (long)g.Count) != itemCount)
            groups = null;
        var supportsDialogueFormat = normalizedType == "READING_MULTI_ORAL"
            || (normalizedArchetype == QuestionArchetype.StimulusMultiOral
                && normalizedType is not ("LISTENING_SPEAKING" or "CUE_CARD_MULTI"));
        var format = supportsDialogueFormat && data.TextFormat == "dialogue" ? "dialogue" : null;
        if (groups is null && format is null) return null;
        return JsonSerializer.Serialize(new Config(new Presentation(1, groups, format, null, null, null)), Options);
    }

    internal static string? ReviewConfig(OralExamination.Domain.Entities.ExamQuestion? question,
        OralExamination.Domain.Entities.ExamStructureSlot? slot, string? archetype)
    {
        if (question is null) return null;
        var count = question.Items.Count;
        var config = ForTicket(question.AuthoringConfigJson, question.QuestionType?.Code, archetype, count);
        if (archetype != QuestionArchetype.StimulusMultiOral) return config;
        var groups = SlotPresentationRules.ReadGroups(slot?.ItemGroupsJson);
        if (groups is not { Count: > 0 } || groups.Any(g => g.Count <= 0 || string.IsNullOrWhiteSpace(g.Label))
            || groups.Sum(g => (long)g.Count) != count) return config;
        return JsonSerializer.Serialize(new Config(new Presentation(1,
            groups.Select(g => new Group(g.Label, g.Count)).ToArray(), null, null, null, null)), Options);
    }

    private static string? SanitizeWritingConfig(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;

            int? minWords = TryReadWordLimit(doc.RootElement, "minWords", "min_words");
            int? maxWords = TryReadWordLimit(doc.RootElement, "maxWords", "max_words");

            if (TryGetPropertyIgnoreCase(doc.RootElement, "wordLimits", out var wordLimitsEl)
                || TryGetPropertyIgnoreCase(doc.RootElement, "wordLimit", out wordLimitsEl))
            {
                if (wordLimitsEl.ValueKind == JsonValueKind.Object)
                {
                    minWords ??= TryReadWordLimit(wordLimitsEl, "minWords", "min_words", "min");
                    maxWords ??= TryReadWordLimit(wordLimitsEl, "maxWords", "max_words", "max");
                }
                else
                {
                    maxWords ??= TryReadPositiveInt(wordLimitsEl);
                }
            }

            if (minWords is null && maxWords is null) return null;
            return JsonSerializer.Serialize(new WritingConfig(minWords, maxWords), Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static int? TryReadWordLimit(JsonElement obj, params string[] keys)
    {
        foreach (var key in keys)
        {
            if (TryGetPropertyIgnoreCase(obj, key, out var value))
            {
                var parsed = TryReadPositiveInt(value);
                if (parsed.HasValue) return parsed;
            }
        }

        return null;
    }

    private static bool TryGetPropertyIgnoreCase(JsonElement obj, string targetName, out JsonElement value)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, targetName, StringComparison.OrdinalIgnoreCase))
            {
                value = prop.Value;
                return true;
            }
        }

        value = default;
        return false;
    }

    private static int? TryReadPositiveInt(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Number && element.TryGetInt32(out var num) && num > 0)
            return num;

        if (element.ValueKind == JsonValueKind.String
            && int.TryParse(element.GetString()?.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
            && parsed > 0)
        {
            return parsed;
        }

        return null;
    }

    // The live handler can reuse the worker's generated prompt. Both need the same speaker perspective.
    public static string WithRoleplayContext(string content, string? archetype, string? json)
    {
        if (!string.Equals(archetype, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase))
            return content;

        return content + RoleplayContext(json) +
            "\nFor FollowUpPrompt only, speak as examinerRole to studentRole. " +
            "The scenario describes the candidate. The cues are the candidate's tasks, not your lines. " +
            "In your reply, 'I' refers to examinerRole and 'you' to the candidate. " +
            "Respond to the candidate's last turn with one short natural question in the scenario language. " +
            "Ask about something the candidate can answer. Never ask the candidate to provide your service, " +
            "swap roles, give feedback, reveal the sample answer or repeat a previous question.";
    }

    private static bool TryParseIntElement(JsonElement element, out int value)
    {
        if (element.ValueKind == JsonValueKind.Number && element.TryGetInt32(out value))
            return true;

        if (element.ValueKind == JsonValueKind.String
            && int.TryParse(element.GetString()?.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
            return true;

        value = 0;
        return false;
    }

    public static int? TryReadPrepSeconds(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;

            if (!TryGetPropertyIgnoreCase(doc.RootElement, "prepSeconds", out var value)
                && !TryGetPropertyIgnoreCase(doc.RootElement, "prep_seconds", out value))
            {
                return null;
            }

            if (value.ValueKind == JsonValueKind.Null) return null;
            return TryParseIntElement(value, out var parsed) && parsed >= 0 ? parsed : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static int? ResolveEffectivePrepSeconds(
        int? slotPrepSeconds,
        string? questionAuthoringConfigJson,
        int? slotDurationSeconds)
    {
        var raw = TryReadPrepSeconds(questionAuthoringConfigJson) ?? slotPrepSeconds;
        if (!raw.HasValue) return null;

        var maxAllowed = slotDurationSeconds.HasValue
            ? Math.Max(0, Math.Min(600, slotDurationSeconds.Value - 15))
            : 600;
        return Math.Clamp(raw.Value, 0, maxAllowed);
    }

    public static string? ValidateAuthoringPrepSeconds(
        string? json,
        int? slotDurationSeconds,
        int slotGlobalOrderIndex,
        bool isTextWriting)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;

            if (!TryGetPropertyIgnoreCase(doc.RootElement, "prepSeconds", out var value)
                && !TryGetPropertyIgnoreCase(doc.RootElement, "prep_seconds", out value))
            {
                return null;
            }

            if (value.ValueKind == JsonValueKind.Null) return null;
            if (!TryParseIntElement(value, out var parsed) || parsed < 0 || parsed > 600)
            {
                return $"UNPROCESSABLE:INVALID_PREP_SECONDS: Vị trí #{slotGlobalOrderIndex}: Thời gian đọc đề / chuẩn bị phải là số nguyên từ 0 đến 600 giây.";
            }

            if (isTextWriting && parsed > 0)
            {
                return $"UNPROCESSABLE:INVALID_PREP_SECONDS: Vị trí #{slotGlobalOrderIndex}: Bài viết văn bản không hỗ trợ thời gian chuẩn bị riêng.";
            }

            if (slotDurationSeconds.HasValue && parsed > slotDurationSeconds.Value - 15)
            {
                return $"UNPROCESSABLE:INVALID_PREP_SECONDS: Vị trí #{slotGlobalOrderIndex}: Thời gian đọc đề / chuẩn bị ({parsed}s) phải nhỏ hơn tổng thời lượng vị trí ({slotDurationSeconds.Value}s) ít nhất 15 giây để đảm bảo thời gian trả lời.";
            }

            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static string RoleplayGradingRoles(string? json)
    {
        var card = Read(json);
        return card is null ? string.Empty : "\n" + JsonSerializer.Serialize(new { card.StudentRole, card.ExaminerRole }, Options);
    }

    public static string RoleplayContext(string? json)
    {
        var card = Read(json);
        if (card is null) return string.Empty;
        var roles = new { card.StudentRole, card.ExaminerRole, card.Cues };
        return "\nRole card (the AI plays examinerRole, the candidate plays studentRole): " +
            JsonSerializer.Serialize(roles, Options);
    }

    internal static Presentation? Read(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var card = JsonSerializer.Deserialize<Config>(json, Options)?.Presentation;
            return card?.Version == 1 ? card : null;
        }
        catch (JsonException)
        {
            // Existing papers may not have structured presentation data.
            return null;
        }
    }
}
