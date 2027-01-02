using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.MockExams.Common;

// One entry per main slot, in the same order as ResultSection.Read.
public sealed record TimedMockSlot(Guid Id, int Order, string Title, int SectionMinutes, decimal? MaxPoints = null);

public static class MockSectionClock
{
    private static TimedMockSlot[] Read(MockExamSession session)
    {
        var json = session.ResultSectionsJson;
        if (json is null || !json.Contains("\"SectionMinutes\"", StringComparison.Ordinal)) return [];
        return JsonSerializer.Deserialize<TimedMockSlot[]>(json) ?? [];
    }

    public static List<OralMockPart>? OralParts(MockExamSession session)
    {
        var slots = Read(session);
        return slots.Length == 0 ? null : slots.GroupBy(s => s.Id)
            .Select(g => new OralMockPart(g.First().Title, g.Count(), g.First().SectionMinutes)).ToList();
    }

    public static int[] Minutes(MockExamSession session) =>
        Read(session).DistinctBy(s => s.Id).Select(s => s.SectionMinutes).ToArray();

    public static int DurationMinutes(MockExamSession session) =>
        Read(session).DistinctBy(x => x.Id).Sum(x => x.SectionMinutes);

    public static void Attach(MockExamSession session, List<MockExamSectionDto>? sections)
    {
        if (sections is null) return;
        var remaining = DurationMinutes(session) * 60;
        if (remaining == 0) return;
        var durations = Read(session).DistinctBy(x => x.Id).ToDictionary(x => x.Id, x => x.SectionMinutes);
        for (var i = 0; i < sections.Count; i++)
        {
            var minutes = durations[sections[i].SectionId];
            remaining -= minutes * 60;
            sections[i] = sections[i] with { DurationMinutes = minutes, EndsAtRemainingSeconds = remaining };
        }
    }

    public static string? Validate(MockExamSession session, MockExamAnswer answer, DateTime receivedAt, bool autoSave)
    {
        var slots = Read(session);
        if (slots.Length == 0) return null;
        if (answer.OrderIndex < 1 || answer.OrderIndex > slots.Length)
            return "CONFLICT: Không xác định được phần thi của câu hỏi.";
        var part = slots[answer.OrderIndex - 1];
        if (slots.DistinctBy(x => x.Id).Take(session.ClosedPartCount ?? 0).Any(x => x.Id == part.Id))
            return "CONFLICT: Phần thi đã được chốt.";
        var after = slots.DistinctBy(x => x.Id).Where(x => x.Order > part.Order).Sum(x => x.SectionMinutes);
        var end = session.ExpiresAt.AddMinutes(-after);
        if (receivedAt < end.AddMinutes(-part.SectionMinutes))
            return "CONFLICT: Phần thi này chưa bắt đầu.";
        if (receivedAt < end) return null;
        // Allow one final upload of a draft (including a re-recording) during transport grace.
        // The locked write rechecks AnsweredAt to prevent repeated post-deadline edits.
        if (autoSave && receivedAt < end.AddSeconds(10)
            && (answer.Status == "pending" || (answer.Status == "answered" && answer.AnsweredAt < end)))
            return null;
        return "CONFLICT: Phần thi này đã hết giờ.";
    }
}
