using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Claims;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CloseInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Commands.FinishStudentInClassExam;
using OralExamination.Application.Features.InClassShifts.Commands.MarkInClassParticipantAbsent;
using OralExamination.Application.Features.InClassShifts.Commands.ReportInClassSecurityEvent;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.SetInClassParticipantHold;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSecurityAlerts;
using OralExamination.Application.Features.InClassShifts.Queries.GetNextInClassFollowUp;
using OralExamination.Application.Features.MockExams.Commands;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamAnswer;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamQuota;
using OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;
using OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Features.InClassShifts;

public sealed class Ct7InClassSecurityAndMockCleanupTests
{
    private sealed class ManualTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _utcNow = initialUtc;

        public override DateTimeOffset GetUtcNow() => _utcNow;

        public void Advance(TimeSpan delta) => _utcNow = _utcNow.Add(delta);
    }

    private static OralExamDbContext CreateDbContext(string? dbName = null)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName ?? Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    private static ControllerContext CreateHttpContext(
        Guid userId,
        string role,
        string? deviceId = null,
        string? remoteIpText = null,
        IPAddress? remoteIp = null,
        string? spoofedForwardedFor = null)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, userId.ToString()),
            new(ClaimTypes.Role, role)
        };
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
        };

        if (!string.IsNullOrWhiteSpace(deviceId))
        {
            httpContext.Request.Headers["X-Device-Id"] = deviceId;
        }

        if (!string.IsNullOrWhiteSpace(spoofedForwardedFor))
        {
            httpContext.Request.Headers["X-Forwarded-For"] = spoofedForwardedFor;
        }

        if (remoteIp is not null)
        {
            httpContext.Connection.RemoteIpAddress = remoteIp;
        }
        else if (!string.IsNullOrWhiteSpace(remoteIpText) && IPAddress.TryParse(remoteIpText, out var parsedIp))
        {
            httpContext.Connection.RemoteIpAddress = parsedIp;
        }

        return new ControllerContext { HttpContext = httpContext };
    }

    private static async Task<(
        User Lecturer,
        User OtherLecturer,
        User DepartmentHead,
        User Admin,
        User Student1,
        User Student2,
        Course Course,
        Class ClassEntity,
        PracticeQuestion Question,
        InClassExamShift Shift)> SeedActiveInClassShiftAsync(OralExamDbContext context, bool hasFollowUp = true)
    {
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer.ct7@fpt.edu.vn",
            FullName = "Giảng viên Phụ Trách",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var otherLecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "colleague.ct7@fpt.edu.vn",
            FullName = "Giảng viên Lớp Khác",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var head = new User
        {
            Id = Guid.NewGuid(),
            Email = "head.ct7@fpt.edu.vn",
            FullName = "Trưởng Bộ Môn",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var admin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin.ct7@fpt.edu.vn",
            FullName = "Quản Trị Viên",
            Role = UserRole.Admin,
            IsActive = true
        };
        var student1 = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv1.ct7@fpt.edu.vn",
            FullName = "Nguyễn Văn Một",
            StudentCode = "SE180101",
            Role = UserRole.Student,
            IsActive = true
        };
        var student2 = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv2.ct7@fpt.edu.vn",
            FullName = "Trần Thị Hai",
            StudentCode = "SE180102",
            Role = UserRole.Student,
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = ".NET 8 Web API",
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var classEntity = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1801-PRN",
            Name = "Lớp SE1801 PRN231",
            CourseId = course.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric PRN231",
            TotalMaxScore = 10.0m,
            IsActive = true
        };
        var criterion = new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "Clean Architecture",
            MaxScore = 10.0m,
            Weight = 1.0m,
            OrderIndex = 1
        };
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Dependency Inversion Principle",
            Content = "Giải thích nguyên lý Dependency Inversion trong Clean Architecture?",
            SampleAnswer = "Module cấp cao không phụ thuộc trực tiếp vào module cấp thấp mà cả hai phụ thuộc vào abstraction.",
            KeyPoints = "[\"DIP\", \"Abstraction\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Kiểm tra Vấn đáp CT-7",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            ExamDurationMinutes = 20,
            TotalQuestionsPerStudent = 1,
            HasFollowUp = hasFollowUp,
            MaxFollowUpQuestions = hasFollowUp ? 1 : 0,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false
        };

        context.Users.AddRange(lecturer, otherLecturer, head, admin, student1, student2);
        context.Courses.Add(course);
        context.CourseLecturers.AddRange(
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = lecturer.Id, AssignedByUserId = head.Id, IsActive = true },
            new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, LecturerUserId = otherLecturer.Id, AssignedByUserId = head.Id, IsActive = true });
        context.Classes.Add(classEntity);
        context.ClassEnrollments.AddRange(
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = classEntity.Id, StudentId = student1.Id, Status = "enrolled" },
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = classEntity.Id, StudentId = student2.Id, Status = "enrolled" });
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(criterion);
        context.PracticeQuestions.Add(question);
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        return (lecturer, otherLecturer, head, admin, student1, student2, course, classEntity, question, shift);
    }

    [Fact(DisplayName = "CT-7.1: Đổi tab / mất focus dưới ngưỡng (< 3 lần và <= 10s) không bắn cảnh báo; lần 3 hoặc > 10s bắn FOCUS_LOSS alert và KHÔNG khóa bài sinh viên")]
    public async Task FocusLoss_AlertsAtThirdOccurrenceOrOverTenSeconds_AndNeverAutoHoldsStudent()
    {
        using var context = CreateDbContext();
        var (_, _, _, _, student1, student2, _, _, question, shift) = await SeedActiveInClassShiftAsync(context);
        var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
        var monitor = new InClassShiftSecurityMonitor(clock);
        var passwordHasher = new Pbkdf2PasswordHasher();
        var queueMock = new Mock<IGradingQueueChannel>();

        var enterHandler = new EnterInClassShiftCommandHandler(
            context,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            passwordHasher,
            monitor);
        var validOtp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);
        (await enterHandler.Handle(new EnterInClassShiftCommand(student1.Id, shift.Id, validOtp, "dev-sv1", "10.0.0.11"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await enterHandler.Handle(new EnterInClassShiftCommand(student2.Id, shift.Id, validOtp, "dev-sv2", "10.0.0.12"), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        var reportHandler = new ReportInClassSecurityEventCommandHandler(context, monitor);

        // Lần 1 & Lần 2 với awayDurationSeconds <= 10s: chưa bắn cảnh báo
        var focus1 = await reportHandler.Handle(
            new ReportInClassSecurityEventCommand(student1.Id, shift.Id, "FOCUS_LOSS", FocusLossCount: 1, AwayDurationSeconds: 4, IpAddress: "10.0.0.11"),
            CancellationToken.None);
        focus1.IsSuccess.Should().BeTrue();
        focus1.Value.Recorded.Should().BeTrue();
        focus1.Value.AlertTriggered.Should().BeFalse();
        focus1.Value.OccurrenceCount.Should().Be(1);

        var focus2 = await reportHandler.Handle(
            new ReportInClassSecurityEventCommand(student1.Id, shift.Id, "FOCUS_LOSS", FocusLossCount: 2, AwayDurationSeconds: 10, IpAddress: "10.0.0.11"),
            CancellationToken.None);
        focus2.IsSuccess.Should().BeTrue();
        focus2.Value.AlertTriggered.Should().BeFalse();
        focus2.Value.OccurrenceCount.Should().Be(2);
        monitor.GetAlerts(shift.Id).Should().BeEmpty();

        // Lần 3: đạt ngưỡng >= 3 lần -> bắn FOCUS_LOSS alert, lưu AuditLog, nhưng KHÔNG tự khóa bài
        var focus3 = await reportHandler.Handle(
            new ReportInClassSecurityEventCommand(student1.Id, shift.Id, "FOCUS_LOSS", FocusLossCount: 3, AwayDurationSeconds: 2, IpAddress: "10.0.0.11"),
            CancellationToken.None);
        focus3.IsSuccess.Should().BeTrue();
        focus3.Value.AlertTriggered.Should().BeTrue();
        focus3.Value.OccurrenceCount.Should().Be(3);
        focus3.Value.Alert.Should().NotBeNull();
        focus3.Value.Alert!.AlertType.Should().Be("FOCUS_LOSS");
        focus3.Value.Alert.StudentCode.Should().Be("SE180101");

        // Cooldown 5s chặn spam dồn dập từ trình duyệt
        var spamFocus4 = await reportHandler.Handle(
            new ReportInClassSecurityEventCommand(student1.Id, shift.Id, "FOCUS_LOSS", FocusLossCount: 4, AwayDurationSeconds: 1, IpAddress: "10.0.0.11"),
            CancellationToken.None);
        spamFocus4.IsSuccess.Should().BeTrue();
        spamFocus4.Value.AlertTriggered.Should().BeFalse();

        // Sinh viên 2 chỉ mất focus 1 lần nhưng rời màn hình 12 giây (> 10s) -> bắn ngay FOCUS_LOSS alert
        var longAway = await reportHandler.Handle(
            new ReportInClassSecurityEventCommand(student2.Id, shift.Id, "TAB_HIDDEN", FocusLossCount: 1, AwayDurationSeconds: 12, IpAddress: "10.0.0.12"),
            CancellationToken.None);
        longAway.IsSuccess.Should().BeTrue();
        longAway.Value.AlertTriggered.Should().BeTrue();
        longAway.Value.Alert!.AlertType.Should().Be("FOCUS_LOSS");
        longAway.Value.Alert.AwayDurationSeconds.Should().Be(12);

        monitor.IsParticipantOnHold(shift.Id, student1.Id, out _).Should().BeFalse();
        monitor.IsParticipantOnHold(shift.Id, student2.Id, out _).Should().BeFalse();

        // Sinh viên 1 vẫn nộp bài bình thường (không bị auto-hold)
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
            context,
            queueMock.Object,
            new SubmitInClassShiftAnswerCommandValidator(),
            monitor);
        var submitRes = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student1.Id, shift.Id, question.Id, "Em trình bày đầy đủ nguyên lý DIP."),
            CancellationToken.None);
        submitRes.IsSuccess.Should().BeTrue(submitRes.Error);

        (await context.AuditLogs.CountAsync(a => a.Action == "IN_CLASS_FOCUS_ALERT" && a.EntityId == shift.Id))
            .Should().Be(2);
    }

    [Fact(DisplayName = "CT-7.2: Sai OTP 4 lần chưa cảnh báo; lần thứ 5 phát OTP_BRUTE_FORCE alert qua SignalR StaffGroup và reset đếm khi nhập đúng")]
    public async Task FailedOtpAttempts_TriggersBruteForceAlertOnFifthAttempt_AndBroadcastsToStaffGroup()
    {
        using var context = CreateDbContext();
        var (_, _, _, _, student1, _, _, _, _, shift) = await SeedActiveInClassShiftAsync(context);
        var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
        var monitor = new InClassShiftSecurityMonitor(clock);
        var passwordHasher = new Pbkdf2PasswordHasher();
        var queueMock = new Mock<IGradingQueueChannel>();

        var enterHandler = new EnterInClassShiftCommandHandler(
            context,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            passwordHasher,
            monitor);

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<EnterInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Returns<EnterInClassShiftCommand, CancellationToken>((cmd, ct) => enterHandler.Handle(cmd, ct));

        var staffClientMock = new Mock<IInClassShiftClient>();
        var clientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        clientsMock.Setup(c => c.Group(InClassShiftHub.StaffGroupName(shift.Id))).Returns(staffClientMock.Object);
        var hubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        hubMock.Setup(h => h.Clients).Returns(clientsMock.Object);

        var controller = new InClassShiftsController(senderMock.Object, hubMock.Object, monitor)
        {
            ControllerContext = CreateHttpContext(
                student1.Id,
                "student",
                "device-otp",
                remoteIpText: "203.0.113.15",
                spoofedForwardedFor: "198.51.100.250-spoofed-header-longer-than-45-characters-for-audit-log")
        };

        // Sai 4 lần đầu: 401 Unauthorized, chưa phát cảnh báo
        for (var attempt = 1; attempt <= 4; attempt++)
        {
            var res = await controller.EnterShift(shift.Id, new EnterInClassShiftRequest("000000"), CancellationToken.None);
            res.Should().BeOfType<UnauthorizedObjectResult>();
        }

        monitor.GetAlerts(shift.Id).Should().BeEmpty();
        staffClientMock.Verify(c => c.InClassSecurityAlert(It.IsAny<object>()), Times.Never);

        // Lần thứ 5 sai: phát OTP_BRUTE_FORCE alert tới StaffGroup
        var fifthRes = await controller.EnterShift(shift.Id, new EnterInClassShiftRequest("000000"), CancellationToken.None);
        fifthRes.Should().BeOfType<UnauthorizedObjectResult>();

        var alerts = monitor.GetAlerts(shift.Id);
        alerts.Should().ContainSingle();
        alerts[0].AlertType.Should().Be("OTP_BRUTE_FORCE");
        alerts[0].Severity.Should().Be("high");
        alerts[0].OccurrenceCount.Should().Be(5);
        alerts[0].IpAddress.Should().Be("203.0.113.15");
        staffClientMock.Verify(c => c.InClassSecurityAlert(It.IsAny<object>()), Times.Once);

        // Nhập đúng OTP: vào ca thành công và reset bộ đếm lỗi hiện tại về 0
        var validOtp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);
        var okRes = await controller.EnterShift(shift.Id, new EnterInClassShiftRequest(validOtp), CancellationToken.None);
        okRes.Should().BeOfType<OkObjectResult>();

        clock.Advance(TimeSpan.FromSeconds(15));
        var typoAfterReset = await controller.EnterShift(shift.Id, new EnterInClassShiftRequest("000000"), CancellationToken.None);
        typoAfterReset.Should().BeOfType<UnauthorizedObjectResult>();
        monitor.GetAlerts(shift.Id).Should().ContainSingle("chuỗi đếm sai đã reset về 0 sau lần nhập đúng OTP");
    }

    [Fact(DisplayName = "CT-7.3: Vào ca bằng device-A, /resume bằng device-A không cảnh báo; /resume bằng device-B vẫn cho làm tiếp nhưng phát RESUME_DEVICE_MISMATCH alert kèm thiết bị & IP")]
    public async Task ResumeShift_SameDeviceProducesNoAlert_DifferentDeviceAllowsResumeAndEmitsMismatchAlert()
    {
        using var context = CreateDbContext();
        var (_, _, _, _, student1, _, _, _, _, shift) = await SeedActiveInClassShiftAsync(context);
        var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
        var monitor = new InClassShiftSecurityMonitor(clock);
        var queueMock = new Mock<IGradingQueueChannel>();

        var enterHandler = new EnterInClassShiftCommandHandler(
            context,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            new Pbkdf2PasswordHasher(),
            monitor);
        var resumeHandler = new ResumeInClassShiftCommandHandler(context, queueMock.Object, monitor);

        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<EnterInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Returns<EnterInClassShiftCommand, CancellationToken>((cmd, ct) => enterHandler.Handle(cmd, ct));
        senderMock.Setup(s => s.Send(It.IsAny<ResumeInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Returns<ResumeInClassShiftCommand, CancellationToken>((cmd, ct) => resumeHandler.Handle(cmd, ct));

        var staffClientMock = new Mock<IInClassShiftClient>();
        var clientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        clientsMock.Setup(c => c.Group(InClassShiftHub.StaffGroupName(shift.Id))).Returns(staffClientMock.Object);
        var hubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        hubMock.Setup(h => h.Clients).Returns(clientsMock.Object);

        var controller = new InClassShiftsController(senderMock.Object, hubMock.Object, monitor)
        {
            ControllerContext = CreateHttpContext(student1.Id, "student", "device-A", "10.10.0.21")
        };

        var validOtp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);
        var enterRes = await controller.EnterShift(shift.Id, new EnterInClassShiftRequest(validOtp), CancellationToken.None);
        enterRes.Should().BeOfType<OkObjectResult>();

        // Resume trên cùng device-A: thành công, 0 cảnh báo
        var sameDeviceResume = await controller.ResumeShift(shift.Id, CancellationToken.None);
        sameDeviceResume.Should().BeOfType<OkObjectResult>();
        monitor.GetAlerts(shift.Id).Should().BeEmpty();
        staffClientMock.Verify(c => c.InClassSecurityAlert(It.IsAny<object>()), Times.Never);

        // Resume trên device-B từ IP khác: VẪN cho vào làm bài (200 OK), đồng thời phát RESUME_DEVICE_MISMATCH alert
        controller.ControllerContext = CreateHttpContext(student1.Id, "student", "device-B", "172.20.10.99");
        var diffDeviceResume = await controller.ResumeShift(shift.Id, CancellationToken.None);
        var resumeOk = diffDeviceResume.Should().BeOfType<OkObjectResult>().Subject;
        var resumeDto = resumeOk.Value.Should().BeOfType<JoinInClassShiftResponse>().Subject;
        resumeDto.StudentId.Should().Be(student1.Id);
        resumeDto.TimedOut.Should().BeFalse();

        var alerts = monitor.GetAlerts(shift.Id);
        alerts.Should().ContainSingle();
        alerts[0].AlertType.Should().Be("RESUME_DEVICE_MISMATCH");
        alerts[0].Severity.Should().Be("high");
        alerts[0].DeviceId.Should().Be("device-B");
        alerts[0].IpAddress.Should().Be("172.20.10.99");
        alerts[0].Message.Should().Contain("device-B");
        alerts[0].Message.Should().Contain("device-A");
        alerts[0].Message.Should().Contain("172.20.10.99");

        staffClientMock.Verify(c => c.InClassSecurityAlert(It.IsAny<object>()), Times.Once);
        (await context.AuditLogs.CountAsync(a => a.Action == "IN_CLASS_RESUME_DEVICE_ALERT" && a.EntityId == shift.Id))
            .Should().Be(1);

        // Cold-Start Hydration sau khi container API restart:
        // Instance monitor mới tinh vẫn nhớ InitialDeviceId = "device-A" từ AuditLogs (bắt được device-C mismatch)
        // và khôi phục đầy đủ danh sách cảnh báo lịch sử cả khi ca đã chuyển sang CLOSED!
        var restartedMonitor = new InClassShiftSecurityMonitor(clock);
        var restartedResumeHandler = new ResumeInClassShiftCommandHandler(context, queueMock.Object, restartedMonitor);
        clock.Advance(TimeSpan.FromSeconds(15));
        var postRestartResume = await restartedResumeHandler.Handle(
            new ResumeInClassShiftCommand(
                student1.Id,
                shift.Id,
                DeviceId: "device-C",
                ClientIpAddress: new string('f', 64)), // Kiểm chứng kẹp cứng <= 45 ký tự khớp VARCHAR(45) của audit_logs.ip_address
            CancellationToken.None);
        postRestartResume.IsSuccess.Should().BeTrue();

        var postRestartAlerts = restartedMonitor.GetAlerts(shift.Id);
        postRestartAlerts.Should().HaveCount(2);
        postRestartAlerts[0].DeviceId.Should().Be("device-C");
        postRestartAlerts[0].IpAddress.Should().HaveLength(IInClassShiftSecurityMonitor.MaxAuditIpAddressLength);
        postRestartAlerts[0].Message.Should().Contain("device-A");

        var allShiftAuditIps = await context.AuditLogs
            .AsNoTracking()
            .Where(a => a.EntityId == shift.Id && a.IpAddress != null)
            .Select(a => a.IpAddress!)
            .ToListAsync();
        allShiftAuditIps.Should().OnlyContain(ip => ip.Length <= 45);

        // Kể cả sau khi đóng ca (CLOSED) và tạo monitor thứ 3 mới tinh, GetInClassShiftSecurityAlertsQuery vẫn nạp đủ lịch sử cảnh báo từ AuditLogs
        var trackedShift = await context.InClassExamShifts.SingleAsync(s => s.Id == shift.Id);
        trackedShift.Status = "CLOSED";
        await context.SaveChangesAsync();

        var closedColdMonitor = new InClassShiftSecurityMonitor(clock);
        var alertsQueryHandler = new GetInClassShiftSecurityAlertsQueryHandler(context, closedColdMonitor);
        var lecturerId = (await context.Classes.Where(c => c.Id == trackedShift.ClassId).Select(c => c.LecturerId).SingleAsync())!.Value;
        var hydratedClosedAlerts = await alertsQueryHandler.Handle(
            new GetInClassShiftSecurityAlertsQuery(lecturerId, shift.Id),
            CancellationToken.None);
        hydratedClosedAlerts.IsSuccess.Should().BeTrue();
        hydratedClosedAlerts.Value.Should().HaveCount(2);
    }

    [Fact(DisplayName = "CT-7.4: Tạm khóa / mở khóa thủ công chỉ cho phép Class.LecturerId, chặn Submit/FollowUp/Finish với PARTICIPANT_ON_HOLD (403), tự mở khi đóng ca/vắng mặt và khôi phục Cold-Start từ AuditLogs")]
    public async Task ParticipantHold_EnforcesOwnerRbac_BlocksStudentMutations_ReleasesOnClose_AndHydratesFromAuditLogs()
    {
        using var context = CreateDbContext();
        var (lecturer, otherLecturer, head, admin, student1, student2, _, _, question, shift) =
            await SeedActiveInClassShiftAsync(context, hasFollowUp: true);
        var monitor = new InClassShiftSecurityMonitor();
        var queueMock = new Mock<IGradingQueueChannel>();

        var enterHandler = new EnterInClassShiftCommandHandler(
            context,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            new Pbkdf2PasswordHasher(),
            monitor);
        var validOtp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);
        (await enterHandler.Handle(new EnterInClassShiftCommand(student1.Id, shift.Id, validOtp), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await enterHandler.Handle(new EnterInClassShiftCommand(student2.Id, shift.Id, validOtp), CancellationToken.None))
            .IsSuccess.Should().BeTrue();

        // Sinh viên 1 nộp sẵn câu chính trước khi bị tạm khóa để kiểm thử chặn cả GetNextInClassFollowUp
        var preHoldSubmission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student1.Id,
            QuestionId = question.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            Transcript = "Câu trả lời chính trước khi bị tạm khóa",
            FollowUpPrompt = "Hãy nêu ví dụ thực tế về DIP trong ASP.NET Core DI?",
            Status = "AI_GRADED",
            AiScore = 7.5m,
            FinalScore = 7.5m,
            SubmittedAt = DateTime.UtcNow
        };
        context.InClassExamSubmissions.Add(preHoldSubmission);
        await context.SaveChangesAsync();

        var holdHandler = new SetInClassParticipantHoldCommandHandler(context, monitor);

        // 1. RBAC: Giảng viên khác, Trưởng BM, Admin đều bị chặn 403 LecturerNotAuthorized
        foreach (var unauthorizedActor in new[] { otherLecturer.Id, head.Id, admin.Id })
        {
            var denied = await holdHandler.Handle(
                new SetInClassParticipantHoldCommand(unauthorizedActor, shift.Id, student1.Id, IsOnHold: true, Reason: "Kiểm tra trái quyền"),
                CancellationToken.None);
            denied.IsSuccess.Should().BeFalse();
            denied.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
        }

        // 2. Class.LecturerId tạm khóa bài làm của student1 và student2 qua Controller -> phát SignalR tới StudentGroup & StaffGroup
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<SetInClassParticipantHoldCommand>(), It.IsAny<CancellationToken>()))
            .Returns<SetInClassParticipantHoldCommand, CancellationToken>((cmd, ct) => holdHandler.Handle(cmd, ct));
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(
            context,
            queueMock.Object,
            new SubmitInClassShiftAnswerCommandValidator(),
            monitor);
        senderMock.Setup(s => s.Send(It.IsAny<SubmitInClassShiftAnswerCommand>(), It.IsAny<CancellationToken>()))
            .Returns<SubmitInClassShiftAnswerCommand, CancellationToken>((cmd, ct) => submitHandler.Handle(cmd, ct));

        var studentClientMock = new Mock<IInClassShiftClient>();
        var staffClientMock = new Mock<IInClassShiftClient>();
        var clientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        clientsMock.Setup(c => c.Group(InClassShiftHub.StudentGroupName(shift.Id, student1.Id))).Returns(studentClientMock.Object);
        clientsMock.Setup(c => c.Group(InClassShiftHub.StudentGroupName(shift.Id, student2.Id))).Returns(new Mock<IInClassShiftClient>().Object);
        clientsMock.Setup(c => c.Group(InClassShiftHub.StaffGroupName(shift.Id))).Returns(staffClientMock.Object);
        var hubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        hubMock.Setup(h => h.Clients).Returns(clientsMock.Object);

        var lecturerController = new InClassShiftsController(senderMock.Object, hubMock.Object, monitor)
        {
            ControllerContext = CreateHttpContext(lecturer.Id, "lecturer")
        };

        var holdHttpRes = await lecturerController.SetParticipantHold(
            shift.Id,
            student1.Id,
            new SetInClassParticipantHoldRequest(IsOnHold: true, Reason: "Nghi vấn mở tài liệu tab khác"),
            CancellationToken.None);
        var holdOk = holdHttpRes.Should().BeOfType<OkObjectResult>().Subject;
        var holdDto = holdOk.Value.Should().BeOfType<InClassParticipantHoldStateDto>().Subject;
        holdDto.IsOnHold.Should().BeTrue();
        holdDto.Reason.Should().Be("Nghi vấn mở tài liệu tab khác");
        studentClientMock.Verify(c => c.InClassParticipantHoldChanged(It.IsAny<object>()), Times.Once);
        staffClientMock.Verify(c => c.InClassParticipantHoldChanged(It.IsAny<object>()), Times.Once);

        // Kiểm tra bất biến 3NF: cột Status của InClassShiftParticipant tuyệt đối KHÔNG bị gán giá trị lạ ngoài check constraint
        var dbParticipant1 = await context.InClassShiftParticipants.AsNoTracking()
            .SingleAsync(p => p.ShiftId == shift.Id && p.StudentId == student1.Id);
        dbParticipant1.Status.Should().Be("JOINED");

        // Cũng tạm khóa student2 để kiểm thử giải phóng tự động khi đóng ca
        (await holdHandler.Handle(
            new SetInClassParticipantHoldCommand(lecturer.Id, shift.Id, student2.Id, IsOnHold: true, Reason: "Đối chiếu thẻ SV"),
            CancellationToken.None)).IsSuccess.Should().BeTrue();

        // 3. GetInClassShiftById: Giảng viên thấy SecurityAlerts != null & IsOnHold = true; Sinh viên thấy IsOnHold = true nhưng SecurityAlerts == null
        var detailHandler = new GetInClassShiftByIdQueryHandler(context, monitor);
        var lecturerDetail = await detailHandler.Handle(new GetInClassShiftByIdQuery(lecturer.Id, shift.Id), CancellationToken.None);
        lecturerDetail.IsSuccess.Should().BeTrue();
        lecturerDetail.Value.SecurityAlerts.Should().NotBeNull();
        lecturerDetail.Value.Participants.Single(p => p.StudentId == student1.Id).IsOnHold.Should().BeTrue();

        var studentDetail = await detailHandler.Handle(new GetInClassShiftByIdQuery(student1.Id, shift.Id), CancellationToken.None);
        studentDetail.IsSuccess.Should().BeTrue();
        studentDetail.Value.SecurityAlerts.Should().BeNull("sinh viên không được đọc danh sách cảnh báo an ninh của lớp");
        studentDetail.Value.Participants.Single().IsOnHold.Should().BeTrue();
        studentDetail.Value.Participants.Single().HoldReason.Should().Be("Nghi vấn mở tài liệu tab khác");

        // 4. Khi đang IsOnHold == true: SubmitInClassShiftAnswer, GetNextInClassFollowUp và FinishStudentInClassExam đều bị chặn FORBIDDEN: PARTICIPANT_ON_HOLD (403)
        var studentController = new InClassShiftsController(senderMock.Object, hubMock.Object, monitor)
        {
            ControllerContext = CreateHttpContext(student1.Id, "student")
        };
        var blockedSubmitHttp = await studentController.SubmitAnswer(
            shift.Id,
            new SubmitInClassAnswerRequest(question.Id, "Trả lời câu phụ", IsFollowUp: true, ParentSubmissionId: preHoldSubmission.Id, FollowUpIndex: 1),
            CancellationToken.None);
        var forbiddenProblemObj = blockedSubmitHttp.Should().BeOfType<ObjectResult>().Subject;
        forbiddenProblemObj.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        var forbiddenProblem = forbiddenProblemObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        forbiddenProblem.Extensions["errorCode"].Should().Be("PARTICIPANT_ON_HOLD");
        forbiddenProblem.Detail.Should().Contain("Nghi vấn mở tài liệu tab khác");

        var followUpHandler = new GetNextInClassFollowUpQueryHandler(context, securityMonitor: monitor);
        var blockedFollowUp = await followUpHandler.Handle(
            new GetNextInClassFollowUpQuery(student1.Id, shift.Id, preHoldSubmission.Id),
            CancellationToken.None);
        blockedFollowUp.IsSuccess.Should().BeFalse();
        blockedFollowUp.Error.Should().StartWith("FORBIDDEN: PARTICIPANT_ON_HOLD:");

        var finishHandler = new FinishStudentInClassExamCommandHandler(context, queueMock.Object, monitor);
        var blockedFinish = await finishHandler.Handle(
            new FinishStudentInClassExamCommand(student1.Id, shift.Id),
            CancellationToken.None);
        blockedFinish.IsSuccess.Should().BeFalse();
        blockedFinish.Error.Should().StartWith("FORBIDDEN: PARTICIPANT_ON_HOLD:");

        // 5. Cold-Start Hydration: Khởi tạo instance InClassShiftSecurityMonitor mới tinh (RAM rỗng) -> tự động khôi phục IsOnHold = true từ AuditLogs
        var coldStartMonitor = new InClassShiftSecurityMonitor();
        var coldStartFinishHandler = new FinishStudentInClassExamCommandHandler(context, queueMock.Object, coldStartMonitor);
        var coldStartBlocked = await coldStartFinishHandler.Handle(
            new FinishStudentInClassExamCommand(student1.Id, shift.Id),
            CancellationToken.None);
        coldStartBlocked.IsSuccess.Should().BeFalse();
        coldStartBlocked.Error.Should().StartWith("FORBIDDEN: PARTICIPANT_ON_HOLD:");
        coldStartBlocked.Error.Should().Contain("Nghi vấn mở tài liệu tab khác");

        // 6. Giảng viên mở khóa (IsOnHold = false) cho student1 -> nộp câu phụ và hoàn tất bài bình thường
        var unholdRes = await holdHandler.Handle(
            new SetInClassParticipantHoldCommand(lecturer.Id, shift.Id, student1.Id, IsOnHold: false),
            CancellationToken.None);
        unholdRes.IsSuccess.Should().BeTrue();
        unholdRes.Value.IsOnHold.Should().BeFalse();

        var allowedFollowUpSubmit = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(
                student1.Id,
                shift.Id,
                question.Id,
                "Em bổ sung ví dụ đăng ký IServiceCollection trong ASP.NET Core.",
                IsFollowUp: true,
                ParentSubmissionId: preHoldSubmission.Id,
                FollowUpIndex: 1),
            CancellationToken.None);
        allowedFollowUpSubmit.IsSuccess.Should().BeTrue(allowedFollowUpSubmit.Error);

        // 7. Đóng ca tự động giải phóng hold của student2, thu bài cuối ca và FinalizeInClassShiftGrades không bị deadlock
        var closeHandler = new CloseInClassShiftCommandHandler(context, queueMock.Object, monitor);
        var closeRes = await closeHandler.Handle(new CloseInClassShiftCommand(lecturer.Id, shift.Id), CancellationToken.None);
        closeRes.IsSuccess.Should().BeTrue(closeRes.Error);
        monitor.IsParticipantOnHold(shift.Id, student2.Id, out _).Should().BeFalse("đóng ca phải tự động gỡ toàn bộ hold");

        await InClassShiftAutoSubmit.SubmitMissingAsync(context, queueMock.Object, CancellationToken.None, shift.Id, respectClosedGrace: false);
        var ungradedSubs = await context.InClassExamSubmissions.Where(s => s.ShiftId == shift.Id && !s.FinalScore.HasValue).ToListAsync();
        foreach (var sub in ungradedSubs)
        {
            sub.AiScore = 6.0m;
            sub.FinalScore = 6.0m;
            sub.Status = "AI_GRADED";
            sub.GradedAt = DateTime.UtcNow;
        }
        await context.SaveChangesAsync();

        var finalizeHandler = new FinalizeInClassShiftGradesCommandHandler(context, queueMock.Object);
        var finalizeRes = await finalizeHandler.Handle(new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value.Status.Should().Be("FINALIZED");
        finalizeRes.Value.IsLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "CT-7.5: InClassShiftPassword.PlainCode lưu [REDACTED] (10 ký tự), không lưu OTP rõ, và xác thực fallback qua PasswordHash hoạt động chính xác")]
    public async Task ShiftPassword_StoresRedactedPlainCode_AndVerifiesFallbackViaPbkdf2PasswordHash()
    {
        using var context = CreateDbContext();
        var (lecturer, _, _, _, student1, _, _, _, _, shift) = await SeedActiveInClassShiftAsync(context);
        var passwordHasher = new Pbkdf2PasswordHasher();
        var monitor = new InClassShiftSecurityMonitor();
        var queueMock = new Mock<IGradingQueueChannel>();

        // 1. Giảng viên lấy mã OTP hiện tại -> nhận 6 chữ số để chiếu màn hình nhưng DB chỉ lưu "[REDACTED]"
        var currentPwdHandler = new GetInClassShiftCurrentPasswordQueryHandler(context, passwordHasher);
        var pwdResult = await currentPwdHandler.Handle(new GetInClassShiftCurrentPasswordQuery(lecturer.Id, shift.Id), CancellationToken.None);

        pwdResult.IsSuccess.Should().BeTrue();
        var displayedOtp = pwdResult.Value.CurrentPassword;
        displayedOtp.Should().HaveLength(6);
        displayedOtp.Should().NotBe(TotpPasswordHelper.RedactedPlainCode);

        var savedRow = await context.InClassShiftPasswords.AsNoTracking().SingleAsync(p => p.ShiftId == shift.Id);
        savedRow.PlainCode.Should().Be(TotpPasswordHelper.RedactedPlainCode);
        savedRow.PlainCode.Length.Should().Be(10);
        TotpPasswordHelper.VerifyPbkdf2Hash(displayedOtp, savedRow.PasswordHash).Should().BeTrue();

        // 2. Xoay TotpSecretKey của ca thi để nhánh #1 (thuật toán TOTP trực tiếp) không khớp, buộc EnterInClassShift đi vào nhánh #2 (fallback InClassShiftPasswords)
        var trackedShift = await context.InClassExamShifts.SingleAsync(s => s.Id == shift.Id);
        trackedShift.TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32);
        await context.SaveChangesAsync();

        var enterHandler = new EnterInClassShiftCommandHandler(
            context,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            passwordHasher: null, // Kiểm chứng cả khi không truyền IPasswordHasher vẫn verify qua TotpPasswordHelper.VerifyPbkdf2Hash
            securityMonitor: monitor);

        // Cố tình gửi chuỗi "[REDACTED]" làm OTP -> bị từ chối ở Validator/Handler
        var redactedAttempt = await enterHandler.Handle(
            new EnterInClassShiftCommand(student1.Id, shift.Id, TotpPasswordHelper.RedactedPlainCode),
            CancellationToken.None);
        redactedAttempt.IsSuccess.Should().BeFalse();

        // Gửi đúng mã OTP 6 chữ số -> xác thực thành công qua PasswordHash PBKDF2-SHA256!
        var validFallbackAttempt = await enterHandler.Handle(
            new EnterInClassShiftCommand(student1.Id, shift.Id, displayedOtp),
            CancellationToken.None);
        validFallbackAttempt.IsSuccess.Should().BeTrue(validFallbackAttempt.Error);
        validFallbackAttempt.Value.StudentId.Should().Be(student1.Id);
    }

    [Theory(DisplayName = "CT-7.6A: MockExamsController ánh xạ chuẩn các tiền tố errorCode cố định sang đúng HTTP Status & ProblemDetails.Extensions[errorCode]")]
    [InlineData("NOT_FOUND: Không tìm thấy ca thi thử.", StatusCodes.Status404NotFound, null)]
    [InlineData("FORBIDDEN: Bạn không có quyền truy cập ca thi này.", StatusCodes.Status403Forbidden, null)]
    [InlineData("CONFLICT: Ca thi đã kết thúc.", StatusCodes.Status409Conflict, null)]
    [InlineData("SESSION_EXPIRED: Ca thi đã hết thời gian làm bài.", StatusCodes.Status410Gone, "SESSION_EXPIRED")]
    [InlineData("VOICE_ONLY_MODE: Môn học này chỉ cho phép trả lời bằng giọng nói.", StatusCodes.Status422UnprocessableEntity, "VOICE_ONLY_MODE")]
    [InlineData("VALIDATION: Câu hỏi không thuộc đề thi này.", StatusCodes.Status400BadRequest, null)]
    public async Task MockExamsController_MapsStandardizedErrorCodes_Correctly(
        string handlerError,
        int expectedStatusCode,
        string? expectedSpecificExtensionCode)
    {
        var studentId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SubmitMockExamAnswerResponse>.Failure(handlerError));

        var controller = new MockExamsController(senderMock.Object)
        {
            ControllerContext = CreateHttpContext(studentId, "student")
        };

        var result = await controller.SubmitAnswer(
            sessionId,
            new SubmitMockExamAnswerFormRequest
            {
                QuestionId = Guid.NewGuid(),
                TimeTakenSeconds = 15,
                Transcript = "Câu trả lời kiểm thử"
            },
            CancellationToken.None);

        var objResult = result.Should().BeAssignableTo<ObjectResult>().Subject;
        objResult.StatusCode.Should().Be(expectedStatusCode);
        var problem = objResult.Value.Should().BeAssignableTo<ProblemDetails>().Subject;
        problem.Detail.Should().NotContain(handlerError.Split(':')[0] + ":");

        if (expectedSpecificExtensionCode is not null)
        {
            problem.Extensions.Should().ContainKey("errorCode");
            problem.Extensions["errorCode"].Should().Be(expectedSpecificExtensionCode);
        }
    }

    [Fact(DisplayName = "CT-7.6B: MockExamsController ánh xạ QUOTA_EXCEEDED sang 429 kèm errorCode=QUOTA_EXCEEDED và chặn SubmitMockExamAnswer (SESSION_EXPIRED) khi ExpiresAt vượt trần StartedAt + BaseDuration + 15p")]
    public async Task MockExams_Quota429AndPauseCeiling15Minutes_BlocksInflatedExpiresAtEvenWhenUnpaused()
    {
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var questionId = Guid.NewGuid();

        // 1. Kiểm chứng QUOTA_EXCEEDED -> 429 + errorCode = QUOTA_EXCEEDED
        var quotaSenderMock = new Mock<ISender>();
        quotaSenderMock.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure("QUOTA_EXCEEDED: Đã dùng hết 3/3 lượt thi thử hôm nay."));
        var quotaController = new MockExamsController(quotaSenderMock.Object)
        {
            ControllerContext = CreateHttpContext(studentId, "student")
        };
        var quotaRes = await quotaController.StartSession(new StartMockExamRequest(courseId, false), CancellationToken.None);
        var quotaObj = quotaRes.Should().BeOfType<ObjectResult>().Subject;
        quotaObj.StatusCode.Should().Be(StatusCodes.Status429TooManyRequests);
        quotaObj.Value.Should().BeAssignableTo<ProblemDetails>().Which.Extensions["errorCode"].Should().Be("QUOTA_EXCEEDED");

        // 2. Kiểm chứng kẹp trần tổng thời gian pause 15 phút (StartedAt + BaseDuration 30p + 15p = StartedAt + 45p)
        // ngay cả khi PausedAt == null nhưng ExpiresAt đã bị phình quá trần (StartedAt + 70p > now, trong khi StartedAt + 45p + 10s grace < now)
        using var context = CreateDbContext();
        var now = DateTime.UtcNow;
        var startedAt = now.AddMinutes(-46); // Đã trôi qua 46 phút > (30 + 15) phút + 10s grace
        var inflatedExpiresAt = startedAt.AddMinutes(70); // Phình giả lên còn +24 phút nếu không kẹp trần

        context.Courses.Add(new Course
        {
            Id = courseId,
            Code = "SWD392",
            Name = "Software Architecture",
            MockExamDurationMinutes = 30,
            IsActive = true
        });
        context.ExamStructures.Add(new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CreatedBy = studentId,
            Name = "Mock Structure 30m",
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        });

        var session = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            HasFollowUp = false,
            StartedAt = startedAt,
            ExpiresAt = inflatedExpiresAt,
            PausedAt = null,
            Status = "in_progress"
        };
        session.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            OrderIndex = 1,
            Status = "pending"
        });
        context.MockExamSessions.Add(session);
        await context.SaveChangesAsync();

        var clampedExpiry = MockExamClockHelper.ResolveEffectiveExpirationUtc(session, now, baseDurationMinutes: 30);
        clampedExpiry.Should().Be(startedAt.AddMinutes(30 + MockExamClockHelper.MaxPauseExtensionMinutes));

        var sttMock = new Mock<ISpeechToTextService>();
        var answerHandler = new SubmitMockExamAnswerCommandHandler(context, sttMock.Object);
        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("late-audio"));

        var submitRes = await answerHandler.Handle(
            new SubmitMockExamAnswerCommand(
                SessionId: session.Id,
                StudentId: studentId,
                QuestionId: questionId,
                AudioStream: audioStream,
                FileName: "late.webm",
                ContentType: "audio/webm",
                TimeTakenSeconds: 20),
            CancellationToken.None);

        submitRes.IsSuccess.Should().BeFalse();
        submitRes.Error.Should().StartWith("SESSION_EXPIRED:");

        // Qua MockExamsController phải trả 410 Gone kèm errorCode = SESSION_EXPIRED
        var answerSenderMock = new Mock<ISender>();
        answerSenderMock.Setup(s => s.Send(It.IsAny<SubmitMockExamAnswerCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(submitRes);
        var answerController = new MockExamsController(answerSenderMock.Object)
        {
            ControllerContext = CreateHttpContext(studentId, "student")
        };

        var httpExpired = await answerController.SubmitAnswer(
            session.Id,
            new SubmitMockExamAnswerFormRequest { QuestionId = questionId, TimeTakenSeconds = 20, Transcript = "Late" },
            CancellationToken.None);
        var goneObj = httpExpired.Should().BeOfType<ObjectResult>().Subject;
        goneObj.StatusCode.Should().Be(StatusCodes.Status410Gone);
        goneObj.Value.Should().BeAssignableTo<ProblemDetails>().Which.Extensions["errorCode"].Should().Be("SESSION_EXPIRED");
    }

    [Fact(DisplayName = "CT-7.7 (M3 T3): PauseSession vượt trần 15p trả 409 PAUSE_CAP_EXCEEDED, EnterShift sai OTP trả 401 INVALID_OTP tiếng Việt sạch, và body deviceId hoạt động khi thiếu header X-Device-Id")]
    public async Task PauseCap409_InvalidOtp401_AndBodyDeviceIdWithoutHeader_WorkCleanly()
    {
        // 1. MockExamsController.PauseSession khi đã dùng hết trần cộng bù tạm dừng -> HTTP 409 + Extensions["errorCode"] == "PAUSE_CAP_EXCEEDED"
        using var mockDb = CreateDbContext();
        var studentId = Guid.NewGuid();
        var courseId = Guid.NewGuid();
        var now = DateTime.UtcNow;
        var startedAt = now.AddMinutes(-20);
        var maxAllowedExpiresAt = startedAt.AddMinutes(30 + MockExamClockHelper.MaxPauseExtensionMinutes);

        mockDb.Courses.Add(new Course
        {
            Id = courseId,
            Code = "PRN231",
            Name = ".NET 8",
            MockExamDurationMinutes = 30,
            IsActive = true
        });
        mockDb.ExamStructures.Add(new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            CreatedBy = studentId,
            Name = "Mock 30m",
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        });
        var mockSession = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = studentId,
            CourseId = courseId,
            HasFollowUp = false,
            StartedAt = startedAt,
            ExpiresAt = maxAllowedExpiresAt,
            PausedAt = null,
            Status = "in_progress"
        };
        mockDb.MockExamSessions.Add(mockSession);
        await mockDb.SaveChangesAsync();

        var pauseHandler = new PauseMockExamSessionCommandHandler(mockDb);
        var pauseSenderMock = new Mock<ISender>();
        pauseSenderMock.Setup(s => s.Send(It.IsAny<PauseMockExamSessionCommand>(), It.IsAny<CancellationToken>()))
            .Returns<PauseMockExamSessionCommand, CancellationToken>((cmd, ct) => pauseHandler.Handle(cmd, ct));

        var mockController = new MockExamsController(pauseSenderMock.Object)
        {
            ControllerContext = CreateHttpContext(studentId, "student")
        };

        var pauseRes = await mockController.PauseSession(mockSession.Id, CancellationToken.None);
        var pauseConflict = pauseRes.Should().BeOfType<ConflictObjectResult>().Subject;
        pauseConflict.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var pauseProblem = pauseConflict.Value.Should().BeAssignableTo<ProblemDetails>().Subject;
        pauseProblem.Extensions.Should().ContainKey("errorCode");
        pauseProblem.Extensions["errorCode"].Should().Be("PAUSE_CAP_EXCEEDED");
        pauseProblem.Detail.Should().NotContain("CONFLICT:");
        pauseProblem.Detail.Should().NotContain("PAUSE_CAP_EXCEEDED:");

        // 2. InClassShiftsController.EnterShift sai OTP -> 401 + Extensions["errorCode"] == "INVALID_OTP" + Detail tiếng Việt sạch
        using var shiftDb = CreateDbContext();
        var (_, _, _, _, student1, _, _, _, _, shift) = await SeedActiveInClassShiftAsync(shiftDb);
        var monitor = new InClassShiftSecurityMonitor();
        var queueMock = new Mock<IGradingQueueChannel>();
        var enterHandler = new EnterInClassShiftCommandHandler(
            shiftDb,
            new EnterInClassShiftCommandValidator(),
            queueMock.Object,
            new Pbkdf2PasswordHasher(),
            monitor);
        var resumeHandler = new ResumeInClassShiftCommandHandler(shiftDb, queueMock.Object, monitor);

        var shiftSenderMock = new Mock<ISender>();
        shiftSenderMock.Setup(s => s.Send(It.IsAny<EnterInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Returns<EnterInClassShiftCommand, CancellationToken>((cmd, ct) => enterHandler.Handle(cmd, ct));
        shiftSenderMock.Setup(s => s.Send(It.IsAny<ResumeInClassShiftCommand>(), It.IsAny<CancellationToken>()))
            .Returns<ResumeInClassShiftCommand, CancellationToken>((cmd, ct) => resumeHandler.Handle(cmd, ct));

        var staffClientMock = new Mock<IInClassShiftClient>();
        var clientsMock = new Mock<IHubClients<IInClassShiftClient>>();
        clientsMock.Setup(c => c.Group(InClassShiftHub.StaffGroupName(shift.Id))).Returns(staffClientMock.Object);
        var hubMock = new Mock<IHubContext<InClassShiftHub, IInClassShiftClient>>();
        hubMock.Setup(h => h.Clients).Returns(clientsMock.Object);

        var shiftController = new InClassShiftsController(shiftSenderMock.Object, hubMock.Object, monitor)
        {
            ControllerContext = CreateHttpContext(student1.Id, "student", deviceId: null, remoteIpText: "10.20.0.10")
        };

        var badOtpResult = await shiftController.EnterShift(
            shift.Id,
            new EnterInClassShiftRequest("000000", DeviceId: "body-device-A"),
            CancellationToken.None);
        var unauthObj = badOtpResult.Should().BeOfType<UnauthorizedObjectResult>().Subject;
        unauthObj.StatusCode.Should().Be(StatusCodes.Status401Unauthorized);
        var otpProblem = unauthObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        otpProblem.Extensions.Should().ContainKey("errorCode");
        otpProblem.Extensions["errorCode"].Should().Be("INVALID_OTP");
        otpProblem.Detail.Should().Be("Mã OTP không chính xác hoặc đã hết hạn (chu kỳ 5 phút).");
        otpProblem.Detail.Should().NotContain("INVALID_OTP:");

        // 3. Omitting X-Device-Id header: EnterShift dùng DeviceId từ JSON body (dù stream Request.Body đã đọc xong bởi [FromBody])
        // và ResumeShift đọc deviceId từ JSON body không lỗi JsonException, phát hiện đổi thiết bị body-device-A -> body-device-B!
        var validOtp = TotpPasswordHelper.GenerateCode(shift.TotpSecretKey);
        var enterJsonBytes = Encoding.UTF8.GetBytes($"{{\"otpCode\":\"{validOtp}\",\"deviceId\":\"body-device-A\"}}");
        var enterContext = CreateHttpContext(student1.Id, "student", deviceId: null, remoteIpText: "10.20.0.10");
        enterContext.HttpContext.Request.ContentType = "application/json";
        enterContext.HttpContext.Request.ContentLength = enterJsonBytes.Length;
        enterContext.HttpContext.Request.Body = new MemoryStream(enterJsonBytes);
        enterContext.HttpContext.Request.Body.Position = enterJsonBytes.Length; // Giả lập ASP.NET Core đã đọc xong body khi bind [FromBody]
        shiftController.ControllerContext = enterContext;

        var enterOk = await shiftController.EnterShift(
            shift.Id,
            new EnterInClassShiftRequest(validOtp, DeviceId: "body-device-A"),
            CancellationToken.None);
        enterOk.Should().BeOfType<OkObjectResult>();

        var resumeJsonBytes = Encoding.UTF8.GetBytes("{\"deviceId\":\"body-device-B\"}");
        var resumeContext = CreateHttpContext(student1.Id, "student", deviceId: null, remoteIpText: "10.20.0.11");
        resumeContext.HttpContext.Request.ContentType = "application/json";
        resumeContext.HttpContext.Request.ContentLength = resumeJsonBytes.Length;
        resumeContext.HttpContext.Request.Body = new MemoryStream(resumeJsonBytes);
        shiftController.ControllerContext = resumeContext;

        var resumeOk = await shiftController.ResumeShift(shift.Id, CancellationToken.None);
        resumeOk.Should().BeOfType<OkObjectResult>();

        var alerts = monitor.GetAlerts(shift.Id);
        alerts.Should().ContainSingle(a => a.AlertType == "RESUME_DEVICE_MISMATCH");
        alerts[0].DeviceId.Should().Be("body-device-B");
        alerts[0].Message.Should().Contain("body-device-A");
        alerts[0].Message.Should().Contain("body-device-B");
    }
}
