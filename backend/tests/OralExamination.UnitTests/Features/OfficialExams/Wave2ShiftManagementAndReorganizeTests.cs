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
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Wave2ShiftManagementAndReorganizeTests
{
    private static readonly DateTime FixedNowUtc = new(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc);

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private sealed class SeededRandomGenerator(int seed) : IOfficialExamRandomGenerator
    {
        private readonly Random _random = new(seed);
        public int NextInt32(int toExclusive) => _random.Next(toExclusive);
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Wave2Shifts_{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string tag, bool isActive = true) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{role.ToLowerInvariant()}.{tag}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"{role} {tag}",
        StudentCode = role == UserRole.Student ? $"SE{tag}" : null,
        Role = role,
        IsActive = isActive
    };

    private static OfficialExamsController CreateController(Mock<ISender> sender, Guid? actorId = null, string? role = null)
    {
        var controller = new OfficialExamsController(sender.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        if (actorId.HasValue)
        {
            var claims = new List<Claim> { new("sub", actorId.Value.ToString()) };
            if (!string.IsNullOrWhiteSpace(role))
            {
                claims.Add(new Claim(ClaimTypes.Role, role));
            }

            controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
        }

        return controller;
    }

    [Fact]
    public async Task GetBusySchedules_ExcludesCancelledAndCompleted_FiltersSemesterAndExcludeSession_AndEnforcesOfficerRole()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO1");
        var inactiveOfficer = MakeUser(UserRole.ExaminationOfficer, "EO2", isActive: false);
        var lecturer = MakeUser(UserRole.Lecturer, "LEC1");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");

        var semFa26 = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var semSp27 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new(2027, 1, 1), EndDate = new(2027, 4, 30), IsActive = true };
        var courseA = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English 1", SemesterId = semFa26.Id, IsActive = true };
        var courseB = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semFa26.Id, IsActive = true };
        var courseOtherSem = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "DotNet", SemesterId = semSp27.Id, IsActive = true };

        var sessionA = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseA.Id, SemesterId = semFa26.Id, Title = "ENT104 FE", ExamDate = new(2026, 12, 1), Status = "scheduled" };
        var sessionB = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseB.Id, SemesterId = semFa26.Id, Title = "SWD392 FE", ExamDate = new(2026, 12, 1), Status = "scheduled" };
        var sessionOtherSem = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseOtherSem.Id, SemesterId = semSp27.Id, Title = "PRN231 FE", ExamDate = new(2027, 2, 1), Status = "scheduled" };

        var t0 = FixedNowUtc.AddDays(5);
        var shiftAScheduled = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionA.Id, ShiftName = "Ca 1", RoomLab = "Phòng 101", StartTime = t0, EndTime = t0.AddHours(1), ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var shiftBScheduled = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca 1", RoomLab = "Phòng 102", StartTime = t0, EndTime = t0.AddHours(1), ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
        var shiftBInProgress = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca 2", RoomLab = "Phòng 103", StartTime = t0.AddHours(2), EndTime = t0.AddHours(3), ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.InProgress };
        var shiftBCancelled = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca Hủy", RoomLab = "Phòng 104", StartTime = t0, EndTime = t0.AddHours(1), ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Cancelled };
        var shiftBCompleted = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionB.Id, ShiftName = "Ca Xong", RoomLab = "Phòng 105", StartTime = t0, EndTime = t0.AddHours(1), ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Completed };
        var shiftOtherSem = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionOtherSem.Id, ShiftName = "Ca SP27", RoomLab = "Phòng 201", StartTime = new(2027, 2, 1, 2, 0, 0, DateTimeKind.Utc), EndTime = new(2027, 2, 1, 3, 0, 0, DateTimeKind.Utc), ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };

        db.Users.AddRange(officer, inactiveOfficer, lecturer, p1, p2, e1, e2);
        db.Semesters.AddRange(semFa26, semSp27);
        db.Courses.AddRange(courseA, courseB, courseOtherSem);
        db.OfficialExamSessions.AddRange(sessionA, sessionB, sessionOtherSem);
        db.RealExamSessionShifts.AddRange(shiftAScheduled, shiftBScheduled, shiftBInProgress, shiftBCancelled, shiftBCompleted, shiftOtherSem);
        await db.SaveChangesAsync();

        var handler = new GetOfficialExamBusySchedulesQueryHandler(db);

        // Unauthorized actors blocked
        (await handler.Handle(new(lecturer.Id, UserRole.Lecturer), default)).Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new(inactiveOfficer.Id, UserRole.ExaminationOfficer), default)).Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new(officer.Id, UserRole.Proctor), default)).Error.Should().StartWith("FORBIDDEN:");

        // Unfiltered returns non-cancelled cross-course shifts (including completed for 15-min turnaround checks)
        var allBusy = await handler.Handle(new(officer.Id, UserRole.ExaminationOfficer), default);
        allBusy.IsSuccess.Should().BeTrue(allBusy.Error);
        allBusy.Value.Select(x => x.ShiftId).Should().BeEquivalentTo([shiftAScheduled.Id, shiftBScheduled.Id, shiftBInProgress.Id, shiftBCompleted.Id, shiftOtherSem.Id]);

        // Filtered by semesterId + excludeSessionId returns non-cancelled shifts from other courses in FA26
        var fa26OtherCourses = await handler.Handle(
            new(officer.Id, UserRole.ExaminationOfficer, SemesterId: semFa26.Id, ExcludeSessionId: sessionA.Id),
            default);
        fa26OtherCourses.IsSuccess.Should().BeTrue(fa26OtherCourses.Error);
        fa26OtherCourses.Value.Should().HaveCount(3);
        fa26OtherCourses.Value.Select(x => x.ShiftId).Should().BeEquivalentTo([shiftBScheduled.Id, shiftBInProgress.Id, shiftBCompleted.Id]);
        var shiftBScheduledDto = fa26OtherCourses.Value.Single(x => x.ShiftId == shiftBScheduled.Id);
        shiftBScheduledDto.CourseCode.Should().Be("SWD392");
        shiftBScheduledDto.RoomLab.Should().Be("Phòng 102");
        shiftBScheduledDto.ProctorUserId.Should().Be(p2.Id);
        shiftBScheduledDto.ExaminerUserId.Should().Be(e2.Id);
    }

    [Fact]
    public async Task Reorganize_SplitToNewShift_DryRunDoesNotMutate_AndCommitMovesTicketsClearsDraftPapersAndWarnsSetDemand()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var s1 = MakeUser(UserRole.Student, "190001");
        var s2 = MakeUser(UserRole.Student, "190002");

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English 1", SemesterId = sem.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, Name = "ENT BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 45, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "ENT-SET-1", Status = ExamSetStatus.Official, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "ENT104 FE",
            ExamDate = new(2026, 12, 5),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            RequiredSetCount = 1,
            HandedOverAt = FixedNowUtc.AddHours(-1)
        };
        var sessionSet1 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = set1.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = FixedNowUtc.AddHours(-1) };

        var start1 = FixedNowUtc.AddDays(5);
        var end1 = start1.AddHours(1);
        var room1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1 - Phòng 101", RoomLab = "Phòng 101", StartTime = start1, EndTime = end1, OriginalStartTime = start1, OriginalEndTime = end1, MaxSeats = 24, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var room2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1 - Phòng 102", RoomLab = "Phòng 102", StartTime = start1, EndTime = end1, OriginalStartTime = start1, OriginalEndTime = end1, MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };

        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = room1.Id, StudentId = s1.Id, SeatNumber = 1, SessionSetId = sessionSet1.Id, Status = ExamTicketStatus.Scheduled };
        ticket1.AssignExamCode("ENT104-FA26-C1-FE-001");
        var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = room2.Id, StudentId = s2.Id, SeatNumber = 1, SessionSetId = sessionSet1.Id, Status = ExamTicketStatus.Scheduled };
        ticket2.AssignExamCode("ENT104-FA26-C1-FE-002");

        db.Users.AddRange(officer, p1, p2, e1, e2, s1, s2);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.ExamSets.Add(set1);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet1);
        db.RealExamSessionShifts.AddRange(room1, room2);
        db.StudentExamTickets.AddRange(ticket1, ticket2);
        await db.SaveChangesAsync();

        var handler = new ReorganizeSessionShiftsCommandHandler(db, new SeededRandomGenerator(1), new FixedTimeProvider(FixedNowUtc));
        var targetStart = end1.AddMinutes(30);
        var targetEnd = targetStart.AddHours(1);

        // 1. DryRun = true -> warns RequiresAdditionalExamSets = true (2 slots > 1 required/handed-over) and mutates NOTHING
        var dryRun = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.SplitToNewShift,
            DryRun: true,
            SourceShiftIds: [room2.Id],
            TargetShiftGroupName: "Ca 2",
            TargetStartTime: targetStart,
            TargetEndTime: targetEnd), default);

        dryRun.IsSuccess.Should().BeTrue(dryRun.Error);
        dryRun.Value.DryRun.Should().BeTrue();
        dryRun.Value.AffectedShiftCount.Should().Be(1);
        dryRun.Value.MovedStudentCount.Should().Be(1);
        dryRun.Value.ClearedDraftPaperTicketCount.Should().Be(1);
        dryRun.Value.RequiresAdditionalExamSets.Should().BeTrue();
        dryRun.Value.CurrentRequiredSetCount.Should().Be(1);
        dryRun.Value.MinimumRequiredSetCount.Should().Be(2);
        dryRun.Value.Conflicts.Should().BeEmpty();
        dryRun.Value.RoomPreviews.Should().ContainSingle(p => p.ShiftId == room2.Id && p.ShiftName == "Ca 2" && p.Action == ReorganizePreviewActions.Moved);

        // Verify zero mutations on DryRun
        room2.StartTime.Should().Be(start1);
        room2.OriginalStartTime.Should().Be(start1);
        room2.ShiftName.Should().Be("Ca 1 - Phòng 102");
        ticket2.SessionSetId.Should().Be(sessionSet1.Id);
        ticket2.ExamCode.Should().Be("ENT104-FA26-C1-FE-002");
        (await db.AuditLogs.CountAsync(a => a.Action == "OFFICIAL_EXAM_SHIFTS_REORGANIZED")).Should().Be(0);

        // 2. DryRun = false -> moves room2 + ticket2, updates OriginalStart/End, normalizes room1 name, clears draft paper on ticket2 without deadlocking Step 2
        var commit = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.SplitToNewShift,
            DryRun: false,
            SourceShiftIds: [room2.Id],
            TargetShiftGroupName: "Ca 2",
            TargetStartTime: targetStart,
            TargetEndTime: targetEnd), default);

        commit.IsSuccess.Should().BeTrue(commit.Error);
        commit.Value.DryRun.Should().BeFalse();
        commit.Value.RequiresAdditionalExamSets.Should().BeTrue();
        commit.Value.MinimumRequiredSetCount.Should().Be(2);
        commit.Value.ClearedDraftPaperTicketCount.Should().Be(1);

        room2.StartTime.Should().Be(targetStart);
        room2.EndTime.Should().Be(targetEnd);
        room2.OriginalStartTime.Should().Be(targetStart);
        room2.OriginalEndTime.Should().Be(targetEnd);
        room2.ShiftName.Should().Be("Ca 2");
        room1.ShiftName.Should().Be("Ca 1");

        // Ticket2 stayed on room2 with cleared draft paper; Ticket1 stayed untouched on room1
        ticket2.ShiftId.Should().Be(room2.Id);
        ticket2.SeatNumber.Should().Be(1);
        ticket2.SessionSetId.Should().BeNull();
        ticket2.ExamCode.Should().BeNull();
        ticket1.SessionSetId.Should().Be(sessionSet1.Id);
        ticket1.ExamCode.Should().Be("ENT104-FA26-C1-FE-001");

        (await db.AuditLogs.CountAsync(a => a.Action == "OFFICIAL_EXAM_SHIFTS_REORGANIZED" && a.EntityId == session.Id)).Should().Be(1);
    }

    [Fact]
    public async Task Reorganize_MergeIntoShift_DetectsRoomAndStaffCollisionsAcrossCourses_SuggestsFreeOverrides_AndCommitsAtomically()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var pFree = MakeUser(UserRole.Proctor, "P3Free");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var eFree = MakeUser(UserRole.Lecturer, "E3Free");
        var s1 = MakeUser(UserRole.Student, "191001");
        var s2 = MakeUser(UserRole.Student, "191002");

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var courseMain = new Course { Id = Guid.NewGuid(), Code = "ENT204", Name = "English 2", SemesterId = sem.Id, IsActive = true };
        var courseOther = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseMain.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 45, IsActive = true };
        var set1 = new ExamSet { Id = Guid.NewGuid(), CourseId = courseMain.Id, StructureId = structure.Id, SetCode = "ENT2-1", Status = ExamSetStatus.Official, IsActive = true };
        var set2 = new ExamSet { Id = Guid.NewGuid(), CourseId = courseMain.Id, StructureId = structure.Id, SetCode = "ENT2-2", Status = ExamSetStatus.Official, IsActive = true };

        var sessionMain = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseMain.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "ENT204 FE",
            ExamDate = new(2026, 12, 6),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            RequiredSetCount = 2
        };
        var sessionOther = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = courseOther.Id,
            SemesterId = sem.Id,
            Title = "SWD392 FE",
            ExamDate = new(2026, 12, 6),
            Status = "scheduled"
        };

        var start1 = FixedNowUtc.AddDays(6);
        var end1 = start1.AddHours(1);
        var start2 = end1.AddHours(1);
        var end2 = start2.AddHours(1);

        // Ca 1 uses Phòng 101 + p1 + e1; another course overlaps Ca 1 using Phòng 102 + p2 + e2
        var ca1Room = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionMain.Id, ShiftName = "Ca 1", RoomLab = "Phòng 101", StartTime = start1, EndTime = end1, OriginalStartTime = start1, OriginalEndTime = end1, MaxSeats = 24, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var otherCourseRoom = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionOther.Id, ShiftName = "SWD Ca 1", RoomLab = "Phòng 102", StartTime = start1, EndTime = end1, OriginalStartTime = start1, OriginalEndTime = end1, MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
        // Ca 2 uses Phòng 101 + p1 + e1 (all 3 collide when merging into Ca 1!)
        var ca2Room = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionMain.Id, ShiftName = "Ca 2", RoomLab = "Phòng 101", StartTime = start2, EndTime = end2, OriginalStartTime = start2, OriginalEndTime = end2, MaxSeats = 24, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };

        var ss1 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionMain.Id, SemesterId = sem.Id, CourseId = courseMain.Id, ExamSetId = set1.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = FixedNowUtc.AddHours(-1), RevokedAt = FixedNowUtc.AddMinutes(-30) };
        var ss2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionMain.Id, SemesterId = sem.Id, CourseId = courseMain.Id, ExamSetId = set2.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = FixedNowUtc.AddHours(-1), RevokedAt = FixedNowUtc.AddMinutes(-30) };
        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = ca1Room.Id, StudentId = s1.Id, SeatNumber = 1, SessionSetId = ss1.Id, Status = ExamTicketStatus.Scheduled };
        var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = ca2Room.Id, StudentId = s2.Id, SeatNumber = 1, SessionSetId = ss2.Id, Status = ExamTicketStatus.Scheduled };
        ticket2.AssignExamCode("ENT204-FA26-C2-FE-001");

        db.Users.AddRange(officer, p1, p2, pFree, e1, e2, eFree, s1, s2);
        db.Semesters.Add(sem);
        db.Courses.AddRange(courseMain, courseOther);
        db.ExamStructures.Add(structure);
        db.ExamSets.AddRange(set1, set2);
        db.OfficialExamSessions.AddRange(sessionMain, sessionOther);
        db.OfficialExamSessionSets.AddRange(ss1, ss2);
        db.RealExamSessionShifts.AddRange(ca1Room, otherCourseRoom, ca2Room);
        db.StudentExamTickets.AddRange(ticket1, ticket2);
        await db.SaveChangesAsync();

        var handler = new ReorganizeSessionShiftsCommandHandler(db, new SeededRandomGenerator(2), new FixedTimeProvider(FixedNowUtc));

        // 1. DryRun = true without overrides -> detects RoomLab & Proctor collisions (offline examiner is allowed across concurrent rooms)
        var dryRun = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            sessionMain.Id,
            ShiftReorganizeOperations.MergeIntoShift,
            DryRun: true,
            SourceShiftIds: [ca2Room.Id],
            TargetShiftGroupName: "Ca 1",
            TargetStartTime: start1,
            TargetEndTime: end1), default);

        dryRun.IsSuccess.Should().BeTrue(dryRun.Error);
        dryRun.Value.Conflicts.Should().HaveCount(2);
        dryRun.Value.Conflicts.Should().NotContain(c => c.Field == "examinerUserId");

        var roomConflict = dryRun.Value.Conflicts.Single(c => c.Field == "roomLab");
        roomConflict.SuggestedRoomLab.Should().NotBeNullOrWhiteSpace();
        roomConflict.SuggestedRoomLab.Should().NotBe("Phòng 101");
        roomConflict.SuggestedRoomLab.Should().NotBe("Phòng 102");

        var proctorConflict = dryRun.Value.Conflicts.Single(c => c.Field == "proctorUserId");
        proctorConflict.SuggestedProctorUserId.Should().Be(pFree.Id);

        // 2. DryRun = false without resolving conflicts -> CONFLICT and zero mutations
        var blockedCommit = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            sessionMain.Id,
            ShiftReorganizeOperations.MergeIntoShift,
            DryRun: false,
            SourceShiftIds: [ca2Room.Id],
            TargetShiftGroupName: "Ca 1",
            TargetStartTime: start1,
            TargetEndTime: end1), default);
        blockedCommit.IsSuccess.Should().BeFalse();
        blockedCommit.Error.Should().StartWith("CONFLICT:");
        ca2Room.StartTime.Should().Be(start2);

        // 3. DryRun = false WITH suggested RoomOverrides -> merges atomically, clears draft paper, auto-clamps pre-handover RequiredSetCount 2 -> 1
        var commit = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            sessionMain.Id,
            ShiftReorganizeOperations.MergeIntoShift,
            DryRun: false,
            SourceShiftIds: [ca2Room.Id],
            TargetShiftGroupName: "Ca 1",
            TargetStartTime: start1,
            TargetEndTime: end1,
            RoomOverrides:
            [
                new ReorganizeRoomOverrideDto(
                    ca2Room.Id,
                    roomConflict.SuggestedRoomLab,
                    proctorConflict.SuggestedProctorUserId,
                    eFree.Id)
            ]), default);

        commit.IsSuccess.Should().BeTrue(commit.Error);
        commit.Value.Conflicts.Should().BeEmpty();
        commit.Value.MovedStudentCount.Should().Be(1);
        commit.Value.ClearedDraftPaperTicketCount.Should().Be(1);
        commit.Value.CurrentRequiredSetCount.Should().Be(1);
        commit.Value.MinimumRequiredSetCount.Should().Be(1);

        ca2Room.StartTime.Should().Be(start1);
        ca2Room.EndTime.Should().Be(end1);
        ca2Room.OriginalStartTime.Should().Be(start1);
        ca2Room.OriginalEndTime.Should().Be(end1);
        ca2Room.RoomLab.Should().Be(roomConflict.SuggestedRoomLab);
        ca2Room.ProctorUserId.Should().Be(pFree.Id);
        ca2Room.ExaminerUserId.Should().Be(eFree.Id);
        ca2Room.ShiftName.Should().Be($"Ca 1 - {roomConflict.SuggestedRoomLab}");
        ca1Room.ShiftName.Should().Be("Ca 1 - Phòng 101");
        sessionMain.RequiredSetCount.Should().Be(1);

        ticket2.SessionSetId.Should().BeNull();
        ticket2.ExamCode.Should().BeNull();
        ticket1.SessionSetId.Should().Be(ss1.Id);
    }

    [Fact]
    public async Task Reorganize_DissolveShifts_WaterFillingPreservesExistingSeats_ExpandsUpToCap40_Enforces422And15mSoftCancelAndRenumbers()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var p3 = MakeUser(UserRole.Proctor, "P3");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var e3 = MakeUser(UserRole.Lecturer, "E3");

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "SWD392 FE",
            ExamDate = new(2026, 12, 7),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.UniquePerStudent
        };

        var ca1Start = FixedNowUtc.AddDays(5);
        var ca2Start = ca1Start.AddHours(2);
        var ca3Start = ca2Start.AddHours(2);

        // Ca 1 (room1): MaxSeats=5, already has 4 students at non-contiguous seats [1, 3, 4, 5] (1 free seat: #2)
        // Ca 2 (room2): MaxSeats=5, already has 2 students at seats [2, 5] (3 free seats: #1, #3, #4)
        // Ca 3 (room3): MaxSeats=6, has 6 students to relocate (total free before expand = 4 < 6)
        var ca1Room = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca A", RoomLab = "Lab 101", StartTime = ca1Start, EndTime = ca1Start.AddHours(1), OriginalStartTime = ca1Start, OriginalEndTime = ca1Start.AddHours(1), MaxSeats = 5, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var ca2Room = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca B", RoomLab = "Lab 102", StartTime = ca2Start, EndTime = ca2Start.AddHours(1), OriginalStartTime = ca2Start, OriginalEndTime = ca2Start.AddHours(1), MaxSeats = 5, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
        var ca3Room = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca C", RoomLab = "Lab 103", StartTime = ca3Start, EndTime = ca3Start.AddHours(1), OriginalStartTime = ca3Start, OriginalEndTime = ca3Start.AddHours(1), MaxSeats = 6, ProctorUserId = p3.Id, ExaminerUserId = e3.Id, Status = ExamShiftWindow.Scheduled };

        db.Users.AddRange(officer, p1, p2, p3, e1, e2, e3);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(ca1Room, ca2Room, ca3Room);

        var existingSeatSnapshot = new Dictionary<Guid, (Guid ShiftId, int SeatNumber)>();
        var studentIdx = 1;
        foreach (var seat in new[] { 1, 3, 4, 5 })
        {
            var sv = MakeUser(UserRole.Student, $"1920{studentIdx++:D2}");
            var t = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = ca1Room.Id, StudentId = sv.Id, SeatNumber = seat, Status = ExamTicketStatus.Scheduled };
            db.Users.Add(sv);
            db.StudentExamTickets.Add(t);
            existingSeatSnapshot[t.Id] = (ca1Room.Id, seat);
        }

        foreach (var seat in new[] { 2, 5 })
        {
            var sv = MakeUser(UserRole.Student, $"1920{studentIdx++:D2}");
            var t = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = ca2Room.Id, StudentId = sv.Id, SeatNumber = seat, Status = ExamTicketStatus.Scheduled };
            db.Users.Add(sv);
            db.StudentExamTickets.Add(t);
            existingSeatSnapshot[t.Id] = (ca2Room.Id, seat);
        }

        var ca3Tickets = new List<StudentExamTicket>();
        for (var seat = 1; seat <= 6; seat++)
        {
            var sv = MakeUser(UserRole.Student, $"1920{studentIdx++:D2}");
            var t = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = ca3Room.Id, StudentId = sv.Id, SeatNumber = seat, SessionSetId = Guid.NewGuid(), Status = ExamTicketStatus.Scheduled };
            t.AssignExamCode($"SWD392-FA26-C3-FE-00{seat}");
            db.Users.Add(sv);
            db.StudentExamTickets.Add(t);
            ca3Tickets.Add(t);
        }

        await db.SaveChangesAsync();

        var handler = new ReorganizeSessionShiftsCommandHandler(db, new SeededRandomGenerator(7), new FixedTimeProvider(FixedNowUtc));

        // 1. Insufficient seats without ExpandRecipientMaxSeatsUpTo -> 422 UNPROCESSABLE: INSUFFICIENT_RECIPIENT_SEATS
        var insufficient = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            DryRun: false,
            SourceShiftIds: [ca3Room.Id],
            DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
            RecipientShiftIds: [ca1Room.Id, ca2Room.Id]), default);

        insufficient.IsSuccess.Should().BeFalse();
        insufficient.Error.Should().StartWith("UNPROCESSABLE: INSUFFICIENT_RECIPIENT_SEATS:");
        (await db.RealExamSessionShifts.CountAsync(s => s.Id == ca3Room.Id)).Should().Be(1);

        // 2. With ExpandRecipientMaxSeatsUpTo = 6 -> expands both recipients minimally to 6 (+2 seats total = 6 free), balances Water-Filling (6 vs 6), preserves 100% existing seats, hard-deletes ca3Room, renumbers to Ca 1 & Ca 2
        var dissolve = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            DryRun: false,
            SourceShiftIds: [ca3Room.Id],
            DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
            RecipientShiftIds: [ca1Room.Id, ca2Room.Id],
            ExpandRecipientMaxSeatsUpTo: 6,
            RenumberPreOpenShifts: true), default);

        dissolve.IsSuccess.Should().BeTrue(dissolve.Error);
        dissolve.Value.MovedStudentCount.Should().Be(6);
        dissolve.Value.DeletedShiftCount.Should().Be(1);
        dissolve.Value.CancelledInsteadOfDeletedCount.Should().Be(0);
        dissolve.Value.ClearedDraftPaperTicketCount.Should().Be(6);

        (await db.RealExamSessionShifts.AnyAsync(s => s.Id == ca3Room.Id)).Should().BeFalse();
        ca1Room.MaxSeats.Should().Be(6);
        ca2Room.MaxSeats.Should().Be(6);
        ca1Room.ShiftName.Should().Be("Ca 1");
        ca2Room.ShiftName.Should().Be("Ca 2");

        // Existing recipient students kept their EXACT ShiftId and SeatNumber (100% preserved)
        var allTicketsAfter = await db.StudentExamTickets.AsNoTracking().ToListAsync();
        foreach (var (ticketId, (origShift, origSeat)) in existingSeatSnapshot)
        {
            var found = allTicketsAfter.Single(t => t.Id == ticketId);
            found.ShiftId.Should().Be(origShift);
            found.SeatNumber.Should().Be(origSeat);
        }

        // Balanced Water-Filling totals: Ca 1 had 4 -> 6 (+2 at seats 2, 6); Ca 2 had 2 -> 6 (+4 at seats 1, 3, 4, 6)
        var ca1TicketsAfter = allTicketsAfter.Where(t => t.ShiftId == ca1Room.Id).ToList();
        var ca2TicketsAfter = allTicketsAfter.Where(t => t.ShiftId == ca2Room.Id).ToList();
        ca1TicketsAfter.Should().HaveCount(6);
        ca2TicketsAfter.Should().HaveCount(6);
        ca1TicketsAfter.Select(t => t.SeatNumber).OrderBy(x => x).Should().Equal(1, 2, 3, 4, 5, 6);
        ca2TicketsAfter.Select(t => t.SeatNumber).OrderBy(x => x).Should().Equal(1, 2, 3, 4, 5, 6);

        // Relocated tickets had draft SessionSetId & ExamCode cleared
        foreach (var moved in ca3Tickets)
        {
            var reloaded = allTicketsAfter.Single(t => t.Id == moved.Id);
            reloaded.SessionSetId.Should().BeNull();
            reloaded.ExamCode.Should().BeNull();
        }

        // 3. Single broken room dissolve within 15m of StartTime -> requires CancelReason, soft-cancels instead of deleting, returns students to waiting list
        var brokenStart = FixedNowUtc.AddMinutes(10); // now >= start - 15m
        var brokenRoom = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 3 - Phòng hỏng", RoomLab = "Lab 109", StartTime = brokenStart, EndTime = brokenStart.AddHours(1), OriginalStartTime = brokenStart, OriginalEndTime = brokenStart.AddHours(1), MaxSeats = 24, ProctorUserId = p3.Id, ExaminerUserId = e3.Id, Status = ExamShiftWindow.Scheduled };
        var brokenStudent = MakeUser(UserRole.Student, "192099");
        var brokenCandidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = brokenStudent.Id, ImportedBy = officer.Id };
        var brokenTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = brokenRoom.Id, StudentId = brokenStudent.Id, CandidateId = brokenCandidate.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.Users.Add(brokenStudent);
        db.OfficialExamCandidates.Add(brokenCandidate);
        db.RealExamSessionShifts.Add(brokenRoom);
        db.StudentExamTickets.Add(brokenTicket);
        await db.SaveChangesAsync();

        var missingReason = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            DryRun: false,
            SourceShiftIds: [brokenRoom.Id],
            DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList), default);
        missingReason.IsSuccess.Should().BeFalse();
        missingReason.Error.Should().StartWith("UNPROCESSABLE: CANCEL_REASON_REQUIRED:");

        var softCancel = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            DryRun: false,
            SourceShiftIds: [brokenRoom.Id],
            DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList,
            CancelReason: "Phòng Lab 109 hỏng máy lạnh trước giờ thi"), default);

        softCancel.IsSuccess.Should().BeTrue(softCancel.Error);
        softCancel.Value.CancelledInsteadOfDeletedCount.Should().Be(1);
        softCancel.Value.DeletedShiftCount.Should().Be(0);
        softCancel.Value.ReturnedToWaitingCount.Should().Be(1);
        brokenRoom.Status.Should().Be(ExamShiftWindow.Cancelled);
        (await db.StudentExamTickets.AnyAsync(t => t.Id == brokenTicket.Id)).Should().BeFalse();
        (await db.OfficialExamCandidates.AnyAsync(c => c.Id == brokenCandidate.Id)).Should().BeTrue();
        var reorgAudits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "OFFICIAL_EXAM_SHIFTS_REORGANIZED" && a.EntityId == session.Id)
            .ToListAsync();
        reorgAudits.Should().HaveCount(2);
        var cancelAuditPayload = reorgAudits
            .Select(a => JsonDocument.Parse(a.NewValues!))
            .Single(doc => doc.RootElement.GetProperty("cancelledInsteadOfDeletedCount").GetInt32() == 1);
        using (cancelAuditPayload)
        {
            cancelAuditPayload.RootElement.GetProperty("cancelReason").GetString()
                .Should().Be("Phòng Lab 109 hỏng máy lạnh trước giờ thi");
        }
    }

    [Fact]
    public async Task Reorganize_DissolveShifts_ClampsExpandRecipientMaxSeatsUpToHardMax40()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "Cap 40", ExamDate = new(2026, 12, 8), Status = "scheduled" };

        var t1 = FixedNowUtc.AddDays(5);
        var t2 = t1.AddHours(2);
        var recipient = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = t1, EndTime = t1.AddHours(1), MaxSeats = 39, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var source = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 2", StartTime = t2, EndTime = t2.AddHours(1), MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };

        db.Users.AddRange(officer, p1, p2, e1, e2);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(recipient, source);

        for (var seat = 1; seat <= 39; seat++)
        {
            db.StudentExamTickets.Add(new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = recipient.Id, StudentId = Guid.NewGuid(), SeatNumber = seat, Status = ExamTicketStatus.Scheduled });
        }

        // 2 students in source -> recipient can expand at most to 40 (only 1 seat available) even if ExpandRecipientMaxSeatsUpTo = 50!
        db.StudentExamTickets.Add(new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = source.Id, StudentId = Guid.NewGuid(), SeatNumber = 1, Status = ExamTicketStatus.Scheduled });
        db.StudentExamTickets.Add(new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = source.Id, StudentId = Guid.NewGuid(), SeatNumber = 2, Status = ExamTicketStatus.Scheduled });
        await db.SaveChangesAsync();

        var handler = new ReorganizeSessionShiftsCommandHandler(db, new SeededRandomGenerator(3), new FixedTimeProvider(FixedNowUtc));
        var overCap = await handler.Handle(new ReorganizeSessionShiftsCommand(
            officer.Id,
            UserRole.ExaminationOfficer,
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            DryRun: false,
            SourceShiftIds: [source.Id],
            DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
            RecipientShiftIds: [recipient.Id],
            ExpandRecipientMaxSeatsUpTo: 50), default);

        overCap.IsSuccess.Should().BeFalse();
        overCap.Error.Should().StartWith("UNPROCESSABLE: INSUFFICIENT_RECIPIENT_SEATS:");
        recipient.MaxSeats.Should().Be(39);
    }

    [Fact]
    public async Task ShiftMutationGuard_BlocksDeleteCancelReorganizeUpdateAndForceSessionDelete_WhenTicketHasExamRecoveryIncident_AndEnforces15mDeleteCutoff()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var sv = MakeUser(UserRole.Student, "193001");

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "Guard Session", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)), Status = "scheduled" };

        var futureStart = DateTime.UtcNow.AddDays(3);
        var incidentShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Incident", RoomLab = "Lab 1", StartTime = futureStart, EndTime = futureStart.AddHours(1), MaxSeats = 24, ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var soonShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Soon", RoomLab = "Lab 2", StartTime = DateTime.UtcNow.AddMinutes(10), EndTime = DateTime.UtcNow.AddMinutes(70), MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };
        var safeDeleteShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Safe", RoomLab = "Lab 3", StartTime = DateTime.UtcNow.AddMinutes(30), EndTime = DateTime.UtcNow.AddMinutes(90), MaxSeats = 24, ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };

        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = incidentShift.Id, StudentId = sv.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var incident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            DetectedAt = DateTime.UtcNow.AddMinutes(-2),
            ReportedAt = DateTime.UtcNow.AddMinutes(-1),
            Status = "OPEN"
        };

        db.Users.AddRange(officer, p1, p2, e1, e2, sv);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(incidentShift, soonShift, safeDeleteShift);
        db.StudentExamTickets.Add(ticket);
        db.ExamRecoveryIncidents.Add(incident);
        await db.SaveChangesAsync();

        // All 5 mutation paths MUST fail cleanly when ticket has ExamRecoveryIncident
        var delBlocked = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, incidentShift.Id, RevokeUnusedTickets: true), default);
        delBlocked.IsSuccess.Should().BeFalse();
        delBlocked.Error.Should().Be(ShiftMutationErrors.HasUsedTickets);

        var cancelBlocked = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, incidentShift.Id, ExamShiftWindow.Cancelled, "Lý do hủy"), default);
        cancelBlocked.IsSuccess.Should().BeFalse();
        cancelBlocked.Error.Should().StartWith("CONFLICT:");

        var reorgBlocked = await new ReorganizeSessionShiftsCommandHandler(db).Handle(
            new ReorganizeSessionShiftsCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, ShiftReorganizeOperations.DissolveShifts, DryRun: false, SourceShiftIds: [incidentShift.Id], DissolveStudentMode: DissolveStudentModes.ReturnToWaitingList), default);
        reorgBlocked.IsSuccess.Should().BeFalse();
        reorgBlocked.Error.Should().StartWith("CONFLICT:");

        var ticketMoveBlocked = await new UpdateExamTicketCommandHandler(db).Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, safeDeleteShift.Id, 2), default);
        ticketMoveBlocked.IsSuccess.Should().BeFalse();
        ticketMoveBlocked.Error.Should().StartWith("CONFLICT:");

        var forceSessionDeleteBlocked = await new DeleteOfficialExamSessionCommandHandler(db).Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, ForceCleanDraftSession: true), default);
        forceSessionDeleteBlocked.IsSuccess.Should().BeFalse();
        forceSessionDeleteBlocked.Error.Should().StartWith("CONFLICT:");

        // 15-minute pre-delete cutoff: 10m before StartTime -> blocked; 30m before StartTime -> allowed
        var delSoonBlocked = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, soonShift.Id), default);
        delSoonBlocked.IsSuccess.Should().BeFalse();
        delSoonBlocked.Error.Should().Be(ShiftMutationErrors.AlreadyStarted);

        var delSafe = await new DeleteExamShiftCommandHandler(db).Handle(
            new DeleteExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, safeDeleteShift.Id), default);
        delSafe.IsSuccess.Should().BeTrue(delSafe.Error);
    }

    [Fact]
    public async Task UpdateExamShiftStatus_Cancelled_RecordsReasonInAuditLog_ClampsPreHandoverRequiredSetCount_AndAllowsPostHandoverSurplus()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var p1 = MakeUser(UserRole.Proctor, "P1");
        var p2 = MakeUser(UserRole.Proctor, "P2");
        var e1 = MakeUser(UserRole.Lecturer, "E1");
        var e2 = MakeUser(UserRole.Lecturer, "E2");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "ENT104", Name = "English 1", SemesterId = sem.Id, IsActive = true };
        var start1 = DateTime.UtcNow.AddDays(4);
        var start2 = start1.AddHours(2);

        // Pre-handover SHARED_PER_SHIFT session with 2 shifts and RequiredSetCount = 2
        var preSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "Pre-Handover",
            ExamDate = DateOnly.FromDateTime(start1),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            RequiredSetCount = 2
        };
        var preShift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = preSession.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = start1, EndTime = start1.AddHours(1), OriginalStartTime = start1, OriginalEndTime = start1.AddHours(1), ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var preShift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = preSession.Id, ShiftName = "Ca 2", RoomLab = "Lab 2", StartTime = start2, EndTime = start2.AddHours(1), OriginalStartTime = start2, OriginalEndTime = start2.AddHours(1), ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };

        // Post-handover SHARED_PER_SHIFT session with 2 shifts and RequiredSetCount = 2
        var postSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            Title = "Post-Handover",
            ExamDate = DateOnly.FromDateTime(start1),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.SharedPerShift,
            RequiredSetCount = 2,
            HandedOverAt = DateTime.UtcNow.AddMinutes(-10)
        };
        var postShift1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = postSession.Id, ShiftName = "Ca 1", RoomLab = "Lab 3", StartTime = start1, EndTime = start1.AddHours(1), OriginalStartTime = start1, OriginalEndTime = start1.AddHours(1), ProctorUserId = p1.Id, ExaminerUserId = e1.Id, Status = ExamShiftWindow.Scheduled };
        var postShift2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = postSession.Id, ShiftName = "Ca 2", RoomLab = "Lab 4", StartTime = start2, EndTime = start2.AddHours(1), OriginalStartTime = start2, OriginalEndTime = start2.AddHours(1), ProctorUserId = p2.Id, ExaminerUserId = e2.Id, Status = ExamShiftWindow.Scheduled };

        db.Users.AddRange(officer, p1, p2, e1, e2);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.OfficialExamSessions.AddRange(preSession, postSession);
        db.RealExamSessionShifts.AddRange(preShift1, preShift2, postShift1, postShift2);
        await db.SaveChangesAsync();

        var handler = new UpdateExamShiftStatusCommandHandler(db);

        // Reason > 500 chars rejected
        var tooLongReason = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, preShift2.Id, ExamShiftWindow.Cancelled, new string('R', 501)),
            default);
        tooLongReason.IsSuccess.Should().BeFalse();
        tooLongReason.Error.Should().StartWith("VALIDATION:");

        // Pre-handover cancel: records Reason in AuditLog & auto-clamps RequiredSetCount 2 -> 1
        var cancelPre = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, preShift2.Id, ExamShiftWindow.Cancelled, "Mất điện tầng 3"),
            default);
        cancelPre.IsSuccess.Should().BeTrue(cancelPre.Error);
        preShift2.Status.Should().Be(ExamShiftWindow.Cancelled);
        preSession.RequiredSetCount.Should().Be(1);

        var preAudit = await db.AuditLogs.SingleAsync(a => a.Action == "OFFICIAL_EXAM_SHIFT_STATUS_UPDATED" && a.EntityId == preShift2.Id);
        using var preDoc = JsonDocument.Parse(preAudit.NewValues!);
        preDoc.RootElement.GetProperty("reason").GetString().Should().Be("Mất điện tầng 3");
        preDoc.RootElement.GetProperty("updatedRequiredSetCount").GetInt32().Should().Be(1);

        // Post-handover cancel: succeeds without 422 and keeps RequiredSetCount = 2 (surplus stays in pool)
        var cancelPost = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, postShift2.Id, ExamShiftWindow.Cancelled, "Dồn phòng thi"),
            default);
        cancelPost.IsSuccess.Should().BeTrue(cancelPost.Error);
        postShift2.Status.Should().Be(ExamShiftWindow.Cancelled);
        postSession.RequiredSetCount.Should().Be(2);
    }

    [Fact]
    public async Task UpdateExamShift_EvictOverflowToWaitingList_EvictsHighestSeatsCompactsSparseSeatsAndLogsAudit()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var proctor = MakeUser(UserRole.Proctor, "P1");
        var examiner = MakeUser(UserRole.Lecturer, "E1");
        var start = DateTime.UtcNow.AddDays(4);
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = start,
            EndTime = start.AddHours(1),
            MaxSeats = 10,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = ExamShiftWindow.Scheduled
        };

        // 5 tickets at sparse seats [1, 4, 7, 9, 10]
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var t4 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 4, Status = ExamTicketStatus.Scheduled };
        var t7 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 7, Status = ExamTicketStatus.Scheduled };
        var t9 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 9, Status = ExamTicketStatus.Scheduled };
        var t10 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 10, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(officer, proctor, examiner);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.AddRange(t1, t4, t7, t9, t10);
        await db.SaveChangesAsync();

        var handler = new UpdateExamShiftCommandHandler(db);

        // Shrink 10 -> 3 with EvictOverflowToWaitingList = false -> rejected
        var rejected = await handler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, shift.Id, shift.ShiftName, shift.RoomLab,
            start, start.AddHours(1), proctor.Id, examiner.Id, MaxSeats: 3, EvictOverflowToWaitingList: false), default);
        rejected.IsSuccess.Should().BeFalse();
        rejected.Error.Should().Be(ShiftMutationErrors.CapacityBelowAllocation);

        // Shrink 10 -> 3 with EvictOverflowToWaitingList = true -> evicts seats 10 & 9, compacts 4 & 7 into 2 & 3, logs audit
        var shrunk = await handler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, shift.Id, shift.ShiftName, shift.RoomLab,
            start, start.AddHours(1), proctor.Id, examiner.Id, MaxSeats: 3, EvictOverflowToWaitingList: true), default);
        shrunk.IsSuccess.Should().BeTrue(shrunk.Error);
        shift.MaxSeats.Should().Be(3);

        var remaining = await db.StudentExamTickets.AsNoTracking().Where(t => t.ShiftId == shift.Id).OrderBy(t => t.SeatNumber).ToListAsync();
        remaining.Select(t => t.Id).Should().Equal(t1.Id, t4.Id, t7.Id);
        remaining.Select(t => t.SeatNumber).Should().Equal(1, 2, 3);

        var audit = await db.AuditLogs.SingleAsync(a => a.Action == "UPDATE_OFFICIAL_EXAM_SHIFT_CAPACITY_EVICTED" && a.EntityId == shift.Id);
        audit.NewValues.Should().Contain("\"evictedTicketCount\":2");
        audit.NewValues.Should().Contain("\"compactedTicketCount\":2");

        // Published shift MUST remain strictly blocked even with EvictOverflowToWaitingList = true
        shift.IsExamPublished = true;
        await db.SaveChangesAsync();
        var blockedPublished = await handler.Handle(new UpdateExamShiftCommand(
            officer.Id, UserRole.ExaminationOfficer, shift.Id, shift.ShiftName, shift.RoomLab,
            start, start.AddHours(1), proctor.Id, examiner.Id, MaxSeats: 2, EvictOverflowToWaitingList: true), default);
        blockedPublished.IsSuccess.Should().BeFalse();
        blockedPublished.Error.Should().Be(ShiftMutationErrors.Published);
    }

    [Fact]
    public async Task DeleteOfficialExamSession_ForceCleanDraftSession_CleansAllDraftArtifactsAndRestoresExamSets_WhileBlockingPublishedOrProtected()
    {
        await using var db = CreateDb();
        var officer = MakeUser(UserRole.ExaminationOfficer, "EO");
        var head = MakeUser(UserRole.DepartmentHead, "DH");
        var lecturer = MakeUser(UserRole.Lecturer, "LEC");
        var student = MakeUser(UserRole.Student, "194001");
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddMonths(1)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 45, IsActive = true };

        var draftSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "Draft Session",
            ExamDate = new(2026, 12, 10),
            Status = "scheduled",
            HandedOverAt = FixedNowUtc.AddMinutes(-5),
            HandedOverBy = head.Id
        };
        var otherActiveSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = sem.Id,
            ExamStructureId = structure.Id,
            Title = "Other Active Session",
            ExamDate = new(2026, 12, 15),
            ExamAttemptType = OfficialExamAttemptType.RetakeExam,
            Status = "scheduled"
        };

        var assignment = new ExamAuthoringAssignment
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SessionId = draftSession.Id,
            StructureId = structure.Id,
            LecturerId = lecturer.Id,
            AssignedBy = head.Id,
            SetCount = 1,
            Deadline = FixedNowUtc.AddDays(5)
        };
        // Set 1: exclusively held by draftSession with Status = HandedOver -> MUST revert to Official & detach AssignmentId
        var exclusiveSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, AssignmentId = assignment.Id, SetCode = "SET-EXCL", Status = ExamSetStatus.HandedOver, IsActive = true };
        // Set 2: held by BOTH draftSession and otherActiveSession -> MUST remain HandedOver
        var sharedSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-SHARED", Status = ExamSetStatus.HandedOver, IsActive = true };

        var draftSs1 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = draftSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = exclusiveSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.NewAuthored, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddMinutes(-5) };
        var draftSs2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = draftSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = sharedSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddMinutes(-5) };
        var otherSs2 = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = otherActiveSession.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = sharedSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = FixedNowUtc.AddMinutes(-4) };

        var draftShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = draftSession.Id, ShiftName = "Ca 1", RoomLab = "Lab 1", StartTime = FixedNowUtc.AddDays(10), EndTime = FixedNowUtc.AddDays(10).AddHours(1), MaxSeats = 24, Status = ExamShiftWindow.Scheduled, IsExamPublished = false };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = draftSession.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var draftTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = draftShift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = draftSs1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        // Published session that MUST be strictly blocked even with ForceCleanDraftSession = true
        var publishedSession = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, ExamStructureId = structure.Id, Title = "Published Session", ExamDate = new(2026, 12, 12), Status = "scheduled" };
        var publishedShift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = publishedSession.Id, ShiftName = "Ca Pub", RoomLab = "Lab Pub", StartTime = FixedNowUtc.AddDays(12), EndTime = FixedNowUtc.AddDays(12).AddHours(1), MaxSeats = 24, Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc };

        db.Users.AddRange(officer, head, lecturer, student);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.ExamStructures.Add(structure);
        db.OfficialExamSessions.AddRange(draftSession, otherActiveSession, publishedSession);
        db.ExamAuthoringAssignments.Add(assignment);
        db.ExamSets.AddRange(exclusiveSet, sharedSet);
        db.OfficialExamSessionSets.AddRange(draftSs1, draftSs2, otherSs2);
        db.RealExamSessionShifts.AddRange(draftShift, publishedShift);
        db.OfficialExamCandidates.Add(candidate);
        db.StudentExamTickets.Add(draftTicket);
        await db.SaveChangesAsync();

        var handler = new DeleteOfficialExamSessionCommandHandler(db);

        // Published shift blocks ForceCleanDraftSession with 409 CONFLICT
        var blockedPublished = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, publishedSession.Id, ForceCleanDraftSession: true),
            default);
        blockedPublished.IsSuccess.Should().BeFalse();
        blockedPublished.Error.Should().StartWith("CONFLICT:");
        (await db.OfficialExamSessions.AnyAsync(s => s.Id == publishedSession.Id)).Should().BeTrue();

        // Default (ForceCleanDraftSession = false) still blocks draftSession with 409 CONFLICT
        var blockedDefault = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, draftSession.Id, ForceCleanDraftSession: false),
            default);
        blockedDefault.IsSuccess.Should().BeFalse();
        blockedDefault.Error.Should().StartWith("CONFLICT:");

        // ForceCleanDraftSession = true cleans everything atomically & restores exclusiveSet to Official bank status
        var forceDeleted = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, draftSession.Id, ForceCleanDraftSession: true),
            default);
        forceDeleted.IsSuccess.Should().BeTrue(forceDeleted.Error);

        (await db.OfficialExamSessions.AnyAsync(s => s.Id == draftSession.Id)).Should().BeFalse();
        (await db.RealExamSessionShifts.AnyAsync(s => s.Id == draftShift.Id)).Should().BeFalse();
        (await db.StudentExamTickets.AnyAsync(t => t.Id == draftTicket.Id)).Should().BeFalse();
        (await db.OfficialExamCandidates.AnyAsync(c => c.Id == candidate.Id)).Should().BeFalse();
        (await db.ExamAuthoringAssignments.AnyAsync(a => a.Id == assignment.Id)).Should().BeFalse();
        (await db.OfficialExamSessionSets.AnyAsync(ss => ss.SessionId == draftSession.Id)).Should().BeFalse();

        // Both ExamSets survive in DB; exclusiveSet reverted to Official with AssignmentId = null; sharedSet kept HandedOver
        var reloadedExclusive = await db.ExamSets.AsNoTracking().SingleAsync(e => e.Id == exclusiveSet.Id);
        reloadedExclusive.Status.Should().Be(ExamSetStatus.Official);
        reloadedExclusive.AssignmentId.Should().BeNull();

        var reloadedShared = await db.ExamSets.AsNoTracking().SingleAsync(e => e.Id == sharedSet.Id);
        reloadedShared.Status.Should().Be(ExamSetStatus.HandedOver);

        (await db.AuditLogs.CountAsync(a => a.Action == "EXAM_SET_REVOKED")).Should().Be(2);
        var deleteAudit = await db.AuditLogs.SingleAsync(a => a.Action == "OFFICIAL_EXAM_SESSION_DELETED" && a.EntityId == draftSession.Id);
        deleteAudit.OldValues.Should().Contain("\"forceCleanDraftSession\":true");
        deleteAudit.OldValues.Should().Contain("\"revokedActiveSessionSetCount\":2");
    }

    [Fact]
    public async Task OfficialExamsController_Wave2Endpoints_WireParametersAndMapRfc7807Problems()
    {
        var sender = new Mock<ISender>();
        var actorId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var semesterId = Guid.NewGuid();

        // 401 when unauthenticated
        var anonController = CreateController(sender);
        (await anonController.GetBusySchedules(semesterId, sessionId)).Should().BeOfType<UnauthorizedResult>();
        (await anonController.ReorganizeSessionShifts(sessionId, new ReorganizeSessionShiftsRequest())).Should().BeOfType<UnauthorizedResult>();

        var controller = CreateController(sender, actorId, UserRole.ExaminationOfficer);

        // Busy schedules 200 OK
        var busyList = new List<BusyScheduleShiftDto>
        {
            new(shiftId, sessionId, Guid.NewGuid(), "SWD392", "Ca 1", "Phòng 101", FixedNowUtc, FixedNowUtc.AddHours(1), Guid.NewGuid(), Guid.NewGuid())
        };
        sender.Setup(s => s.Send(It.Is<GetOfficialExamBusySchedulesQuery>(q =>
                q.ActorUserId == actorId && q.SemesterId == semesterId && q.ExcludeSessionId == sessionId), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<List<BusyScheduleShiftDto>>.Success(busyList));
        var busyOk = await controller.GetBusySchedules(semesterId, sessionId) as OkObjectResult;
        busyOk!.StatusCode.Should().Be(StatusCodes.Status200OK);
        busyOk.Value.Should().BeSameAs(busyList);

        // Reorganize null body -> 400 RFC 7807 ProblemDetails
        var nullBody = await controller.ReorganizeSessionShifts(sessionId, null) as ObjectResult;
        nullBody!.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        nullBody.Value.Should().BeOfType<ProblemDetails>();

        // Reorganize 422 mapping
        sender.Setup(s => s.Send(It.IsAny<ReorganizeSessionShiftsCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ReorganizeSessionShiftsResponse>.Failure("UNPROCESSABLE: INSUFFICIENT_RECIPIENT_SEATS: Thiếu ghế."));
        var unprocessable = await controller.ReorganizeSessionShifts(sessionId, new ReorganizeSessionShiftsRequest
        {
            Operation = ShiftReorganizeOperations.DissolveShifts,
            SourceShiftIds = [shiftId]
        }) as ObjectResult;
        unprocessable!.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        unprocessable.Value.Should().BeOfType<ProblemDetails>();

        // DeleteSession forwards forceCleanDraftSession = true
        sender.Setup(s => s.Send(It.Is<DeleteOfficialExamSessionCommand>(c =>
                c.SessionId == sessionId && c.ForceCleanDraftSession && c.ClearUnallocatedCandidates), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success());
        var deleteOk = await controller.DeleteSession(sessionId, CancellationToken.None, clearUnallocatedCandidates: true, forceCleanDraftSession: true);
        deleteOk.Should().BeOfType<NoContentResult>();

        // UpdateShift forwards EvictOverflowToWaitingList = true
        sender.Setup(s => s.Send(It.Is<UpdateExamShiftCommand>(c =>
                c.ShiftId == shiftId && c.EvictOverflowToWaitingList), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success());
        var updateShiftOk = await controller.UpdateShift(shiftId, new UpdateExamShiftRequest(
            "Ca 1", "Lab 1", FixedNowUtc.AddDays(2), FixedNowUtc.AddDays(2).AddHours(1),
            Guid.NewGuid(), Guid.NewGuid(), MaxSeats: 10, EvictOverflowToWaitingList: true));
        updateShiftOk.Should().BeOfType<NoContentResult>();

        // UpdateShiftStatus forwards Reason
        sender.Setup(s => s.Send(It.Is<UpdateExamShiftStatusCommand>(c =>
                c.ShiftId == shiftId && c.Status == ExamShiftWindow.Cancelled && c.Reason == "Hủy thử nghiệm"), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ExamShiftResponse>.Failure("CONFLICT: Không thể hủy."));
        var statusConflict = await controller.UpdateShiftStatus(shiftId, new UpdateExamShiftStatusRequest(ExamShiftWindow.Cancelled, "Hủy thử nghiệm")) as ObjectResult;
        statusConflict!.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        statusConflict.Value.Should().BeOfType<ProblemDetails>();
    }
}
