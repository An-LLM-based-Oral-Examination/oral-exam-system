using OralExamination.Application.Common;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class WebClozeTests
{
    [Theory]
    [InlineData("books", 10)]
    [InlineData("book", 5)]
    [InlineData("desk", 0)]
    public async Task GradesEachRecordedWordIndependently(string speech, int points)
    {
        var result = await WebCloze.GradeAsync(new PracticeQuestion(),
            new PracticeQuestionItem { ExpectedAnswer = "books", OrderIndex = 2 },
            speech, "VOICE", new byte[300], "ENT001", null, null, default);
        Assert.Equal(points, result.Score);
        Assert.True(result.Review);
    }

    [Fact]
    public void MasksExpectedWordsAndRejectsNonAudio()
    {
        var masked = WebCloze.Mask(QuestionArchetype.OralClozeReadAloud,
            [new PracticeStudentQuestionItemDto(System.Guid.NewGuid(), 1, "secret", 1)]);
        Assert.DoesNotContain("secret", masked.Single().PromptText);
        Assert.False(WebCloze.Valid(new byte[300]));
        Assert.False(WebCloze.Valid(null));
    }
}
