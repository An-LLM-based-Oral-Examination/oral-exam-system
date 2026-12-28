using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.QuestionBank;

public sealed class BatchApproveBandDescriptorTests
{
    [Fact]
    public async Task Approval_PreservesNormalizedBandsOnTheirOwnCriteria_AndAllowsOmissions()
    {
        using var db = CreateDb();
        var (course, head, clo) = await SeedAsync(db);
        var question = Item(clo, """[{"band":" B2 ","descriptor":" Clear "},{"band":"B1","descriptor":"Fair"}]""");
        var result = await new BatchApproveQuestionsCommandHandler(db).Handle(
            new(course, head, [question, Item(clo, null) with { Title = "Second" }]), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        db.ChangeTracker.Clear();
        var questions = await db.PracticeQuestions.Include(q => q.Rubric).ThenInclude(r => r!.Criteria)
            .OrderBy(q => q.Title).ToListAsync();
        questions.Should().HaveCount(2);
        var criteria = questions[0].Rubric!.Criteria.OrderBy(c => c.OrderIndex).ToList();
        criteria[0].BandDescriptorsJson.Should().Be("""[{"band":"B2","descriptor":"Clear"},{"band":"B1","descriptor":"Fair"}]""");
        criteria[1].BandDescriptorsJson.Should().BeNull();
        questions[1].Rubric!.Criteria.Should().OnlyContain(c => c.BandDescriptorsJson == null);
    }

    [Fact]
    public async Task Validation_CollectsAllInvalidRowsAndCriteria_WithoutStagingAnyWrites()
    {
        using var db = CreateDb();
        var (course, head, clo) = await SeedAsync(db);
        var duplicate = """[{"band":"B1","descriptor":"Fair"},{"band":" b1 ","descriptor":"Different"}]""";
        var invalid = Item(clo, duplicate, "not-json") with { Title = "" };
        var result = await new BatchApproveQuestionsCommandHandler(db).Handle(
            new(course, head, [Item(clo, null), invalid, Item(clo, "[null]"), null!]), default);

        result.Error.Should().StartWith("INVARIANT:").And.Contain("(Title)")
            .And.Contain("index [1], Rubric.Criteria[0].BandDescriptorsJson")
            .And.Contain("index [1], Rubric.Criteria[1].BandDescriptorsJson")
            .And.Contain("index [2], Rubric.Criteria[0].BandDescriptorsJson")
            .And.Contain("index [3]");
        db.ChangeTracker.HasChanges().Should().BeFalse();
        (await db.PracticeQuestions.AnyAsync()).Should().BeFalse();
        (await db.Rubrics.AnyAsync()).Should().BeFalse();
    }

    private static ApprovedQuestionItemDto Item(Guid clo, string? first, string? second = null) =>
        new("First", "Describe the process.", "medium", "Understand", "practice", "manual",
            "Describe the steps in sequence and justify each decision.", [], false, null,
            new("Assessment", null, 10, [
                new("Accuracy", 5, 0.5m, "", "", 1, first),
                new("Clarity", 5, 0.5m, "Apply", "", 2, second)
            ]), CloId: clo);

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static async Task<(Guid Course, Guid Head, Guid Clo)> SeedAsync(OralExamDbContext db)
    {
        var head = new User { Role = UserRole.DepartmentHead, FullName = "Head", Email = "head@example.test" };
        var course = new Course { DepartmentHeadUserId = head.Id, Code = "PRN231", Name = "Development" };
        var clo = new CourseClo { CourseId = course.Id, CloCode = "CLO1", Description = "Process" };
        db.AddRange(head, course, clo);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return (course.Id, head.Id, clo.Id);
    }
}
