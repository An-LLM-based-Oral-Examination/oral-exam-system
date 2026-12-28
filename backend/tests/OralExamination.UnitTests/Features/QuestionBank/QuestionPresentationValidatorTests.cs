using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.QuestionBank;

public sealed class QuestionPresentationValidatorTests
{
    [Theory]
    [InlineData("[1:h____]", "hello", true)]
    [InlineData("[2:h____]", "hello", false)]
    [InlineData("[1:h____] [2:bad]", "hello", false)]
    [InlineData("[1:h____]", "world", false)]
    [InlineData("[1:h___]", "hello", false)]
    [InlineData("[1:h____] [2:a_]", "hello", false)]
    public void Cloze_ChecksAllMarkersAndAnswers(string content, string answer, bool valid)
    {
        var q = new ExamQuestion { Content = content, Items = [new() { OrderIndex = 1,
            InternalWeight = 1, PromptText = "hello", ExpectedAnswer = answer }] };
        var type = new CourseQuestionType { ArchetypeCode = QuestionArchetype.OralClozeReadAloud };
        (QuestionPresentationValidator.Check(q, type, true) == null).Should().Be(valid);
    }

    [Fact]
    public void Roleplay_DraftCanOmitExaminerButCannotContainInvalidCues()
    {
        var type = new CourseQuestionType { ArchetypeCode = QuestionArchetype.AiRoleplay };
        var q = new ExamQuestion { AuthoringConfigJson = """{"presentation":{"version":1,"studentRole":"Guest"}}""" };
        QuestionPresentationValidator.Check(q, type, false).Should().BeNull();
        QuestionPresentationValidator.Check(q, type, true).Should().NotBeNull();
        q.AuthoringConfigJson = """{"presentation":{"version":1,"cues":[" "]}}""";
        QuestionPresentationValidator.Check(q, type, false).Should().NotBeNull();
    }

    [Fact]
    public async Task MustMatchOneWholeSlotWithinSelectedStructure()
    {
        using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var course = new Course { Code = "PEN401", Name = "English" };
        var type = new CourseQuestionType { Course = course, Name = "Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral };
        var structure = new ExamStructure { Course = course, Name = "Reading", TotalQuestions = 2, MediumCount = 2, StructureKind = ExamStructureKind.Official };
        var section = new ExamStructureSection { Structure = structure, Title = "Read", DurationMinutes = 30 };
        ExamStructureSlot Slot(int index, string label, decimal weight) => new()
        {
            Structure = structure, Section = section, SlotOrderInSection = index, MaxPoints = 5, QuestionType = type, GlobalOrderIndex = index, MinSubItems = 1, MaxSubItems = 1,
            ItemGroupsJson = System.Text.Json.JsonSerializer.Serialize(new[] { new { code = "A", label, count = 1, weight } })
        };
        db.AddRange(Slot(1, "A", 1), Slot(2, "B", 2));
        await db.SaveChangesAsync();
        var row = new ExamQuestionItem { OrderIndex = 1, InternalWeight = 2, PromptText = "Why?" };
        var q = new ExamQuestion { CourseId = course.Id, StructureId = structure.Id, QuestionTypeId = type.Id,
            Difficulty = QuestionDifficulty.Medium, Items = [row],
            AuthoringConfigJson = """{"presentation":{"version":1,"groups":[{"label":"B","count":1}]}}""" };
        Task<Dictionary<Guid, string>> Validate(bool complete) =>
            QuestionPresentationValidator.CheckAsync(db, [q], complete, default);
        (await Validate(true)).Should().BeEmpty();
        row.InternalWeight = 1;
        (await Validate(true)).Should().ContainKey(q.Id);
        (await Validate(false)).Should().ContainKey(q.Id);
        q.Items.Clear();
        (await Validate(false)).Should().BeEmpty();
        (await Validate(true)).Should().ContainKey(q.Id);
        q.Items.Add(row);
        row.OrderIndex = 2;
        q.StructureId = null;
        (await Validate(false)).Should().ContainKey(q.Id);
    }
}
