using System;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.DTOs;
using Xunit;

namespace OralExamination.UnitTests;

public class ResultSectionTests
{
    [Fact]
    public void MapsPerStudentByAssignmentAndKeepsFollowUpWithParent()
    {
        Assert.True(ResultSection.TryCreate([new("A", 1), new("B", 2)], 3, out var json));
        var slots = ResultSection.Read(json);
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var c = Guid.NewGuid();
        Assert.Equal("A", ResultSection.Map(slots, [a, b, c])[a].Title);
        Assert.Equal("B", ResultSection.Map(slots, [b, a, c])[a].Title);
        Assert.Equal(slots[1].Id, slots[2].Id);
        var main = new MockExamQuestionScoreDto(b, 2, "", "", "", "", null, 0, null, null, [], AnswerId: Guid.NewGuid());
        var follow = main with { IsFollowUp = true, ParentAnswerId = main.AnswerId, AnswerId = Guid.NewGuid(), OrderIndex = 4 };
        var rows = MockExamQuestionScoreDto.WithSections([follow, main], json);
        Assert.Equal(2, rows[0].SectionOrderIndex);
        Assert.Equal(slots[1].Id, rows[0].SectionId);
    }

    [Fact]
    public void RejectsInvalidCountsAndOmitsFlatLayouts()
    {
        Assert.False(ResultSection.TryCreate([new("A", 1), new("B", 1)], 3, out _));
        Assert.False(ResultSection.TryCreate([new("A", 0), new("B", 2)], 2, out _));
        Assert.True(ResultSection.TryCreate([new("A", 2)], 2, out var json));
        Assert.Null(json);
        Assert.Empty(ResultSection.Read(null));
    }

    [Fact]
    public void GradingModelIdentity_HandlesTruncatedOrInvalidJsonGracefully()
    {
        Assert.Equal(
            "gemini-fallback",
            OralExamination.Infrastructure.Services.GradingModelIdentity.Read("{truncated", "modelVersion", "gemini-fallback"));
        Assert.Equal(
            "UNAVAILABLE",
            OralExamination.Infrastructure.Services.GradingModelIdentity.Read("", "modelVersion", null));
    }
}
