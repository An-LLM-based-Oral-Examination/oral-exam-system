using System;
using System.Collections.Generic;
using System.IO;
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
using Microsoft.Extensions.Primitives;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy.Commands.AddClassStudent;
using OralExamination.Application.Features.AcademicHierarchy.Commands.CreateClass;
using OralExamination.Application.Features.AcademicHierarchy.Commands.RemoveClassStudent;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetCourseLecturers;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetCourseOfferingLecturers;
using OralExamination.Application.Features.Admin.Commands.UpdateSystemConfig;
using OralExamination.Application.Features.Courses.Commands.CreateCourse;
using OralExamination.Application.Features.Courses.Commands.UpdateCourse;
using OralExamination.Application.Features.Courses.Queries.GetCourses;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries;
using OralExamination.Application.Features.OfficialExams.Queries.GetAvailableExamSetQuestions;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.Commands.UploadAudioPractice;
using OralExamination.Application.Features.Practice.Queries.GetPracticeRuntimeConfig;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestions;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features;

public sealed class MilestoneM3RegressionTests
{
    private const string ValidSampleAnswer =
        "Đây là câu trả lời mẫu đạt chuẩn tối thiểu 50 ký tự cho kiểm thử hồi quy Milestone M3.";

    private static OralExamDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"m3-reg-{Guid.NewGuid():N}")
            .Options);

    private static RubricDraftDto ValidRubricDraft(string name = "Rubric M3") => new(
        name,
        "Mô tả rubric",
        10.00m,
        [
            new RubricCriterionDraftDto("Tiêu chí 1", 5.00m, 0.50m, BloomLevel.Understand, "D1", 1),
            new RubricCriterionDraftDto("Tiêu chí 2", 5.00m, 0.50m, BloomLevel.Apply, "D2", 2)
        ]);

    private static byte[] CreateValidWavBytes()
    {
        var bytes = new byte[300];
        bytes[0] = (byte)'R';
        bytes[1] = (byte)'I';
        bytes[2] = (byte)'F';
        bytes[3] = (byte)'F';
        bytes[8] = (byte)'W';
        bytes[9] = (byte)'A';
        bytes[10] = (byte)'V';
        bytes[11] = (byte)'E';
        return bytes;
    }

    // ── M1-1: UploadAudioPractice refreshes LastActivityAt & StorageController binds sessionId ──

    [Fact(DisplayName = "M1-1a: UploadAudioPracticeCommandHandler gia hạn LastActivityAt khi phiên hợp lệ và giữ nguyên khi hết hạn/khác SV")]
    public async Task M1_1_UploadAudioPractice_RefreshesLastActivityAtOnlyForValidInProgressOwnedSession()
    {
        await using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var otherStudentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var initialActiveAt = DateTime.UtcNow.AddMinutes(-2);
        var timedOutAt = DateTime.UtcNow.AddMinutes(-15);

        var activeSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            Status = "in_progress",
            StartedAt = initialActiveAt,
            LastActivityAt = initialActiveAt
        };
        var expiredSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            Status = "in_progress",
            StartedAt = timedOutAt,
            LastActivityAt = timedOutAt
        };
        var completedSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            Status = "completed",
            StartedAt = initialActiveAt,
            LastActivityAt = initialActiveAt
        };
        context.PracticeSessions.AddRange(activeSession, expiredSession, completedSession);
        await context.SaveChangesAsync();

        var sttMock = new Mock<ISpeechToTextService>();
        sttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SpeechTranscriptionResult(
                Text: "Clean Architecture separates domain.",
                RawText: "Clean Architecture separates domain.",
                Provider: "Whisper",
                UsedFallback: false,
                TimestampsJson: null,
                ConfidenceScore: null));

        var handler = new UploadAudioPracticeCommandHandler(sttMock.Object, context);

        using (var s1 = new MemoryStream(CreateValidWavBytes()))
        {
            var r1 = await handler.Handle(new UploadAudioPracticeCommand(s1, "a.wav", "audio/wav", ActorUserId: studentId, SessionId: activeSession.Id), CancellationToken.None);
            r1.IsSuccess.Should().BeTrue();
        }
        (await context.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == activeSession.Id))
            .LastActivityAt.Should().BeAfter(initialActiveAt);

        using (var s2 = new MemoryStream(CreateValidWavBytes()))
        {
            var r2 = await handler.Handle(new UploadAudioPracticeCommand(s2, "b.wav", "audio/wav", ActorUserId: studentId, SessionId: expiredSession.Id), CancellationToken.None);
            r2.IsSuccess.Should().BeTrue();
        }
        (await context.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == expiredSession.Id))
            .LastActivityAt.Should().Be(timedOutAt);

        using (var s3 = new MemoryStream(CreateValidWavBytes()))
        {
            var r3 = await handler.Handle(new UploadAudioPracticeCommand(s3, "c.wav", "audio/wav", ActorUserId: otherStudentId, SessionId: completedSession.Id), CancellationToken.None);
            r3.IsSuccess.Should().BeTrue();
        }
        (await context.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == completedSession.Id))
            .LastActivityAt.Should().Be(initialActiveAt);
    }

    [Fact(DisplayName = "M1-1b: StorageController.UploadAudio truyền sessionId (kể cả fallback Request.Form) vào UploadAudioPracticeCommand")]
    public async Task M1_1_StorageController_BindsAndForwardsSessionIdToCommand()
    {
        var senderMock = new Mock<ISender>();
        UploadAudioPracticeCommand? captured = null;
        senderMock.Setup(s => s.Send(It.IsAny<UploadAudioPracticeCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<UploadAudioPracticeResponse>>, CancellationToken>((cmd, _) =>
                captured = (UploadAudioPracticeCommand)cmd)
            .ReturnsAsync(Result<UploadAudioPracticeResponse>.Success(
                new UploadAudioPracticeResponse("hello")));

        var sessionId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var wavBytes = CreateValidWavBytes();
        var formFile = new FormFile(new MemoryStream(wavBytes), 0, wavBytes.Length, "file", "speech.wav")
        {
            Headers = new HeaderDictionary(),
            ContentType = "audio/wav"
        };

        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Role, UserRole.Student)
            ], "Test"))
        };
        httpContext.Request.ContentType = "multipart/form-data; boundary=test";
        httpContext.Request.Form = new FormCollection(
            new Dictionary<string, StringValues> { ["sessionId"] = sessionId.ToString() },
            new FormFileCollection { formFile });

        var controller = new StorageController(senderMock.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };

        var response = await controller.UploadAudio(formFile, sessionId: null, ct: CancellationToken.None);
        response.Should().BeOfType<OkObjectResult>();
        captured.Should().NotBeNull();
        captured!.SessionId.Should().Be(sessionId);
        captured.ActorUserId.Should().Be(userId);
    }

    // ── M1-2: StudentDashboard CriterionMastery filters strictly by AnswerType & publication ──

    [Fact(DisplayName = "M1-2: GetStudentDashboardQueryHandler chỉ gộp CriterionMastery của exam đã Published và in_class đã FINALIZED")]
    public async Task M1_2_StudentDashboard_FiltersCriterionMasteryByAnswerTypeAndPublishState()
    {
        await using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var semesterId = Guid.NewGuid();
        var rubricId = Guid.NewGuid();

        var student = new User { Id = studentId, Email = "sv-m12@fpt.edu.vn", FullName = "SV M12", StudentCode = "SE181212", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = semesterId, Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = courseId, Code = "SWP391", Name = "SWP", SemesterId = semesterId, IsActive = true };
        var cPractice = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Practice Mastery", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Apply, OrderIndex = 1 };
        var cExamUnpublished = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Hidden Exam Criterion", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Analyze, OrderIndex = 2 };
        var cExamPublished = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Published Exam Criterion", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Evaluate, OrderIndex = 3 };
        var cInClassPending = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Hidden InClass Criterion", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Understand, OrderIndex = 4 };
        var cInClassFinalized = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubricId, CriterionName = "Finalized InClass Criterion", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Remember, OrderIndex = 5 };

        var practiceQ = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = courseId, RubricId = rubricId, Title = "PQ", Content = "PQ", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var practiceSession = new PracticeSession { Id = Guid.NewGuid(), StudentId = studentId, CourseId = courseId, Status = "completed", StartedAt = DateTime.UtcNow.AddMinutes(-10) };
        var practiceAns = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = practiceSession.Id, QuestionId = practiceQ.Id, StudentId = studentId, AnswerText = "Ans", Status = "graded" };

        var officialSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseId, SemesterId = semesterId, Title = "FE", ExamDate = new DateOnly(2026, 11, 20) };
        var shift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = officialSession.Id, ShiftName = "Ca 1", RoomLab = "P101", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(1), Status = "open" };
        var unpublishedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = studentId, SeatNumber = 1, Status = ExamTicketStatus.Audited };
        var publishedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = studentId, SeatNumber = 2, Status = ExamTicketStatus.Locked, GradesPublishedAt = DateTime.UtcNow };
        var subUnpub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = unpublishedTicket.Id, ExamQuestionId = Guid.NewGuid() };
        var subPub = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = publishedTicket.Id, ExamQuestionId = Guid.NewGuid() };

        var cls = new Class { Id = Guid.NewGuid(), CourseId = courseId, SemesterId = semesterId, LecturerId = Guid.NewGuid(), Code = "SE1801", Name = "SE1801", JoinCode = "JOIN1", IsActive = true };
        var shiftInProgress = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, ShiftName = "Lab 1", Status = "AUDITED", TotpSecretKey = "SECRET1", TotalQuestionsPerStudent = 1 };
        var shiftFinalized = new InClassExamShift { Id = Guid.NewGuid(), ClassId = cls.Id, ShiftName = "Lab 2", Status = "FINALIZED", TotpSecretKey = "SECRET2", IsLocked = true, TotalQuestionsPerStudent = 1 };
        var inClassSubHidden = new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = shiftInProgress.Id, StudentId = studentId, QuestionId = practiceQ.Id, Transcript = "Ans" };
        var inClassSubShown = new InClassExamSubmission { Id = Guid.NewGuid(), ShiftId = shiftFinalized.Id, StudentId = studentId, QuestionId = practiceQ.Id, Transcript = "Ans" };

        var evalPractice = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "practice", PracticeAnswerId = practiceAns.Id, TotalScore = 8m };
        var evalExamHidden = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "exam", ExamSubmissionId = subUnpub.Id, TotalScore = 7m };
        var evalExamShown = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "exam", ExamSubmissionId = subPub.Id, TotalScore = 9m };
        var evalInClassHidden = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "in_class", InClassSubmissionId = inClassSubHidden.Id, TotalScore = 6m };
        var evalInClassShown = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "in_class", InClassSubmissionId = inClassSubShown.Id, TotalScore = 8.5m };

        context.Users.Add(student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(new Rubric { Id = rubricId, CourseId = courseId, Name = "R", TotalMaxScore = 10m, IsActive = true });
        context.RubricCriteria.AddRange(cPractice, cExamUnpublished, cExamPublished, cInClassPending, cInClassFinalized);
        context.PracticeQuestions.Add(practiceQ);
        context.PracticeSessions.Add(practiceSession);
        context.PracticeAnswers.Add(practiceAns);
        context.OfficialExamSessions.Add(officialSession);
        context.RealExamSessionShifts.Add(shift1);
        context.StudentExamTickets.AddRange(unpublishedTicket, publishedTicket);
        context.ExamQuestionSubmissions.AddRange(subUnpub, subPub);
        context.Classes.Add(cls);
        context.InClassExamShifts.AddRange(shiftInProgress, shiftFinalized);
        context.InClassExamSubmissions.AddRange(inClassSubHidden, inClassSubShown);
        context.AiEvaluations.AddRange(evalPractice, evalExamHidden, evalExamShown, evalInClassHidden, evalInClassShown);
        context.AiEvaluationDetails.AddRange(
            new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = evalPractice.Id, CriterionId = cPractice.Id, Score = 8m },
            new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = evalExamHidden.Id, CriterionId = cExamUnpublished.Id, Score = 7m },
            new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = evalExamShown.Id, CriterionId = cExamPublished.Id, Score = 9m },
            new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = evalInClassHidden.Id, CriterionId = cInClassPending.Id, Score = 6m },
            new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = evalInClassShown.Id, CriterionId = cInClassFinalized.Id, Score = 8.5m });
        await context.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(context).Handle(new GetStudentDashboardQuery(studentId), CancellationToken.None);
        result.IsSuccess.Should().BeTrue();
        var names = result.Value.CriterionMastery.Select(m => m.CriterionName).ToList();
        names.Should().Contain(["Practice Mastery", "Published Exam Criterion", "Finalized InClass Criterion"]);
        names.Should().NotContain(["Hidden Exam Criterion", "Hidden InClass Criterion"]);
    }

    // ── M1-3: PracticeRuntimeConfig & UpdateSystemConfig ceiling raised to 50 ──

    [Fact(DisplayName = "M1-3: UpdateSystemConfig và GetPracticeRuntimeConfig hỗ trợ MaxMixedPracticeQuestions/MaxPracticeQuestionsPerSession tới 50 và chặn 51")]
    public async Task M1_3_PracticeConfig_AllowsUpTo50AndRejects51()
    {
        await using var context = CreateDbContext();
        var adminId = Guid.NewGuid();
        var cfgHandler = new UpdateSystemConfigCommandHandler(context);

        (await cfgHandler.Handle(new UpdateSystemConfigCommand(adminId, "MaxMixedPracticeQuestions", "50"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await cfgHandler.Handle(new UpdateSystemConfigCommand(adminId, "MinMixedPracticeQuestions", "5"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await cfgHandler.Handle(new UpdateSystemConfigCommand(adminId, "MaxPracticeQuestionsPerSession", "50"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        var overMax = await cfgHandler.Handle(new UpdateSystemConfigCommand(adminId, "MaxMixedPracticeQuestions", "51"), CancellationToken.None);
        overMax.IsSuccess.Should().BeFalse();
        overMax.Error.Should().StartWith("VALIDATION:");

        var runtime = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(new GetPracticeRuntimeConfigQuery(), CancellationToken.None);
        runtime.IsSuccess.Should().BeTrue();
        runtime.Value.MinMixedPracticeQuestions.Should().Be(5);
        runtime.Value.MaxMixedPracticeQuestions.Should().Be(50);
        runtime.Value.MaxPracticeQuestionsPerSession.Should().Be(50);
    }

    // ── M1-4: NeedsFollowUp completed guard + MockExamScorecard buffer/followUps/CloCode ──

    [Fact(DisplayName = "M1-4: GetPracticeSession tắt NeedsFollowUp khi completed; MockExamSessionDetail trả đủ BufferSeconds, MaxFollowUps và CloCode")]
    public async Task M1_4_PracticeNeedsFollowUpAndMockExamScorecardFields()
    {
        await using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var cloId = Guid.NewGuid();
        var rubricId = Guid.NewGuid();
        var critId = Guid.NewGuid();

        var student = new User { Id = studentId, Email = "sv-m14@fpt.edu.vn", FullName = "SV M14", StudentCode = "SE181414", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = courseId, Code = "PRN231", Name = "PRN", TranscriptBufferSeconds = 95, MaxFollowUpQuestions = 3, IsActive = true };
        var clo = new CourseClo { Id = cloId, CourseId = courseId, CloCode = "CLO2", Description = "Apply", BloomLevel = BloomLevel.Apply, IsActive = true };
        var rubric = new Rubric { Id = rubricId, CourseId = courseId, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var crit = new RubricCriterion { Id = critId, RubricId = rubricId, CriterionName = "Core", MaxScore = 10m, Weight = 1m, BloomLevel = BloomLevel.Apply, OrderIndex = 1 };
        var pq = new PracticeQuestion { Id = Guid.NewGuid(), CourseId = courseId, CloId = cloId, RubricId = rubricId, Title = "Q1", Content = "Explain DI", Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        var completedPractice = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            Status = "completed",
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            CompletedAt = DateTime.UtcNow
        };
        var pAns = new PracticeAnswer { Id = Guid.NewGuid(), SessionId = completedPractice.Id, QuestionId = pq.Id, StudentId = studentId, AnswerText = "Answer", Status = "graded" };
        var pEval = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "practice", PracticeAnswerId = pAns.Id, TotalScore = 6.0m, Feedback = "Borderline" };

        var mockSession = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            HasFollowUp = true,
            Status = "graded",
            TotalScore = 8.0m,
            StartedAt = DateTime.UtcNow.AddMinutes(-20),
            ExpiresAt = DateTime.UtcNow.AddMinutes(10),
            SubmittedAt = DateTime.UtcNow.AddMinutes(-1)
        };
        var mockAns = new MockExamAnswer { Id = Guid.NewGuid(), SessionId = mockSession.Id, QuestionId = pq.Id, OrderIndex = 1, AnswerText = "Mock answer", Status = "graded", IsFollowUp = false };
        var mockEval = new AiEvaluation { Id = Guid.NewGuid(), StudentId = studentId, AnswerType = "mock_exam", MockExamAnswerId = mockAns.Id, TotalScore = 8.0m, Feedback = "Good", ConfidenceScore = 0.95m };
        var mockDetail = new AiEvaluationDetail { Id = Guid.NewGuid(), EvaluationId = mockEval.Id, CriterionId = critId, Score = 8.0m, Comment = "Solid" };

        context.Users.Add(student);
        context.SystemConfigs.Add(new SystemConfig { Id = Guid.NewGuid(), Key = "TranscriptBufferSeconds", Value = "120" });
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(crit);
        context.PracticeQuestions.Add(pq);
        context.PracticeSessions.Add(completedPractice);
        context.PracticeAnswers.Add(pAns);
        context.MockExamSessions.Add(mockSession);
        context.MockExamAnswers.Add(mockAns);
        context.AiEvaluations.AddRange(pEval, mockEval);
        context.AiEvaluationDetails.Add(mockDetail);
        await context.SaveChangesAsync();

        var practiceRes = await new GetPracticeSessionQueryHandler(context).Handle(
            new GetPracticeSessionQuery(completedPractice.Id, studentId), CancellationToken.None);
        practiceRes.IsSuccess.Should().BeTrue();
        practiceRes.Value.Answers.Single().NeedsFollowUp.Should().BeFalse();

        var mockRes = await new GetMockExamSessionDetailQueryHandler(context).Handle(
            new GetMockExamSessionDetailQuery(mockSession.Id, studentId, AttemptLazyGrading: false), CancellationToken.None);
        mockRes.IsSuccess.Should().BeTrue();
        mockRes.Value.TranscriptBufferSeconds.Should().Be(95);
        mockRes.Value.MaxFollowUps.Should().Be(3);
        mockRes.Value.Questions.Single().CloCode.Should().Be("CLO2");
        mockRes.Value.Questions.Single().CriteriaScores.Single().CloCode.Should().Be("CLO2");

        course.TranscriptBufferSeconds = 0;
        await context.SaveChangesAsync();

        var mockFallbackRes = await new GetMockExamSessionDetailQueryHandler(context).Handle(
            new GetMockExamSessionDetailQuery(mockSession.Id, studentId, AttemptLazyGrading: false), CancellationToken.None);
        mockFallbackRes.IsSuccess.Should().BeTrue();
        mockFallbackRes.Value.TranscriptBufferSeconds.Should().Be(120);
    }

    // ── M3-1: Lecturer assignment queries require IsActive && Role == Lecturer ──

    [Fact(DisplayName = "M3-1: GetCourseOfferingLecturers và GetCourseLecturers lọc bỏ user bị khóa hoặc đã đổi role khỏi lecturer")]
    public async Task M3_1_CourseLecturerQueries_FilterOutInactiveAndNonLecturerUsers()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-m31@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var activeLec = new User { Id = Guid.NewGuid(), Email = "active@fpt.edu.vn", FullName = "Active Lec", Role = UserRole.Lecturer, IsActive = true };
        var lockedLec = new User { Id = Guid.NewGuid(), Email = "locked@fpt.edu.vn", FullName = "Locked Lec", Role = UserRole.Lecturer, IsActive = false };
        var promotedLec = new User { Id = Guid.NewGuid(), Email = "promoted@fpt.edu.vn", FullName = "Promoted User", Role = UserRole.DepartmentHead, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRJ301", Name = "Java Web", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var offering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, IsEnabled = true };

        context.Users.AddRange(head, activeLec, lockedLec, promotedLec);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.CourseOfferings.Add(offering);
        context.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, CourseOfferingId = offering.Id, LecturerUserId = activeLec.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, CourseOfferingId = offering.Id, LecturerUserId = lockedLec.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, CourseOfferingId = offering.Id, LecturerUserId = promotedLec.Id, AssignedByUserId = head.Id, IsActive = true });
        await context.SaveChangesAsync();

        var offeringRes = await new GetCourseOfferingLecturersQueryHandler(context).Handle(
            new GetCourseOfferingLecturersQuery(offering.Id, IncludeInactive: true, ActorUserId: head.Id), CancellationToken.None);
        offeringRes.IsSuccess.Should().BeTrue();
        offeringRes.Value.Select(x => x.LecturerId).Should().Equal(activeLec.Id);

        var courseRes = await new GetCourseLecturersQueryHandler(context).Handle(
            new GetCourseLecturersQuery(course.Id, ActorUserId: head.Id, SemesterId: semester.Id), CancellationToken.None);
        courseRes.IsSuccess.Should().BeTrue();
        courseRes.Value.Select(x => x.LecturerId).Should().Equal(activeLec.Id);
    }

    // ── M3-2: Split-brain DepartmentHeadUserId across GetCourses/CreateCourse/UpdateCourse ──

    [Fact(DisplayName = "M3-2: GetCourses chiếu effective Head từ AcademicProgram; CreateCourse & UpdateCourse chặn CONFLICT khi lệch Program Head")]
    public async Task M3_2_CourseDepartmentHead_SynchronizesWithProgramAndRejectsConflict()
    {
        await using var context = CreateDbContext();
        var admin = new User { Id = Guid.NewGuid(), Email = "admin-m32@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        var headProg = new User { Id = Guid.NewGuid(), Email = "head-prog@fpt.edu.vn", FullName = "Head Program", Role = UserRole.DepartmentHead, IsActive = true };
        var headOther = new User { Id = Guid.NewGuid(), Email = "head-other@fpt.edu.vn", FullName = "Head Other", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = headProg.Id, IsActive = true };
        var staleCourse = new Course { Id = Guid.NewGuid(), Code = "CSD201", Name = "DSA", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = headOther.Id, IsActive = true };

        context.Users.AddRange(admin, headProg, headOther);
        context.Semesters.Add(semester);
        context.AcademicPrograms.Add(program);
        context.Courses.Add(staleCourse);
        await context.SaveChangesAsync();

        var coursesRes = await new GetCoursesQueryHandler(context).Handle(new GetCoursesQuery(), CancellationToken.None);
        coursesRes.IsSuccess.Should().BeTrue();
        var dto = coursesRes.Value.Single(c => c.Id == staleCourse.Id);
        dto.DepartmentHeadUserId.Should().Be(headProg.Id);
        dto.DepartmentHeadName.Should().Be("Head Program");

        var createHandler = new CreateCourseCommandHandler(context);
        var createConflict = await createHandler.Handle(
            new CreateCourseCommand("SWP392", "SWP", 3, null, headOther.Id, 3, 20, 5, true, semester.Id, admin.Id, program.Id),
            CancellationToken.None);
        createConflict.IsSuccess.Should().BeFalse();
        createConflict.Error.Should().StartWith("CONFLICT:");

        var updateHandler = new UpdateCourseCommandHandler(context);
        var updateConflict = await updateHandler.Handle(
            new UpdateCourseCommand(staleCourse.Id, "CSD201", "DSA", 3, null, headOther.Id, 3, 20, 5, true, semester.Id, admin.Id, program.Id),
            CancellationToken.None);
        updateConflict.IsSuccess.Should().BeFalse();
        updateConflict.Error.Should().StartWith("CONFLICT:");

        var updateSync = await updateHandler.Handle(
            new UpdateCourseCommand(staleCourse.Id, "CSD201", "DSA Updated", 3, null, null, 3, 20, 5, true, semester.Id, admin.Id, program.Id),
            CancellationToken.None);
        updateSync.IsSuccess.Should().BeTrue();
        updateSync.Value!.DepartmentHeadUserId.Should().Be(headProg.Id);
    }

    // ── M3-3: Mandatory CloId + reject Guid.Empty for CloId/StructureId ──

    [Fact(DisplayName = "M3-3: CreateDraft, Validator, BatchApprove, MutateQuestion và InlineHelper chặn CloId=null/Guid.Empty và StructureId=Guid.Empty")]
    public async Task M3_3_QuestionHandlersAndValidator_RejectMissingOrEmptyCloIdAndEmptyStructureId()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-m33@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-m33@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var courseA = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", DepartmentHeadUserId = head.Id, IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "PRN2", DepartmentHeadUserId = head.Id, IsActive = true };
        var cloA = new CourseClo { Id = Guid.NewGuid(), CourseId = courseA.Id, CloCode = "CLO1", Description = "A", BloomLevel = BloomLevel.Apply, IsActive = true };
        var cloB = new CourseClo { Id = Guid.NewGuid(), CourseId = courseB.Id, CloCode = "CLO1", Description = "B", BloomLevel = BloomLevel.Apply, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseA.Id, CreatedBy = head.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = courseA.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var draftQ = new ExamQuestion { Id = Guid.NewGuid(), CourseId = courseA.Id, CloId = cloA.Id, RubricId = rubric.Id, Title = "T", Content = "C", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Draft, SubmittedBy = lec.Id, IsActive = false };

        context.Users.AddRange(head, lec);
        context.Courses.AddRange(courseA, courseB);
        context.CourseClos.AddRange(cloA, cloB);
        context.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseA.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.Add(structure);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.Add(draftQ);
        await context.SaveChangesAsync();

        var validator = new CreateDraftQuestionCommandValidator();
        validator.Validate(new CreateDraftQuestionCommand(courseA.Id, lec.Id, "T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, ValidRubricDraft(), CloId: null)).IsValid.Should().BeFalse();
        validator.Validate(new CreateDraftQuestionCommand(courseA.Id, lec.Id, "T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, ValidRubricDraft(), CloId: Guid.Empty)).IsValid.Should().BeFalse();
        validator.Validate(new CreateDraftQuestionCommand(courseA.Id, lec.Id, "T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, ValidRubricDraft(), CloId: cloA.Id, StructureId: Guid.Empty)).IsValid.Should().BeFalse();

        var draftHandler = new CreateDraftQuestionCommandHandler(context);
        (await draftHandler.Handle(new CreateDraftQuestionCommand(courseA.Id, lec.Id, "T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, ValidRubricDraft(), CloId: null), CancellationToken.None))
            .Error.Should().StartWith("VALIDATION:");
        (await draftHandler.Handle(new CreateDraftQuestionCommand(courseA.Id, lec.Id, "T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, QuestionSource.Manual, "exam", false, null, ValidRubricDraft(), CloId: cloA.Id, StructureId: Guid.Empty), CancellationToken.None))
            .Error.Should().StartWith("VALIDATION:");

        var batchHandler = new BatchApproveQuestionsCommandHandler(context);
        (await batchHandler.Handle(new BatchApproveQuestionsCommand(courseA.Id, head.Id,
            [new ApprovedQuestionItemDto("T", "C", QuestionDifficulty.Easy, BloomLevel.Apply, "practice", QuestionSource.Manual, ValidSampleAnswer, ["K"], false, null, ValidRubricDraft(), CloId: cloB.Id)]), CancellationToken.None))
            .Error.Should().StartWith("INVARIANT:");
        (await batchHandler.Handle(new BatchApproveQuestionsCommand(courseA.Id, head.Id,
            [new ApprovedQuestionItemDto("T", "C", QuestionDifficulty.Easy, BloomLevel.Apply, "practice", QuestionSource.Manual, ValidSampleAnswer, ["K"], false, null, ValidRubricDraft(), CloId: cloA.Id, StructureId: Guid.Empty)]), CancellationToken.None))
            .Error.Should().StartWith("INVARIANT:");

        var mutateHandler = new MutateQuestionCommandHandler(context);
        (await mutateHandler.Handle(new MutateQuestionCommand(draftQ.Id, lec.Id, UserRole.Lecturer, QuestionMutationKind.Update,
            new UpdateQuestionDraftDto("T", "C", ValidSampleAnswer, ["K"], QuestionDifficulty.Easy, BloomLevel.Apply, ValidRubricDraft(), Guid.Empty)), CancellationToken.None))
            .Error.Should().StartWith("VALIDATION:");

        var inlineMissingClo = await new CreateExamSetCommandHandler(context).Handle(new CreateExamSetCommand(
            structure.Id, courseA.Id, null, "SET-NOCLO", [], lec.Id, UserRole.Lecturer, false,
            [new CreateInlineExamQuestionDto { Title = "Inline", Content = "Content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, CloId = null, Rubric = ValidRubricDraft() }]),
            CancellationToken.None);
        inlineMissingClo.IsSuccess.Should().BeFalse();
        inlineMissingClo.Error.Should().StartWith("UNPROCESSABLE:");
    }

    // ── M3-4: Sample set <-> real set exclusion, capacity-preview, ExcludeRealExamSets ──

    [Fact(DisplayName = "M3-4: Chặn SampleSet chọn câu trong RealSet, trừ SampleSet khỏi capacity-preview, và filter ExcludeRealExamSets ở GetQuestions")]
    public async Task M3_4_SampleRealExclusion_CapacityPreview_AndGetQuestionsFilter()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-m34@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-m34@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "SWT", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "C1", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Struct M34", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, EasyCount = 1, IsActive = true };
        var structureSample = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Struct M34 Sample", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, EasyCount = 1, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "FE M34",
            RequiredSetCount = 2,
            ReusePercent = 10,
            PreparationRequestedBy = head.Id,
            PreparationRequestedAt = DateTime.UtcNow,
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var qInReal = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Real Q", Content = "C1", Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qInSample = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Sample Q", Content = "C2", Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qFree = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Free Q", Content = "C3", Difficulty = QuestionDifficulty.Easy, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        var realSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lec.Id, SetCode = "REAL-01", Status = ExamSetStatus.Draft, IsSampleSet = false, IsActive = true };
        realSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = realSet.Id, ExamQuestionId = qInReal.Id, SourceQuestionId = qInReal.Id, OrderIndex = 1 });

        var sampleSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureSample.Id, CreatedBy = lec.Id, SetCode = "SAMPLE-01", Status = ExamSetStatus.Draft, IsSampleSet = true, IsActive = true };
        sampleSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sampleSet.Id, ExamQuestionId = qInSample.Id, SourceQuestionId = qInSample.Id, OrderIndex = 1 });

        context.Users.AddRange(head, lec);
        context.Semesters.Add(sem);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseQuestionTypes.Add(qType);
        context.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.AddRange(structure, structureSample);
        context.OfficialExamSessions.Add(session);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.AddRange(qInReal, qInSample, qFree);
        context.ExamSets.AddRange(realSet, sampleSet);
        await context.SaveChangesAsync();

        var createBlocked = await new CreateExamSetCommandHandler(context).Handle(
            new CreateExamSetCommand(structure.Id, course.Id, null, "SAMPLE-DUP", [qInReal.Id], head.Id, UserRole.DepartmentHead, IsSampleSet: true),
            CancellationToken.None);
        createBlocked.IsSuccess.Should().BeFalse();
        createBlocked.Error.Should().StartWith("FORBIDDEN:");

        var updateBlocked = await new UpdateExamSetCommandHandler(context).Handle(
            new UpdateExamSetCommand(sampleSet.Id, "SAMPLE-01", [qInReal.Id], head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        updateBlocked.IsSuccess.Should().BeFalse();
        updateBlocked.Error.Should().StartWith("FORBIDDEN:");

        // Bank has 3 easy questions total, minus 1 in sampleSet = 2 easy questions usable (enough for 2 papers * 1 easy = 0 additional)
        var capRes = await new ExamPaperAnalysisQueryHandler(context).Handle(
            new ExamPaperAnalysisQuery(session.Id, head.Id, UserRole.DepartmentHead, "capacity",
                new ConfigureExamBlueprint("BP", 1, 30, 1, 0, 0, [clo.Id], ReusePercent: 10)),
            CancellationToken.None);
        capRes.IsSuccess.Should().BeTrue();
        var capReport = (ExamCapacityReport)capRes.Value!;
        capReport.AdditionalQuestionsRequired.Should().Be(0);

        var filtered = await new GetQuestionsQueryHandler(context).Handle(
            new GetQuestionsQuery(CourseId: course.Id, UsageScope: "exam", ActorId: head.Id, ActorRole: UserRole.DepartmentHead, ExcludeRealExamSets: true),
            CancellationToken.None);
        filtered.IsSuccess.Should().BeTrue();
        filtered.Value.Items.Select(x => x.Id).Should().NotContain(qInReal.Id);
        filtered.Value.Items.Select(x => x.Id).Should().Contain([qInSample.Id, qFree.Id]);
    }

    // ── M3-5: 80% threshold, PendingCuration cross-compare, NeedsRevision, Blueprint/Session overlap ──

    [Fact(DisplayName = "M3-5: Ngưỡng similarity >= 80%, so chéo PendingCuration ở PaperBankRules, giữ IsActive=false và cô lập OverlapEnricher theo StructureId")]
    public async Task M3_5_SimilarityThreshold80_PendingPeerCheck_AndSessionScopedOverlap()
    {
        ExamSimilarityRules.Band(80.0m).Should().Be("VERY_HIGH");
        ExamSimilarityRules.Band(79.9m).Should().Be("HIGH");

        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-m35@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecA = new User { Id = Guid.NewGuid(), Email = "leca-m35@fpt.edu.vn", FullName = "Lec A", Role = UserRole.Lecturer, IsActive = true };
        var lecB = new User { Id = Guid.NewGuid(), Email = "lecb-m35@fpt.edu.vn", FullName = "Lec B", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Arch", BloomLevel = BloomLevel.Analyze, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Struct M35 FE", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, IsActive = true };
        var structureRe = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Struct M35 RE", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, IsActive = true };
        var sessionFe = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "FE", ExamAttemptType = "FE" };
        var sessionRe = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structureRe.Id, Title = "RE", ExamAttemptType = "RE" };
        var feAssignment = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionFe.Id, StructureId = structure.Id, LecturerId = lecA.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };

        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        var sharedBankQ = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Shared", Content = "Shared content", ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var pendingPeer = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Event Driven CQRS Architecture", Content = "Explain how CQRS and Event Sourcing improve scalability in distributed systems.", SampleAnswer = ValidSampleAnswer, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.PendingCuration, IsActive = false };
        var pendingTarget = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Event Driven CQRS Architecture", Content = "Explain how CQRS and Event Sourcing improve scalability in distributed systems.", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Analyze, ApprovalStatus = ApprovalStatus.SubmittedForReview, SubmittedBy = lecA.Id, BankCurationStatus = BankCurationStatus.PendingCuration, IsActive = false };
        var paperCopyRubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R2",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var paperCopy = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            QuestionTypeId = qType.Id,
            RubricId = paperCopyRubric.Id,
            Rubric = paperCopyRubric,
            Title = pendingTarget.Title,
            Content = pendingTarget.Content,
            SampleAnswer = ValidSampleAnswer,
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.SubmittedForReview,
            SubmittedBy = lecA.Id,
            IsPaperCopy = true,
            BankCurationStatus = BankCurationStatus.ExcludedFromBank,
            IsActive = true
        };

        var paperPending = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lecA.Id, SetCode = "M35-FE-1", Status = ExamSetStatus.SubmittedForReview, IsActive = true };
        paperPending.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = paperPending.Id, ExamQuestionId = paperCopy.Id, SourceQuestionId = pendingTarget.Id, IsBankQuestion = false, OrderIndex = 1 });

        var feOverlap = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = feAssignment.Id, CreatedBy = lecA.Id, SetCode = "FE-OV", Status = ExamSetStatus.Draft, IsActive = true };
        feOverlap.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = feOverlap.Id, ExamQuestionId = sharedBankQ.Id, SourceQuestionId = sharedBankQ.Id, OrderIndex = 1 });

        var reOfficial = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureRe.Id, CreatedBy = lecB.Id, SetCode = "RE-OFF", Status = ExamSetStatus.Official, IsActive = true };
        reOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = reOfficial.Id, ExamQuestionId = sharedBankQ.Id, SourceQuestionId = sharedBankQ.Id, OrderIndex = 1 });
        var reSessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionRe.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = reOfficial.Id, StructureId = structureRe.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };

        context.Users.AddRange(head, lecA, lecB);
        context.Semesters.Add(sem);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseQuestionTypes.Add(qType);
        context.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecA.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecB.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.AddRange(structure, structureRe);
        context.OfficialExamSessions.AddRange(sessionFe, sessionRe);
        context.ExamAuthoringAssignments.Add(feAssignment);
        context.Rubrics.AddRange(rubric, paperCopyRubric);
        context.ExamQuestions.AddRange(sharedBankQ, pendingPeer, pendingTarget, paperCopy);
        context.ExamSets.AddRange(paperPending, feOverlap, reOfficial);
        context.OfficialExamSessionSets.Add(reSessionSet);
        await context.SaveChangesAsync();

        // ApproveExamSet keeps IsActive = false for PendingCuration source question
        var legacyApprove = await new ApproveExamSetCommandHandler(context).Handle(
            new ApproveExamSetCommand(paperPending.Id, "OK", head.Id, UserRole.DepartmentHead), CancellationToken.None);
        legacyApprove.IsSuccess.Should().BeTrue(legacyApprove.Error);
        (await context.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == pendingTarget.Id)).IsActive.Should().BeFalse();

        // PaperBankRules cross-compares with PendingCuration peer (>= 80% => DO_NOT_ADD_RECOMMENDED)
        var bankCandidates = await PaperBankRules.Candidates(context, paperPending.Id, CancellationToken.None);
        bankCandidates.Should().ContainSingle();
        bankCandidates[0].SimilarityPercent.Should().BeGreaterThanOrEqualTo(80m);
        bankCandidates[0].Recommendation.Should().Be("DO_NOT_ADD_RECOMMENDED");

        // ExamSetOverlapEnricher scopes by StructureId (feOverlap in FE does NOT collide with reOfficial in RE blueprint)
        var feList = await new GetExamSetsQueryHandler(context).Handle(
            new GetExamSetsQuery(course.Id, sessionFe.Id, ActorUserId: lecA.Id, ActorRole: UserRole.Lecturer), CancellationToken.None);
        feList.IsSuccess.Should().BeTrue();
        feList.Value.Single(s => s.Id == feOverlap.Id).OverlapSeverity.Should().Be("NONE");
    }

    // ── Iteration 2 Regression Tests ──

    [Fact(DisplayName = "M3-2 Iter2: CreateClass, AddClassStudent và RemoveClassStudent fallback sang Course.DepartmentHeadUserId khi AcademicProgram.DepartmentHeadUserId == Guid.Empty")]
    public async Task M3_2_Iter2_ClassHandlers_FallbackToCourseHead_WhenProgramHeadIsGuidEmpty()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-iter2@fpt.edu.vn", FullName = "Head Iter2", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-iter2@fpt.edu.vn", FullName = "Lec Iter2", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-iter2@fpt.edu.vn", FullName = "SV Iter2", StudentCode = "SE182001", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "SE", DepartmentHeadUserId = Guid.Empty, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWP391", Name = "SWP", SemesterId = sem.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var offering = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, IsEnabled = true };

        context.Users.AddRange(head, lec, student);
        context.Semesters.Add(sem);
        context.AcademicPrograms.Add(program);
        context.Courses.Add(course);
        context.CourseOfferings.Add(offering);
        context.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            CourseOfferingId = offering.Id,
            LecturerUserId = lec.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        await context.SaveChangesAsync();

        var createClassRes = await new CreateClassCommandHandler(context, new Pbkdf2PasswordHasher(), new CreateClassCommandValidator()).Handle(
            new CreateClassCommand(
                "SE1899",
                "SE1899",
                course.Id,
                sem.Id,
                lec.Id,
                Password: "FixedPassword123!",
                ActorRole: UserRole.DepartmentHead,
                CourseOfferingId: offering.Id,
                ActorUserId: head.Id),
            CancellationToken.None);
        createClassRes.IsSuccess.Should().BeTrue(createClassRes.Error);

        var addStudentRes = await new AddClassStudentCommandHandler(context).Handle(
            new AddClassStudentCommand(createClassRes.Value!.Id, head.Id, UserRole.DepartmentHead, StudentId: student.Id),
            CancellationToken.None);
        addStudentRes.IsSuccess.Should().BeTrue(addStudentRes.Error);

        var removeStudentRes = await new RemoveClassStudentCommandHandler(context).Handle(
            new RemoveClassStudentCommand(createClassRes.Value.Id, head.Id, UserRole.DepartmentHead, StudentId: student.Id),
            CancellationToken.None);
        removeStudentRes.IsSuccess.Should().BeTrue(removeStudentRes.Error);
    }

    [Fact(DisplayName = "M3-4/M3-5 Iter2: ExamSetOverlapEnricher và GetAvailableExamSetQuestions cô lập giữa ngân hàng chủ động, SessionA và SessionB")]
    public async Task M3_4_M3_5_Iter2_SessionIdIsolation_BetweenLegacyNullAndScopedSessions()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-iso@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecA = new User { Id = Guid.NewGuid(), Email = "leca-iso@fpt.edu.vn", FullName = "Lec A", Role = UserRole.Lecturer, IsActive = true };
        var lecB = new User { Id = Guid.NewGuid(), Email = "lecb-iso@fpt.edu.vn", FullName = "Lec B", Role = UserRole.Lecturer, IsActive = true };
        var lecC = new User { Id = Guid.NewGuid(), Email = "lecc-iso@fpt.edu.vn", FullName = "Lec C", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN232", Name = "PRN", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = head.Id };
        var structureLegacy = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Bank Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var structureA = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "FE A Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var structureB = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "RE B Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, IsActive = true };
        var sessionA = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structureA.Id, Title = "FE A", ExamAttemptType = "FE", RequiredSetCount = 2, ReusePercent = 10 };
        var sessionB = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structureB.Id, Title = "RE B", ExamAttemptType = "RE", RequiredSetCount = 2, ReusePercent = 10 };
        var assignLecCSesA = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionA.Id, StructureId = structureA.Id, LecturerId = lecC.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var assignLecBSesB = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionB.Id, StructureId = structureB.Id, LecturerId = lecB.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };

        var qLegacy = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Legacy", Content = "Legacy content", ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qSessionA = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Session A", Content = "Session A content", ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qPendingLegacy = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Pending Legacy", Content = "Pending legacy", ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qPendingSessionB = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Pending B", Content = "Pending B", ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        var legacyOfficial = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureLegacy.Id, CreatedBy = lecB.Id, SetCode = "LEG-OFF", Status = ExamSetStatus.Official, IsActive = true };
        legacyOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacyOfficial.Id, ExamQuestionId = qLegacy.Id, SourceQuestionId = qLegacy.Id, OrderIndex = 1 });

        var legacyPending = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureLegacy.Id, CreatedBy = lecB.Id, SetCode = "LEG-PEN", Status = ExamSetStatus.SubmittedForReview, IsActive = true };
        legacyPending.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacyPending.Id, ExamQuestionId = qPendingLegacy.Id, SourceQuestionId = qPendingLegacy.Id, OrderIndex = 1 });

        var sessionAOfficial = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureA.Id, CreatedBy = lecB.Id, SetCode = "SESA-OFF", Status = ExamSetStatus.Official, IsActive = true };
        sessionAOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionAOfficial.Id, ExamQuestionId = qSessionA.Id, SourceQuestionId = qSessionA.Id, OrderIndex = 1 });
        var sessionASessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionA.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = sessionAOfficial.Id, StructureId = structureA.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = DateTime.UtcNow };

        var sessionBPending = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureB.Id, AssignmentId = assignLecBSesB.Id, CreatedBy = lecB.Id, SetCode = "SESB-PEN", Status = ExamSetStatus.SubmittedForReview, IsActive = true };
        sessionBPending.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionBPending.Id, ExamQuestionId = qPendingSessionB.Id, SourceQuestionId = qPendingSessionB.Id, OrderIndex = 1 });

        // Bộ đề Draft của lecC trong sessionA dùng qLegacy (thuộc legacyOfficial) -> KHÔNG được báo trùng với bộ đề ở blueprint khác
        var sessionADraftUsingLegacyQ = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureA.Id, AssignmentId = assignLecCSesA.Id, CreatedBy = lecC.Id, SetCode = "SESA-DRAFT", Status = ExamSetStatus.Draft, IsActive = true };
        sessionADraftUsingLegacyQ.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionADraftUsingLegacyQ.Id, ExamQuestionId = qLegacy.Id, SourceQuestionId = qLegacy.Id, OrderIndex = 1 });

        // Bộ đề Draft chủ động của lecC trên structureLegacy dùng qSessionA -> KHÔNG được báo trùng với sessionAOfficial trên structureA
        var legacyDraftUsingSessionAQ = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structureLegacy.Id, CreatedBy = lecC.Id, SetCode = "LEG-DRAFT", Status = ExamSetStatus.Draft, IsActive = true };
        legacyDraftUsingSessionAQ.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacyDraftUsingSessionAQ.Id, ExamQuestionId = qSessionA.Id, SourceQuestionId = qSessionA.Id, OrderIndex = 1 });

        context.Users.AddRange(head, lecA, lecB, lecC);
        context.Semesters.Add(sem);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseQuestionTypes.Add(qType);
        context.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecA.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecB.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecC.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.AddRange(structureLegacy, structureA, structureB);
        context.OfficialExamSessions.AddRange(sessionA, sessionB);
        context.ExamAuthoringAssignments.AddRange(assignLecCSesA, assignLecBSesB);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.AddRange(qLegacy, qSessionA, qPendingLegacy, qPendingSessionB);
        context.ExamSets.AddRange(legacyOfficial, legacyPending, sessionAOfficial, sessionBPending, sessionADraftUsingLegacyQ, legacyDraftUsingSessionAQ);
        context.OfficialExamSessionSets.Add(sessionASessionSet);
        await context.SaveChangesAsync();

        var setsForSessionA = await new GetExamSetsQueryHandler(context).Handle(
            new GetExamSetsQuery(course.Id, sessionA.Id, ActorUserId: lecC.Id, ActorRole: UserRole.Lecturer), CancellationToken.None);
        setsForSessionA.IsSuccess.Should().BeTrue();
        setsForSessionA.Value.Single(s => s.Id == sessionADraftUsingLegacyQ.Id).OverlapSeverity.Should().Be("NONE");

        var allSetsForLecC = await new GetExamSetsQueryHandler(context).Handle(
            new GetExamSetsQuery(course.Id, null, ActorUserId: lecC.Id, ActorRole: UserRole.Lecturer), CancellationToken.None);
        allSetsForLecC.IsSuccess.Should().BeTrue();
        allSetsForLecC.Value.Single(s => s.Id == legacyDraftUsingSessionAQ.Id).OverlapSeverity.Should().Be("NONE");

        var availSessionA = await new GetAvailableExamSetQuestionsQueryHandler(context).Handle(
            new GetAvailableExamSetQuestionsQuery(structureA.Id, lecA.Id, UserRole.Lecturer, SessionId: sessionA.Id), CancellationToken.None);
        availSessionA.IsSuccess.Should().BeTrue();
        var sessionAItem = availSessionA.Value.Items.Single(i => i.QuestionId == qSessionA.Id);
        sessionAItem.CanSelect.Should().BeFalse();
        sessionAItem.UsedCount.Should().Be(1);
        sessionAItem.MaxUses.Should().Be(1);
        availSessionA.Value.Items.Where(i => i.QuestionId == qLegacy.Id || i.QuestionId == qPendingLegacy.Id)
            .Should().HaveCount(2).And.OnlyContain(i => i.CanSelect && i.UsedCount == 0);
        // Câu đang chờ duyệt ở đợt B chưa bàn giao và không tiêu hao lượt của đợt A.
        var sessionBItem = availSessionA.Value.Items.Single(i => i.QuestionId == qPendingSessionB.Id);
        sessionBItem.CanSelect.Should().BeTrue();
        sessionBItem.UsedCount.Should().Be(0);
        sessionBItem.MaxUses.Should().Be(1);
        availSessionA.Value.Items.Where(i => i.IsYellowPendingByOtherLecturer).Should().BeEmpty();

        var availLegacyNull = await new GetAvailableExamSetQuestionsQueryHandler(context).Handle(
            new GetAvailableExamSetQuestionsQuery(structureLegacy.Id, lecA.Id, UserRole.Lecturer, SessionId: null), CancellationToken.None);
        availLegacyNull.IsSuccess.Should().BeTrue();
        // qLegacy đã nằm trong LEG-OFF (OFFICIAL) cùng structureLegacy -> ẩn khỏi pool soạn độc lập MF-03; còn qSessionA (thuộc structureA khác) vẫn khả dụng
        availLegacyNull.Value.Items.Select(i => i.QuestionId).Should().NotContain(qLegacy.Id);
        availLegacyNull.Value.Items.Single(i => i.QuestionId == qSessionA.Id).CanSelect.Should().BeTrue();
        availLegacyNull.Value.Items.Single(i => i.QuestionId == qPendingLegacy.Id).IsYellowPendingByOtherLecturer.Should().BeTrue();
        availLegacyNull.Value.Items.Single(i => i.QuestionId == qPendingSessionB.Id).IsYellowPendingByOtherLecturer.Should().BeFalse();
    }

    [Fact(DisplayName = "M1-4 Iter2: StudentOfficialExamSummaryDto phân biệt vé LOCKED blur-lock (IsGradesPublished=false) vs LOCKED đã publish (IsGradesPublished=true)")]
    public async Task M1_4_Iter2_StudentDashboard_DistinguishesBlurLockedVsPublishedLockedTickets()
    {
        await using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var semId = Guid.NewGuid();
        var publishedAt = DateTime.UtcNow.AddHours(-2);

        var student = new User { Id = studentId, Email = "sv-lock@fpt.edu.vn", FullName = "SV Lock", StudentCode = "SE182002", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = semId, Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = courseId, Code = "SWD392", Name = "SWD", SemesterId = semId, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseId, SemesterId = semId, Title = "FE", ExamDate = new DateOnly(2026, 11, 25) };
        var shift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "P101", StartTime = DateTime.UtcNow.AddDays(-2), EndTime = DateTime.UtcNow.AddDays(-2).AddHours(1), Status = "closed" };
        var shift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "P102", StartTime = DateTime.UtcNow.AddDays(-1), EndTime = DateTime.UtcNow.AddDays(-1).AddHours(1), Status = "closed" };

        var blurLockedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = studentId,
            SeatNumber = 1,
            Status = ExamTicketStatus.Locked,
            IsLocked = false,
            GradesPublishedAt = null,
            LecturerAudit = new LecturerAudit { Id = Guid.NewGuid(), AuditedScore = 7.5m, OverrideReason = "Hậu kiểm ca 1" }
        };
        var publishedLockedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift2.Id,
            StudentId = studentId,
            SeatNumber = 2,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            GradesPublishedAt = publishedAt,
            LecturerAudit = new LecturerAudit { Id = Guid.NewGuid(), AuditedScore = 8.5m, OverrideReason = "Hậu kiểm ca 2" }
        };

        context.Users.Add(student);
        context.Semesters.Add(sem);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.AddRange(shift1, shift2);
        context.StudentExamTickets.AddRange(blurLockedTicket, publishedLockedTicket);
        await context.SaveChangesAsync();

        var dashboard = await new GetStudentDashboardQueryHandler(context).Handle(new GetStudentDashboardQuery(studentId), CancellationToken.None);
        dashboard.IsSuccess.Should().BeTrue();

        var blurDto = dashboard.Value.OfficialExamTickets.Single(t => t.TicketId == blurLockedTicket.Id);
        blurDto.Status.Should().Be(ExamTicketStatus.Locked);
        blurDto.IsGradesPublished.Should().BeFalse();
        blurDto.GradesPublishedAt.Should().BeNull();
        blurDto.FinalScore.Should().BeNull();

        var publishedDto = dashboard.Value.OfficialExamTickets.Single(t => t.TicketId == publishedLockedTicket.Id);
        publishedDto.Status.Should().Be(ExamTicketStatus.Locked);
        publishedDto.IsGradesPublished.Should().BeTrue();
        publishedDto.GradesPublishedAt.Should().Be(publishedAt);
        publishedDto.FinalScore.Should().Be(8.5m);
    }

    [Fact(DisplayName = "M1-3 Iter2: GetPracticeRuntimeConfig đồng bộ min >= 3 và StartPracticeSession clamp cấu hình Min=15/Max=10 và Max=60")]
    public async Task M1_3_Iter2_PracticeConfigAndStartSession_ClampBoundsAndMin3()
    {
        await using var context = CreateDbContext();
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-m13@fpt.edu.vn", FullName = "SV M13", StudentCode = "SE182003", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true };
        context.Courses.Add(course);
        context.Users.Add(student);
        context.Rubrics.Add(rubric);
        foreach (var diff in new[] { "easy", "medium", "hard" })
        {
            for (var i = 0; i < 6; i++)
            {
                context.PracticeQuestions.Add(new PracticeQuestion
                {
                    Id = Guid.NewGuid(),
                    CourseId = course.Id,
                    RubricId = rubric.Id,
                    Title = $"{diff}-{i}",
                    Content = $"Content {diff}-{i}",
                    Difficulty = diff,
                    ApprovalStatus = ApprovalStatus.Approved,
                    IsActive = true
                });
            }
        }
        await context.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(context, course.Id, student.Id);

        // 1. DB chứa Min=1, Max=60, MaxPerSession=60 -> GetPracticeRuntimeConfig trả min >= 3 và max <= 50
        context.SystemConfigs.AddRange(
            new SystemConfig { Id = Guid.NewGuid(), Key = "MinMixedPracticeQuestions", Value = "1" },
            new SystemConfig { Id = Guid.NewGuid(), Key = "MaxMixedPracticeQuestions", Value = "60" },
            new SystemConfig { Id = Guid.NewGuid(), Key = "MaxPracticeQuestionsPerSession", Value = "60" });
        await context.SaveChangesAsync();

        var runtimeClamped = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(new GetPracticeRuntimeConfigQuery(), CancellationToken.None);
        runtimeClamped.IsSuccess.Should().BeTrue();
        runtimeClamped.Value.MinMixedPracticeQuestions.Should().Be(3);
        runtimeClamped.Value.MaxMixedPracticeQuestions.Should().Be(50);
        runtimeClamped.Value.MaxPracticeQuestionsPerSession.Should().Be(50);

        // StartPracticeSession với Max=60 vẫn chặn QuestionCount=55 ở trần 50
        var handler = new StartPracticeSessionCommandHandler(context);
        var over50 = await handler.Handle(new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 55, IsFullSession: true), CancellationToken.None);
        over50.IsSuccess.Should().BeFalse();
        over50.Error.Should().Contain("50");

        // 2. DB chứa Min=15, Max=10 -> clamp thành [15..15] thay vì từ chối mọi giá trị
        (await context.SystemConfigs.SingleAsync(c => c.Key == "MinMixedPracticeQuestions")).Value = "15";
        (await context.SystemConfigs.SingleAsync(c => c.Key == "MaxMixedPracticeQuestions")).Value = "10";
        await context.SaveChangesAsync();

        var runtimeSwapped = await new GetPracticeRuntimeConfigQueryHandler(context).Handle(new GetPracticeRuntimeConfigQuery(), CancellationToken.None);
        runtimeSwapped.Value.MinMixedPracticeQuestions.Should().Be(15);
        runtimeSwapped.Value.MaxMixedPracticeQuestions.Should().Be(15);

        var validatorSwapped = new StartPracticeSessionCommandValidator(context);
        validatorSwapped.Validate(new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 10, IsFullSession: true)).IsValid.Should().BeFalse();
        validatorSwapped.Validate(new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 15, IsFullSession: true)).IsValid.Should().BeTrue();

        var belowSwappedMin = await handler.Handle(new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 10, IsFullSession: true), CancellationToken.None);
        belowSwappedMin.IsSuccess.Should().BeFalse();
        belowSwappedMin.Error.Should().Contain("từ 15 đến 15 câu");

        var atSwappedExact = await handler.Handle(new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 15, IsFullSession: true), CancellationToken.None);
        atSwappedExact.IsSuccess.Should().BeTrue(atSwappedExact.Error);
        atSwappedExact.Value.Questions.Should().HaveCount(15);
    }

    [Fact(DisplayName = "M3-4 Iter2: UpdateExamSet (Draft) reset inline NeedsRevision về Draft và LegacySubmitExamSetForReview cho phép inline NeedsRevision nhưng chặn câu kho NeedsRevision")]
    public async Task M3_4_Iter2_UpdateExamSetDraft_And_LegacySubmit_HandleInlineNeedsRevision()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-nr@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lec = new User { Id = Guid.NewGuid(), Email = "lec-nr@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN222", Name = "PRN2", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "D", BloomLevel = BloomLevel.Apply, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, MediumCount = 1, IsActive = true };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Kiến thức", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ứng dụng", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };

        var inlineDraftUpdateQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            RubricId = rubric.Id,
            Title = "Inline Draft Reset",
            Content = "Content 1",
            SampleAnswer = ValidSampleAnswer,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.NeedsRevision,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = true,
            IsActive = false
        };
        var inlineNeedsRevSubmitQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            RubricId = rubric.Id,
            Title = "Inline Submit Direct",
            Content = "Content 2",
            SampleAnswer = ValidSampleAnswer,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.NeedsRevision,
            BankCurationStatus = BankCurationStatus.PendingCuration,
            SubmittedBy = lec.Id,
            IsPaperCopy = true,
            IsActive = false
        };
        var bankNeedsRevQ = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = clo.Id,
            RubricId = rubric.Id,
            Title = "Bank NeedsRevision",
            Content = "Content 3",
            SampleAnswer = ValidSampleAnswer,
            Source = QuestionSource.Manual,
            ApprovalStatus = ApprovalStatus.NeedsRevision,
            BankCurationStatus = BankCurationStatus.BankReady,
            SubmittedBy = lec.Id,
            IsActive = true
        };

        var draftSetUpdate = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lec.Id, SetCode = "NR-DRAFT-UP", Status = ExamSetStatus.Draft, IsActive = true };
        draftSetUpdate.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = draftSetUpdate.Id, ExamQuestionId = inlineDraftUpdateQ.Id, SourceQuestionId = inlineDraftUpdateQ.Id, OrderIndex = 1 });

        var needsRevSetSubmit = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lec.Id, SetCode = "NR-SUB-INLINE", Status = ExamSetStatus.Draft, IsActive = true };
        needsRevSetSubmit.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = needsRevSetSubmit.Id, ExamQuestionId = inlineNeedsRevSubmitQ.Id, SourceQuestionId = inlineNeedsRevSubmitQ.Id, OrderIndex = 1 });

        var blockedBankSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = lec.Id, SetCode = "NR-SUB-BANK", Status = ExamSetStatus.Draft, IsActive = true };
        blockedBankSet.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = blockedBankSet.Id, ExamQuestionId = bankNeedsRevQ.Id, SourceQuestionId = bankNeedsRevQ.Id, OrderIndex = 1 });

        context.Users.AddRange(head, lec);
        context.Semesters.Add(sem);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lec.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.Add(structure);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.AddRange(inlineDraftUpdateQ, inlineNeedsRevSubmitQ, bankNeedsRevQ);
        context.ExamSets.AddRange(draftSetUpdate, needsRevSetSubmit, blockedBankSet);
        await context.SaveChangesAsync();

        var updateRes = await new UpdateExamSetCommandHandler(context).Handle(
            new UpdateExamSetCommand(draftSetUpdate.Id, "NR-DRAFT-UP", [inlineDraftUpdateQ.Id], lec.Id, UserRole.Lecturer),
            CancellationToken.None);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        (await context.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == inlineDraftUpdateQ.Id))
            .ApprovalStatus.Should().Be(ApprovalStatus.Draft);

        var submitInlineRes = await new SubmitExamSetForReviewCommandHandler(context).Handle(
            new SubmitExamSetForReviewCommand(needsRevSetSubmit.Id, lec.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitInlineRes.IsSuccess.Should().BeTrue(submitInlineRes.Error);
        (await context.ExamSets.AsNoTracking().SingleAsync(s => s.Id == needsRevSetSubmit.Id))
            .Status.Should().Be(ExamSetStatus.SubmittedForReview);
        (await context.ExamQuestions.AsNoTracking().SingleAsync(q => q.Id == inlineNeedsRevSubmitQ.Id))
            .ApprovalStatus.Should().Be(ApprovalStatus.SubmittedForReview);

        var submitBankRes = await new SubmitExamSetForReviewCommandHandler(context).Handle(
            new SubmitExamSetForReviewCommand(blockedBankSet.Id, lec.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitBankRes.IsSuccess.Should().BeFalse();
        submitBankRes.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "M3-2 Iter2b: CreateCourse và UpdateCourse trả DTO đồng bộ EffectiveDepartmentHead khi Program có Trưởng BM hoặc khi ProgramHead == Guid.Empty")]
    public async Task M3_2_Iter2_CreateAndUpdateCourse_ReturnEffectiveDepartmentHeadInDto()
    {
        await using var context = CreateDbContext();
        var admin = new User { Id = Guid.NewGuid(), Email = "admin-dto@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        var headProg = new User { Id = Guid.NewGuid(), Email = "head-prog-dto@fpt.edu.vn", FullName = "Head Program DTO", Role = UserRole.DepartmentHead, IsActive = true };
        var headFallback = new User { Id = Guid.NewGuid(), Email = "head-fb-dto@fpt.edu.vn", FullName = "Head Fallback DTO", Role = UserRole.DepartmentHead, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var progWithHead = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "SE", DepartmentHeadUserId = headProg.Id, IsActive = true };
        var progEmptyHead = new AcademicProgram { Id = Guid.NewGuid(), Code = "AI", Name = "AI", DepartmentHeadUserId = Guid.Empty, IsActive = true };

        context.Users.AddRange(admin, headProg, headFallback);
        context.Semesters.Add(sem);
        context.AcademicPrograms.AddRange(progWithHead, progEmptyHead);
        await context.SaveChangesAsync();

        var createHandler = new CreateCourseCommandHandler(context);
        var updateHandler = new UpdateCourseCommandHandler(context);

        var createdCleared = await createHandler.Handle(
            new CreateCourseCommand("SWP391", "SWP", 3, null, Guid.Empty, 3, 20, 5, true, sem.Id, admin.Id, progWithHead.Id),
            CancellationToken.None);
        createdCleared.IsSuccess.Should().BeTrue(createdCleared.Error);
        (await context.Courses.AsNoTracking().SingleAsync(c => c.Id == createdCleared.Value!.Id)).DepartmentHeadUserId.Should().BeNull();
        createdCleared.Value!.DepartmentHeadUserId.Should().Be(headProg.Id);
        createdCleared.Value.DepartmentHeadName.Should().Be("Head Program DTO");

        var updatedCleared = await updateHandler.Handle(
            new UpdateCourseCommand(createdCleared.Value.Id, "SWP391", "SWP Updated", 3, null, Guid.Empty, 3, 20, 5, true, sem.Id, admin.Id, progWithHead.Id),
            CancellationToken.None);
        updatedCleared.IsSuccess.Should().BeTrue(updatedCleared.Error);
        updatedCleared.Value!.DepartmentHeadUserId.Should().Be(headProg.Id);
        updatedCleared.Value.DepartmentHeadName.Should().Be("Head Program DTO");

        var createdFallback = await createHandler.Handle(
            new CreateCourseCommand("AIL301", "AIL", 3, null, headFallback.Id, 3, 20, 5, true, sem.Id, admin.Id, progEmptyHead.Id),
            CancellationToken.None);
        createdFallback.IsSuccess.Should().BeTrue(createdFallback.Error);
        createdFallback.Value!.DepartmentHeadUserId.Should().Be(headFallback.Id);
        createdFallback.Value.DepartmentHeadName.Should().Be("Head Fallback DTO");
    }

    [Fact(DisplayName = "M3-4/M3-5 Iter3: CreateExamSet, UpdateExamSet, SubmitExamSetForReview và ApproveExamSet cô lập theo Blueprint/Assignment/SessionSet trong kiến trúc v3")]
    public async Task M3_4_M3_5_Iter3_WriteSideHandlers_EnforceSymmetricSessionIdIsolation()
    {
        await using var context = CreateDbContext();
        var head = new User { Id = Guid.NewGuid(), Email = "head-wiso@fpt.edu.vn", FullName = "Head Wiso", Role = UserRole.DepartmentHead, IsActive = true };
        var lecA = new User { Id = Guid.NewGuid(), Email = "leca-wiso@fpt.edu.vn", FullName = "Lec A", Role = UserRole.Lecturer, IsActive = true };
        var lecB = new User { Id = Guid.NewGuid(), Email = "lecb-wiso@fpt.edu.vn", FullName = "Lec B", Role = UserRole.Lecturer, IsActive = true };
        var lecC = new User { Id = Guid.NewGuid(), Email = "lecc-wiso@fpt.edu.vn", FullName = "Lec C", Role = UserRole.Lecturer, IsActive = true };
        var lecD = new User { Id = Guid.NewGuid(), Email = "lecd-wiso@fpt.edu.vn", FullName = "Lec D", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var semPrev = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "Summer 2026", StartDate = new DateOnly(2026, 5, 1), EndDate = new DateOnly(2026, 8, 31), IsActive = false };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN233", Name = "PRN Write Isolation", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", IsActive = true, CreatedBy = head.Id };
        var structureLegacy = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Bank Blueprint", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, MediumCount = 2, IsActive = true };
        var structureA = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "FE A Blueprint", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, MediumCount = 2, IsActive = true };
        var structureB = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "RE B Blueprint", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, MediumCount = 2, IsActive = true };
        var sessionA = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structureA.Id, Title = "FE A", ExamAttemptType = "FE", RequiredSetCount = 2, ReusePercent = 10 };
        var sessionB = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semPrev.Id, ExamStructureId = structureB.Id, Title = "RE B", ExamAttemptType = "RE", RequiredSetCount = 2, ReusePercent = 10 };
        var assignLecA = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionA.Id, StructureId = structureA.Id, LecturerId = lecA.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var assignLecB = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionA.Id, StructureId = structureA.Id, LecturerId = lecB.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var assignLecC = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionA.Id, StructureId = structureA.Id, LecturerId = lecC.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var assignLecD = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionA.Id, StructureId = structureA.Id, LecturerId = lecD.Id, AssignedBy = head.Id, SetCount = 1, Deadline = DateTime.UtcNow.AddDays(5) };
        var assignLecBSesB = new ExamAuthoringAssignment { Id = Guid.NewGuid(), CourseId = course.Id, SessionId = sessionB.Id, StructureId = structureB.Id, LecturerId = lecB.Id, AssignedBy = head.Id, SetCount = 2, Deadline = DateTime.UtcNow.AddDays(5) };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "R-Wiso",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Kiến thức", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Ví dụ", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };

        var qLegacy = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Legacy", Content = "Legacy content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qExtraA = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Extra A", Content = "Extra A content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qYellow1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Yellow 1", Content = "Yellow 1 content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qYellow2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Yellow 2", Content = "Yellow 2 content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qSample = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Sample", Content = "Sample content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };
        var qFresh = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, CloId = clo.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Title = "Q Fresh", Content = "Fresh content", SampleAnswer = ValidSampleAnswer, Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, BankCurationStatus = BankCurationStatus.BankReady, IsActive = true };

        // Bộ đề OFFICIAL chủ động ở Ngân hàng (AssignmentId == null) trên structureLegacy dùng qLegacy & qExtraA (do lecB soạn)
        var legacyOfficial = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structureLegacy.Id,
            CreatedBy = lecB.Id,
            SetCode = "LEG-OFFICIAL",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        legacyOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacyOfficial.Id, ExamQuestionId = qLegacy.Id, SourceQuestionId = qLegacy.Id, OrderIndex = 1 });
        legacyOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacyOfficial.Id, ExamQuestionId = qExtraA.Id, SourceQuestionId = qExtraA.Id, OrderIndex = 2 });

        // Bộ đề SUBMITTED_FOR_REVIEW ở SessionB (structureB) dùng qYellow1 & qYellow2 (do lecB soạn) -> 100% vàng trong structureB nhưng 0% ở structureA
        var sessionBPending = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structureB.Id,
            AssignmentId = assignLecBSesB.Id,
            CreatedBy = lecB.Id,
            SetCode = "SESB-PENDING",
            Status = ExamSetStatus.SubmittedForReview,
            IsActive = true
        };
        sessionBPending.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionBPending.Id, ExamQuestionId = qYellow1.Id, SourceQuestionId = qYellow1.Id, OrderIndex = 1 });
        sessionBPending.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionBPending.Id, ExamQuestionId = qYellow2.Id, SourceQuestionId = qYellow2.Id, OrderIndex = 2 });

        // Bộ đề OFFICIAL đã bàn giao cho SessionB dùng qFresh & qYellow2
        var sessionBOfficial = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structureB.Id,
            CreatedBy = lecA.Id,
            SetCode = "SESB-OFFICIAL",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        sessionBOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionBOfficial.Id, ExamQuestionId = qFresh.Id, SourceQuestionId = qFresh.Id, OrderIndex = 1 });
        sessionBOfficial.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = sessionBOfficial.Id, ExamQuestionId = qYellow2.Id, SourceQuestionId = qYellow2.Id, OrderIndex = 2 });
        var sessionBSessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = sessionB.Id,
            SemesterId = semPrev.Id,
            CourseId = course.Id,
            ExamSetId = sessionBOfficial.Id,
            StructureId = structureB.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow
        };

        context.Users.AddRange(head, lecA, lecB, lecC, lecD);
        context.Semesters.AddRange(sem, semPrev);
        context.Courses.Add(course);
        context.CourseClos.Add(clo);
        context.CourseQuestionTypes.Add(qType);
        context.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecA.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecB.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecC.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = lecD.Id, AssignedByUserId = head.Id, IsActive = true });
        context.ExamStructures.AddRange(structureLegacy, structureA, structureB);
        context.OfficialExamSessions.AddRange(sessionA, sessionB);
        context.ExamAuthoringAssignments.AddRange(assignLecA, assignLecB, assignLecC, assignLecD, assignLecBSesB);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.AddRange(qLegacy, qExtraA, qYellow1, qYellow2, qSample, qFresh);
        context.ExamSets.AddRange(legacyOfficial, sessionBPending, sessionBOfficial);
        context.OfficialExamSessionSets.Add(sessionBSessionSet);
        await context.SaveChangesAsync();

        var createHandler = new CreateExamSetCommandHandler(context);
        var updateHandler = new UpdateExamSetCommandHandler(context);
        var submitHandler = new SubmitExamSetForReviewCommandHandler(context);
        var approveHandler = new ApproveExamSetCommandHandler(context);
        var workflowHandler = new ExamPreparationCommandHandler(context);

        // 1. Cô lập định mức tái sử dụng xuyên Session: lecB (tác giả LEG-OFFICIAL) tạo, lưu nháp, nộp duyệt và được TBM duyệt bộ đề ở SessionA dùng qLegacy & qFresh
        var createA1 = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-SET-01", [qLegacy.Id, qExtraA.Id], lecB.Id, UserRole.Lecturer, AssignmentId: assignLecB.Id),
            CancellationToken.None);
        createA1.IsSuccess.Should().BeTrue(createA1.Error);

        var saveDraftA1 = await workflowHandler.Handle(
            new ExamPreparationCommand(createA1.Value!.Id, lecB.Id, UserRole.Lecturer, PreparationAction.SaveDraft, Draft: new SaveExamSetDraft([qLegacy.Id, qFresh.Id])),
            CancellationToken.None);
        saveDraftA1.IsSuccess.Should().BeTrue(saveDraftA1.Error);

        var submitA1 = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(createA1.Value.Id, lecB.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitA1.IsSuccess.Should().BeTrue(submitA1.Error);

        var approveA1 = await approveHandler.Handle(
            new ApproveExamSetCommand(createA1.Value.Id, "Đạt chuẩn Session A", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        approveA1.IsSuccess.Should().BeTrue(approveA1.Error);
        // v3: ApproveExamSet hiển thị cảnh báo trùng cấp Ngân hàng môn để Trưởng BM đối chiếu (LEG-OFFICIAL & SESB-OFFICIAL)
        approveA1.Value!.HasDuplicates.Should().BeTrue();
        approveA1.Value.DuplicateWarnings.Should().Contain(w => w.Contains("LEG-OFFICIAL")).And.Contain(w => w.Contains("SESB-OFFICIAL"));

        // 2. Cô lập câu vàng >70% giữa structureB và structureA: lecC nộp bộ đề ở SessionA dùng [qYellow1, qYellow2] (100% vàng bên structureB) -> vẫn thành công
        var createA2 = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-SET-02", [qYellow1.Id, qYellow2.Id], lecC.Id, UserRole.Lecturer, AssignmentId: assignLecC.Id),
            CancellationToken.None);
        createA2.IsSuccess.Should().BeTrue(createA2.Error);

        var submitA2 = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(createA2.Value!.Id, lecC.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitA2.IsSuccess.Should().BeTrue(submitA2.Error);

        // 3. Khóa chặt trong CÙNG SessionA / StructureA (tầng SubmitExamSetForReview theo v3):
        // 3a. Bộ đề chủ động (AssignmentId == null) trên structureLegacy dùng câu chưa nằm trong LEG-OFFICIAL, đồng thời chặn câu đã OFFICIAL trên cùng structureLegacy
        var proactiveDraft = await createHandler.Handle(
            new CreateExamSetCommand(structureLegacy.Id, course.Id, null, "LEG-PROACTIVE", [qYellow1.Id, qFresh.Id], lecD.Id, UserRole.Lecturer),
            CancellationToken.None);
        proactiveDraft.IsSuccess.Should().BeTrue(proactiveDraft.Error);

        var updateProactive = await updateHandler.Handle(
            new UpdateExamSetCommand(proactiveDraft.Value!.Id, null, [qYellow2.Id, qFresh.Id], lecD.Id, UserRole.Lecturer),
            CancellationToken.None);
        updateProactive.IsSuccess.Should().BeTrue(updateProactive.Error);

        var updateBlockedByApproved = await updateHandler.Handle(
            new UpdateExamSetCommand(proactiveDraft.Value!.Id, null, [qLegacy.Id, qFresh.Id], lecD.Id, UserRole.Lecturer),
            CancellationToken.None);
        updateBlockedByApproved.IsSuccess.Should().BeFalse();
        updateBlockedByApproved.Error.Should().StartWith("UNPROCESSABLE:");

        assignLecC.SetCount = 2;
        await context.SaveChangesAsync();
        // 3b. Cùng SessionA: lecC tự dùng lại qYellow1 ở đề thứ 2 trong SessionA -> bị chặn REUSE_PERCENT_EXCEEDED khi Submit
        var selfReuseDraft = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-C-SELF", [qYellow1.Id, qExtraA.Id], lecC.Id, UserRole.Lecturer, AssignmentId: assignLecC.Id),
            CancellationToken.None);
        selfReuseDraft.IsSuccess.Should().BeTrue(selfReuseDraft.Error);

        var selfReuseSubmit = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(selfReuseDraft.Value!.Id, lecC.Id, UserRole.Lecturer),
            CancellationToken.None);
        selfReuseSubmit.IsSuccess.Should().BeFalse();
        selfReuseSubmit.Error.Should().StartWith("CONFLICT:").And.Contain("REUSE_PERCENT_EXCEEDED");

        // 3c. Cùng SessionA: lecD dùng câu đã duyệt trong SessionA (qLegacy) -> bị chặn REUSE_PERCENT_EXCEEDED khi Submit
        var approvedReuseDraft = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-D-APPROVED", [qLegacy.Id, qExtraA.Id], lecD.Id, UserRole.Lecturer, AssignmentId: assignLecD.Id),
            CancellationToken.None);
        approvedReuseDraft.IsSuccess.Should().BeTrue(approvedReuseDraft.Error);

        var approvedReuseSubmit = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(approvedReuseDraft.Value!.Id, lecD.Id, UserRole.Lecturer),
            CancellationToken.None);
        approvedReuseSubmit.IsSuccess.Should().BeFalse();
        approvedReuseSubmit.Error.Should().StartWith("CONFLICT:").And.Contain("REUSE_PERCENT_EXCEEDED");

        // 3d. Cùng StructureA: lecD tạo đề với [qYellow1, qYellow2] (đều đang SUBMITTED_FOR_REVIEW bởi lecC trên structureA) -> tạo Draft được, nhưng Submit vượt >70% vàng bị chặn!
        var createA3 = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-SET-03", [qYellow1.Id, qYellow2.Id], lecD.Id, UserRole.Lecturer, AssignmentId: assignLecD.Id),
            CancellationToken.None);
        createA3.IsSuccess.Should().BeTrue(createA3.Error);

        var submitA3OverYellow = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(createA3.Value!.Id, lecD.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitA3OverYellow.IsSuccess.Should().BeFalse();
        submitA3OverYellow.Error.Should().StartWith("UNPROCESSABLE:");
        submitA3OverYellow.Error.Should().Contain("70%");

        // 3e. ApproveExamSet cảnh báo trùng trên bộ đề chủ động (50% vàng <= 70% nên nộp được; sau khi duyệt A2, duyệt A4 báo trùng SESA-SET-02)
        var createA4 = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, null, "SESA-SET-04", [qExtraA.Id, qYellow2.Id], lecA.Id, UserRole.Lecturer),
            CancellationToken.None);
        createA4.IsSuccess.Should().BeTrue(createA4.Error);
        var submitA4 = await submitHandler.Handle(
            new SubmitExamSetForReviewCommand(createA4.Value!.Id, lecA.Id, UserRole.Lecturer),
            CancellationToken.None);
        submitA4.IsSuccess.Should().BeTrue(submitA4.Error);

        var approveA2 = await approveHandler.Handle(
            new ApproveExamSetCommand(createA2.Value.Id, "Duyệt A2", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        approveA2.IsSuccess.Should().BeTrue(approveA2.Error);

        var approveA4 = await approveHandler.Handle(
            new ApproveExamSetCommand(createA4.Value.Id, "Duyệt A4 chấp nhận cảnh báo trùng", head.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        approveA4.IsSuccess.Should().BeTrue(approveA4.Error);
        approveA4.Value!.HasDuplicates.Should().BeTrue();
        approveA4.Value.DuplicateWarnings.Should().Contain(w => w.Contains("Câu Q Yellow 2") && w.Contains("BANK-"));

        // 4. Rào Đề mẫu (IsSampleSet) đã ngừng hỗ trợ (P0-4 Mức 2): CreateExamSet chặn IsSampleSet = true, nhưng legacy IsSampleSet không còn chặn câu hỏi ở bộ đề thi thật
        var sampleWithRealQ = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, null, "PRN233-SAMPLE-BAD", [qLegacy.Id], head.Id, UserRole.DepartmentHead, IsSampleSet: true),
            CancellationToken.None);
        sampleWithRealQ.IsSuccess.Should().BeFalse();
        sampleWithRealQ.Error.Should().StartWith("FORBIDDEN:");

        var validSample = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, null, "PRN233-SAMPLE-OK", [qSample.Id], head.Id, UserRole.DepartmentHead, IsSampleSet: true),
            CancellationToken.None);
        validSample.IsSuccess.Should().BeFalse();
        validSample.Error.Should().StartWith("FORBIDDEN:");
        var legacySample = new ExamSet { Id = Guid.NewGuid(), StructureId = structureA.Id, CourseId = course.Id, CreatedBy = head.Id, SetCode = "LEGACY", Status = ExamSetStatus.Draft, IsSampleSet = true, IsActive = true };
        legacySample.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = legacySample.Id, ExamQuestionId = qSample.Id, SourceQuestionId = qSample.Id, OrderIndex = 1 });
        context.ExamSets.Add(legacySample);
        await context.SaveChangesAsync();

        var sessionAUseSampleQ = await createHandler.Handle(
            new CreateExamSetCommand(structureA.Id, course.Id, sessionA.Id, "SESA-SAMPLE-ALLOWED", [qSample.Id, qExtraA.Id], lecA.Id, UserRole.Lecturer, AssignmentId: assignLecA.Id),
            CancellationToken.None);
        sessionAUseSampleQ.IsSuccess.Should().BeTrue(sessionAUseSampleQ.Error);
    }
}
