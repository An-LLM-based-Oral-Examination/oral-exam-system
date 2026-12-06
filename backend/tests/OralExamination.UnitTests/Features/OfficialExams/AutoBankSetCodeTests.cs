using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class AutoBankSetCodeTests
{
    [Fact]
    public async Task LecturerCreate_IgnoresRequestedCode_AndIssuesDistinctCodes()
    {
        await using var db = CreateDb();
        var (courseId, structureId, lecturerId, questionIds) = await SeedAsync(db);
        var handler = new CreateExamSetCommandHandler(db);

        var first = await handler.Handle(new(
            structureId, courseId, null, new string('X', 100), questionIds.GetRange(0, 2),
            lecturerId, UserRole.Lecturer), default);
        var second = await handler.Handle(new(
            structureId, courseId, null, first.Value?.SetCode ?? string.Empty, questionIds.GetRange(2, 2),
            lecturerId, UserRole.Lecturer), default);

        first.IsSuccess.Should().BeTrue(first.Error);
        second.IsSuccess.Should().BeTrue(second.Error);
        first.Value!.SetCode.Should().MatchRegex("^BANK-[0-9A-F]{24}$");
        second.Value!.SetCode.Should().MatchRegex("^BANK-[0-9A-F]{24}$");
        second.Value.SetCode.Should().NotBe(first.Value.SetCode);
        (await db.ExamSets.AsNoTracking().CountAsync()).Should().Be(2);
    }

    [Fact]
    public async Task LecturerUpdate_CannotRenameSystemCode()
    {
        await using var db = CreateDb();
        var (courseId, structureId, lecturerId, questionIds) = await SeedAsync(db);
        var created = await new CreateExamSetCommandHandler(db).Handle(new(
            structureId, courseId, null, "USER-NAME", questionIds.GetRange(0, 2),
            lecturerId, UserRole.Lecturer), default);
        created.IsSuccess.Should().BeTrue(created.Error);

        var result = await new UpdateExamSetCommandHandler(db).Handle(new(
            created.Value!.Id, "ALTERED", null, lecturerId, UserRole.Lecturer), default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
        (await db.ExamSets.AsNoTracking().SingleAsync(x => x.Id == created.Value.Id))
            .SetCode.Should().Be(created.Value.SetCode);
    }

    [Fact]
    public async Task DepartmentHeadSample_RetainsRequestedCode()
    {
        await using var db = CreateDb();
        var (courseId, structureId, _, questionIds) = await SeedAsync(db);
        var headId = Guid.NewGuid();
        db.Users.Add(new User
        {
            Id = headId, Email = "head@auto-code.test", FullName = "Trưởng bộ môn",
            Role = UserRole.DepartmentHead, IsActive = true
        });
        (await db.Courses.SingleAsync(x => x.Id == courseId)).DepartmentHeadUserId = headId;
        foreach (var question in await db.ExamQuestions.Where(x => questionIds.Contains(x.Id)).ToListAsync())
        {
            question.ApprovalStatus = ApprovalStatus.Approved;
        }
        await db.SaveChangesAsync();

        var created = await new CreateExamSetCommandHandler(db).Handle(new(
            structureId, courseId, null, " sample-01 ", questionIds.GetRange(0, 2),
            headId, UserRole.DepartmentHead, IsSampleSet: true), default);

        created.IsSuccess.Should().BeTrue(created.Error);
        created.Value!.SetCode.Should().Be("SAMPLE-01");
    }

    private static OralExamDbContext CreateDb() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"auto-bank-code-{Guid.NewGuid():N}")
            .Options);

    private static async Task<(Guid CourseId, Guid StructureId, Guid LecturerId, List<Guid> QuestionIds)> SeedAsync(OralExamDbContext db)
    {
        var courseId = Guid.NewGuid();
        var structureId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();
        db.Users.Add(new User
        {
            Id = lecturerId, Email = "lecturer@auto-code.test", FullName = "Giảng viên",
            Role = UserRole.Lecturer, IsActive = true
        });
        db.Courses.Add(new Course { Id = courseId, Code = "PRN231", Name = "Cross-Platform", IsActive = true });
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(), CourseId = courseId, LecturerUserId = lecturerId,
            AssignedByUserId = lecturerId, IsActive = true
        });
        var questionType = new CourseQuestionType
        {
            Id = Guid.NewGuid(), CourseId = courseId, Code = "CONCEPT", Name = "Lý thuyết",
            DisplayOrder = 1, IsActive = true, CreatedBy = lecturerId
        };
        db.CourseQuestionTypes.Add(questionType);
        db.ExamStructures.Add(new ExamStructure
        {
            Id = structureId, CourseId = courseId, CreatedBy = lecturerId,
            Name = "Khung thi thật", StructureKind = ExamStructureKind.Official,
            TotalQuestions = 2, MediumCount = 2, DurationMinutes = 30, IsActive = true
        });
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(), CourseId = courseId, Name = "Rubric 10 điểm",
            TotalMaxScore = 10m, IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Kiến thức", MaxScore = 6m, Weight = 0.6m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ứng dụng", MaxScore = 4m, Weight = 0.4m, OrderIndex = 2 }
            ]
        };
        db.Rubrics.Add(rubric);
        var questions = Enumerable.Range(1, 4).Select(number => new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = courseId, QuestionTypeId = questionType.Id,
            RubricId = rubric.Id, Title = $"Câu {number}", Content = $"Nội dung {number}",
            SampleAnswer = $"Đáp án mẫu đầy đủ cho câu hỏi {number} giải thích chi tiết kiến trúc và ví dụ áp dụng.",
            SubmittedBy = lecturerId, ApprovalStatus = ApprovalStatus.Draft, IsActive = true
        }).ToList();
        db.ExamQuestions.AddRange(questions);
        await db.SaveChangesAsync();
        return (courseId, structureId, lecturerId, questions.Select(x => x.Id).ToList());
    }
}
