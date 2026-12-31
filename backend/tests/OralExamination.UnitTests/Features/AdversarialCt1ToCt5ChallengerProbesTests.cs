using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using OralExamination.Application;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamStructure;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Practice.Commands.CompletePracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.ReviewQuestionDecision;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features;

public sealed class AdversarialCt1ToCt5ChallengerProbesTests
{
    private static OralExamDbContext CreateDb(string? name = null) =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(name ?? $"AdvProbe_{Guid.NewGuid():N}")
            .Options);

    private static Rubric CreateRubric(Guid courseId, string name = "English Rubric")
    {
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = name,
            TotalMaxScore = 10.00m,
            IsActive = true
        };
        rubric.Criteria =
        [
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Content", MaxScore = 6.00m, Weight = 0.60m, OrderIndex = 1 },
            new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Delivery", MaxScore = 4.00m, Weight = 0.40m, OrderIndex = 2 }
        ];
        return rubric;
    }

    private static RubricDraftDto ValidRubricDraft() =>
        new("Draft Rubric", "Desc", 10.00m,
        [
            new("Content", 6.00m, 0.60m, BloomLevel.Understand, "Good", 1),
            new("Delivery", 4.00m, 0.40m, BloomLevel.Apply, "Clear", 2)
        ]);

    // =========================================================================
    // PROBE 1: Part 4 Lockout across Entrypoints
    // =========================================================================

    [Fact(DisplayName = "Probe-P1-01: ReviewQuestionDecision trên QuestionsController phải trả HTTP 422 khi duyệt câu hỏi Practice mang Part 4 (hiện trả 400)")]
    public async Task ReviewDecision_Controller_Part4PracticeQuestion_Returns422()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.p4@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.p4@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = head.Id };
        var rubric = CreateRubric(course.Id);
        var pq = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = roleplayType.Id,
            RubricId = rubric.Id,
            Title = "Legacy Part 4 Practice",
            Content = "Roleplay prompt",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = lecturer.Id,
            IsActive = false
        };

        db.Users.AddRange(head, lecturer);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(roleplayType);
        db.Rubrics.Add(rubric);
        db.PracticeQuestions.Add(pq);
        await db.SaveChangesAsync();

        var handlerResult = await new ReviewQuestionDecisionCommandHandler(db).Handle(
            new ReviewQuestionDecisionCommand(pq.Id, head.Id, ApprovalStatus.Approved, "Approve", UsageScope.Practice),
            CancellationToken.None);

        handlerResult.IsSuccess.Should().BeFalse();
        handlerResult.Error.Should().Contain("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK");

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<ReviewQuestionDecisionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(handlerResult);

        var controller = new QuestionsController(senderMock.Object)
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

        var actionResult = await controller.ReviewDecision(
            pq.Id,
            new QuestionReviewDecisionRequestDto(ApprovalStatus.Approved, "Approve", UsageScope.Practice));

        var objResult = actionResult.Should().BeAssignableTo<ObjectResult>().Subject;
        objResult.StatusCode.Should().Be(422, "ReviewDecision must map UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK to HTTP 422, not 400");
    }

    [Fact(DisplayName = "Probe-P1-02: BatchApproveQuestions trên môn Tiếng Anh với usageScope=practice khi bỏ trống QuestionTypeId phải từ chối với QUESTION_TYPE_REQUIRED")]
    public async Task BatchApproveQuestions_EnglishPracticeScope_OmittedQuestionTypeId_MustBeRejected()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.ba@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var roleplayType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = head.Id };

        db.Users.Add(head);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(roleplayType);
        await db.SaveChangesAsync();

        var res = await new BatchApproveQuestionsCommandHandler(db).Handle(
            new BatchApproveQuestionsCommand(
                course.Id,
                head.Id,
                [
                    new ApprovedQuestionItemDto(
                        "English Question Missing Type",
                        "Question content without QuestionTypeId or CloId",
                        QuestionDifficulty.Medium,
                        BloomLevel.Understand,
                        UsageScope.Practice,
                        QuestionSource.AiGenerated,
                        new string('M', 60),
                        ["Key 1"],
                        false,
                        null,
                        ValidRubricDraft(),
                        CloId: null,
                        QuestionTypeId: null)
                ]),
            CancellationToken.None);

        res.IsSuccess.Should().BeFalse("English usageScope=practice without QuestionTypeId must fail with QUESTION_TYPE_REQUIRED rather than saving QuestionTypeId=null & CloId=null");
        res.Error.Should().Contain("QUESTION_TYPE_REQUIRED");
    }

    [Fact(DisplayName = "Probe-P1-03: GetPracticeSessionQueryHandler fallback khi phiên chưa có câu hỏi (SelectedQuestionIds rỗng) không được trả về câu Part 4")]
    public async Task GetPracticeSession_EmptySelectedQuestionIdsFallback_ExcludesPart4AndRespectsSelectedQuestionTypes()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.gps@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.gps@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = head.Id };
        var part4Type = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Roleplay", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = head.Id };

        var writingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = writingType.Id,
            RubricId = rubric.Id,
            Title = "Writing Q",
            Content = "Write essay",
            SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var part4Q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = part4Type.Id,
            RubricId = rubric.Id,
            Title = "Part 4 Q",
            Content = "Roleplay scenario",
            SampleAnswer = new string('R', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            SelectedQuestionIdsJson = "[]",
            SelectedQuestionTypeIdsJson = $"[\"{writingType.Id:D}\"]",
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };

        db.Users.AddRange(head, student);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.AddRange(writingType, part4Type);
        db.PracticeQuestions.AddRange(writingQ, part4Q);
        db.PracticeSessions.Add(session);
        await db.SaveChangesAsync();

        var res = await new GetPracticeSessionQueryHandler(db).Handle(
            new GetPracticeSessionQuery(session.Id, student.Id),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.Questions.Select(q => q.QuestionId).Should().NotContain(part4Q.Id);
        res.Value.Questions.Select(q => q.QuestionId).Should().ContainSingle().Which.Should().Be(writingQ.Id);
    }

    [Fact(DisplayName = "Probe-P1-04: StartMockExam đường phẳng (SE / không có Sections) không được bốc câu Part 4")]
    public async Task StartMockExam_FlatStructurePath_ExcludesPart4PracticeQuestions()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.flat@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.flat@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var seProg = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "SE Capstone", SemesterId = sem.Id, AcademicProgramId = seProg.Id, AcademicProgram = seProg, DepartmentHeadUserId = head.Id, MaxMockExamsPerDay = 3, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var part4Type = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AI_ROLEPLAY", Name = "Part 4", ArchetypeCode = QuestionArchetype.AiRoleplay, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Flat Mock",
            StructureKind = ExamStructureKind.Mock,
            TotalQuestions = 1,
            DurationMinutes = 15,
            BloomDistribution = "{\"Apply\":1}",
            IsActive = true
        };
        var part4Q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = part4Type.Id,
            RubricId = rubric.Id,
            Title = "Part 4 in flat bank",
            Content = "Roleplay scenario",
            SampleAnswer = new string('P', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        db.Users.AddRange(head, student);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(seProg);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(part4Type);
        db.ExamStructures.Add(structure);
        db.PracticeQuestions.Add(part4Q);
        await db.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(db, course.Id, student.Id);

        var res = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(course.Id, student.Id, false), CancellationToken.None);

        res.IsSuccess.Should().BeFalse("StartMockExam flat path must exclude Part 4 questions and fail instead of drawing a Part 4 question");
    }

    // =========================================================================
    // PROBE 2: MF-01 Practice Edge Cases
    // =========================================================================

    [Fact(DisplayName = "Probe-MF01-01: Nộp thiếu câu con STIMULUS_MULTI_ORAL rồi CompletePracticeSession không được thổi phồng điểm 10.0")]
    public async Task CompletePracticeSession_PartialStimulusMultiOral_PadsMissingItemsAndPreventsScoreInflation()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.m1@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.m1@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, IsActive = true, CreatedBy = head.Id };

        var readingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = readingType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.1 Reading",
            Content = "Passage content",
            SampleAnswer = new string('R', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var item1 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 1, PromptText = "Q1?", ExpectedAnswer = "A1", InternalWeight = 1.0000m };
        var item2 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 2, PromptText = "Q2?", ExpectedAnswer = "A2", InternalWeight = 1.0000m };
        var item3 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 3, PromptText = "Q3?", ExpectedAnswer = "A3", InternalWeight = 1.0000m };
        readingQ.Items = [item1, item2, item3];

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            SelectedQuestionIds = [readingQ.Id],
            StartedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };

        var ans1 = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = readingQ.Id,
            QuestionItemId = item1.Id,
            StudentId = student.Id,
            OrderIndex = 1,
            AnswerText = "Answer 1",
            InputModality = "VOICE",
            Status = "graded",
            SubmittedAt = DateTime.UtcNow
        };
        ans1.AiEvaluations.Add(new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "practice",
            StudentId = student.Id,
            PracticeAnswerId = ans1.Id,
            TotalScore = 10.0m,
            ConfidenceScore = 0.95m,
            Feedback = "Perfect",
            EvaluatedAt = DateTime.UtcNow
        });

        db.Users.AddRange(head, student);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(readingType);
        db.PracticeQuestions.Add(readingQ);
        db.PracticeSessions.Add(session);
        db.PracticeAnswers.Add(ans1);
        await db.SaveChangesAsync();

        var completeRes = await new CompletePracticeSessionCommandHandler(db)
            .Handle(new CompletePracticeSessionCommand(session.Id, student.Id), CancellationToken.None);

        completeRes.IsSuccess.Should().BeTrue(completeRes.Error);

        var savedSession = await db.PracticeSessions.Include(s => s.Answers).SingleAsync(s => s.Id == session.Id);
        savedSession.TotalScore.Should().Be(3.33m, "1/3 items scored 10.0 and 2/3 items skipped must average to 3.33, NOT 10.00");
        savedSession.Answers.Should().HaveCount(3, "missing items 2 and 3 must be padded as skipped 0.0 answers");
    }

    [Fact(DisplayName = "Probe-MF01-02: Nộp thiếu câu con STIMULUS_MULTI_ORAL rồi hết hạn inactivity timeout không được thổi phồng điểm 10.0")]
    public async Task PracticeTimeoutHelper_PartialStimulusMultiOral_PadsMissingItemsAndPreventsScoreInflation()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.to@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.to@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var readingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READING_MULTI_ORAL", Name = "Reading", ArchetypeCode = QuestionArchetype.StimulusMultiOral, IsActive = true, CreatedBy = head.Id };

        var readingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = readingType.Id,
            RubricId = rubric.Id,
            Title = "Part 2.1 Reading",
            Content = "Passage content",
            SampleAnswer = new string('R', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var item1 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 1, PromptText = "Q1?", ExpectedAnswer = "A1", InternalWeight = 1.0000m };
        var item2 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = readingQ.Id, OrderIndex = 2, PromptText = "Q2?", ExpectedAnswer = "A2", InternalWeight = 3.0000m };
        readingQ.Items = [item1, item2];

        var lastActivity = DateTime.UtcNow.AddMinutes(-10);
        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            SelectedQuestionIds = [readingQ.Id],
            StartedAt = lastActivity.AddMinutes(-1),
            LastActivityAt = lastActivity
        };

        var ans1 = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = readingQ.Id,
            QuestionItemId = item1.Id,
            StudentId = student.Id,
            OrderIndex = 1,
            AnswerText = "Answer 1",
            InputModality = "VOICE",
            Status = "graded",
            SubmittedAt = lastActivity
        };
        ans1.AiEvaluations.Add(new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "practice",
            StudentId = student.Id,
            PracticeAnswerId = ans1.Id,
            TotalScore = 10.0m,
            ConfidenceScore = 0.95m,
            Feedback = "Perfect",
            EvaluatedAt = lastActivity
        });

        db.Users.AddRange(head, student);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(readingType);
        db.PracticeQuestions.Add(readingQ);
        db.PracticeSessions.Add(session);
        db.PracticeAnswers.Add(ans1);
        await db.SaveChangesAsync();

        var timedOut = await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(
            db,
            session,
            timeoutMinutes: 5,
            CancellationToken.None,
            utcNow: DateTime.UtcNow);

        timedOut.Should().BeTrue();
        session.TotalScore.Should().Be(2.50m, "item1 (weight 1) = 10.0 and missing item2 (weight 3) = 0.0 -> 10/(1+3) = 2.50, NOT 10.00");
    }

    [Fact(DisplayName = "Probe-MF01-03: ClozeAnswerGradingHelper phải chấm đúng đoạn văn VOICE Whisper có dấu phẩy tách thành 5 mệnh đề")]
    public void ClozeAnswerGradingHelper_VoiceFullPassageWithFourCommas_GradesOrderedTargetWordsInsteadOf5DelimitedClauses()
    {
        var q = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            SampleAnswer = "[Key: (1) routine, (2) focus, (3) share, (4) stress, (5) progress]",
            Items =
            [
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 1, PromptText = "B1", ExpectedAnswer = "routine", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 2, PromptText = "B2", ExpectedAnswer = "focus", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 3, PromptText = "B3", ExpectedAnswer = "share", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 4, PromptText = "B4", ExpectedAnswer = "stress", InternalWeight = 1.0m },
                new PracticeQuestionItem { Id = Guid.NewGuid(), OrderIndex = 5, PromptText = "B5", ExpectedAnswer = "progress", InternalWeight = 1.0m }
            ]
        };

        var whisperTranscriptWithFourCommas =
            "Every morning I follow a routine, then I keep quiet focus, next I share notes with friends, we reduce exam stress, and we make real progress.";

        var outcome = ClozeAnswerGradingHelper.Evaluate(q, null, whisperTranscriptWithFourCommas, "VOICE");

        outcome.CorrectCount.Should().Be(5, "all 5 target words appear in order in the spoken passage despite 4 commas splitting it into 5 clauses");
        outcome.Score.Should().Be(10.0m);
    }

    // =========================================================================
    // PROBE 3 & 4: Verified Invariants on MF-02 & MF-05 (Regression Guards)
    // =========================================================================

    [Fact(DisplayName = "Probe-MF05-01: QUESTION_TYPES từ chối câu DRAFT và câu khác môn trong SelectedQuestionIds với HTTP 422")]
    public async Task InClassShift_QuestionTypes_RejectsDraftOrCrossCourseSelectedQuestions_With422()
    {
        await using var db = CreateDb();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.mf05@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", IsActive = true };
        var course1 = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "ENT403", AcademicProgramId = program.Id, AcademicProgram = program, IsActive = true };
        var course2 = new Course { Id = Guid.NewGuid(), Code = "ENT503", Name = "ENT503", AcademicProgramId = program.Id, AcademicProgram = program, IsActive = true };
        var cls1 = new Class { Id = Guid.NewGuid(), Code = "ENT403-01", Name = "C1", CourseId = course1.Id, Course = course1, LecturerId = lecturer.Id, IsActive = true };
        var rubric = CreateRubric(course1.Id);
        var type1 = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course1.Id, Code = "ENGLISH_WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = lecturer.Id };
        var type2 = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course2.Id, Code = "ENGLISH_WRITING", Name = "Writing 2", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = lecturer.Id };

        var approvedC1 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course1.Id, QuestionTypeId = type1.Id, RubricId = rubric.Id, Title = "OK", Content = "Write", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var draftC1 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course1.Id, QuestionTypeId = type1.Id, RubricId = rubric.Id, Title = "Draft", Content = "Write", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Draft, IsActive = true };
        var approvedC2 = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course2.Id, QuestionTypeId = type2.Id, RubricId = rubric.Id, Title = "Cross", Content = "Write", SampleAnswer = new string('C', 60), Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        db.Users.Add(lecturer);
        db.AcademicPrograms.Add(program);
        db.Courses.AddRange(course1, course2);
        db.Classes.Add(cls1);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.AddRange(type1, type2);
        db.PracticeQuestions.AddRange(approvedC1, draftC1, approvedC2);
        await db.SaveChangesAsync();

        var handler = new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator());
        var start = DateTime.UtcNow.AddMinutes(15);
        var end = start.AddMinutes(45);

        var draftRes = await handler.Handle(new CreateInClassShiftCommand(
            lecturer.Id, cls1.Id, "Draft Basket", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            SelectedQuestionIds: [approvedC1.Id, draftC1.Id],
            TotalQuestionsPerStudent: 1,
            TypeAllocations: [new InClassShiftTypeAllocationInput(type1.Id, 1)]), CancellationToken.None);

        draftRes.IsSuccess.Should().BeFalse();
        InClassShiftErrors.IsUnprocessablePoolError(draftRes.Error).Should().BeTrue();

        var crossRes = await handler.Handle(new CreateInClassShiftCommand(
            lecturer.Id, cls1.Id, "Cross Course Basket", start, end,
            QuestionPoolMode: "QUESTION_TYPES",
            SelectedQuestionIds: [approvedC1.Id, approvedC2.Id],
            TotalQuestionsPerStudent: 1,
            TypeAllocations: [new InClassShiftTypeAllocationInput(type1.Id, 1)]), CancellationToken.None);

        crossRes.IsSuccess.Should().BeFalse();
        InClassShiftErrors.IsUnprocessablePoolError(crossRes.Error).Should().BeTrue();
    }

    [Fact(DisplayName = "Probe-MF05-02: Bảo toàn cổng CT-7 (OTP brute-force alert, Device mismatch, Hold chặn nộp bài) & khóa điểm SV trước FINALIZED")]
    public async Task InClassShift_Ct7SecurityAndFinalizedScoreGating_Preserved()
    {
        await using var db = CreateDb();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.sec@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.sec@fpt.edu.vn", FullName = "SV", StudentCode = "SE190099", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "ENT403", AcademicProgramId = program.Id, AcademicProgram = program, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "ENT403-01", Name = "C1", CourseId = course.Id, Course = course, LecturerId = lecturer.Id, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = lecturer.Id };
        var q = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Essay", Content = "Write", SampleAnswer = new string('W', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        var secret = TotpPasswordHelper.GenerateSecretKey();
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "CT-7 Probe",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(45),
            Status = "IN_PROGRESS",
            QuestionPoolMode = "QUESTION_TYPES",
            TotalQuestionsPerStudent = 1,
            ExamDurationMinutes = 20,
            TotpSecretKey = secret
        };

        db.Users.AddRange(lecturer, student);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" });
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(writingType);
        db.PracticeQuestions.Add(q);
        db.InClassExamShifts.Add(shift);
        db.InClassShiftTypeAllocations.Add(new InClassShiftTypeAllocation { Id = Guid.NewGuid(), ShiftId = shift.Id, QuestionTypeId = writingType.Id, QuestionCount = 1 });
        await db.SaveChangesAsync();

        var monitor = new InClassShiftSecurityMonitor();
        var queue = new Mock<IGradingQueueChannel>();
        var enterHandler = new EnterInClassShiftCommandHandler(db, new EnterInClassShiftCommandValidator(), queue.Object, securityMonitor: monitor);

        // 1. 5 failed OTP attempts trigger OTP_BRUTE_FORCE audit alert
        for (int i = 0; i < 5; i++)
        {
            var badOtp = await enterHandler.Handle(new EnterInClassShiftCommand(student.Id, shift.Id, "000000", DeviceId: "dev-1", ClientIpAddress: "10.0.0.5"), CancellationToken.None);
            badOtp.IsSuccess.Should().BeFalse();
        }

        monitor.GetAlerts(shift.Id).Should().Contain(a => a.AlertType == "OTP_BRUTE_FORCE");

        // 2. Valid OTP binds dev-1, Resume with dev-2 triggers RESUME_DEVICE_MISMATCH
        var validOtp = TotpPasswordHelper.GenerateCode(secret);
        var enterOk = await enterHandler.Handle(new EnterInClassShiftCommand(student.Id, shift.Id, validOtp, DeviceId: "dev-1", ClientIpAddress: "10.0.0.5"), CancellationToken.None);
        enterOk.IsSuccess.Should().BeTrue(enterOk.Error);

        var resumeMismatch = await new ResumeInClassShiftCommandHandler(db, queue.Object, monitor)
            .Handle(new ResumeInClassShiftCommand(student.Id, shift.Id, DeviceId: "dev-2", ClientIpAddress: "10.0.0.9"), CancellationToken.None);
        resumeMismatch.IsSuccess.Should().BeTrue();
        monitor.GetAlerts(shift.Id).Should().Contain(a => a.AlertType == "RESUME_DEVICE_MISMATCH");

        // 3. Hold blocks SubmitInClassShiftAnswer, Release allows submit
        monitor.SetParticipantHold(shift.Id, student.Id, true, "Verify ID", lecturer.Id);
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(db, queue.Object, new SubmitInClassShiftAnswerCommandValidator(), monitor);
        var held = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, q.Id, "Essay body", InputModality: "TEXT"), CancellationToken.None);
        held.IsSuccess.Should().BeFalse();
        held.Error.Should().Contain("PARTICIPANT_ON_HOLD");

        monitor.SetParticipantHold(shift.Id, student.Id, false, null, lecturer.Id);
        var submitted = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, q.Id, "Essay body", InputModality: "TEXT"), CancellationToken.None);
        submitted.IsSuccess.Should().BeTrue(submitted.Error);

        // 4. Simulate AI grading while shift is still CLOSED (not FINALIZED) -> student MUST see null scores
        var subRow = await db.InClassExamSubmissions.SingleAsync(s => s.Id == submitted.Value!.SubmissionId);
        subRow.AiScore = 8.50m;
        subRow.FinalScore = 8.50m;
        subRow.AiFeedback = "Secret feedback";
        subRow.Status = "AI_GRADED";
        var partRow = await db.InClassShiftParticipants.SingleAsync(p => p.ShiftId == shift.Id && p.StudentId == student.Id);
        partRow.TotalAiScore = 8.50m;
        partRow.TotalFinalScore = 8.50m;
        shift.Status = "CLOSED";
        await db.SaveChangesAsync();

        var studentBeforeFinalize = await new GetInClassShiftByIdQueryHandler(db, monitor)
            .Handle(new GetInClassShiftByIdQuery(student.Id, shift.Id), CancellationToken.None);
        studentBeforeFinalize.IsSuccess.Should().BeTrue();
        studentBeforeFinalize.Value!.Participants.Single().TotalFinalScore.Should().BeNull();
        studentBeforeFinalize.Value.Submissions.Single().FinalScore.Should().BeNull();
        studentBeforeFinalize.Value.Submissions.Single().AiFeedback.Should().BeNull();
        studentBeforeFinalize.Value.SecurityAlerts.Should().BeNull();

        var subBeforeFinalize = await new GetStudentInClassSubmissionQueryHandler(db)
            .Handle(new GetStudentInClassSubmissionQuery(student.Id, shift.Id, q.Id), CancellationToken.None);
        subBeforeFinalize.IsSuccess.Should().BeTrue();
        subBeforeFinalize.Value!.FinalScore.Should().BeNull();

        // After FINALIZED + IsLocked -> student sees scores
        shift.Status = "FINALIZED";
        shift.IsLocked = true;
        await db.SaveChangesAsync();

        var studentAfterFinalize = await new GetInClassShiftByIdQueryHandler(db, monitor)
            .Handle(new GetInClassShiftByIdQuery(student.Id, shift.Id), CancellationToken.None);
        studentAfterFinalize.IsSuccess.Should().BeTrue();
        studentAfterFinalize.Value!.Participants.Single().TotalFinalScore.Should().Be(8.50m);
        studentAfterFinalize.Value.Submissions.Single().FinalScore.Should().Be(8.50m);
    }

    [Fact(DisplayName = "Probe-RedTeam-P0-01: UpdateInClassShift giữ nguyên giỏ selectedQuestionIds & typeAllocations không bị crash EF duplicate-key")]
    public async Task UpdateInClassShift_QuestionTypesWithSelectedBasket_DiffsWithoutTrackingKeyCollision()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.u1@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.u1@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT402", Name = "English 4", SemesterId = sem.Id, AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, Course = course, LecturerId = lecturer.Id, Code = "SE1801", Name = "ENT402-01", IsActive = true };
        var rubric = CreateRubric(course.Id);
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Part 3 Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = head.Id };
        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id,
            Title = "Essay 1", Content = "Write essay 1", SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var q2 = new PracticeQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id,
            Title = "Essay 2", Content = "Write essay 2", SampleAnswer = new string('E', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };

        db.Users.AddRange(head, lecturer);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(writingType);
        db.PracticeQuestions.AddRange(q1, q2);
        await db.SaveChangesAsync();

        var start = DateTime.UtcNow.AddHours(1);
        var end = start.AddHours(1);
        var createRes = await new CreateInClassShiftCommandHandler(db, new CreateInClassShiftCommandValidator())
            .Handle(new CreateInClassShiftCommand(
                lecturer.Id, cls.Id, "Initial Shift", start, end,
                QuestionPoolMode: InClassShiftPoolConfig.QuestionTypes,
                SelectedQuestionIds: [q1.Id, q2.Id],
                TotalQuestionsPerStudent: 1,
                ExamDurationMinutes: 20,
                TypeAllocations: [new InClassShiftTypeAllocationInput(writingType.Id, 1)]),
                CancellationToken.None);
        createRes.IsSuccess.Should().BeTrue(createRes.Error);

        // Update shift keeping the exact same basket [q1, q2] and allocation (previously threw InvalidOperationException in EF ChangeTracker)
        var updateRes = await new UpdateInClassShiftCommandHandler(db)
            .Handle(new UpdateInClassShiftCommand(
                lecturer.Id, createRes.Value!.Id, "Renamed Shift", start, end.AddMinutes(15),
                QuestionPoolMode: InClassShiftPoolConfig.QuestionTypes,
                SelectedQuestionIds: [q1.Id, q2.Id],
                TotalQuestionsPerStudent: 2,
                ExamDurationMinutes: 25,
                TypeAllocations: [new InClassShiftTypeAllocationInput(writingType.Id, 2)]),
                CancellationToken.None);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);

        var savedAlloc = await db.InClassShiftTypeAllocations.AsNoTracking().SingleAsync(a => a.ShiftId == createRes.Value.Id);
        savedAlloc.QuestionCount.Should().Be(2);
        var savedBasket = await db.InClassShiftSelectedQuestions.AsNoTracking()
            .Where(sq => sq.ShiftId == createRes.Value.Id)
            .Select(sq => sq.PracticeQuestionId)
            .ToListAsync();
        savedBasket.Should().BeEquivalentTo([q1.Id, q2.Id]);
    }

    [Fact(DisplayName = "Probe-RedTeam-P1-01: MF-01 chặn nộp trộn whole+item trên ORAL_CLOZE_READ_ALOUD & MF-05 chặn cứng questionItemId trên Cloze")]
    public async Task PracticeAndInClass_BlockMixedGranularityAndDisallowedClozeItemIds()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.c1@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.c1@fpt.edu.vn", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.c1@fpt.edu.vn", FullName = "SV", StudentCode = "SE190888", Role = UserRole.Student, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT402", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, ExamInputMode = "VoiceOnly", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "ENT402-01", Name = "C1", CourseId = course.Id, Course = course, LecturerId = lecturer.Id, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var clozeType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "READ_ALOUD_CLOZE", Name = "Cloze", ArchetypeCode = QuestionArchetype.OralClozeReadAloud, IsActive = true, CreatedBy = head.Id };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = head.Id };
        var clozeQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = clozeType.Id, RubricId = rubric.Id,
            Title = "Cloze", Content = "[1:r___] [2:f___]", SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var item1 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 1, PromptText = "Blank 1", ExpectedAnswer = "routine", InternalWeight = 1.0m };
        var item2 = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = clozeQ.Id, OrderIndex = 2, PromptText = "Blank 2", ExpectedAnswer = "focus", InternalWeight = 1.0m };
        clozeQ.Items = [item1, item2];

        var writingQ = new PracticeQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id,
            Title = "Writing", Content = "Essay", SampleAnswer = new string('W', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var writingItem = new PracticeQuestionItem { Id = Guid.NewGuid(), PracticeQuestionId = writingQ.Id, OrderIndex = 1, PromptText = "Unused", ExpectedAnswer = "Unused", InternalWeight = 1.0m };
        writingQ.Items = [writingItem];

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StudentId = student.Id,
            PracticeMode = "per_question", Status = "in_progress",
            SelectedQuestionIds = [clozeQ.Id, writingQ.Id], StartedAt = DateTime.UtcNow, LastActivityAt = DateTime.UtcNow
        };

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(), ClassId = cls.Id, LecturerId = lecturer.Id, ShiftName = "Cloze Shift",
            StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(45),
            Status = "IN_PROGRESS", QuestionPoolMode = "QUESTION_TYPES", TotalQuestionsPerStudent = 1,
            ExamDurationMinutes = 20, TotpSecretKey = TotpPasswordHelper.GenerateSecretKey()
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, Status = "IN_PROGRESS",
            JoinedAt = DateTime.UtcNow.AddMinutes(-1), AssignedQuestionId = clozeQ.Id,
            AssignedQuestionIdsJson = InClassShiftPoolConfig.SerializeGuidList([clozeQ.Id])
        };

        db.Users.AddRange(head, lecturer, student);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" });
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.AddRange(clozeType, writingType);
        db.PracticeQuestions.AddRange(clozeQ, writingQ);
        db.PracticeSessions.Add(session);
        db.InClassExamShifts.Add(shift);
        db.InClassShiftParticipants.Add(participant);
        await db.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        var practiceHandler = new SubmitPracticeAnswerCommandHandler(db, queue.Object);

        // 1. MF-01: TEXT_WRITING rejects questionItemId outright
        var writingWithItem = await practiceHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, writingQ.Id, student.Id, "Essay body", false, null, QuestionItemId: writingItem.Id, InputModality: "TEXT"),
            CancellationToken.None);
        writingWithItem.IsSuccess.Should().BeFalse();
        writingWithItem.Error.Should().Contain("INVALID_QUESTION_ITEM");

        // 2. MF-01: Submitting whole Cloze (null) succeeds, then attempting to submit per-item (item1.Id) on same question is blocked with MIXED_SUBMISSION_GRANULARITY
        var wholeCloze = await practiceHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, clozeQ.Id, student.Id, "routine, focus", false, null, QuestionItemId: null, InputModality: "TEXT"),
            CancellationToken.None);
        wholeCloze.IsSuccess.Should().BeTrue(wholeCloze.Error);

        var mixedClozeItem = await practiceHandler.Handle(
            new SubmitPracticeAnswerCommand(session.Id, clozeQ.Id, student.Id, "routine", false, null, QuestionItemId: item1.Id, InputModality: "TEXT"),
            CancellationToken.None);
        mixedClozeItem.IsSuccess.Should().BeFalse();
        mixedClozeItem.Error.Should().Contain("MIXED_SUBMISSION_GRANULARITY");

        // 3. MF-05: In-class Cloze rejects questionItemId outright (prevents phantom 0-score auto-submit row)
        var inClassHandler = new SubmitInClassShiftAnswerCommandHandler(db, queue.Object, new SubmitInClassShiftAnswerCommandValidator());
        var inClassClozeItem = await inClassHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, clozeQ.Id, "routine", QuestionItemId: item1.Id, InputModality: "TEXT"),
            CancellationToken.None);
        inClassClozeItem.IsSuccess.Should().BeFalse();
        inClassClozeItem.Error.Should().Contain("INVALID_QUESTION_ITEM");
    }

    [Fact(DisplayName = "Probe-RedTeam-P1-02: StartMockExam và ResumeMockExamSession nhất quán luồng phẳng cho môn SE có MOCK_STD dù kho câu có QuestionTypeId")]
    public async Task MockExam_SeCourseWithMockStdAndTypedQuestion_StartAndResumeStaySymmetricFlatMode()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.se@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec.se@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.se@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Software Architecture", SemesterId = sem.Id, AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, MaxMockExamsPerDay = 3, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, LecturerId = lecturer.Id, Code = "SE1801", Name = "SWD392-01", IsActive = true };
        var enroll = new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = student.Id, Status = "enrolled" };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Design", OrderIndex = 1, IsActive = true };
        var rubric = CreateRubric(course.Id);
        var mockStdType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "MOCK_STD", Name = "Standard", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true, CreatedBy = head.Id };
        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = mockStdType.Id, RubricId = rubric.Id,
            Title = "Architecture Q1", Content = "Explain Clean Architecture", SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Understand, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(), BlueprintGroupId = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id,
            Name = "SWD392 Mock", StructureKind = ExamStructureKind.Mock, Version = 1,
            TotalQuestions = 1, DurationMinutes = 20, BloomDistribution = "{\"Understand\":1}", IsActive = true
        };
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 20 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = sec.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = mockStdType.Id, MaxPoints = 10.00m };

        db.Users.AddRange(head, lecturer, student);
        db.Semesters.Add(sem);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(enroll);
        db.CourseClos.Add(clo);
        db.Rubrics.Add(rubric);
        db.CourseQuestionTypes.Add(mockStdType);
        db.PracticeQuestions.Add(q1);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(sec);
        db.ExamStructureSlots.Add(slot);
        await db.SaveChangesAsync();

        var startRes = await new StartMockExamCommandHandler(db)
            .Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), CancellationToken.None);
        startRes.IsSuccess.Should().BeTrue(startRes.Error);
        startRes.Value!.Sections.Should().BeNullOrEmpty("SE course with MOCK_STD uses flat flow");

        var resumeRes = await new ResumeMockExamSessionQueryHandler(db)
            .Handle(new ResumeMockExamSessionQuery(startRes.Value.SessionId, student.Id), CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        resumeRes.Value!.Sections.Should().BeNullOrEmpty("Resume must stay symmetric with Start");
    }

    [Fact(DisplayName = "Probe-RedTeam-P1-03: UpdateExamStructure không lẫn phả hệ khi hai cấu trúc cũ cùng có BlueprintGroupId = Guid.Empty")]
    public async Task UpdateExamStructure_LegacyEmptyBlueprintGroupId_DoesNotCrossLinkUnrelatedStructures()
    {
        await using var db = CreateDb();
        var head = new User { Id = Guid.NewGuid(), Email = "head.bp@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", AcademicProgramId = program.Id, AcademicProgram = program, DepartmentHeadUserId = head.Id, IsActive = true };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ENGLISH_WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true, CreatedBy = head.Id };

        var unrelatedLegacy = new ExamStructure
        {
            Id = Guid.NewGuid(),
            BlueprintGroupId = Guid.Empty,
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Unrelated Legacy v5",
            StructureKind = ExamStructureKind.Mock,
            Version = 5,
            TotalQuestions = 1,
            DurationMinutes = 20,
            IsActive = false
        };
        var targetLegacy = new ExamStructure
        {
            Id = Guid.NewGuid(),
            BlueprintGroupId = Guid.Empty,
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Target Legacy v1",
            StructureKind = ExamStructureKind.Mock,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 20,
            IsActive = true
        };
        var oldSection = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = targetLegacy.Id,
            OrderIndex = 1,
            Title = "Part 3",
            DurationMinutes = 20
        };
        var refSession = new MockExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = Guid.NewGuid(),
            Status = "graded",
            ExpiresAt = DateTime.UtcNow.AddMinutes(20),
            ResultSectionsJson = $"[{{\"Id\":\"{oldSection.Id:D}\",\"OrderIndex\":1,\"Title\":\"Part 3\"}}]"
        };

        db.Users.Add(head);
        db.AcademicPrograms.Add(program);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(writingType);
        db.PracticeQuestions.Add(new PracticeQuestion
        {
            CourseId = course.Id, QuestionTypeId = writingType.Id, Title = "Essay", Content = "Write a letter.",
            Difficulty = QuestionDifficulty.Hard, ApprovalStatus = ApprovalStatus.Approved, IsActive = true
        });
        db.ExamStructures.AddRange(unrelatedLegacy, targetLegacy);
        db.ExamStructureSections.Add(oldSection);
        db.MockExamSessions.Add(refSession);
        await db.SaveChangesAsync();

        var res = await new UpdateExamStructureCommandHandler(db).Handle(
            new UpdateExamStructureCommand(
                head.Id,
                targetLegacy.Id,
                "Target Legacy v2",
                1,
                25,
                "{}",
                IsActive: true,
                RequiredSetCount: 1,
                Sections:
                [
                    new SaveMockStructureSectionInput(1, "Part 3 Writing", "Essay", 25,
                    [
                        new SaveMockStructureSlotInput(1, writingType.Id, Difficulty: QuestionDifficulty.Hard, BloomLevel: BloomLevel.Analyze, MaxPoints: 10.00m)
                    ])
                ]),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value!.Version.Should().Be(2, "must increment from targetLegacy.Version (1) -> 2, NOT pick unrelatedLegacy.Version (5)");
        var created = await db.ExamStructures.AsNoTracking().SingleAsync(s => s.Id == res.Value.Id);
        created.ParentStructureId.Should().Be(targetLegacy.Id);
        created.BlueprintGroupId.Should().NotBe(Guid.Empty);
    }
}
