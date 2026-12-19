using OralExamination.Application.Features.OfficialExams.Common;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class WordReadingPolicyTests
{
    [Theory]
    [InlineData("customs", 1, "Customs!", 10)]
    [InlineData("customs", 1, "One, CUSTOMS.", 10)]
    [InlineData("customs", 1, "1. Um... customs", 10)]
    [InlineData("customs", 1, "uh, customs, customs", 10)]
    [InlineData("customs", 1, "custom", 0)]
    [InlineData("customs", 1, "customer", 0)]
    [InlineData("customs", 1, "customs officer", 0)]
    [InlineData("customs", 1, "I work at customs", 0)]
    [InlineData("customs", 1, "customs, customer", 0)]
    [InlineData("customs", 1, "two customs", 0)]
    [InlineData("nature", 1, "Nature is the best choice because the lakes are a natural miracle.", 0)]
    [InlineData("weather", 2, "Two weather", 10)]
    [InlineData("weather", 2, "weather weather WEATHER", 10)]
    [InlineData("respect", 21, "twenty-one respect", 10)]
    [InlineData("respect", 110, "110 respect", 10)]
    [InlineData("don't", 3, "Don’t", 10)]
    [InlineData("one", 1, "one", 10)]
    public void GradesOnlyTheRequestedWord(string word, int order, string transcript, int expected)
    {
        Assert.Equal((decimal)expected, WordReadingPolicy.Evaluate(word, order, transcript, 0.92m).ContentScore);
    }

    [Theory]
    [InlineData("a respect")]
    [InlineData("to respect")]
    [InlineData("too respect")]
    public void AmbiguousPrefixIsNotAnAutomaticZeroOrPass(string text)
    {
        Assert.Null(WordReadingPolicy.Evaluate("respect", 2, text, 0.92m).ContentScore);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("...")]
    [InlineData("Um, uh")]
    public void NoReliableTranscriptNeedsReview(string? text)
    {
        Assert.Null(WordReadingPolicy.Evaluate("customs", 1, text, null).ContentScore);
        Assert.Null(WordReadingPolicy.Evaluate("customs", 1, "customer", 0.4m).ContentScore);
        Assert.Null(WordReadingPolicy.Evaluate("customs", 1, "customs", 0.4m).ContentScore);
    }
}
