using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.AcademicCatalog.Commands.SyncSemesterCourseOfferings;
using OralExamination.Application.Features.AcademicHierarchy;
using OralExamination.Application.Features.AcademicHierarchy.Commands.DeleteClass;
using OralExamination.Application.Features.AcademicHierarchy.Commands.RemoveClassStudent;
using OralExamination.Application.Features.Admin.Commands.UpdateUserRole;
using OralExamination.Application.Features.Admin.Commands.UpdateUserStatus;
using OralExamination.Application.Features.Courses.Commands.UpdateCourse;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CloseDueInClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CloseInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.ExpirePersonalInClassExams;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamHistory;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.Semesters.Commands.UpdateSemester;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Admin;

public sealed class BackendHardeningWs4Mf05AdminTests
{
    private static OralExamDbContext CreateDbContext(string? dbName = null)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? $"Ws4Hardening_{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact(DisplayName = "WS4-01: StudentCourseAccess và MF-05 chặn lớp thuộc học kỳ đã ngừng hoạt động (Semester.IsActive = false) nhưng vẫn cho xem điểm đã chốt")]
    public async Task SemesterInactive_BlocksStudentCourseAccessAndMf05Join_WhilePreservingFinalizedGradeReads()
    {
        await using var context = CreateDbContext();
        var inactiveSemester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "SP25",
            Name = "Spring 2025",
            StartDate = new DateOnly(2025, 1, 1),
            EndDate = new DateOnly(2025, 4, 30),
            IsActive = false
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Software Architecture",
            SemesterId = inactiveSemester.Id,
            IsActive = true
        };
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "gv.sem@fpt.edu.vn",
            FullName = "Lecturer Sem",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv.sem@fpt.edu.vn",
            FullName = "Student Sem",
            StudentCode = "SE180101",
            Role = UserRole.Student,
            IsActive = true
        };
        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1801",
            Name = "SWD392 - SE1801",
            CourseId = course.Id,
            SemesterId = inactiveSemester.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        var secret = TotpPasswordHelper.GenerateSecretKey(32);
        var openShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca mở ở kỳ cũ",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = secret,
            Status = "IN_PROGRESS"
        };
        var finalizedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đã chốt kỳ cũ",
            StartTime = DateTime.UtcNow.AddDays(-30),
            EndTime = DateTime.UtcNow.AddDays(-30).AddHours(1),
            TotpSecretKey = secret,
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = DateTime.UtcNow.AddDays(-29)
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = finalizedShift.Id,
            StudentId = student.Id,
            Status = "FINALIZED",
            TotalFinalScore = 8.75m,
            JoinedAt = DateTime.UtcNow.AddDays(-30)
        };

        context.Semesters.Add(inactiveSemester);
        context.Courses.Add(course);
        context.Users.AddRange(lecturer, student);
        context.Classes.Add(cls);
        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            StudentId = student.Id,
            Status = "enrolled"
        });
        context.InClassExamShifts.AddRange(openShift, finalizedShift);
        context.InClassShiftParticipants.Add(participant);
        await context.SaveChangesAsync();

        (await StudentCourseAccess.IsEnrolledAsync(context, student.Id, course.Id, CancellationToken.None))
            .Should().BeFalse();

        var otp = TotpPasswordHelper.GenerateCode(secret, DateTime.UtcNow);
        var enterRes = await new EnterInClassShiftCommandHandler(
                context,
                new EnterInClassShiftCommandValidator(),
                new Mock<IGradingQueueChannel>().Object)
            .Handle(new EnterInClassShiftCommand(student.Id, openShift.Id, otp), CancellationToken.None);
        enterRes.IsSuccess.Should().BeFalse();
        enterRes.Error.Should().Be(InClassShiftErrors.ClassNotFound);

        // Đọc điểm đã chốt trong GetMyInClassShifts vẫn phải hoạt động sau khi kỳ kết thúc
        var myShiftsRes = await new GetMyInClassShiftsQueryHandler(context)
            .Handle(new GetMyInClassShiftsQuery(student.Id), CancellationToken.None);
        myShiftsRes.IsSuccess.Should().BeTrue();
        myShiftsRes.Value.Should().Contain(s => s.Id == finalizedShift.Id && s.MyFinalScore == 8.75m);
    }

    [Theory(DisplayName = "WS4-02: DeleteClass chặn 409 CONFLICT khi còn ca MF-05 ở trạng thái SCHEDULED hoặc CLOSED chưa chốt sổ")]
    [InlineData("SCHEDULED")]
    [InlineData("CLOSED")]
    public async Task DeleteClass_WhenScheduledOrUnfinalizedClosedShiftExists_ReturnsConflict(string shiftStatus)
    {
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
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", SemesterId = semester.Id, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.del@fpt.edu.vn", FullName = "GV Del", Role = UserRole.Lecturer, IsActive = true };
        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1810",
            Name = "PRN231 - SE1810",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = $"Ca {shiftStatus}",
            StartTime = DateTime.UtcNow.AddHours(1),
            EndTime = DateTime.UtcNow.AddHours(2),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = shiftStatus,
            IsLocked = false
        };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Users.Add(lecturer);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var result = await new DeleteClassCommandHandler(context)
            .Handle(new DeleteClassCommand(cls.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
        (await context.Classes.AsNoTracking().SingleAsync(c => c.Id == cls.Id)).IsActive.Should().BeTrue();
    }

    [Fact(DisplayName = "WS4-03: RemoveClassStudent chặn actor không hợp lệ, chặn 409 SV đang thi IN_PROGRESS, và soft-drop giữ quyền xem điểm MF-05 đã chốt")]
    public async Task RemoveClassStudent_EnforcesActorGuard_BlocksInProgress_AndSoftDropsHistoricalParticipant()
    {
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
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", SemesterId = semester.Id, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.rm@fpt.edu.vn", FullName = "GV Remove", Role = UserRole.Lecturer, IsActive = true };
        var studentActive = new User { Id = Guid.NewGuid(), Email = "sv.active@fpt.edu.vn", FullName = "SV Active", StudentCode = "SE180201", Role = UserRole.Student, IsActive = true };
        var studentHistorical = new User { Id = Guid.NewGuid(), Email = "sv.hist@fpt.edu.vn", FullName = "SV Hist", StudentCode = "SE180202", Role = UserRole.Student, IsActive = true };
        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1811",
            Name = "PRN231 - SE1811",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        var liveShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đang mở",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        var finalizedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đã chốt",
            StartTime = DateTime.UtcNow.AddDays(-2),
            EndTime = DateTime.UtcNow.AddDays(-2).AddHours(1),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "FINALIZED",
            IsLocked = true,
            FinalizedAt = DateTime.UtcNow.AddDays(-1)
        };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Users.AddRange(lecturer, studentActive, studentHistorical);
        context.Classes.Add(cls);
        context.ClassEnrollments.AddRange(
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = studentActive.Id, Status = "enrolled" },
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = studentHistorical.Id, Status = "enrolled" });
        context.InClassExamShifts.AddRange(liveShift, finalizedShift);
        context.InClassShiftParticipants.AddRange(
            new InClassShiftParticipant
            {
                Id = Guid.NewGuid(),
                ShiftId = liveShift.Id,
                StudentId = studentActive.Id,
                Status = "IN_PROGRESS",
                JoinedAt = DateTime.UtcNow.AddMinutes(-2)
            },
            new InClassShiftParticipant
            {
                Id = Guid.NewGuid(),
                ShiftId = finalizedShift.Id,
                StudentId = studentHistorical.Id,
                Status = "FINALIZED",
                TotalFinalScore = 9.0m,
                JoinedAt = DateTime.UtcNow.AddDays(-2)
            });
        await context.SaveChangesAsync();

        var handler = new RemoveClassStudentCommandHandler(context);

        // 1. Actor không tồn tại -> FORBIDDEN
        var missingActorRes = await handler.Handle(
            new RemoveClassStudentCommand(cls.Id, Guid.NewGuid(), UserRole.Lecturer, StudentId: studentHistorical.Id),
            CancellationToken.None);
        missingActorRes.IsSuccess.Should().BeFalse();
        missingActorRes.Error.Should().StartWith("FORBIDDEN:");

        // 2. Sinh viên đang thi IN_PROGRESS -> CONFLICT 409
        var inProgressRes = await handler.Handle(
            new RemoveClassStudentCommand(cls.Id, lecturer.Id, UserRole.Lecturer, StudentId: studentActive.Id),
            CancellationToken.None);
        inProgressRes.IsSuccess.Should().BeFalse();
        inProgressRes.Error.Should().StartWith("CONFLICT:");

        // 3. Sinh viên có lịch sử MF-05 -> soft-drop (Status = "dropped"), không xóa cứng
        var softDropRes = await handler.Handle(
            new RemoveClassStudentCommand(cls.Id, lecturer.Id, UserRole.Lecturer, StudentId: studentHistorical.Id),
            CancellationToken.None);
        softDropRes.IsSuccess.Should().BeTrue(softDropRes.Error);

        var droppedEnrollment = await context.ClassEnrollments
            .AsNoTracking()
            .SingleAsync(e => e.ClassId == cls.Id && e.StudentId == studentHistorical.Id);
        droppedEnrollment.Status.Should().Be("dropped");

        // 4. Sinh viên bị dropped vẫn đọc được điểm MF-05 đã chốt (read-only), nhưng không thấy ca chưa chốt của lớp đã rời
        var myShifts = await new GetMyInClassShiftsQueryHandler(context)
            .Handle(new GetMyInClassShiftsQuery(studentHistorical.Id), CancellationToken.None);
        myShifts.IsSuccess.Should().BeTrue();
        myShifts.Value.Should().ContainSingle(s => s.Id == finalizedShift.Id && s.MyFinalScore == 9.0m);

        var finalizedDetail = await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(studentHistorical.Id, finalizedShift.Id), CancellationToken.None);
        finalizedDetail.IsSuccess.Should().BeTrue();
        finalizedDetail.Value.Participants.Should().ContainSingle(p => p.StudentId == studentHistorical.Id && p.TotalFinalScore == 9.0m);

        var liveDetail = await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(studentHistorical.Id, liveShift.Id), CancellationToken.None);
        liveDetail.IsSuccess.Should().BeFalse();
        liveDetail.Error.Should().Be(InClassShiftErrors.StudentNotEnrolled);
    }

    [Fact(DisplayName = "WS4-04: FinalizeInClassShiftGrades lưu cứng trạng thái CLOSED và chạy SubmitMissingAsync khi ca hết giờ còn bài chưa nộp")]
    public async Task FinalizeInClassShiftGrades_WhenExpiredShiftHasMissingSubmission_PersistsClosedAndAutoSubmits()
    {
        await using var context = CreateDbContext();
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "gv.fin@fpt.edu.vn", FullName = "GV Fin", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.fin@fpt.edu.vn", FullName = "SV Fin", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1812", Name = "SE1812", CourseId = course.Id, LecturerId = lecturer.Id, IsActive = true };
        var questionId = Guid.NewGuid();
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca hết giờ chưa nộp đủ",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            TotpSecretKey = "SECRET12345678901234567890123456",
            TotalQuestionsPerStudent = 1,
            Status = "IN_PROGRESS"
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = JsonSerializer.Serialize(new[] { questionId }),
            Status = "JOINED",
            JoinedAt = DateTime.UtcNow.AddMinutes(-35)
        };

        context.Courses.Add(course);
        context.Users.AddRange(lecturer, student);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(participant);
        await context.SaveChangesAsync();

        var queueMock = new Mock<IGradingQueueChannel>();
        var handler = new FinalizeInClassShiftGradesCommandHandler(context, queueMock.Object);
        var result = await handler.Handle(new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.PendingGradingBeforeFinalizing);

        var reloadedShift = await context.InClassExamShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id);
        reloadedShift.Status.Should().Be("CLOSED", "Ca hết giờ phải giữ nguyên CLOSED trong DB thay vì bật ngược về IN_PROGRESS");

        var createdSub = await context.InClassExamSubmissions.AsNoTracking().SingleAsync(s => s.ShiftId == shift.Id && s.StudentId == student.Id);
        createdSub.QuestionId.Should().Be(questionId);
        createdSub.Status.Should().Be("SUBMITTED");
        queueMock.Verify(
            q => q.EnqueueAsync(It.Is<GradingTask>(t => t.InClassSubmissionId == createdSub.Id), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact(DisplayName = "WS4-05: InClassShiftClosed phát SignalR tới AudienceGroup khi giảng viên đóng ca thủ công và khi Worker tự đóng ca hết giờ")]
    public async Task InClassShiftClosed_BroadcastsToAudienceGroup_OnManualCloseAndAutoCloseWorker()
    {
        // 1. Manual close via InClassShiftsController
        var shiftId = Guid.NewGuid();
        var lecturerId = Guid.NewGuid();
        object? manualPayload = null;

        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.Is<CloseInClassShiftCommand>(c => c.ShiftId == shiftId && c.ActorUserId == lecturerId), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CloseInClassShiftResponse>.Success(new CloseInClassShiftResponse(shiftId, "Ca đóng tay", "CLOSED")));

        var clientMock = new Mock<IInClassShiftClient>();
        clientMock
            .Setup(c => c.InClassShiftClosed(It.IsAny<object>()))
            .Callback<object>(p => manualPayload = p)
            .Returns(Task.CompletedTask);

        var hubClientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        hubClientsMock.Setup(c => c.Group(InClassShiftHub.AudienceGroupName(shiftId))).Returns(clientMock.Object);

        var hubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        hubMock.SetupGet(h => h.Clients).Returns(hubClientsMock.Object);

        var controller = new InClassShiftsController(senderMock.Object, hubMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, lecturerId.ToString()), new Claim(ClaimTypes.Role, UserRole.Lecturer)],
                        "TestAuth"))
                }
            }
        };

        var closeRes = await controller.CloseShift(shiftId, CancellationToken.None);
        closeRes.Should().BeOfType<OkObjectResult>();
        manualPayload.Should().NotBeNull();
        JsonSerializer.Serialize(manualPayload).Should().Contain(shiftId.ToString());
        clientMock.Verify(c => c.InClassShiftClosed(It.IsAny<object>()), Times.Once);

        // 2. Auto-close via InClassShiftAutoCloseWorker
        var dbName = $"Ws4AutoClose_{Guid.NewGuid():N}";
        var autoShiftId = Guid.NewGuid();
        object? autoPayload = null;
        var autoDone = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var autoClientMock = new Mock<IInClassShiftClient>();
        autoClientMock
            .Setup(c => c.InClassShiftClosed(It.IsAny<object>()))
            .Callback<object>(p => autoPayload = p)
            .Returns(Task.CompletedTask);

        var autoClientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        autoClientsMock.Setup(c => c.Group(InClassShiftHub.AudienceGroupName(autoShiftId))).Returns(autoClientMock.Object);

        var autoHubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        autoHubMock.SetupGet(h => h.Clients).Returns(autoClientsMock.Object);

        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<OralExamDbContext>());
        services.AddSingleton(autoHubMock.Object);
        services.AddScoped<ISender>(sp =>
        {
            var db = sp.GetRequiredService<IApplicationDbContext>();
            var mockSender = new Mock<ISender>();
            mockSender
                .Setup(s => s.Send(It.IsAny<CloseDueInClassShiftsCommand>(), It.IsAny<CancellationToken>()))
                .Returns<CloseDueInClassShiftsCommand, CancellationToken>((cmd, ct) =>
                    new CloseDueInClassShiftsCommandHandler(db, new Mock<IGradingQueueChannel>().Object).Handle(cmd, ct));
            mockSender
                .Setup(s => s.Send(It.IsAny<ExpirePersonalInClassExamsCommand>(), It.IsAny<CancellationToken>()))
                .Callback(() => autoDone.TrySetResult())
                .ReturnsAsync(0);
            return mockSender.Object;
        });

        await using var provider = services.BuildServiceProvider();
        using (var seedScope = provider.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            seedDb.InClassExamShifts.Add(new InClassExamShift
            {
                Id = autoShiftId,
                ClassId = Guid.NewGuid(),
                LecturerId = Guid.NewGuid(),
                ShiftName = "Ca tự đóng",
                StartTime = DateTime.UtcNow.AddMinutes(-30),
                EndTime = DateTime.UtcNow.AddMinutes(-1),
                TotpSecretKey = "SECRET12345678901234567890123456",
                Status = "IN_PROGRESS"
            });
            await seedDb.SaveChangesAsync();
        }

        using var worker = new InClassShiftAutoCloseWorker(
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<InClassShiftAutoCloseWorker>.Instance);
        await worker.StartAsync(CancellationToken.None);
        await autoDone.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await worker.StopAsync(CancellationToken.None);

        autoPayload.Should().NotBeNull();
        JsonSerializer.Serialize(autoPayload).Should().Contain(autoShiftId.ToString());
        autoClientMock.Verify(c => c.InClassShiftClosed(It.IsAny<object>()), Times.AtLeastOnce);
    }

    [Fact(DisplayName = "WS4-06: Phiên thi thử MF-02 bị bỏ rơi khi PAUSED vượt quá trần cộng bù tự chốt ở History, Detail và DLQ Worker")]
    public async Task MockExam_AbandonedPausedSession_AutoFinalizesInHistoryDetailAndReplayWorker()
    {
        var dbName = $"Ws4PausedMock_{Guid.NewGuid():N}";
        var services = new ServiceCollection();
        services.AddDbContext<OralExamDbContext>(opt => opt.UseInMemoryDatabase(dbName));
        var aiMock = new Mock<IAiGradingService>();
        aiMock
            .Setup(a => a.GradeAnswerAsync(It.IsAny<AiGradingRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new AiGradingResult { Score = 7.0m, Feedback = "OK", ConfidenceScore = 0.9m });
        services.AddSingleton(aiMock.Object);
        await using var provider = services.BuildServiceProvider();

        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var historyAbandonedId = Guid.NewGuid();
        var historyActivePausedId = Guid.NewGuid();
        var detailAbandonedId = Guid.NewGuid();
        var workerAbandonedId = Guid.NewGuid();

        using (var seedScope = provider.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var course = new Course
            {
                Id = courseId,
                Code = "SWD392",
                Name = "Architecture",
                MockExamDurationMinutes = 30,
                IsActive = true
            };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = courseId, Name = "R", TotalMaxScore = 10m };
            var question = new PracticeQuestion
            {
                Id = Guid.NewGuid(),
                CourseId = courseId,
                RubricId = rubric.Id,
                Title = "Q1",
                Content = "Explain SOLID",
                Difficulty = "medium",
                BloomLevel = "Apply",
                ApprovalStatus = ApprovalStatus.Approved,
                IsActive = true
            };
            db.Courses.Add(course);
            db.Rubrics.Add(rubric);
            db.PracticeQuestions.Add(question);

            var now = DateTime.UtcNow;
            // Đã quá trần 30m + 15m = 45m -> phải tự chốt graded 0.0đ
            db.MockExamSessions.Add(new MockExamSession
            {
                Id = historyAbandonedId,
                StudentId = studentId,
                CourseId = courseId,
                StartedAt = now.AddMinutes(-60),
                ExpiresAt = now.AddMinutes(-30),
                PausedAt = now.AddMinutes(-55),
                Status = "in_progress"
            });

            // Đang tạm dừng hợp lệ trong trần 45m -> PHẢI giữ nguyên in_progress
            db.MockExamSessions.Add(new MockExamSession
            {
                Id = historyActivePausedId,
                StudentId = studentId,
                CourseId = courseId,
                StartedAt = now.AddMinutes(-10),
                ExpiresAt = now.AddMinutes(20),
                PausedAt = now.AddMinutes(-5),
                Status = "in_progress"
            });

            // Phiên bỏ rơi cho kiểm tra GetMockExamSessionDetail lazy grading
            var detailSession = new MockExamSession
            {
                Id = detailAbandonedId,
                StudentId = Guid.NewGuid(),
                CourseId = courseId,
                StartedAt = now.AddMinutes(-60),
                ExpiresAt = now.AddMinutes(-30),
                PausedAt = now.AddMinutes(-50),
                Status = "in_progress"
            };
            detailSession.Answers.Add(new MockExamAnswer
            {
                Id = Guid.NewGuid(),
                SessionId = detailAbandonedId,
                QuestionId = question.Id,
                OrderIndex = 1,
                AnswerText = "Single responsibility principle",
                Status = "answered"
            });
            db.MockExamSessions.Add(detailSession);

            // Phiên bỏ rơi cho kiểm tra OfficialExamDlqReplayWorker
            var workerSession = new MockExamSession
            {
                Id = workerAbandonedId,
                StudentId = Guid.NewGuid(),
                CourseId = courseId,
                StartedAt = now.AddMinutes(-70),
                ExpiresAt = now.AddMinutes(-40),
                PausedAt = now.AddMinutes(-65),
                Status = "in_progress"
            };
            db.MockExamSessions.Add(workerSession);
            await db.SaveChangesAsync();
        }

        // 1. GetMockExamHistory auto-closes only the abandoned paused session
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var historyRes = await new GetMockExamHistoryQueryHandler(db)
                .Handle(new GetMockExamHistoryQuery(studentId), CancellationToken.None);
            historyRes.IsSuccess.Should().BeTrue();

            var closedSession = await db.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == historyAbandonedId);
            closedSession.Status.Should().Be("graded");
            closedSession.TotalScore.Should().Be(0.0m);
            closedSession.PausedAt.Should().BeNull();

            var stillPaused = await db.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == historyActivePausedId);
            stillPaused.Status.Should().Be("in_progress");
            stillPaused.PausedAt.Should().NotBeNull();
            MockExamClockHelper.IsSessionExpired(stillPaused, DateTime.UtcNow, baseDurationMinutes: 30, graceSeconds: 10)
                .Should().BeFalse();
        }

        // 2. GetMockExamSessionDetail lazy-grades the abandoned paused session
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var detailStudentId = (await db.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == detailAbandonedId)).StudentId;
            var detailRes = await new GetMockExamSessionDetailQueryHandler(db, aiMock.Object)
                .Handle(new GetMockExamSessionDetailQuery(detailAbandonedId, detailStudentId, AttemptLazyGrading: true), CancellationToken.None);
            detailRes.IsSuccess.Should().BeTrue(detailRes.Error);

            var updatedDetail = await db.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == detailAbandonedId);
            updatedDetail.Status.Should().Be("graded");
            updatedDetail.PausedAt.Should().BeNull();
        }

        // 3. OfficialExamDlqReplayWorker finalizes abandoned paused session
        var replayWorker = new OfficialExamDlqReplayWorker(
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<OfficialExamDlqReplayWorker>.Instance);
        await replayWorker.ReplayDueAsync(CancellationToken.None);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
            var finalizedByWorker = await db.MockExamSessions.AsNoTracking().SingleAsync(s => s.Id == workerAbandonedId);
            finalizedByWorker.Status.Should().Be("graded");
            finalizedByWorker.PausedAt.Should().BeNull();
        }
    }

    [Fact(DisplayName = "WS4-07: UpdateUserStatus & UpdateUserRole chặn 409 CONFLICT với mọi ràng buộc vận hành đang mở theo từng role")]
    public async Task UpdateUserStatusAndRole_BlocksWithConflict409_WhenOperationalDependenciesExist()
    {
        await using var context = CreateDbContext();
        var adminId = Guid.NewGuid();
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };

        var headWithCourse = new User { Id = Guid.NewGuid(), Email = "head.c@fpt.edu.vn", FullName = "Head Course", Role = UserRole.DepartmentHead, IsActive = true };
        var headWithProgram = new User { Id = Guid.NewGuid(), Email = "head.p@fpt.edu.vn", FullName = "Head Program", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor@fpt.edu.vn", FullName = "Proctor Active", Role = UserRole.Proctor, IsActive = true };
        var lecturerExaminer = new User { Id = Guid.NewGuid(), Email = "lec.ex@fpt.edu.vn", FullName = "Lec Examiner", Role = UserRole.Lecturer, IsActive = true };
        var lecturerAppeal = new User { Id = Guid.NewGuid(), Email = "lec.ap@fpt.edu.vn", FullName = "Lec Appeal", Role = UserRole.Lecturer, IsActive = true };
        var lecturerAuthor = new User { Id = Guid.NewGuid(), Email = "lec.au@fpt.edu.vn", FullName = "Lec Author", Role = UserRole.Lecturer, IsActive = true };
        var lecturerInClass = new User { Id = Guid.NewGuid(), Email = "lec.ic@fpt.edu.vn", FullName = "Lec InClass", Role = UserRole.Lecturer, IsActive = true };
        var studentOfficial = new User { Id = Guid.NewGuid(), Email = "sv.of@fpt.edu.vn", FullName = "Student Official", StudentCode = "SE180301", Role = UserRole.Student, IsActive = true };
        var studentInClass = new User { Id = Guid.NewGuid(), Email = "sv.ic@fpt.edu.vn", FullName = "Student InClass", StudentCode = "SE180302", Role = UserRole.Student, IsActive = true };

        var activeProgram = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", DepartmentHeadUserId = headWithProgram.Id, IsActive = true };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD", SemesterId = semester.Id, DepartmentHeadUserId = headWithCourse.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = activeCourse.Id,
            SemesterId = semester.Id,
            Title = "FE Fall 2026",
            ExamDate = new DateOnly(2026, 11, 15),
            Status = "in_progress"
        };
        var officialShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddHours(-1),
            EndTime = DateTime.UtcNow.AddHours(1),
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecturerExaminer.Id,
            Status = "in_progress"
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = officialShift.Id,
            StudentId = studentOfficial.Id,
            CandidateId = Guid.NewGuid(),
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress
        };
        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = studentOfficial.Id,
            SessionId = session.Id,
            Reason = "Xin chấm lại",
            Status = AppealStatus.AssignedToLecturer,
            AssignedTo = lecturerAppeal.Id
        };
        var authoring = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = activeCourse.Id,
            SessionId = session.Id,
            StructureId = Guid.NewGuid(),
            LecturerId = lecturerAuthor.Id,
            AssignedBy = headWithCourse.Id,
            SetCount = 2,
            Deadline = DateTime.UtcNow.AddDays(3)
        };
        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1820",
            Name = "SE1820",
            CourseId = activeCourse.Id,
            SemesterId = semester.Id,
            LecturerId = lecturerInClass.Id,
            IsActive = true
        };
        var inClassShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = lecturerInClass.Id,
            ShiftName = "Ca MF-05 chưa chốt",
            StartTime = DateTime.UtcNow.AddMinutes(-20),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "CLOSED",
            IsLocked = false
        };
        var inClassParticipant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = inClassShift.Id,
            StudentId = studentInClass.Id,
            Status = "IN_PROGRESS",
            JoinedAt = DateTime.UtcNow.AddMinutes(-10)
        };

        context.Semesters.Add(semester);
        context.Users.AddRange(
            headWithCourse, headWithProgram, proctor,
            lecturerExaminer, lecturerAppeal, lecturerAuthor, lecturerInClass,
            studentOfficial, studentInClass);
        context.AcademicPrograms.Add(activeProgram);
        context.Courses.Add(activeCourse);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(officialShift);
        context.StudentExamTickets.Add(ticket);
        context.AppealRequests.Add(appeal);
        context.ExamAuthoringAssignments.Add(authoring);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(inClassShift);
        context.InClassShiftParticipants.Add(inClassParticipant);
        await context.SaveChangesAsync();

        var statusHandler = new UpdateUserStatusCommandHandler(context);
        var roleHandler = new UpdateUserRoleCommandHandler(context);

        var blockedUsers = new (User User, string TargetRole)[]
        {
            (headWithCourse, UserRole.Lecturer),
            (headWithProgram, UserRole.Lecturer),
            (proctor, UserRole.Lecturer),
            (lecturerExaminer, UserRole.Proctor),
            (lecturerAppeal, UserRole.Proctor),
            (lecturerAuthor, UserRole.Proctor),
            (lecturerInClass, UserRole.Proctor),
            (studentOfficial, UserRole.Lecturer),
            (studentInClass, UserRole.Lecturer)
        };

        foreach (var (target, nextRole) in blockedUsers)
        {
            var deactivateRes = await statusHandler.Handle(
                new UpdateUserStatusCommand(adminId, target.Id, IsActive: false, "Lock test"),
                CancellationToken.None);
            deactivateRes.IsSuccess.Should().BeFalse($"Deactivating {target.Email} must fail with CONFLICT");
            deactivateRes.Error.Should().StartWith("CONFLICT:");

            var roleRes = await roleHandler.Handle(
                new UpdateUserRoleCommand(adminId, target.Id, nextRole),
                CancellationToken.None);
            roleRes.IsSuccess.Should().BeFalse($"Changing role of {target.Email} must fail with CONFLICT");
            roleRes.Error.Should().StartWith("CONFLICT:");
        }
    }

    [Fact(DisplayName = "WS4-08: UpdateSemester chặn thu hẹp ngày vượt quá kỳ thi/ca thi, chặn tắt kỳ còn ca đang mở và ghi StartDate/EndDate vào AuditLog")]
    public async Task UpdateSemester_EnforcesDateNarrowingAndActiveShiftGuards_AndAuditsDates()
    {
        await using var context = CreateDbContext();
        var adminId = Guid.NewGuid();
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE PRN231",
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled"
        };
        var officialShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 12, 20, 10, 0, 0, DateTimeKind.Utc),
            Status = "scheduled"
        };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1830", Name = "SE1830", CourseId = course.Id, SemesterId = semester.Id, IsActive = true };
        var inClassShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca lớp",
            StartTime = new DateTime(2026, 9, 5, 8, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 9, 5, 9, 0, 0, DateTimeKind.Utc),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "SCHEDULED"
        };

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(officialShift);
        context.Classes.Add(cls);
        context.InClassExamShifts.Add(inClassShift);
        await context.SaveChangesAsync();

        var handler = new UpdateSemesterCommandHandler(context);

        // 1. Thu hẹp EndDate cắt qua OfficialExamSession (2026-12-20) -> CONFLICT
        var narrowEndRes = await handler.Handle(
            new UpdateSemesterCommand(adminId, semester.Id, "FA26", "Fall 2026", new DateOnly(2026, 9, 1), new DateOnly(2026, 12, 10), true),
            CancellationToken.None);
        narrowEndRes.IsSuccess.Should().BeFalse();
        narrowEndRes.Error.Should().StartWith("CONFLICT:");

        // 2. Thu hẹp StartDate cắt qua InClassExamShift (2026-09-05) -> CONFLICT
        var narrowStartRes = await handler.Handle(
            new UpdateSemesterCommand(adminId, semester.Id, "FA26", "Fall 2026", new DateOnly(2026, 9, 10), new DateOnly(2026, 12, 31), true),
            CancellationToken.None);
        narrowStartRes.IsSuccess.Should().BeFalse();
        narrowStartRes.Error.Should().StartWith("CONFLICT:");

        // 3. Tắt IsActive = false khi còn ca thi scheduled -> CONFLICT
        var deactivateRes = await handler.Handle(
            new UpdateSemesterCommand(adminId, semester.Id, "FA26", "Fall 2026", new DateOnly(2026, 9, 1), new DateOnly(2026, 12, 31), false),
            CancellationToken.None);
        deactivateRes.IsSuccess.Should().BeFalse();
        deactivateRes.Error.Should().StartWith("CONFLICT:");

        // 4. Mở rộng ngày hợp lệ -> thành công và ghi đủ StartDate/EndDate vào AuditLog
        var expandRes = await handler.Handle(
            new UpdateSemesterCommand(adminId, semester.Id, "FA26", "Fall 2026 Extended", new DateOnly(2026, 8, 25), new DateOnly(2027, 1, 5), true),
            CancellationToken.None);
        expandRes.IsSuccess.Should().BeTrue(expandRes.Error);

        var audit = await context.AuditLogs
            .AsNoTracking()
            .SingleAsync(a => a.Action == "SEMESTER_UPDATED" && a.EntityId == semester.Id);
        audit.OldValues.Should().Contain("2026-09-01").And.Contain("2026-12-31");
        audit.NewValues.Should().Contain("2026-08-25").And.Contain("2027-01-05");
    }

    [Fact(DisplayName = "WS4-09: UpdateCourse & SyncSemesterCourseOfferings chặn tắt môn/offering khi có ca thi hoặc phúc khảo mở, và tắt toàn bộ CourseOfferings đa kỳ")]
    public async Task UpdateCourseAndSyncOfferings_EnforceOperationalGuards_AndDisableAllSemesterOfferings()
    {
        await using var context = CreateDbContext();
        var sem1 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var sem2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new DateOnly(2027, 1, 1), EndDate = new DateOnly(2027, 4, 30), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = sem1.Id, MaxMockExamsPerDay = 3, IsActive = true };
        var offering1 = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem1.Id, IsEnabled = true };
        var offering2 = new CourseOffering { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem2.Id, IsEnabled = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem1.Id,
            Title = "FE SWD392",
            ExamDate = new DateOnly(2026, 11, 20),
            Status = "in_progress"
        };
        var officialShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddHours(1),
            EndTime = DateTime.UtcNow.AddHours(2),
            Status = "scheduled"
        };

        context.Semesters.AddRange(sem1, sem2);
        context.Courses.Add(course);
        context.CourseOfferings.AddRange(offering1, offering2);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(officialShift);
        await context.SaveChangesAsync();

        var updateCourseHandler = new UpdateCourseCommandHandler(context);
        var syncOfferingsHandler = new SyncSemesterCourseOfferingsCommandHandler(context, new SyncSemesterCourseOfferingsCommandValidator());

        // 1. UpdateCourse đổi SemesterId khi đã có OfficialExamSession ở kỳ cũ -> CONFLICT
        var moveSemRes = await updateCourseHandler.Handle(
            new UpdateCourseCommand(course.Id, "SWD392", "Architecture", 3, null, null, 3, 30, 5, true, sem2.Id),
            CancellationToken.None);
        moveSemRes.IsSuccess.Should().BeFalse();
        moveSemRes.Error.Should().StartWith("CONFLICT:");

        // 2. UpdateCourse tắt IsActive = false khi đang có ca thi thật scheduled -> CONFLICT
        var deactivateBlocked = await updateCourseHandler.Handle(
            new UpdateCourseCommand(course.Id, "SWD392", "Architecture", 3, null, null, 3, 30, 5, false, sem1.Id),
            CancellationToken.None);
        deactivateBlocked.IsSuccess.Should().BeFalse();
        deactivateBlocked.Error.Should().StartWith("CONFLICT:");

        // 3. SyncSemesterCourseOfferings tắt offering ở sem1 khi đang có ca thi thật scheduled -> CONFLICT
        var syncBlocked = await syncOfferingsHandler.Handle(
            new SyncSemesterCourseOfferingsCommand(Guid.NewGuid(), sem1.Id, Array.Empty<Guid>()),
            CancellationToken.None);
        syncBlocked.IsSuccess.Should().BeFalse();
        syncBlocked.Error.Should().StartWith("CONFLICT:");

        // 4. Khi kỳ thi đã kết thúc (concluded/completed) -> UpdateCourse tắt IsActive = false phải tắt TẤT CẢ CourseOfferings ở mọi học kỳ
        session.Status = "concluded";
        officialShift.Status = "completed";
        await context.SaveChangesAsync();

        var deactivateOk = await updateCourseHandler.Handle(
            new UpdateCourseCommand(course.Id, "SWD392", "Architecture", 3, null, null, 3, 30, 5, false, sem1.Id),
            CancellationToken.None);
        deactivateOk.IsSuccess.Should().BeTrue(deactivateOk.Error);

        var allOfferings = await context.CourseOfferings.AsNoTracking().Where(o => o.CourseId == course.Id).ToListAsync();
        allOfferings.Should().HaveCount(2);
        allOfferings.Should().OnlyContain(o => !o.IsEnabled);
    }

    [Fact(DisplayName = "WS4-RT: UpdateSemester chặn tắt học kỳ khi còn ca MF-05 CLOSED chưa chốt sổ hoặc phúc khảo mở, cho sửa metadata học kỳ đã tắt, và UpdateUserStatus chặn khóa SV đang JOINED trong ca MF-05 IN_PROGRESS")]
    public async Task RedTeamPanelB_UpdateSemesterClosedShiftAndAppealGuards_AndStudentJoinedGuard()
    {
        await using var context = CreateDbContext();
        var adminId = Guid.NewGuid();
        var activeSem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26RT",
            Name = "Fall 2026 RT",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        var inactiveSem = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "SU26RT",
            Name = "Summer 2026 RT",
            StartDate = new DateOnly(2026, 5, 1),
            EndDate = new DateOnly(2026, 8, 31),
            IsActive = false
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Web API", SemesterId = activeSem.Id, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.joined@fpt.edu.vn", FullName = "SV Joined", Role = UserRole.Student, IsActive = true };
        var cls = new Class { Id = Guid.NewGuid(), Code = "SE1899", Name = "SE1899", CourseId = course.Id, SemesterId = activeSem.Id, IsActive = true };
        var closedUnfinalizedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca CLOSED chưa chốt sổ",
            StartTime = new DateTime(2026, 10, 1, 8, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 10, 1, 9, 0, 0, DateTimeKind.Utc),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "CLOSED",
            IsLocked = false
        };
        var liveInClassShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca đang mở",
            StartTime = new DateTime(2026, 10, 2, 8, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 10, 2, 9, 0, 0, DateTimeKind.Utc),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        var joinedParticipant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = liveInClassShift.Id,
            StudentId = student.Id,
            Status = "JOINED",
            JoinedAt = DateTime.UtcNow
        };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = activeSem.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 10), Status = "concluded" };
        var officialShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "L1", StartTime = new DateTime(2026, 12, 10, 8, 0, 0, DateTimeKind.Utc), EndTime = new DateTime(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc), Status = "completed" };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = officialShift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
        var openAppeal = new AppealRequest { Id = Guid.NewGuid(), TicketId = ticket.Id, StudentId = student.Id, SessionId = session.Id, Reason = "Phúc khảo đang chờ xử lý.", Status = AppealStatus.SubmittedToExamOffice };

        // Học kỳ đã tắt nhưng có ca CLOSED lịch sử vẫn phải cho phép sửa tên (false -> false)
        var oldCls = new Class { Id = Guid.NewGuid(), Code = "SE1800", Name = "SE1800", CourseId = course.Id, SemesterId = inactiveSem.Id, IsActive = true };
        var oldClosedShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = oldCls.Id,
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca cũ",
            StartTime = new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 6, 1, 9, 0, 0, DateTimeKind.Utc),
            TotpSecretKey = "SECRET12345678901234567890123456",
            Status = "CLOSED",
            IsLocked = false
        };

        context.AddRange(activeSem, inactiveSem, course, student, cls, closedUnfinalizedShift, liveInClassShift, joinedParticipant, session, officialShift, ticket, openAppeal, oldCls, oldClosedShift);
        await context.SaveChangesAsync();

        // 1. UpdateUserStatus chặn khóa SV đang JOINED trong ca MF-05 IN_PROGRESS
        var lockStudentRes = await new UpdateUserStatusCommandHandler(context).Handle(
            new UpdateUserStatusCommand(adminId, student.Id, false, "Khóa thử"), CancellationToken.None);
        lockStudentRes.IsSuccess.Should().BeFalse();
        lockStudentRes.Error.Should().StartWith("CONFLICT:");

        // 2. UpdateSemester chặn tắt khi còn ca MF-05 CLOSED chưa chốt sổ
        liveInClassShift.IsLocked = true;
        liveInClassShift.Status = "FINALIZED";
        await context.SaveChangesAsync();

        var semHandler = new UpdateSemesterCommandHandler(context);
        var closeBlockedByClosedShift = await semHandler.Handle(
            new UpdateSemesterCommand(adminId, activeSem.Id, activeSem.Code, activeSem.Name, activeSem.StartDate, activeSem.EndDate, false),
            CancellationToken.None);
        closeBlockedByClosedShift.IsSuccess.Should().BeFalse();
        closeBlockedByClosedShift.Error.Should().StartWith("CONFLICT:");

        // 3. Chốt sổ ca MF-05 rồi nhưng vẫn còn AppealRequest mở -> vẫn chặn CONFLICT
        closedUnfinalizedShift.IsLocked = true;
        closedUnfinalizedShift.Status = "FINALIZED";
        await context.SaveChangesAsync();

        var closeBlockedByAppeal = await semHandler.Handle(
            new UpdateSemesterCommand(adminId, activeSem.Id, activeSem.Code, activeSem.Name, activeSem.StartDate, activeSem.EndDate, false),
            CancellationToken.None);
        closeBlockedByAppeal.IsSuccess.Should().BeFalse();
        closeBlockedByAppeal.Error.Should().StartWith("CONFLICT:");

        // 4. Học kỳ đã tắt (inactiveSem: false -> false) vẫn cho phép sửa tên metadata
        var editInactiveMeta = await semHandler.Handle(
            new UpdateSemesterCommand(adminId, inactiveSem.Id, inactiveSem.Code, "Summer 2026 Renamed", inactiveSem.StartDate, inactiveSem.EndDate, false),
            CancellationToken.None);
        editInactiveMeta.IsSuccess.Should().BeTrue(editInactiveMeta.Error);
        editInactiveMeta.Value.Name.Should().Be("Summer 2026 Renamed");
    }
}
