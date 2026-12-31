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
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetClassDetail;
using OralExamination.Application.Features.AcademicHierarchy.Queries.SearchAvailableClasses;
using OralExamination.Application.Features.Auth.Commands.ChangePassword;
using OralExamination.Application.Features.Auth.Commands.RefreshToken;
using OralExamination.Application.Features.Auth.Commands.SignOut;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class TeamAuditAllNineFixesRegressionTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"team-audit-9fixes-{Guid.NewGuid():N}")
            .Options;
        return new OralExamDbContext(options);
    }

    [Fact]
    public async Task Fix1_UpdateTicketAttendance_AllowsAssignedLecturer_AndRejectsUnassignedLecturer()
    {
        await using var db = CreateDbContext();
        var assignedLecturer = new User { Id = Guid.NewGuid(), Email = "lec1@fpt.edu.vn", FullName = "Lec 1", Role = UserRole.Lecturer, IsActive = true };
        var unassignedLecturer = new User { Id = Guid.NewGuid(), Email = "lec2@fpt.edu.vn", FullName = "Lec 2", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "NET", IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id,
            Title = "FE PRN231", ExamDate = new DateOnly(2026, 12, 20), Status = "in_progress",
            ExamAttemptType = "FE", CreatedBy = officer.Id
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow.AddMinutes(-5), EndTime = DateTime.UtcNow.AddMinutes(50),
            MaxSeats = 24, ProctorUserId = assignedLecturer.Id, Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureKind = "OFFICIAL",
            Name = "Khung đề PRN231", DurationMinutes = 60, TotalQuestions = 1, IsActive = true
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id,
            SetCode = "SET-1", Status = ExamSetStatus.Official, CreatedBy = assignedLecturer.Id, IsActive = true
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ExamSetId = examSet.Id, HandedOverBy = officer.Id
        };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id,
            SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled
        };
        db.Users.AddRange(assignedLecturer, unassignedLecturer, student, officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.ExamSets.Add(examSet);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamCandidates.Add(candidate);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var handler = new UpdateTicketAttendanceCommandHandler(db);
        var unassignedRes = await handler.Handle(
            new UpdateTicketAttendanceCommand(unassignedLecturer.Id, ticket.Id, IsPresent: true, ExpectedShiftId: shift.Id),
            CancellationToken.None);
        unassignedRes.IsSuccess.Should().BeFalse();
        unassignedRes.Error.Should().StartWith("FORBIDDEN:");

        var assignedRes = await handler.Handle(
            new UpdateTicketAttendanceCommand(assignedLecturer.Id, ticket.Id, IsPresent: true, ExpectedShiftId: shift.Id),
            CancellationToken.None);
        assignedRes.IsSuccess.Should().BeTrue(assignedRes.Error);

        // Red-Team #1: Giảng viên được phân công coi thi ghi log anti-cheat thành công; GV không được phân công bị chặn FORBIDDEN
        var antiCheatHandler = new LogAntiCheatEventCommandHandler(db);
        var unauthorizedLog = await antiCheatHandler.Handle(
            new LogAntiCheatEventCommand(unassignedLecturer.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.MultipleFaces, AntiCheatSeverity.High, "Test"),
            CancellationToken.None);
        unauthorizedLog.IsSuccess.Should().BeFalse();
        unauthorizedLog.Error.Should().StartWith("FORBIDDEN:");

        var assignedLog = await antiCheatHandler.Handle(
            new LogAntiCheatEventCommand(assignedLecturer.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.MultipleFaces, AntiCheatSeverity.High, "Assigned proctor log"),
            CancellationToken.None);
        assignedLog.IsSuccess.Should().BeTrue(assignedLog.Error);
    }

    [Fact]
    public async Task Fix2_And_Fix7_RequestExamPreparation_EnforcesEntSlotCap_EvenWhenOneRoomExtended()
    {
        await using var db = CreateDbContext();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "head@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English", DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureKind = "OFFICIAL",
            Name = "Khung đề ENT104", DurationMinutes = 60, TotalQuestions = 1, IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            Title = "FE ENT104", ExamDate = new DateOnly(2026, 12, 22), Status = "scheduled",
            ExamAttemptType = "FE", ExamDistributionMode = ExamDistributionModes.SharedPerShift, CreatedBy = officer.Id
        };
        var baseStart = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var baseEnd = baseStart.AddMinutes(60);
        // Hai phòng cùng khung giờ gốc, phòng 2 đã gia hạn EndTime thêm 15 phút -> vẫn là 1 khung ca ENT (= 1 bộ đề)
        db.Users.AddRange(officer, head);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(
            new RealExamSessionShift
            {
                Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "P1", RoomLab = "Lab 101",
                StartTime = baseStart, EndTime = baseEnd, OriginalStartTime = baseStart, OriginalEndTime = baseEnd,
                MaxSeats = 20, Status = ExamShiftWindow.Scheduled
            },
            new RealExamSessionShift
            {
                Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "P2", RoomLab = "Lab 102",
                StartTime = baseStart, EndTime = baseEnd.AddMinutes(15), OriginalStartTime = baseStart, OriginalEndTime = baseEnd,
                MaxSeats = 20, Status = ExamShiftWindow.Scheduled
            });
        await db.SaveChangesAsync();

        var handler = new ExamPreparationCommandHandler(db);
        // Yêu cầu 2 bộ cho 1 khung ca ENT -> bị chặn bởi trần bộ đề ENT (MaxAllowedSets = 1)
        var overCap = await handler.Handle(
            new ExamPreparationCommand(
                session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.Request,
                Request: new RequestExamPreparation(2, DateTime.UtcNow.AddDays(1), null)),
            CancellationToken.None);
        overCap.IsSuccess.Should().BeFalse();

        // Yêu cầu đúng 1 bộ -> thành công
        var exact = await handler.Handle(
            new ExamPreparationCommand(
                session.Id, officer.Id, UserRole.ExaminationOfficer, PreparationAction.Request,
                Request: new RequestExamPreparation(1, DateTime.UtcNow.AddDays(1), null)),
            CancellationToken.None);
        exact.IsSuccess.Should().BeTrue(exact.Error);
    }

    [Fact]
    public async Task Fix3_BlocksClose_ReleasesGraceExpiredSyncTickets_WhileKeepingIncidentAndHoldBlocked()
    {
        await using var db = CreateDbContext();
        var startUtc = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(60);
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English", IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE ENT104", ExamDate = new DateOnly(2026, 12, 22), Status = "in_progress", ExamAttemptType = "FE", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101", StartTime = startUtc, EndTime = endUtc, MaxSeats = 24, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id,
            SeatNumber = 1, Status = ExamTicketStatus.InProgress, ResumeState = "ACTIVE",
            PendingAnswerCount = 2, LastSyncAt = startUtc.AddMinutes(30),
            ExamStartedAt = startUtc, ExamDeadlineUtc = endUtc
        };
        db.Users.AddRange(student, officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamCandidates.Add(candidate);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        // Trong giờ và trong 120s ân hạn -> vẫn chặn đóng ca
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(60))).Should().BeTrue();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(120))).Should().BeTrue();

        // Sau hết 120s ân hạn mà không có incident mở / HOLD / RESUME_READY -> giải phóng đóng ca
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(121))).Should().BeFalse();

        // Gói 2 + 3: CompensatedSeconds bị kẹp cứng tại Shift.EndTime, và quá Shift.EndTime + 120s luôn giải phóng đóng ca
        ticket.CompensatedSeconds = 300;
        ticket.ExamDeadlineUtc = endUtc;
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(100))).Should().BeTrue();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(121))).Should().BeFalse();

        // Nếu ở HOLD -> chặn trong [StartTime, Shift.EndTime + 120s], nhưng sau Shift.EndTime + 120s phải giải phóng đóng ca
        ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(100))).Should().BeTrue();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddHours(2))).Should().BeFalse();

        // Nếu có incident OPEN -> chặn trong [StartTime, Shift.EndTime + 120s], nhưng sau Shift.EndTime + 120s phải giải phóng đóng ca
        ticket.ResumeState = "ACTIVE";
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, Kind = "SYNC_TIMEOUT", Status = "OPEN",
            DetectedAt = endUtc, ReportedAt = endUtc
        });
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddSeconds(100))).Should().BeTrue();
        (await RecoveryGate.BlocksClose(db, shift.Id, default, endUtc.AddHours(2))).Should().BeFalse();
    }

    [Fact]
    public async Task Fix6_UniqueSessionPerSemesterCourseAttempt_AndDeleteWithUnpublishedDraftShifts()
    {
        await using var db = CreateDbContext();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "NET", IsActive = true };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(), CourseId = course.Id, StructureKind = "OFFICIAL",
            Name = "Khung đề PRN231", DurationMinutes = 60, TotalQuestions = 1, IsActive = true
        };
        db.Users.Add(officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseOfferings.Add(new CourseOffering
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            IsEnabled = true
        });
        db.ExamStructures.Add(structure);
        await db.SaveChangesAsync();

        var createHandler = new CreateOfficialExamSessionCommandHandler(db, new CreateOfficialExamSessionCommandValidator());
        var first = await createHandler.Handle(new CreateOfficialExamSessionCommand(
            officer.Id, course.Id, structure.Id, "FE PRN231", new DateOnly(2026, 12, 22),
            false, OfficialExamRules.DefaultFollowUpQuestions, "VoiceOnly", 60, "FE", semester.Id), CancellationToken.None);
        first.IsSuccess.Should().BeTrue(first.Error);

        // Trùng (SemesterId, CourseId, AttemptType = FE) phải bị chặn CONFLICT
        var duplicate = await createHandler.Handle(new CreateOfficialExamSessionCommand(
            officer.Id, course.Id, structure.Id, "FE PRN231 #2", new DateOnly(2026, 12, 23),
            false, OfficialExamRules.DefaultFollowUpQuestions, "VoiceOnly", 60, "FE", semester.Id), CancellationToken.None);
        duplicate.IsSuccess.Should().BeFalse();
        duplicate.Error.Should().StartWith("CONFLICT:");

        // AttemptType = RE trong cùng môn & học kỳ vẫn tạo được
        var reSession = await createHandler.Handle(new CreateOfficialExamSessionCommand(
            officer.Id, course.Id, structure.Id, "RE PRN231", new DateOnly(2026, 12, 28),
            false, OfficialExamRules.DefaultFollowUpQuestions, "VoiceOnly", 60, "RE", semester.Id), CancellationToken.None);
        reSession.IsSuccess.Should().BeTrue(reSession.Error);

        // Thêm ca thi nháp (scheduled, chưa publish) vào đợt FE -> vẫn cho xóa đợt thi
        var draftShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = first.Value.Id, ShiftName = "Ca nháp", RoomLab = "Lab 201",
            StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1),
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };
        db.RealExamSessionShifts.Add(draftShift);
        await db.SaveChangesAsync();

        var deleteHandler = new DeleteOfficialExamSessionCommandHandler(db);
        var deleted = await deleteHandler.Handle(new DeleteOfficialExamSessionCommand(
            officer.Id, UserRole.ExaminationOfficer, first.Value.Id), CancellationToken.None);
        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        (await db.OfficialExamSessions.AnyAsync(s => s.Id == first.Value.Id)).Should().BeFalse();
        (await db.RealExamSessionShifts.AnyAsync(sh => sh.Id == draftShift.Id)).Should().BeFalse();

        // Đợt RE có ca đã publish -> chặn xóa
        db.RealExamSessionShifts.Add(new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = reSession.Value.Id, ShiftName = "Ca đã mở", RoomLab = "Lab 202",
            StartTime = DateTime.UtcNow.AddDays(1), EndTime = DateTime.UtcNow.AddDays(1).AddHours(1),
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled, IsExamPublished = true
        });
        await db.SaveChangesAsync();

        var blockedDelete = await deleteHandler.Handle(new DeleteOfficialExamSessionCommand(
            officer.Id, UserRole.ExaminationOfficer, reSession.Value.Id), CancellationToken.None);
        blockedDelete.IsSuccess.Should().BeFalse();
        blockedDelete.Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task Fix8_ExamRecoveryController_EnforcesMinVersion426_AndIncidentMiddlewareNotifiesShiftGroup()
    {
        var sender = new Mock<ISender>();
        var controller = new ExamRecoveryController(
            sender.Object,
            new KioskSecurityOptions { EnforceMinimumVersion = true, MinimumSupportedVersion = "0.3.0" });
        var http = new DefaultHttpContext();
        http.Request.Headers[OfficialExamDeviceGuard.KioskVersionHeaderName] = "0.2.0";
        http.User = new ClaimsPrincipal(new ClaimsIdentity(new[]
        {
            new Claim("sub", Guid.NewGuid().ToString()),
            new Claim(ClaimTypes.Role, UserRole.Student)
        }, "Test"));
        controller.ControllerContext = new ControllerContext { HttpContext = http };

        var reportRes = await controller.Report(Guid.NewGuid(), new SyncReport(0), CancellationToken.None);
        var obj = reportRes.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");

        var resumeRes = await controller.Resume(Guid.NewGuid(), new ExamRecoveryController.ResumeRequest(Guid.NewGuid()), CancellationToken.None);
        resumeRes.Should().BeOfType<ObjectResult>().Subject.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);

        // Kiểm tra IncidentQueueNotification đẩy cho cả OfficerInbox và nhóm shift_{shiftId}
        var shiftId = Guid.NewGuid();
        var notifiedGroups = new List<string>();
        var clientProxy = new Mock<IAntiCheatClient>();
        clientProxy.Setup(c => c.IncidentQueueChanged()).Returns(Task.CompletedTask);
        var hubClients = new Mock<IHubClients<IAntiCheatClient>>();
        hubClients.Setup(c => c.Group(It.IsAny<string>())).Returns<string>(groupName =>
        {
            notifiedGroups.Add(groupName);
            return clientProxy.Object;
        });
        var hub = new Mock<IHubContext<AntiCheatHub, IAntiCheatClient>>();
        hub.SetupGet(h => h.Clients).Returns(hubClients.Object);

        var middleware = new IncidentQueueNotification(
            ctx =>
            {
                ctx.Response.StatusCode = StatusCodes.Status204NoContent;
                return Task.CompletedTask;
            },
            NullLogger<IncidentQueueNotification>.Instance);

        var mwContext = new DefaultHttpContext();
        mwContext.Request.Method = HttpMethods.Post;
        mwContext.Request.RouteValues["shiftId"] = shiftId.ToString();
        mwContext.SetEndpoint(new Endpoint(
            _ => Task.CompletedTask,
            new EndpointMetadataCollection(new ControllerActionDescriptor { ControllerName = "ExamRecovery", ActionName = "Forward" }),
            "ExamRecovery.Forward"));

        await middleware.InvokeAsync(mwContext, hub.Object);
        notifiedGroups.Should().Contain(AntiCheatHub.OfficerInbox);
        notifiedGroups.Should().Contain(AntiCheatHub.ShiftGroup(shiftId));

        // Red-Team #3: Approve hàng loạt đẩy SignalR tới tất cả các ShiftGroup trong IncidentShiftIds
        var shiftA = Guid.NewGuid();
        var shiftB = Guid.NewGuid();
        notifiedGroups.Clear();
        var batchContext = new DefaultHttpContext();
        batchContext.Request.Method = HttpMethods.Post;
        batchContext.Items["IncidentShiftIds"] = new[] { shiftA, shiftB };
        batchContext.SetEndpoint(new Endpoint(
            _ => Task.CompletedTask,
            new EndpointMetadataCollection(new ControllerActionDescriptor { ControllerName = "IncidentCenter", ActionName = "Approve" }),
            "IncidentCenter.Approve"));
        await middleware.InvokeAsync(batchContext, hub.Object);
        notifiedGroups.Should().Contain(AntiCheatHub.OfficerInbox);
        notifiedGroups.Should().Contain(AntiCheatHub.ShiftGroup(shiftA));
        notifiedGroups.Should().Contain(AntiCheatHub.ShiftGroup(shiftB));
    }

    [Fact]
    public async Task Fix9a_JoinCode_MaskedForUnenrolledStudents_AndVisibleForEnrolledAndOwner()
    {
        await using var db = CreateDbContext();
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "NET", IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = "lec@fpt.edu.vn", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var enrolledStudent = new User { Id = Guid.NewGuid(), Email = "sv1@fpt.edu.vn", FullName = "SV1", Role = UserRole.Student, IsActive = true };
        var outsiderStudent = new User { Id = Guid.NewGuid(), Email = "sv2@fpt.edu.vn", FullName = "SV2", Role = UserRole.Student, IsActive = true };
        var cls = new Class
        {
            Id = Guid.NewGuid(), Code = "SE1801", Name = "PRN231 SE1801", JoinCode = "SECRET99",
            CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id,
            MaxStudents = 30, IsJoinEnabled = true, AllowSelfEnrollment = true, IsActive = true
        };
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.Users.AddRange(lecturer, enrolledStudent, outsiderStudent);
        db.Classes.Add(cls);
        db.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = enrolledStudent.Id, Status = "enrolled"
        });
        await db.SaveChangesAsync();

        var searchHandler = new SearchAvailableClassesQueryHandler(db);
        // Red-Team #2: Chống substring oracle — tìm một phần JoinCode ("SECR") không trả kết quả
        var partialOracle = await searchHandler.Handle(new SearchAvailableClassesQuery(outsiderStudent.Id, Keyword: "SECR"), CancellationToken.None);
        partialOracle.IsSuccess.Should().BeTrue();
        partialOracle.Value.Should().BeEmpty();

        // Khớp chính xác toàn bộ JoinCode tìm thấy lớp nhưng vẫn ẩn JoinCode với SV chưa enroll
        var outsiderSearch = await searchHandler.Handle(new SearchAvailableClassesQuery(outsiderStudent.Id, Keyword: "SECRET99"), CancellationToken.None);
        outsiderSearch.IsSuccess.Should().BeTrue();
        outsiderSearch.Value.Should().ContainSingle();
        outsiderSearch.Value[0].JoinCode.Should().BeEmpty();

        var enrolledSearch = await searchHandler.Handle(new SearchAvailableClassesQuery(enrolledStudent.Id, Keyword: "SE1801"), CancellationToken.None);
        enrolledSearch.Value.Should().ContainSingle();
        enrolledSearch.Value[0].JoinCode.Should().Be("SECRET99");

        var ownerSearch = await searchHandler.Handle(new SearchAvailableClassesQuery(lecturer.Id, Keyword: "SE1801"), CancellationToken.None);
        ownerSearch.Value.Should().ContainSingle();
        ownerSearch.Value[0].JoinCode.Should().Be("SECRET99");

        var detailHandler = new GetClassDetailQueryHandler(db);
        (await detailHandler.Handle(new GetClassDetailQuery(cls.Id, outsiderStudent.Id, UserRole.Student), CancellationToken.None))
            .Value.JoinCode.Should().BeEmpty();
        (await detailHandler.Handle(new GetClassDetailQuery(cls.Id, enrolledStudent.Id, UserRole.Student), CancellationToken.None))
            .Value.JoinCode.Should().Be("SECRET99");
        (await detailHandler.Handle(new GetClassDetailQuery(cls.Id, lecturer.Id, UserRole.Lecturer), CancellationToken.None))
            .Value.JoinCode.Should().Be("SECRET99");
    }

    [Fact]
    public async Task Fix9b_WebSignOut_PreservesActiveDesktopExamSession_AndDesktopSignOutRevokesAll()
    {
        await using var db = CreateDbContext();
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "SV", Role = UserRole.Student, IsActive = true, AuthVersion = 3 };
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English", IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = new DateOnly(2026, 12, 22), Status = "in_progress", ExamAttemptType = "FE", CreatedBy = officer.Id };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101", StartTime = DateTime.UtcNow.AddMinutes(-10), EndTime = DateTime.UtcNow.AddMinutes(50), MaxSeats = 24, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id,
            SeatNumber = 1, Status = ExamTicketStatus.InProgress, IsLocked = false,
            DeviceId = "oes-win-device-01", DeviceSessionTokenHash = "session-hash-01"
        };

        var webRawToken = "web-refresh-token-1";
        var desktopRawToken = "dk.desktop-refresh-token-1";
        var webToken = new RefreshToken
        {
            Id = Guid.NewGuid(), UserId = student.Id,
            TokenHash = RefreshTokenCommandHandler.HashToken(webRawToken),
            ExpiresAt = DateTime.UtcNow.AddDays(7)
        };
        var desktopToken = new RefreshToken
        {
            Id = Guid.NewGuid(), UserId = student.Id,
            TokenHash = RefreshTokenCommandHandler.HashToken(desktopRawToken),
            ExpiresAt = DateTime.UtcNow.AddDays(7)
        };

        db.Users.AddRange(student, officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.OfficialExamCandidates.Add(candidate);
        db.StudentExamTickets.Add(ticket);
        db.RefreshTokens.AddRange(webToken, desktopToken);
        await db.SaveChangesAsync();

        var handler = new SignOutCommandHandler(db, new SignOutCommandValidator());

        // Web đăng xuất khi SV đang thi trên Desktop Kiosk -> chỉ thu hồi Web token, giữ nguyên AuthVersion & Desktop token
        var webSignOut = await handler.Handle(new SignOutCommand(webRawToken, student.Id, IsDesktopClient: false), CancellationToken.None);
        webSignOut.IsSuccess.Should().BeTrue();
        student.AuthVersion.Should().Be(3);
        webToken.RevokedAt.Should().NotBeNull();
        desktopToken.RevokedAt.Should().BeNull();

        // Red-Team #4: Web JWT gửi chuỗi giả mạo "dk.invalid" không khớp DB không được bump AuthVersion để đá Kiosk
        var forgedPrefixSignOut = await handler.Handle(new SignOutCommand("dk.forged-nonexistent", student.Id, IsDesktopClient: false), CancellationToken.None);
        forgedPrefixSignOut.IsSuccess.Should().BeTrue();
        student.AuthVersion.Should().Be(3);
        desktopToken.RevokedAt.Should().BeNull();

        // Desktop đăng xuất (token thật hoặc desktop claim) -> thu hồi toàn bộ & bump AuthVersion
        var desktopSignOut = await handler.Handle(new SignOutCommand(desktopRawToken, student.Id, IsDesktopClient: true), CancellationToken.None);
        desktopSignOut.IsSuccess.Should().BeTrue();
        student.AuthVersion.Should().Be(4);
        desktopToken.RevokedAt.Should().NotBeNull();
    }

    [Theory]
    [InlineData("lowercase1!", false)]
    [InlineData("UPPERCASE1!", false)]
    [InlineData("NoDigitsHere!", false)]
    [InlineData("NoSpecial123", false)]
    [InlineData("Short1!", false)]
    [InlineData("ValidPass1!", true)]
    public void Fix9c_ChangePasswordValidator_EnforcesAllFiveStrongPasswordCriteria(string newPassword, bool expectedValid)
    {
        var validator = new ChangePasswordCommandValidator();
        var result = validator.Validate(new ChangePasswordCommand(Guid.NewGuid(), "OldPass1!", newPassword));
        result.IsValid.Should().Be(expectedValid);
    }
}
