using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.QuestionBank.Handlers;

public sealed class MutateQuestionCommandHandlerTests
{
    private static OralExamDbContext CreateContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static async Task<(User Lecturer, User Head, Course Course, PracticeQuestion Question)> SeedAsync(
        OralExamDbContext context, string status = ApprovalStatus.Draft)
    {
        var lecturer = new User { Id = Guid.NewGuid(), Role = UserRole.Lecturer,
            Email = $"lecturer-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Lecturer", IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Role = UserRole.DepartmentHead,
            Email = $"head-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Head", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "CSD201", Name = "Data Structures",
            Credits = 3, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1",
            Description = "Understand data structures", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id,
            Name = "Original", TotalMaxScore = 10m, IsActive = true };
        rubric.Criteria.Add(new RubricCriterion { CriterionName = "A", MaxScore = 5m,
            Weight = 0.5m, BloomLevel = BloomLevel.Understand, OrderIndex = 1 });
        rubric.Criteria.Add(new RubricCriterion { CriterionName = "B", MaxScore = 5m,
            Weight = 0.5m, BloomLevel = BloomLevel.Apply, OrderIndex = 2 });
        var question = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id,
            Rubric = rubric, Title = "Original", Content = "Original content",
            SampleAnswer = new string('A', 60), SubmittedBy = lecturer.Id,
            ApprovalStatus = status, IsActive = status == ApprovalStatus.Approved };
        context.Users.AddRange(lecturer, head);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseLecturers.Add(new CourseLecturer { CourseId = course.Id,
            LecturerUserId = lecturer.Id, AssignedByUserId = head.Id });
        context.PracticeQuestions.Add(question);
        await context.SaveChangesAsync();
        return (lecturer, head, course, question);
    }

    private static UpdateQuestionDraftDto Draft(decimal secondScore = 6m, Guid? cloId = null) => new(
        "Updated title", "Updated content", new string('B', 60),
        ["Dependency Injection"], QuestionDifficulty.Medium, BloomLevel.Apply,
        new RubricDraftDto("Updated rubric", null, 10m,
        [new RubricCriterionDraftDto("Criterion 1", 10m - secondScore, 0.4m, BloomLevel.Understand, "A"),
         new RubricCriterionDraftDto("Criterion 2", secondScore, 0.6m, BloomLevel.Apply, "B")]),
        cloId);

    [Fact]
    public async Task LecturerUpdatesOwnDraft_WithNewTenPointRubric()
    {
        await using var context = CreateContext();
        var (lecturer, _, _, question) = await SeedAsync(context);
        var oldRubricId = question.RubricId;

        var result = await new MutateQuestionCommandHandler(context).Handle(
            new MutateQuestionCommand(question.Id, lecturer.Id, lecturer.Role,
                QuestionMutationKind.Update, Draft(cloId: question.CloId)), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        question.Title.Should().Be("Updated title");
        question.IsActive.Should().BeFalse();
        question.ApprovalStatus.Should().Be(ApprovalStatus.Draft);
        question.RubricId.Should().NotBe(oldRubricId);
        question.Rubric.Criteria.Sum(c => c.MaxScore).Should().Be(10m);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SavingRevision_ReturnsToDraftAndPreservesReviewNotes(bool isExam)
    {
        await using var context = CreateContext();
        var (lecturer, _, course, question) = await SeedAsync(context, ApprovalStatus.NeedsRevision);
        const string reviewNotes = "Clarify the assessment criteria";
        question.ReviewNotes = reviewNotes;
        var questionId = question.Id;
        ExamQuestion? exam = null;
        if (isExam)
        {
            exam = new ExamQuestion
            {
                Id = Guid.NewGuid(), CourseId = course.Id, CloId = question.CloId, Rubric = question.Rubric,
                QuestionType = new CourseQuestionType { CourseId = course.Id, Name = "Oral", CreatedBy = course.DepartmentHeadUserId!.Value },
                Title = question.Title, Content = question.Content, SampleAnswer = question.SampleAnswer,
                SubmittedBy = lecturer.Id, ApprovalStatus = ApprovalStatus.NeedsRevision,
                ReviewNotes = reviewNotes, IsActive = false
            };
            context.ExamQuestions.Add(exam);
            questionId = exam.Id;
        }
        await context.SaveChangesAsync();

        var result = await new MutateQuestionCommandHandler(context).Handle(
            new MutateQuestionCommand(questionId, lecturer.Id, lecturer.Role,
                QuestionMutationKind.Update, Draft(cloId: question.CloId)), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        (exam?.ApprovalStatus ?? question.ApprovalStatus).Should().Be(ApprovalStatus.Draft);
        (exam?.ReviewNotes ?? question.ReviewNotes).Should().Be(reviewNotes);
        (exam?.IsActive ?? question.IsActive).Should().BeFalse();
        (exam?.Title ?? question.Title).Should().Be("Updated title");
        context.QuestionReviewRequests.Should().BeEmpty();
    }

    [Fact]
    public async Task InvalidRubricAndOtherLecturer_CannotChangeDraft()
    {
        await using var context = CreateContext();
        var (lecturer, _, _, question) = await SeedAsync(context);
        var handler = new MutateQuestionCommandHandler(context);
        var badRubric = await handler.Handle(new MutateQuestionCommand(question.Id, lecturer.Id,
            lecturer.Role, QuestionMutationKind.Update, Draft(5.5m) with
            { Rubric = Draft().Rubric! with { Criteria = [new RubricCriterionDraftDto("Only", 9m, 1m, BloomLevel.Apply, "invalid")] } }),
            CancellationToken.None);
        var otherLecturer = await handler.Handle(new MutateQuestionCommand(question.Id, Guid.NewGuid(),
            UserRole.Lecturer, QuestionMutationKind.SoftDelete), CancellationToken.None);

        badRubric.IsSuccess.Should().BeFalse();
        otherLecturer.IsSuccess.Should().BeFalse();
        question.IsDeleted.Should().BeFalse();
        question.Title.Should().Be("Original");
    }

    [Fact]
    public async Task SoftDeleteHidesUnusedDraft_AndCannotDeleteApprovedQuestion()
    {
        await using var context = CreateContext();
        var (lecturer, _, _, question) = await SeedAsync(context);
        var handler = new MutateQuestionCommandHandler(context);

        var removed = await handler.Handle(new MutateQuestionCommand(question.Id, lecturer.Id,
            lecturer.Role, QuestionMutationKind.SoftDelete), CancellationToken.None);
        var replay = await handler.Handle(new MutateQuestionCommand(question.Id, lecturer.Id,
            lecturer.Role, QuestionMutationKind.SoftDelete), CancellationToken.None);

        removed.IsSuccess.Should().BeTrue();
        question.IsDeleted.Should().BeTrue();
        question.IsActive.Should().BeFalse();
        replay.IsSuccess.Should().BeFalse();
        replay.Error.Should().StartWith("NOT_FOUND:");
        var detail = await new GetQuestionByIdQueryHandler(context).Handle(
            new GetQuestionByIdQuery(question.Id, lecturer.Id, lecturer.Role), CancellationToken.None);
        detail.IsSuccess.Should().BeFalse();
    }

    [Fact]
    public async Task OnlyCourseHeadCanToggleApprovedQuestion()
    {
        await using var context = CreateContext();
        var (lecturer, head, _, question) = await SeedAsync(context, ApprovalStatus.Approved);
        var handler = new MutateQuestionCommandHandler(context);

        var denied = await handler.Handle(new MutateQuestionCommand(question.Id, lecturer.Id,
            lecturer.Role, QuestionMutationKind.SetActive, Active: false), CancellationToken.None);
        var allowed = await handler.Handle(new MutateQuestionCommand(question.Id, head.Id,
            head.Role, QuestionMutationKind.SetActive, Active: false), CancellationToken.None);
        var delete = await handler.Handle(new MutateQuestionCommand(question.Id, head.Id,
            head.Role, QuestionMutationKind.SoftDelete), CancellationToken.None);

        denied.IsSuccess.Should().BeFalse();
        allowed.IsSuccess.Should().BeTrue();
        question.IsActive.Should().BeFalse();
        delete.IsSuccess.Should().BeFalse();
        question.IsDeleted.Should().BeFalse();
    }

    [Theory]
    [InlineData("ENT403", false)]
    [InlineData("PEN401", true)]
    public async Task EnglishCourse_AllowsUpdatingDraftWithNullCloAndBlankDifficultyBloom(string courseCode, bool isExam)
    {
        await using var context = CreateContext();
        var (lecturer, _, course, question) = await SeedAsync(context, ApprovalStatus.Draft);
        course.Code = courseCode;
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL",
            Name = "Oral",
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = lecturer.Id
        };
        context.CourseQuestionTypes.Add(qType);
        question.QuestionTypeId = qType.Id;
        var questionId = question.Id;
        ExamQuestion? exam = null;
        if (isExam)
        {
            exam = new ExamQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                QuestionTypeId = qType.Id,
                CloId = question.CloId,
                Rubric = question.Rubric,
                Title = question.Title,
                Content = question.Content,
                SampleAnswer = question.SampleAnswer,
                SubmittedBy = lecturer.Id,
                ApprovalStatus = ApprovalStatus.Draft,
                IsActive = false
            };
            context.ExamQuestions.Add(exam);
            questionId = exam.Id;
        }
        await context.SaveChangesAsync();

        var draft = Draft(cloId: null) with { Difficulty = "", BloomLevel = "", QuestionTypeId = qType.Id };
        var result = await new MutateQuestionCommandHandler(context).Handle(
            new MutateQuestionCommand(questionId, lecturer.Id, lecturer.Role, QuestionMutationKind.Update, draft),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        if (isExam)
        {
            exam!.CloId.Should().BeNull();
            exam.Difficulty.Should().Be(QuestionDifficulty.Medium);
            exam.BloomLevel.Should().Be(BloomLevel.Understand);
        }
        else
        {
            question.CloId.Should().BeNull();
            question.Difficulty.Should().Be(QuestionDifficulty.Medium);
            question.BloomLevel.Should().Be(BloomLevel.Understand);
        }
    }

    [Fact]
    public async Task NonEnglishCourse_RejectsUpdatingDraftWithNullClo()
    {
        await using var context = CreateContext();
        var (lecturer, _, _, question) = await SeedAsync(context, ApprovalStatus.Draft);

        var result = await new MutateQuestionCommandHandler(context).Handle(
            new MutateQuestionCommand(question.Id, lecturer.Id, lecturer.Role, QuestionMutationKind.Update, Draft(cloId: null)),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("CLO");
    }
}
