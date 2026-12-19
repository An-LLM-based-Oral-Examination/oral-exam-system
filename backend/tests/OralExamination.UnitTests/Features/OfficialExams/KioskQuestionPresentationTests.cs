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
    public void FollowUpContext_SeparatesStudentCuesFromExaminerSpeech_OnlyForRoleplay()
    {
        var prompt = KioskQuestionPresentation.WithRoleplayContext("Repair", QuestionArchetype.AiRoleplay, Source);
        prompt.Should().StartWith("Repair").And.Contain("Assistant").And.Contain("Customer")
            .And.Contain("speak as examinerRole to studentRole").And.Contain("candidate's tasks")
            .And.NotContain("PRIVATE");
        KioskQuestionPresentation.WithRoleplayContext("Read", "READING_MULTI_ORAL", Source)
            .Should().Be("Read");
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
        KioskQuestionPresentation.ForTicket("{}", "ENGLISH_WRITING", QuestionArchetype.TextWriting, 0).Should().BeNull();
        KioskQuestionPresentation.ForTicket("{", "AI_ROLEPLAY", null, 0).Should().BeNull();
        KioskQuestionPresentation.RoleplayContext("{}").Should().BeEmpty();
    }

    [Theory]
    [InlineData("ENGLISH_WRITING", null, """{"minWords":150,"maxWords":300,"modelAnswer":"SECRET_MODEL","secretNotes":"PRIVATE","rubricOverride":{"total":10}}""", 150, 300)]
    [InlineData("WRITING_ESSAY_CUSTOM", QuestionArchetype.TextWriting, """{"min_words":100,"max_words":250,"transcript":"PRIVATE","rubricOverride":"HIDDEN"}""", 100, 250)]
    [InlineData("WRITING_SUMMARY_CUSTOM", QuestionArchetype.TextWriting, """{"wordLimits":{"min":120,"max":280},"secretNotes":"PRIVATE","modelAnswer":"HIDDEN"}""", 120, 280)]
    public void TextWriting_WhitelistsWordLimitsOnly_AndStripsSecretKeys(
        string typeCode,
        string? archetype,
        string authoringJson,
        int expectedMinWords,
        int expectedMaxWords)
    {
        var result = KioskQuestionPresentation.ForTicket(authoringJson, typeCode, archetype, 0);

        result.Should().NotBeNull()
            .And.NotContain("SECRET_MODEL")
            .And.NotContain("PRIVATE")
            .And.NotContain("HIDDEN")
            .And.NotContain("modelAnswer")
            .And.NotContain("secretNotes")
            .And.NotContain("rubricOverride")
            .And.NotContain("transcript");

        using var doc = JsonDocument.Parse(result!);
        var props = doc.RootElement.EnumerateObject().Select(p => p.Name).ToArray();
        props.Should().BeEquivalentTo(["minWords", "maxWords"]);
        doc.RootElement.GetProperty("minWords").GetInt32().Should().Be(expectedMinWords);
        doc.RootElement.GetProperty("maxWords").GetInt32().Should().Be(expectedMaxWords);
    }

    [Fact]
    public void TextWriting_WithoutValidWordLimitKeys_ReturnsNull()
    {
        const string noLimits = """{"modelAnswer":"SECRET","secretNotes":"PRIVATE","rubricOverride":{"weight":1.0}}""";
        KioskQuestionPresentation.ForTicket(noLimits, "ENGLISH_WRITING", QuestionArchetype.TextWriting, 0).Should().BeNull();
        KioskQuestionPresentation.ForTicket(noLimits, "CUSTOM_WRITING_V2", QuestionArchetype.TextWriting, 0).Should().BeNull();
    }

    [Theory]
    [InlineData("ORAL_PART1", QuestionArchetype.OralStandard)]
    [InlineData("CUSTOM_ORAL_STANDARD", QuestionArchetype.OralStandard)]
    [InlineData("ORAL_REPRODUCTION", QuestionArchetype.OralReproduction)]
    [InlineData("CUSTOM_REPRODUCTION_TYPE", QuestionArchetype.OralReproduction)]
    [InlineData("CUSTOM_AUDIO_PROMPT", QuestionArchetype.AudioPromptOral)]
    [InlineData("CUSTOM_CLOZE_TYPE", QuestionArchetype.OralClozeReadAloud)]
    [InlineData("UNKNOWN_CUSTOM_CODE", null)]
    public void NonWhitelistedArchetypes_ReturnNull_RegardlessOfArbitraryJson(string typeCode, string? archetype)
    {
        const string arbitraryJson = """
            {"minWords":50,"maxWords":200,"transcript":"PRIVATE","modelAnswer":"SECRET","secretNotes":"HIDDEN",
             "presentation":{"version":1,"textFormat":"dialogue","groups":[{"label":"Part 1","count":2}]}}
            """;

        KioskQuestionPresentation.ForTicket(arbitraryJson, typeCode, archetype, 2).Should().BeNull();
    }
}
