using System;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class OfficialExamCheckInTests
{
    private static readonly DateTime ShiftDayUtc = DateTime.UtcNow.Date.AddDays(1);
    private static readonly DateTime ShiftStartUtc = ShiftDayUtc.AddHours(7);
    private static readonly DateTime ShiftEndUtc = ShiftDayUtc.AddHours(9);
    private static readonly DateTime InsideShift = ShiftStartUtc.AddMinutes(5);
    [Fact]
    public async Task CreateSession_ExaminationOfficer_StoresSafeDefaultsAndInputMode()
    {
        await using var context = CreateDbContext();
        var head = await SeedUser(context, UserRole.ExaminationOfficer);
        var course = await SeedCourse(context);
        course.ExamInputMode = ExamInputMode.VoiceOnly;
        course.TranscriptBufferSeconds = 45;
        await context.SaveChangesAsync();
        var structure = await SeedStructure(context, course.Id, head.Id);

        var result = await new CreateOfficialExamSessionCommandHandler(context, new CreateOfficialExamSessionCommandValidator())
            .Handle(new CreateOfficialExamSessionCommand(
                head.Id,
                course.Id,
                structure.Id,
                "Vấn đáp PRN231",
                new DateOnly(2026, 10, 20),
                false,
                2,
                ExamInputMode.VoiceWithTranscriptEdit,
                90), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.ExamInputMode.Should().Be(ExamInputMode.VoiceOnly);
        result.Value.TranscriptBufferSeconds.Should().Be(45);
        result.Value.MaxFollowUpQuestions.Should().Be(2);
        result.Value.HasFollowUp.Should().BeFalse();
        (await context.OfficialExamSessions.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task CreateSession_Lecturer_IsForbidden()
    {
        await using var context = CreateDbContext();
        var lecturer = await SeedUser(context, UserRole.Lecturer);
        var course = await SeedCourse(context);
        var structure = await SeedStructure(context, course.Id, lecturer.Id);

        var result = await new CreateOfficialExamSessionCommandHandler(context, new CreateOfficialExamSessionCommandValidator())
            .Handle(new CreateOfficialExamSessionCommand(
                lecturer.Id,
                course.Id,
                structure.Id,
                "Vấn đáp PRN231",
                new DateOnly(2026, 10, 20),
                false,
                2,
                ExamInputMode.VoiceWithTranscriptEdit,
                60), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.Forbidden);
    }

    [Fact]
    public async Task CreateSession_FollowUpOutsideRange_FailsValidation()
    {
        await using var context = CreateDbContext();
        var head = await SeedUser(context, UserRole.DepartmentHead);

        var result = await new CreateOfficialExamSessionCommandHandler(context, new CreateOfficialExamSessionCommandValidator())
            .Handle(new CreateOfficialExamSessionCommand(
                head.Id,
                Guid.NewGuid(),
                Guid.NewGuid(),
                "Vấn đáp",
                new DateOnly(2026, 10, 20),
                true,
                6,
                ExamInputMode.VoiceOnly,
                60), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("1 đến 5");
    }

    [Fact]
    public async Task OpenShift_RequiresDedicatedProctorRole_AndRejectsLecturerAsProctor()
    {
        await using var context = CreateDbContext();
        var head = await SeedUser(context, UserRole.ExaminationOfficer);
        var proctor = await SeedUser(context, UserRole.Proctor);
        var lecturerProctor = await SeedUser(context, UserRole.Lecturer);
        var examiner = await SeedUser(context, UserRole.Lecturer);
        var session = await SeedSession(context, head.Id);

        var handler = new OpenExamShiftCommandHandler(context, new OpenExamShiftCommandValidator());

        var studentAsProctor = await SeedUser(context, UserRole.Student);
        var rejectedStudentProctor = await handler.Handle(new OpenExamShiftCommand(
            head.Id,
            session.Id,
            "Ca sáng",
            "Lab 7.1",
            ShiftStartUtc,
            ShiftEndUtc,
            studentAsProctor.Id,
            examiner.Id), CancellationToken.None);
        rejectedStudentProctor.IsSuccess.Should().BeFalse();
        rejectedStudentProctor.Error.Should().Be(OfficialExamErrors.ProctorInvalid);

        var acceptedLecturerProctor = await handler.Handle(new OpenExamShiftCommand(
            head.Id,
            session.Id,
            "Ca sáng",
            "Lab 7.1",
            ShiftStartUtc,
            ShiftEndUtc,
            lecturerProctor.Id,
            examiner.Id), CancellationToken.None);
        acceptedLecturerProctor.IsSuccess.Should().BeTrue();
        acceptedLecturerProctor.Value.ProctorUserId.Should().Be(lecturerProctor.Id);

        var result = await handler.Handle(new OpenExamShiftCommand(
            head.Id,
            session.Id,
            "Ca chiều",
            "Lab 7.2",
            ShiftStartUtc.AddHours(3),
            ShiftEndUtc.AddHours(3),
            proctor.Id,
            examiner.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.ProctorUserId.Should().Be(proctor.Id);
        result.Value.ExaminerUserId.Should().Be(examiner.Id);
        result.Value.RoomLab.Should().Be("Lab 7.2");
        result.Value.MaxSeats.Should().Be(OfficialExamRules.DefaultShiftCapacity);
    }

    [Fact]
    public async Task OpenShift_StoresPolicyOnTheCreatedShift()
    {
        await using var context = CreateDbContext();
        var officer = await SeedUser(context, UserRole.ExaminationOfficer);
        var proctor = await SeedUser(context, UserRole.Proctor);
        var examiner = await SeedUser(context, UserRole.Lecturer);
        var session = await SeedSession(context, officer.Id);

        var result = await new OpenExamShiftCommandHandler(context, new OpenExamShiftCommandValidator())
            .Handle(new OpenExamShiftCommand(
                officer.Id,
                session.Id,
                "Ca demo",
                "Lab demo",
                ShiftStartUtc.AddDays(1),
                ShiftEndUtc.AddDays(1),
                proctor.Id,
                examiner.Id,
                OfficialExamRules.DefaultShiftCapacity,
                CheckInPhotoPolicy.Disabled,
                AllowMultipleDisplays: true,
                EnforceUniqueDevice: false,
                EnableKeyboardLockdown: false), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.AllowMultipleDisplays.Should().BeTrue();
        result.Value.EnforceUniqueDevice.Should().BeFalse();
        result.Value.EnableKeyboardLockdown.Should().BeFalse();
        result.Value.PolicyVersion.Should().Be(1);

        var stored = await context.RealExamSessionShifts.SingleAsync(shift => shift.Id == result.Value.Id);
        stored.SessionId.Should().Be(session.Id);
        stored.CheckInPhotoPolicy.Should().Be(CheckInPhotoPolicy.Disabled);
        stored.AllowMultipleDisplays.Should().BeTrue();
        stored.EnforceUniqueDevice.Should().BeFalse();
        stored.EnableKeyboardLockdown.Should().BeFalse();

        var audit = await context.AuditLogs.SingleAsync(log =>
            log.Action == "CREATE_OFFICIAL_EXAM_SHIFT" && log.EntityId == stored.Id);
        audit.UserId.Should().Be(officer.Id);
        audit.NewValues.Should().Contain("AllowMultipleDisplays");
        audit.NewValues.Should().Contain("EnforceUniqueDevice");
        audit.NewValues.Should().Contain("EnableKeyboardLockdown");
    }

    [Fact]
    public async Task ShiftPolicies_AreIndependentForDifferentCourseSessions()
    {
        await using var context = CreateDbContext();
        var officer = await SeedUser(context, UserRole.ExaminationOfficer);
        var firstSession = await SeedSession(context, officer.Id);
        var secondSession = await SeedSession(context, officer.Id);
        var firstShift = await SeedShift(context, firstSession.Id, officer.Id);
        var secondShift = await SeedShift(context, secondSession.Id, officer.Id);

        firstShift.AllowMultipleDisplays = true;
        firstShift.EnforceUniqueDevice = false;
        firstShift.CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled;
        firstShift.EnableKeyboardLockdown = false;
        secondShift.AllowMultipleDisplays = false;
        secondShift.EnforceUniqueDevice = true;
        secondShift.CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredPhotoOnly;
        secondShift.EnableKeyboardLockdown = true;
        await context.SaveChangesAsync();

        var handler = new GetKioskEnvironmentPolicyQueryHandler(context);
        var first = await handler.Handle(new GetKioskEnvironmentPolicyQuery(firstShift.Id), CancellationToken.None);
        var second = await handler.Handle(new GetKioskEnvironmentPolicyQuery(secondShift.Id), CancellationToken.None);

        first.IsSuccess.Should().BeTrue();
        first.Value.AllowMultipleDisplays.Should().BeTrue();
        first.Value.EnforceUniqueDevice.Should().BeFalse();
        first.Value.CheckInPhotoPolicy.Should().Be(CheckInPhotoPolicy.Disabled);
        first.Value.EnableKeyboardLockdown.Should().BeFalse();
        second.IsSuccess.Should().BeTrue();
        second.Value.AllowMultipleDisplays.Should().BeFalse();
        second.Value.EnforceUniqueDevice.Should().BeTrue();
        second.Value.CheckInPhotoPolicy.Should().Be(CheckInPhotoPolicy.RequiredPhotoOnly);
        second.Value.EnableKeyboardLockdown.Should().BeTrue();
    }

    [Fact]
    public async Task LegacyEnvironmentPolicyUpdate_AuditsBeforeStart_AndRejectsAfterPublish()
    {
        await using var context = CreateDbContext();
        var officer = await SeedUser(context, UserRole.ExaminationOfficer);
        var session = await SeedSession(context, officer.Id);
        var shift = await SeedShift(context, session.Id, officer.Id);
        shift.StartTime = DateTime.UtcNow.AddHours(2);
        shift.EndTime = DateTime.UtcNow.AddHours(4);
        await context.SaveChangesAsync();

        var handler = new UpdateKioskEnvironmentPolicyCommandHandler(context);
        var updated = await handler.Handle(
            new UpdateKioskEnvironmentPolicyCommand(officer.Id, shift.Id, true, "127.0.0.1"),
            CancellationToken.None);

        updated.IsSuccess.Should().BeTrue();
        updated.Value.AllowMultipleDisplays.Should().BeTrue();
        (await context.AuditLogs.CountAsync(log =>
            log.Action == "UPDATE_KIOSK_ENVIRONMENT_POLICY" && log.EntityId == shift.Id)).Should().Be(1);

        shift.IsExamPublished = true;
        await context.SaveChangesAsync();
        var rejected = await handler.Handle(
            new UpdateKioskEnvironmentPolicyCommand(officer.Id, shift.Id, false, "127.0.0.1"),
            CancellationToken.None);

        rejected.IsSuccess.Should().BeFalse();
        rejected.Error.Should().Be(ShiftMutationErrors.Published);
        (await context.RealExamSessionShifts.SingleAsync(item => item.Id == shift.Id))
            .AllowMultipleDisplays.Should().BeTrue();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(41)]
    public void OpenShift_CapacityOutsideHardLimit_FailsValidation(int maxSeats)
    {
        var command = new OpenExamShiftCommand(
            Guid.NewGuid(), Guid.NewGuid(), "Morning", "Lab",
            DateTime.UtcNow.AddDays(1), DateTime.UtcNow.AddDays(1).AddHours(1),
            Guid.NewGuid(), Guid.NewGuid(), maxSeats);

        var result = new OpenExamShiftCommandValidator().Validate(command);

        result.IsValid.Should().BeFalse();
        result.Errors.Should().Contain(error => error.PropertyName == nameof(OpenExamShiftCommand.MaxSeats));
    }

    [Fact]
    public async Task AssignTicket_DuplicateSeat_Fails()
    {
        await using var context = CreateDbContext();
        var head = await SeedUser(context, UserRole.ExaminationOfficer);
        var first = await SeedUser(context, UserRole.Student);
        var second = await SeedUser(context, UserRole.Student);
        var session = await SeedSession(context, head.Id);
        var shift = await SeedShift(context, session.Id, head.Id);
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = session.CourseId,
            StructureId = session.ExamStructureId!.Value,
            SetCode = "HANDED-OVER-01",
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = session.SemesterId,
            CourseId = session.CourseId,
            ExamSetId = examSet.Id,
            StructureId = session.ExamStructureId!.Value,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        var handler = new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator());

        var created = await handler.Handle(
            new AssignExamTicketCommand(head.Id, shift.Id, first.Id, 1, "192.168.1.101"),
            CancellationToken.None);
        var duplicate = await handler.Handle(
            new AssignExamTicketCommand(head.Id, shift.Id, second.Id, 1, "192.168.1.102"),
            CancellationToken.None);

        created.IsSuccess.Should().BeTrue();
        duplicate.IsSuccess.Should().BeFalse();
        duplicate.Error.Should().Be(OfficialExamErrors.SeatTaken);
    }

    [Fact]
    public async Task AssignTicket_SeatAboveConfiguredCapacity_FailsWithoutCreatingTicket()
    {
        await using var context = CreateDbContext();
        var officer = await SeedUser(context, UserRole.ExaminationOfficer);
        var student = await SeedUser(context, UserRole.Student);
        var session = await SeedSession(context, officer.Id);
        var shift = await SeedShift(context, session.Id, officer.Id);
        shift.MaxSeats = 24;
        await context.SaveChangesAsync();

        var result = await new AssignExamTicketCommandHandler(context, new AssignExamTicketCommandValidator())
            .Handle(new AssignExamTicketCommand(officer.Id, shift.Id, student.Id, 25, "192.168.1.125"), default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("1 đến 24");
        (await context.StudentExamTickets.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task CheckIn_MatchingIp_BindsDeviceAndWaitsForProctorAttendance()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");

        const string deviceId = "KIOSK-DEVICE-MATCH-IP-0001";
        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "::ffff:192.168.1.101", InsideShift, deviceId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be(ExamTicketStatus.Scheduled);
        result.Value.DeviceId.Should().Be(deviceId);
        (await context.StudentExamTickets.SingleAsync()).Status.Should().Be(ExamTicketStatus.Scheduled);
    }

    [Fact]
    public async Task CheckIn_DifferentIpSameStudent_SucceedsAsAuditOnly_WhileDifferentDeviceFailsDeviceMismatch()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        const string deviceA = "KIOSK-DEVICE-CHECKIN-A-0001";
        const string deviceB = "KIOSK-DEVICE-CHECKIN-B-0002";

        var handler = new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator());
        var checkIn = await handler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.8", InsideShift, deviceA),
            CancellationToken.None);

        checkIn.IsSuccess.Should().BeTrue("BYOD mode treats IP as audit-only and locks on DeviceId");
        checkIn.Value.IpAddress.Should().Be("10.0.0.8");
        checkIn.Value.DeviceId.Should().Be(deviceA);
        (await context.StudentExamTickets.SingleAsync()).Status.Should().Be(ExamTicketStatus.Scheduled);

        var differentDevice = await handler.Handle(
            new CheckInExamTicketCommand(student.Id, ticket.Id, "10.0.0.8", InsideShift, deviceB),
            CancellationToken.None);

        differentDevice.IsSuccess.Should().BeFalse();
        differentDevice.Error.Should().Be(OfficialExamErrors.DeviceMismatch);
    }

    [Fact]
    public async Task StartExam_RequiresProctorAttendance_AndStartsClockOnlyAfterAttendance()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        var shift = await context.RealExamSessionShifts.SingleAsync();
        shift.Status = ExamShiftWindow.InProgress;
        shift.IsExamPublished = true;
        await context.SaveChangesAsync();

        const string deviceId = "KIOSK-START-GATE-0001";
        var checkIn = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "192.168.1.101", InsideShift, deviceId), default);

        checkIn.IsSuccess.Should().BeTrue();
        checkIn.Value.Status.Should().Be(ExamTicketStatus.Scheduled);
        ticket.ExamStartedAt.Should().BeNull();

        var startHandler = new StartExamTicketCommandHandler(context);
        var beforeAttendance = await startHandler.Handle(new StartExamTicketCommand(
            student.Id, ticket.Id, InsideShift, deviceId, checkIn.Value.ActiveSessionToken), default);
        beforeAttendance.IsSuccess.Should().BeFalse();
        beforeAttendance.Error.Should().Contain("PROCTOR_ATTENDANCE_REQUIRED");
        ticket.ExamStartedAt.Should().BeNull();

        ticket.Status = ExamTicketStatus.InProgress;
        ticket.CheckedInAt = InsideShift;
        await context.SaveChangesAsync();

        var afterAttendance = await startHandler.Handle(new StartExamTicketCommand(
            student.Id, ticket.Id, InsideShift.AddMinutes(1), deviceId, checkIn.Value.ActiveSessionToken), default);

        afterAttendance.IsSuccess.Should().BeTrue();
        afterAttendance.Value.ExamStartedAt.Should().Be(InsideShift.AddMinutes(1));
        (await context.StudentExamTickets.SingleAsync()).ExamStartedAt.Should().Be(InsideShift.AddMinutes(1));
    }

    [Fact]
    public async Task CheckIn_OtherStudent_IsForbidden()
    {
        await using var context = CreateDbContext();
        var owner = await SeedUser(context, UserRole.Student);
        var stranger = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, owner.Id, "192.168.1.101");

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(stranger.Id, ticket.Id, "192.168.1.101", InsideShift), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.Forbidden);
    }

    [Theory]
    [InlineData(UserRole.Admin)]
    [InlineData(UserRole.ExaminationOfficer)]
    public async Task CheckIn_AdminOrOfficer_MissingTicket_ReturnsForbiddenBeforeNotFound(string role)
    {
        await using var context = CreateDbContext();
        var actor = await SeedUser(context, role);

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(actor.Id, Guid.NewGuid(), "192.168.1.101", InsideShift), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.Forbidden);
    }

    [Fact]
    public async Task CheckIn_BeforeShift_StaysScheduled()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(
                student.Id,
                ticket.Id,
                "192.168.1.101",
                ShiftStartUtc.AddMinutes(-16)), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.AttendanceWindowNotOpen);
        (await context.StudentExamTickets.SingleAsync()).Status.Should().Be(ExamTicketStatus.Scheduled);
    }

    [Fact]
    public async Task CheckIn_AtShiftEnd_StaysScheduled()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(
                student.Id,
                ticket.Id,
                "192.168.1.101",
                ShiftEndUtc), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.AttendanceWindowClosed);
        (await context.StudentExamTickets.SingleAsync()).Status.Should().Be(ExamTicketStatus.Scheduled);
    }

    [Fact]
    public async Task CheckIn_CancelledShift_IsClosed()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        var shift = await context.RealExamSessionShifts.SingleAsync();
        shift.Status = ExamShiftWindow.Cancelled;
        await context.SaveChangesAsync();

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(new CheckInExamTicketCommand(student.Id, ticket.Id, "192.168.1.101", InsideShift), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.ShiftClosed);
    }

    [Fact]
    public async Task GetCurrentTicket_InsideShift_ReturnsSeat()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");

        var result = await new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(student.Id, "::ffff:192.168.1.101", InsideShift), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Id.Should().Be(ticket.Id);
        result.Value.SeatNumber.Should().Be(1);
        result.Value.RoomLab.Should().Be("Lab 7.1");
        result.Value.SessionTitle.Should().Be("Kỳ thi mẫu");
        result.Value.CourseCode.Should().Be("PRN231");
        result.Value.CourseName.Should().Be("Building Cross-Platform Back-End Applications with .NET");
    }

    [Fact]
    public async Task GetCurrentTicket_OutsideShift_Fails()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        await SeedTicket(context, student.Id, "192.168.1.101");

        var result = await new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(
                student.Id,
                "192.168.1.101",
                ShiftStartUtc.AddDays(-5)), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);
    }

    [Fact]
    public async Task GetCurrentTicket_DifferentIpSucceedsAuditOnly_WhileWrongBoundDeviceReturnsDeviceMismatch()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        ticket.DeviceId = "BOUND-LAPTOP-DEVICE-0001";
        ticket.DeviceLockedAt = InsideShift;
        await context.SaveChangesAsync();

        var sameDeviceDifferentIp = await new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(student.Id, "10.0.0.8", InsideShift, "BOUND-LAPTOP-DEVICE-0001"), CancellationToken.None);

        sameDeviceDifferentIp.IsSuccess.Should().BeTrue("IP change on the same bound BYOD device must succeed");

        var wrongDevice = await new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(student.Id, "10.0.0.8", InsideShift, "FOREIGN-LAPTOP-DEVICE-9999"), CancellationToken.None);

        wrongDevice.IsSuccess.Should().BeFalse();
        wrongDevice.Error.Should().Be(OfficialExamErrors.DeviceMismatch);
    }

    private static async Task<User> SeedUser(OralExamDbContext context, string role)
    {
        var user = new User
        {
            Email = $"{Guid.NewGuid():N}@fpt.edu.vn",
            FullName = "Người dùng mẫu",
            Role = role,
            IsActive = true
        };
        context.Users.Add(user);
        await context.SaveChangesAsync();
        return user;
    }

    private static async Task<Course> SeedCourse(OralExamDbContext context)
    {
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = $"FA{Guid.NewGuid().ToString("N")[..4]}",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = DateOnly.FromDateTime(ShiftDayUtc.AddDays(30)),
            IsActive = true
        };
        context.Semesters.Add(semester);

        var course = new Course
        {
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Applications with .NET",
            Credits = 3,
            SemesterId = semester.Id,
            IsActive = true
        };
        context.Courses.Add(course);
        await context.SaveChangesAsync();
        return course;
    }

    private static async Task<ExamStructure> SeedStructure(OralExamDbContext context, Guid courseId, Guid createdBy)
    {
        var structure = new ExamStructure
        {
            CourseId = courseId,
            CreatedBy = createdBy,
            Name = "Cấu trúc vấn đáp",
            StructureKind = ExamStructureKind.Official,
            IsActive = true
        };
        context.ExamStructures.Add(structure);
        await context.SaveChangesAsync();
        return structure;
    }

    private static async Task<OfficialExamSession> SeedSession(OralExamDbContext context, Guid createdBy)
    {
        var course = await SeedCourse(context);
        var structure = await SeedStructure(context, course.Id, createdBy);
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = course.SemesterId,
            ExamStructureId = structure.Id,
            Title = "Kỳ thi mẫu",
            ExamDate = new DateOnly(2026, 10, 20),
            Status = "scheduled",
            CreatedBy = createdBy
        };
        context.OfficialExamSessions.Add(session);
        await context.SaveChangesAsync();
        return session;
    }

    private static async Task<RealExamSessionShift> SeedShift(OralExamDbContext context, Guid sessionId, Guid proctorId)
    {
        var shift = new RealExamSessionShift
        {
            SessionId = sessionId,
            ShiftName = "Ca sáng",
            RoomLab = "Lab 7.1",
            StartTime = ShiftStartUtc,
            EndTime = ShiftEndUtc,
            ProctorUserId = proctorId,
            CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled,
            Status = "scheduled"
        };
        context.RealExamSessionShifts.Add(shift);
        await context.SaveChangesAsync();
        return shift;
    }

    private static async Task<StudentExamTicket> SeedTicket(OralExamDbContext context, Guid studentId, string ipAddress)
    {
        var head = await SeedUser(context, UserRole.DepartmentHead);
        var session = await SeedSession(context, head.Id);
        var shift = await SeedShift(context, session.Id, head.Id);
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = session.CourseId,
            StructureId = session.ExamStructureId!.Value,
            SetCode = "HANDED-SEED-01",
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
            StructureId = session.ExamStructureId!.Value,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = DateTime.UtcNow
        };
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        var ticket = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = studentId,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            IpAddress = ipAddress,
            Status = ExamTicketStatus.Scheduled
        };
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();
        return ticket;
    }

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact]
    public async Task CheckIn_ScheduledTicketAtEndTimePlus30Seconds_FailsWithShiftNotOpen()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        var shift = await context.RealExamSessionShifts.SingleAsync();

        var result = await new CheckInExamTicketCommandHandler(context, new CheckInExamTicketCommandValidator())
            .Handle(
                new CheckInExamTicketCommand(
                    student.Id,
                    ticket.Id,
                    "192.168.1.101",
                    shift.EndTime.AddSeconds(30),
                    "KIOSK-DEVICE-STRICT-0001"),
                CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.AttendanceWindowClosed);
        (await context.StudentExamTickets.SingleAsync()).Status.Should().Be(ExamTicketStatus.Scheduled);
    }

    [Fact]
    public async Task GetCurrentTicket_ScheduledTicketAtShiftEnd_FailsWithShiftNotOpen()
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        var shift = await context.RealExamSessionShifts.SingleAsync();

        var result = await new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator())
            .Handle(
                new GetMyWorkstationTicketQuery(student.Id, "192.168.1.101", shift.EndTime),
                CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);
    }

    [Theory]
    [InlineData(ExamTicketStatus.InProgress)]
    [InlineData(ExamTicketStatus.Submitted)]
    public async Task GetCurrentTicket_NonScheduledTickets_SucceedWithin2MinGrace_AndFailAfterGrace(string ticketStatus)
    {
        await using var context = CreateDbContext();
        var student = await SeedUser(context, UserRole.Student);
        var ticket = await SeedTicket(context, student.Id, "192.168.1.101");
        var shift = await context.RealExamSessionShifts.SingleAsync();
        shift.Status = ExamShiftWindow.InProgress;
        ticket.Status = ticketStatus;
        ticket.DeviceId = "BYOD-GRACE-QUERY-0001";
        ticket.DeviceLockedAt = shift.StartTime.AddMinutes(5);
        ticket.DeviceSessionTokenHash = OralExamination.Application.Features.OfficialExams.Common.OfficialExamDeviceGuard.HashSessionToken("valid-grace-token-0001");
        await context.SaveChangesAsync();

        var handler = new GetMyWorkstationTicketQueryHandler(context, new GetMyWorkstationTicketQueryValidator());

        var withinGrace = await handler.Handle(
            new GetMyWorkstationTicketQuery(
                student.Id,
                "192.168.1.101",
                shift.EndTime.AddMinutes(1),
                "BYOD-GRACE-QUERY-0001",
                "valid-grace-token-0001"),
            CancellationToken.None);

        withinGrace.IsSuccess.Should().BeTrue();
        withinGrace.Value.Id.Should().Be(ticket.Id);

        var afterGrace = await handler.Handle(
            new GetMyWorkstationTicketQuery(
                student.Id,
                "192.168.1.101",
                shift.EndTime.AddMinutes(2).AddSeconds(1),
                "BYOD-GRACE-QUERY-0001",
                "valid-grace-token-0001"),
            CancellationToken.None);

        afterGrace.IsSuccess.Should().BeFalse();
        afterGrace.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);
    }
}
