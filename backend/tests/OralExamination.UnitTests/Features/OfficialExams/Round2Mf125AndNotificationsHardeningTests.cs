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
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;
using OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;
using OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamHistory;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamQuota;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Application.Features.Notifications.Queries.GetNotifications;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;
using OralExamination.Application.Features.Practice.Commands.CompletePracticeSession;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch;
using OralExamination.Application.Features.Practice.Queries.GetPracticeSession;
using OralExamination.Application.Features.Practice.Queries.GetStudentPracticeHistory;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.UnitTests.TestSupport;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Round2Mf125AndNotificationsHardeningTests
{
    private static OralExamDbContext CreateDbContext(bool withOneWayLock = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Round2Mf125_{Guid.NewGuid():N}");
        if (withOneWayLock)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private static ControllerContext CreateUserContext(Guid userId, string role)
    {
        var identity = new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
            new Claim(ClaimTypes.Role, role)
        ], "TestAuth");

        return new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
        };
    }

    private sealed class FixedTimeProvider(DateTimeOffset fixedUtcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => fixedUtcNow;
    }

    // =========================================================================
    // 1. MF-01 Practice Timeout: GET-before-POST preserves HTTP 410 Gone
    // =========================================================================

    [Fact(DisplayName = "R2-MF01-01: GET /practice/sessions/{id} chạy trước POST sau 5 phút timeout vẫn giữ 410 Gone (không biến thành 409 Conflict)")]
    public async Task Practice_GetSessionBeforePostAfterInactivityTimeout_StillReturnsSessionTimeout410AndMapsToHttp410()
    {
        await using var context = CreateDbContext();
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET 8", IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "r2.mf01.getpost@fpt.edu.vn", FullName = "SV Timeout", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10.0m };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Explain DI lifetimes in .NET 8.",
            Difficulty = QuestionDifficulty.Easy,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "per_question",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-20),
            LastActivityAt = DateTime.UtcNow.AddMinutes(-8),
            SelectedDifficulties = PracticeSession.SerializeDifficulties(["easy"])
        };

        context.Courses.Add(course);
        context.Users.Add(student);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.Add(question);
        context.PracticeSessions.Add(session);
        context.SystemConfigs.Add(new SystemConfig
        {
            Id = Guid.NewGuid(),
            Key = "SessionInactivityTimeoutMinutes",
            Value = "5"
        });
        await context.SaveChangesAsync();

        // 1. FE đồng bộ phiên qua GET trước khi SV bấm POST
        var getRes = await new GetPracticeSessionQueryHandler(context)
            .Handle(new GetPracticeSessionQuery(session.Id, student.Id, IsElevatedRole: false), CancellationToken.None);
        getRes.IsSuccess.Should().BeTrue();
        getRes.Value.Status.Should().Be("completed");
        getRes.Value.EndedAt.Should().Be(session.LastActivityAt.AddMinutes(5));

        // 2. POST /next-question và POST /answers sau GET phải trả SESSION_TIMEOUT_410 (không phải CONFLICT)
        var nextRes = await new NextQuestionCommandHandler(context)
            .Handle(new NextQuestionCommand(session.Id, student.Id), CancellationToken.None);
        nextRes.IsSuccess.Should().BeFalse();
        nextRes.Error.Should().StartWith("SESSION_TIMEOUT_410:");

        var answerRes = await new SubmitPracticeAnswerCommandHandler(context, new Mock<IGradingQueueChannel>().Object)
            .Handle(new SubmitPracticeAnswerCommand(session.Id, question.Id, student.Id, "Late transcript answer", false, null), CancellationToken.None);
        answerRes.IsSuccess.Should().BeFalse();
        answerRes.Error.Should().StartWith("SESSION_TIMEOUT_410:");

        // 3. PracticeController ánh xạ cả SESSION_TIMEOUT_410 lẫn tiền tố GONE: sang HTTP 410 Gone
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<NextQuestionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(nextRes);
        senderMock.Setup(s => s.Send(It.IsAny<SubmitPracticeAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Failure("GONE: Phiên luyện tập đã hết hạn."));

        var controller = new PracticeController(senderMock.Object)
        {
            ControllerContext = CreateUserContext(student.Id, UserRole.Student)
        };

        var nextHttp = await controller.GetNextQuestion(session.Id);
        nextHttp.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status410Gone);

        var submitHttp = await controller.SubmitAnswer(
            session.Id,
            new SubmitPracticeAnswerRequest(question.Id, student.Id, "Late answer", false, null));
        submitHttp.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status410Gone);
    }

    [Fact(DisplayName = "R2-MF01-02: GET history auto-close Full-Session timeout -> POST batch-submit vẫn trả 410 Gone; hoàn tất thủ công vẫn trả 409 Conflict")]
    public async Task Practice_BatchSubmitAfterGetAutoClose_Returns410_WhileManualCompleteStillReturns409()
    {
        await using var context = CreateDbContext();
        var course = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "Testing", IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "r2.mf01.batch@fpt.edu.vn", FullName = "SV Batch", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10.0m };
        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Explain Equivalence Partitioning.",
            Difficulty = QuestionDifficulty.Easy,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var timedOutFullSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-15),
            LastActivityAt = DateTime.UtcNow.AddMinutes(-9),
            SelectedDifficulties = PracticeSession.SerializeDifficulties(["easy"]),
            SelectedQuestionIds = [q1.Id]
        };
        var activeManualSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StudentId = student.Id,
            PracticeMode = "full_session",
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-3),
            LastActivityAt = DateTime.UtcNow.AddMinutes(-1),
            SelectedDifficulties = PracticeSession.SerializeDifficulties(["easy"]),
            SelectedQuestionIds = [q1.Id]
        };

        context.Courses.Add(course);
        context.Users.Add(student);
        context.Rubrics.Add(rubric);
        context.PracticeQuestions.Add(q1);
        context.PracticeSessions.AddRange(timedOutFullSession, activeManualSession);
        await context.SaveChangesAsync();

        // 1. GET history auto-closes timedOutFullSession
        var historyRes = await new GetStudentPracticeHistoryQueryHandler(context)
            .Handle(new GetStudentPracticeHistoryQuery(student.Id), CancellationToken.None);
        historyRes.IsSuccess.Should().BeTrue();

        var batchHandler = new SubmitPracticeBatchCommandHandler(context, new Mock<IGradingQueueChannel>().Object);
        var timedOutBatchRes = await batchHandler.Handle(
            new SubmitPracticeBatchCommand(timedOutFullSession.Id, student.Id, [new BatchAnswerDto(q1.Id, "Too late answer", false, null)]),
            CancellationToken.None);
        timedOutBatchRes.IsSuccess.Should().BeFalse();
        timedOutBatchRes.Error.Should().StartWith("SESSION_TIMEOUT_410:");

        // 2. Manual CompletePracticeSession -> subsequent batch-submit must still return CONFLICT (409)
        var completeRes = await new CompletePracticeSessionCommandHandler(context)
            .Handle(new CompletePracticeSessionCommand(activeManualSession.Id, student.Id), CancellationToken.None);
        completeRes.IsSuccess.Should().BeTrue();

        var manualBatchRes = await batchHandler.Handle(
            new SubmitPracticeBatchCommand(activeManualSession.Id, student.Id, [new BatchAnswerDto(q1.Id, "After manual complete", false, null)]),
            CancellationToken.None);
        manualBatchRes.IsSuccess.Should().BeFalse();
        manualBatchRes.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // 2. MF-02 Mock Exam: CloCode, ServerNowUtc/RemainingSeconds, Clock=30, ProblemDetails
    // =========================================================================

    [Fact(DisplayName = "R2-MF02-01: StartMockExam và ResumeMockExam trả đủ CloCode, ServerNowUtc và RemainingSeconds")]
    public async Task MockExam_StartAndResume_ReturnCloCodeAndServerClockMetadata()
    {
        await using var context = CreateDbContext();
        var fixedNow = new DateTimeOffset(2026, 10, 15, 8, 0, 0, TimeSpan.Zero);
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Software Architecture",
            MaxMockExamsPerDay = 3,
            MockExamDurationMinutes = 30,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "r2.mf02.clo@fpt.edu.vn",
            FullName = "SV Thi Thu",
            Role = UserRole.Student,
            IsActive = true
        };
        var clo = new CourseClo
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloCode = "CLO2",
            Description = "Apply architectural styles",
            BloomLevel = BloomLevel.Apply,
            OrderIndex = 2,
            IsActive = true
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric SWD",
            TotalMaxScore = 10.0m,
            IsActive = true
        };
        rubric.Criteria.Add(new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Kỹ thuật",
            MaxScore = 10.0m,
            Weight = 1.0m,
            OrderIndex = 1
        });
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = student.Id,
            Name = "Mock SWD",
            StructureKind = ExamStructureKind.Mock,
            TotalQuestions = 2,
            DurationMinutes = 25,
            BloomDistribution = "{\"Apply\": 2}",
            IsActive = true
        };

        context.Courses.Add(course);
        context.Users.Add(student);
        context.CourseClos.Add(clo);
        context.Rubrics.Add(rubric);
        context.ExamStructures.Add(structure);
        for (int i = 1; i <= 2; i++)
        {
            context.PracticeQuestions.Add(new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CloId = clo.Id,
                RubricId = rubric.Id,
                Title = $"SWD Q{i}",
                Content = $"Architecture question #{i}",
                BloomLevel = BloomLevel.Apply,
                Difficulty = QuestionDifficulty.Medium,
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            });
        }
        await context.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(context, course.Id, student.Id);

        // Start với clock cố định -> ServerNowUtc chính xác & RemainingSeconds == 25 * 60
        var startHandler = new StartMockExamCommandHandler(context, new FixedTimeProvider(fixedNow));
        var startRes = await startHandler.Handle(new StartMockExamCommand(course.Id, student.Id, HasFollowUp: false), CancellationToken.None);

        startRes.IsSuccess.Should().BeTrue(startRes.Error);
        startRes.Value.ServerNowUtc.Should().Be(fixedNow.UtcDateTime);
        startRes.Value.RemainingSeconds.Should().Be(25 * 60);
        startRes.Value.Questions.Should().HaveCount(2);
        startRes.Value.Questions.Should().OnlyContain(q => q.CloCode == "CLO2");

        // Dịch ExpiresAt sang tương lai thực tế để kiểm tra ResumeMockExamSessionQueryHandler
        var persistedSession = await context.MockExamSessions.FirstAsync(s => s.Id == startRes.Value.SessionId);
        var liveNow = DateTime.UtcNow;
        persistedSession.StartedAt = liveNow.AddMinutes(-5);
        persistedSession.ExpiresAt = liveNow.AddMinutes(20);
        await context.SaveChangesAsync();

        var resumeRes = await new ResumeMockExamSessionQueryHandler(context)
            .Handle(new ResumeMockExamSessionQuery(persistedSession.Id, student.Id), CancellationToken.None);

        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        resumeRes.Value.Questions.Should().HaveCount(2);
        resumeRes.Value.Questions.Should().OnlyContain(q => q.CloCode == "CLO2");
        resumeRes.Value.ServerNowUtc.Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromSeconds(5));
        resumeRes.Value.RemainingSeconds.Should().BeInRange(1190, 1205);
    }

    [Fact(DisplayName = "R2-MF02-02: MockExamClockHelper.DefaultFallbackDurationMinutes == 30 và MockExamsController trả RFC 7807 ProblemDetails")]
    public async Task MockExam_DefaultFallbackDurationIs30_AndControllerErrorsAreProblemDetails()
    {
        MockExamClockHelper.DefaultFallbackDurationMinutes.Should().Be(30);

        var fallbackSession = new MockExamSession
        {
            Course = new Course { Code = "PRN231", Name = ".NET", MockExamDurationMinutes = 0 },
            HasFollowUp = false
        };
        MockExamClockHelper.ResolveBaseDurationMinutes(fallbackSession).Should().Be(30);

        var studentId = Guid.NewGuid();
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<GetMockExamQuotaQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<MockExamQuotaDto>.Failure("Lỗi đầu vào"));
        senderMock.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure("Môn học không tồn tại."));
        senderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitMockExamAnswerResponse>.Failure("Ca thi đã hết thời gian làm bài."));
        senderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamSessionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<MockExamScorecardDto>.Failure("FORBIDDEN: Không có quyền."));
        senderMock.Setup(s => s.Send(It.IsAny<GetMockExamHistoryQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<MockExamHistoryListResponse>.Failure("Truy vấn lỗi"));
        senderMock.Setup(s => s.Send(It.IsAny<GetMockExamSessionDetailQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<MockExamScorecardDto>.Failure("Không tìm thấy ca thi."));

        var controller = new MockExamsController(senderMock.Object)
        {
            ControllerContext = CreateUserContext(studentId, UserRole.Student)
        };

        (await controller.GetQuota(Guid.NewGuid())).Should().BeOfType<BadRequestObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(400);
        (await controller.StartSession(new StartMockExamRequest(Guid.NewGuid(), false))).Should().BeOfType<NotFoundObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(404);
        (await controller.SubmitAnswer(Guid.NewGuid(), new SubmitMockExamAnswerFormRequest())).Should().BeOfType<ObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(410);
        (await controller.SubmitSession(Guid.NewGuid())).Should().BeOfType<ObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(403);
        (await controller.GetHistory()).Should().BeOfType<BadRequestObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(400);
        (await controller.GetHistoryDetail(Guid.NewGuid())).Should().BeOfType<NotFoundObjectResult>()
            .Which.Value.Should().BeOfType<ProblemDetails>().Which.Status.Should().Be(404);
    }

    // =========================================================================
    // 3. MF-05 In-Class Shifts: GetMySubmission 403, IsAutoPublishGrades=false, Follow-up Fallback, TOTP Grace=45
    // =========================================================================

    [Fact(DisplayName = "R2-MF05-01: InClassShiftsController.GetMySubmission trả 403 cho StudentNotEnrolled và CreateShift mặc định IsAutoPublishGrades=false")]
    public async Task InClassShiftsController_GetMySubmissionReturns403_AndCreateShiftDefaultsAutoPublishFalse()
    {
        var senderMock = new Mock<ISender>();
        var studentId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();

        senderMock.Setup(s => s.Send(It.IsAny<GetStudentInClassSubmissionQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.StudentNotEnrolled));

        var studentController = new InClassShiftsController(senderMock.Object)
        {
            ControllerContext = CreateUserContext(studentId, UserRole.Student)
        };
        var forbiddenResult = await studentController.GetMySubmission(Guid.NewGuid());
        var forbiddenObj = forbiddenResult.Should().BeOfType<ObjectResult>().Subject;
        forbiddenObj.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        forbiddenObj.Value.Should().BeOfType<ProblemDetails>().Which.Detail.Should().Be(InClassShiftErrors.StudentNotEnrolled);

        CreateInClassShiftCommand? capturedCommand = null;
        senderMock.Setup(s => s.Send(It.IsAny<CreateInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<InClassExamShiftResponse>>, CancellationToken>((cmd, _) => capturedCommand = (CreateInClassShiftCommand)cmd)
            .ReturnsAsync(Result<InClassExamShiftResponse>.Success(new InClassExamShiftResponse(
                Guid.NewGuid(),
                Guid.NewGuid(),
                "SE1701",
                "PRN231",
                lecturerId,
                "GV",
                "Ca thi MF-05",
                DateTime.UtcNow,
                DateTime.UtcNow.AddMinutes(30),
                "SCHEDULED",
                false,
                null,
                DateTime.UtcNow,
                0,
                0,
                IsAutoPublishGrades: false)));

        var lecturerController = new InClassShiftsController(senderMock.Object)
        {
            ControllerContext = CreateUserContext(lecturerId, UserRole.Lecturer)
        };

        var defaultRequest = new CreateInClassShiftRequest(
            Guid.NewGuid(),
            "Ca thi mặc định không tự công bố điểm",
            DateTime.UtcNow.AddMinutes(5),
            DateTime.UtcNow.AddMinutes(45));
        defaultRequest.IsAutoPublishGrades.Should().BeFalse();

        await lecturerController.CreateShift(defaultRequest, CancellationToken.None);
        capturedCommand.Should().NotBeNull();
        capturedCommand!.IsAutoPublishGrades.Should().BeFalse();

        // Truyền null tường minh cũng phải mặc định false
        capturedCommand = null;
        var nullFlagRequest = defaultRequest with { IsAutoPublishGrades = null };
        await lecturerController.CreateShift(nullFlagRequest, CancellationToken.None);
        capturedCommand.Should().NotBeNull();
        capturedCommand!.IsAutoPublishGrades.Should().BeFalse();
    }

    [Fact(DisplayName = "R2-MF05-02: Fallback MyFinalScore ở GetMyInClassShifts & GetInClassShiftsByClass tính đúng điểm bù Follow-up; TOTP Grace đồng bộ 45s")]
    public async Task InClassShifts_FallbackScoreIncludesFollowUpCompensation_AndTotpGraceIsUnified45Seconds()
    {
        TotpPasswordHelper.DefaultGracePeriodSeconds.Should().Be(45);

        await using var context = CreateDbContext();
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.r2mf05@fpt.edu.vn", FullName = "GV MF05", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.r2mf05@fpt.edu.vn", FullName = "SV MF05", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = ".NET 8", SemesterId = semester.Id, IsActive = true };
        var classEntity = new Class
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            Code = "SE1705",
            Name = "Lớp SE1705",
            IsActive = true
        };
        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            StudentId = student.Id,
            Status = "enrolled"
        };

        var shiftFinalized = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi có Follow-up đã chốt",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            TotalQuestionsPerStudent = 2,
            HasFollowUp = true,
            MaxFollowUpQuestions = 2,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = DateTime.UtcNow.AddMinutes(-30)
        };
        var shiftOpen = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi đang mở kiểm tra TOTP Grace",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            TotalQuestionsPerStudent = 1,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftFinalized.Id,
            StudentId = student.Id,
            Status = "FINALIZED",
            TotalFinalScore = null,
            TotalAiScore = null
        };

        var q1Id = Guid.NewGuid();
        var q2Id = Guid.NewGuid();
        var mainQ1 = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftFinalized.Id,
            StudentId = student.Id,
            QuestionId = q1Id,
            Transcript = "Trả lời câu 1 chưa đầy đủ",
            AiScore = 6.0m,
            FinalScore = 6.0m,
            IsFollowUp = false,
            Status = "AI_GRADED"
        };
        var followUpQ1 = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftFinalized.Id,
            StudentId = student.Id,
            QuestionId = q1Id,
            ParentSubmissionId = mainQ1.Id,
            FollowUpIndex = 1,
            Transcript = "Giải thích sâu hơn sau câu hỏi phụ",
            AiScore = 9.0m,
            FinalScore = 9.0m,
            IsFollowUp = true,
            Status = "AI_GRADED"
        };
        var mainQ2 = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftFinalized.Id,
            StudentId = student.Id,
            QuestionId = q2Id,
            Transcript = "Trả lời câu 2",
            AiScore = 7.0m,
            FinalScore = 7.0m,
            IsFollowUp = false,
            Status = "AI_GRADED"
        };

        context.Semesters.Add(semester);
        context.Users.AddRange(lecturer, student);
        context.Courses.Add(course);
        context.Classes.Add(classEntity);
        context.ClassEnrollments.Add(enrollment);
        context.InClassExamShifts.AddRange(shiftFinalized, shiftOpen);
        context.InClassShiftParticipants.Add(participant);
        context.InClassExamSubmissions.AddRange(mainQ1, followUpQ1, mainQ2);
        await context.SaveChangesAsync();

        // Effective Q1 = max(6.0, 9.0) = 9.0; Effective Q2 = 7.0 -> (9.0 + 7.0) / 2 = 8.00 (không phải 6.50)
        var myShiftsRes = await new GetMyInClassShiftsQueryHandler(context)
            .Handle(new GetMyInClassShiftsQuery(student.Id), CancellationToken.None);
        myShiftsRes.IsSuccess.Should().BeTrue();
        myShiftsRes.Value.Single(s => s.Id == shiftFinalized.Id).MyFinalScore.Should().Be(8.00m);

        var byClassRes = await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(student.Id, classEntity.Id), CancellationToken.None);
        byClassRes.IsSuccess.Should().BeTrue();
        byClassRes.Value.Single(s => s.Id == shiftFinalized.Id).MyFinalScore.Should().Be(8.00m);

        // Kiểm tra GraceUntil đồng bộ theo TotpPasswordHelper.DefaultGracePeriodSeconds (45s)
        var hasherMock = new Mock<IPasswordHasher>();
        hasherMock.Setup(h => h.Hash(It.IsAny<string>())).Returns("hashed-otp");
        var passwordRes = await new GetInClassShiftCurrentPasswordQueryHandler(context, hasherMock.Object)
            .Handle(new GetInClassShiftCurrentPasswordQuery(lecturer.Id, shiftOpen.Id), CancellationToken.None);
        passwordRes.IsSuccess.Should().BeTrue(passwordRes.Error);
        passwordRes.Value.GracePeriodSeconds.Should().Be(TotpPasswordHelper.DefaultGracePeriodSeconds);

        var storedOtp = await context.InClassShiftPasswords.AsNoTracking().SingleAsync(p => p.ShiftId == shiftOpen.Id);
        storedOtp.GraceUntil.Should().Be(storedOtp.ValidTo.AddSeconds(TotpPasswordHelper.DefaultGracePeriodSeconds));
    }

    // =========================================================================
    // 4. Notifications Query: mixed JSON scalar metadata & PascalCase legacy fallback
    // =========================================================================

    [Fact(DisplayName = "R2-NOTIF-01: GetNotificationsQuery parse an toàn JSON scalar number/bool/null và tương thích ngược AppealRequest/StudentExamTicket")]
    public async Task GetNotifications_ParsesNonStringScalarMetadata_AndSupportsPascalCaseLegacyEntityNames()
    {
        await using var context = CreateDbContext();
        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.r2notif@fpt.edu.vn",
            FullName = "SV Notifications",
            Role = UserRole.Student,
            IsActive = true
        };
        var appealId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        context.Users.Add(user);
        context.Notifications.AddRange(
            new Notification
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                Type = "QUESTION_REVIEW_DECIDED",
                Title = "Thẩm định hoàn tất",
                Message = "Đã duyệt câu hỏi",
                MetadataJson = "{\"courseId\":\"c-1\",\"approvedCount\":3,\"averageScore\":8.75,\"isFinal\":true,\"hasErrors\":false,\"note\":null}",
                CreatedAt = now.AddMinutes(-1)
            },
            new Notification
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                Type = "APPEAL_SUBMITTED",
                Title = "Đơn phúc khảo legacy",
                Message = "Đơn phúc khảo đã gửi",
                RelatedEntityName = "AppealRequest",
                RelatedEntityId = appealId,
                MetadataJson = null,
                CreatedAt = now.AddMinutes(-2)
            },
            new Notification
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                Type = "GRADES_PUBLISHED",
                Title = "Công bố điểm legacy",
                Message = "Đã có điểm",
                RelatedEntityName = "StudentExamTicket",
                RelatedEntityId = ticketId,
                MetadataJson = null,
                CreatedAt = now.AddMinutes(-3)
            });
        await context.SaveChangesAsync();

        var res = await new GetNotificationsQueryHandler(context)
            .Handle(new GetNotificationsQuery(user.Id, Page: 1, PageSize: 10), CancellationToken.None);

        res.IsSuccess.Should().BeTrue();
        res.Value.Items.Should().HaveCount(3);

        var scalarNotif = res.Value.Items.Single(n => n.Type == "QUESTION_REVIEW_DECIDED");
        scalarNotif.Metadata.Should().NotBeNull();
        scalarNotif.Metadata!["courseId"].Should().Be("c-1");
        scalarNotif.Metadata["approvedCount"].Should().Be("3");
        scalarNotif.Metadata["averageScore"].Should().Be("8.75");
        scalarNotif.Metadata["isFinal"].Should().Be("true");
        scalarNotif.Metadata["hasErrors"].Should().Be("false");
        scalarNotif.Metadata["note"].Should().BeNull();

        var appealNotif = res.Value.Items.Single(n => n.Type == "APPEAL_SUBMITTED");
        appealNotif.Metadata.Should().NotBeNull();
        appealNotif.Metadata!["appealId"].Should().Be(appealId.ToString());
        appealNotif.Metadata["entityId"].Should().Be(appealId.ToString());

        var ticketNotif = res.Value.Items.Single(n => n.Type == "GRADES_PUBLISHED");
        ticketNotif.Metadata.Should().NotBeNull();
        ticketNotif.Metadata!["ticketId"].Should().Be(ticketId.ToString());
        ticketNotif.Metadata["entityId"].Should().Be(ticketId.ToString());
    }

    // =========================================================================
    // 5. DevelopmentDataSeeder: ENT001..ENT503 blueprints have valid sections/slots summing to 10.00
    // =========================================================================

    [Fact(DisplayName = "R2-SEED-01: DevelopmentDataSeeder tạo đủ 2 phần + 5 slot (tổng 10.00đ) cho toàn bộ khung đề ENT001..ENT503 và đồng bộ MockStructurePrn231")]
    public async Task DevelopmentDataSeeder_SeedsValidEntOfficialBlueprintsWith10Points_AndIdempotentRerun()
    {
        await using var context = CreateDbContext(withOneWayLock: true);

        await DevelopmentDataSeeder.SeedAsync(context);
        // Chạy lại lần 2 kèm OneWayLockInterceptor để xác nhận 100% idempotent và không chạm khóa
        await DevelopmentDataSeeder.SeedAsync(context);

        var entCourseIds = new[]
        {
            DevelopmentDataSeeder.CourseEnt001Id,
            DevelopmentDataSeeder.CourseEnt104Id,
            DevelopmentDataSeeder.CourseEnt203Id,
            DevelopmentDataSeeder.CourseEnt303Id,
            DevelopmentDataSeeder.CourseEnt403Id,
            DevelopmentDataSeeder.CourseEnt503Id
        };

        var blueprintHandler = new GetActiveOfficialBlueprintQueryHandler(context);
        foreach (var entCourseId in entCourseIds)
        {
            var res = await blueprintHandler.Handle(
                new GetActiveOfficialBlueprintQuery(entCourseId, DevelopmentDataSeeder.AdminUserId, UserRole.Admin),
                CancellationToken.None);

            res.IsSuccess.Should().BeTrue(res.Error);
            res.Value.HasBlueprint.Should().BeTrue();
            res.Value.Blueprint.Should().NotBeNull();

            var bp = res.Value.Blueprint!;
            bp.Sections.Should().HaveCount(2, $"Khung đề chính thức môn {bp.CourseCode} phải có đủ 2 phần thay vì sections rỗng");
            bp.Sections.Sum(s => s.DurationMinutes).Should().Be(bp.DurationMinutes);

            var allSlots = bp.Sections.SelectMany(s => s.Slots).ToList();
            allSlots.Should().HaveCount(5);
            allSlots.Sum(sl => sl.MaxPoints).Should().Be(10.00m);
            allSlots.Select(sl => sl.GlobalOrderIndex).Should().Equal(1, 2, 3, 4, 5);
            bp.EasyCount.Should().Be(2);
            bp.MediumCount.Should().Be(2);
            bp.HardCount.Should().Be(1);
            bp.TotalQuestions.Should().Be(5);
        }

        var mockPrn = await context.ExamStructures.AsNoTracking()
            .SingleAsync(s => s.Id == DevelopmentDataSeeder.MockStructurePrn231Id);
        mockPrn.TotalQuestions.Should().Be(5);
        (mockPrn.EasyCount + mockPrn.MediumCount + mockPrn.HardCount).Should().Be(mockPrn.TotalQuestions);
    }
}
