using System.Text.Json;
using FluentAssertions;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class KioskQuestionPresentationTests
{
    private const string Source = """
        {"transcript":"PRIVATE", "presentation":{"version":1,"textFormat":"dialogue",
          "groups":[{"label":"Listening","count":3,"expectedAnswer":"PRIVATE"},
                    {"label":"Reading and Listening","count":2}],
          "studentRole":"Customer","examinerRole":"Assistant","cues":["Ask about cost"],
          "scoringNotes":"PRIVATE"}}
        """;

    [Fact]
    public void Listening_PublishesOnlyValidGroups()
    {
        var result = KioskQuestionPresentation.ForTicket(Source, "LISTENING_SPEAKING", QuestionArchetype.StimulusMultiOral, 5);
        result.Should().NotBeNull().And.NotContain("PRIVATE").And.NotContain("dialogue").And.NotContain("Customer");
        using var doc = JsonDocument.Parse(result!);
        var groups = doc.RootElement.GetProperty("presentation").GetProperty("groups");
        groups.GetArrayLength().Should().Be(2);
        groups[1].GetProperty("count").GetInt32().Should().Be(2);
        KioskQuestionPresentation.ForTicket(Source, "LISTENING_SPEAKING", null, 4).Should().BeNull();
    }

    [Fact]
    public void Roleplay_TicketAndPromptSharePublicRolesAndCues()
    {
        var ticket = KioskQuestionPresentation.ForTicket(Source, "AI_ROLEPLAY", QuestionArchetype.AiRoleplay, 0);
        var prompt = KioskQuestionPresentation.RoleplayContext(Source);
        foreach (var value in new[] { ticket, prompt })
        {
            value.Should().Contain("Assistant").And.Contain("Customer").And.Contain("Ask about cost")
                .And.NotContain("PRIVATE").And.NotContain("Listening");
        }
    }

    [Fact]
    public void Reading_SupportsVisibleDialogue_WithoutChangingExistingPrivateOrWritingRules()
    {
        KioskQuestionPresentation.ForTicket(Source, "READING_MULTI_ORAL", null, 3)
            .Should().Contain("dialogue").And.NotContain("PRIVATE");
        KioskQuestionPresentation.ForTicket(Source, "AUDIO_QA", null, 2).Should().BeNull();
        KioskQuestionPresentation.ForTicket(Source, "READ_ALOUD_CLOZE", null, 0).Should().BeNull();
        KioskQuestionPresentation.ForTicket("{}", "ENGLISH_WRITING", QuestionArchetype.TextWriting, 0).Should().Be("{}");
        KioskQuestionPresentation.ForTicket("{", "AI_ROLEPLAY", null, 0).Should().BeNull();
        KioskQuestionPresentation.RoleplayContext("{}").Should().BeEmpty();
    }
}
