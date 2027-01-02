using System.Text.Json;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using System.Text.RegularExpressions;
using OralExamination.Application.Features.QuestionBank;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record ItemGroupRule(
    string Code,
    string Label,
    int Count,
    decimal Weight,
    int? PassageCount = null,
    int? MissingEndingScorePercent = null,
    int? FullCreditAccuracyThreshold = null,
    bool AutoApproveClearMatches = false);
public sealed record RoleplayRules(int MinCues, int MaxCues, string? ResponseMode = null)
{
    public static bool IsConversationMode(string? value) =>
        value is "TEXT_ONLY" or "AUDIO_ONLY" or "AUDIO_AND_TEXT";
}

public static class SlotPresentationRules
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static IReadOnlyList<ItemGroupRule>? ReadGroups(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            var deserialized = JsonSerializer.Deserialize<ItemGroupRule[]>(json, Options);
            return deserialized?.Where(g => g is not null).ToArray() ?? Array.Empty<ItemGroupRule>();
        }
        catch (JsonException)
        {
            return Array.Empty<ItemGroupRule>();
        }
    }

    public static RoleplayRules? ReadRoleplay(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<RoleplayRules>(json, Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static string? Serialize(object? value) =>
        value is null ? null : JsonSerializer.Serialize(value, Options);

    public static string? CheckQuestion(ExamStructureSlot slot, string? json, IEnumerable<ExamQuestionItem> items, string? content = null)
    {
        var groups = ReadGroups(slot.ItemGroupsJson);
        var roles = ReadRoleplay(slot.RoleplayRulesJson);
        if (groups is not { Count: > 0 } && roles is null) return null;
        var card = KioskQuestionPresentation.Read(json);
        var error = $"UNPROCESSABLE: SLOT_PRESENTATION_MISMATCH: Vị trí #{slot.GlobalOrderIndex}. ";
        if (groups is { Count: > 0 })
        {
            if (groups[0].PassageCount is int passages)
            {
                var rows = items.OrderBy(i => i.OrderIndex).ToArray();
                var parts = Regex.Split(content?.Trim() ?? "", @"\r?\n[ \t]*\r?\n");
                var blanks = ReadClozeHints(content);
                if (parts.Length != passages || parts.Any(p => ReadClozeHints(p).Count == 0) ||
                    rows.Length != groups[0].Count || blanks.Count != rows.Length)
                    return error + "Số đoạn hoặc số chỗ khuyết không khớp khung đề.";
                for (int n = 0; n < rows.Length; n++)
                {
                    var word = rows[n].PromptText.Trim();
                    var (ordinal, hint) = blanks[n];
                    var prefix = hint.TrimEnd('_');
                    if (ordinal != n + 1 || rows[n].OrderIndex != ordinal || rows[n].InternalWeight != groups[0].Weight ||
                        !Regex.IsMatch(word, @"^[A-Za-z'-]+$") ||
                        !string.Equals(word, rows[n].ExpectedAnswer?.Trim(), StringComparison.OrdinalIgnoreCase) ||
                        !word.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || word.Length != hint.Length ||
                        !string.IsNullOrWhiteSpace(rows[n].PromptTtsAudioKey))
                        return error + $"Kiểm tra từ khuyết thứ {n + 1}.";
                }
                return null;
            }
            var expected = groups.Select(g => new KioskQuestionPresentation.Group(g.Label, g.Count));
            if (card?.Groups is null || !card.Groups.SequenceEqual(expected))
                return error + "Nhóm câu hỏi và số câu phải khớp khung đề.";
            var sorted = items.OrderBy(i => i.OrderIndex).ToList();
            var index = 0;
            foreach (var group in groups)
            {
                for (var n = 0; n < group.Count; n++, index++)
                {
                    if (index >= sorted.Count || sorted[index].OrderIndex != index + 1
                        || sorted[index].InternalWeight != group.Weight)
                        return error + $"Kiểm tra thứ tự và trọng số câu {index + 1} trong nhóm {group.Label}.";
                }
            }
            if (index != sorted.Count) return error + "Thừa câu hỏi con.";
        }
        if (roles != null)
        {
            if (string.IsNullOrWhiteSpace(card?.StudentRole) || card.StudentRole.Length > 150
                || string.IsNullOrWhiteSpace(card.ExaminerRole) || card.ExaminerRole.Length > 150)
                return error + "Cần điền cả hai vai, tối đa 150 ký tự mỗi vai.";
            var cues = card.Cues ?? [];
            if (cues.Length < roles.MinCues || cues.Length > roles.MaxCues
                || cues.Any(c => string.IsNullOrWhiteSpace(c) || c.Length > 300))
                return error + $"Cần {roles.MinCues}–{roles.MaxCues} gợi ý có nội dung, tối đa 300 ký tự mỗi gợi ý.";
        }
        return null;
    }

    public static IReadOnlyList<(int Index, string Hint)> ReadClozeHints(string? content) =>
        Regex.Matches(content ?? "", @"\[([1-9][0-9]?):([A-Za-z'-]*_+)\]")
            .Select(m => (int.Parse(m.Groups[1].Value), m.Groups[2].Value)).ToArray();

    public static string? Validate(string? typeCode, int minSubItems, int maxSubItems,
        IReadOnlyList<ItemGroupRule>? groups, RoleplayRules? roleplayRules, string? archetypeCode = null)
    {
        var code = typeCode?.Trim().ToUpperInvariant();
        var archetype = archetypeCode?.Trim().ToUpperInvariant();
        if (roleplayRules is not null)
        {
            if (code != "AI_ROLEPLAY" && archetype != QuestionArchetype.AiRoleplay)
                return "Chỉ bài đóng vai mới được cấu hình số gợi ý hội thoại.";
            if (roleplayRules.ResponseMode is { } responseMode &&
                (!RoleplayRules.IsConversationMode(responseMode) ||
                 (!string.IsNullOrEmpty(archetype) && archetype != QuestionArchetype.AiRoleplay)))
                return "Chế độ phản hồi không hợp lệ cho bài đóng vai.";
            if (roleplayRules.MinCues < 0 || roleplayRules.MaxCues > 10 || roleplayRules.MinCues > roleplayRules.MaxCues)
                return "Số gợi ý phải nằm trong khoảng 0 đến 10 và tối thiểu không được vượt tối đa.";
        }

        if (groups is not { Count: > 0 }) return null;
        if (groups.Any(g => g?.PassageCount != null))
        {
            var isValidBase = (code == "READ_ALOUD_CLOZE" || archetype == QuestionArchetype.OralClozeReadAloud)
                && groups.Count == 1 && groups[0] is { Code: "CLOZE", PassageCount: > 0, Weight: 1 }
                && !string.IsNullOrWhiteSpace(groups[0].Label) && groups[0].Label.Length <= 100
                && groups[0].PassageCount <= groups[0].Count && groups[0].Count == minSubItems
                && minSubItems == maxSubItems && maxSubItems <= QuestionAuthoringV4Validator.MaxSubItemsPerQuestion;
            if (!isValidBase)
            {
                return "Số đoạn phải từ 1 đến tổng số từ, tối đa 20 từ.";
            }

            if (groups[0].MissingEndingScorePercent is not (null or 0 or 25 or 50 or 75))
            {
                return "Tỷ lệ điểm khi thiếu âm cuối (-s/-es/-ed) chỉ chấp nhận 0%, 25%, 50% hoặc 75%.";
            }

            if (groups[0].FullCreditAccuracyThreshold is not (null or 60 or 70 or 80))
            {
                return "Ngưỡng phát âm rõ để đạt điểm tối đa chỉ chấp nhận 60, 70 hoặc 80.";
            }

            return null;
        }
        if (code is not ("READING_MULTI_ORAL" or "LISTENING_SPEAKING" or "CUE_CARD_MULTI")
            && archetype != QuestionArchetype.StimulusMultiOral)
            return "Loại bài này không hỗ trợ nhóm câu hỏi con.";
        if (minSubItems != maxSubItems || maxSubItems > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion)
            return "Bài chia nhóm phải có số câu con cố định, tối đa 20 câu.";

        var codes = new HashSet<string>(StringComparer.Ordinal);
        var labels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var remaining = maxSubItems;
        foreach (var group in groups)
        {
            if (group is null || string.IsNullOrWhiteSpace(group.Code)
                || !Regex.IsMatch(group.Code, @"\A[A-Z][A-Z0-9_]{0,39}\z") || !codes.Add(group.Code))
                return "Mã nhóm phải duy nhất, bắt đầu bằng chữ in hoa và gồm tối đa 40 chữ in hoa, số hoặc dấu gạch dưới.";
            if (string.IsNullOrWhiteSpace(group.Label) || group.Label.Length > 100
                || group.Label != group.Label.Trim() || !labels.Add(group.Label))
                return "Tên nhóm phải có nội dung, không trùng nhau và dài tối đa 100 ký tự.";
            if (group.Count < 1 || group.Count > remaining)
                return "Mỗi nhóm cần ít nhất một câu và tổng số câu phải khớp với vị trí trong khung.";
            if (group.Weight is <= 0 or > 100 || decimal.Round(group.Weight, 2) != group.Weight)
                return "Trọng số mỗi câu phải lớn hơn 0, tối đa 100 và có tối đa hai chữ số thập phân.";
            remaining -= group.Count;
        }
        return remaining == 0 ? null : "Tổng số câu trong các nhóm phải khớp với vị trí trong khung.";
    }
}
