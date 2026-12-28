using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;
using QuestionsController = API.Controllers.v1.QuestionsController;

namespace OralExamination.UnitTests.Features.QuestionBank;

public class GenerateQuestionsFromCloTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: $"GenerateQuestionsFromClo_{Guid.NewGuid()}")
            .Options;

        return new OralExamDbContext(options);
    }

    private class FakeAiQuestionGenerationService : IAiQuestionGenerationService
    {
        public List<GeneratedQuestionDraftDto> ResultQuestions { get; set; } = new();
        public AiQuestionGenerationParams? CapturedParameters { get; private set; }
        public int CallCount { get; private set; }

        public Task<List<GeneratedQuestionDraftDto>> GenerateQuestionsAsync(
            AiQuestionGenerationParams parameters,
            CancellationToken cancellationToken = default)
        {
            CallCount++;
            CapturedParameters = parameters;
            return Task.FromResult(ResultQuestions);
        }
    }

    private static (Course Course, User Lecturer, List<CourseClo> Clos) SeedData(OralExamDbContext db, string userRole = UserRole.Lecturer, bool isCourseActive = true)
    {
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        db.Semesters.Add(semester);

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Applications with .NET",
            Credits = 3,
            SemesterId = semester.Id,
            IsActive = isCourseActive
        };
        db.Courses.Add(course);

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "tester@fpt.edu.vn",
            FullName = "Nguyễn Văn Test",
            Role = userRole,
            IsActive = true
        };
        db.Users.Add(user);

        if (userRole == UserRole.DepartmentHead)
        {
            course.DepartmentHeadUserId = user.Id;
        }
        else if (userRole == UserRole.Lecturer)
        {
            db.CourseLecturers.Add(new CourseLecturer
            {
                CourseId = course.Id,
                LecturerUserId = user.Id,
                AssignedByUserId = user.Id,
                SemesterId = semester.Id,
                IsActive = true
            });
        }

        var clos = new List<CourseClo>
        {
            new() { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Hiểu kiến trúc .NET 8", BloomLevel = "Understand", OrderIndex = 1, IsActive = true },
            new() { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO2", Description = "Vận dụng Clean Architecture", BloomLevel = "Apply", OrderIndex = 2, IsActive = true },
            new() { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO3", Description = "Phân tích hiệu năng", BloomLevel = "Analyze", OrderIndex = 3, IsActive = true }
        };
        db.CourseClos.AddRange(clos);

        db.SaveChanges();
        return (course, user, clos);
    }

    [Fact(DisplayName = "1. Trả về Failure khi không tìm thấy môn học hoặc môn học bị vô hiệu hóa")]
    public async Task Handle_Should_Fail_When_Course_Not_Found_Or_Inactive()
    {
        await using var db = CreateDbContext();
        var (course, user, _) = SeedData(db, isCourseActive: false);

        var aiService = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, aiService, new QuestionGenerationGuidanceProvider());

        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            user.Id,
            new List<string> { "CLO1" },
            new List<string> { "Clean Architecture" },
            3,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand },
            new DifficultyDistributionDto(1, 1, 1)
        );

        var result = await handler.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không tìm thấy môn học tương ứng hoặc môn học đã bị khóa.");
    }

    [Fact(DisplayName = "2. Trả về Failure khi người yêu cầu không mang vai trò Giảng viên hoặc Trưởng BM")]
    public async Task Handle_Should_Fail_When_Requester_Is_Unauthorized()
    {
        await using var db = CreateDbContext();
        var (course, student, _) = SeedData(db, userRole: UserRole.Student);

        var aiService = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, aiService, new QuestionGenerationGuidanceProvider());

        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            student.Id,
            new List<string> { "CLO1" },
            new List<string> { "Clean Architecture" },
            3,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand },
            new DifficultyDistributionDto(1, 1, 1)
        );

        var result = await handler.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Chỉ Giảng viên ('lecturer') hoặc Trưởng Bộ Môn ('department_head')");
    }

    [Fact]
    public async Task Handle_DepartmentHeadCannotGenerateOfficialExamQuestions()
    {
        await using var db = CreateDbContext();
        var (course, head, _) = SeedData(db, userRole: UserRole.DepartmentHead);
        var aiService = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, aiService, new QuestionGenerationGuidanceProvider());
        var command = new GenerateQuestionsFromCloCommand(
            course.Id, head.Id, ["CLO1"], ["Clean Architecture"], 1, UsageScope.Exam,
            [BloomLevel.Understand], new DifficultyDistributionDto(1, 0, 0));

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("FORBIDDEN:");
        aiService.CallCount.Should().Be(0);
    }

    [Fact(DisplayName = "3. Trả về Failure khi các CLO được chọn không tồn tại trong CSDL 3NF course_clos")]
    public async Task Handle_Should_Fail_When_Selected_Clos_Not_Found_In_Database()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedData(db, userRole: UserRole.Lecturer);

        var aiService = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, aiService, new QuestionGenerationGuidanceProvider());

        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            lecturer.Id,
            new List<string> { "NON_EXISTENT_CLO" },
            new List<string> { "Clean Architecture" },
            3,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand },
            new DifficultyDistributionDto(1, 1, 1)
        );

        var result = await handler.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không tìm thấy Chuẩn đầu ra (CLO) hợp lệ nào trong cơ sở dữ liệu");
    }

    [Fact(DisplayName = "4. Sinh câu hỏi thành công từ course_clos và phát hiện cờ trùng lặp isFlagged với ngân hàng câu hỏi")]
    public async Task Handle_Should_Succeed_And_Flag_Duplicate_Questions()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, _) = SeedData(db, userRole: UserRole.Lecturer);

        // Thêm câu hỏi đã có sẵn trong ngân hàng để kiểm tra cờ trùng lặp
        var existingRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Barem Test",
            TotalMaxScore = 10.00m,
            IsActive = true
        };
        db.Rubrics.Add(existingRubric);

        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = existingRubric.Id,
            Title = "Giải thích nguyên lý Dependency Inversion trong ASP.NET Core",
            Content = "Nội dung câu hỏi...",
            Difficulty = "medium",
            BloomLevel = "Understand",
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var aiService = new FakeAiQuestionGenerationService
        {
            ResultQuestions = new List<GeneratedQuestionDraftDto>
            {
                new(
                    "draft-1",
                    "CLO1",
                    "Giải thích nguyên lý Dependency Inversion trong ASP.NET Core", // Trùng tiêu đề!
                    "Nội dung câu hỏi 1",
                    "medium",
                    "Understand",
                    QuestionSource.AiGenerated,
                    UsageScope.Exam,
                    "Model answer mẫu với độ dài lớn hơn 50 ký tự để thỏa mãn barem FPTU.",
                    new List<string> { "IoC", "DI Container" },
                    false,
                    null,
                    new RubricDraftDto("Rubric 1", "Desc", 10.00m, new List<RubricCriterionDraftDto>())
                ),
                new(
                    "draft-2",
                    "CLO2",
                    "Thiết kế kiến trúc Clean Architecture cho hệ thống Microservices", // Câu mới hoàn toàn
                    "Nội dung câu hỏi 2",
                    "hard",
                    "Apply",
                    QuestionSource.AiGenerated,
                    UsageScope.Exam,
                    "Model answer mẫu với độ dài lớn hơn 50 ký tự để thỏa mãn barem FPTU.",
                    new List<string> { "Domain Layer", "Application Layer" },
                    false,
                    null,
                    new RubricDraftDto("Rubric 2", "Desc", 10.00m, new List<RubricCriterionDraftDto>())
                )
            }
        };

        var handler = new GenerateQuestionsFromCloCommandHandler(db, aiService, new QuestionGenerationGuidanceProvider());

        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            lecturer.Id,
            new List<string> { "CLO1", "CLO2" },
            new List<string> { "Clean Architecture", "Dependency Injection" },
            2,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand, BloomLevel.Apply },
            new DifficultyDistributionDto(0, 1, 1)
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.CourseCode.Should().Be("PRN231");
        result.Value.GeneratedCount.Should().Be(2);
        result.Value.Source.Should().Be(QuestionSource.AiGenerated);

        var q1 = result.Value.Questions.First(q => q.TempId == "draft-1");
        q1.IsFlagged.Should().BeTrue("Câu 1 trùng với câu hỏi đã có trong ExamQuestions");
        q1.FlagReason.Should().Contain("Phát hiện câu hỏi có nội dung tương đồng cao");

        var q2 = result.Value.Questions.First(q => q.TempId == "draft-2");
        q2.IsFlagged.Should().BeFalse("Câu 2 là câu hỏi mới không trùng lặp");
        q2.FlagReason.Should().BeNull();
    }

    [Fact(DisplayName = "5. Validator khóa chặt phân bổ độ khó: easy + medium + hard == numberOfQuestions")]
    public void Validator_Should_Enforce_Difficulty_Distribution_Invariant()
    {
        var validator = new GenerateQuestionsFromCloCommandValidator();

        var invalidCommand = new GenerateQuestionsFromCloCommand(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new List<string> { "CLO1" },
            new List<string> { "Topic 1" },
            3,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand },
            new DifficultyDistributionDto(1, 1, 2) // 1+1+2 = 4 != 3!
        );

        var invalidResult = validator.Validate(invalidCommand);
        invalidResult.IsValid.Should().BeFalse();
        invalidResult.Errors.Should().Contain(e => e.ErrorMessage.Contains("Tổng phân bổ độ khó (easy + medium + hard) phải bằng chính xác số lượng câu hỏi"));

        var validCommand = new GenerateQuestionsFromCloCommand(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new List<string> { "CLO1" },
            new List<string> { "Topic 1" },
            3,
            UsageScope.Exam,
            new List<string> { BloomLevel.Understand },
            new DifficultyDistributionDto(1, 1, 1) // 1+1+1 = 3 == 3!
        );

        var validResult = validator.Validate(validCommand);
        validResult.IsValid.Should().BeTrue();
    }

    private static GenerateQuestionsFromCloCommand CreateGenerationCommand(Course course, User user, params string[] codes) =>
        new(course.Id, user.Id, codes.ToList(), new() { "Core concepts" }, 1, UsageScope.Exam,
            new() { BloomLevel.Understand }, new DifficultyDistributionDto(1, 0, 0));

    private static GeneratedQuestionDraftDto DraftForClo(string code) =>
        new("draft-context", code, "Explain a core concept", "Explain the purpose of this concept.",
            "easy", BloomLevel.Understand, QuestionSource.AiGenerated, UsageScope.Exam,
            "A sufficiently detailed model answer that explains the purpose of the requested concept.",
            new() { "Purpose" }, false, null,
            new RubricDraftDto("Purpose", "Assess purpose", 10m, new()));

    [Theory]
    [InlineData("SWR302", "Explain requirements engineering.")]
    [InlineData("SWT301", "Explain static testing and reviews.")]
    [InlineData("PRF192", "Explain variables and control flow in C.")]
    [InlineData("CSD201", "Compare linked lists and arrays.")]
    [InlineData("DBI202", "Explain relational keys and referential integrity.")]
    public async Task Handle_PassesSelectedCloDescriptionsAndBloom_WithoutPersistingDrafts(string code, string description)
    {
        await using var db = CreateDbContext();
        var (course, user, clos) = SeedData(db);
        course.Code = code;
        clos[0].Description = description;
        clos[0].BloomLevel = BloomLevel.Understand;
        await db.SaveChangesAsync();
        var ai = new FakeAiQuestionGenerationService { ResultQuestions = new() { DraftForClo("CLO1") } };

        var result = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(CreateGenerationCommand(course, user, " clo1 "), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        ai.CapturedParameters.Should().NotBeNull();
        ai.CapturedParameters!.CourseCode.Should().Be(code);
        ai.CapturedParameters.SelectedCloCodes.Should().Equal("CLO1");
        ai.CapturedParameters.SelectedClos.Should().ContainSingle()
            .Which.Should().Be(new AiQuestionCloContext("CLO1", description, BloomLevel.Understand));
        if (code == "SWR302")
        {
            ai.CapturedParameters.Guidance.Should().NotBeNull();
            ai.CapturedParameters.Guidance!.Clos.Should().ContainSingle().Which.Code.Should().Be("CLO1");
        }
        else ai.CapturedParameters.Guidance.Should().BeNull();
        (await db.ExamQuestions.CountAsync()).Should().Be(0);
        (await db.PracticeQuestions.CountAsync()).Should().Be(0);
        (await db.Rubrics.CountAsync()).Should().Be(0);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Handle_RejectsMixedValidAndUnknownOrInactiveClos_BeforeCallingAi(bool inactive)
    {
        await using var db = CreateDbContext();
        var (course, user, clos) = SeedData(db);
        if (inactive)
        {
            clos[1].IsActive = false;
            await db.SaveChangesAsync();
        }
        var ai = new FakeAiQuestionGenerationService();

        var result = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider()).Handle(
            CreateGenerationCommand(course, user, "CLO1", inactive ? "CLO2" : "CLO99"), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        ai.CallCount.Should().Be(0);
        (await db.ExamQuestions.CountAsync()).Should().Be(0);
        (await db.PracticeQuestions.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Handle_RejectsGeneratedCloOutsideSelection_WithoutPersisting()
    {
        await using var db = CreateDbContext();
        var (course, user, _) = SeedData(db);
        var ai = new FakeAiQuestionGenerationService { ResultQuestions = new() { DraftForClo("CLO2") } };

        var result = await new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider())
            .Handle(CreateGenerationCommand(course, user, "CLO1"), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        ai.CallCount.Should().Be(1);
        (await db.ExamQuestions.CountAsync()).Should().Be(0);
        (await db.PracticeQuestions.CountAsync()).Should().Be(0);
    }

    private static (Course Course, User Lecturer, User Head) SeedEnglishCourse(
        OralExamDbContext db,
        string courseCode = "ENT403",
        bool addClos = true)
    {
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = $"head_{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = $"lec_{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Lecturer",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var program = new AcademicProgram
        {
            Id = Guid.NewGuid(),
            Code = "ENT",
            Name = "English",
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = courseCode,
            Name = "English " + courseCode,
            AcademicProgramId = program.Id,
            DepartmentHeadUserId = head.Id,
            SemesterId = semester.Id,
            IsActive = true
        };

        db.Semesters.Add(semester);
        db.Users.AddRange(head, lecturer);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            SemesterId = semester.Id,
            IsActive = true
        });
        if (addClos)
        {
            db.CourseClos.Add(new CourseClo
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloCode = "CLO1",
                Description = "Communicate effectively at CEFR target level",
                BloomLevel = BloomLevel.Apply,
                OrderIndex = 1,
                IsActive = true
            });
        }
        db.SaveChanges();
        return (course, lecturer, head);
    }

    private static RubricDraftDto ValidEnglishRubric() =>
        new("English Assessment Rubric", "Assess comprehension and oral delivery", 10.00m,
        [
            new("Task Achievement", 6.00m, 0.60m, BloomLevel.Understand, "Addresses every prompt item accurately.", 1,
                "[{\"band\":\"8-10\",\"descriptor\":\"Complete and accurate\"}]"),
            new("Language Accuracy", 4.00m, 0.40m, BloomLevel.Apply, "Uses clear grammar and target vocabulary.", 2)
        ]);

    [Fact(DisplayName = "CT2-01: ENT/PEN source-first sinh Reading Multi-Oral cho Practice Bank, nạp hướng dẫn Blueprint, bỏ qua CLO và suy diễn CEFR")]
    public async Task Handle_SourceFirst_EnglishPractice_LoadsBlueprintAndInfersCefr()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedEnglishCourse(db, "ENT403", addClos: false);

        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READING_MULTI_ORAL",
            Name = "Reading Multi-Item Oral",
            ArchetypeCode = QuestionArchetype.StimulusMultiOral,
            IsActive = true,
            CreatedBy = head.Id
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "ENT403 Official",
            StructureKind = ExamStructureKind.Official,
            DurationMinutes = 10,
            TotalQuestions = 1,
            Version = 1,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 2",
            DurationMinutes = 10
        };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section.Id,
            StructureId = structure.Id,
            QuestionTypeId = qType.Id,
            GlobalOrderIndex = 1,
            MaxPoints = 10.00m,
            MinSubItems = 2,
            MaxSubItems = 4,
            AuthoringGuidelineNotes = "Use academic reading passages of 150-200 words.",
            ScoringRuleNotes = "Award partial credit for accurate paraphrase."
        };
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        await db.SaveChangesAsync();

        var ai = new FakeAiQuestionGenerationService
        {
            ResultQuestions =
            [
                new(
                    "draft-ent-1",
                    string.Empty,
                    "Campus Sustainability Initiative",
                    "Read the passage about solar panels on campus roofs.",
                    "medium",
                    BloomLevel.Understand,
                    QuestionSource.AiGenerated,
                    UsageScope.Practice,
                    "The university installed solar panels on three buildings to reduce carbon emissions and lower energy costs.",
                    ["Solar panels on three buildings", "Lower energy costs"],
                    false,
                    null,
                    ValidEnglishRubric(),
                    Items:
                    [
                        new(1, "How many buildings received solar panels?", "Three buildings.", "Exact number required.", 1.00m),
                        new(2, "What are the two benefits mentioned?", "Lower emissions and reduced costs.", "Both benefits required.", 1.00m)
                    ])
            ]
        };

        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());
        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            lecturer.Id,
            TargetBank: "PRACTICE",
            QuestionTypeId: qType.Id,
            SubItemCount: 2,
            SourcePassage: "The university recently installed solar panels on three academic buildings to reduce carbon emissions and lower electricity expenses.");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        ai.CapturedParameters.Should().NotBeNull();
        ai.CapturedParameters!.CefrLevel.Should().Be("B2");
        ai.CapturedParameters.UsageScope.Should().Be(UsageScope.Practice);
        ai.CapturedParameters.BlueprintGuidelines.Should().Contain("Use academic reading passages of 150-200 words.");
        ai.CapturedParameters.BlueprintScoringNotes.Should().Contain("Award partial credit for accurate paraphrase.");
        ai.CapturedParameters.SourcePassage.Should().Contain("solar panels");

        var draft = result.Value!.Questions.Should().ContainSingle().Subject;
        draft.QuestionTypeId.Should().Be(qType.Id);
        draft.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        draft.CefrLevel.Should().Be("B2");
        draft.Items.Should().HaveCount(2);
    }

    [Theory(DisplayName = "CT2-02: Practice Bank chặn 3 dạng Part 4 với 422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK trước khi gọi AI")]
    [InlineData(QuestionArchetype.OralReproduction)]
    [InlineData(QuestionArchetype.AiRoleplay)]
    [InlineData(QuestionArchetype.AudioPromptOral)]
    public async Task Handle_BlocksPart4Archetypes_InPracticeBank_With422(string archetype)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedEnglishCourse(db, "ENT403");
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = archetype,
            Name = archetype,
            ArchetypeCode = archetype,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(qType);
        await db.SaveChangesAsync();

        var ai = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());
        var command = new GenerateQuestionsFromCloCommand(
            course.Id,
            lecturer.Id,
            TargetBank: "PRACTICE",
            QuestionTypeId: qType.Id,
            AudioObjectKey: $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            VerifiedTranscript: "Verified listening transcript.");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("VALIDATION: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK:");
        ai.CallCount.Should().Be(0);

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<GenerateQuestionsFromCloCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(result);
        var controller = new QuestionsController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, lecturer.Id.ToString()), new Claim(ClaimTypes.Role, UserRole.Lecturer)], "Test"))
                }
            }
        };

        var httpResult = await controller.GenerateFromClo(new GenerateQuestionsFromCloRequestDto(
            course.Id, TargetBank: "PRACTICE", QuestionTypeId: qType.Id));
        var unprocessable = httpResult.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var problem = unprocessable.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"]?.ToString().Should().Be("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");
    }

    [Fact(DisplayName = "CT2-03: TEXT_WRITING Part 3 vẫn được phép ở cả Practice Bank và Official Bank")]
    public async Task Handle_AllowsTextWriting_InBothPracticeAndExamBanks()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedEnglishCourse(db, "ENT301");
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ENGLISH_WRITING",
            Name = "Essay Writing",
            ArchetypeCode = QuestionArchetype.TextWriting,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(qType);
        await db.SaveChangesAsync();

        var ai = new FakeAiQuestionGenerationService
        {
            ResultQuestions =
            [
                new(
                    "draft-write-1",
                    "CLO1",
                    "Remote Work Productivity",
                    "Write a 150-word paragraph discussing the benefits and drawbacks of remote work.",
                    "medium",
                    BloomLevel.Apply,
                    QuestionSource.AiGenerated,
                    UsageScope.Practice,
                    "Remote work offers flexible scheduling and reduces commuting time, while requiring strong self-discipline to maintain team collaboration.",
                    ["Flexibility", "Team collaboration"],
                    false,
                    null,
                    ValidEnglishRubric())
            ]
        };
        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());

        var practiceRes = await handler.Handle(
            new GenerateQuestionsFromCloCommand(course.Id, lecturer.Id, TargetBank: "PRACTICE", QuestionTypeId: qType.Id),
            CancellationToken.None);
        practiceRes.IsSuccess.Should().BeTrue();

        var examRes = await handler.Handle(
            new GenerateQuestionsFromCloCommand(course.Id, lecturer.Id, TargetBank: "OFFICIAL", QuestionTypeId: qType.Id),
            CancellationToken.None);
        examRes.IsSuccess.Should().BeTrue();
    }

    [Theory(DisplayName = "CT2-04: Listening (Part 2.2 / Part 4C) thiếu AudioObjectKey hoặc VerifiedTranscript bị chặn 422 AUDIO_SOURCE_REQUIRED")]
    [InlineData(QuestionArchetype.AudioPromptOral, "AUDIO_QA", null, "Transcript")]
    [InlineData(QuestionArchetype.AudioPromptOral, "AUDIO_QA", "valid-key", "   ")]
    [InlineData(QuestionArchetype.StimulusMultiOral, "LISTENING_SPEAKING", null, "Transcript")]
    [InlineData(QuestionArchetype.StimulusMultiOral, "LISTENING_SPEAKING", "valid-key", null)]
    public async Task Handle_RequiresAudioAndTranscript_ForListeningTypes(
        string archetype,
        string typeCode,
        string? audioMode,
        string? transcript)
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedEnglishCourse(db, "PEN401");
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = typeCode,
            Name = "Listening Task",
            ArchetypeCode = archetype,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(qType);
        await db.SaveChangesAsync();

        var audioKey = audioMode is null ? null : $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var ai = new FakeAiQuestionGenerationService();
        var handler = new GenerateQuestionsFromCloCommandHandler(db, ai, new QuestionGenerationGuidanceProvider());

        var result = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id,
                lecturer.Id,
                UsageScope: UsageScope.Exam,
                QuestionTypeId: qType.Id,
                AudioObjectKey: audioKey,
                VerifiedTranscript: transcript),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("VALIDATION: AUDIO_SOURCE_REQUIRED:");
        ai.CallCount.Should().Be(0);
    }

    [Fact(DisplayName = "CT2-05: Cloze + ImageObjectKey từ R2 kiểm định marker 1:1 và nạp inline image bytes")]
    public async Task Handle_ValidatesClozeMarkers_AndResolvesImageBytesFromStorage()
    {
        await using var db = CreateDbContext();
        var (course, lecturer, head) = SeedEnglishCourse(db, "ENT201");
        var clozeType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READ_ALOUD_CLOZE",
            Name = "Read Aloud Cloze",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.Add(clozeType);
        await db.SaveChangesAsync();

        var imageKey = $"exam-media/questions/{course.Id:D}/diagram_1.png";
        byte[] pngBytes = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];
        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.GetObjectMetadataAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(imageKey, pngBytes.Length, "image/png", "etag", DateTime.UtcNow));
        storageMock.Setup(s => s.OpenReadStreamAsync(imageKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new MemoryStream(pngBytes));

        var ai = new FakeAiQuestionGenerationService
        {
            ResultQuestions =
            [
                new(
                    "draft-cloze-1",
                    "CLO1",
                    "Energy Conservation Cloze",
                    "Clean [1:en____] helps [2:re____] pollution in cities.",
                    "medium",
                    BloomLevel.Understand,
                    QuestionSource.AiGenerated,
                    UsageScope.Practice,
                    "Clean energy helps reduce pollution in cities and supports sustainable urban development over time.",
                    ["energy", "reduce"],
                    false,
                    null,
                    ValidEnglishRubric(),
                    Items:
                    [
                        new(1, "energy", "energy", "Clear final vowel", 1.00m),
                        new(2, "reduce", "reduce", "Stress on second syllable", 1.00m)
                    ])
            ]
        };

        var handler = new GenerateQuestionsFromCloCommandHandler(
            db, ai, new QuestionGenerationGuidanceProvider(), storageMock.Object);

        var result = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id,
                lecturer.Id,
                TargetBank: "PRACTICE",
                QuestionTypeId: clozeType.Id,
                SubItemCount: 2,
                ImageObjectKey: imageKey),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        ai.CapturedParameters!.CefrLevel.Should().Be("B1");
        ai.CapturedParameters.ImageMimeType.Should().Be("image/png");
        ai.CapturedParameters.ImageBase64Data.Should().Be(Convert.ToBase64String(pngBytes));
        result.Value!.Questions[0].Items.Should().HaveCount(2);

        // Cross-course image key must be rejected with FORBIDDEN
        var crossCourseImageKey = $"exam-media/questions/{Guid.NewGuid():D}/other.png";
        var crossRes = await handler.Handle(
            new GenerateQuestionsFromCloCommand(
                course.Id,
                lecturer.Id,
                TargetBank: "PRACTICE",
                QuestionTypeId: clozeType.Id,
                ImageObjectKey: crossCourseImageKey),
            CancellationToken.None);
        crossRes.IsSuccess.Should().BeFalse();
        crossRes.Error.Should().StartWith("FORBIDDEN: INVALID_IMAGE_OBJECT_KEY:");
    }

    [Fact(DisplayName = "CT2-06: Validator rẽ nhánh sạch giữa SE (!QuestionTypeId) và ENT/PEN (QuestionTypeId.HasValue)")]
    public void Validator_BranchesCleanly_OnQuestionTypeId()
    {
        var validator = new GenerateQuestionsFromCloCommandValidator();

        var entValid = new GenerateQuestionsFromCloCommand(
            Guid.NewGuid(),
            Guid.NewGuid(),
            TargetBank: "PRACTICE",
            QuestionTypeId: Guid.NewGuid(),
            CefrLevel: "b2",
            SubItemCount: 4);
        validator.Validate(entValid).IsValid.Should().BeTrue();

        var entInvalidCefr = entValid with { CefrLevel = "C2" };
        validator.Validate(entInvalidCefr).IsValid.Should().BeFalse();

        var entScopeMismatch = entValid with { UsageScope = UsageScope.Exam, TargetBank = "PRACTICE" };
        validator.Validate(entScopeMismatch).IsValid.Should().BeFalse();

        var seMissingClos = new GenerateQuestionsFromCloCommand(
            Guid.NewGuid(),
            Guid.NewGuid(),
            SelectedCloCodes: [],
            UsageScope: UsageScope.Exam,
            TargetBloomLevels: [BloomLevel.Understand],
            DifficultyDistribution: new DifficultyDistributionDto(1, 0, 0));
        validator.Validate(seMissingClos).IsValid.Should().BeFalse();
    }
}
