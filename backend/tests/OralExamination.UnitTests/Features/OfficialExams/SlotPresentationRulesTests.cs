using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class SlotPresentationRulesTests
{
    [Theory]
    [InlineData("TEXT_ONLY")]
    [InlineData("AUDIO_ONLY")]
    [InlineData("AUDIO_AND_TEXT")]
    public void ConversationModeRoundTripsAndOnlyAffectsRoleplay(string responseMode)
    {
        var rules = new RoleplayRules(0, 5, responseMode);
        Assert.Null(SlotPresentationRules.Validate("CUSTOM", 0, 0, null, rules, "AI_ROLEPLAY"));
        Assert.NotNull(SlotPresentationRules.Validate("CUSTOM", 0, 0, null, rules, "ORAL_STANDARD"));
        var slot = new ExamStructureSlot
        {
            QuestionType = new CourseQuestionType { ArchetypeCode = "AI_ROLEPLAY" },
            HasFollowUp = true,
            MaxFollowUpQuestions = 2,
            RoleplayRulesJson = SlotPresentationRules.Serialize(rules)
        };
        var item = new ExamSetQuestion { StructureSlot = slot };
        var config = OfficialExamHandedOverSetResolver.ResolveSlotConfig(item);
        Assert.Equal(responseMode, config.RoleplayResponseMode);
        Assert.Equal(int.MaxValue, config.MaxFollowUpQuestions);
        slot.QuestionType.ArchetypeCode = "ORAL_STANDARD";
        Assert.Equal(2, OfficialExamHandedOverSetResolver.ResolveSlotConfig(item).MaxFollowUpQuestions);
        slot.QuestionType.ArchetypeCode = "AI_ROLEPLAY";
        slot.RoleplayRulesJson = """{"minCues":0,"maxCues":5}""";
        config = OfficialExamHandedOverSetResolver.ResolveSlotConfig(item);
        Assert.Null(config.RoleplayResponseMode);
        Assert.Equal(2, config.MaxFollowUpQuestions);
        Assert.NotNull(SlotPresentationRules.Validate("AI_ROLEPLAY", 0, 0, null, new(0, 5, "UNKNOWN")));
    }

    private static readonly ItemGroupRule[] Groups = [new("LISTEN","Listening",3,1),new("BOTH","Reading and Listening",2,2)];

    [Fact]
    public void BlueprintRequiresConsistentGroupCountsAndWeights()
    {
        Assert.Null(SlotPresentationRules.Validate("LISTENING_SPEAKING",5,5,Groups,null));
        Assert.NotNull(SlotPresentationRules.Validate("LISTENING_SPEAKING",4,4,Groups,null));
        Assert.NotNull(SlotPresentationRules.Validate("LISTENING_SPEAKING",6,6,[Groups[0],Groups[0]],null));
        Assert.NotNull(SlotPresentationRules.Validate("LISTENING_SPEAKING",5,5,[Groups[0], Groups[1] with {Weight=0}],null));
        Assert.NotNull(SlotPresentationRules.Validate("AI_ROLEPLAY",5,5,Groups,null));
        Assert.NotNull(SlotPresentationRules.Validate("AI_ROLEPLAY",0,0,null,new(5,2)));
    }

    [Fact]
    public void PaperAndKioskUseBlueprintOrderAndWeights()
    {
        var slot = new ExamStructureSlot { ItemGroupsJson = SlotPresentationRules.Serialize(Groups) };
        const string config = """
        {"presentation":{"version":1,"groups":[{"label":"Listening","count":3},{"label":"Reading and Listening","count":2}]}}
        """;
        var items = Enumerable.Range(1,5).Select(i => new ExamQuestionItem {OrderIndex=i,InternalWeight=i>3?2:1}).ToList();
        Assert.Null(SlotPresentationRules.CheckQuestion(slot,config,items.AsEnumerable().Reverse()));
        Assert.Contains("Reading and Listening",KioskQuestionPresentation.ForTicket(config,"LISTENING_SPEAKING",null,5));
        Assert.NotNull(SlotPresentationRules.CheckQuestion(slot,null,items));
        Assert.NotNull(SlotPresentationRules.CheckQuestion(slot,config.Replace("Listening","Other"),items));
        items[3].InternalWeight=1;
        Assert.NotNull(SlotPresentationRules.CheckQuestion(slot,config,items));
    }

    [Fact]
    public void LegacyAndRequiredRoleplayHaveDifferentRequirements()
    {
        var slot = new ExamStructureSlot();
        Assert.Null(SlotPresentationRules.CheckQuestion(slot,null,[]));
        slot.RoleplayRulesJson = SlotPresentationRules.Serialize(new RoleplayRules(1,2));
        const string card = """
        {"presentation":{"version":1,"studentRole":"Customer","examinerRole":"Assistant","cues":["Ask for price"]}}
        """;
        Assert.Null(SlotPresentationRules.CheckQuestion(slot,card,[]));
        Assert.NotNull(SlotPresentationRules.CheckQuestion(slot,card.Replace("Customer",""),[]));
        Assert.NotNull(SlotPresentationRules.CheckQuestion(slot,card.Replace("Ask for price",""),[]));
    }
}
