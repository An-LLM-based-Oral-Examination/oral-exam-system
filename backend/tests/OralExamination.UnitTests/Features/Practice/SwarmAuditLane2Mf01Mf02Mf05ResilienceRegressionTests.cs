using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.ActivateInClassShift;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using OralExamination.UnitTests.Features.DeadLetterQueue;
using OralExamination.UnitTests.TestSupport;
using Xunit;
using DlqEntity = OralExamination.Domain.Entities.DeadLetterQueue;

namespace OralExamination.UnitTests.Features.Practice;

public sealed class SwarmAuditLane2Mf01Mf02Mf05ResilienceRegressionTests
{
    private static OralExamDbContext CreateDbContext(string? dbName = null)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"Lane2Reg_{Guid.NewGuid():N}")
            .Options;

        return new OralExamDbContext(options);
    }

    private static IConfiguration BuildConfig(Dictionary<string, string?> values)
        => new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private static byte[] CreateValidWebmBytes(int totalLength = 300)
    {
        var bytes = new byte[Math.Max(16, totalLength)];
        bytes[0] = 0x1A;
        bytes[1] = 0x45;
        bytes[2] = 0xDF;
        bytes[3] = 0xA3;
        for (int i = 4; i < bytes.Length; i++)
        {
            bytes[i] = (byte)((i * 29) & 0xFF);
        }

        return bytes;
    }

    // =========================================================================
    // 1. MF-01 Progressive luôn ép IsFullSession = true và PracticeMode = "full_session"
    // =========================================================================

    [Fact(DisplayName = "L2-01A: PracticeController ép IsFullSession=true và PracticeMode=full_session khi difficulty=progressive mà không khai báo per_question")]
    public async Task PracticeController_StartSession_ProgressiveWithIsFullSessionFalse_ForcesFullSessionCommand()
    {
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var capturedCommands = new List<StartPracticeSessionCommand>();

        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<StartPracticeSessionCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<StartPracticeSessionResponse>>, CancellationToken>((cmd, _) =>
                capturedCommands.Add((StartPracticeSessionCommand)cmd))
            .ReturnsAsync(Result<StartPracticeSessionResponse>.Success(
                new StartPracticeSessionResponse(Guid.NewGuid(), 60, new List<PracticeQuestionDto>())));

        var controller = new PracticeController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
                        new Claim(ClaimTypes.Role, "student")
                    ], "TestAuth"))
                }
            }
        };

        // Case 1: Bypass attempt (difficulty=progressive, isFullSession=false, practiceMode=null) -> coerced to full_session
        var coercedResult = await controller.StartSession(new StartPracticeSessionRequest(
            CourseId: courseId,
            Difficulty: "progressive",
            QuestionCount: 5,
            IsFullSession: false,
            PracticeMode: null));

        coercedResult.Should().BeOfType<OkObjectResult>();
        capturedCommands.Should().HaveCount(1);
        capturedCommands[0].IsFullSession.Should().BeTrue();
        capturedCommands[0].PracticeMode.Should().Be("full_session");

        // Case 2: Explicit practiceMode=per_question + progressive -> preserved so Validator/Handler reject with 400 VALIDATION
        await controller.StartSession(new StartPracticeSessionRequest(
            CourseId: courseId,
            Difficulty: "progressive",
            QuestionCount: 5,
            IsFullSession: false,
            PracticeMode: "per_question"));

        capturedCommands.Should().HaveCount(2);
        capturedCommands[1].IsFullSession.Should().BeFalse();
        capturedCommands[1].PracticeMode.Should().Be("per_question");
    }

    [Fact(DisplayName = "L2-01B: StartPracticeSessionCommandHandler luôn lưu PracticeMode=full_session cho progressive kể cả IsFullSession=false")]
    public async Task StartPracticeSessionHandler_ProgressiveWithIsFullSessionFalse_PersistsFullSessionMode()
    {
        await using var context = CreateDbContext();
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.l2prog@fpt.edu.vn", FullName = "SV Prog", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10m, IsActive = true };
        rubric.Criteria.Add(new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 });

        context.Courses.Add(course);
        context.Users.Add(student);
        context.Rubrics.Add(rubric);
        foreach (var diff in new[] { "easy", "medium", "hard" })
        {
            context.PracticeQuestions.Add(new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                RubricId = rubric.Id,
                Title = $"Q-{diff}",
                Content = $"Question {diff}",
                SampleAnswer = new string('A', 60),
                Difficulty = diff,
                BloomLevel = "Understand",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            });
        }

        await context.SaveChangesAsync();
        await StudentEnrollmentFixture.EnrollAsync(context, course.Id, student.Id);

        var handler = new StartPracticeSessionCommandHandler(context);
        var result = await handler.Handle(
            new StartPracticeSessionCommand(student.Id, course.Id, "progressive", 3, IsFullSession: false, PracticeMode: null),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        var saved = await context.PracticeSessions.AsNoTracking().SingleAsync(s => s.Id == result.Value!.SessionId);
        saved.PracticeMode.Should().Be("full_session");
    }

    // =========================================================================
    // 2. FollowUpPromptBuilder.ComputeEffectiveQuestionScore khóa sàn điểm gốc
    // =========================================================================

    [Fact(DisplayName = "L2-02: ComputeEffectiveQuestionScore không bao giờ trừ điểm gốc khi follow-up thấp hơn (cả có và không có rubric Details)")]
    public void ComputeEffectiveQuestionScore_WhenFollowUpScoreIsLowerThanMain_NeverPenalizesMainScore()
    {
        var c1Id = Guid.NewGuid();
        var c2Id = Guid.NewGuid();
        var c1 = new RubricCriterion { Id = c1Id, CriterionName = "C1", MaxScore = 5.0m };
        var c2 = new RubricCriterion { Id = c2Id, CriterionName = "C2", MaxScore = 5.0m };

        // Case A: With Details, lower follow-up must keep originalMainScore = 8.0m
        var mainWithDetails = new AiEvaluation
        {
            TotalScore = 8.0m,
            Details =
            [
                new AiEvaluationDetail { CriterionId = c1Id, Criterion = c1, Score = 4.0m },
                new AiEvaluationDetail { CriterionId = c2Id, Criterion = c2, Score = 4.0m }
            ]
        };
        var lowerFuWithDetails = new AiEvaluation
        {
            TotalScore = 3.0m,
            Details =
            [
                new AiEvaluationDetail { CriterionId = c1Id, Criterion = c1, Score = 1.5m },
                new AiEvaluationDetail { CriterionId = c2Id, Criterion = c2, Score = 1.5m }
            ]
        };

        FollowUpPromptBuilder.ComputeEffectiveQuestionScore(mainWithDetails, [lowerFuWithDetails])
            .Should().Be(8.0m);

        // Case B: Without Details, lower follow-up must keep originalMainScore = 8.0m
        var mainNoDetails = new AiEvaluation { TotalScore = 8.0m };
        var lowerFuNoDetails = new AiEvaluation { TotalScore = 4.0m };

        FollowUpPromptBuilder.ComputeEffectiveQuestionScore(mainNoDetails, [lowerFuNoDetails])
            .Should().Be(8.0m);

        // Case C: Higher follow-up without Details still improves score
        var higherFuNoDetails = new AiEvaluation { TotalScore = 9.0m };
        FollowUpPromptBuilder.ComputeEffectiveQuestionScore(new AiEvaluation { TotalScore = 6.0m }, [higherFuNoDetails])
            .Should().Be(9.0m);

        // Case D: Per-criterion improvement with Details merges best score per criterion
        var partialMain = new AiEvaluation
        {
            TotalScore = 6.0m,
            Details =
            [
                new AiEvaluationDetail { CriterionId = c1Id, Criterion = c1, Score = 2.0m },
                new AiEvaluationDetail { CriterionId = c2Id, Criterion = c2, Score = 4.0m }
            ]
        };
        var improvingFu = new AiEvaluation
        {
            TotalScore = 5.0m,
            Details = [new AiEvaluationDetail { CriterionId = c1Id, Criterion = c1, Score = 4.5m }]
        };
        FollowUpPromptBuilder.ComputeEffectiveQuestionScore(partialMain, [improvingFu])
            .Should().Be(8.5m);
    }

    // =========================================================================
    // 3. ResilientSpeechToTextService bảo toàn lỗi transient & SubmitMockExamAnswer duyệt đệ quy InnerException
    // =========================================================================

    [Fact(DisplayName = "L2-03A: ResilientSpeechToTextService ném HttpRequestException bảo toàn transient cause khi cả 2 STT provider lỗi tạm thời")]
    public async Task ResilientSpeechToTextService_WhenTransientFailuresOccur_PreservesHttpRequestException()
    {
        var configBoth = BuildConfig(new Dictionary<string, string?>
        {
            ["Cloudflare:AccountId"] = "cf-acc",
            ["Cloudflare:ApiToken"] = "cf-tok",
            ["Gemini:ApiKey"] = "gem-key"
        });

        var whisper503 = new CloudflareWhisperService(
            new HttpClient(new StubHttpHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)))),
            configBoth);
        var gemini503 = new GeminiSpeechToTextService(
            new HttpClient(new StubHttpHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)))),
            configBoth);
        var resilientBoth = new ResilientSpeechToTextService(whisper503, gemini503, null, configBoth);

        using var stream1 = new MemoryStream(CreateValidWebmBytes(64));
        var ex1 = await Assert.ThrowsAsync<HttpRequestException>(() =>
            resilientBoth.TranscribeDetailedAsync(stream1, "q1.webm", null, CancellationToken.None));
        ex1.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        ex1.InnerException.Should().BeOfType<HttpRequestException>();

        // Primary Whisper 503 + fallback Gemini missing key -> still throws HttpRequestException(503)
        var configWhisperOnly = BuildConfig(new Dictionary<string, string?>
        {
            ["Cloudflare:AccountId"] = "cf-acc",
            ["Cloudflare:ApiToken"] = "cf-tok"
        });
        var whisperOnly503 = new CloudflareWhisperService(
            new HttpClient(new StubHttpHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)))),
            configWhisperOnly);
        var geminiNoKey = new GeminiSpeechToTextService(new HttpClient(), configWhisperOnly);
        var resilientPartial = new ResilientSpeechToTextService(whisperOnly503, geminiNoKey, null, configWhisperOnly);

        using var stream2 = new MemoryStream(CreateValidWebmBytes(64));
        var ex2 = await Assert.ThrowsAsync<HttpRequestException>(() =>
            resilientPartial.TranscribeDetailedAsync(stream2, "q2.webm", null, CancellationToken.None));
        ex2.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
    }

    [Fact(DisplayName = "L2-03B: SubmitMockExamAnswer nhận diện lỗi STT transient bọc trong InnerException và chặn lỗi HTTP 400 không phải transient")]
    public async Task SubmitMockExamAnswerHandler_UnwrapsInnerExceptionForTransientSttOutage()
    {
        await using var context = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var q1Id = Guid.NewGuid();
        var q2Id = Guid.NewGuid();

        context.Courses.Add(new Course { Id = courseId, Code = "PRN231", Name = "PRN231", IsActive = true });
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            StartedAt = DateTime.UtcNow.AddMinutes(-5),
            ExpiresAt = DateTime.UtcNow.AddMinutes(25),
            Status = "in_progress"
        };
        session.Answers.Add(new MockExamAnswer { Id = Guid.NewGuid(), SessionId = session.Id, QuestionId = q1Id, OrderIndex = 1, Status = "pending" });
        session.Answers.Add(new MockExamAnswer { Id = Guid.NewGuid(), SessionId = session.Id, QuestionId = q2Id, OrderIndex = 2, Status = "pending" });
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        // 1. Wrapped transient 503 inside InvalidOperationException -> allowed DirectTranscript fallback
        var transientSttMock = new Mock<ISpeechToTextService>();
        transientSttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException(
                "Both STT failed",
                new HttpRequestException("Upstream 503", null, HttpStatusCode.ServiceUnavailable)));
        transientSttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

        var transientHandler = new SubmitMockExamAnswerCommandHandler(context, transientSttMock.Object);
        using var webm1 = new MemoryStream(CreateValidWebmBytes(320));
        var transientRes = await transientHandler.Handle(new SubmitMockExamAnswerCommand(
            session.Id, studentId, q1Id, webm1, "q1.webm", "audio/webm", 15,
            DirectTranscript: "Em trình bày mô hình Clean Architecture và CQRS"), CancellationToken.None);

        transientRes.IsSuccess.Should().BeTrue(transientRes.Error);
        transientRes.Value!.Transcript.Should().Contain("Clean Architecture");

        // 2. Wrapped non-transient HTTP 400 -> must NOT allow DirectTranscript fallback
        var badRequestSttMock = new Mock<ISpeechToTextService>();
        badRequestSttMock.Setup(s => s.TranscribeDetailedAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException(
                "Corrupt audio",
                new HttpRequestException("Upstream 400", null, HttpStatusCode.BadRequest)));
        badRequestSttMock.Setup(s => s.NormalizeTranscript(It.IsAny<string>())).Returns<string>(t => t);

        var badRequestHandler = new SubmitMockExamAnswerCommandHandler(context, badRequestSttMock.Object);
        using var webm2 = new MemoryStream(CreateValidWebmBytes(320));
        var badRequestRes = await badRequestHandler.Handle(new SubmitMockExamAnswerCommand(
            session.Id, studentId, q2Id, webm2, "q2.webm", "audio/webm", 15,
            DirectTranscript: "Văn bản không được chấp nhận khi STT lỗi 400"), CancellationToken.None);

        badRequestRes.IsSuccess.Should().BeFalse();
    }

    // =========================================================================
    // 4. OfficialExamDlqReplayWorker cô lập scope cho từng MockExamSession & ReplayDlqTask hỗ trợ abandoned MockExam
    // =========================================================================

    [Fact(DisplayName = "L2-04A: OfficialExamDlqReplayWorker tạo DI scope riêng cho từng MockExamSession để lỗi phiên 1 không ảnh hưởng phiên 2")]
    public async Task OfficialExamDlqReplayWorker_RecoverInterruptedMockExams_UsesSeparateScopePerSession()
    {
        var dbName = $"L2MockScopeIso_{Guid.NewGuid():N}";
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10m, IsActive = true };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Explain DI",
            SampleAnswer = new string('A', 60),
            Difficulty = "easy",
            BloomLevel = "Understand",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var session1 = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            CourseId = course.Id,
            Status = "submitted",
            StartedAt = DateTime.UtcNow.AddMinutes(-30),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-5),
            SubmittedAt = DateTime.UtcNow.AddMinutes(-10),
            TotalScore = null
        };
        session1.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session1.Id,
            QuestionId = question.Id,
            OrderIndex = 1,
            AnswerText = "POISON_SESSION_1",
            Status = "answered"
        });

        var session2 = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            CourseId = course.Id,
            Status = "submitted",
            StartedAt = DateTime.UtcNow.AddMinutes(-25),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-4),
            SubmittedAt = DateTime.UtcNow.AddMinutes(-9),
            TotalScore = null
        };
        session2.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session2.Id,
            QuestionId = question.Id,
            OrderIndex = 1,
            AnswerText = "HEALTHY_SESSION_2",
            Status = "answered"
        });

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.Is<AiGradingRequest>(r => r.Transcript.Contains("POISON_SESSION_1")), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("Transient 503 on session 1", null, HttpStatusCode.ServiceUnavailable));
        aiMock.Setup(a => a.GradeAnswerAsync(It.Is<AiGradingRequest>(r => r.Transcript.Contains("HEALTHY_SESSION_2")), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 8.0m,
                ConfidenceScore = 0.92m,
                Feedback = "Good",
                Details = [new GradingDetailDto { CriterionId = criterion.Id.ToString(), Score = 8.0m, Comment = "Good" }]
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(aiMock.Object);

        await using var provider = services.BuildServiceProvider();
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            db.Courses.Add(course);
            db.Rubrics.Add(rubric);
            db.RubricCriteria.Add(criterion);
            db.PracticeQuestions.Add(question);
            db.MockExamSessions.AddRange(session1, session2);
            await db.SaveChangesAsync();
        }

        var countingScopeFactory = new CountingServiceScopeFactory(provider.GetRequiredService<IServiceScopeFactory>());
        var worker = new OfficialExamDlqReplayWorker(countingScopeFactory, NullLogger<OfficialExamDlqReplayWorker>.Instance);

        await worker.RecoverInterruptedAsync(CancellationToken.None);

        countingScopeFactory.ScopeCount.Should().BeGreaterOrEqualTo(3, "1 outer scope + 2 isolated scopes for 2 mock sessions");

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var s1After = await verifyDb.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == session1.Id);
        var s2After = await verifyDb.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == session2.Id);
        s1After.Status.Should().Be("submitted");
        s2After.Status.Should().Be("graded");
        s2After.TotalScore.Should().Be(8.0m);
    }

    [Fact(DisplayName = "L2-04B: ReplayDlqTaskCommandHandler đưa DLQ MockExam đang abandoned về pending trước khi chấm lại thành công (dù SubmittedAt < 2 phút)")]
    public async Task ReplayDlqTaskCommandHandler_WhenAbandonedMockExamDlqWithin2Minutes_GradesAndResolvesSuccessfully()
    {
        await using var context = CreateDbContext();
        DlqTestActors.Seed(context);

        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10m, IsActive = true };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Explain Middleware",
            SampleAnswer = new string('B', 60),
            Difficulty = "medium",
            BloomLevel = "Understand",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var studentId = Guid.NewGuid();
        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = course.Id,
            Status = "submitted",
            StartedAt = DateTime.UtcNow.AddMinutes(-20),
            ExpiresAt = DateTime.UtcNow.AddMinutes(5),
            SubmittedAt = DateTime.UtcNow.AddSeconds(-30), // Within 2-minute StaleGradingClaimTimeout!
            TotalScore = null
        };
        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = question.Id,
            OrderIndex = 1,
            AnswerText = "Middleware handles HTTP pipeline sequentially.",
            Status = "answered"
        });
        var dlqEntry = new DlqEntity
        {
            Id = Guid.NewGuid(),
            TaskType = "MockExamGrading",
            FlowType = "MOCK_EXAM",
            ManagedByRole = "admin",
            CorrelationId = session.Id,
            PayloadJson = JsonSerializer.Serialize(new { SessionId = session.Id, StudentId = studentId }),
            ErrorMessage = "Repeated 429",
            RetryCount = 9,
            Status = "abandoned",
            CreatedAt = DateTime.UtcNow.AddMinutes(-15)
        };

        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(criterion);
        context.PracticeQuestions.Add(question);
        context.MockExamSessions.Add(session);
        context.DeadLetterQueues.Add(dlqEntry);
        await context.SaveChangesAsync();

        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 8.5m,
                ConfidenceScore = 0.93m,
                Feedback = "Rất tốt",
                Details = [new GradingDetailDto { CriterionId = criterion.Id.ToString(), Score = 8.5m, Comment = "Đầy đủ" }]
            });

        var handler = new ReplayDlqTaskCommandHandler(context, new Mock<IGradingQueueChannel>().Object, aiMock.Object);
        var result = await handler.Handle(new ReplayDlqTaskCommand(dlqEntry.Id, DlqTestActors.Admin, "admin"), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);

        var updatedSession = await context.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id);
        updatedSession.Status.Should().Be("graded");
        updatedSession.TotalScore.Should().Be(8.5m);

        var updatedDlq = await context.DeadLetterQueues.AsNoTracking().SingleAsync(d => d.Id == dlqEntry.Id);
        updatedDlq.Status.Should().Be("resolved");
        updatedDlq.RetryCount.Should().Be(0);
    }

    // =========================================================================
    // 5. GradingQueueWorker (không retry lỗi thiếu rubric + MF-05 usedRawIndices) & ActivateInClassShift chặn ca hết hạn
    // =========================================================================

    [Fact(DisplayName = "L2-05A: GradingQueueWorker bỏ qua Polly retry cho lỗi vĩnh viễn thiếu câu hỏi/rubric (chỉ chạy đúng 1 lần)")]
    public async Task GradingQueueWorker_WhenMissingRubric_DoesNotRetryThreeTimes()
    {
        var dbName = $"L2NoRetryRubric_{Guid.NewGuid():N}";
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.l2@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.l2@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1820", Name = "Class", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca test",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            Status = "IN_PROGRESS",
            TotpSecretKey = "test-secret"
        };
        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(), // Missing question & rubric!
            Transcript = "Trả lời câu hỏi thiếu rubric",
            Status = "SUBMITTED"
        };

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(new Mock<IAiGradingService>().Object);

        await using var provider = services.BuildServiceProvider();
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            db.Users.AddRange(lecturer, student);
            db.Courses.Add(course);
            db.Classes.Add(cls);
            db.InClassExamShifts.Add(shift);
            db.InClassExamSubmissions.Add(submission);
            await db.SaveChangesAsync();
        }

        var countingScopeFactory = new CountingServiceScopeFactory(provider.GetRequiredService<IServiceScopeFactory>());
        var countingProvider = new CountingServiceProvider(provider, countingScopeFactory);

        var config = BuildConfig(new Dictionary<string, string?> { ["GradingQueue:RetryDelayMilliseconds"] = "10" });
        var channel = new InMemoryTestGradingChannel();
        var worker = new GradingQueueWorker(
            channel,
            countingProvider,
            new Mock<IHubContext<PracticeHub, IPracticeClient>>().Object,
            NullLogger<GradingQueueWorker>.Instance,
            config);

        await worker.StartAsync(CancellationToken.None);
        await channel.EnqueueAsync(new GradingTask
        {
            AnswerId = submission.Id,
            InClassSubmissionId = submission.Id,
            SessionId = shift.Id,
            StudentId = student.Id,
            QuestionId = submission.QuestionId,
            AnswerText = submission.Transcript
        });
        channel.Complete();
        if (worker.ExecuteTask is not null)
        {
            await worker.ExecuteTask.WaitAsync(TimeSpan.FromSeconds(5));
        }
        await worker.StopAsync(CancellationToken.None);

        // 1 claimScope + 1 gradingScope (fails immediately without 3 retries!) + 1 errorScope (writes DLQ) = 3
        countingScopeFactory.ScopeCount.Should().Be(3, "lỗi thiếu rubric vĩnh viễn không được Polly retry 3 lần");

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        (await verifyDb.DeadLetterQueues.CountAsync(d => d.CorrelationId == submission.Id)).Should().Be(1);
    }

    [Fact(DisplayName = "L2-05B: GradingQueueWorker MF-05 dùng usedRawIndices 2 pha, không ghép trùng cùng 1 rawDetail cho 2 tiêu chí")]
    public async Task GradingQueueWorker_Mf05CriteriaMatching_UsesUsedRawIndicesWithoutDoubleMatching()
    {
        var dbName = $"L2Mf05Crit_{Guid.NewGuid():N}";
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.crit@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.crit@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1821", Name = "Class", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10m, IsActive = true };
        var c1 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Kiến trúc", MaxScore = 5.0m, Weight = 0.5m, OrderIndex = 1 };
        var c2 = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Ví dụ thực tế", MaxScore = 5.0m, Weight = 0.5m, OrderIndex = 2 };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Q1",
            Content = "Explain CQRS",
            SampleAnswer = new string('C', 60),
            Difficulty = "medium",
            BloomLevel = "Understand",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca tiêu chí",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            Status = "IN_PROGRESS",
            TotpSecretKey = "test-secret"
        };
        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            Transcript = "CQRS tách đọc và ghi, ví dụ hệ thống đặt vé.",
            Status = "SUBMITTED"
        };

        // LLM trả về chỉ 1 detail cho C2 ở vị trí 0 (không trả detail cho C1)
        var aiMock = new Mock<IAiGradingService>();
        aiMock.Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 6.0m,
                ConfidenceScore = 0.90m,
                Feedback = "Đủ ví dụ, thiếu phần kiến trúc",
                Details = [new GradingDetailDto { CriterionId = c2.Id.ToString(), Score = 4.0m, Comment = "Ví dụ thực tế xuất sắc" }]
            });

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(aiMock.Object);

        await using var provider = services.BuildServiceProvider();
        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            db.Users.AddRange(lecturer, student);
            db.Courses.Add(course);
            db.Classes.Add(cls);
            db.Rubrics.Add(rubric);
            db.RubricCriteria.AddRange(c1, c2);
            db.PracticeQuestions.Add(question);
            db.InClassExamShifts.Add(shift);
            db.InClassExamSubmissions.Add(submission);
            await db.SaveChangesAsync();
        }

        var channel = new InMemoryTestGradingChannel();
        var worker = new GradingQueueWorker(
            channel,
            provider,
            new Mock<IHubContext<PracticeHub, IPracticeClient>>().Object,
            NullLogger<GradingQueueWorker>.Instance);

        await worker.StartAsync(CancellationToken.None);
        await channel.EnqueueAsync(new GradingTask
        {
            AnswerId = submission.Id,
            InClassSubmissionId = submission.Id,
            SessionId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            AnswerText = submission.Transcript
        });
        channel.Complete();
        if (worker.ExecuteTask is not null)
        {
            await worker.ExecuteTask.WaitAsync(TimeSpan.FromSeconds(5));
        }
        await worker.StopAsync(CancellationToken.None);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var eval = await verifyDb.AiEvaluations
            .AsNoTracking()
            .Include(e => e.Details)
            .SingleAsync(e => e.InClassSubmissionId == submission.Id);

        var c1Detail = eval.Details.Single(d => d.CriterionId == c1.Id);
        var c2Detail = eval.Details.Single(d => d.CriterionId == c2.Id);
        c2Detail.Score.Should().Be(4.0m);
        c2Detail.Comment.Should().Be("Ví dụ thực tế xuất sắc");
        c1Detail.Score.Should().Be(3.0m, "C1 không được ghép trùng rawDetails[0] của C2 mà phải phân bổ tỷ lệ từ tổng 6.0 * (5/10)");
        c1Detail.Comment.Should().NotBe("Ví dụ thực tế xuất sắc");
        eval.TotalScore.Should().Be(7.0m);
    }

    [Fact(DisplayName = "L2-05C: ActivateInClassShiftCommandHandler chặn mở ca khi shift.EndTime <= DateTime.UtcNow")]
    public async Task ActivateInClassShiftCommandHandler_WhenShiftEndTimePassed_ReturnsShiftNotActivatable()
    {
        await using var context = CreateDbContext();
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.exp@fpt.edu.vn", FullName = "GV", Role = UserRole.Lecturer, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1822", Name = "Class", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var expiredShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đã hết giờ",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            Status = "SCHEDULED",
            TotpSecretKey = "secret"
        };

        context.Users.Add(lecturer);
        context.Courses.Add(course);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(expiredShift);
        await context.SaveChangesAsync();

        var result = await new ActivateInClassShiftCommandHandler(context)
            .Handle(new ActivateInClassShiftCommand(lecturer.Id, expiredShift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.ShiftNotActivatable);

        var reloaded = await context.InClassExamShifts.AsNoTracking().SingleAsync(s => s.Id == expiredShift.Id);
        reloaded.Status.Should().Be("SCHEDULED");
    }

    // =========================================================================
    // 6. Gemini STT default model + body timeout, Gemini Grading 400 API_KEY_INVALID rotation, TTS 401/403 break + timeout
    // =========================================================================

    [Fact(DisplayName = "L2-06A: GeminiSpeechToTextService dùng mặc định GA gemini-3.5-transcribe qua /v1beta/interactions (không gọi 404 :generateContent) và truyền timeoutCts.Token khi đọc response body")]
    public async Task GeminiSpeechToTextService_Skips404DefaultModel_AndPassesTimeoutTokenToBodyRead()
    {
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "gemini-stt-key"
        });

        string? requestedUrl = null;
        string? requestBody = null;
        bool bodyReadReceivedCancellableToken = false;

        var handler = new StubHttpHandler(async (req, ct) =>
        {
            requestedUrl = req.RequestUri!.ToString();
            requestBody = await req.Content!.ReadAsStringAsync(ct);
            var payload = "{\"steps\":[{\"type\":\"model_output\",\"content\":[{\"type\":\"text\",\"text\":\"Clean Architecture và MediatR\"}]}]}";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new TokenCapturingHttpContent(payload, readCt => bodyReadReceivedCancellableToken = readCt.CanBeCanceled)
            };
        });

        var service = new GeminiSpeechToTextService(new HttpClient(handler), config);
        using var stream = new MemoryStream(CreateValidWebmBytes(64));

        var result = await service.TranscribeDetailedAsync(stream, "answer.webm", null, CancellationToken.None);

        requestedUrl.Should().Be(GeminiSpeechToTextService.InteractionsApiUrl);
        requestedUrl.Should().NotContain("gemini-3.5-transcribe:generateContent");
        requestBody.Should().Contain("\"model\":\"gemini-3.5-transcribe\"");
        requestBody.Should().Contain("\"custom_vocabulary\"");
        bodyReadReceivedCancellableToken.Should().BeTrue("ReadAsStringAsync phải nhận timeoutCts.Token thay vì CancellationToken.None của caller");
        result.Text.Should().Contain("Clean Architecture");
    }

    [Fact(DisplayName = "L2-06B: GeminiAiGradingService xoay key ngay khi gặp 400 API_KEY_INVALID thay vì thử hết toàn bộ model")]
    public async Task GeminiAiGradingService_On400ApiKeyInvalid_RotatesImmediatelyToNextKey()
    {
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "bad-key-1",
            ["Gemini:ApiKeys"] = "bad-key-1",
            ["Gemini:FallbackApiKey"] = "good-key-2"
        });

        var callsByKey = new Dictionary<string, int>(StringComparer.Ordinal);
        var handler = new StubHttpHandler((req, _) =>
        {
            var key = req.Headers.GetValues("x-goog-api-key").Single();
            callsByKey[key] = callsByKey.GetValueOrDefault(key) + 1;

            if (key == "bad-key-1")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent(
                        "{\"error\":{\"code\":400,\"message\":\"API key not valid.\",\"status\":\"INVALID_ARGUMENT\",\"details\":[{\"reason\":\"API_KEY_INVALID\"}]}}",
                        Encoding.UTF8,
                        "application/json")
                });
            }

            var okJson = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"Score\\\":8.0,\\\"ConfidenceScore\\\":0.95,\\\"IsSuspicious\\\":false,\\\"Feedback\\\":\\\"Tốt\\\",\\\"CotTrace\\\":\\\"ok\\\",\\\"Details\\\":[{\\\"CriterionId\\\":\\\"c1\\\",\\\"Score\\\":8.0,\\\"Comment\\\":\\\"ok\\\"}]}\"}]}}]}";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(okJson, Encoding.UTF8, "application/json")
            });
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), config, NullLogger<GeminiAiGradingService>.Instance);
        var result = await service.GradeAnswerAsync(new AiGradingRequest
        {
            QuestionContent = "Explain CQRS",
            SampleAnswer = "CQRS separates read and write responsibilities cleanly across commands and queries.",
            Transcript = "CQRS tách riêng lệnh ghi Command và truy vấn đọc Query trong tầng Application.",
            Criteria = [new AiGradingCriterion { Id = "c1", Name = "Core", MaxScore = 10m, Weight = 1m }],
            ThrowOnTransientFailure = true
        }, CancellationToken.None);

        result.Score.Should().Be(8.0m);
        callsByKey["bad-key-1"].Should().Be(1, "400 API_KEY_INVALID phải xoay key ngay sau lần gọi đầu tiên, không thử tiếp 3 model còn lại");
        callsByKey["good-key-2"].Should().Be(1);
    }

    [Fact(DisplayName = "L2-06C: ResilientTextToSpeechService dừng vòng model ngay khi gặp 401/403 để xoay key và gắn defensive timeout token")]
    public async Task ResilientTextToSpeechService_On403BreaksModelLoopImmediately_AndWiresDefensiveTimeoutToken()
    {
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Speech:OfficialTtsOnly"] = "true",
            ["Gemini:ApiKey"] = "revoked-key",
            ["Gemini:ApiKeys"] = "revoked-key",
            ["Gemini:FallbackApiKey"] = "active-key"
        });

        var callsByKey = new Dictionary<string, int>(StringComparer.Ordinal);
        bool geminiSawCancellableToken = false;
        var wavBase64 = Convert.ToBase64String(Encoding.ASCII.GetBytes("RIFF0000WAVE"));

        var geminiHandler = new StubHttpHandler((req, ct) =>
        {
            geminiSawCancellableToken = ct.CanBeCanceled;
            var key = req.Headers.GetValues("x-goog-api-key").Single();
            callsByKey[key] = callsByKey.GetValueOrDefault(key) + 1;

            if (key == "revoked-key")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Forbidden)
                {
                    Content = new StringContent("{\"error\":{\"code\":403,\"message\":\"Forbidden\"}}", Encoding.UTF8, "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    $"{{\"candidates\":[{{\"content\":{{\"parts\":[{{\"inlineData\":{{\"data\":\"{wavBase64}\",\"mimeType\":\"audio/wav\"}}}}]}}}}]}}",
                    Encoding.UTF8,
                    "application/json")
            });
        });

        var geminiTts = new ResilientTextToSpeechService(
            new HttpClient(geminiHandler),
            config,
            null,
            (_, _, _, _) => throw new InvalidOperationException("Edge must not run in OfficialTtsOnly"));

        var res = await geminiTts.SynthesizeSpeechAsync("Kiểm thử xoay key 403 TTS", cancellationToken: CancellationToken.None);

        res.Provider.Should().Be("GeminiAudioTts");
        callsByKey["revoked-key"].Should().Be(1, "403 Forbidden phải break vòng model và xoay sang key kế tiếp ngay lập tức");
        callsByKey["active-key"].Should().Be(1);
        geminiSawCancellableToken.Should().BeTrue("Gemini Audio TTS phải truyền defensive timeoutCts.Token");

        // Verify Google Translate TTS chunk loop also passes cancellable aggregate timeout token
        var googleConfig = BuildConfig(new Dictionary<string, string?>
        {
            ["Speech:DisableEdgePrimary"] = "true",
            ["Speech:OfficialTtsOnly"] = "false"
        });
        bool googleSawCancellableToken = false;
        var googleHandler = new StubHttpHandler((_, ct) =>
        {
            googleSawCancellableToken = ct.CanBeCanceled;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent([0x49, 0x44, 0x33, 0x03, 0x00, 0x01])
            });
        });

        var googleTts = new ResilientTextToSpeechService(
            new HttpClient(googleHandler),
            googleConfig,
            null,
            (_, _, _, _) => throw new InvalidOperationException("Edge disabled"));

        var googleRes = await googleTts.SynthesizeSpeechAsync(
            "Kiểm thử Google Translate TTS defensive timeout",
            ResilientTextToSpeechService.DefaultFemaleVoice,
            1.0,
            CancellationToken.None);

        googleRes.Provider.Should().Be("GoogleNeuralTranslateTts");
        googleSawCancellableToken.Should().BeTrue("Google Translate TTS phải truyền aggregate totalTimeoutCts.Token");
    }

    // =========================================================================
    // Test Doubles
    // =========================================================================

    private sealed class StubHttpHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> responder)
        : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => responder(request, cancellationToken);
    }

    private sealed class TokenCapturingHttpContent : HttpContent
    {
        private readonly byte[] _bytes;
        private readonly Action<CancellationToken> _onRead;

        public TokenCapturingHttpContent(string payload, Action<CancellationToken> onRead)
        {
            _bytes = Encoding.UTF8.GetBytes(payload);
            _onRead = onRead;
            Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
            => stream.WriteAsync(_bytes, 0, _bytes.Length);

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken cancellationToken)
        {
            _onRead(cancellationToken);
            return stream.WriteAsync(_bytes, 0, _bytes.Length, cancellationToken);
        }

        protected override Task<Stream> CreateContentReadStreamAsync(CancellationToken cancellationToken)
        {
            _onRead(cancellationToken);
            return Task.FromResult<Stream>(new MemoryStream(_bytes, writable: false));
        }

        protected override bool TryComputeLength(out long length)
        {
            length = _bytes.Length;
            return true;
        }
    }

    private sealed class CountingServiceScopeFactory(IServiceScopeFactory inner) : IServiceScopeFactory
    {
        private int _scopeCount;
        public int ScopeCount => Volatile.Read(ref _scopeCount);

        public IServiceScope CreateScope()
        {
            Interlocked.Increment(ref _scopeCount);
            return inner.CreateScope();
        }
    }

    private sealed class CountingServiceProvider(IServiceProvider inner, CountingServiceScopeFactory scopeFactory) : IServiceProvider
    {
        public object? GetService(Type serviceType)
            => serviceType == typeof(IServiceScopeFactory)
                ? scopeFactory
                : inner.GetService(serviceType);
    }

    private sealed class InMemoryTestGradingChannel : IGradingQueueChannel
    {
        private readonly Channel<GradingTask> _channel = Channel.CreateUnbounded<GradingTask>();

        public int Count => _channel.Reader.Count;
        public int Capacity => 1000;

        public ValueTask EnqueueAsync(GradingTask task, CancellationToken cancellationToken = default)
            => _channel.Writer.WriteAsync(task, cancellationToken);

        public void Complete() => _channel.Writer.TryComplete();

        public async IAsyncEnumerable<GradingTask> ReadAllAsync([EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await foreach (var item in _channel.Reader.ReadAllAsync(cancellationToken))
            {
                yield return item;
            }
        }
    }
}
