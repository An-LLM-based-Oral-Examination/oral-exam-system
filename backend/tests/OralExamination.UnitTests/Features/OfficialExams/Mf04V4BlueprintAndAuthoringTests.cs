using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using Amazon.S3;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionAudioPreviewUrl;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestionById;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestions;
using OralExamination.Application.Features.QuestionBank.ReviewRequests;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Polly.CircuitBreaker;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04V4BlueprintAndAuthoringTests
{
    private static OralExamDbContext CreateDb()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-v4-authoring-{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private static ControllerContext BuildControllerContext(Guid userId, string role) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("sub", userId.ToString()),
                new Claim(ClaimTypes.Role, role)
            ], "TestAuth"))
        }
    };

    private static RubricDraftDto BuildValidRubricDraft(string name = "Rubric 10.0 chuẩn") => new(
        name,
        "Barem 10 điểm gốc cho câu hỏi",
        10.00m,
        [
            new RubricCriterionDraftDto("Ý chính", 6.00m, 0.60m, BloomLevel.Apply, "Trình bày đủ luận điểm", 1),
            new RubricCriterionDraftDto("Phân tích", 4.00m, 0.40m, BloomLevel.Analyze, "Giải thích rõ ràng", 2)
        ]);

    private static async Task<(
        OralExamDbContext Db,
        User Admin,
        User Head,
        User Lecturer,
        User OtherLecturer,
        Semester Semester,
        Course Course,
        CourseClo Clo1,
        CourseQuestionType TypeOral,
        CourseQuestionType TypeStimulus,
        CourseQuestionType TypeWriting,
        CourseQuestionType TypeReproduction,
        CourseQuestionType TypeAudioPrompt,
        Rubric Rubric)> SeedBaseAsync()
    {
        var db = CreateDb();
        var admin = new User { Id = Guid.NewGuid(), Email = "admin@v4.test", FullName = "Quản trị", Role = UserRole.Admin, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "head@v4.test", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@v4.test", FullName = "Giảng viên", Role = UserRole.Lecturer, IsActive = true };
        var otherLecturer = new User { Id = Guid.NewGuid(), Email = "other@v4.test", FullName = "GV khác môn", Role = UserRole.Lecturer, IsActive = true };

        var sem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "EN", Name = "English & SE", DepartmentHeadUserId = head.Id };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PEN401",
            Name = "Academic Oral & Writing",
            SemesterId = sem.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var clo1 = new CourseClo
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloCode = "CLO1",
            Description = "Comprehension & Reproduction",
            BloomLevel = BloomLevel.Apply,
            OrderIndex = 1,
            IsActive = true
        };
        var typeOral = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL",
            Name = "Vấn đáp chuẩn",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeStimulus = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "STIM",
            Name = "Ngữ liệu nhiều câu con",
            ArchetypeCode = QuestionArchetype.StimulusMultiOral,
            DisplayOrder = 2,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeWriting = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "WRITE",
            Name = "Bài luận văn bản",
            ArchetypeCode = QuestionArchetype.TextWriting,
            DisplayOrder = 3,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeReproduction = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "REPRO",
            Name = "Tái hiện đối chiếu",
            ArchetypeCode = QuestionArchetype.OralReproduction,
            DisplayOrder = 4,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeAudioPrompt = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "AUDIO_P",
            Name = "Nghe TTS trả lời miệng",
            ArchetypeCode = QuestionArchetype.AudioPromptOral,
            DisplayOrder = 5,
            IsActive = true,
            CreatedBy = head.Id
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric gốc 10.0",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Nội dung", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Diễn đạt", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 }
            ]
        };

        db.Users.AddRange(admin, head, lecturer, otherLecturer);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseClos.Add(clo1);
        db.CourseQuestionTypes.AddRange(typeOral, typeStimulus, typeWriting, typeReproduction, typeAudioPrompt);
        db.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        db.Rubrics.Add(rubric);
        await db.SaveChangesAsync();

        return (db, admin, head, lecturer, otherLecturer, sem, course, clo1, typeOral, typeStimulus, typeWriting, typeReproduction, typeAudioPrompt, rubric);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AssignmentQuota_RequiresExactRemainingCount_AndPreservesExtraDrafts(bool changeAssignment)
    {
        var seed = await SeedBaseAsync();
        await using var db = seed.Db;
        var lecturer = seed.Lecturer;
        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(), StructureId = Guid.NewGuid(), CourseId = seed.Course.Id,
            LecturerId = lecturer.Id, AssignedBy = seed.Head.Id,
            SetCount = 4, Deadline = DateTime.UtcNow.AddDays(1)
        };
        ExamSet Paper(string status) => new()
        {
            Id = Guid.NewGuid(), AssignmentId = assignment.Id, StructureId = assignment.StructureId,
            CourseId = assignment.CourseId, CreatedBy = lecturer.Id, IsActive = true,
            Status = status, SetCode = Guid.NewGuid().ToString("N")
        };
        var drafts = Enumerable.Range(0, 3).Select(_ => Paper(ExamSetStatus.Draft)).ToList();
        var inactive = Paper(ExamSetStatus.Official);
        inactive.IsActive = false;
        db.AddRange(assignment, inactive, Paper(ExamSetStatus.Official), Paper(ExamSetStatus.SubmittedForReview),
            Paper(ExamSetStatus.Rejected), Paper(ExamSetStatus.NeedsRevision));
        db.AddRange(drafts);
        await db.SaveChangesAsync();

        (await ExamPaperRules.ValidateSubmissionCountAsync(db, assignment, 2, default)).Should().BeNull();
        foreach (var count in new[] { 1, 3 })
        {
            var result = await new SubmitExamAssignmentCommandHandler(db).Handle(
                new SubmitExamAssignmentCommand(assignment.Id, drafts.Take(count).Select(p => p.Id).ToList(),
                    lecturer.Id, lecturer.Role, changeAssignment), default);
            result.IsSuccess.Should().BeFalse();
            if (count < 2)
                result.Error.Should().Contain("còn thiếu 2 bộ đề");
            else
                result.Error.Should().Contain("vượt giới hạn").And.Contain("bỏ bớt 1 bộ đề");
        }
        var single = await new SubmitExamSetForReviewCommandHandler(db).Handle(
            new SubmitExamSetForReviewCommand(drafts[0].Id, lecturer.Id, lecturer.Role, changeAssignment, assignment.Id), default);
        single.Error.Should().Contain("còn thiếu 2 bộ đề");
        drafts.Should().OnlyContain(p => p.Status == ExamSetStatus.Draft);
        assignment.SetCount = 3;
        (await ExamPaperRules.ValidateSubmissionCountAsync(db, assignment, 1, default)).Should().BeNull();
        assignment.SetCount = 2;
        (await ExamPaperRules.ValidateSubmissionCountAsync(db, assignment, 1, default)).Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "V4-01: CourseQuestionTypes hỗ trợ ArchetypeCode, kiểm định 422 và chặn đổi khi đã tham chiếu (409 QUESTION_TYPE_ARCHETYPE_IN_USE)")]
    public async Task CourseQuestionTypes_ArchetypeValidation_AndInUseConflict()
    {
        var (db, _, head, lecturer, _, _, course, clo1, _, _, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var createHandler = new CreateCourseQuestionTypeCommandHandler(db);
        var updateHandler = new UpdateCourseQuestionTypeCommandHandler(db);
        var listHandler = new GetCourseQuestionTypesQueryHandler(db);

        // Mặc định ORAL_STANDARD khi bỏ trống ArchetypeCode
        var defaultRes = await createHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "DEF", "Loại mặc định", null, 10, head.Id, head.Role), default);
        defaultRes.IsSuccess.Should().BeTrue(defaultRes.Error);
        defaultRes.Value!.ArchetypeCode.Should().Be(QuestionArchetype.OralStandard);

        // Archetype không hợp lệ -> 422 INVALID_QUESTION_ARCHETYPE
        var invalidRes = await createHandler.Handle(
            new CreateCourseQuestionTypeCommand(course.Id, "BAD", "Loại lỗi", null, 11, head.Id, head.Role, "UNKNOWN_ARCHETYPE"), default);
        invalidRes.IsSuccess.Should().BeFalse();
        invalidRes.Error.Should().Contain("INVALID_QUESTION_ARCHETYPE");

        // Chưa tham chiếu -> cho phép đổi ArchetypeCode từ ORAL_STANDARD sang TEXT_WRITING
        var freeUpdate = await updateHandler.Handle(
            new UpdateCourseQuestionTypeCommand(course.Id, defaultRes.Value.Id, "DEF", "Loại mặc định", null, 10, true, head.Id, head.Role, QuestionArchetype.TextWriting), default);
        freeUpdate.IsSuccess.Should().BeTrue(freeUpdate.Error);
        freeUpdate.Value!.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);

        // Gắn 1 ExamQuestion -> đổi ArchetypeCode bị chặn 409 QUESTION_TYPE_ARCHETYPE_IN_USE
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = defaultRes.Value.Id,
            RubricId = rubric.Id,
            Title = "Essay 1",
            Content = "Write an essay about clean architecture.",
            SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var blockedUpdate = await updateHandler.Handle(
            new UpdateCourseQuestionTypeCommand(course.Id, defaultRes.Value.Id, "DEF", "Loại mặc định", null, 10, true, head.Id, head.Role, QuestionArchetype.OralStandard), default);
        blockedUpdate.IsSuccess.Should().BeFalse();
        blockedUpdate.Error.Should().Contain("QUESTION_TYPE_ARCHETYPE_IN_USE");

        // Controller ánh xạ đúng HTTP 409 + errorCode + type
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UpdateCourseQuestionTypeCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(blockedUpdate);
        var controller = new CourseQuestionTypesController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(head.Id, UserRole.DepartmentHead)
        };
        var actionResult = await controller.Update(course.Id, defaultRes.Value.Id, new UpdateCourseQuestionTypeRequest
        {
            Name = "Loại mặc định",
            ArchetypeCode = QuestionArchetype.OralStandard
        });
        var obj = actionResult.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("QUESTION_TYPE_ARCHETYPE_IN_USE");
        problem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/question-type-archetype-in-use");

        // GET list trả đúng ArchetypeCode
        var listRes = await listHandler.Handle(new GetCourseQuestionTypesQuery(course.Id, false, head.Id, head.Role), default);
        listRes.IsSuccess.Should().BeTrue(listRes.Error);
        listRes.Value!.First(x => x.Id == defaultRes.Value.Id).ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
    }

    [Fact(DisplayName = "Khung đề thi thật hỗ trợ 1 Phần chứa nhiều Slot (vị trí câu hỏi) kèm đồng hồ 2 tầng và chuyển giờ dư nội bộ")]
    public async Task OfficialBlueprints_Allows_MultipleSlotsInOneSection_WithCarryOverAndTotalPoints()
    {
        var (db, _, head, _, _, _, course, clo, typeOral, _, typeWriting, _, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var request = new SaveOfficialBlueprintRequest
        {
            Name = "Khung đề chuẩn SE 2 Phần 4 Slot",
            RequiredSetCount = 4,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1: Lý thuyết nền tảng",
                    DurationMinutes = 8,
                    HasStrictSlotTimers = true,
                    AllowSlotCarryOver = true,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Understand, MaxPoints = 2.00m, InputMode = ExamInputMode.VoiceOnly, DurationSeconds = 240 },
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = typeOral.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, MaxPoints = 2.00m, InputMode = ExamInputMode.VoiceOnly, DurationSeconds = 240 }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2: Tình huống và Tự luận",
                    DurationMinutes = 12,
                    HasStrictSlotTimers = false,
                    AllowSlotCarryOver = false,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Hard, BloomLevel = BloomLevel.Analyze, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = true, MaxFollowUpQuestions = 2 },
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = typeWriting.Id, CloId = clo.Id, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Evaluate, MaxPoints = 3.00m, InputMode = ExamInputMode.VoiceOnly }
                    ]
                }
            ]
        };

        var result = await new SaveOfficialBlueprintCommandHandler(db).Handle(
            new SaveOfficialBlueprintCommand(course.Id, request, head.Id, head.Role), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value!.Blueprint.TotalQuestions.Should().Be(4);
        result.Value.Blueprint.DurationMinutes.Should().Be(20);
        result.Value.Blueprint.Sections.Should().HaveCount(2);
        result.Value.Blueprint.Sections[0].Slots.Should().HaveCount(2);
        result.Value.Blueprint.Sections[0].AllowSlotCarryOver.Should().BeTrue();
        result.Value.Blueprint.Sections[1].Slots.Should().HaveCount(2);
        result.Value.Blueprint.Sections.SelectMany(s => s.Slots).Select(s => s.GlobalOrderIndex)
            .Should().Equal(1, 2, 3, 4);
    }

    [Fact(DisplayName = "V4-02: OfficialBlueprints kiểm định đủ 10 mã lỗi 422 của Contract v2.0 kèm ProblemDetails errorCode và type")]
    public async Task OfficialBlueprints_EnforcesAll10ContractV2ValidationCodes()
    {
        var (db, _, head, _, _, _, course, clo1, typeOral, typeStimulus, typeWriting, typeReproduction, typeAudioPrompt, _) = await SeedBaseAsync();
        await using var _ = db;

        var handler = new SaveOfficialBlueprintCommandHandler(db);

        async Task AssertFailsWithCodeAsync(SaveOfficialBlueprintRequest req, string expectedCode, string expectedSlug)
        {
            var res = await handler.Handle(new SaveOfficialBlueprintCommand(course.Id, req, head.Id, head.Role), default);
            res.IsSuccess.Should().BeFalse($"Expected failure {expectedCode}");
            res.Error.Should().Contain(expectedCode);

            var senderMock = new Mock<ISender>();
            senderMock.Setup(s => s.Send(It.IsAny<SaveOfficialBlueprintCommand>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(res);
            var ctrl = new OfficialBlueprintsController(senderMock.Object)
            {
                ControllerContext = BuildControllerContext(head.Id, UserRole.DepartmentHead)
            };
            var action = await ctrl.Save(course.Id, req);
            var obj = action.Should().BeOfType<ObjectResult>().Subject;
            obj.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
            var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
            problem.Extensions["errorCode"].Should().Be(expectedCode);
            problem.Type.Should().Be($"https://oralexam.fpt.edu.vn/errors/{expectedSlug}");
        }

        // 1. SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP1",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    HasStrictSlotTimers = false, AllowSlotCarryOver = true,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly }]
                }
            ]
        }, "SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS", "slot-carry-over-requires-strict-timers");

        // 2. SLOT_TIMER_REQUIRED
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP2",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    HasStrictSlotTimers = true,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, DurationSeconds = 10 }]
                }
            ]
        }, "SLOT_TIMER_REQUIRED", "slot-timer-required");

        // 3. SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP3",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    HasStrictSlotTimers = false,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, DurationSeconds = 120 }]
                }
            ]
        }, "SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED", "slot-timer-forbidden-when-section-untimed");

        // 4. SLOT_TIMER_EXCEEDS_SECTION_DURATION
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP4",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 2,
                    HasStrictSlotTimers = true,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, DurationSeconds = 140 }
                    ]
                }
            ]
        }, "SLOT_TIMER_EXCEEDS_SECTION_DURATION", "slot-timer-exceeds-section-duration");

        // 5. INVALID_PREP_SECONDS
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP5",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeOral.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, PrepSeconds = 601 }]
                }
            ]
        }, "INVALID_PREP_SECONDS", "invalid-prep-seconds");

        // 6. INVALID_SUB_ITEMS_CORRIDOR (STIMULUS_MULTI_ORAL thiếu minSubItems >= 1 và AUDIO_PROMPT_ORAL thiếu minSubItems >= 1)
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP6a",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeStimulus.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, MinSubItems = 0, MaxSubItems = 3 }]
                }
            ]
        }, "INVALID_SUB_ITEMS_CORRIDOR", "invalid-sub-items-corridor");

        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP6b",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeAudioPrompt.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, MinSubItems = 0, MaxSubItems = 2 }]
                }
            ]
        }, "INVALID_SUB_ITEMS_CORRIDOR", "invalid-sub-items-corridor");

        // 7. INVALID_MAX_AUDIO_PLAYS
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP7",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 10,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeStimulus.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, MinSubItems = 1, MaxSubItems = 3, MaxAudioPlays = 6 }]
                }
            ]
        }, "INVALID_MAX_AUDIO_PLAYS", "invalid-max-audio-plays");

        // 8. ARCHETYPE_GRADING_MODE_MISMATCH (TEXT_WRITING dùng TRANSCRIPT_RUBRIC hoặc bật HasFollowUp)
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP8a",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 20,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeWriting.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, GradingMode = SlotGradingMode.TranscriptRubric }]
                }
            ]
        }, "ARCHETYPE_GRADING_MODE_MISMATCH", "archetype-grading-mode-mismatch");

        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP8b",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 20,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeWriting.Id, CloId = clo1.Id, MaxPoints = 10m, InputMode = ExamInputMode.VoiceOnly, HasFollowUp = true, MaxFollowUpQuestions = 1 }]
                }
            ]
        }, "ARCHETYPE_GRADING_MODE_MISMATCH", "archetype-grading-mode-mismatch");

        // 9. CONTEXT_SOURCE_SLOT_REQUIRED
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP9",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 15,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeWriting.Id, CloId = clo1.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2, Title = "Sec 2", DurationMinutes = 15,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeReproduction.Id, CloId = clo1.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly }]
                }
            ]
        }, "CONTEXT_SOURCE_SLOT_REQUIRED", "context-source-slot-required");

        // 10. SLOT_DAG_CYCLE_OR_BACKWARD_REF (trỏ về chính nó hoặc slot đứng sau)
        await AssertFailsWithCodeAsync(new SaveOfficialBlueprintRequest
        {
            Name = "BP10",
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1, Title = "Sec 1", DurationMinutes = 15,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeReproduction.Id, CloId = clo1.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly, ContextSourceGlobalOrderIndex = 1 }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2, Title = "Sec 2", DurationMinutes = 15,
                    Slots = [new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeWriting.Id, CloId = clo1.Id, MaxPoints = 5m, InputMode = ExamInputMode.VoiceOnly }]
                }
            ]
        }, "SLOT_DAG_CYCLE_OR_BACKWARD_REF", "slot-dag-cycle-or-backward-ref");
    }

    [Fact(DisplayName = "V4-03: OfficialBlueprints tự điền GradingMode theo Archetype và ánh xạ contextSourceGlobalOrderIndex sang Slot.Id cho cả tạo mới và auto-versioning v1 -> v2")]
    public async Task OfficialBlueprints_DefaultGradingMode_AndContextSourceMappingAcrossVersions()
    {
        var (db, _, head, lecturer, _, _, course, clo1, _, typeStimulus, typeWriting, typeReproduction, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var handler = new SaveOfficialBlueprintCommandHandler(db);

        SaveOfficialBlueprintRequest BuildV4Request(string name) => new()
        {
            Name = name,
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1: Đọc Nghe",
                    DurationMinutes = 10,
                    HasStrictSlotTimers = true,
                    AllowSlotCarryOver = true,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = typeStimulus.Id,
                            CloId = clo1.Id,
                            Difficulty = QuestionDifficulty.Medium,
                            MaxPoints = 4.00m,
                            InputMode = ExamInputMode.VoiceOnly,
                            DurationSeconds = 600,
                            PrepSeconds = 60,
                            MinSubItems = 2,
                            MaxSubItems = 4,
                            GradingMode = null,
                            MaxAudioPlays = 2,
                            AllowNotepad = true,
                            KeepStimulusVisible = true
                        }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 2,
                    Title = "Phần 2: Viết",
                    DurationMinutes = 15,
                    HasStrictSlotTimers = true,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = typeWriting.Id,
                            CloId = clo1.Id,
                            Difficulty = QuestionDifficulty.Medium,
                            MaxPoints = 3.00m,
                            InputMode = ExamInputMode.VoiceOnly,
                            DurationSeconds = 900,
                            GradingMode = null
                        }
                    ]
                },
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 3,
                    Title = "Phần 3: Tái hiện bài viết",
                    DurationMinutes = 10,
                    HasStrictSlotTimers = false,
                    AllowSlotCarryOver = false,
                    Slots =
                    [
                        new SaveOfficialBlueprintSlotInput
                        {
                            SlotOrderInSection = 1,
                            QuestionTypeId = typeReproduction.Id,
                            CloId = clo1.Id,
                            Difficulty = QuestionDifficulty.Hard,
                            MaxPoints = 3.00m,
                            InputMode = ExamInputMode.VoiceOnly,
                            ContextSourceGlobalOrderIndex = 2,
                            GradingMode = null,
                            KeepStimulusVisible = false
                        }
                    ]
                }
            ]
        };

        // Tạo v1
        var v1 = await handler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildV4Request("PEN401 v1"), head.Id, head.Role), default);
        v1.IsSuccess.Should().BeTrue(v1.Error);
        var v1Slots = v1.Value!.Blueprint.Sections.SelectMany(s => s.Slots).OrderBy(s => s.GlobalOrderIndex).ToList();
        v1Slots.Should().HaveCount(3);
        v1Slots[0].GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
        v1Slots[0].ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        v1Slots[0].MaxAudioPlays.Should().Be(2);
        v1Slots[0].AllowNotepad.Should().BeTrue();
        v1Slots[1].GradingMode.Should().Be(SlotGradingMode.TextRubric);
        v1Slots[2].GradingMode.Should().Be(SlotGradingMode.CrossBlockCheck);
        v1Slots[2].ContextSourceSlotId.Should().Be(v1Slots[1].Id);
        v1Slots[2].ContextSourceGlobalOrderIndex.Should().Be(2);
        v1Slots[2].KeepStimulusVisible.Should().BeFalse();

        // Đánh dấu v1 đã bị tham chiếu bởi 1 ExamSet -> lưu lại phải auto-version lên v2 với ContextSourceSlotId mới của v2
        db.ExamSets.Add(new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = v1.Value.Blueprint.Id,
            SetCode = "DE_REF_V1",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        var v2 = await handler.Handle(new SaveOfficialBlueprintCommand(course.Id, BuildV4Request("PEN401 v2"), head.Id, head.Role), default);
        v2.IsSuccess.Should().BeTrue(v2.Error);
        v2.Value!.CreatedNewVersion.Should().BeTrue();
        v2.Value.Blueprint.Version.Should().Be(2);
        var v2Slots = v2.Value.Blueprint.Sections.SelectMany(s => s.Slots).OrderBy(s => s.GlobalOrderIndex).ToList();
        v2Slots[2].ContextSourceSlotId.Should().Be(v2Slots[1].Id);
        v2Slots[2].ContextSourceSlotId.Should().NotBe(v1Slots[1].Id);
        v2Slots[2].ContextSourceGlobalOrderIndex.Should().Be(2);
    }

    [Fact(DisplayName = "V4-04: QuestionsController upload-audio dùng Form DTO an toàn Swagger 200, kiểm tra Magic Bytes 6 định dạng, 413/415, lưu private R2 và cấp preview-url theo RBAC")]
    public async Task QuestionsAudio_SwaggerGuard_MagicBytes_PrivateR2_AndPreviewRbac()
    {
        // 1. Swagger 200 guard: UploadQuestionAudio dùng Form DTO (KHÔNG dùng bare [FromForm] IFormFile) & GetQuestionAudioPreviewUrl cho phép admin
        var uploadMethod = typeof(QuestionsController).GetMethod(nameof(QuestionsController.UploadQuestionAudio));
        uploadMethod.Should().NotBeNull();
        uploadMethod!.GetParameters().Should().ContainSingle(p =>
            p.ParameterType == typeof(UploadQuestionAudioFormRequest)
            && p.GetCustomAttribute<FromFormAttribute>() != null);
        uploadMethod.GetParameters().Should().NotContain(p =>
            typeof(IFormFile).IsAssignableFrom(p.ParameterType)
            && p.GetCustomAttribute<FromFormAttribute>() != null);

        var previewMethod = typeof(QuestionsController).GetMethod(nameof(QuestionsController.GetQuestionAudioPreviewUrl));
        previewMethod.Should().NotBeNull();
        var previewAuth = previewMethod!.GetCustomAttribute<AuthorizeAttribute>();
        previewAuth.Should().NotBeNull();
        previewAuth!.Roles.Should().Contain("admin").And.Contain("department_head").And.Contain("lecturer");

        // 2. Magic Bytes 6 định dạng thật
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x1A, 0x45, 0xDF, 0xA3, 0x01]).Should().Be((".webm", "audio/webm"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]).Should().Be((".mp3", "audio/mpeg"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB, 0x90, 0x00]).Should().Be((".mp3", "audio/mpeg"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]).Should().Be((".wav", "audio/wav"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x4F, 0x67, 0x67, 0x53, 0x00]).Should().Be((".ogg", "audio/ogg"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x0C, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20]).Should().Be((".m4a", "audio/mp4"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x66, 0x4C, 0x61, 0x43, 0x00]).Should().Be((".flac", "audio/flac"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).Should().Be((null, null));

        var (db, admin, head, lecturer, otherLecturer, _, course, clo1, _, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var storageMock = new Mock<IStorageService>();
        storageMock.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()))
            .ReturnsAsync((Stream _, string key, string _) => key);
        storageMock.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.private.test/{key}?sig=1", key, DateTime.UtcNow.Add(ttl)));

        var uploadHandler = new UploadQuestionAudioCommandHandler(storageMock.Object, db);

        // 3. Quá 25 MB -> 413 PAYLOAD_TOO_LARGE
        using var smallStream = new MemoryStream([0x49, 0x44, 0x33, 0x04, 0x00]);
        var tooLarge = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            smallStream, "big.mp3", "audio/mpeg", UploadQuestionAudioCommandHandler.MaxAudioBytes + 1, course.Id, lecturer.Id, lecturer.Role), default);
        tooLarge.IsSuccess.Should().BeFalse();
        tooLarge.Error.Should().StartWith("PAYLOAD_TOO_LARGE:");

        // 4. Giả mạo PNG đổi đuôi .mp3 -> 415 UNSUPPORTED_AUDIO_MEDIA_TYPE
        using var fakeStream = new MemoryStream([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var badMime = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            fakeStream, "fake.mp3", "audio/mpeg", fakeStream.Length, course.Id, lecturer.Id, lecturer.Role), default);
        badMime.IsSuccess.Should().BeFalse();
        badMime.Error.Should().StartWith("UNSUPPORTED_AUDIO_MEDIA_TYPE:");

        // 5. Upload hợp lệ -> objectKey private exam-media/questions/{courseId}/{uuid}.mp3 + presigned 5 phút
        using var mp3Stream = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        var uploaded = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            mp3Stream, "case.mp3", "audio/mpeg", mp3Stream.Length, course.Id, lecturer.Id, lecturer.Role), default);
        uploaded.IsSuccess.Should().BeTrue(uploaded.Error);
        uploaded.Value!.AudioObjectKey.Should().StartWith($"exam-media/questions/{course.Id:D}/").And.EndWith(".mp3");
        uploaded.Value.PreviewUrl.Should().Contain(uploaded.Value.AudioObjectKey);
        uploaded.Value.ContentType.Should().Be("audio/mpeg");

        // 6. GetQuestionAudioPreviewUrl (cả question audio lẫn itemId TTS, kiểm tra RBAC)
        var qId = Guid.NewGuid();
        var itemId = Guid.NewGuid();
        var validItemTtsKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000101.mp3";
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = qId,
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeStimulus.Id,
            RubricId = rubric.Id,
            Title = "Audio Case",
            Content = "Listen and answer.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = uploaded.Value.AudioObjectKey,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = itemId,
                    ExamQuestionId = qId,
                    OrderIndex = 1,
                    PromptText = "Question 1",
                    InternalWeight = 1.00m,
                    PromptTtsAudioKey = validItemTtsKey
                }
            ]
        });
        await db.SaveChangesAsync();

        var previewHandler = new GetQuestionAudioPreviewUrlQueryHandler(db, storageMock.Object);

        var adminPreview = await previewHandler.Handle(new GetQuestionAudioPreviewUrlQuery(qId, null, admin.Id, admin.Role), default);
        adminPreview.IsSuccess.Should().BeTrue(adminPreview.Error);
        adminPreview.Value!.AudioObjectKey.Should().Be(uploaded.Value.AudioObjectKey);

        var headItemPreview = await previewHandler.Handle(new GetQuestionAudioPreviewUrlQuery(qId, itemId, head.Id, head.Role), default);
        headItemPreview.IsSuccess.Should().BeTrue(headItemPreview.Error);
        headItemPreview.Value!.AudioObjectKey.Should().Be(validItemTtsKey);

        var deniedOtherLecturer = await previewHandler.Handle(new GetQuestionAudioPreviewUrlQuery(qId, null, otherLecturer.Id, otherLecturer.Role), default);
        deniedOtherLecturer.IsSuccess.Should().BeFalse();
        deniedOtherLecturer.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact(DisplayName = "V4-05: QuestionBank Create/Update/GetById/GetList hỗ trợ AudioObjectKey, AuthoringConfigJson (<=8KB), ExamQuestionItems và kiểm định 422")]
    public async Task QuestionBank_Crud_SubItems_AuthoringConfigJson_AndListProjection()
    {
        var (db, _, _, lecturer, _, _, course, clo1, _, typeStimulus, _, _, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var createHandler = new CreateDraftQuestionCommandHandler(db);
        var mutateHandler = new MutateQuestionCommandHandler(db);
        var detailHandler = new GetQuestionByIdQueryHandler(db);
        var listHandler = new GetQuestionsQueryHandler(db);

        // JSON không hợp lệ -> INVALID_AUTHORING_CONFIG_JSON
        var badJson = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Bad JSON", "Prompt", new string('S', 60), ["k1"], QuestionDifficulty.Medium,
            BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, BuildValidRubricDraft(),
            CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AuthoringConfigJson: "{invalid-json"), default);
        badJson.IsSuccess.Should().BeFalse();
        badJson.Error.Should().Contain("INVALID_AUTHORING_CONFIG_JSON");

        // JSON > 8KB -> INVALID_AUTHORING_CONFIG_JSON
        var hugeJson = $"{{\"pad\":\"{new string('x', 8200)}\"}}";
        var tooBigJson = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Huge JSON", "Prompt", new string('S', 60), ["k1"], QuestionDifficulty.Medium,
            BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, BuildValidRubricDraft(),
            CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AuthoringConfigJson: hugeJson), default);
        tooBigJson.IsSuccess.Should().BeFalse();
        tooBigJson.Error.Should().Contain("INVALID_AUTHORING_CONFIG_JSON");

        // Sub-items trùng orderIndex hoặc weight <= 0 -> INVALID_QUESTION_ITEMS
        var badItems = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Bad Items", "Prompt", new string('S', 60), ["k1"], QuestionDifficulty.Medium,
            BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, BuildValidRubricDraft(),
            CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            Items:
            [
                new ExamQuestionItemInput(1, "Sub 1", "Ans 1", "Note 1", 1.00m),
                new ExamQuestionItemInput(1, "Sub dup", "Ans 2", "Note 2", 1.00m)
            ]), default);
        badItems.IsSuccess.Should().BeFalse();
        badItems.Error.Should().Contain("INVALID_QUESTION_ITEMS");

        // Tạo hợp lệ với 3 câu con + audioObjectKey + authoringConfigJson
        var stimulusAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000201.mp3";
        var created = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Case Study Audio", "Read and listen.", new string('S', 60), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(),
            CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AudioObjectKey: stimulusAudioKey,
            AuthoringConfigJson: "{\"allowHighlight\":true}",
            Items:
            [
                new ExamQuestionItemInput(1, "Sub Q1", "Exp 1", "Note 1", 1.00m),
                new ExamQuestionItemInput(2, "Sub Q2", "Exp 2", "Note 2", 2.00m),
                new ExamQuestionItemInput(3, "Sub Q3", "Exp 3", "Note 3", 1.00m)
            ]), default);
        created.IsSuccess.Should().BeTrue(created.Error);

        var detail = await detailHandler.Handle(new GetQuestionByIdQuery(created.Value, lecturer.Id, lecturer.Role), default);
        detail.IsSuccess.Should().BeTrue(detail.Error);
        detail.Value!.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        detail.Value.HasAudio.Should().BeTrue();
        detail.Value.AudioObjectKey.Should().Be(stimulusAudioKey);
        detail.Value.AuthoringConfigJson.Should().Be("{\"allowHighlight\":true}");
        detail.Value.ItemCount.Should().Be(3);
        detail.Value.Items.Should().HaveCount(3);

        var list = await listHandler.Handle(new GetQuestionsQuery(CourseId: course.Id, UsageScope: "exam", ActorId: lecturer.Id, ActorRole: lecturer.Role), default);
        list.IsSuccess.Should().BeTrue(list.Error);
        var summary = list.Value!.Items.Single(x => x.Id == created.Value);
        summary.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        summary.HasAudio.Should().BeTrue();
        summary.ItemCount.Should().Be(3);

        // Cập nhật draft: thay danh sách 3 items -> 2 items và xóa audio
        var updated = await mutateHandler.Handle(new MutateQuestionCommand(
            created.Value,
            lecturer.Id,
            lecturer.Role,
            QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Case Study Updated", "Updated content", new string('U', 60), ["k1"],
                QuestionDifficulty.Medium, BloomLevel.Apply, BuildValidRubricDraft("Rubric updated"), clo1.Id,
                QuestionTypeId: typeStimulus.Id,
                AuthoringConfigJson: "{\"allowHighlight\":false}",
                Items:
                [
                    new ExamQuestionItemInput(1, "New Q1", "New Exp 1", null, 1.50m),
                    new ExamQuestionItemInput(2, "New Q2", "New Exp 2", null, 1.50m)
                ],
                ClearAudio: true)), default);
        updated.IsSuccess.Should().BeTrue(updated.Error);

        var updatedDetail = await detailHandler.Handle(new GetQuestionByIdQuery(created.Value, lecturer.Id, lecturer.Role), default);
        updatedDetail.IsSuccess.Should().BeTrue(updatedDetail.Error);
        updatedDetail.Value!.HasAudio.Should().BeFalse();
        updatedDetail.Value.AudioObjectKey.Should().BeNull();
        updatedDetail.Value.ItemCount.Should().Be(2);
        updatedDetail.Value.Items!.Select(i => i.PromptText).Should().Equal("New Q1", "New Q2");
    }

    [Fact(DisplayName = "V4-06: GetAvailableExamSetQuestions với ?slotId lọc đúng hành lang [minSubItems..maxSubItems] và bắt buộc Audio khi maxAudioPlays != null")]
    public async Task AvailableExamSetQuestions_SlotFilter_EnforcesSubItemsRangeAndAudioRequirement()
    {
        var (db, _, head, lecturer, _, _, course, clo1, _, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var bpRes = await bpHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Listening Blueprint",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Listening Part",
                        DurationMinutes = 15,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeStimulus.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                MinSubItems = 2,
                                MaxSubItems = 3,
                                MaxAudioPlays = 2
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);
        var slotId = bpRes.Value!.Blueprint.Sections[0].Slots[0].Id;

        ExamQuestion MakeQuestion(string title, int itemCount, string? audioKey)
        {
            var qId = Guid.NewGuid();
            return new ExamQuestion
            {
                Id = qId,
                CourseId = course.Id,
                CloId = clo1.Id,
                QuestionTypeId = typeStimulus.Id,
                RubricId = rubric.Id,
                Title = title,
                Content = "Listening case prompt",
                SampleAnswer = new string('A', 60),
                Difficulty = QuestionDifficulty.Medium,
                BloomLevel = BloomLevel.Apply,
                AudioObjectKey = audioKey,
                SubmittedBy = head.Id,
                ApprovalStatus = ApprovalStatus.Approved,
                BankCurationStatus = BankCurationStatus.BankReady,
                IsActive = true,
                Items = Enumerable.Range(1, itemCount).Select(idx => new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    ExamQuestionId = qId,
                    OrderIndex = idx,
                    PromptText = $"Sub {idx}",
                    InternalWeight = 1.00m
                }).ToList()
            };
        }

        var qTooFew = MakeQuestion("Q_TooFew", 1, $"exam-media/questions/{course.Id:D}/00000000000000000000000000000301.mp3");
        var qNoAudio = MakeQuestion("Q_NoAudio", 2, null);
        var qValid = MakeQuestion("Q_Valid", 2, $"exam-media/questions/{course.Id:D}/00000000000000000000000000000302.mp3");
        var qTooMany = MakeQuestion("Q_TooMany", 4, $"exam-media/questions/{course.Id:D}/00000000000000000000000000000303.mp3");
        db.ExamQuestions.AddRange(qTooFew, qNoAudio, qValid, qTooMany);
        await db.SaveChangesAsync();

        var queryHandler = new GetAvailableExamSetQuestionsQueryHandler(db);
        var avail = await queryHandler.Handle(new GetAvailableExamSetQuestionsQuery(
            bpRes.Value.Blueprint.Id, lecturer.Id, lecturer.Role, SlotId: slotId), default);
        avail.IsSuccess.Should().BeTrue(avail.Error);
        avail.Value!.Items.Should().ContainSingle();
        avail.Value.Items[0].QuestionId.Should().Be(qValid.Id);
        avail.Value.Items[0].ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        avail.Value.Items[0].HasAudio.Should().BeTrue();
        avail.Value.Items[0].ItemCount.Should().Be(2);
    }

    [Fact(DisplayName = "V4-07: ExamSet deep-clone ExamQuestionItems sang PaperCopy, kiểm định inline 422 đúng định dạng UNPROCESSABLE:<CODE> và PromotePaperQuestions clone đủ Items")]
    public async Task ExamSet_DeepClone_InlineValidation_CurationProblem_AndPromoteClone()
    {
        var (db, _, head, lecturer, _, _, course, clo1, _, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var bpRes = await bpHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "V4 Multi-Item Blueprint",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeStimulus.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                MinSubItems = 2,
                                MaxSubItems = 3,
                                MaxAudioPlays = 2
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Part 2",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeStimulus.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                MinSubItems = 2,
                                MaxSubItems = 3,
                                MaxAudioPlays = 2
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);
        var structureId = bpRes.Value!.Blueprint.Id;
        var slot1 = bpRes.Value.Blueprint.Sections[0].Slots[0];
        var slot2 = bpRes.Value.Blueprint.Sections[1].Slots[0];

        var bankQuestionId = Guid.NewGuid();
        var bankItem1Id = Guid.NewGuid();
        var bankItem2Id = Guid.NewGuid();
        var bankAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000401.mp3";
        var inlineBadCountAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000402.mp3";
        var inlineOkAudioKey = $"exam-media/questions/{course.Id:D}/00000000000000000000000000000403.mp3";
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = bankQuestionId,
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeStimulus.Id,
            RubricId = rubric.Id,
            Title = "Bank Stimulus Q",
            Content = "Bank reading & listening passage.",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = bankAudioKey,
            AuthoringConfigJson = "{\"theme\":\"case\"}",
            SubmittedBy = head.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            BankCurationStatus = BankCurationStatus.BankReady,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem { Id = bankItem1Id, ExamQuestionId = bankQuestionId, OrderIndex = 1, PromptText = "Bank sub 1", ExpectedAnswer = "E1", ScoringNotes = "N1", InternalWeight = 1.00m },
                new ExamQuestionItem { Id = bankItem2Id, ExamQuestionId = bankQuestionId, OrderIndex = 2, PromptText = "Bank sub 2", ExpectedAnswer = "E2", ScoringNotes = "N2", InternalWeight = 2.00m }
            ]
        });
        await db.SaveChangesAsync();

        var createSetHandler = new CreateExamSetCommandHandler(db);

        // 1. Inline thiếu Audio khi Slot có MaxAudioPlays != null -> UNPROCESSABLE:QUESTION_AUDIO_REQUIRED_FOR_SLOT
        var missingAudioRes = await createSetHandler.Handle(new CreateExamSetCommand(
            structureId, course.Id, null, "DE_NO_AUDIO", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline no audio",
                    Content = "Passage without audio",
                    SampleAnswer = new string('M', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeStimulus.Id,
                    Rubric = BuildValidRubricDraft(),
                    AudioObjectKey = null,
                    Items =
                    [
                        new ExamQuestionItemInput(1, "S1", "E1", null, 1m),
                        new ExamQuestionItemInput(2, "S2", "E2", null, 1m)
                    ]
                }
            ],
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1.Id, bankQuestionId)]), default);
        missingAudioRes.IsSuccess.Should().BeFalse();
        missingAudioRes.Error.Should().StartWith("UNPROCESSABLE:QUESTION_AUDIO_REQUIRED_FOR_SLOT:");

        // 2. Inline sai số câu con (chỉ 1 item khi Slot yêu cầu [2..3]) -> UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE
        var outOfRangeRes = await createSetHandler.Handle(new CreateExamSetCommand(
            structureId, course.Id, null, "DE_BAD_COUNT", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline 1 item",
                    Content = "Passage with 1 sub-item",
                    SampleAnswer = new string('M', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeStimulus.Id,
                    Rubric = BuildValidRubricDraft(),
                    AudioObjectKey = inlineBadCountAudioKey,
                    Items = [new ExamQuestionItemInput(1, "Only 1", "E1", null, 1m)]
                }
            ],
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1.Id, bankQuestionId)]), default);
        outOfRangeRes.IsSuccess.Should().BeFalse();
        outOfRangeRes.Error.Should().StartWith("UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE:");

        // OfficialExamCurationController ánh xạ đúng 422 + extensions["errorCode"] + type
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UpdateExamSetCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(outOfRangeRes);
        var curationController = new OfficialExamCurationController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(lecturer.Id, UserRole.Lecturer)
        };
        var curationResult = await curationController.UpdateExamSet(Guid.NewGuid(), new UpdateExamSetRequest());
        var obj = curationResult.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("SUB_ITEMS_COUNT_OUT_OF_RANGE");
        problem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/sub-items-count-out-of-range");

        // 3. Tạo bộ đề hợp lệ gồm 1 câu Ngân hàng (Slot 1) + 1 câu Inline tạo tay (Slot 2)
        var validSetRes = await createSetHandler.Handle(new CreateExamSetCommand(
            structureId, course.Id, null, "DE_V4_OK", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline V4 OK",
                    Content = "Inline listening passage",
                    SampleAnswer = new string('I', 60),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeStimulus.Id,
                    Rubric = BuildValidRubricDraft("Rubric inline"),
                    AudioObjectKey = inlineOkAudioKey,
                    AuthoringConfigJson = "{\"accent\":\"en-GB\"}",
                    Items =
                    [
                        new ExamQuestionItemInput(1, "Inline sub 1", "IE1", "IN1", 1.00m),
                        new ExamQuestionItemInput(2, "Inline sub 2", "IE2", "IN2", 1.50m)
                    ]
                }
            ],
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1.Id, bankQuestionId)]), default);
        validSetRes.IsSuccess.Should().BeTrue(validSetRes.Error);
        validSetRes.Value!.Questions.Should().HaveCount(2);

        // Kiểm chứng Deep-Clone PaperCopy độc lập trên Slot 1 (bank) và Slot 2 (inline)
        var q1Dto = validSetRes.Value.Questions[0];
        q1Dto.QuestionId.Should().NotBe(bankQuestionId);
        q1Dto.IsBankQuestion.Should().BeTrue();
        q1Dto.ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);
        q1Dto.HasAudio.Should().BeTrue();
        q1Dto.AudioObjectKey.Should().Be(bankAudioKey);
        q1Dto.AuthoringConfigJson.Should().Be("{\"theme\":\"case\"}");
        q1Dto.ItemCount.Should().Be(2);
        q1Dto.Items.Select(i => i.Id).Should().NotContain(bankItem1Id).And.NotContain(bankItem2Id);
        q1Dto.Items.Select(i => i.PromptText).Should().Equal("Bank sub 1", "Bank sub 2");

        var q2Dto = validSetRes.Value.Questions[1];
        q2Dto.StructureSlotId.Should().Be(slot2.Id);
        q2Dto.IsBankQuestion.Should().BeFalse();
        q2Dto.ItemCount.Should().Be(2);
        q2Dto.AudioObjectKey.Should().Be(inlineOkAudioKey);

        // Kiểm chứng GetExamSetById & GetExamSets trả đủ Items, HasAudio, ItemCount, ArchetypeCode
        var byId = await new GetExamSetByIdQueryHandler(db).Handle(
            new GetExamSetByIdQuery(validSetRes.Value.Id, lecturer.Id, lecturer.Role), default);
        byId.IsSuccess.Should().BeTrue(byId.Error);
        byId.Value!.Questions[0].Items.Should().HaveCount(2);
        byId.Value.Questions[0].ArchetypeCode.Should().Be(QuestionArchetype.StimulusMultiOral);

        var listSets = await new GetExamSetsQueryHandler(db).Handle(
            new GetExamSetsQuery(CourseId: course.Id, ActorUserId: lecturer.Id, ActorRole: lecturer.Role), default);
        listSets.IsSuccess.Should().BeTrue(listSets.Error);
        listSets.Value!.Single(s => s.Id == validSetRes.Value.Id).Questions[1].ItemCount.Should().Be(2);

        // 4. Đưa bộ đề sang OFFICIAL và chạy PromotePaperQuestions -> bản nạp kho phải clone đủ ExamQuestionItems + AudioObjectKey + AuthoringConfigJson
        var trackedSet = await db.ExamSets.SingleAsync(s => s.Id == validSetRes.Value.Id);
        trackedSet.Status = ExamSetStatus.Official;
        await db.SaveChangesAsync();

        var promoteRes = await new PromotePaperQuestionsCommandHandler(db).Handle(
            new PromotePaperQuestionsCommand(validSetRes.Value.Id, [q2Dto.QuestionId], head.Id, head.Role), default);
        promoteRes.IsSuccess.Should().BeTrue(promoteRes.Error);

        var promotedBankQuestion = await db.ExamQuestions.AsNoTracking()
            .Include(q => q.Items)
            .FirstOrDefaultAsync(q =>
                !q.IsPaperCopy
                && q.BankCurationStatus == BankCurationStatus.CuratedIntoBank
                && q.ApprovalStatus == ApprovalStatus.Approved
                && q.OriginQuestionId == q2Dto.SourceQuestionId);
        promotedBankQuestion.Should().NotBeNull();
        promotedBankQuestion!.AudioObjectKey.Should().Be(inlineOkAudioKey);
        promotedBankQuestion.AuthoringConfigJson.Should().Be("{\"accent\":\"en-GB\"}");
        promotedBankQuestion.Items.Should().HaveCount(2);
        promotedBankQuestion.Items.Select(i => i.Id).Should().NotContain(q2Dto.Items.Select(i => i.Id));
        promotedBankQuestion.Items.OrderBy(i => i.OrderIndex).Select(i => i.PromptText).Should().Equal("Inline sub 1", "Inline sub 2");
    }

    [Fact(DisplayName = "V4-08: Red-Team Magic Bytes chặn UTF-16LE BOM, MP3 sai Layer/Bitrate/SampleRate, ftypheic/box<12; UploadQuestionAudio bắt buộc courseId và xác thực actor/quyền môn")]
    public async Task UploadQuestionAudio_StrictMagicBytes_AndMandatoryCourseScopedAuth()
    {
        // 1. Magic Bytes chặt cho MP3 (MPEG Layer III) và M4A/MP4 (ftyp allowlist)
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFE, 0x00, 0x00]).Should().Be((null, null), "UTF-16LE BOM không phải MP3");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFE, 0x90, 0x00]).Should().Be((null, null), "UTF-16LE BOM không phải Layer III");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB]).Should().Be((null, null), "Header MPEG < 4 byte không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFC, 0x90, 0x00]).Should().Be((null, null), "MPEG Layer II không phải MP3");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB, 0x00, 0x00]).Should().Be((null, null), "Bitrate 0000 không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB, 0xF0, 0x00]).Should().Be((null, null), "Bitrate 1111 không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB, 0x9C, 0x00]).Should().Be((null, null), "Sample rate 11 (reserved) không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xFB, 0x90, 0x00]).Should().Be((".mp3", "audio/mpeg"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0xFF, 0xF3, 0x64, 0x00]).Should().Be((".mp3", "audio/mpeg"));

        // ftyp: chỉ cho phép audio-safe major brand + big-endian box size >= 12 và <= độ dài tệp
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x0C, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]).Should().Be((null, null), "ftypheic là ảnh HEIC, không phải audio");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x0C, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]).Should().Be((null, null), "ftypavif là ảnh AVIF, không phải audio");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x08, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20]).Should().Be((null, null), "ftyp box size < 12 không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20]).Should().Be((null, null), "ftyp box size > độ dài tệp thực tế phải bị từ chối");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x0C, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20]).Should().Be((".m4a", "audio/mp4"));
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x00, 0x00, 0x00, 0x0C, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32]).Should().Be((".m4a", "audio/mp4"));

        // 2. UploadQuestionAudio bắt buộc courseId + xác thực actor/course ownership, tuyệt đối không lưu vào general/
        var (db, _, _, lecturer, otherLecturer, _, course, _, _, _, _, _, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var storageMock = new Mock<IStorageService>();
        var uploadHandler = new UploadQuestionAudioCommandHandler(storageMock.Object, db);

        using var validMp3A = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
        var missingCourse = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            validMp3A, "ok.mp3", "audio/mpeg", validMp3A.Length, CourseId: null, ActorUserId: lecturer.Id, ActorRole: lecturer.Role), default);
        missingCourse.IsSuccess.Should().BeFalse();
        missingCourse.Error.Should().StartWith("VALIDATION: COURSE_ID_REQUIRED:");

        using var validMp3B = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
        var emptyCourse = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            validMp3B, "ok.mp3", "audio/mpeg", validMp3B.Length, CourseId: Guid.Empty, ActorUserId: lecturer.Id, ActorRole: lecturer.Role), default);
        emptyCourse.IsSuccess.Should().BeFalse();
        emptyCourse.Error.Should().StartWith("VALIDATION: COURSE_ID_REQUIRED:");

        using var validMp3C = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
        var missingActor = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            validMp3C, "ok.mp3", "audio/mpeg", validMp3C.Length, CourseId: course.Id, ActorUserId: Guid.Empty, ActorRole: lecturer.Role), default);
        missingActor.IsSuccess.Should().BeFalse();
        missingActor.Error.Should().StartWith("FORBIDDEN:");

        using var validMp3D = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]);
        var unauthorizedLecturer = await uploadHandler.Handle(new UploadQuestionAudioCommand(
            validMp3D, "ok.mp3", "audio/mpeg", validMp3D.Length, CourseId: course.Id, ActorUserId: otherLecturer.Id, ActorRole: otherLecturer.Role), default);
        unauthorizedLecturer.IsSuccess.Should().BeFalse();
        unauthorizedLecturer.Error.Should().StartWith("FORBIDDEN:");

        // Kiểm chứng không hề upload bất kỳ object nào lên R2 khi bị từ chối
        storageMock.Verify(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()), Times.Never);

        // QuestionsController ánh xạ COURSE_ID_REQUIRED sang HTTP 422 chuẩn RFC 7807
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UploadQuestionAudioCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(missingCourse);
        var ctrl = new QuestionsController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(lecturer.Id, UserRole.Lecturer)
        };
        using var formAudioStream = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00]);
        var formFile = new FormFile(formAudioStream, 0, formAudioStream.Length, "file", "ok.mp3")
        {
            Headers = new HeaderDictionary(),
            ContentType = "audio/mpeg"
        };
        var ctrlRes = await ctrl.UploadQuestionAudio(new UploadQuestionAudioFormRequest { File = formFile, CourseId = null });
        var obj = ctrlRes.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("COURSE_ID_REQUIRED");
        problem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/course-id-required");
    }

    [Fact(DisplayName = "V4-09: Red-Team OWASP A01 chặn tiêm AudioObjectKey/PromptTtsAudioKey xuyên bucket (official-exams/..., general/..., khác môn) trên Draft, Mutate, Inline ExamSet và PreviewUrl")]
    public async Task AudioObjectKey_CrossBucketAndCrossCourseInjection_BlockedAcrossAuthoringAndPreview()
    {
        var (db, admin, head, lecturer, _, _, course, clo1, _, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var otherCourseId = Guid.NewGuid();
        var officialExamAudioKey = "official-exams/shift-2026/01_SE170001.webm";
        var generalKey = $"exam-media/questions/general/{Guid.NewGuid():N}.mp3";
        var otherCourseKey = $"exam-media/questions/{otherCourseId:D}/{Guid.NewGuid():N}.mp3";
        var validCourseKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(validCourseKey, course.Id).Should().BeTrue();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(officialExamAudioKey, course.Id).Should().BeFalse();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(generalKey, course.Id).Should().BeFalse();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(otherCourseKey, course.Id).Should().BeFalse();
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey($"{validCourseKey}\n", course.Id).Should().BeFalse();

        var createHandler = new CreateDraftQuestionCommandHandler(db);
        var mutateHandler = new MutateQuestionCommandHandler(db);

        // 1. CreateDraftQuestion: chặn official-exams/..., general/..., khác môn trên AudioObjectKey & PromptTtsAudioKey
        foreach (var badKey in new[] { officialExamAudioKey, generalKey, otherCourseKey })
        {
            var badAudioDraft = await createHandler.Handle(new CreateDraftQuestionCommand(
                course.Id, lecturer.Id, "Injected Audio", "Prompt", new string('S', 60), ["k1"],
                QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
                BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
                AudioObjectKey: badKey), default);
            badAudioDraft.IsSuccess.Should().BeFalse();
            badAudioDraft.Error.Should().Contain("INVALID_AUDIO_OBJECT_KEY");

            var badItemTtsDraft = await createHandler.Handle(new CreateDraftQuestionCommand(
                course.Id, lecturer.Id, "Injected TTS", "Prompt", new string('S', 60), ["k1"],
                QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
                BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
                Items: [new ExamQuestionItemInput(1, "Sub 1", "E1", null, 1.00m, badKey)]), default);
            badItemTtsDraft.IsSuccess.Should().BeFalse();
            badItemTtsDraft.Error.Should().Contain("INVALID_QUESTION_ITEMS");
        }

        // 2. MutateQuestion: chặn cập nhật draft bằng cross-course / official-exams key
        var goodDraft = await createHandler.Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Legit Draft", "Prompt", new string('S', 60), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AudioObjectKey: validCourseKey), default);
        goodDraft.IsSuccess.Should().BeTrue(goodDraft.Error);

        var mutateBadAudio = await mutateHandler.Handle(new MutateQuestionCommand(
            goodDraft.Value, lecturer.Id, lecturer.Role, QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Mutated", "Prompt", new string('S', 60), ["k1"], QuestionDifficulty.Medium, BloomLevel.Apply,
                BuildValidRubricDraft(), clo1.Id, QuestionTypeId: typeStimulus.Id, AudioObjectKey: officialExamAudioKey)), default);
        mutateBadAudio.IsSuccess.Should().BeFalse();
        mutateBadAudio.Error.Should().Contain("INVALID_AUDIO_OBJECT_KEY");

        var mutateBadTts = await mutateHandler.Handle(new MutateQuestionCommand(
            goodDraft.Value, lecturer.Id, lecturer.Role, QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Mutated", "Prompt", new string('S', 60), ["k1"], QuestionDifficulty.Medium, BloomLevel.Apply,
                BuildValidRubricDraft(), clo1.Id, QuestionTypeId: typeStimulus.Id,
                Items: [new ExamQuestionItemInput(1, "Sub 1", "E1", null, 1.00m, otherCourseKey)])), default);
        mutateBadTts.IsSuccess.Should().BeFalse();
        mutateBadTts.Error.Should().Contain("INVALID_QUESTION_ITEMS");

        // 3. Inline ExamSet: chặn official-exams/... và cross-course key
        var bpRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Security Blueprint",
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1, Title = "Part 1", DurationMinutes = 15,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1, QuestionTypeId = typeStimulus.Id, CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium, MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly, MinSubItems = 1, MaxSubItems = 2, MaxAudioPlays = 2
                            }
                        ]
                    }
                ]
            }, head.Id, head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);

        var createSetHandler = new CreateExamSetCommandHandler(db);
        var inlineBadAudio = await createSetHandler.Handle(new CreateExamSetCommand(
            bpRes.Value!.Blueprint.Id, course.Id, null, "DE_INJECT_AUDIO", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline bad audio", Content = "Passage", SampleAnswer = new string('M', 60),
                    Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id, QuestionTypeId = typeStimulus.Id, Rubric = BuildValidRubricDraft(),
                    AudioObjectKey = officialExamAudioKey,
                    Items = [new ExamQuestionItemInput(1, "Sub 1", "E1", null, 1.00m)]
                }
            ]), default);
        inlineBadAudio.IsSuccess.Should().BeFalse();
        inlineBadAudio.Error.Should().StartWith("UNPROCESSABLE:INVALID_AUDIO_OBJECT_KEY:");

        var inlineBadTts = await createSetHandler.Handle(new CreateExamSetCommand(
            bpRes.Value.Blueprint.Id, course.Id, null, "DE_INJECT_TTS", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    Title = "Inline bad TTS", Content = "Passage", SampleAnswer = new string('M', 60),
                    Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id, QuestionTypeId = typeStimulus.Id, Rubric = BuildValidRubricDraft(),
                    AudioObjectKey = validCourseKey,
                    Items = [new ExamQuestionItemInput(1, "Sub 1", "E1", null, 1.00m, otherCourseKey)]
                }
            ]), default);
        inlineBadTts.IsSuccess.Should().BeFalse();
        inlineBadTts.Error.Should().StartWith("UNPROCESSABLE:INVALID_QUESTION_ITEMS:");

        // 4. Defense-in-depth trên GetQuestionAudioPreviewUrl: bản ghi DB bị tiêm key trái phép không bao giờ được cấp Presigned URL
        var tamperedQuestionId = Guid.NewGuid();
        var tamperedItemId = Guid.NewGuid();
        db.ExamQuestions.Add(new ExamQuestion
        {
            Id = tamperedQuestionId,
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeStimulus.Id,
            RubricId = rubric.Id,
            Title = "Tampered DB Record",
            Content = "Tampered",
            SampleAnswer = new string('T', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = officialExamAudioKey,
            SubmittedBy = head.Id,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = tamperedItemId,
                    ExamQuestionId = tamperedQuestionId,
                    OrderIndex = 1,
                    PromptText = "Sub 1",
                    InternalWeight = 1.00m,
                    PromptTtsAudioKey = otherCourseKey
                }
            ]
        });
        await db.SaveChangesAsync();

        var storageMock = new Mock<IStorageService>();
        var previewHandler = new GetQuestionAudioPreviewUrlQueryHandler(db, storageMock.Object);

        var tamperedQRes = await previewHandler.Handle(new GetQuestionAudioPreviewUrlQuery(tamperedQuestionId, null, admin.Id, admin.Role), default);
        tamperedQRes.IsSuccess.Should().BeFalse();
        tamperedQRes.Error.Should().StartWith("FORBIDDEN: INVALID_AUDIO_OBJECT_KEY:");

        var tamperedItemRes = await previewHandler.Handle(new GetQuestionAudioPreviewUrlQuery(tamperedQuestionId, tamperedItemId, head.Id, head.Role), default);
        tamperedItemRes.IsSuccess.Should().BeFalse();
        tamperedItemRes.Error.Should().StartWith("FORBIDDEN: INVALID_AUDIO_OBJECT_KEY:");

        storageMock.Verify(
            s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact(DisplayName = "V4-10: OfficialBlueprint theo dõi ContextSourceSlotId khi chèn/đổi thứ tự/xóa Slot nguồn, chặn xung đột và mặc định VoiceOnly cho TEXT_WRITING")]
    public async Task SaveOfficialBlueprint_ContextSourceSlotIdTracking_ConflictRejection_AndTextWritingDefaultInputMode()
    {
        var (db, _, head, _, _, _, course, clo1, typeOral, _, typeWriting, typeReproduction, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var saveHandler = new SaveOfficialBlueprintCommandHandler(db);

        // 1. Lưu Khung đề v1 với TEXT_WRITING bỏ trống InputMode & TranscriptBufferSeconds -> tự mặc định VoiceOnly + null
        var v1Res = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN v4.1 DAG Base",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 25,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeWriting.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 6.00m
                                // Cố ý bỏ trống InputMode và TranscriptBufferSeconds
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Phần 2",
                        DurationMinutes = 25,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeReproduction.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 4.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                ContextSourceGlobalOrderIndex = 1
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        v1Res.IsSuccess.Should().BeTrue(v1Res.Error);
        var v1Slots = v1Res.Value.Blueprint.Sections.SelectMany(section => section.Slots).ToList();
        v1Slots[0].InputMode.Should().Be(ExamInputMode.VoiceOnly);
        v1Slots[0].TranscriptBufferSeconds.Should().BeNull();
        var writeSlotId = v1Slots[0].Id;
        var reproSlotId = v1Slots[1].Id;

        // 2. Chèn 1 Slot Oral vào vị trí #1, dịch Write -> #2, Repro -> #3 với ContextSourceSlotId = writeSlotId + gửi kèm Id -> ánh xạ đúng tới #2
        var reorderedRes = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN v4.1 DAG Reordered",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeOral.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Easy,
                                MaxPoints = 2.00m,
                                InputMode = ExamInputMode.VoiceOnly
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Phần 2",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = writeSlotId,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeWriting.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 4.00m
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 3,
                        Title = "Phần 3",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = reproSlotId,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeReproduction.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 4.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                ContextSourceSlotId = writeSlotId
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        reorderedRes.IsSuccess.Should().BeTrue(reorderedRes.Error);
        var reorderedSlots = reorderedRes.Value.Blueprint.Sections.SelectMany(section => section.Slots).ToList();
        reorderedSlots[2].ContextSourceGlobalOrderIndex.Should().Be(2);
        reorderedSlots[2].ContextSourceSlotId.Should().Be(reorderedSlots[1].Id);

        var latestWriteId = reorderedSlots[1].Id;
        var latestReproId = reorderedSlots[2].Id;

        // 3. Xóa Slot nguồn (latestWriteId) nhưng Repro vẫn trỏ ContextSourceSlotId = latestWriteId -> 422 SLOT_DAG_CYCLE_OR_BACKWARD_REF
        var deletedSourceRes = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN v4.1 Deleted Source",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = reorderedSlots[0].Id,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeOral.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Easy,
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Phần 2",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = latestReproId,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeReproduction.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                ContextSourceSlotId = latestWriteId
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        deletedSourceRes.IsSuccess.Should().BeFalse();
        deletedSourceRes.Error.Should().Contain("SLOT_DAG_CYCLE_OR_BACKWARD_REF");

        // 4. Truyền đồng thời ContextSourceGlobalOrderIndex = 1 và ContextSourceSlotId = latestWriteId (ở vị trí #2) -> xung đột 422
        var conflictRes = await saveHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN v4.1 Conflicting Source",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = reorderedSlots[0].Id,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeOral.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Easy,
                                MaxPoints = 2.00m,
                                InputMode = ExamInputMode.VoiceOnly
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Phần 2",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = latestWriteId,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeWriting.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 4.00m
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 3,
                        Title = "Phần 3",
                        DurationMinutes = 30,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                Id = latestReproId,
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeReproduction.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 4.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                ContextSourceGlobalOrderIndex = 1,
                                ContextSourceSlotId = latestWriteId
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        conflictRes.IsSuccess.Should().BeFalse();
        conflictRes.Error.Should().Contain("SLOT_DAG_CYCLE_OR_BACKWARD_REF");
    }

    [Fact(DisplayName = "V4-11: ExamSet làm mới PaperCopy cũ khi nguồn DRAFT đổi Items/Audio, hỗ trợ Inline StructureSlotId, nạp đúng BankCurationStatus trên GET & khóa bộ lọc Slot")]
    public async Task ExamSet_RefreshesStalePaperCopy_SupportsInlineStructureSlotId_HydratesCurationOnGet_AndLocksSlotFilters()
    {
        var (db, _, head, lecturer, _, _, course, clo1, typeOral, typeStimulus, typeWriting, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        var bpRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP Two Sections v4.1",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 25,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeStimulus.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 5.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                MinSubItems = 2,
                                MaxSubItems = 4,
                                MaxAudioPlays = 2
                            }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Phần 2",
                        DurationMinutes = 25,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeWriting.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Hard,
                                MaxPoints = 5.00m
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);
        var bp = bpRes.Value.Blueprint;
        var slot1Id = bp.Sections[0].Slots[0].Id;
        var slot2Id = bp.Sections[1].Slots[0].Id;

        var audioKeyV1 = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var audioKeyV2 = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";

        // 1. Tạo câu DRAFT StimulusMultiOral (2 items + audioKeyV1) -> đưa vào bộ đề DRAFT
        var draftQRes = await new CreateDraftQuestionCommandHandler(db).Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Stimulus V1", "Original passage content", new string('A', 60), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AudioObjectKey: audioKeyV1,
            Items:
            [
                new ExamQuestionItemInput(1, "Sub V1-1", "Exp 1", null, 1.00m, null),
                new ExamQuestionItemInput(2, "Sub V1-2", "Exp 2", null, 1.00m, null)
            ]), default);
        draftQRes.IsSuccess.Should().BeTrue(draftQRes.Error);
        var draftSourceId = draftQRes.Value;

        var createSetHandler = new CreateExamSetCommandHandler(db);
        var updateSetHandler = new UpdateExamSetCommandHandler(db);

        var set1Res = await createSetHandler.Handle(new CreateExamSetCommand(
            bp.Id, course.Id, null, "DE-REFRESH-01", [], lecturer.Id, lecturer.Role,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1Id, draftSourceId)]), default);
        set1Res.IsSuccess.Should().BeTrue(set1Res.Error);
        var originalPaperCopyId = set1Res.Value.Questions.Single().QuestionId;

        // Sửa câu nguồn DRAFT: đổi nội dung, đổi Audio sang V2, thêm thành 3 câu con
        var mutateRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            draftSourceId, lecturer.Id, lecturer.Role, QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Stimulus V2", "Updated passage content", new string('B', 60), ["k1", "k2"],
                QuestionDifficulty.Medium, BloomLevel.Apply, BuildValidRubricDraft(), clo1.Id,
                QuestionTypeId: typeStimulus.Id, AudioObjectKey: audioKeyV2,
                Items:
                [
                    new ExamQuestionItemInput(1, "Sub V2-1", "Exp 1", null, 1.00m, null),
                    new ExamQuestionItemInput(2, "Sub V2-2", "Exp 2", null, 1.00m, null),
                    new ExamQuestionItemInput(3, "Sub V2-3", "Exp 3", null, 1.00m, null)
                ])), default);
        mutateRes.IsSuccess.Should().BeTrue(mutateRes.Error);

        // Cập nhật lại bộ đề DRAFT truyền draftSourceId -> PHẢI loại bỏ PaperCopy cũ & nhân bản PaperCopy mới đủ 3 Items + audioKeyV2
        var refreshedRes = await updateSetHandler.Handle(new UpdateExamSetCommand(
            set1Res.Value.Id, null, null, lecturer.Id, lecturer.Role,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1Id, draftSourceId)]), default);
        refreshedRes.IsSuccess.Should().BeTrue(refreshedRes.Error);
        var refreshedItem = refreshedRes.Value.Questions.Single();
        refreshedItem.QuestionId.Should().NotBe(originalPaperCopyId, "PaperCopy cũ phải được thay bằng bản sao mới khớp nguồn DRAFT");
        refreshedItem.Title.Should().Be("Stimulus V2");
        refreshedItem.AudioObjectKey.Should().Be(audioKeyV2);
        refreshedItem.Items.Should().HaveCount(3);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == originalPaperCopyId)).IsDeleted.Should().BeTrue();

        // 2. Tạo bộ đề chỉ có 1 câu inline nhắm đích thẳng vào Slot #2 (TextWriting) qua CreateInlineExamQuestionDto.StructureSlotId
        var inlineTargetedRes = await createSetHandler.Handle(new CreateExamSetCommand(
            bp.Id, course.Id, null, "DE-INLINE-SLOT2", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    StructureSlotId = slot2Id,
                    Title = "Inline Writing Slot 2",
                    Content = "Write a 200-word analysis of Clean Architecture.",
                    SampleAnswer = new string('W', 65),
                    Difficulty = QuestionDifficulty.Hard,
                    BloomLevel = BloomLevel.Evaluate,
                    CloId = clo1.Id,
                    QuestionTypeId = typeWriting.Id,
                    Rubric = BuildValidRubricDraft()
                }
            ]), default);
        inlineTargetedRes.IsSuccess.Should().BeTrue(inlineTargetedRes.Error);
        var inlineQuestion = inlineTargetedRes.Value.Questions.Single();
        inlineQuestion.StructureSlotId.Should().Be(slot2Id);
        inlineQuestion.OrderIndex.Should().Be(2);

        // 3. GetExamSetById & GetExamSets nạp đúng BankCurationStatus từ câu nguồn (PendingCuration) thay vì ExcludedFromBank của PaperCopy
        var getByIdRes = await new GetExamSetByIdQueryHandler(db).Handle(
            new GetExamSetByIdQuery(inlineTargetedRes.Value.Id, lecturer.Id, lecturer.Role), default);
        getByIdRes.IsSuccess.Should().BeTrue(getByIdRes.Error);
        getByIdRes.Value.Questions.Single().BankCurationStatus.Should().Be(BankCurationStatus.PendingCuration);

        var getListRes = await new GetExamSetsQueryHandler(db).Handle(
            new GetExamSetsQuery(course.Id, ActorUserId: lecturer.Id, ActorRole: lecturer.Role, StructureId: bp.Id), default);
        getListRes.IsSuccess.Should().BeTrue(getListRes.Error);
        getListRes.Value.Single(es => es.Id == inlineTargetedRes.Value.Id)
            .Questions.Single().BankCurationStatus.Should().Be(BankCurationStatus.PendingCuration);

        // 4. GetAvailableExamSetQuestions với SlotId = slot2 (Writing/Hard): query param trái ngược (typeOral/Easy) KHÔNG được ghi đè ràng buộc Slot
        var bankOralEasy = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeOral.Id, RubricId = rubric.Id,
            Title = "Bank Oral Easy", Content = "Oral content", SampleAnswer = new string('O', 60),
            Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = head.Id, IsActive = true
        };
        var bankWritingHard = new ExamQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo1.Id, QuestionTypeId = typeWriting.Id, RubricId = rubric.Id,
            Title = "Bank Writing Hard", Content = "Writing prompt", SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Hard, BloomLevel = BloomLevel.Evaluate,
            ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = head.Id, IsActive = true
        };
        db.ExamQuestions.AddRange(bankOralEasy, bankWritingHard);
        await db.SaveChangesAsync();

        var availRes = await new GetAvailableExamSetQuestionsQueryHandler(db).Handle(
            new GetAvailableExamSetQuestionsQuery(
                bp.Id, lecturer.Id, lecturer.Role,
                Difficulty: QuestionDifficulty.Easy,
                SlotId: slot2Id,
                QuestionTypeId: typeOral.Id), default);
        availRes.IsSuccess.Should().BeTrue(availRes.Error);
        availRes.Value.Items.Should().ContainSingle().Which.QuestionId.Should().Be(bankWritingHard.Id);
    }

    [Fact(DisplayName = "V4-12: ClearAuthoringConfig, siết ID3v2/ftyp Magic Bytes, R2 503 STORAGE_UNAVAILABLE, itemId=Empty, Mf03ProblemHelper type URL & SubmitExamAssignment bảo toàn mã lỗi")]
    public async Task ClearAuthoringConfig_StrictAudioValidation_StorageUnavailable503_ItemIdEmpty_AndErrorCodePreservation()
    {
        var (db, _, head, lecturer, _, _, course, clo1, _, typeStimulus, _, _, _, _) = await SeedBaseAsync();
        await using var _ = db;

        // 1. Magic Bytes chặt: từ chối ID3v2 < 10 byte, synchsafe MSB=1, và ftyp boxSize > length
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x49, 0x44, 0x33]).Should().Be((null, null), "ID3 chỉ 3 byte phải bị từ chối");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00])
            .Should().Be((null, null), "Synchsafe size byte có bit MSB=1 không hợp lệ");
        UploadQuestionAudioCommandHandler.DetectAudioFormat([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x01, 0x20])
            .Should().Be((".mp3", "audio/mpeg"));

        // 2. ClearAuthoringConfig = true xóa sạch AuthoringConfigJson về null
        var validAudioKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var draftIdRes = await new CreateDraftQuestionCommandHandler(db).Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Config Clear Test", "Content", new string('C', 60), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AudioObjectKey: validAudioKey, AuthoringConfigJson: "{\"blankCount\":3}"), default);
        draftIdRes.IsSuccess.Should().BeTrue(draftIdRes.Error);

        var clearConfigRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            draftIdRes.Value, lecturer.Id, lecturer.Role, QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Config Clear Test", "Content", new string('C', 60), ["k1"], QuestionDifficulty.Medium, BloomLevel.Apply,
                BuildValidRubricDraft(), clo1.Id, QuestionTypeId: typeStimulus.Id, ClearAuthoringConfig: true)), default);
        clearConfigRes.IsSuccess.Should().BeTrue(clearConfigRes.Error);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == draftIdRes.Value)).AuthoringConfigJson.Should().BeNull();

        // 3. Storage chưa cấu hình ném InvalidOperationException -> STORAGE_UNAVAILABLE & HTTP 503 trên QuestionsController
        var unconfiguredStorage = new Mock<IStorageService>();
        unconfiguredStorage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()))
            .ThrowsAsync(new InvalidOperationException("R2 chưa cấu hình"));
        unconfiguredStorage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("R2 chưa cấu hình"));

        using var validId3Stream = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        var upload503 = await new UploadQuestionAudioCommandHandler(unconfiguredStorage.Object, db).Handle(
            new UploadQuestionAudioCommand(validId3Stream, "ok.mp3", "audio/mpeg", validId3Stream.Length, course.Id, lecturer.Id, lecturer.Role), default);
        upload503.IsSuccess.Should().BeFalse();
        upload503.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        var preview503 = await new GetQuestionAudioPreviewUrlQueryHandler(db, unconfiguredStorage.Object).Handle(
            new GetQuestionAudioPreviewUrlQuery(draftIdRes.Value, null, head.Id, head.Role), default);
        preview503.IsSuccess.Should().BeFalse();
        preview503.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        // itemId = Guid.Empty bị từ chối rõ ràng thay vì rơi về audio câu cha
        var emptyItemRes = await new GetQuestionAudioPreviewUrlQueryHandler(db, unconfiguredStorage.Object).Handle(
            new GetQuestionAudioPreviewUrlQuery(draftIdRes.Value, Guid.Empty, head.Id, head.Role), default);
        emptyItemRes.IsSuccess.Should().BeFalse();
        emptyItemRes.Error.Should().StartWith("BAD_REQUEST: QUESTION_ITEM_NOT_FOUND:");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<GetQuestionAudioPreviewUrlQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(preview503);
        var qCtrl = new QuestionsController(senderMock.Object)
        {
            ControllerContext = BuildControllerContext(head.Id, UserRole.DepartmentHead)
        };
        var ctrl503 = await qCtrl.GetQuestionAudioPreviewUrl(draftIdRes.Value);
        var ctrl503Obj = ctrl503.Should().BeOfType<ObjectResult>().Subject;
        ctrl503Obj.StatusCode.Should().Be(StatusCodes.Status503ServiceUnavailable);

        // 4. Mf03ProblemHelper.CreateProblemResult qua ExamPreparationsController xuất chuẩn type URI + errorCode
        var prepSenderMock = new Mock<ISender>();
        prepSenderMock.Setup(s => s.Send(It.IsAny<IRequest<Result<object>>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<object>.Failure("UNPROCESSABLE:SUB_ITEMS_COUNT_OUT_OF_RANGE: DE-01: Số lượng câu hỏi con (0) ngoài hành lang [2..4]."));
        var prepCtrl = new ExamPreparationsController(prepSenderMock.Object)
        {
            ControllerContext = BuildControllerContext(head.Id, UserRole.DepartmentHead)
        };
        var prepRes = (ObjectResult)await prepCtrl.List(null, default);
        prepRes.StatusCode.Should().Be(422);
        var prepProblem = prepRes.Value.Should().BeOfType<ProblemDetails>().Subject;
        prepProblem.Extensions["errorCode"].Should().Be("SUB_ITEMS_COUNT_OUT_OF_RANGE");
        prepProblem.Type.Should().Be("https://oralexam.fpt.edu.vn/errors/sub-items-count-out-of-range");
        prepProblem.Detail.Should().StartWith("DE-01:");

        // 5. SubmitExamAssignmentCommandHandler bảo toàn mã lỗi máy ở đầu chuỗi trước paper.SetCode
        var bpRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP Submit Error",
                RequiredSetCount = 1,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeStimulus.Id, CloId = clo1.Id, MaxPoints = 10.00m, InputMode = ExamInputMode.VoiceOnly, MinSubItems = 1, MaxSubItems = 3 }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);

        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = bpRes.Value.Blueprint.Id,
            LecturerId = lecturer.Id,
            SetCount = 1,
            AssignedBy = head.Id,
            Deadline = DateTime.UtcNow.AddDays(5)
        };
        var incompleteSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            AssignmentId = assignment.Id,
            StructureId = bpRes.Value.Blueprint.Id,
            CourseId = course.Id,
            CreatedBy = lecturer.Id,
            SetCode = "DE-SHORT-01",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        db.AddRange(assignment, incompleteSet);
        await db.SaveChangesAsync();

        var submitRes = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(assignment.Id, [incompleteSet.Id], lecturer.Id, lecturer.Role), default);
        submitRes.IsSuccess.Should().BeFalse();
        submitRes.Error.Should().StartWith("UNPROCESSABLE:");
        submitRes.Error.Should().Contain("[DE-SHORT-01]");
    }

    [Fact(DisplayName = "V4-13: SubmitExamAssignment bọc [DE01] tránh Mf03ProblemHelper nuốt mã lỗi, RequestChanges mở khóa sửa câu tạo tay + directPrev làm mới PaperCopy và chặn ImageDescription > 2000")]
    public async Task SubmitExamAssignment_SetCodeBracketPreservesErrorCode_RequestChangesUnblocksPrivateQuestionEdit_AndInlineImageDescriptionLimit()
    {
        var (db, _, head, lecturer, _, _, course, clo1, typeOral, _, _, _, _, _) = await SeedBaseAsync();
        await using var _ = db;

        // 1. Tạo Khung đề 1 slot Oral chuẩn
        var bpRes = await new SaveOfficialBlueprintCommandHandler(db).Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP V4-13",
                RequiredSetCount = 1,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Phần 1",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeOral.Id,
                                CloId = clo1.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);
        var bp = bpRes.Value.Blueprint;
        var slot1Id = bp.Sections[0].Slots[0].Id;

        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = bp.Id,
            LecturerId = lecturer.Id,
            SetCount = 1,
            AssignedBy = head.Id,
            Deadline = DateTime.UtcNow.AddDays(5)
        };
        var emptySetDe01 = new ExamSet
        {
            Id = Guid.NewGuid(),
            AssignmentId = assignment.Id,
            StructureId = bp.Id,
            CourseId = course.Id,
            CreatedBy = lecturer.Id,
            SetCode = "DE01",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        db.AddRange(assignment, emptySetDe01);
        await db.SaveChangesAsync();

        // A. SetCode thuần HOA "DE01" KHÔNG bị Mf03ProblemHelper nuốt thành errorCode = "DE01" / type = .../errors/de01
        var de01Fail = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(assignment.Id, [emptySetDe01.Id], lecturer.Id, lecturer.Role), default);
        de01Fail.IsSuccess.Should().BeFalse();
        de01Fail.Error.Should().StartWith("UNPROCESSABLE: [DE01] ");

        var prepSenderMock = new Mock<ISender>();
        prepSenderMock.Setup(s => s.Send(It.IsAny<IRequest<Result<object>>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(de01Fail);
        var prepCtrl = new ExamPreparationsController(prepSenderMock.Object)
        {
            ControllerContext = BuildControllerContext(lecturer.Id, UserRole.Lecturer)
        };
        var de01Action = (ObjectResult)await prepCtrl.List(null, default);
        de01Action.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var de01Problem = de01Action.Value.Should().BeOfType<ProblemDetails>().Subject;
        de01Problem.Extensions["errorCode"].Should().Be("UNPROCESSABLE");
        de01Problem.Type.Should().NotBe("https://oralexam.fpt.edu.vn/errors/de01");
        de01Problem.Detail.Should().StartWith("[DE01] ");

        // B. Luồng RequestChanges trên bộ đề phân công có câu tạo tay -> đồng bộ NeedsRevision -> GV sửa được câu nguồn -> SaveDraft truyền PaperCopyId làm mới PaperCopy
        var privateDraftRes = await new CreateDraftQuestionCommandHandler(db).Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "Private Manual V1", "Initial manual content", new string('M', 65), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, IsPaperPrivate: true, QuestionTypeId: typeOral.Id), default);
        privateDraftRes.IsSuccess.Should().BeTrue(privateDraftRes.Error);
        var privateSourceId = privateDraftRes.Value;

        var assignedSetRes = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(
            bp.Id, course.Id, null, "DE02", [], lecturer.Id, lecturer.Role,
            AssignmentId: assignment.Id,
            SlotAssignments: [new ExamSetSlotAssignmentInput(slot1Id, privateSourceId)]), default);
        assignedSetRes.IsSuccess.Should().BeTrue(assignedSetRes.Error);
        var assignedSetId = assignedSetRes.Value.Id;
        var originalPaperCopyId = assignedSetRes.Value.Questions.Single().QuestionId;

        var submitAssigned = await new SubmitExamAssignmentCommandHandler(db).Handle(
            new SubmitExamAssignmentCommand(assignment.Id, [assignedSetId], lecturer.Id, lecturer.Role), default);
        submitAssigned.IsSuccess.Should().BeTrue(submitAssigned.Error);

        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == privateSourceId)).ApprovalStatus
            .Should().Be(ApprovalStatus.SubmittedForReview);

        var requestChanges = await new ExamPreparationCommandHandler(db).Handle(new ExamPreparationCommand(
            assignedSetId, head.Id, head.Role, PreparationAction.RequestChanges,
            Review: new ReviewExamSet("Vui lòng làm rõ đáp án mẫu và tiêu chí chấm.")), default);
        requestChanges.IsSuccess.Should().BeTrue(requestChanges.Error);

        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == privateSourceId)).ApprovalStatus
            .Should().Be(ApprovalStatus.NeedsRevision);
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == originalPaperCopyId)).ApprovalStatus
            .Should().Be(ApprovalStatus.NeedsRevision);

        // GV sửa được câu nguồn privateSourceId mà không bị 409 HasQuestionUsageAsync chặn
        var editPrivateRes = await new MutateQuestionCommandHandler(db).Handle(new MutateQuestionCommand(
            privateSourceId, lecturer.Id, lecturer.Role, QuestionMutationKind.Update,
            Draft: new UpdateQuestionDraftDto(
                "Private Manual V2", "Revised manual content", new string('R', 65), ["k1", "k2"],
                QuestionDifficulty.Medium, BloomLevel.Apply, BuildValidRubricDraft(), clo1.Id,
                QuestionTypeId: typeOral.Id)), default);
        editPrivateRes.IsSuccess.Should().BeTrue(editPrivateRes.Error);

        // SaveDraft truyền thẳng originalPaperCopyId (directPrev) -> ExamPaperRules phải retire PaperCopy cũ và clone bản V2 mới
        var saveDraftRes = await new ExamPreparationCommandHandler(db).Handle(new ExamPreparationCommand(
            assignedSetId, lecturer.Id, lecturer.Role, PreparationAction.SaveDraft,
            Draft: new SaveExamSetDraft(SlotAssignments: [new ExamSetSlotAssignmentInput(slot1Id, originalPaperCopyId)])), default);
        saveDraftRes.IsSuccess.Should().BeTrue(saveDraftRes.Error);

        var refreshedSet = await new GetExamSetByIdQueryHandler(db).Handle(
            new GetExamSetByIdQuery(assignedSetId, lecturer.Id, lecturer.Role), default);
        refreshedSet.IsSuccess.Should().BeTrue(refreshedSet.Error);
        var refreshedQuestion = refreshedSet.Value.Questions.Single();
        refreshedQuestion.QuestionId.Should().NotBe(originalPaperCopyId);
        refreshedQuestion.Title.Should().Be("Private Manual V2");
        (await db.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == originalPaperCopyId)).IsDeleted.Should().BeTrue();

        // C. InlineManualQuestions chặn ImageDescription > 2000 ký tự
        var tooLongImageDescRes = await new CreateExamSetCommandHandler(db).Handle(new CreateExamSetCommand(
            bp.Id, course.Id, null, "DE-IMG-OVER", [], lecturer.Id, lecturer.Role,
            InlineManualQuestions:
            [
                new CreateInlineExamQuestionDto
                {
                    StructureSlotId = slot1Id,
                    Title = "Inline Oversized ImageDesc",
                    Content = "Mô tả sơ đồ kiến trúc.",
                    SampleAnswer = new string('I', 65),
                    Difficulty = QuestionDifficulty.Medium,
                    BloomLevel = BloomLevel.Apply,
                    CloId = clo1.Id,
                    QuestionTypeId = typeOral.Id,
                    ImageDescription = new string('d', 2001),
                    Rubric = BuildValidRubricDraft()
                }
            ]), default);
        tooLongImageDescRes.IsSuccess.Should().BeFalse();
        tooLongImageDescRes.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "V4-14: ReviewQuestionSnapshot phát hiện sửa ngầm, R2 lỗi trả 503 và Trưởng BM không thể tạo câu thi thật qua BatchApprove")]
    public async Task ReviewSnapshotV4_Unprocessable422_StorageOutage503_AndBatchApproveBlocksOfficialAuthoring()
    {
        var (db, _, head, lecturer, _, _, course, clo1, typeOral, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        await using var _ = db;

        // 1. BatchSubmitQuestionsForReview tạo ReviewQuestionSnapshot đầy đủ v4.1 (QuestionTypeId, AudioObjectKey, AuthoringConfigJson, Items)
        var audioKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3";
        var draftIdRes = await new CreateDraftQuestionCommandHandler(db).Handle(new CreateDraftQuestionCommand(
            course.Id, lecturer.Id, "V4 Review Snapshot Q", "Listen carefully", new string('A', 65), ["k1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null,
            BuildValidRubricDraft(), CloId: clo1.Id, ActorUserId: lecturer.Id, QuestionTypeId: typeStimulus.Id,
            AudioObjectKey: audioKey, AuthoringConfigJson: "{\"highlight\":true}",
            Items:
            [
                new ExamQuestionItemInput(1, "Sub item 1", "Ans 1", "Note 1", 1.00m),
                new ExamQuestionItemInput(2, "Sub item 2", "Ans 2", "Note 2", 2.00m)
            ]), default);
        draftIdRes.IsSuccess.Should().BeTrue(draftIdRes.Error);
        var qId = draftIdRes.Value;

        var submitReviewRes = await new BatchSubmitQuestionsForReviewCommandHandler(db).Handle(
            new BatchSubmitQuestionsForReviewCommand(course.Id, lecturer.Id, [qId], "Xin duyệt câu v4.1"), default);
        submitReviewRes.IsSuccess.Should().BeTrue(submitReviewRes.Error);

        var reviewReq = await db.QuestionReviewRequests.Include(r => r.Items).SingleAsync();
        var reviewService = new QuestionReviewRequestService(db);
        var detailRes = await reviewService.Detail(head.Id, reviewReq.Id, default);
        detailRes.IsSuccess.Should().BeTrue(detailRes.Error);
        var snap = detailRes.Value.Items.Single().Question;
        snap.Should().NotBeNull();
        snap!.QuestionTypeId.Should().Be(typeStimulus.Id);
        snap.AudioObjectKey.Should().Be(audioKey);
        snap.AuthoringConfigJson.Should().Be("{\"highlight\":true}");
        snap.Items.Should().HaveCount(2);

        // Sửa ngầm PromptText của câu con sau khi gửi duyệt -> Decide(APPROVED) PHẢI báo CONFLICT
        var subItem = await db.ExamQuestionItems.FirstAsync(i => i.ExamQuestionId == qId && i.OrderIndex == 1);
        subItem.PromptText = "Tampered sub item 1";
        await db.SaveChangesAsync();

        var tamperedDecide = await reviewService.Decide(head.Id, reviewReq.Id,
            new ReviewRequestDecision([reviewReq.Items.Single().Id], ApprovalStatus.Approved, null, reviewReq.Version), default);
        tamperedDecide.IsSuccess.Should().BeFalse();
        tamperedDecide.Error.Should().StartWith("CONFLICT:");

        // 2. ValidateQuestionBeforeApprove thất bại trong QuestionReviewRequestService -> gắn prefix UNPROCESSABLE: -> Controller ánh xạ HTTP 422
        var badExamQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo1.Id,
            QuestionTypeId = typeOral.Id,
            RubricId = rubric.Id,
            Title = "Blank SampleAnswer Q",
            Content = "Content",
            SampleAnswer = "   ",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            SubmittedBy = lecturer.Id,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            IsActive = false
        };
        var badReq = new QuestionReviewRequest
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SubmittedBy = lecturer.Id,
            SubmittedAt = DateTime.UtcNow,
            Items = [new QuestionReviewRequestItem { Id = Guid.NewGuid(), QuestionId = badExamQ.Id, UsageScope = "exam" }]
        };
        db.ExamQuestions.Add(badExamQ);
        db.QuestionReviewRequests.Add(badReq);
        await db.SaveChangesAsync();

        var unprocessableDecide = await reviewService.Decide(head.Id, badReq.Id,
            new ReviewRequestDecision([badReq.Items.Single().Id], ApprovalStatus.Approved, null, badReq.Version), default);
        unprocessableDecide.IsSuccess.Should().BeFalse();
        unprocessableDecide.Error.Should().StartWith("UNPROCESSABLE:");

        var reviewSenderMock = new Mock<ISender>();
        reviewSenderMock.Setup(s => s.Send(It.IsAny<DecideQuestionReviewRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(unprocessableDecide);
        var reviewCtrl = new OralExamination.API.Controllers.v1.QuestionReviewRequestsController(reviewSenderMock.Object)
        {
            ControllerContext = BuildControllerContext(head.Id, UserRole.DepartmentHead)
        };
        var reviewCtrlRes = (ObjectResult)await reviewCtrl.Decide(
            badReq.Id,
            new ReviewRequestDecision([badReq.Items.Single().Id], ApprovalStatus.Approved, null, badReq.Version),
            default);
        reviewCtrlRes.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);

        // 3. R2 runtime outage: AmazonS3Exception & BrokenCircuitException -> STORAGE_UNAVAILABLE (503)
        var outageStorage = new Mock<IStorageService>();
        outageStorage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>()))
            .ThrowsAsync(new AmazonS3Exception("R2 unavailable") { StatusCode = HttpStatusCode.ServiceUnavailable });
        outageStorage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new BrokenCircuitException("R2 circuit open"));

        using var mp3Stream = new MemoryStream([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        var s3UploadFail = await new UploadQuestionAudioCommandHandler(outageStorage.Object, db).Handle(
            new UploadQuestionAudioCommand(mp3Stream, "outage.mp3", "audio/mpeg", mp3Stream.Length, course.Id, lecturer.Id, lecturer.Role), default);
        s3UploadFail.IsSuccess.Should().BeFalse();
        s3UploadFail.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        var circuitPreviewFail = await new GetQuestionAudioPreviewUrlQueryHandler(db, outageStorage.Object).Handle(
            new GetQuestionAudioPreviewUrlQuery(qId, null, head.Id, head.Role), default);
        circuitPreviewFail.IsSuccess.Should().BeFalse();
        circuitPreviewFail.Error.Should().StartWith("STORAGE_UNAVAILABLE:");

        // 4. Trưởng BM không được tạo trực tiếp câu hỏi thi thật qua BatchApproveQuestions.

        var batchApproveRes = await new BatchApproveQuestionsCommandHandler(db).Handle(new BatchApproveQuestionsCommand(
            course.Id,
            head.Id,
            [
                new ApprovedQuestionItemDto(
                    "Batch Fallback Q",
                    "Trình bày nguyên lý SOLID.",
                    QuestionDifficulty.Medium,
                    BloomLevel.Apply,
                    "exam",
                    QuestionSource.Manual,
                    new string('S', 65),
                    ["SOLID"],
                    false,
                    null,
                    BuildValidRubricDraft(),
                    CloId: clo1.Id,
                    QuestionTypeId: null)
            ]), default);
        batchApproveRes.IsSuccess.Should().BeFalse();
        batchApproveRes.Error.Should().StartWith("FORBIDDEN:");
        (await db.ExamQuestions.CountAsync(q => q.Title == "Batch Fallback Q")).Should().Be(0);
    }

    [Fact(DisplayName = "V4-PEN: SaveOfficialBlueprint khóa VoiceOnly & cấm Follow-up đúng chuẩn 7 Archetypes và tự điền AUDIO_NATIVE_RUBRIC cho chương trình Tiếng Anh (ENT)")]
    public async Task OfficialBlueprints_PenArchetypePolicies_EnforceVoiceOnly_ForbidInvalidFollowUp_AndDefaultAudioNativeForEnt()
    {
        var (db, _, head, _, _, _, course, clo1, _, typeStimulus, typeWriting, typeReproduction, _, _) = await SeedBaseAsync();
        await using var _ = db;

        var entProgram = new AcademicProgram
        {
            Id = Guid.NewGuid(),
            Code = SpeechCourseLanguage.EnglishProgramCode,
            Name = "English Preparation",
            IsActive = true
        };
        db.AcademicPrograms.Add(entProgram);
        var trackedCourse = await db.Courses.FirstAsync(c => c.Id == course.Id);
        trackedCourse.AcademicProgramId = entProgram.Id;

        var typeCloze = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READ_ALOUD_CLOZE",
            Name = "Cloze Read Aloud",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
            DisplayOrder = 10,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeRoleplay = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "AI_ROLEPLAY",
            Name = "AI Roleplay",
            ArchetypeCode = QuestionArchetype.AiRoleplay,
            DisplayOrder = 11,
            IsActive = true,
            CreatedBy = head.Id
        };
        var typeAudioQa = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "AUDIO_QA",
            Name = "Audio Q&A",
            ArchetypeCode = QuestionArchetype.AudioPromptOral,
            DisplayOrder = 12,
            IsActive = true,
            CreatedBy = head.Id
        };
        db.CourseQuestionTypes.AddRange(typeCloze, typeRoleplay, typeAudioQa);
        await db.SaveChangesAsync();

        var handler = new SaveOfficialBlueprintCommandHandler(db);

        SaveOfficialBlueprintRequest SingleSlotRequest(SaveOfficialBlueprintSlotInput slot, string name = "BP Policy Test") => new()
        {
            Name = name,
            RequiredSetCount = 2,
            Sections =
            [
                new SaveOfficialBlueprintSectionInput
                {
                    OrderIndex = 1,
                    Title = "Phần 1",
                    DurationMinutes = 10,
                    Slots = [slot]
                }
            ]
        };

        // 1. Mandatory VoiceOnly: reject VoiceWithTranscriptEdit on Cloze, Roleplay, AudioQA, Writing, and Stimulus+AUDIO_NATIVE_RUBRIC
        foreach (var (qtId, gradingMode, minSub, maxSub) in new (Guid, string?, int, int)[]
                 {
                     (typeCloze.Id, SlotGradingMode.AudioNativeRubric, 0, 0),
                     (typeRoleplay.Id, SlotGradingMode.AudioNativeRubric, 0, 0),
                     (typeAudioQa.Id, SlotGradingMode.AudioNativeRubric, 2, 2),
                     (typeWriting.Id, SlotGradingMode.TextRubric, 0, 0),
                     (typeStimulus.Id, SlotGradingMode.AudioNativeRubric, 3, 3)
                 })
        {
            var res = await handler.Handle(new SaveOfficialBlueprintCommand(
                course.Id,
                SingleSlotRequest(new SaveOfficialBlueprintSlotInput
                {
                    SlotOrderInSection = 1,
                    QuestionTypeId = qtId,
                    CloId = clo1.Id,
                    Difficulty = QuestionDifficulty.Medium,
                    MaxPoints = 10m,
                    InputMode = ExamInputMode.VoiceWithTranscriptEdit,
                    TranscriptBufferSeconds = 60,
                    GradingMode = gradingMode,
                    MinSubItems = minSub,
                    MaxSubItems = maxSub
                }),
                head.Id,
                head.Role), default);
            res.IsSuccess.Should().BeFalse($"VoiceWithTranscriptEdit must be rejected for qt={qtId}/{gradingMode}");
            res.Error.Should().StartWith("UNPROCESSABLE: VOICE_ONLY_REQUIRED_FOR_ARCHETYPE:");
        }

        // 2. Forbid Follow-up on Cloze, AudioQA, and OralReproduction
        var clozeFuRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            SingleSlotRequest(new SaveOfficialBlueprintSlotInput
            {
                SlotOrderInSection = 1,
                QuestionTypeId = typeCloze.Id,
                CloId = clo1.Id,
                MaxPoints = 10m,
                InputMode = ExamInputMode.VoiceOnly,
                HasFollowUp = true,
                MaxFollowUpQuestions = 2
            }),
            head.Id,
            head.Role), default);
        clozeFuRes.IsSuccess.Should().BeFalse();
        clozeFuRes.Error.Should().StartWith("UNPROCESSABLE: ARCHETYPE_FOLLOW_UP_FORBIDDEN:");

        var audioQaFuRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            SingleSlotRequest(new SaveOfficialBlueprintSlotInput
            {
                SlotOrderInSection = 1,
                QuestionTypeId = typeAudioQa.Id,
                CloId = clo1.Id,
                MaxPoints = 10m,
                InputMode = ExamInputMode.VoiceOnly,
                MinSubItems = 2,
                MaxSubItems = 2,
                HasFollowUp = true,
                MaxFollowUpQuestions = 1
            }),
            head.Id,
            head.Role), default);
        audioQaFuRes.IsSuccess.Should().BeFalse();
        audioQaFuRes.Error.Should().StartWith("UNPROCESSABLE: ARCHETYPE_FOLLOW_UP_FORBIDDEN:");

        var reproFuRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "BP Repro FU",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Writing & Repro",
                        DurationMinutes = 20,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeWriting.Id,
                                MaxPoints = 5m,
                                InputMode = ExamInputMode.VoiceOnly
                            },
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 2,
                                QuestionTypeId = typeReproduction.Id,
                                MaxPoints = 5m,
                                InputMode = ExamInputMode.VoiceOnly,
                                ContextSourceGlobalOrderIndex = 1,
                                HasFollowUp = true,
                                MaxFollowUpQuestions = 1
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        reproFuRes.IsSuccess.Should().BeFalse();
        reproFuRes.Error.Should().StartWith("UNPROCESSABLE: ARCHETYPE_FOLLOW_UP_FORBIDDEN:");

        // 3. Omitting InputMode & GradingMode on an ENT course defaults to VoiceOnly + AUDIO_NATIVE_RUBRIC on speaking slots
        var entDefaultRes = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN ENT Defaults",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Speaking & Writing",
                        DurationMinutes = 15,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeCloze.Id, MaxPoints = 2m, InputMode = null, GradingMode = null },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = typeStimulus.Id, MaxPoints = 2m, InputMode = null, GradingMode = null, MinSubItems = 3, MaxSubItems = 3 },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 3, QuestionTypeId = typeWriting.Id, MaxPoints = 2m, InputMode = null, GradingMode = null }
                        ]
                    },
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 2,
                        Title = "Follow-up & Audio QA",
                        DurationMinutes = 15,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 1, QuestionTypeId = typeReproduction.Id, MaxPoints = 1m, InputMode = null, GradingMode = null, ContextSourceGlobalOrderIndex = 3, KeepStimulusVisible = false },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 2, QuestionTypeId = typeRoleplay.Id, MaxPoints = 1.5m, InputMode = null, GradingMode = null, HasFollowUp = true, MaxFollowUpQuestions = 2 },
                            new SaveOfficialBlueprintSlotInput { SlotOrderInSection = 3, QuestionTypeId = typeAudioQa.Id, MaxPoints = 1.5m, InputMode = null, GradingMode = null, MinSubItems = 2, MaxSubItems = 2, KeepStimulusVisible = false }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);

        entDefaultRes.IsSuccess.Should().BeTrue(entDefaultRes.Error);
        var savedSlots = entDefaultRes.Value!.Blueprint.Sections.SelectMany(s => s.Slots).OrderBy(s => s.GlobalOrderIndex).ToList();
        savedSlots.Should().OnlyContain(s => s.InputMode == ExamInputMode.VoiceOnly && s.TranscriptBufferSeconds == null);
        savedSlots[0].GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
        savedSlots[1].GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
        savedSlots[2].GradingMode.Should().Be(SlotGradingMode.TextRubric);
        savedSlots[3].GradingMode.Should().Be(SlotGradingMode.CrossBlockCheck);
        savedSlots[4].GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
        savedSlots[5].GradingMode.Should().Be(SlotGradingMode.AudioNativeRubric);
    }

    [Fact]
    public async Task SaveBlueprint_RejectsPrepSecondsExceedingSlotDurationMinus15()
    {
        var (db, _, head, _, _, _, course, _, _, _, _, _, _, _) = await SeedBaseAsync();
        var typeCloze = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "READ_ALOUD_CLOZE",
            Name = "Đọc to hoàn thành đoạn văn",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
            IsActive = true
        };
        db.CourseQuestionTypes.Add(typeCloze);
        await db.SaveChangesAsync();

        var handler = new SaveOfficialBlueprintCommandHandler(db);
        var res = await handler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Strict Prep Exceeds Duration",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 2,
                        HasStrictSlotTimers = true,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeCloze.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.AudioNativeRubric,
                                DurationSeconds = 120,
                                PrepSeconds = 110
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("UNPROCESSABLE: INVALID_PREP_SECONDS:");
    }

    [Fact]
    public async Task OfficialBlueprint_EnglishCourse_AllowsBankQuestionsAndSubmitRegardlessOfDifficultyAndBloom()
    {
        var (db, _, head, lecturer, _, _, _, _, _, _, _, _, _, _) = await SeedBaseAsync();
        var entProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English Preparation" };
        var entCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "ENT001",
            Name = "English Preparation 1",
            AcademicProgramId = entProgram.Id,
            AcademicProgram = entProgram,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var entClo = new CourseClo { Id = Guid.NewGuid(), CourseId = entCourse.Id, CloCode = "CLO1", Description = "Speaking", IsActive = true };
        var entType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = entCourse.Id,
            Code = "READ_ALOUD_CLOZE",
            Name = "Đọc to hoàn thành đoạn văn",
            ArchetypeCode = QuestionArchetype.OralClozeReadAloud,
            IsActive = true
        };
        var entRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = entCourse.Id,
            Name = "PEN Speaking Rubric",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Pronunciation", MaxScore = 5.00m, Weight = 0.50m, BloomLevel = BloomLevel.Apply, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Accuracy", MaxScore = 5.00m, Weight = 0.50m, BloomLevel = BloomLevel.Apply, OrderIndex = 2 }
            ]
        };
        var seProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering" };
        var seCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Application With .NET",
            AcademicProgramId = seProgram.Id,
            AcademicProgram = seProgram,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var seClo = new CourseClo { Id = Guid.NewGuid(), CourseId = seCourse.Id, CloCode = "CLO1", Description = "Clean Architecture", IsActive = true };
        var seTypeOral = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = seCourse.Id,
            Code = "THEORY",
            Name = "Vấn đáp lý thuyết",
            ArchetypeCode = QuestionArchetype.OralStandard,
            IsActive = true
        };
        var seRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = seCourse.Id,
            Name = "SE Oral Rubric",
            TotalMaxScore = 10.00m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Correctness", MaxScore = 5.00m, Weight = 0.50m, BloomLevel = BloomLevel.Apply, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Depth", MaxScore = 5.00m, Weight = 0.50m, BloomLevel = BloomLevel.Analyze, OrderIndex = 2 }
            ]
        };
        db.AcademicPrograms.AddRange(entProgram, seProgram);
        db.Courses.AddRange(entCourse, seCourse);
        db.CourseLecturers.AddRange(
            new CourseLecturer { CourseId = entCourse.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id },
            new CourseLecturer { CourseId = seCourse.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id });
        db.CourseClos.AddRange(entClo, seClo);
        db.CourseQuestionTypes.AddRange(entType, seTypeOral);
        db.Rubrics.AddRange(entRubric, seRubric);
        await db.SaveChangesAsync();

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var entBpRes = await bpHandler.Handle(new SaveOfficialBlueprintCommand(
            entCourse.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "PEN ENT Blueprint",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 1",
                        DurationMinutes = 5,
                        HasStrictSlotTimers = true,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = entType.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                BloomLevel = null,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.AudioNativeRubric,
                                DurationSeconds = 300,
                                PrepSeconds = 30
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        entBpRes.IsSuccess.Should().BeTrue(entBpRes.Error);
        var entSlotId = entBpRes.Value!.Blueprint.Sections.Single().Slots.Single().Id;

        var entEasyQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = entCourse.Id,
            CloId = entClo.Id,
            QuestionTypeId = entType.Id,
            RubricId = entRubric.Id,
            Title = "Cloze Passage A",
            Content = "Read the passage aloud and fill in the missing words accurately.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = lecturer.Id
        };
        db.ExamQuestions.Add(entEasyQuestion);
        await db.SaveChangesAsync();

        // 1. Available questions query for ENT slot (difficulty=medium) returns easy question
        var availHandler = new GetAvailableExamSetQuestionsQueryHandler(db);
        var entAvail = await availHandler.Handle(
            new GetAvailableExamSetQuestionsQuery(
                entBpRes.Value.Blueprint.Id,
                SlotId: entSlotId,
                ActorUserId: lecturer.Id,
                ActorRole: UserRole.Lecturer),
            default);
        entAvail.IsSuccess.Should().BeTrue(entAvail.Error);
        entAvail.Value!.Items.Should().Contain(x => x.QuestionId == entEasyQuestion.Id);

        // 2. ENT exam set with easy question in medium slot passes SetQuestionsWithSlots & Validate
        var entSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = entCourse.Id,
            StructureId = entBpRes.Value.Blueprint.Id,
            SetCode = "ENT001-TEST-01",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true
        };
        db.ExamSets.Add(entSet);
        await db.SaveChangesAsync();

        var setErr = await ExamPaperRules.SetQuestionsWithSlots(
            db, entSet, [new ExamSetSlotAssignmentInput(entSlotId, entEasyQuestion.Id)], null, lecturer.Id, default);
        setErr.Should().BeNull();
        await db.SaveChangesAsync();

        var valErr = await ExamPaperRules.Validate(db, entSet, default);
        valErr.Should().BeNull();

        // 3. SE course still strictly rejects difficulty mismatch
        var seBpRes = await bpHandler.Handle(new SaveOfficialBlueprintCommand(
            seCourse.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "SE Strict Difficulty Blueprint",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Theory",
                        DurationMinutes = 10,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = seTypeOral.Id,
                                Difficulty = QuestionDifficulty.Hard,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        seBpRes.IsSuccess.Should().BeTrue(seBpRes.Error);
        var seSlotId = seBpRes.Value!.Blueprint.Sections.Single().Slots.Single().Id;

        var seEasyQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = seCourse.Id,
            CloId = seClo.Id,
            QuestionTypeId = seTypeOral.Id,
            RubricId = seRubric.Id,
            Title = "SE Easy Question",
            Content = "Explain dependency injection in Clean Architecture.",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = lecturer.Id
        };
        db.ExamQuestions.Add(seEasyQuestion);
        var seSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = seCourse.Id,
            StructureId = seBpRes.Value.Blueprint.Id,
            SetCode = "SE-TEST-01",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true
        };
        db.ExamSets.Add(seSet);
        await db.SaveChangesAsync();

        var seAvail = await availHandler.Handle(
            new GetAvailableExamSetQuestionsQuery(
                seBpRes.Value.Blueprint.Id,
                SlotId: seSlotId,
                ActorUserId: lecturer.Id,
                ActorRole: UserRole.Lecturer),
            default);
        seAvail.IsSuccess.Should().BeTrue(seAvail.Error);
        seAvail.Value!.Items.Should().NotContain(x => x.QuestionId == seEasyQuestion.Id);

        (await ExamPaperRules.SetQuestionsWithSlots(
            db, seSet, [new ExamSetSlotAssignmentInput(seSlotId, seEasyQuestion.Id)], null, lecturer.Id, default)).Should().BeNull();
        await db.SaveChangesAsync();
        var seValErr = await ExamPaperRules.Validate(db, seSet, default);
        seValErr.Should().NotBeNull();
        seValErr.Should().Contain("không khớp độ khó");
    }

    [Fact]
    public async Task LecturerPrepSecondsOverride_ResolvesInWorkstationConfig_And_ConsumeAudioPlay_And_RejectsOutOfBounds()
    {
        // 1. Unit checks for KioskQuestionPresentation.ResolveEffectivePrepSeconds (including explicit 0)
        KioskQuestionPresentation.ResolveEffectivePrepSeconds(240, """{"prepSeconds":0}""", 420).Should().Be(0);
        KioskQuestionPresentation.ResolveEffectivePrepSeconds(240, """{"prepSeconds":180}""", 420).Should().Be(180);
        KioskQuestionPresentation.ResolveEffectivePrepSeconds(240, """{"presentation":{"version":1}}""", 420).Should().Be(240);
        KioskQuestionPresentation.ResolveEffectivePrepSeconds(240, null, 420).Should().Be(240);

        // 2. End-to-end check on OfficialExamHandedOverSetResolver + ConsumeSlotAudioPlayCommandHandler + ExamPaperRules validation
        var (db, _, head, lecturer, _, semester, course, clo, _, typeStimulus, _, _, _, rubric) = await SeedBaseAsync();
        var student = new User { Id = Guid.NewGuid(), Email = "sv@v4.test", FullName = "Sinh viên", Role = UserRole.Student, StudentCode = "SE180999", IsActive = true };
        db.Users.Add(student);

        var bpHandler = new SaveOfficialBlueprintCommandHandler(db);
        var bpRes = await bpHandler.Handle(new SaveOfficialBlueprintCommand(
            course.Id,
            new SaveOfficialBlueprintRequest
            {
                Name = "Part 2 Prep Override Blueprint",
                RequiredSetCount = 2,
                Sections =
                [
                    new SaveOfficialBlueprintSectionInput
                    {
                        OrderIndex = 1,
                        Title = "Part 2",
                        DurationMinutes = 7,
                        HasStrictSlotTimers = true,
                        Slots =
                        [
                            new SaveOfficialBlueprintSlotInput
                            {
                                SlotOrderInSection = 1,
                                QuestionTypeId = typeStimulus.Id,
                                Difficulty = QuestionDifficulty.Medium,
                                MaxPoints = 10.00m,
                                InputMode = ExamInputMode.VoiceOnly,
                                GradingMode = SlotGradingMode.AudioNativeRubric,
                                MinSubItems = 1,
                                MaxSubItems = 3,
                                MaxAudioPlays = 2,
                                DurationSeconds = 420,
                                PrepSeconds = 60
                            }
                        ]
                    }
                ]
            },
            head.Id,
            head.Role), default);
        bpRes.IsSuccess.Should().BeTrue(bpRes.Error);
        var sectionId = bpRes.Value!.Blueprint.Sections.Single().Id;
        var slotId = bpRes.Value.Blueprint.Sections.Single().Slots.Single().Id;

        var validOverrideQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = typeStimulus.Id,
            RubricId = rubric.Id,
            Title = "Listening Override 180s",
            Content = "Listen carefully and answer the question.",
            SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            AuthoringConfigJson = """{"prepSeconds":180}""",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = lecturer.Id,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 1,
                    PromptText = "Summarize the main point.",
                    ExpectedAnswer = "Main point summary",
                    InternalWeight = 1m
                }
            ]
        };
        var outOfBoundsQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = typeStimulus.Id,
            RubricId = rubric.Id,
            Title = "Listening Override 410s (Invalid)",
            Content = "Listen carefully and answer the question.",
            SampleAnswer = new string('D', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            AuthoringConfigJson = """{"prepSeconds":410}""",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true,
            SubmittedBy = lecturer.Id,
            Items =
            [
                new ExamQuestionItem
                {
                    Id = Guid.NewGuid(),
                    OrderIndex = 1,
                    PromptText = "Summarize the main point.",
                    ExpectedAnswer = "Main point summary",
                    InternalWeight = 1m
                }
            ]
        };
        db.ExamQuestions.AddRange(validOverrideQ, outOfBoundsQ);

        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = bpRes.Value.Blueprint.Id,
            SetCode = "PREP-OVERRIDE-01",
            Status = ExamSetStatus.Draft,
            CreatedBy = lecturer.Id,
            IsActive = true
        };
        db.ExamSets.Add(examSet);
        await db.SaveChangesAsync();

        // Out-of-bounds prepSeconds (410s on 420s slot => only 10s < 15s answer time) rejected early
        var badErr = await ExamPaperRules.SetQuestionsWithSlots(
            db, examSet, [new ExamSetSlotAssignmentInput(slotId, outOfBoundsQ.Id)], null, lecturer.Id, default);
        badErr.Should().NotBeNull();
        badErr.Should().StartWith("UNPROCESSABLE:INVALID_PREP_SECONDS:");

        // Valid 180s override accepted and reflected in OfficialExamHandedOverSetResolver
        var okErr = await ExamPaperRules.SetQuestionsWithSlots(
            db, examSet, [new ExamSetSlotAssignmentInput(slotId, validOverrideQ.Id)], null, lecturer.Id, default);
        okErr.Should().BeNull();
        await db.SaveChangesAsync();

        var loadedEsq = await db.ExamSetQuestions
            .Include(x => x.ExamQuestion)
            .Include(x => x.StructureSlot).ThenInclude(sl => sl!.Section)
            .Include(x => x.StructureSlot).ThenInclude(sl => sl!.QuestionType)
            .SingleAsync(x => x.ExamSetId == examSet.Id);
        var resolvedCfg = OfficialExamHandedOverSetResolver.ResolveSlotConfig(loadedEsq, 1);
        resolvedCfg.PrepSeconds.Should().BeNull();
        resolvedCfg.DurationSeconds.Should().Be(420);

        // ConsumeSlotAudioPlayCommandHandler respects the 180s override (not the 60s slot default!)
        var startedAt = new DateTime(2026, 12, 17, 10, 0, 0, DateTimeKind.Utc);
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = bpRes.Value.Blueprint.Id,
            Title = "Official Prep Test",
            Status = "scheduled",
            ExamAttemptType = OfficialExamAttemptType.FinalExam
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "P101",
            StartTime = startedAt.AddMinutes(-5),
            EndTime = startedAt.AddMinutes(30),
            MaxSeats = 24,
            IsExamPublished = true,
            Status = "in_progress"
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ExamSetId = examSet.Id,
            StructureId = bpRes.Value.Blueprint.Id,
            HandedOverBy = head.Id,
            HandedOverAt = startedAt.AddHours(-1)
        };
        const string deviceId = "kiosk-device-000001";
        const string sessionToken = "kiosk-session-token-000001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            ExamStartedAt = startedAt,
            ExamDeadlineUtc = startedAt.AddMinutes(7),
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };
        var secState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = sectionId,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            StartedAt = startedAt,
            DeadlineUtc = startedAt.AddMinutes(7)
        };
        var slotState = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = secState.Id,
            SlotId = slotId,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = 420,
            StartedAt = startedAt,
            DeadlineUtc = startedAt.AddSeconds(420),
            MaxAudioPlays = 2
        };
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.StudentExamTickets.Add(ticket);
        db.TicketSectionStates.Add(secState);
        db.TicketSlotStates.Add(slotState);
        await db.SaveChangesAsync();

        // At +90s (prep timer lock removed by exam policy -> audio play is immediately allowed!)
        var clockAt90s = new FixedTimeProvider(new DateTimeOffset(startedAt.AddSeconds(90), TimeSpan.Zero));
        var consumeAt90 = await new ConsumeSlotAudioPlayCommandHandler(db, clockAt90s).Handle(
            new ConsumeSlotAudioPlayCommand(student.Id, ticket.Id, slotId, Guid.NewGuid(), deviceId, sessionToken),
            default);
        consumeAt90.IsSuccess.Should().BeTrue(consumeAt90.Error);
        consumeAt90.Value!.AudioPlayCount.Should().Be(1);

        // Second play at +185s -> Allowed (2/2)!
        var clockAt185s = new FixedTimeProvider(new DateTimeOffset(startedAt.AddSeconds(185), TimeSpan.Zero));
        var consumeAt185 = await new ConsumeSlotAudioPlayCommandHandler(db, clockAt185s).Handle(
            new ConsumeSlotAudioPlayCommand(student.Id, ticket.Id, slotId, Guid.NewGuid(), deviceId, sessionToken),
            default);
        consumeAt185.IsSuccess.Should().BeTrue(consumeAt185.Error);
        consumeAt185.Value!.AudioPlayCount.Should().Be(2);
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }
}
