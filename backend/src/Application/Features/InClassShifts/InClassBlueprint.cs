using OralExamination.Application.Features.InClassShifts.DTOs;
using System.Text.Json;

namespace OralExamination.Application.Features.InClassShifts;

public sealed record ClassSlot(Guid Id, int Order, string Title, int SectionMinutes,
    Guid QuestionTypeId);

internal static class InClassBlueprint
{
    public const string Invalid = "Khung kiểm tra phải khớp loại câu, số bài và tổng thời gian của ca.";

    public static ClassSlot[] BuildOral(IReadOnlyList<ClassPart> parts, int count, int minutes)
    {
        if (parts.Count is < 1 or > 10 ||
            parts.Any(p => p == null || p.QuestionCount is null or < 1 or > 10 || p.QuestionTypeIds is not { Count: 0 }) ||
            parts.Sum(p => p.QuestionCount) != count || parts.Sum(p => (long)p.Minutes) != minutes)
            return [];
        // Oral pools select by CLO or course, so these slots have no question type.
        return Build(parts.Select(p => p with { QuestionTypeIds = new Guid[p.QuestionCount!.Value] }).ToArray());
    }

    public static ClassSlot[] Build(IReadOnlyList<ClassPart>? parts)
    {
        if (parts == null || parts.Count is < 1 or > 10 ||
            parts.Any(p => p == null || string.IsNullOrWhiteSpace(p.Title) || p.Title.Length > 120 ||
                p.Minutes is < 1 or > 60 || p.QuestionTypeIds == null || p.QuestionTypeIds.Count is < 1 or > 10)
            || parts.Sum(p => p.Minutes) > 60 || parts.Sum(p => p.QuestionTypeIds.Count) > 10) return [];
        return parts.SelectMany((p, index) =>
        {
            var id = Guid.NewGuid();
            return p.QuestionTypeIds.Select(type => new ClassSlot(id, index + 1, p.Title.Trim(), p.Minutes, type));
        }).ToArray();
    }

    public static ClassPart[] Parts(string? json) => Read(json).GroupBy(s => s.Id)
        .Select(g => new ClassPart(g.First().Title, g.First().SectionMinutes, g.Where(s => s.QuestionTypeId != Guid.Empty).Select(s => s.QuestionTypeId).ToArray(),
            g.First().QuestionTypeId == Guid.Empty ? g.Count() : null)).ToArray();

    public static ClassSlot[] Read(string? json) =>
        json?.Contains("\"SectionMinutes\":", StringComparison.Ordinal) == true
            ? JsonSerializer.Deserialize<ClassSlot[]>(json) ?? [] : [];

    public static bool Matches(ClassSlot[] slots, ValidatedQuestionTypesPlan? plan, int minutes) =>
        slots.Length > 0 && plan != null &&
        slots.DistinctBy(s => s.Id).Sum(s => s.SectionMinutes) == minutes &&
        slots.Length == plan.OrderedAllocations.Sum(a => a.QuestionCount) &&
        plan.OrderedAllocations.All(a => slots.Count(s => s.QuestionTypeId == a.QuestionType.Id) == a.QuestionCount);

    public static void Attach(string? json, List<InClassAssignedQuestionDto> questions)
    {
        var slots = Read(json);
        for (var i = 0; i < slots.Length && i < questions.Count; i++)
        {
            var slot = slots[i];
            var start = slots.Take(i).Where(s => s.Id != slot.Id).DistinctBy(s => s.Id).Sum(s => s.SectionMinutes);
            questions[i] = questions[i] with { PartTitle = slot.Title, PartOrder = slot.Order,
                StartSeconds = start * 60, EndSeconds = (start + slot.SectionMinutes) * 60 };
        }
    }

    public static List<Guid> Order(ClassSlot[] slots, List<Guid> selected, List<PoolCandidateQuestion> pool)
    {
        if (slots.Length == 0) return selected;
        var byId = pool.ToDictionary(q => q.Id);
        var groups = selected.GroupBy(id => byId[id].QuestionTypeId!.Value)
            .ToDictionary(g => g.Key, g => new Queue<Guid>(g));
        var result = new List<Guid>();
        foreach (var slot in slots)
        {
            if (!groups.TryGetValue(slot.QuestionTypeId, out var queue) || !queue.TryDequeue(out var id)) return [];
            result.Add(id);
        }
        return result;
    }

    public static int[] Minutes(string? json) =>
        Read(json).DistinctBy(s => s.Id).Select(s => s.SectionMinutes).ToArray();

    public static bool Allows(ClassSlot[] slots, int index, double elapsed)
    {
        if (slots.Length == 0) return true;
        if (index < 0 || index >= slots.Length) return false;
        var slot = slots[index];
        var start = slots.Take(index).Where(s => s.Id != slot.Id).DistinctBy(s => s.Id).Sum(s => s.SectionMinutes) * 60;
        return elapsed >= start && elapsed < start + slot.SectionMinutes * 60 + 10;
    }
}
