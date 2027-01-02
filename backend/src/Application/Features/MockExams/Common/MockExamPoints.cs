using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.MockExams.Common;

public static class MockExamPoints
{
    public static decimal Earned(decimal score, decimal max) =>
        Math.Round(Math.Clamp(score, 0m, 10m) * max / 10m, 2, MidpointRounding.AwayFromZero);

    // Old sessions have no point snapshot. Preserve their original average.
    public static decimal Total(string? json, int count, IEnumerable<(int Order, decimal Score)> answers)
    {
        if (count <= 0) return 0m;
        var slots = ResultSection.Read(json);
        var weighted = slots.Length == count && slots.All(x => x.MaxPoints > 0)
            && slots.Sum(x => x.MaxPoints) == 10m;
        var total = weighted
            ? answers.Sum(x => Earned(x.Score, slots.ElementAtOrDefault(x.Order - 1)?.MaxPoints ?? 0m))
            : Math.Round(answers.Sum(x => x.Score) / count, 2, MidpointRounding.AwayFromZero);
        return Math.Clamp(total, 0m, 10m);
    }
}
