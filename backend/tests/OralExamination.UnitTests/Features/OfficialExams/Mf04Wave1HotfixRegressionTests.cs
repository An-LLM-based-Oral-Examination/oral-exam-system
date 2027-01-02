using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using API.Controllers.v1;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04Wave1HotfixRegressionTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Mf04Wave1Hotfix_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed class FakeGradingQueue(int initialCount = 0) : IOfficialExamGradingQueue
    {
        public List<OfficialExamGradingTask> Enqueued { get; } = [];
        public int Count => initialCount + Enqueued.Count;
        public int Capacity => 1000;

        public ValueTask EnqueueAsync(OfficialExamGradingTask task, CancellationToken cancellationToken = default)
        {
            Enqueued.Add(task);
            return ValueTask.CompletedTask;
        }

        public async IAsyncEnumerable<OfficialExamGradingTask> ReadAllAsync(
            [EnumeratorCancellation] CancellationToken cancellationToken = default)
        {
            await Task.CompletedTask;
            yield break;
        }
    }

    [Fact]
    public async Task CloseShift_ShouldDemoteUntouchedInProgressTicketToScheduled_UnblockingMarkAbsentFinalizeAndPublish()
    {
        var now = DateTime.UtcNow;
        await using var context = CreateDbContext();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV Vang", StudentCode = "SE180999", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = DateOnly.FromDateTime(now), Status = "in_progress", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "P301",
            MaxSeats = 24,
            StartTime = now.AddHours(-2),
            EndTime = now.AddMinutes(-5),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        // Vé bị Giám thị điểm danh nhầm IN_PROGRESS nhưng chưa từng check-in Kiosk (DeviceId == null, 0 submissions)
        var untouchedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = null,
            DeviceUnlockCount = 0,
            ExamStartedAt = null,
            SubmittedAt = null,
            IsLocked = false
        };

        context.Users.AddRange(officer, examiner, proctor, student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(untouchedTicket);
        await context.SaveChangesAsync();

        var closeRes = await new UpdateExamShiftStatusCommandHandler(context)
            .Handle(new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Completed), CancellationToken.None);
        closeRes.IsSuccess.Should().BeTrue(closeRes.Error);

        var reloadedTicket = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == untouchedTicket.Id);
        reloadedTicket.Status.Should().Be(ExamTicketStatus.Audited);
        reloadedTicket.SubmittedAt.Should().NotBeNull();
        (await context.AuditLogs.AnyAsync(a => a.Action == "SHIFT_CLOSE_FORCED_ZERO_UNSTARTED" && a.EntityId == untouchedTicket.Id))
            .Should().BeTrue();

        var finalizeRes = await new FinalizeShiftGradingCommandHandler(context)
            .Handle(new FinalizeShiftGradingCommand(examiner.Id, shift.Id), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        var absentAudit = await context.LecturerAudits.AsNoTracking().SingleAsync(a => a.TicketId == untouchedTicket.Id);
        absentAudit.AuditedScore.Should().Be(0m);
        absentAudit.OverrideReason.Should().StartWith("[UNSTARTED_AFTER_CHECKIN]");

        var publishRes = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
        publishRes.Value.TotalPublished.Should().Be(1);
    }

    [Fact]
    public async Task OverrideExamScore_ShouldRejectSuspendedAbsentAndActiveShiftViolationLockedTickets()
    {
        var now = DateTime.UtcNow;
        await using var context = CreateDbContext();

        var examiner = new User { Id = Guid.NewGuid(), Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var s1 = new User { Id = Guid.NewGuid(), Email = "s1@fpt.edu.vn", FullName = "S1", StudentCode = "SE1801", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Id = Guid.NewGuid(), Email = "s2@fpt.edu.vn", FullName = "S2", StudentCode = "SE1802", Role = UserRole.Student, IsActive = true };
        var s3 = new User { Id = Guid.NewGuid(), Email = "s3@fpt.edu.vn", FullName = "S3", StudentCode = "SE1803", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(now), Status = "in_progress", CreatedBy = officer.Id };
        var activeShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Active",
            RoomLab = "P301",
            MaxSeats = 24,
            StartTime = now.AddMinutes(-20),
            EndTime = now.AddMinutes(40),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var endedShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Completed",
            RoomLab = "P302",
            MaxSeats = 24,
            StartTime = now.AddHours(-2),
            EndTime = now.AddMinutes(-10),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true
        };

        var suspendedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = activeShift.Id, StudentId = s1.Id, SeatNumber = 1, Status = ExamTicketStatus.Audited, IsLocked = false };
        var absentTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = activeShift.Id, StudentId = s2.Id, SeatNumber = 2, Status = ExamTicketStatus.Audited, IsLocked = false };
        var violationLockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = activeShift.Id, StudentId = s3.Id, SeatNumber = 3, Status = ExamTicketStatus.Locked, IsLocked = false };
        var completedViolationLockedTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = endedShift.Id, StudentId = s3.Id, SeatNumber = 4, Status = ExamTicketStatus.Locked, IsLocked = false };

        context.Users.AddRange(examiner, officer, s1, s2, s3);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.AddRange(activeShift, endedShift);
        context.StudentExamTickets.AddRange(suspendedTicket, absentTicket, violationLockedTicket, completedViolationLockedTicket);
        context.LecturerAudits.AddRange(
            new LecturerAudit { Id = Guid.NewGuid(), TicketId = suspendedTicket.Id, LecturerId = officer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[SUSPENDED - Blur=4] Vi phạm quy chế phòng thi", IsLocked = false, AuditedAt = now },
            new LecturerAudit { Id = Guid.NewGuid(), TicketId = absentTicket.Id, LecturerId = officer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[ABSENT] Vắng thi", IsLocked = false, AuditedAt = now });
        await context.SaveChangesAsync();

        var handler = new OverrideExamScoreCommandHandler(context);

        var suspRes = await handler.Handle(new OverrideExamScoreCommand(examiner.Id, suspendedTicket.Id, 8.0m, "Cố ghi đè quyết định đình chỉ của Khảo thí"), CancellationToken.None);
        suspRes.IsSuccess.Should().BeFalse();
        suspRes.Error.Should().StartWith("CONFLICT:");
        suspRes.Error.Should().Contain("[SUSPENDED]");

        var absentRes = await handler.Handle(new OverrideExamScoreCommand(examiner.Id, absentTicket.Id, 5.0m, "Cố ghi đè phiếu vắng thi của thí sinh"), CancellationToken.None);
        absentRes.IsSuccess.Should().BeFalse();
        absentRes.Error.Should().StartWith("CONFLICT:");
        absentRes.Error.Should().Contain("[ABSENT]");

        var activeLockRes = await handler.Handle(new OverrideExamScoreCommand(examiner.Id, violationLockedTicket.Id, 6.0m, "Cố hậu kiểm vé đang khóa Kiosk giữa ca thi"), CancellationToken.None);
        activeLockRes.IsSuccess.Should().BeFalse();
        activeLockRes.Error.Should().StartWith("CONFLICT:");

        // Dương tính: sau khi ca đã kết thúc (completed), Giám khảo vẫn được hậu kiểm vé Kiosk tự khóa (chưa One-Way Lock)
        var completedLockRes = await handler.Handle(new OverrideExamScoreCommand(examiner.Id, completedViolationLockedTicket.Id, 6.5m, "Xác minh sự cố khách quan sau đóng ca, chấm theo phần bài đã làm"), CancellationToken.None);
        completedLockRes.IsSuccess.Should().BeTrue(completedLockRes.Error);
        completedLockRes.Value.TicketStatus.Should().Be(ExamTicketStatus.Audited);
    }

    [Fact]
    public async Task SuspendAndUnsuspendLifecycle_ShouldCloseGradingJob_ClearAttendanceSuspendedFlag_IncrementDeviceUnlockCount_RequeueJobs_AndAllowPart2Resume()
    {
        var now = new DateTime(2026, 11, 20, 8, 35, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(now);
        await using var context = CreateDbContext();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV", StudentCode = "SE180777", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "P302",
            MaxSeats = 10,
            StartTime = now.AddMinutes(-35),
            EndTime = now.AddMinutes(40),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, Title = "Q1", Content = "Explain CQRS", Difficulty = "medium", BloomLevel = "Understand", IsActive = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "oes-win-device-12345678",
            DeviceUnlockCount = 0,
            ExamStartedAt = now.AddMinutes(-30),
            ExamDeadlineUtc = now.AddMinutes(30)
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "CQRS separates read and write models.",
            GradingStatus = "pending",
            AiScore = null,
            FinalScore = null,
            SubmittedAt = now.AddMinutes(-15)
        };
        var job = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = submission.Id,
            Status = "pending",
            AttemptCount = 0,
            NextAttemptAt = now.AddMinutes(-15),
            CreatedAt = now.AddMinutes(-15),
            UpdatedAt = now.AddMinutes(-15)
        };
        var part1 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1200,
            StartedAt = now.AddMinutes(-30),
            DeadlineUtc = now.AddMinutes(-5) // Phần 1 đã hết giờ trong lúc đình chỉ
        };
        var part2 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 2,
            Status = TicketSectionStatus.NotStarted,
            AllocatedSeconds = 1200,
            StartedAt = null,
            DeadlineUtc = null
        };

        context.Users.AddRange(officer, examiner, proctor, student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.ExamQuestions.Add(question);
        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.Add(submission);
        context.GradingJobs.Add(job);
        context.TicketSectionStates.AddRange(part1, part2);
        await context.SaveChangesAsync();

        // 1. Suspend: phải đóng GradingJob đang pending sang completed + LastError="TICKET_SUSPENDED"
        var suspendRes = await new SuspendExamTicketCommandHandler(context, clock)
            .Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, "Tạm đình chỉ để xác minh cảnh báo chuyển cửa sổ.", 4), CancellationToken.None);
        suspendRes.IsSuccess.Should().BeTrue(suspendRes.Error);

        var jobAfterSuspend = await context.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        jobAfterSuspend.Status.Should().Be("completed");
        jobAfterSuspend.LastError.Should().Be("TICKET_SUSPENDED");
        jobAfterSuspend.LockedUntil.Should().BeNull();

        // 2. GetShiftAttendance phản ánh IsSuspended = true lúc đang đình chỉ
        var attWhileSuspended = await new GetShiftAttendanceQueryHandler(context)
            .Handle(new GetShiftAttendanceQuery(shift.Id, officer.Id), CancellationToken.None);
        attWhileSuspended.IsSuccess.Should().BeTrue();
        attWhileSuspended.Value.SuspendedCount.Should().Be(1);
        attWhileSuspended.Value.Seats.First(s => s.SeatNumber == 1).IsSuspended.Should().BeTrue();

        // 3. Unsuspend(ReopenForExam=true): phải mở được sang Phần 2 (dù Phần 1 hết giờ), tăng DeviceUnlockCount, requeue GradingJob
        var unsuspendRes = await new UnsuspendExamTicketCommandHandler(context, clock)
            .Handle(new UnsuspendExamTicketCommand(officer.Id, ticket.Id, "Xác minh xong sự cố hệ điều hành, cho thí sinh tiếp tục Phần 2.", ReopenForExam: true), CancellationToken.None);
        unsuspendRes.IsSuccess.Should().BeTrue(unsuspendRes.Error);
        unsuspendRes.Value.RequeuedGradingJobs.Should().Be(1);

        var ticketAfterUnsuspend = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        ticketAfterUnsuspend.DeviceUnlockCount.Should().Be(1);
        ticketAfterUnsuspend.Status.Should().Be(ExamTicketStatus.InProgress);

        var jobAfterUnsuspend = await context.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == job.Id);
        jobAfterUnsuspend.Status.Should().Be("pending");
        jobAfterUnsuspend.LastError.Should().BeNull();

        var sectionsAfterUnsuspend = await context.TicketSectionStates.AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .OrderBy(s => s.SectionOrderIndex)
            .ToListAsync();
        sectionsAfterUnsuspend[0].Status.Should().Be(TicketSectionStatus.TimedOut);
        sectionsAfterUnsuspend[1].Status.Should().Be(TicketSectionStatus.InProgress);
        sectionsAfterUnsuspend[1].DeadlineUtc.Should().Be(now.AddMinutes(15));

        // 4. GetShiftAttendance sau Unsuspend: IsSuspended phải về false dù AuditLogs vẫn giữ lịch sử KIOSK_TICKET_SUSPENDED
        var attAfterUnsuspend = await new GetShiftAttendanceQueryHandler(context)
            .Handle(new GetShiftAttendanceQuery(shift.Id, officer.Id), CancellationToken.None);
        attAfterUnsuspend.IsSuccess.Should().BeTrue();
        attAfterUnsuspend.Value.SuspendedCount.Should().Be(0);
        attAfterUnsuspend.Value.Seats.First(s => s.SeatNumber == 1).IsSuspended.Should().BeFalse();
        attAfterUnsuspend.Value.Seats.First(s => s.SeatNumber == 1).SuspensionReason.Should().BeNull();
    }

    [Fact]
    public async Task OfficialExamGradingDispatcher_ShouldUseShort5MinuteLease_AndRespectInMemoryBackpressure()
    {
        OfficialExamGradingDispatcher.LeaseDuration.Should().Be(TimeSpan.FromMinutes(5));

        var dbName = $"DispatcherBackpressure_{Guid.NewGuid():N}";
        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        await using var provider = services.BuildServiceProvider();

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var now = DateTime.UtcNow.AddMinutes(-1);
            for (var i = 0; i < 10; i++)
            {
                db.GradingJobs.Add(new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = Guid.NewGuid(),
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = now,
                    CreatedAt = now.AddSeconds(i),
                    UpdatedAt = now
                });
            }
            await db.SaveChangesAsync();
        }

        // Cấu hình MaxDegreeOfParallelism = 2 => maxInMemoryBuffer = 4; queue hiện đã có 3 item => chỉ claim tối đa 1 job!
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["OfficialExamGradingQueue:MaxDegreeOfParallelism"] = "2"
            })
            .Build();
        var queue = new FakeGradingQueue(initialCount: 3);
        var dispatcher = new OfficialExamGradingDispatcher(
            provider.GetRequiredService<IServiceScopeFactory>(),
            queue,
            NullLogger<OfficialExamGradingDispatcher>.Instance,
            config);

        await dispatcher.DispatchBatchAsync(CancellationToken.None);
        queue.Enqueued.Should().HaveCount(1);

        // Gọi tiếp khi queue đã chạm trần 4/4 => không claim thêm job nào!
        await dispatcher.DispatchBatchAsync(CancellationToken.None);
        queue.Enqueued.Should().HaveCount(1);
    }

    [Fact]
    public async Task CheckIn_WhenKioskUpgradeRequired_ShouldIncludeMachineErrorCodeExtension()
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<CheckInExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ExamTicketResponse>.Failure("UPGRADE_REQUIRED: KIOSK_UPGRADE_REQUIRED: Phiên bản Kiosk đã cũ."));

        var controller = new OfficialExamsController(sender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                        new Claim(ClaimTypes.Role, UserRole.Student)
                    ], "Test"))
                }
            }
        };

        var actionResult = await controller.CheckInTicket(Guid.NewGuid(), CancellationToken.None);
        var objectResult = actionResult.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions.Should().ContainKey("errorCode");
        problem.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
    }

    [Fact]
    public async Task SuspendExamTicket_ShouldReject_WhenShiftIsCancelled()
    {
        await using var context = CreateDbContext();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.cancel@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.cancel@fpt.edu.vn", FullName = "SV", StudentCode = "SE180555", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled", CreatedBy = officer.Id };
        var cancelledShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Huy",
            RoomLab = "P305",
            MaxSeats = 24,
            StartTime = DateTime.UtcNow.AddHours(1),
            EndTime = DateTime.UtcNow.AddHours(2),
            Status = ExamShiftWindow.Cancelled
        };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = cancelledShift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        context.Users.AddRange(officer, student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(cancelledShift);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var res = await new SuspendExamTicketCommandHandler(context)
            .Handle(new SuspendExamTicketCommand(officer.Id, ticket.Id, "Cố đình chỉ vé thuộc ca thi đã hủy."), CancellationToken.None);
        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task SubmitOfficialWritingAnswer_WithNullDraftVersionAndDifferentText_ShouldRejectWithStaleDraftVersion()
    {
        var now = new DateTime(2026, 11, 20, 8, 20, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(now);
        await using var context = CreateDbContext();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.wr@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.wr@fpt.edu.vn", FullName = "SV", StudentCode = "SE180888", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Official Writing", StructureKind = "OFFICIAL", DurationMinutes = 60, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 60 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, QuestionTypeId = qType.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, MaxPoints = 10.0m, GradingMode = SlotGradingMode.TextRubric };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, Title = "Essay", Content = "Design a system", Difficulty = "medium", BloomLevel = "Create", IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-WR-01", Status = ExamSetStatus.HandedOver, CreatedBy = officer.Id };
        var setQuestion = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE Writing", ExamDate = new DateOnly(2026, 11, 20), Status = "in_progress", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "P301", MaxSeats = 24, StartTime = now.AddMinutes(-20), EndTime = now.AddMinutes(40), Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        const string sessionToken = "kiosk-session-token-writing-test-001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "oes-win-device-writing001",
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
            ExamStartedAt = now.AddMinutes(-15),
            ExamDeadlineUtc = now.AddMinutes(40)
        };
        var sectionState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 3600,
            StartedAt = now.AddMinutes(-15),
            DeadlineUtc = now.AddMinutes(40)
        };
        var existingDraft = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            WrittenAnswerText = "Bản nháp mới hơn trên server v3.",
            DraftVersion = 3,
            GradingStatus = "draft",
            SubmittedAt = now.AddMinutes(-2)
        };

        context.Users.AddRange(officer, student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.CourseQuestionTypes.Add(qType);
        context.ExamStructures.Add(structure);
        context.ExamStructureSections.Add(section);
        context.ExamStructureSlots.Add(slot);
        context.ExamQuestions.Add(question);
        context.ExamSets.Add(examSet);
        context.ExamSetQuestions.Add(setQuestion);
        context.OfficialExamSessions.Add(session);
        context.OfficialExamSessionSets.Add(sessionSet);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        context.TicketSectionStates.Add(sectionState);
        context.ExamQuestionSubmissions.Add(existingDraft);
        await context.SaveChangesAsync();

        var handler = new SubmitOfficialQuestionAnswerCommandHandler(context, Mock.Of<IStorageService>(), clock: clock);
        var staleRes = await handler.Handle(
            new SubmitOfficialQuestionAnswerCommand(
                ActorUserId: student.Id,
                TicketId: ticket.Id,
                QuestionId: question.Id,
                FollowUpIndex: 0,
                ParentSubmissionId: null,
                AudioObjectKey: null,
                AudioHashSha256: null,
                InitialVoiceTranscript: null,
                TranscriptWhisper: string.Empty,
                TimestampsWhisper: null,
                TimeSpentSeconds: 120,
                IsManuallyEdited: false,
                DeviceId: ticket.DeviceId,
                KioskSessionToken: sessionToken,
                QuestionItemId: null,
                WrittenAnswerText: "Bản cũ cố ghi đè không kèm DraftVersion.",
                DraftVersion: null),
            CancellationToken.None);

        staleRes.IsSuccess.Should().BeFalse();
        staleRes.Error.Should().Contain("STALE_DRAFT_VERSION");
        staleRes.Error.Should().Contain("[currentDraftVersion=3]");
    }

    [Fact]
    public async Task FinalizeShiftGrading_WhenExpiredInProgressShiftSucceeds_TransitionsShiftStatusToCompleted()
    {
        var now = new DateTime(2026, 12, 16, 12, 10, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(now);
        await using var context = CreateDbContext();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.fin@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.fin@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.fin@fpt.edu.vn", FullName = "SV", StudentCode = "SE189001", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 16), Status = "in_progress", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Expired",
            RoomLab = "P305",
            MaxSeats = 24,
            StartTime = now.AddHours(-2),
            EndTime = now.AddMinutes(-10),
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, Title = "Q1", Content = "Explain Clean Architecture", Difficulty = "medium", BloomLevel = "Understand", IsActive = true };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            SubmittedAt = now.AddMinutes(-15),
            IsLocked = false
        };
        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "Domain stays at the center without infrastructure dependencies.",
            AiScore = 8.5m,
            FinalScore = 8.5m,
            GradingStatus = "ai_graded",
            SubmittedAt = now.AddMinutes(-15)
        };

        context.Users.AddRange(officer, examiner, student);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.ExamQuestions.Add(question);
        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.Add(submission);
        await context.SaveChangesAsync();

        var res = await new FinalizeShiftGradingCommandHandler(context, clock)
            .Handle(new FinalizeShiftGradingCommand(examiner.Id, shift.Id), CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        var updatedShift = await context.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id);
        updatedShift.GradingFinalizedAt.Should().Be(now);
        updatedShift.Status.Should().Be(ExamShiftWindow.Completed);
    }
}
