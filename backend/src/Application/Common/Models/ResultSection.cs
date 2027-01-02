using System.Text.Json;

namespace OralExamination.Application.Common.Models;

public sealed record ResultSectionInput(string Title, int QuestionCount);

// Snapshot by main-question position. A class shift shares positions, not question IDs.
public sealed record ResultSection(Guid Id, int Order, string Title)
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public decimal? MaxPoints { get; init; }

    public const string Invalid = "Mỗi phần cần có tên và số câu dương. Tổng số câu của các phần phải bằng số câu chính của bài.";

    public static bool TryCreate(IReadOnlyList<ResultSectionInput>? parts, int count, out string? json)
    {
        json = null;
        if (parts is not { Count: > 0 }) return true;
        if (parts.Any(p => p is null || string.IsNullOrWhiteSpace(p.Title) || p.Title.Length > 200 || p.QuestionCount <= 0)
            || parts.Sum(p => (long)p.QuestionCount) != count) return false;

        if (parts.Count > 1)
            json = JsonSerializer.Serialize(parts.Select((p, i) =>
                Enumerable.Repeat(new ResultSection(Guid.NewGuid(), i + 1, p.Title.Trim()), p.QuestionCount))
                .SelectMany(slots => slots));
        return true;
    }

    public static ResultSection[] Read(string? json) =>
        json is null ? [] : JsonSerializer.Deserialize<ResultSection[]>(json) ?? [];

    public static Dictionary<Guid, ResultSection> Map(ResultSection[] slots, IEnumerable<Guid>? ids) =>
        slots.Length == 0 || ids is null ? new() : ids.Zip(slots).ToDictionary(x => x.First, x => x.Second);
}
