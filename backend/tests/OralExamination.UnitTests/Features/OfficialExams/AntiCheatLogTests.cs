using System;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetAntiCheatLogs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class AntiCheatLogTests
{
    private OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new OralExamDbContext(options);
    }

    [Fact(DisplayName = "ANTICHEAT-01: Ghi nhận sự kiện vi phạm an ninh phòng thi và tăng biến đếm lần vi phạm")]
    public async Task LogAntiCheatEvent_Should_Record_Log_And_Increment_Violation_Count()
    {
        await using var context = CreateDbContext();

        var student = new User { Id = Guid.NewGuid(), Email = "sv@fe.edu.vn", FullName = "Nguyễn Văn A", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca 1", RoomLab = "AL-L201", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(2), Status = "in_progress" };
        const string boundDeviceId = "BYOD-ANTICHEAT-TEST-0001";
        const string sessionToken = "anticheat-session-token-0001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 5,
            Status = "IN_PROGRESS",
            IpAddress = "192.168.1.105",
            DeviceId = boundDeviceId,
            DeviceLockedAt = DateTime.UtcNow,
            DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };

        context.Users.Add(student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var mockNotifier = new Mock<IAntiCheatNotifier>();
        var handler = new LogAntiCheatEventCommandHandler(context, mockNotifier.Object);

        // Lần 1: TAB_SWITCH
        var cmd1 = new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Low, "password=qa-marker-123", null, boundDeviceId, sessionToken);
        var res1 = await handler.Handle(cmd1, CancellationToken.None);

        res1.IsSuccess.Should().BeTrue();
        res1.Value.ViolationCount.Should().Be(1);
        res1.Value.Severity.Should().Be(AntiCheatSeverity.Low);
        res1.Value.StudentCode.Should().Be("SE180001");
        res1.Value.ClientEventId.Should().NotBeNullOrWhiteSpace();
        res1.Value.Details.Should().Be("[REDACTED_SENSITIVE_DETAILS]");
        (await context.ExamAntiCheatLogs.SingleAsync(l => l.Id == res1.Value.Id))
            .Details.Should().Be("[REDACTED_SENSITIVE_DETAILS]");

        // Lần 2: TAB_SWITCH tiếp tục lặp lại
        var cmd2 = new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Medium, "Mở ứng dụng khác", null, boundDeviceId, sessionToken);
        var res2 = await handler.Handle(cmd2, CancellationToken.None);

        res2.IsSuccess.Should().BeTrue();
        res2.Value.ViolationCount.Should().Be(2);

        // Lần 3: TAB_SWITCH lặp lại >= 3 lần -> Tự động nâng cấp severity lên CRITICAL
        var cmd3 = new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Low, "Tiếp tục chuyển tab lần 3", null, boundDeviceId, sessionToken);
        var res3 = await handler.Handle(cmd3, CancellationToken.None);

        res3.IsSuccess.Should().BeTrue();
        res3.Value.ViolationCount.Should().Be(3);
        res3.Value.Severity.Should().Be(AntiCheatSeverity.Critical, "Vi phạm từ 3 lần trở lên phải tự động nâng cấp thành CRITICAL");

        mockNotifier.Verify(n => n.NotifyAntiCheatEventAsync(It.IsAny<ExamAntiCheatLogDto>(), It.IsAny<CancellationToken>()), Times.Exactly(3));
    }

    [Fact(DisplayName = "ANTICHEAT-02: Truy vấn danh sách vi phạm của ca thi theo thứ tự thời gian giảm dần")]
    public async Task GetAntiCheatLogs_Should_Return_Logs_Ordered_By_OccurredAt_Desc()
    {
        await using var context = CreateDbContext();

        var proctor = new User { Id = Guid.NewGuid(), Email = "proctor@fe.edu.vn", FullName = "Giám thị A", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fe.edu.vn", FullName = "Trần Thị B", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca 1",
            RoomLab = "Lab 1",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddHours(1),
            ProctorUserId = proctor.Id,
            Status = "in_progress"
        };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 10, Status = "IN_PROGRESS", IpAddress = "192.168.1.110" };

        context.Users.AddRange(proctor, student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);

        var log1 = new ExamAntiCheatLog { Id = Guid.NewGuid(), TicketId = ticket.Id, ShiftId = shift.Id, StudentId = student.Id, EventType = AntiCheatEventType.WindowBlur, Severity = AntiCheatSeverity.Medium, Details = "password=legacy-qa-marker", OccurredAt = DateTime.UtcNow.AddMinutes(-5), ViolationCount = 1 };
        var log2 = new ExamAntiCheatLog { Id = Guid.NewGuid(), TicketId = ticket.Id, ShiftId = shift.Id, StudentId = student.Id, EventType = AntiCheatEventType.MultipleFaces, Severity = AntiCheatSeverity.High, Details = "Multiple faces detected", OccurredAt = DateTime.UtcNow.AddMinutes(-1), ViolationCount = 1 };

        context.ExamAntiCheatLogs.AddRange(log1, log2);
        await context.SaveChangesAsync();

        var handler = new GetAntiCheatLogsQueryHandler(context);
        var result = await handler.Handle(new GetAntiCheatLogsQuery(shift.Id, null, proctor.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().HaveCount(2);
        result.Value[0].EventType.Should().Be(AntiCheatEventType.MultipleFaces, "Sự kiện xảy ra sau (-1 min) phải đứng trước");
        result.Value[1].EventType.Should().Be(AntiCheatEventType.WindowBlur);
        result.Value[0].ClientEventId.Should().NotBeNullOrWhiteSpace();
        result.Value[0].Details.Should().Be("Multiple faces detected");
        result.Value[1].Details.Should().Be("[REDACTED_SENSITIVE_DETAILS]");
    }

    [Fact(DisplayName = "ANTICHEAT-03: Validator từ chối EventType hoặc Severity không hợp lệ")]
    public void Validator_Should_Reject_Invalid_EventType_Or_Severity()
    {
        var validator = new LogAntiCheatEventCommandValidator();

        var invalidEvent = new LogAntiCheatEventCommand(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "INVALID_EVENT", AntiCheatSeverity.Low, null);
        var res1 = validator.Validate(invalidEvent);
        res1.IsValid.Should().BeFalse();
        res1.Errors.Should().Contain(e => e.PropertyName == "EventType");

        var invalidSeverity = new LogAntiCheatEventCommand(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), AntiCheatEventType.TabSwitch, "EXTREME", null);
        var res2 = validator.Validate(invalidSeverity);
        res2.IsValid.Should().BeFalse();
        res2.Errors.Should().Contain(e => e.PropertyName == "Severity");
    }

    [Fact(DisplayName = "ANTICHEAT-04: Lần mất focus thứ hai tự khóa vé LOCKED, clientEventId idempotent không đếm đúp, và chặn BOLA spoofing")]
    public async Task LogAntiCheatEvent_BlurAutoLock_ClientEventIdIdempotency_AndStudentBola()
    {
        await using var context = CreateDbContext();

        var owner = new User { Id = Guid.NewGuid(), Email = "sv1@fe.edu.vn", FullName = "SV 1", StudentCode = "SE180011", Role = UserRole.Student, IsActive = true };
        var attacker = new User { Id = Guid.NewGuid(), Email = "sv2@fe.edu.vn", FullName = "SV 2", StudentCode = "SE180012", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca Blur", RoomLab = "Lab 2", StartTime = DateTime.UtcNow, EndTime = DateTime.UtcNow.AddHours(1), Status = "in_progress" };
        const string boundDeviceId = "BYOD-ANTICHEAT-BLUR-0001";
        const string sessionToken = "anticheat-blur-token-0001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = owner.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = boundDeviceId,
            DeviceLockedAt = DateTime.UtcNow,
            DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };

        context.Users.AddRange(owner, attacker);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var mockNotifier = new Mock<IAntiCheatNotifier>();
        var handler = new LogAntiCheatEventCommandHandler(context, mockNotifier.Object);

        // 1. BOLA: Attacker student tries to log violation against owner's ticket -> FORBIDDEN
        var spoofResult = await handler.Handle(
            new LogAntiCheatEventCommand(attacker.Id, ticket.Id, shift.Id, owner.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Medium, "Spoof"),
            CancellationToken.None);
        spoofResult.IsSuccess.Should().BeFalse();
        spoofResult.Error.Should().StartWith("FORBIDDEN:");

        // 2. Blur 1..3 keep IN_PROGRESS; duplicate clientEventId is idempotent; 4th blur auto-locks
        var blur1 = await handler.Handle(
            new LogAntiCheatEventCommand(owner.Id, ticket.Id, shift.Id, owner.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Medium, "Blur 1", "evt-blur-1", boundDeviceId, sessionToken),
            CancellationToken.None);
        blur1.IsSuccess.Should().BeTrue();
        blur1.Value.ViolationCount.Should().Be(1);
        blur1.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold - 1);
        blur1.Value.IsLocked.Should().BeFalse();

        // Retry same clientEventId "evt-blur-1" -> idempotent!
        var blur1Dup = await handler.Handle(
            new LogAntiCheatEventCommand(owner.Id, ticket.Id, shift.Id, owner.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Medium, "Blur 1 retry", "evt-blur-1", boundDeviceId, sessionToken),
            CancellationToken.None);
        blur1Dup.IsSuccess.Should().BeTrue();
        blur1Dup.Value.Id.Should().Be(blur1.Value.Id);
        blur1Dup.Value.ViolationCount.Should().Be(1);

        for (var strike = 2; strike < OfficialExamRules.WindowBlurLockThreshold; strike++)
        {
            var warningBlur = await handler.Handle(
                new LogAntiCheatEventCommand(owner.Id, ticket.Id, shift.Id, owner.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Medium, $"Blur {strike}", $"evt-blur-{strike}", boundDeviceId, sessionToken),
                CancellationToken.None);
            warningBlur.IsSuccess.Should().BeTrue();
            warningBlur.Value.ViolationCount.Should().Be(strike);
            warningBlur.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold - strike);
            warningBlur.Value.IsLocked.Should().BeFalse();
        }

        var finalBlur = await handler.Handle(
            new LogAntiCheatEventCommand(owner.Id, ticket.Id, shift.Id, owner.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.Medium, $"Blur {OfficialExamRules.WindowBlurLockThreshold}", $"evt-blur-{OfficialExamRules.WindowBlurLockThreshold}", boundDeviceId, sessionToken),
            CancellationToken.None);
        finalBlur.Value.ViolationCount.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        finalBlur.Value.Severity.Should().Be(AntiCheatSeverity.Critical);
        finalBlur.Value.RemainingStrikes.Should().Be(0);
        finalBlur.Value.IsLocked.Should().BeTrue();
        finalBlur.Value.MaxViolations.Should().Be(OfficialExamRules.MaxAllowedWindowBlurs);
        finalBlur.Value.LockThreshold.Should().Be(OfficialExamRules.WindowBlurLockThreshold);

        var lockedTicket = await context.StudentExamTickets.FindAsync(ticket.Id);
        lockedTicket!.Status.Should().Be(ExamTicketStatus.Locked);
        (await context.AuditLogs.AnyAsync(a => a.Action == "TICKET_AUTO_LOCKED_BLUR_VIOLATION" && a.EntityId == ticket.Id)).Should().BeTrue();

        // Notifier called exactly WindowBlurLockThreshold times (duplicate retry did NOT re-broadcast)
        mockNotifier.Verify(n => n.NotifyAntiCheatEventAsync(It.IsAny<ExamAntiCheatLogDto>(), It.IsAny<CancellationToken>()), Times.Exactly(OfficialExamRules.WindowBlurLockThreshold));
    }

    [Theory(DisplayName = "ANTICHEAT-04B: Tín hiệu môi trường nghiêm trọng tự khóa vé ngay lần đầu")]
    [InlineData(AntiCheatEventType.VmDetected)]
    [InlineData(AntiCheatEventType.RemoteControl)]
    [InlineData(AntiCheatEventType.DeviceDisconnection)]
    public async Task LogAntiCheatEvent_CriticalEnvironmentEvent_ShouldLockImmediately(string eventType)
    {
        await using var context = CreateDbContext();

        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = $"critical-{Guid.NewGuid():N}@fe.edu.vn",
            FullName = "SV Critical Environment",
            StudentCode = $"SE{Random.Shared.Next(100000, 999999)}",
            Role = UserRole.Student,
            IsActive = true
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Critical Environment",
            RoomLab = "Lab 3",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddHours(1),
            Status = "in_progress"
        };
        const string deviceId = "BYOD-CRITICAL-ENVIRONMENT-0001";
        const string sessionToken = "critical-environment-token-0001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = DateTime.UtcNow,
            DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken(sessionToken)
        };

        context.Users.Add(student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var handler = new LogAntiCheatEventCommandHandler(context);
        var result = await handler.Handle(
            new LogAntiCheatEventCommand(
                student.Id,
                ticket.Id,
                shift.Id,
                student.Id,
                eventType,
                AntiCheatSeverity.High,
                "Critical environment signal",
                $"critical-{eventType}",
                deviceId,
                sessionToken),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Severity.Should().Be(AntiCheatSeverity.Critical);
        result.Value.IsLocked.Should().BeTrue();
        (await context.StudentExamTickets.FindAsync(ticket.Id))!.Status.Should().Be(ExamTicketStatus.Locked);
        (await context.AuditLogs.AnyAsync(a =>
            a.Action == "TICKET_AUTO_LOCKED_CRITICAL_ENVIRONMENT"
            && a.EntityId == ticket.Id)).Should().BeTrue();
    }

    [Fact(DisplayName = "ANTICHEAT-05: Mở khóa vé sau lần mất focus thứ hai đặt lại mốc đếm WINDOW_BLUR mới mà vẫn giữ nguyên log lịch sử")]
    public async Task UnlockExamTicketDevice_Should_Reset_Active_WindowBlur_Window_While_Preserving_Audit_Logs()
    {
        await using var context = CreateDbContext();

        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fe.edu.vn", FullName = "Cán bộ Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.unlock@fe.edu.vn", FullName = "SV Mở Khóa", StudentCode = "SE180099", Role = UserRole.Student, IsActive = true };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "CSD201",
            Name = "Data Structures and Algorithms",
            SemesterId = Guid.NewGuid(),
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Course = course,
            SemesterId = Guid.NewGuid(),
            Title = "CSD201 Final Exam",
            ExamDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = "in_progress"
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            Session = session,
            ShiftName = "Ca 1",
            RoomLab = "Phòng 101",
            StartTime = DateTime.UtcNow.AddMinutes(-15),
            EndTime = DateTime.UtcNow.AddMinutes(45),
            Status = "in_progress",
            IsExamPublished = true,
            CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled,
            MaxSeats = 24
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = session.CourseId,
            Name = "Struct Unlock",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        session.ExamStructureId = structure.Id;
        if (session.SemesterId == Guid.Empty)
        {
            session.SemesterId = Guid.NewGuid();
        }
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = session.CourseId,
            StructureId = structure.Id,
            SetCode = "SET-UNLOCK-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = session.SemesterId,
            CourseId = session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = officer.Id,
            HandedOverAt = DateTime.UtcNow
        };
        var candidate = new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            StudentId = student.Id,
            ImportedBy = officer.Id,
            ImportedAt = DateTime.UtcNow
        };
        const string deviceA = "BYOD-ANTICHEAT-UNLOCK-A01";
        const string deviceB = "BYOD-ANTICHEAT-UNLOCK-B02";
        const string tokenA = "anticheat-unlock-token-a01";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.InProgress,
            SessionSetId = sessionSet.Id,
            DeviceId = deviceA,
            DeviceLockedAt = DateTime.UtcNow.AddMinutes(-10),
            DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken(tokenA)
        };

        context.Users.AddRange(officer, student);
        context.Courses.Add(course);
        context.ExamStructures.Add(structure);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        context.OfficialExamCandidates.Add(candidate);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var logHandler = new LogAntiCheatEventCommandHandler(context);

        // 2 lần WINDOW_BLUR -> tự khóa vé LOCKED
        for (var i = 1; i <= OfficialExamRules.WindowBlurLockThreshold; i++)
        {
            var res = await logHandler.Handle(
                new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.High, $"Blur trước mở khóa {i}", $"pre-blur-{i}", deviceA, tokenA),
                CancellationToken.None);
            res.IsSuccess.Should().BeTrue();
            res.Value.IsLocked.Should().Be(i == OfficialExamRules.WindowBlurLockThreshold);
        }

        (await context.StudentExamTickets.FindAsync(ticket.Id))!.Status.Should().Be(ExamTicketStatus.Locked);

        // Khảo thí mở khóa thiết bị/vé thi
        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(context);
        var unlockRes = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(officer.Id, ticket.Id, "Giám thị xác nhận lỗi cửa sổ Windows Update, đổi máy thi.", RequireDeviceChange: true),
            CancellationToken.None);
        unlockRes.IsSuccess.Should().BeTrue();

        // Trước khi điểm danh lại: bộ đếm được đặt lại về đủ WindowBlurLockThreshold lần
        var currentTicketHandler = new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator());
        var currentAfterUnlock = await currentTicketHandler.Handle(
            new GetMyWorkstationTicketQuery(student.Id, "127.0.0.1", DateTime.UtcNow, deviceB, null),
            CancellationToken.None);
        currentAfterUnlock.IsSuccess.Should().BeTrue(currentAfterUnlock.Error);
        currentAfterUnlock.Value.ViolationCount.Should().Be(0);
        currentAfterUnlock.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        currentAfterUnlock.Value.IsKioskLocked.Should().BeFalse();

        var stateHandler = new GetOfficialExamTicketStateQueryHandler(context);
        var stateAfterUnlock = await stateHandler.Handle(
            new GetOfficialExamTicketStateQuery(student.Id, ticket.Id, deviceB, null),
            CancellationToken.None);
        stateAfterUnlock.IsSuccess.Should().BeTrue();
        stateAfterUnlock.Value.ViolationCount.Should().Be(0);
        stateAfterUnlock.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        stateAfterUnlock.Value.IsKioskLocked.Should().BeFalse();

        // SV điểm danh lại trên thiết bị mới
        var checkInHandler = new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator());
        var rebindRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "127.0.0.1", DateTime.UtcNow, deviceB, "desktop-kiosk-1.0.0"),
            CancellationToken.None);
        rebindRes.IsSuccess.Should().BeTrue();
        var tokenB = rebindRes.Value.ActiveSessionToken!;

        // Replay idempotent của log WINDOW_BLUR trước mở khóa không làm sai lệch bộ đếm hậu mở khóa.
        var replayPreUnlock = await logHandler.Handle(
            new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.High, "Replay blur cũ", "pre-blur-2", deviceB, tokenB),
            CancellationToken.None);
        replayPreUnlock.IsSuccess.Should().BeTrue();
        replayPreUnlock.Value.ViolationCount.Should().Be(0);
        replayPreUnlock.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        replayPreUnlock.Value.IsLocked.Should().BeFalse();

        // Các lần đầu sau mở khóa chỉ cảnh báo; đến lần WindowBlurLockThreshold khóa lại thành LOCKED
        for (var i = 1; i < OfficialExamRules.WindowBlurLockThreshold; i++)
        {
            var warningRes = await logHandler.Handle(
                new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.High, $"Blur sau mở khóa {i}", $"post-blur-{i}", deviceB, tokenB),
                CancellationToken.None);
            warningRes.IsSuccess.Should().BeTrue();
            warningRes.Value.RemainingStrikes.Should().Be(OfficialExamRules.WindowBlurLockThreshold - i);
            warningRes.Value.IsLocked.Should().BeFalse();
        }

        var relockRes = await logHandler.Handle(
            new LogAntiCheatEventCommand(student.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.WindowBlur, AntiCheatSeverity.High, $"Blur sau mở khóa {OfficialExamRules.WindowBlurLockThreshold}", $"post-blur-{OfficialExamRules.WindowBlurLockThreshold}", deviceB, tokenB),
            CancellationToken.None);
        relockRes.IsSuccess.Should().BeTrue();
        relockRes.Value.ViolationCount.Should().Be(OfficialExamRules.WindowBlurLockThreshold);
        relockRes.Value.RemainingStrikes.Should().Be(0);
        relockRes.Value.IsLocked.Should().BeTrue();

        // Toàn bộ 2 * WindowBlurLockThreshold bản ghi lịch sử vẫn còn nguyên trong CSDL kiểm toán
        (await context.ExamAntiCheatLogs.CountAsync(l => l.TicketId == ticket.Id && l.EventType == AntiCheatEventType.WindowBlur)).Should().Be(OfficialExamRules.WindowBlurLockThreshold * 2);
    }

    [Fact(DisplayName = "ANTICHEAT-06: Chuẩn hóa độ phân giải 1µs PostgreSQL tránh rơi blur ngay sau mở khóa và GetAntiCheatLogs tính đúng RemainingStrikes")]
    public async Task AntiCheatHelper_SubMicrosecondBoundary_And_GetAntiCheatLogs_RemainingStrikes()
    {
        var cutoff = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc).AddTicks(1234560); // exact microsecond
        var subMicroLater = cutoff.AddTicks(7); // +700ns, PG timestamptz would truncate back to cutoff!
        var normalized = OralExamination.Application.Features.OfficialExams.Common.OfficialExamAntiCheatHelper
            .NormalizePostUnlockOccurredAtUtc(subMicroLater, cutoff);

        (normalized.Ticks % TimeSpan.TicksPerMicrosecond).Should().Be(0, "timestamp ghi xuống PostgreSQL phải căn đúng bội số 1µs");
        normalized.Should().BeAfter(cutoff, "không được rơi sự kiện blur sau mở khóa khi Npgsql cắt sub-microsecond");

        var unalignedLatestLog = cutoff.AddTicks(5);
        var unlockAt = OralExamination.Application.Features.OfficialExams.Common.OfficialExamAntiCheatHelper
            .ResolveUnlockTimestampUtc(cutoff, unalignedLatestLog);
        (unlockAt.Ticks % TimeSpan.TicksPerMicrosecond).Should().Be(0);
        unlockAt.Should().BeOnOrAfter(unalignedLatestLog);

        // GetAntiCheatLogsQueryHandler tính RemainingStrikes từ số WINDOW_BLUR hiệu lực, không trừ nhầm theo DISALLOWED_PROCESS
        await using var context = CreateDbContext();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo2@fe.edu.vn", FullName = "EO 2", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv2@fe.edu.vn", FullName = "SV 2", StudentCode = "SE180200", Role = UserRole.Student, IsActive = true };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), ShiftName = "Ca 2", RoomLab = "Lab 2", StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddHours(1), Status = "in_progress" };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 2, Status = ExamTicketStatus.InProgress, LastDeviceUnlockedAt = cutoff };
        context.Users.AddRange(officer, student);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);

        // 4 blur trước mở khóa + 6 lần DISALLOWED_PROCESS sau mở khóa (0 blur mới) -> RemainingStrikes phải là 4
        for (var i = 1; i <= 4; i++)
        {
            context.ExamAntiCheatLogs.Add(new ExamAntiCheatLog
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ShiftId = shift.Id,
                StudentId = student.Id,
                EventType = AntiCheatEventType.WindowBlur,
                Severity = AntiCheatSeverity.High,
                ViolationCount = i,
                OccurredAt = cutoff.AddSeconds(-10 + i),
                ClientEventId = $"old-blur-{i}"
            });
        }
        context.ExamAntiCheatLogs.Add(new ExamAntiCheatLog
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ShiftId = shift.Id,
            StudentId = student.Id,
            EventType = AntiCheatEventType.DisallowedProcess,
            Severity = AntiCheatSeverity.Medium,
            ViolationCount = 6,
            OccurredAt = cutoff.AddSeconds(5),
            ClientEventId = "rc-6"
        });
        await context.SaveChangesAsync();

        var queryHandler = new GetAntiCheatLogsQueryHandler(context);
        var logsRes = await queryHandler.Handle(new GetAntiCheatLogsQuery(shift.Id, ticket.Id, officer.Id), CancellationToken.None);
        logsRes.IsSuccess.Should().BeTrue();
        logsRes.Value.Should().HaveCount(5);
        logsRes.Value.Should().OnlyContain(l => l.RemainingStrikes == OfficialExamRules.WindowBlurLockThreshold);
    }
}
