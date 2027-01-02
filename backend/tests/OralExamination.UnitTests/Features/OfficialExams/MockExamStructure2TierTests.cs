using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamStructure;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamStructures;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class MockExamStructure2TierTests
{
    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"MockStruct2Tier_{Guid.NewGuid():N}")
            .Options);

    private static async Task<(
        User Head,
        Course Course,
        CourseQuestionType ClozeType,
        CourseQuestionType ReadingType,
        CourseQuestionType ListeningType,
        CourseQuestionType WritingType,
        CourseQuestionType RoleplayType)> SeedEnglishCourseAsync(OralExamDbContext db)
    {
        var head = new User { Id = Guid.NewGuid(), Email = "head.mock@fpt.edu.vn", FullName = "Head Mock", Role = UserRole.DepartmentHead, IsActive = true };
        var sem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "ENT403",
            Name = "English 4",
            SemesterId = sem.Id,
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };

        var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Part 1 Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Part 2.1 Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 2, IsActive = true, CreatedBy = head.Id };
        var listeningType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "LISTENING_SPEAKING", Name = "Part 2.2 Listening", ArchetypeCode = QuestionArchetype.StimulusMultiOral, DisplayOrder = 3, IsActive = true, CreatedBy = head.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 4, IsActive = true, CreatedBy = head.Id };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4 Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, DisplayOrder = 5, IsActive = true, CreatedBy = head.Id };

        db.Users.Add(head);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseQuestionTypes.AddRange(clozeType, readingType, listeningType, writingType, roleplayType);
        await db.SaveChangesAsync();

        return (head, course, clozeType, readingType, listeningType, writingType, roleplayType);
    }

    private static List<SaveMockStructureSectionInput> ValidEnglishMockSections(
        CourseQuestionType clozeType,
        CourseQuestionType readingType,
        CourseQuestionType listeningType,
        CourseQuestionType writingType) =>
    [
        new(1, "Part 1: Reading & Cloze", "Complete missing words", 6,
        [
            new(1, clozeType.Id, Difficulty: QuestionDifficulty.Easy, BloomLevel: BloomLevel.Understand, MaxPoints: 2.00m, MinSubItems: 5, MaxSubItems: 5)
        ]),
        new(2, "Part 2: Reading & Listening", "Respond to passages", 7,
        [
            new(1, readingType.Id, Difficulty: QuestionDifficulty.Medium, BloomLevel: BloomLevel.Apply, MaxPoints: 2.00m, MinSubItems: 3, MaxSubItems: 3),
            new(2, listeningType.Id, Difficulty: QuestionDifficulty.Medium, BloomLevel: BloomLevel.Apply, MaxPoints: 2.50m, MinSubItems: 5, MaxSubItems: 5, MaxAudioPlays: 2, AllowNotepad: true)
        ]),
        new(3, "Part 3: Writing", "Two-paragraph essay", 7,
        [
            new(1, writingType.Id, Difficulty: QuestionDifficulty.Hard, BloomLevel: BloomLevel.Analyze, MaxPoints: 3.50m, MinSubItems: 0, MaxSubItems: 0)
        ])
    ];

    [Fact]
    public async Task Create_Get_And_Update2TierMockStructure_PersistsSectionsSlots_AndVersionsWhenReferenced()
    {
        await using var db = CreateDb();
        var (head, course, clozeType, readingType, listeningType, writingType, _) = await SeedEnglishCourseAsync(db);

        foreach (var (type, count) in new[] { (clozeType, 5), (readingType, 3), (listeningType, 5), (writingType, 0) })
        {
            var question = new PracticeQuestion
            {
                CourseId = course.Id, QuestionTypeId = type.Id, Title = type.Name, Content = type.Name,
                IsActive = true, Difficulty = QuestionDifficulty.Easy,
                AudioObjectKey = type == listeningType
                    ? $"exam-media/questions/{course.Id:D}/0123456789abcdef0123456789abcdef.mp3" : null
            };
            for (var i = 1; i <= count; i++)
                question.Items.Add(new PracticeQuestionItem { OrderIndex = i, PromptText = $"Item {i}", ExpectedAnswer = "Answer" });
            db.PracticeQuestions.Add(question);
        }
        await db.SaveChangesAsync();

        var createRes = await new CreateExamStructureCommandHandler(db).Handle(new CreateExamStructureCommand(
            head.Id,
            course.Id,
            "ENT403 Mock Exam 2-Tier",
            TotalQuestions: 1,
            DurationMinutes: 1,
            BloomDistribution: "{}",
            IsActive: true,
            RequiredSetCount: 1,
            Sections: ValidEnglishMockSections(clozeType, readingType, listeningType, writingType)),
            CancellationToken.None);

        createRes.IsSuccess.Should().BeTrue(createRes.Error);
        var created = createRes.Value;
        created.StructureKind.Should().Be(ExamStructureKind.Mock);
        created.TotalQuestions.Should().Be(4);
        created.EasyCount.Should().Be(1);
        created.MediumCount.Should().Be(2);
        created.HardCount.Should().Be(1);
        created.DurationMinutes.Should().Be(20);
        created.Sections.Should().HaveCount(3);
        created.Sections[1].Slots[1].MaxAudioPlays.Should().Be(2);
        created.Sections[1].Slots[1].AllowNotepad.Should().BeTrue();
        created.Sections.SelectMany(s => s.Slots).Sum(sl => sl.MaxPoints).Should().Be(10.00m);

        // GetExamStructures hydrates Sections
        var listRes = await new GetExamStructuresQueryHandler(db).Handle(
            new GetExamStructuresQuery(course.Id, created.Id, null, head.Id, UserRole.DepartmentHead, MockOnly: true),
            CancellationToken.None);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value.Single().Sections.Should().HaveCount(3);

        // Update when NOT referenced replaces sections in-place (keeps same Id & Version 1)
        var updateUnreferenced = await new UpdateExamStructureCommandHandler(db).Handle(new UpdateExamStructureCommand(
            head.Id,
            created.Id,
            "ENT403 Mock Exam Updated",
            TotalQuestions: 1,
            DurationMinutes: 1,
            BloomDistribution: "{}",
            IsActive: true,
            RequiredSetCount: 1,
            Sections: ValidEnglishMockSections(clozeType, readingType, listeningType, writingType)),
            CancellationToken.None);
        updateUnreferenced.IsSuccess.Should().BeTrue(updateUnreferenced.Error);
        updateUnreferenced.Value.Id.Should().Be(created.Id);
        updateUnreferenced.Value.Version.Should().Be(1);

        // Now reference one of its sections in MockExamSession.ResultSectionsJson -> Update creates v2 & deactivates v1
        var referencedSectionId = updateUnreferenced.Value.Sections[0].Id;
        db.MockExamSessions.Add(new MockExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = Guid.NewGuid(),
            ExpiresAt = DateTime.UtcNow.AddMinutes(20),
            ResultSectionsJson = $"[{{\"sectionId\":\"{referencedSectionId:D}\",\"orderIndex\":1,\"title\":\"Part 1\"}}]"
        });
        await db.SaveChangesAsync();

        var updateReferenced = await new UpdateExamStructureCommandHandler(db).Handle(new UpdateExamStructureCommand(
            head.Id,
            created.Id,
            "ENT403 Mock Exam v2",
            TotalQuestions: 1,
            DurationMinutes: 1,
            BloomDistribution: "{}",
            IsActive: true,
            RequiredSetCount: 1,
            Sections: ValidEnglishMockSections(clozeType, readingType, listeningType, writingType)),
            CancellationToken.None);

        updateReferenced.IsSuccess.Should().BeTrue(updateReferenced.Error);
        updateReferenced.Value.Id.Should().NotBe(created.Id);
        updateReferenced.Value.Version.Should().Be(2);
        updateReferenced.Value.IsActive.Should().BeTrue();

        var v1 = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == created.Id);
        v1.IsActive.Should().BeFalse();
        var v2Entity = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == updateReferenced.Value.Id);
        v2Entity.ParentStructureId.Should().Be(created.Id);
    }

    [Fact]
    public async Task Create2TierMockStructure_RejectsPart4_InvalidPointsSum_AndForbiddenFollowUp_With422()
    {
        await using var db = CreateDb();
        var (head, course, clozeType, readingType, listeningType, writingType, roleplayType) = await SeedEnglishCourseAsync(db);
        var handler = new CreateExamStructureCommandHandler(db);

        // 1. Part 4 slot rejected
        var part4Sections = new List<SaveMockStructureSectionInput>
        {
            new(1, "Invalid Part 4", null, 10,
            [
                new(1, roleplayType.Id, MaxPoints: 10.00m)
            ])
        };
        var part4Res = await handler.Handle(new CreateExamStructureCommand(
            head.Id, course.Id, "Part 4 Struct", 1, 10, "{}", Sections: part4Sections), CancellationToken.None);
        part4Res.IsSuccess.Should().BeFalse();
        part4Res.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        // 2. Sum(MaxPoints) != 10.00m rejected
        var badPointsSections = new List<SaveMockStructureSectionInput>
        {
            new(1, "Part 1", null, 10,
            [
                new(1, clozeType.Id, MaxPoints: 4.00m, MinSubItems: 5, MaxSubItems: 5),
                new(2, writingType.Id, MaxPoints: 5.00m)
            ])
        };
        var badPointsRes = await handler.Handle(new CreateExamStructureCommand(
            head.Id, course.Id, "Bad Points Struct", 2, 10, "{}", Sections: badPointsSections), CancellationToken.None);
        badPointsRes.IsSuccess.Should().BeFalse();
        badPointsRes.Error.Should().Contain("BLUEPRINT_POINTS_SUM_INVALID");

        // 3. TEXT_WRITING with HasFollowUp = true rejected
        var badFollowUpSections = new List<SaveMockStructureSectionInput>
        {
            new(1, "Part 3", null, 10,
            [
                new(1, writingType.Id, MaxPoints: 10.00m, HasFollowUp: true, MaxFollowUpQuestions: 1)
            ])
        };
        var badFollowUpRes = await handler.Handle(new CreateExamStructureCommand(
            head.Id, course.Id, "Bad FollowUp Struct", 1, 10, "{}", Sections: badFollowUpSections), CancellationToken.None);
        badFollowUpRes.IsSuccess.Should().BeFalse();
        badFollowUpRes.Error.Should().Contain("ARCHETYPE_FOLLOW_UP_FORBIDDEN");

        // 4. ExamStructuresController maps these errors to HTTP 422 ProblemDetails with errorCode
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<CreateExamStructureCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(part4Res);
        var ctrl = new ExamStructuresController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, head.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.DepartmentHead)
                    ], "TestAuth"))
                }
            }
        };
        var action = (await ctrl.CreateExamStructure(new CreateExamStructureRequest(course.Id, "Test")))
            .Should().BeOfType<ObjectResult>().Subject;
        action.StatusCode.Should().Be(422);
        var problem = action.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
    }

    [Fact]
    public async Task FlatSeMockStructure_Remains100PercentCompatible()
    {
        await using var db = CreateDb();
        var (head, course, _, _, _, _, _) = await SeedEnglishCourseAsync(db);
        var seProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "SE", DepartmentHeadUserId = head.Id, IsActive = true };
        db.AcademicPrograms.Add(seProgram);
        course.Code = "SWP391";
        course.AcademicProgramId = seProgram.Id;
        course.AcademicProgram = seProgram;
        await db.SaveChangesAsync();

        var res = await new CreateExamStructureCommandHandler(db).Handle(new CreateExamStructureCommand(
            head.Id,
            course.Id,
            "SE Flat Mock",
            TotalQuestions: 5,
            DurationMinutes: 30,
            BloomDistribution: "{\"Understand\":2,\"Apply\":3}",
            IsActive: true,
            Sections: null), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.TotalQuestions.Should().Be(5);
        res.Value.DurationMinutes.Should().Be(30);
        res.Value.Sections.Should().BeEmpty();
    }
    [Fact]
    public async Task MockBank_RequiresDistinctApprovedQuestionsAndMatchesSeDifficultyOnCreateAndUpdate()
    {
        await using var db = CreateDb();
        var (head, course, _, _, _, _, _) = await SeedEnglishCourseAsync(db);
        course.Code = "SWT301";
        course.AcademicProgram!.Code = "SE";
        var type = new CourseQuestionType
        {
            CourseId = course.Id, Code = "MOCK_STD", Name = "Vấn đáp", IsActive = true,
            ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(type);
        PracticeQuestion Question() => new() {
            CourseId = course.Id, Title = "Testing", Content = "Explain a boundary test.",
            Difficulty = QuestionDifficulty.Hard, IsActive = true, ApprovalStatus = ApprovalStatus.Approved
        };
        var wrongDifficulty = Question();
        wrongDifficulty.Difficulty = QuestionDifficulty.Easy;
        var deleted = Question();
        deleted.IsDeleted = true;
        var pending = Question();
        pending.ApprovalStatus = "PENDING";
        db.PracticeQuestions.AddRange(Question(), wrongDifficulty, deleted, pending);
        await db.SaveChangesAsync();
        List<SaveMockStructureSectionInput> parts = [
            new(1, "SE", null, 20, [
                new(1, type.Id, Difficulty: QuestionDifficulty.Hard, MaxPoints: 5),
                new(2, type.Id, Difficulty: QuestionDifficulty.Hard, MaxPoints: 5)
            ])
        ];
        var create = new CreateExamStructureCommand(head.Id, course.Id, "SE Mock", 2, 20, "{}", Sections: parts);
        var handler = new CreateExamStructureCommandHandler(db);
        var insufficient = await handler.Handle(create, CancellationToken.None);
        insufficient.Error.Should().Contain("MOCK_BANK_INSUFFICIENT").And.Contain("1/2");
        (await db.ExamStructures.CountAsync()).Should().Be(0);
        wrongDifficulty.Difficulty = QuestionDifficulty.Hard;
        await db.SaveChangesAsync();
        var saved = await handler.Handle(create, CancellationToken.None);
        saved.IsSuccess.Should().BeTrue(saved.Error);
        wrongDifficulty.IsActive = false;
        await db.SaveChangesAsync();
        var update = await new UpdateExamStructureCommandHandler(db).Handle(
            new UpdateExamStructureCommand(head.Id, saved.Value!.Id, "Changed", 2, 20, "{}", IsActive: true,
                RequiredSetCount: 1, Sections: parts), CancellationToken.None);
        update.Error.Should().Contain("MOCK_BANK_INSUFFICIENT");
        (await db.ExamStructures.AsNoTracking().SingleAsync()).Name.Should().Be("SE Mock");
    }
}
