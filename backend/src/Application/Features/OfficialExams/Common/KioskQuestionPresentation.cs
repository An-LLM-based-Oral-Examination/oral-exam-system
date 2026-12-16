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
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static string? ForTicket(string? json, string? typeCode, string? archetype, int itemCount)
    {
        if (typeCode is "AUDIO_QA" or "READ_ALOUD_CLOZE" || archetype == QuestionArchetype.OralClozeReadAloud)
            return null;

        var roleplay = typeCode == "AI_ROLEPLAY" || archetype == QuestionArchetype.AiRoleplay;
        if (!roleplay && typeCode is not ("READING_MULTI_ORAL" or "LISTENING_SPEAKING" or "CUE_CARD_MULTI"))
            return json; // Other types retain their existing contract, including Writing constraints.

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
        var format = typeCode == "READING_MULTI_ORAL" && data.TextFormat == "dialogue" ? "dialogue" : null;
        if (groups is null && format is null) return null;
        return JsonSerializer.Serialize(new Config(new Presentation(1, groups, format, null, null, null)), Options);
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
