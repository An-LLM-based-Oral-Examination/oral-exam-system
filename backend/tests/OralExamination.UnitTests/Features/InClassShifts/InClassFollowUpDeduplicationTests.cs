using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetNextInClassFollowUp;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Channels;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.InClassShifts;

public sealed class InClassFollowUpDeduplicationTests
{
    private static ServiceProvider CreateInMemoryProvider(
        string dbName,
        IAiGradingService aiGradingService,
        IInClassGradingCompletionTracker tracker)
    {
        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(aiGradingService);
        services.AddSingleton(tracker);
        return services.BuildServiceProvider();
    }

    private static async Task<(User Lecturer, User Student, Course Course, Class Cls, PracticeQuestion Question, InClassExamShift Shift, InClassShiftParticipant Participant)>
        SeedShiftAsync(IServiceProvider provider, int maxFollowUpQuestions = 2)
    {
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv-dedup@fpt.edu.vn", FullName = "GV Dedup", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv-dedup@fpt.edu.vn", FullName = "SV Dedup", StudentCode = "SE181001", Role = UserRole.Student, IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Building Cross-Platform Back-End Application With .NET", IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1820", Name = "PRN231 - SE1820", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric PRN231", TotalMaxScore = 10m, IsActive = true };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Hiểu bản chất", Description = "Giải thích rõ", MaxScore = 10m, Weight = 1m, OrderIndex = 1 };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Dependency Injection trong ASP.NET Core",
            Content = "Giải thích cơ chế Dependency Injection và vòng đời dịch vụ trong ASP.NET Core.",
            SampleAnswer = "Dependency Injection đảo ngược kiểm soát khởi tạo phụ thuộc với 3 vòng đời Transient, Scoped và Singleton.",
            Difficulty = "medium",
            ApprovalStatus = "APPROVED",
            IsActive = true
        };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi chống gọi đôi LLM",
            TotpSecretKey = "DEDUP_SECRET",
            Status = "IN_PROGRESS",
            HasFollowUp = maxFollowUpQuestions > 0,
            MaxFollowUpQuestions = maxFollowUpQuestions,
            TotalQuestionsPerStudent = 1,
            ExamDurationMinutes = 20,
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30)
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = question.Id,
            AssignedQuestionIdsJson = JsonSerializer.Serialize(new[] { question.Id }),
            Status = "IN_PROGRESS",
            JoinedAt = DateTime.UtcNow.AddMinutes(-2)
        };

        using var scope = provider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        db.Users.AddRange(lecturer, student);
        db.Courses.Add(course);
        db.Classes.Add(cls);
        db.Rubrics.Add(rubric);
        db.RubricCriteria.Add(criterion);
        db.PracticeQuestions.Add(question);
        db.InClassExamShifts.Add(shift);
        db.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            StudentId = student.Id,
            Status = "enrolled",
            EnrolledAt = DateTime.UtcNow.AddDays(-1)
        });
        db.InClassShiftParticipants.Add(participant);
        await db.SaveChangesAsync();

        return (lecturer, student, course, cls, question, shift, participant);
    }

    [Fact(DisplayName = "MF05-DEDUP-01: Khi submit-answer và next-followup chạy song song, chỉ gọi LLM đúng 1 lần qua GradingQueueWorker, tái sử dụng FollowUpPrompt và không trùng AiEvaluations")]
    public async Task SubmitAndNextFollowUpConcurrently_CallsLlmExactlyOnce_ReusesWorkerPrompt_AndCreatesSingleEvaluation()
    {
        var dbName = Guid.NewGuid().ToString();
        var tracker = new InClassGradingCompletionTracker();
        var workerStartedGrading = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseWorkerGrading = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var llmCallCount = 0;
        const string workerFollowUpPrompt = "Vì sao không nên inject dịch vụ Scoped trực tiếp vào Singleton trong ASP.NET Core?";

        var aiMock = new Mock<IAiGradingService>();
        aiMock
            .Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Returns(async (AiGradingRequest _, CancellationToken ct) =>
            {
                Interlocked.Increment(ref llmCallCount);
                workerStartedGrading.TrySetResult();
                await releaseWorkerGrading.Task.WaitAsync(ct);
                return new AiGradingResult
                {
                    Score = 6.5m,
                    ConfidenceScore = 0.91m,
                    Feedback = "Nắm được cơ bản DI nhưng chưa giải thích captive dependency.",
                    FollowUpPrompt = workerFollowUpPrompt
                };
            });

        using var provider = CreateInMemoryProvider(dbName, aiMock.Object, tracker);
        var (_, student, _, _, question, shift, _) = await SeedShiftAsync(provider, maxFollowUpQuestions: 2);

        var channel = new BoundedGradingQueueChannel(NullLogger<BoundedGradingQueueChannel>.Instance, tracker);
        var worker = new GradingQueueWorker(
            channel,
            provider,
            new Mock<IHubContext<PracticeHub, IPracticeClient>>().Object,
            NullLogger<GradingQueueWorker>.Instance,
            configuration: null,
            inClassHubContext: null,
            inClassGradingTracker: tracker);

        await worker.StartAsync(CancellationToken.None);

        Guid submissionId;
        using (var submitScope = provider.CreateScope())
        {
            var submitDb = submitScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
                submitDb,
                channel,
                new SubmitInClassShiftAnswerCommandValidator());
            var submitRes = await submitHandler.Handle(
                new SubmitInClassShiftAnswerCommand(
                    student.Id,
                    shift.Id,
                    question.Id,
                    "Dependency Injection giúp tách rời phụ thuộc giữa các lớp thông qua interface và DI container.",
                    IsFollowUp: false,
                    ParentSubmissionId: null,
                    FollowUpIndex: 0),
                CancellationToken.None);

            submitRes.IsSuccess.Should().BeTrue();
            submissionId = submitRes.Value.SubmissionId;
        }

        // Chờ worker bắt đầu chấm bài nộp trong khi bài vẫn đang SUBMITTED
        await workerStartedGrading.Task.WaitAsync(TimeSpan.FromSeconds(5));
        tracker.IsPending(submissionId).Should().BeTrue();

        // Gọi next-followup ngay trong lúc worker đang gọi LLM (~50ms sau submit trong thực tế)
        var followUpTask = Task.Run(async () =>
        {
            using var fuScope = provider.CreateScope();
            var fuDb = fuScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var fuHandler = new GetNextInClassFollowUpQueryHandler(
                fuDb,
                aiMock.Object,
                NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
                tracker);
            return await fuHandler.Handle(
                new GetNextInClassFollowUpQuery(student.Id, shift.Id, submissionId),
                CancellationToken.None);
        });

        // Cho handler vào trạng thái chờ ngắn — tuyệt đối không được gọi LLM lần 2 trong lúc worker đang chạy
        await Task.Delay(120);
        followUpTask.IsCompleted.Should().BeFalse("next-followup phải chờ worker thay vì gọi LLM song song");
        Volatile.Read(ref llmCallCount).Should().Be(1);

        // Nhả worker hoàn tất chấm
        releaseWorkerGrading.TrySetResult();

        var followUpResult = await followUpTask.WaitAsync(TimeSpan.FromSeconds(5));
        await worker.StopAsync(CancellationToken.None);

        followUpResult.IsSuccess.Should().BeTrue();
        followUpResult.Value.HasMoreFollowUp.Should().BeTrue();
        followUpResult.Value.FollowUpIndex.Should().Be(1);
        followUpResult.Value.FollowUpPrompt.Should().Be(workerFollowUpPrompt);
        Volatile.Read(ref llmCallCount).Should().Be(1, "chỉ được phép gọi LLM đúng 1 lần cho cùng một bài nộp");

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var savedSub = await verifyDb.InClassExamSubmissions.AsNoTracking().SingleAsync(s => s.Id == submissionId);
        savedSub.Status.Should().Be("AI_GRADED");
        savedSub.AiScore.Should().Be(6.5m);
        savedSub.FollowUpPrompt.Should().Be(workerFollowUpPrompt);

        var evalCount = await verifyDb.AiEvaluations.AsNoTracking().CountAsync(e => e.InClassSubmissionId == submissionId);
        evalCount.Should().Be(1, "tuyệt đối không tạo trùng bản ghi AiEvaluations");
    }

    [Fact(DisplayName = "MF05-DEDUP-02: Khi worker chấm điểm ngoài ngưỡng cần follow-up (FollowUpPrompt = null) và nâng participant lên GRADED, next-followup trả HasMoreFollowUp = false (không 409, không gọi LLM lần 2)")]
    public async Task SubmitAndNextFollowUp_WhenWorkerScoresOutsideFollowUpThreshold_ReturnsNoFollowUpWithoutConflictOrSecondLlmCall()
    {
        var dbName = Guid.NewGuid().ToString();
        var tracker = new InClassGradingCompletionTracker();
        var workerStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseWorker = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var llmCallCount = 0;

        var aiMock = new Mock<IAiGradingService>();
        aiMock
            .Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .Returns(async (AiGradingRequest _, CancellationToken ct) =>
            {
                Interlocked.Increment(ref llmCallCount);
                workerStarted.TrySetResult();
                await releaseWorker.Task.WaitAsync(ct);
                return new AiGradingResult
                {
                    Score = 9.5m,
                    ConfidenceScore = 0.96m,
                    Feedback = "Câu trả lời đầy đủ, chính xác hoàn toàn.",
                    FollowUpPrompt = null
                };
            });

        using var provider = CreateInMemoryProvider(dbName, aiMock.Object, tracker);
        var (_, student, _, _, question, shift, participant) = await SeedShiftAsync(provider, maxFollowUpQuestions: 2);

        var channel = new BoundedGradingQueueChannel(NullLogger<BoundedGradingQueueChannel>.Instance, tracker);
        var worker = new GradingQueueWorker(
            channel,
            provider,
            new Mock<IHubContext<PracticeHub, IPracticeClient>>().Object,
            NullLogger<GradingQueueWorker>.Instance,
            configuration: null,
            inClassHubContext: null,
            inClassGradingTracker: tracker);

        await worker.StartAsync(CancellationToken.None);

        Guid submissionId;
        using (var submitScope = provider.CreateScope())
        {
            var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
                submitScope.ServiceProvider.GetRequiredService<IApplicationDbContext>(),
                channel,
                new SubmitInClassShiftAnswerCommandValidator());
            var submitRes = await submitHandler.Handle(
                new SubmitInClassShiftAnswerCommand(
                    student.Id,
                    shift.Id,
                    question.Id,
                    "Giải thích trọn vẹn Transient, Scoped, Singleton và captive dependency.",
                    false,
                    null,
                    0),
                CancellationToken.None);
            submitRes.IsSuccess.Should().BeTrue();
            submissionId = submitRes.Value.SubmissionId;
        }

        await workerStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));

        var followUpTask = Task.Run(async () =>
        {
            using var fuScope = provider.CreateScope();
            var fuHandler = new GetNextInClassFollowUpQueryHandler(
                fuScope.ServiceProvider.GetRequiredService<IApplicationDbContext>(),
                aiMock.Object,
                NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
                tracker);
            return await fuHandler.Handle(
                new GetNextInClassFollowUpQuery(student.Id, shift.Id, submissionId),
                CancellationToken.None);
        });

        await Task.Delay(80);
        releaseWorker.TrySetResult();

        var followUpResult = await followUpTask.WaitAsync(TimeSpan.FromSeconds(5));
        await worker.StopAsync(CancellationToken.None);

        followUpResult.IsSuccess.Should().BeTrue("không được trả 409 CONFLICT khi worker vừa nâng participant sang GRADED vì không có câu phụ");
        followUpResult.Value.HasMoreFollowUp.Should().BeFalse();
        followUpResult.Value.FollowUpPrompt.Should().BeNull();
        Volatile.Read(ref llmCallCount).Should().Be(1);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var updatedParticipant = await verifyDb.InClassShiftParticipants.AsNoTracking().SingleAsync(p => p.Id == participant.Id);
        updatedParticipant.Status.Should().Be("GRADED");
    }

    [Fact(DisplayName = "MF05-DEDUP-03: Khi chờ worker quá hạn timeout (TimedOut), next-followup trả HasMoreFollowUp = false an toàn và không gọi LLM song song")]
    public async Task GetNextInClassFollowUp_WhenWorkerWaitTimesOut_DegradesSafelyWithoutCallingLlm()
    {
        var dbName = Guid.NewGuid().ToString();
        var trackerMock = new Mock<IInClassGradingCompletionTracker>();
        trackerMock
            .Setup(t => t.WaitForSettledAsync(It.IsAny<Guid>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(InClassGradingWaitOutcome.TimedOut);

        var aiMock = new Mock<IAiGradingService>(MockBehavior.Strict);

        using var provider = CreateInMemoryProvider(dbName, aiMock.Object, trackerMock.Object);
        var (_, student, _, _, question, shift, _) = await SeedShiftAsync(provider, maxFollowUpQuestions: 2);

        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            Transcript = "Sinh viên đã nộp câu trả lời chính.",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow
        };

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            db.InClassExamSubmissions.Add(submission);
            await db.SaveChangesAsync();
        }

        using var queryScope = provider.CreateScope();
        var handler = new GetNextInClassFollowUpQueryHandler(
            queryScope.ServiceProvider.GetRequiredService<IApplicationDbContext>(),
            aiMock.Object,
            NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
            trackerMock.Object);

        var result = await handler.Handle(
            new GetNextInClassFollowUpQuery(student.Id, shift.Id, submission.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.HasMoreFollowUp.Should().BeFalse();
        result.Value.FollowUpPrompt.Should().BeNull();
        aiMock.Verify(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact(DisplayName = "MF05-DEDUP-04: Khi worker đã rời bài nhưng chưa lưu được evaluation (fallback) và khi chạm trần MaxFollowUpQuestions (0 LLM calls)")]
    public async Task GetNextInClassFollowUp_HandlesFallbackWhenNotGraded_AndStopsAtMaxFollowUpCap()
    {
        var dbName = Guid.NewGuid().ToString();
        var tracker = new InClassGradingCompletionTracker();
        const string fallbackPrompt = "Trong ASP.NET Core, khi nào cần dùng IServiceScopeFactory để tạo scope thủ công?";

        var aiMock = new Mock<IAiGradingService>();
        aiMock
            .Setup(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult
            {
                Score = 6.0m,
                FollowUpPrompt = fallbackPrompt
            });

        using var provider = CreateInMemoryProvider(dbName, aiMock.Object, tracker);
        var (_, student, _, _, question, shift, _) = await SeedShiftAsync(provider, maxFollowUpQuestions: 1);

        var ungradedMain = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            Transcript = "DI giúp dễ test và giảm coupling.",
            Status = "SUBMITTED",
            FollowUpIndex = 0,
            SubmittedAt = DateTime.UtcNow
        };
        var cappedFollowUp = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            IsFollowUp = true,
            ParentSubmissionId = ungradedMain.Id,
            FollowUpIndex = 1,
            Transcript = "Dùng IServiceScopeFactory trong BackgroundService.",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow
        };

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            db.InClassExamSubmissions.AddRange(ungradedMain, cappedFollowUp);
            await db.SaveChangesAsync();
        }

        using var queryScope = provider.CreateScope();
        var handler = new GetNextInClassFollowUpQueryHandler(
            queryScope.ServiceProvider.GetRequiredService<IApplicationDbContext>(),
            aiMock.Object,
            NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
            tracker);

        // 1. Bài không nằm trong tracker (worker đã fail/rời bài) và vẫn SUBMITTED -> fallback gọi LLM sinh câu phụ 1 lần
        var fallbackRes = await handler.Handle(
            new GetNextInClassFollowUpQuery(student.Id, shift.Id, ungradedMain.Id),
            CancellationToken.None);
        fallbackRes.IsSuccess.Should().BeTrue();
        fallbackRes.Value.HasMoreFollowUp.Should().BeTrue();
        fallbackRes.Value.FollowUpPrompt.Should().Be(fallbackPrompt);
        aiMock.Verify(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Once);

        // 2. Chạm trần FollowUpIndex == MaxFollowUpQuestions (1 == 1) -> dừng ngay, không gọi thêm LLM
        var cappedRes = await handler.Handle(
            new GetNextInClassFollowUpQuery(student.Id, shift.Id, cappedFollowUp.Id),
            CancellationToken.None);
        cappedRes.IsSuccess.Should().BeTrue();
        cappedRes.Value.HasMoreFollowUp.Should().BeFalse();
        cappedRes.Value.FollowUpPrompt.Should().BeNull();
        aiMock.Verify(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "MF05-DTO-05: GetInClassShiftByIdQueryHandler trả đủ CourseCode và CourseName cho FE vocabularyHint & TTS")]
    public async Task GetInClassShiftById_ReturnsCourseCodeAndCourseName()
    {
        var dbName = Guid.NewGuid().ToString();
        var tracker = new InClassGradingCompletionTracker();
        using var provider = CreateInMemoryProvider(dbName, new Mock<IAiGradingService>().Object, tracker);
        var (_, student, course, _, _, shift, _) = await SeedShiftAsync(provider, maxFollowUpQuestions: 2);

        using var scope = provider.CreateScope();
        var handler = new GetInClassShiftByIdQueryHandler(scope.ServiceProvider.GetRequiredService<IApplicationDbContext>());
        var result = await handler.Handle(
            new GetInClassShiftByIdQuery(student.Id, shift.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.CourseCode.Should().Be(course.Code);
        result.Value.CourseName.Should().Be(course.Name);
    }

    [Fact(DisplayName = "MF05-DEDUP-06: Khi worker chấm xong câu chính cuối & nâng participant lên GRADED (FinishedAt == null) TRƯỚC khi next-followup tới, trả HasMoreFollowUp = false (không 409, 0 LLM calls); vẫn chặn 409 nếu FinishedAt != null")]
    public async Task GetNextInClassFollowUp_WhenWorkerAlreadyPromotedParticipantToGradedBeforeRequest_ReturnsNoFollowUpWithoutConflict()
    {
        var dbName = Guid.NewGuid().ToString();
        var tracker = new InClassGradingCompletionTracker();
        var aiMock = new Mock<IAiGradingService>(MockBehavior.Strict);

        using var provider = CreateInMemoryProvider(dbName, aiMock.Object, tracker);
        var (_, student, _, _, question, shift, participant) = await SeedShiftAsync(provider, maxFollowUpQuestions: 2);

        var gradedSubmission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            Transcript = "Sinh viên trả lời đầy đủ tất cả tiêu chí.",
            Status = "AI_GRADED",
            AiScore = 9.5m,
            FinalScore = 9.5m,
            FollowUpPrompt = null,
            SubmittedAt = DateTime.UtcNow.AddSeconds(-3),
            GradedAt = DateTime.UtcNow.AddSeconds(-1)
        };

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var trackedParticipant = await db.InClassShiftParticipants.SingleAsync(p => p.Id == participant.Id);
            trackedParticipant.Status = "GRADED";
            trackedParticipant.FinishedAt = null;
            db.InClassExamSubmissions.Add(gradedSubmission);
            await db.SaveChangesAsync();
        }

        // 1. Worker đã commit GRADED trước khi POST /next-followup tới (FinishedAt == null) -> 200 OK { HasMoreFollowUp = false }, 0 LLM calls
        using (var queryScope = provider.CreateScope())
        {
            var handler = new GetNextInClassFollowUpQueryHandler(
                queryScope.ServiceProvider.GetRequiredService<IApplicationDbContext>(),
                aiMock.Object,
                NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
                tracker);

            var res = await handler.Handle(
                new GetNextInClassFollowUpQuery(student.Id, shift.Id, gradedSubmission.Id),
                CancellationToken.None);

            res.IsSuccess.Should().BeTrue("phải đối xứng với trường hợp next-followup vào trước worker, không báo 409 giả");
            res.Value.HasMoreFollowUp.Should().BeFalse();
            res.Value.FollowUpPrompt.Should().BeNull();
        }

        // 2. Khi sinh viên đã bấm nộp bài kết thúc (FinishedAt != null) -> vẫn chặn 409 CONFLICT (bảo toàn P1-05A)
        using (var finishScope = provider.CreateScope())
        {
            var db = finishScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var trackedParticipant = await db.InClassShiftParticipants.SingleAsync(p => p.Id == participant.Id);
            trackedParticipant.FinishedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();

            var handler = new GetNextInClassFollowUpQueryHandler(
                db,
                aiMock.Object,
                NullLogger<GetNextInClassFollowUpQueryHandler>.Instance,
                tracker);

            var finishedRes = await handler.Handle(
                new GetNextInClassFollowUpQuery(student.Id, shift.Id, gradedSubmission.Id),
                CancellationToken.None);

            finishedRes.IsSuccess.Should().BeFalse();
            finishedRes.Error.Should().StartWith("CONFLICT:");
        }

        aiMock.Verify(x => x.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()), Times.Never);
    }
}
