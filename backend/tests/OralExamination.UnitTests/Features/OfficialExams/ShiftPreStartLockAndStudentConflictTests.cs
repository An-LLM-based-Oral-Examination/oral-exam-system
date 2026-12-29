using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Semesters.Commands.UpdateSemester;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class ShiftPreStartLockAndStudentConflictTests
{
    private sealed class MutableClock(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"prestart-lock-{Guid.NewGuid():N}")
            .AddInterceptors(new OneWayLockInterceptor())
            .Options);

    [Fact(DisplayName = "OpenExamShift & BatchOpenExamShifts chặn tạo ca mới có StartTime nằm trong quá khứ (dù EndTime còn ở tương lai)")]
    public async Task OpenAndBatchOpenShift_Reject_PastStartTime_EvenWhenEndTimeInFuture()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 29, 9, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(nowUtc);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.ps@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.ps@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.ps@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 29), Status = "scheduled", CreatedBy = officer.Id };

        db.AddRange(officer, proctor, examiner, sem, course, session);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        var openHandler = new OpenExamShiftCommandHandler(db, new OpenExamShiftCommandValidator(), clock);
        var pastStartOpen = await openHandler.Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca Sáng Trễ", "Lab 101", nowUtc.AddMinutes(-30), nowUtc.AddHours(1), proctor.Id, examiner.Id),
            CancellationToken.None);
        pastStartOpen.IsSuccess.Should().BeFalse();
        pastStartOpen.Error.Should().Contain("SHIFT_START_IN_PAST");

        var batchHandler = new BatchOpenExamShiftsCommandHandler(db, clock);
        var pastStartBatch = await batchHandler.Handle(
            new BatchOpenExamShiftsCommand(
                officer.Id,
                session.Id,
                "Ca 1",
                nowUtc.AddMinutes(-15),
                nowUtc.AddHours(1),
                [new BatchOpenExamShiftRoomDto { RoomLab = "Lab 102", MaxSeats = 24, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id }]),
            CancellationToken.None);
        pastStartBatch.IsSuccess.Should().BeFalse();
        pastStartBatch.Error.Should().Contain("SHIFT_START_IN_PAST");

        // Same-day future shift (e.g. +20 minutes) succeeds without any 00:00 exam-day lock!
        var sameDayFuture = await openHandler.Handle(
            new OpenExamShiftCommand(officer.Id, session.Id, "Ca Chiều Cùng Ngày", "Lab 103", nowUtc.AddMinutes(20), nowUtc.AddMinutes(80), proctor.Id, examiner.Id),
            CancellationToken.None);
        sameDayFuture.IsSuccess.Should().BeTrue(sameDayFuture.Error);
    }

    [Fact(DisplayName = "Khóa theo từng phòng ngay khi tới StartTime (kể cả chưa bấm mở đề): khóa thêm/chuyển/đổi ghế/xóa/chia tự động, chỉ cho phép dời StartTime sang tương lai")]
    public async Task RoomOperations_LockAtStartTime_AllowSameDayFutureRooms_AndAllowReschedulingUnopenedShiftToFuture()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 29, 9, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(nowUtc);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.rl@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.rl@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Id = Guid.NewGuid(), Email = "pr2.rl@fpt.edu.vn", FullName = "Proctor 2", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.rl@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var s1 = new User { Id = Guid.NewGuid(), Email = "sv1.rl@fpt.edu.vn", StudentCode = "SE190101", FullName = "SV 1", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Id = Guid.NewGuid(), Email = "sv2.rl@fpt.edu.vn", StudentCode = "SE190102", FullName = "SV 2", Role = UserRole.Student, IsActive = true };
        var s3 = new User { Id = Guid.NewGuid(), Email = "sv3.rl@fpt.edu.vn", StudentCode = "SE190103", FullName = "SV 3", Role = UserRole.Student, IsActive = true };

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 12, 29), Status = "scheduled", CreatedBy = officer.Id };

        // Room A: StartTime already passed by 10m (08:50..10:00), still scheduled & unpublished
        var pastStartRoom = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab A",
            StartTime = nowUtc.AddMinutes(-10), EndTime = nowUtc.AddHours(1),
            ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };
        // Room B: Same day future shift (13:00..14:30), scheduled & unpublished
        var futureRoom = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab B",
            StartTime = nowUtc.AddHours(4), EndTime = nowUtc.AddHours(5).AddMinutes(30),
            ProctorUserId = proctor2.Id, ExaminerUserId = examiner.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };

        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = s1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = s2.Id, ImportedBy = officer.Id };
        var c3 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = s3.Id, ImportedBy = officer.Id };
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = pastStartRoom.Id, StudentId = s1.Id, CandidateId = c1.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.AddRange(officer, proctor, proctor2, examiner, s1, s2, s3, sem, course, session, pastStartRoom, futureRoom, c1, c2, c3, t1);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        await db.SaveChangesAsync();

        // 1. AssignExamTicket into pastStartRoom -> BLOCKED
        var assignHandler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator(), clock);
        var assignBlocked = await assignHandler.Handle(
            new AssignExamTicketCommand(officer.Id, pastStartRoom.Id, s2.Id, 2, null, AllowWithoutExamSet: true),
            CancellationToken.None);
        assignBlocked.IsSuccess.Should().BeFalse();
        assignBlocked.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // 2. UpdateExamTicket (seat change OR transfer out of pastStartRoom) -> BLOCKED
        var updateTicketHandler = new UpdateExamTicketCommandHandler(db, clock);
        (await updateTicketHandler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, t1.Id, pastStartRoom.Id, 5), CancellationToken.None))
            .Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");
        (await updateTicketHandler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, t1.Id, futureRoom.Id, 1), CancellationToken.None))
            .Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // 3. DeleteExamTicket in pastStartRoom -> BLOCKED
        (await new DeleteExamTicketCommandHandler(db, clock).Handle(new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, t1.Id), CancellationToken.None))
            .Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // 4. AutoAllocateSessionStudents skips pastStartRoom automatically and places s2 & s3 into futureRoom!
        var autoRes = await new AutoAllocateSessionStudentsCommandHandler(db, clock: clock).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, AssignHandedOverExamSets: false),
            CancellationToken.None);
        autoRes.IsSuccess.Should().BeTrue(autoRes.Error);
        autoRes.Value.NewlyAllocatedCount.Should().Be(2);
        (await db.StudentExamTickets.CountAsync(t => t.ShiftId == pastStartRoom.Id)).Should().Be(1);
        (await db.StudentExamTickets.CountAsync(t => t.ShiftId == futureRoom.Id)).Should().Be(2);

        // 5. UpdateExamShift on pastStartRoom keeping old past StartTime -> BLOCKED; rescheduling StartTime to future -> SUCCEEDS and UNLOCKS room!
        var updateShiftHandler = new UpdateExamShiftCommandHandler(db, clock);
        var editWithoutReschedule = await updateShiftHandler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, pastStartRoom.Id, "Ca 1", "Lab A", pastStartRoom.StartTime, pastStartRoom.EndTime, proctor.Id, examiner.Id, 30),
            CancellationToken.None);
        editWithoutReschedule.IsSuccess.Should().BeFalse();
        editWithoutReschedule.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        var rescheduleToFuture = await updateShiftHandler.Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, pastStartRoom.Id, "Ca 1 Dời Giờ", "Lab A", nowUtc.AddHours(1), nowUtc.AddHours(2), proctor.Id, examiner.Id, 24),
            CancellationToken.None);
        rescheduleToFuture.IsSuccess.Should().BeTrue(rescheduleToFuture.Error);

        // Now t1 can change seats because pastStartRoom was rescheduled to future!
        var seatChangedAfterReschedule = await updateTicketHandler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, t1.Id, pastStartRoom.Id, 8),
            CancellationToken.None);
        seatChangedAfterReschedule.IsSuccess.Should().BeTrue(seatChangedAfterReschedule.Error);
    }

    [Fact(DisplayName = "Chống xếp 1 sinh viên thi trùng giờ 2 môn khác nhau (AssignExamTicket chặn cứng, AutoAllocate tự né sang ca không trùng & báo lỗi khi hết ca không trùng)")]
    public async Task CrossCourseStudentConflict_BlocksDirectOverlap_And_AutoAllocateRoutesStudentToNonConflictingShift()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 29, 7, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(nowUtc);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.cc@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var sBusy = new User { Id = Guid.NewGuid(), Email = "sv.busy@fpt.edu.vn", StudentCode = "SE190901", FullName = "SV Busy", Role = UserRole.Student, IsActive = true };
        var sFree = new User { Id = Guid.NewGuid(), Email = "sv.free@fpt.edu.vn", StudentCode = "SE190902", FullName = "SV Free", Role = UserRole.Student, IsActive = true };

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var courseEnt = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "English 4", SemesterId = sem.Id, IsActive = true };
        var courseSwd = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = sem.Id, IsActive = true };

        var sessionEnt = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseEnt.Id, SemesterId = sem.Id, Title = "FE ENT401", ExamDate = new DateOnly(2026, 12, 29), Status = "scheduled", CreatedBy = officer.Id };
        var sessionSwd = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseSwd.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 12, 29), Status = "scheduled", CreatedBy = officer.Id };

        var entMorning = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionEnt.Id, ShiftName = "Ca Sáng ENT", RoomLab = "E-101",
            StartTime = nowUtc.AddHours(1), EndTime = nowUtc.AddHours(2).AddMinutes(30), // 08:00 - 09:30 UTC
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        var swdMorning = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionSwd.Id, ShiftName = "Ca Sáng SWD", RoomLab = "S-201",
            StartTime = nowUtc.AddHours(1).AddMinutes(30), EndTime = nowUtc.AddHours(3), // 08:30 - 10:00 UTC (overlaps ENT!)
            MaxSeats = 1, Status = ExamShiftWindow.Scheduled
        };
        var swdAfternoon = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionSwd.Id, ShiftName = "Ca Chiều SWD", RoomLab = "S-202",
            StartTime = nowUtc.AddHours(5), EndTime = nowUtc.AddHours(6).AddMinutes(30), // 12:00 - 13:30 UTC (no overlap!)
            MaxSeats = 1, Status = ExamShiftWindow.Scheduled
        };

        var entCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, StudentId = sBusy.Id, ImportedBy = officer.Id };
        var entTicket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = entMorning.Id, StudentId = sBusy.Id, CandidateId = entCand.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        var swdCandBusy = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionSwd.Id, StudentId = sBusy.Id, ImportedBy = officer.Id };
        var swdCandFree = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionSwd.Id, StudentId = sFree.Id, ImportedBy = officer.Id };

        db.AddRange(officer, sBusy, sFree, sem, courseEnt, courseSwd, sessionEnt, sessionSwd, entMorning, swdMorning, swdAfternoon, entCand, entTicket, swdCandBusy, swdCandFree);
        await db.SaveChangesAsync();

        // 1. Direct AssignExamTicket of sBusy into swdMorning -> BLOCKED with STUDENT_SHIFT_TIME_CONFLICT naming ENT401!
        var assignHandler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator(), clock);
        var directConflict = await assignHandler.Handle(
            new AssignExamTicketCommand(officer.Id, swdMorning.Id, sBusy.Id, 1, null, AllowWithoutExamSet: true),
            CancellationToken.None);
        directConflict.IsSuccess.Should().BeFalse();
        directConflict.Error.Should().Contain("STUDENT_SHIFT_TIME_CONFLICT").And.Contain("ENT401");

        // 2. AutoAllocate into ONLY swdMorning when sBusy is the only candidate -> BLOCKED when swdAfternoon is excluded
        var onlyMorningConflict = await new AutoAllocateSessionStudentsCommandHandler(db, clock: clock).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, sessionSwd.Id, [swdMorning.Id], AssignHandedOverExamSets: false),
            CancellationToken.None);
        onlyMorningConflict.IsSuccess.Should().BeFalse();

        // 3. AutoAllocate across BOTH swdMorning (1 seat) and swdAfternoon (1 seat) for [sBusy, sFree] ->
        // automatically puts sFree in swdMorning and sBusy in swdAfternoon!
        var smartAlloc = await new AutoAllocateSessionStudentsCommandHandler(db, clock: clock).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, sessionSwd.Id, AssignHandedOverExamSets: false),
            CancellationToken.None);
        smartAlloc.IsSuccess.Should().BeTrue(smartAlloc.Error);
        (await db.StudentExamTickets.SingleAsync(t => t.ShiftId == swdMorning.Id)).StudentId.Should().Be(sFree.Id);
        (await db.StudentExamTickets.SingleAsync(t => t.ShiftId == swdAfternoon.Id)).StudentId.Should().Be(sBusy.Id);
    }

    [Fact(DisplayName = "UpdateSemester đồng bộ múi giờ GMT+7 khi thu hẹp ngày, chặn tắt kỳ khi ca completed chưa công bố điểm; UpdateOfficialExamSession chặn dời ExamDate vượt sau ca đã mở")]
    public async Task SemesterAndSessionDateBoundaries_RespectVietnamTimezone_UnpublishedGrades_AndExistingShifts()
    {
        await using var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = "eo.sem@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.sem@fpt.edu.vn", StudentCode = "SE191001", FullName = "SV", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", SemesterId = sem.Id, IsActive = true };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 10, 10), Status = "scheduled", CreatedBy = officer.Id };

        // 06:30 GMT+7 on 2026-10-10 == 23:30 UTC on 2026-10-09!
        var earlyMorningVnShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Sớm 06:30 GMT+7",
            RoomLab = "Lab 101",
            StartTime = new DateTime(2026, 10, 9, 23, 30, 0, DateTimeKind.Utc),
            EndTime = new DateTime(2026, 10, 10, 1, 0, 0, DateTimeKind.Utc),
            MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled
        };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };

        db.AddRange(officer, student, sem, course, session, earlyMorningVnShift, cand);
        await db.SaveChangesAsync();

        // 1. UpdateOfficialExamSession moving ExamDate to 2026-10-12 (after already-started shift on 2026-10-10 GMT+7) -> CONFLICT
        var fixedOctClock = new MutableClock(new DateTime(2026, 10, 10, 3, 0, 0, DateTimeKind.Utc));
        var updateSessionRes = await new UpdateOfficialExamSessionCommandHandler(db, clock: fixedOctClock).Handle(
            new UpdateOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, null, "FE SWD392", new DateOnly(2026, 10, 12), ExamInputMode.VoiceWithTranscriptEdit, 60),
            CancellationToken.None);
        updateSessionRes.IsSuccess.Should().BeFalse();
        updateSessionRes.Error.Should().Contain("EXAM_DATE_CONFLICTS_WITH_SHIFTS");

        // 2. UpdateSemester narrowing StartDate to 2026-10-10 -> SUCCEEDS because 06:30 GMT+7 IS on 2026-10-10 Vietnam time!
        var narrowOk = await new UpdateSemesterCommandHandler(db).Handle(
            new UpdateSemesterCommand(officer.Id, sem.Id, "FA26", "Fall 2026", new DateOnly(2026, 10, 10), new DateOnly(2026, 12, 31), IsActive: true),
            CancellationToken.None);
        narrowOk.IsSuccess.Should().BeTrue(narrowOk.Error);

        // 3. When shift finishes (completed) with an unpublished ticket -> deactivating semester is BLOCKED until grades are published!
        earlyMorningVnShift.Status = ExamShiftWindow.Completed;
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = earlyMorningVnShift.Id, StudentId = student.Id, CandidateId = cand.Id, SeatNumber = 1, Status = ExamTicketStatus.Audited };
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var deactivateBlocked = await new UpdateSemesterCommandHandler(db).Handle(
            new UpdateSemesterCommand(officer.Id, sem.Id, "FA26", "Fall 2026", sem.StartDate, sem.EndDate, IsActive: false),
            CancellationToken.None);
        deactivateBlocked.IsSuccess.Should().BeFalse();
        deactivateBlocked.Error.Should().Contain("chưa hoàn tất hậu kiểm và công bố điểm");

        ticket.Status = ExamTicketStatus.Published;
        ticket.GradesPublishedAt = new DateTime(2026, 10, 11, 2, 0, 0, DateTimeKind.Utc);
        ticket.IsLocked = true;
        await db.SaveChangesAsync();

        var deactivateOk = await new UpdateSemesterCommandHandler(db).Handle(
            new UpdateSemesterCommand(officer.Id, sem.Id, "FA26", "Fall 2026", sem.StartDate, sem.EndDate, IsActive: false),
            CancellationToken.None);
        deactivateOk.IsSuccess.Should().BeTrue(deactivateOk.Error);
    }

    [Fact(DisplayName = "AutoAllocate & Reorganize DISSOLVE_SHIFTS với phòng 24 ghế thực tế không báo trùng giờ giả, DryRun khớp 100% thực thi; ImportExamRoster bảo toàn STUDENT_SHIFT_TIME_CONFLICT")]
    public async Task AutoAllocate24Seats_ReorganizeDissolveDryRunParity_And_ImportRosterConflictCode_WorkWithoutFalseConflicts()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 11, 15, 6, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(nowUtc);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.p0@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor1 = new User { Id = Guid.NewGuid(), Email = "p1.p0@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Id = Guid.NewGuid(), Email = "p2.p0@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var proctor3 = new User { Id = Guid.NewGuid(), Email = "p3.p0@fpt.edu.vn", FullName = "P3", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.p0@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var courseEnt = new Course { Id = Guid.NewGuid(), Code = "ENT401", Name = "English 4", SemesterId = sem.Id, IsActive = true };
        var courseSwd = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", SemesterId = sem.Id, IsActive = true };
        var structureSwd = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseSwd.Id, CreatedBy = examiner.Id, Name = "BP", StructureKind = ExamStructureKind.Official, DurationMinutes = 30, TotalQuestions = 1, IsActive = true };

        var sessionEnt = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseEnt.Id, SemesterId = sem.Id, Title = "FE ENT401", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled", CreatedBy = officer.Id };
        var sessionSwd = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseSwd.Id, SemesterId = sem.Id, ExamStructureId = structureSwd.Id, Title = "FE SWD392", ExamDate = new DateOnly(2026, 11, 20), Status = "scheduled", CreatedBy = officer.Id };

        var entMorning = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionEnt.Id, ShiftName = "Ca 1 ENT", RoomLab = "E-101",
            StartTime = nowUtc.AddHours(2), EndTime = nowUtc.AddHours(3).AddMinutes(30),
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        var swdMorning = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionSwd.Id, ShiftName = "Ca 1 Sáng", RoomLab = "S-101",
            StartTime = nowUtc.AddHours(2), EndTime = nowUtc.AddHours(3).AddMinutes(30),
            ProctorUserId = proctor1.Id, ExaminerUserId = examiner.Id,
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        var swdAfternoon = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionSwd.Id, ShiftName = "Ca 2 Chiều", RoomLab = "S-102",
            StartTime = nowUtc.AddHours(6), EndTime = nowUtc.AddHours(7).AddMinutes(30),
            ProctorUserId = proctor2.Id, ExaminerUserId = examiner.Id,
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };

        db.AddRange(officer, proctor1, proctor2, proctor3, examiner, sem, courseEnt, courseSwd, structureSwd, sessionEnt, sessionSwd, entMorning, swdMorning, swdAfternoon);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseSwd.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });

        // 20 students total (all < 24 seats of Ca 1!), where 2 students are busy in ENT401 Ca 1 Sáng!
        var students = Enumerable.Range(1, 20)
            .Select(i => new User { Id = Guid.NewGuid(), Email = $"sv{i:D2}.p0@fpt.edu.vn", StudentCode = $"SE20{i:D4}", FullName = $"SV {i}", Role = UserRole.Student, IsActive = true })
            .ToList();
        db.Users.AddRange(students);
        foreach (var sv in students)
        {
            db.OfficialExamCandidates.Add(new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionSwd.Id, StudentId = sv.Id, ImportedBy = officer.Id });
        }

        for (var b = 0; b < 2; b++)
        {
            var entCand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, StudentId = students[b].Id, ImportedBy = officer.Id };
            var entTick = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = entMorning.Id, StudentId = students[b].Id, CandidateId = entCand.Id, SeatNumber = b + 1, Status = ExamTicketStatus.Scheduled };
            db.AddRange(entCand, entTick);
        }

        // Also check CommitExamRosterImport preserves CONFLICT: STUDENT_SHIFT_TIME_CONFLICT on busy student into swdMorning!
        var setDummy = new ExamSet { Id = Guid.NewGuid(), CourseId = courseSwd.Id, StructureId = structureSwd.Id, SetCode = "SWD-01", Status = ExamSetStatus.Official, IsActive = true };
        var ssDummy = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionSwd.Id, SemesterId = sem.Id, CourseId = courseSwd.Id, ExamSetId = setDummy.Id, StructureId = structureSwd.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = nowUtc };
        db.AddRange(setDummy, ssDummy);
        await db.SaveChangesAsync();

        var importCommitConflict = await new CommitExamRosterImportCommandHandler(db, clock).Handle(
            new CommitExamRosterImportCommand(officer.Id, swdMorning.Id, [new BulkExamTicketImportRow(2, students[0].StudentCode!, 1, "10.0.0.1")]),
            CancellationToken.None);
        importCommitConflict.IsSuccess.Should().BeFalse();
        importCommitConflict.Error.Should().StartWith("CONFLICT: STUDENT_SHIFT_TIME_CONFLICT:");

        // AutoAllocate 20 students across Ca 1 (24 seats) & Ca 2 (24 seats): puts 18 free students in Ca 1 and 2 morning-busy students in Ca 2!
        var autoRes = await new AutoAllocateSessionStudentsCommandHandler(db, clock: clock).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, sessionSwd.Id, AssignHandedOverExamSets: false),
            CancellationToken.None);
        autoRes.IsSuccess.Should().BeTrue(autoRes.Error);
        autoRes.Value.NewlyAllocatedCount.Should().Be(20);
        (await db.StudentExamTickets.CountAsync(t => t.ShiftId == swdMorning.Id)).Should().Be(18);
        var afternoonAllocatedIds = await db.StudentExamTickets.Where(t => t.ShiftId == swdAfternoon.Id).Select(t => t.StudentId).ToListAsync();
        afternoonAllocatedIds.Should().BeEquivalentTo([students[0].Id, students[1].Id]);

        // Now test Reorganize DISSOLVE_SHIFTS (REDISTRIBUTE_TO_SHIFTS) moving those 2 morning-busy students out of swdAfternoon into [swdMorning (6 empty seats), swdLateAfternoon (24 empty seats)]
        var swdLateAfternoon = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = sessionSwd.Id, ShiftName = "Ca 3 Muộn", RoomLab = "S-103",
            StartTime = nowUtc.AddHours(9), EndTime = nowUtc.AddHours(10).AddMinutes(30),
            ProctorUserId = proctor3.Id, ExaminerUserId = examiner.Id,
            MaxSeats = 24, Status = ExamShiftWindow.Scheduled
        };
        db.RealExamSessionShifts.Add(swdLateAfternoon);
        await db.SaveChangesAsync();

        var reorgHandler = new ReorganizeSessionShiftsCommandHandler(db, clock: clock);
        var dryRunRes = await reorgHandler.Handle(
            new ReorganizeSessionShiftsCommand(
                officer.Id, UserRole.ExaminationOfficer, sessionSwd.Id,
                "DISSOLVE_SHIFTS", DryRun: true,
                SourceShiftIds: [swdAfternoon.Id], TargetShiftGroupName: null, TargetStartTime: null, TargetEndTime: null, RoomOverrides: null,
                DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
                RecipientShiftIds: [swdMorning.Id, swdLateAfternoon.Id]),
            CancellationToken.None);
        dryRunRes.IsSuccess.Should().BeTrue(dryRunRes.Error);
        dryRunRes.Value.Conflicts.Should().BeEmpty();
        dryRunRes.Value.RoomPreviews.Single(r => r.ShiftId == swdLateAfternoon.Id).AssignedAfter.Should().Be(2);

        var commitReorgRes = await reorgHandler.Handle(
            new ReorganizeSessionShiftsCommand(
                officer.Id, UserRole.ExaminationOfficer, sessionSwd.Id,
                "DISSOLVE_SHIFTS", DryRun: false,
                SourceShiftIds: [swdAfternoon.Id], TargetShiftGroupName: null, TargetStartTime: null, TargetEndTime: null, RoomOverrides: null,
                DissolveStudentMode: DissolveStudentModes.RedistributeToShifts,
                RecipientShiftIds: [swdMorning.Id, swdLateAfternoon.Id]),
            CancellationToken.None);
        commitReorgRes.IsSuccess.Should().BeTrue(commitReorgRes.Error);
        (await db.StudentExamTickets.CountAsync(t => t.ShiftId == swdLateAfternoon.Id)).Should().Be(2);
    }

    [Fact(DisplayName = "Dời giờ nhóm ca SHARED_PER_SHIFT chặn trùng lịch thí sinh phòng anh em; hủy phòng sự cố tự gỡ đề nháp khỏi phòng chưa mở & khóa REPLACE khi 0 vé")]
    public async Task SharedSiblingRescheduleConflict_PreOpenExposedPaperScrub_And_ZeroTicketReplaceGuard_AreEnforced()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 11, 18, 8, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(nowUtc);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.sib@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh.sib@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var p1 = new User { Id = Guid.NewGuid(), Email = "p1.sib@fpt.edu.vn", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var p2 = new User { Id = Guid.NewGuid(), Email = "p2.sib@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.sib@fpt.edu.vn", FullName = "Ex", Role = UserRole.Lecturer, IsActive = true };
        var s1 = new User { Id = Guid.NewGuid(), Email = "s1.sib@fpt.edu.vn", StudentCode = "SE210001", FullName = "S1", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Id = Guid.NewGuid(), Email = "s2.sib@fpt.edu.vn", StudentCode = "SE210002", FullName = "S2", Role = UserRole.Student, IsActive = true };

        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var courseEnt = new Course { Id = Guid.NewGuid(), Code = "ENT301", Name = "English 3", SemesterId = sem.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var courseOther = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = sem.Id, IsActive = true };
        var structureEnt = new ExamStructure { Id = Guid.NewGuid(), CourseId = courseEnt.Id, CreatedBy = deptHead.Id, Name = "ENT BP", StructureKind = ExamStructureKind.Official, DurationMinutes = 30, TotalQuestions = 1, IsActive = true };

        var sessionEnt = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = courseEnt.Id, SemesterId = sem.Id, ExamStructureId = structureEnt.Id,
            Title = "FE ENT301", ExamDate = new DateOnly(2026, 11, 18), Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.SharedPerShift, RequiredSetCount = 1, HandedOverAt = nowUtc.AddHours(-2), CreatedBy = officer.Id
        };
        var setA = new ExamSet { Id = Guid.NewGuid(), CourseId = courseEnt.Id, StructureId = structureEnt.Id, SetCode = "ENT-SET-A", Status = ExamSetStatus.Official, IsActive = true };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, SemesterId = sem.Id, CourseId = courseEnt.Id, ExamSetId = setA.Id, StructureId = structureEnt.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = deptHead.Id, HandedOverAt = nowUtc.AddHours(-2) };

        var grpStart = nowUtc.AddHours(1);
        var grpEnd = nowUtc.AddHours(2);
        var room1 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, ShiftName = "Ca 1", RoomLab = "E-201", StartTime = grpStart, EndTime = grpEnd, OriginalStartTime = grpStart, OriginalEndTime = grpEnd, ProctorUserId = p1.Id, ExaminerUserId = examiner.Id, MaxSeats = 24, Status = ExamShiftWindow.Scheduled };
        var room2 = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, ShiftName = "Ca 1", RoomLab = "E-202", StartTime = grpStart, EndTime = grpEnd, OriginalStartTime = grpStart, OriginalEndTime = grpEnd, ProctorUserId = p2.Id, ExaminerUserId = examiner.Id, MaxSeats = 24, Status = ExamShiftWindow.Scheduled };

        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, StudentId = s1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, StudentId = s2.Id, ImportedBy = officer.Id };
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = room1.Id, StudentId = s1.Id, CandidateId = c1.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = room2.Id, StudentId = s2.Id, CandidateId = c2.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        t2.AssignExamCode("ENT301-FA26-C1-FE-0002");

        // s2 (sitting in sibling room2!) has PRN231 at nowUtc + 4h..5h
        var sessionOther = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = courseOther.Id, SemesterId = sem.Id, Title = "FE PRN231", ExamDate = new DateOnly(2026, 11, 18), Status = "scheduled" };
        var shiftOther = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionOther.Id, ShiftName = "Ca Chiều PRN", RoomLab = "P-301", StartTime = nowUtc.AddHours(4), EndTime = nowUtc.AddHours(5), MaxSeats = 24, Status = ExamShiftWindow.Scheduled };
        var cOther = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = sessionOther.Id, StudentId = s2.Id, ImportedBy = officer.Id };
        var tOther = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shiftOther.Id, StudentId = s2.Id, CandidateId = cOther.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.AddRange(officer, deptHead, p1, p2, examiner, s1, s2, sem, courseEnt, courseOther, structureEnt, sessionEnt, setA, ssA, room1, room2, c1, c2, t1, t2, sessionOther, shiftOther, cOther, tOther);
        db.CourseLecturers.Add(new CourseLecturer { Id = Guid.NewGuid(), CourseId = courseEnt.Id, SemesterId = sem.Id, LecturerUserId = examiner.Id, AssignedByUserId = officer.Id, IsActive = true });
        db.ClassEnrollments.Add(new ClassEnrollment { Id = Guid.NewGuid(), StudentId = s1.Id, Status = "enrolled", Class = new Class { Id = Guid.NewGuid(), Code = "SE1801", Name = "SE1801", CourseId = courseEnt.Id, SemesterId = sem.Id, LecturerId = examiner.Id, JoinCode = "JOIN01", JoinPasswordHash = "h", IsActive = true } });
        await db.SaveChangesAsync();

        // 1. Rescheduling room1 to nowUtc + 4h..5h auto-syncs sibling room2 -> MUST block because s2 in room2 has PRN231 at that time!
        var rescheduleBlocked = await new UpdateExamShiftCommandHandler(db, clock).Handle(
            new UpdateExamShiftCommand(officer.Id, UserRole.ExaminationOfficer, room1.Id, "Ca 1", "E-201", nowUtc.AddHours(4), nowUtc.AddHours(5), p1.Id, examiner.Id),
            CancellationToken.None);
        rescheduleBlocked.IsSuccess.Should().BeFalse();
        rescheduleBlocked.Error.Should().Contain("STUDENT_SHIFT_TIME_CONFLICT").And.Contain("SE210002");

        // 2. Suppose room1 opens and crashes due to system fault while room2 is STILL unopened (scheduled, !IsExamPublished):
        // Cancelling room1 strips exposed SetA from room2's draft ticket t2, revokes ssA, and reopens HandedOverAt!
        clock.Set(grpStart.AddMinutes(10));
        sessionEnt.Status = "in_progress";
        room1.Status = ExamShiftWindow.InProgress;
        room1.IsExamPublished = true;
        room1.PublishedAt = grpStart;
        await db.SaveChangesAsync();

        var cancelRoom1 = await new UpdateExamShiftStatusCommandHandler(db, clock).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, room1.Id, ExamShiftWindow.Cancelled, "Sự cố mất điện toàn phòng E-201 phải hủy ca", CancelDueToSystemFault: true),
            CancellationToken.None);
        cancelRoom1.IsSuccess.Should().BeTrue(cancelRoom1.Error);

        var reloadedT2 = await db.StudentExamTickets.AsNoTracking().SingleAsync(x => x.Id == t2.Id);
        reloadedT2.SessionSetId.Should().BeNull();
        reloadedT2.ExamCode.Should().BeNull();
        (await db.OfficialExamSessionSets.AsNoTracking().SingleAsync(x => x.Id == ssA.Id)).RevokedAt.Should().NotBeNull();
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(x => x.Id == sessionEnt.Id)).HandedOverAt.Should().BeNull();

        // Even if someone manually re-linked exposed ssA onto room2, PublishExamShift blocks EXPOSED_EXAM_SET_ASSIGNED!
        var trackedRoom2 = await db.RealExamSessionShifts.SingleAsync(x => x.Id == room2.Id);
        trackedRoom2.StartTime = clock.GetUtcNow().UtcDateTime.AddHours(5);
        trackedRoom2.EndTime = clock.GetUtcNow().UtcDateTime.AddHours(6);
        var trackedSsA = await db.OfficialExamSessionSets.SingleAsync(x => x.Id == ssA.Id);
        trackedSsA.RevokedAt = null;
        var trackedT2 = await db.StudentExamTickets.SingleAsync(x => x.Id == t2.Id);
        trackedT2.SessionSetId = ssA.Id;
        await db.SaveChangesAsync();

        var pubExposed = await new PublishExamShiftCommandHandler(db, clock).Handle(
            new PublishExamShiftCommand(room2.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        pubExposed.IsSuccess.Should().BeFalse();
        pubExposed.Error.Should().Contain("EXPOSED_EXAM_SET_ASSIGNED");

        // 3. Even if all tickets are removed (0 tickets remaining), CandidateRosterImport REPLACE is still blocked on an in_progress / system-fault session!
        db.StudentExamTickets.Remove(trackedT2);
        await db.SaveChangesAsync();

        var replaceZeroTickets = await new CommitSessionCandidateImportCommandHandler(db, clock).Handle(
            new CommitSessionCandidateImportCommand(officer.Id, sessionEnt.Id, "REPLACE", [new CandidateRosterImportRow(2, "SE210001")]),
            CancellationToken.None);
        replaceZeroTickets.IsSuccess.Should().BeFalse();
        replaceZeroTickets.Error.Should().StartWith("CONFLICT:");
    }
}
