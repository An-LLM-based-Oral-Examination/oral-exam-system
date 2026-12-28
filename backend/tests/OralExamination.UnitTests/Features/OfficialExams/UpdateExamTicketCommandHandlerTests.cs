using System.Security.Claims;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class UpdateExamTicketCommandHandlerTests
{
    private static readonly DateTime FixedNowUtc = new(2026, 11, 30, 8, 0, 0, DateTimeKind.Utc);

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"UpdateExamTicket_{Guid.NewGuid():N}")
            .Options);

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private static TimeProvider Clock() => new FixedTimeProvider(FixedNowUtc);

    private static (User Officer, Semester Semester, Course Course, OfficialExamSession Session, RealExamSessionShift Shift)
        SeedBasicSession(OralExamDbContext db, string tag, int maxSeats = 24, DateTime? startTime = null)
    {
        var start = startTime ?? FixedNowUtc.AddDays(5);
        var officer = new User { Email = $"eo-{tag}@fpt.edu.vn", FullName = $"Khảo thí {tag}", Role = UserRole.ExaminationOfficer, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Code = $"SE{tag}", Name = $"Course {tag}", SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = $"SE{tag} · Thi lần 1",
            ExamDate = DateOnly.FromDateTime(start),
            Status = "scheduled"
        };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = $"Ca {tag}",
            RoomLab = $"Lab {tag}",
            StartTime = start,
            EndTime = start.AddHours(2),
            MaxSeats = maxSeats,
            Status = "scheduled",
            IsExamPublished = false
        };
        db.Users.Add(officer);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        return (officer, semester, course, session, shift);
    }

    [Fact]
    public async Task UpdateExamTicket_SameRoomSeatChange_AndNoOp_UpdatesOnlyWhenChanged()
    {
        await using var db = CreateDb();
        var (officer, _, _, _, shift) = SeedBasicSession(db, "01");
        var student = new User { Email = "sv-01@fpt.edu.vn", FullName = "Sinh viên 1", StudentCode = "SE181001", Role = UserRole.Student, IsActive = true };
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.Users.Add(student);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var handler = new UpdateExamTicketCommandHandler(db, Clock());

        // No-op: same shift, same seat -> succeeds without writing AuditLog
        var noOp = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 1),
            CancellationToken.None);
        noOp.IsSuccess.Should().BeTrue(noOp.Error);
        noOp.Value.SeatNumber.Should().Be(1);
        (await db.AuditLogs.CountAsync(a => a.Action == "OFFICIAL_EXAM_TICKET_UPDATED")).Should().Be(0);

        // Actual seat change: 1 -> 5 -> persists & writes single audit log
        var moved = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 5),
            CancellationToken.None);
        moved.IsSuccess.Should().BeTrue(moved.Error);
        moved.Value.ShiftId.Should().Be(shift.Id);
        moved.Value.SeatNumber.Should().Be(5);

        var reloaded = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        reloaded.SeatNumber.Should().Be(5);

        var audit = await db.AuditLogs.SingleAsync(a => a.Action == "OFFICIAL_EXAM_TICKET_UPDATED" && a.EntityId == ticket.Id);
        audit.OldValues.Should().Contain("\"SeatNumber\":1");
        audit.NewValues.Should().Contain("\"SeatNumber\":5");
    }

    [Fact]
    public async Task UpdateExamTicket_CrossRoomTransfer_AutoAssignsSeatAndResolvesExamSetConflict()
    {
        await using var db = CreateDb();
        var (officer, semester, course, session, room1) = SeedBasicSession(db, "02");
        var head = new User { Email = "dh-02@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var student1 = new User { Email = "sv-021@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE182001", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Email = "sv-022@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE182002", Role = UserRole.Student, IsActive = true };
        var student3 = new User { Email = "sv-023@fpt.edu.vn", FullName = "SV 3", StudentCode = "SE182003", Role = UserRole.Student, IsActive = true };
        var student4 = new User { Email = "sv-024@fpt.edu.vn", FullName = "SV 4", StudentCode = "SE182004", Role = UserRole.Student, IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, CreatedBy = head.Id, Name = "Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, MediumCount = 2, RequiredSetCount = 2 };
        session.ExamStructureId = structure.Id;

        var setA = new ExamSet { CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "DE-01", Status = ExamSetStatus.Official, IsActive = true };
        var setB = new ExamSet { CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "DE-02", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSetA = new OfficialExamSessionSet
        {
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = setA.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = FixedNowUtc.AddMinutes(-2)
        };
        var sessionSetB = new OfficialExamSessionSet
        {
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = setB.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = FixedNowUtc.AddMinutes(-1)
        };
        var cand1 = new OfficialExamCandidate { SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };
        var cand3 = new OfficialExamCandidate { SessionId = session.Id, StudentId = student3.Id, ImportedBy = officer.Id };
        var cand4 = new OfficialExamCandidate { SessionId = session.Id, StudentId = student4.Id, ImportedBy = officer.Id };

        var room2 = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 02", RoomLab = "Lab 302", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
        var room3 = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 02", RoomLab = "Lab 303", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "scheduled", IsExamPublished = false };

        // Strictly 3NF-valid: every student appears in at most one room per session
        var movingTicket = new StudentExamTicket { ShiftId = room1.Id, StudentId = student1.Id, CandidateId = cand1.Id, SeatNumber = 1, SessionSetId = sessionSetA.Id, Status = ExamTicketStatus.Scheduled };
        var room2Occupant = new StudentExamTicket { ShiftId = room2.Id, StudentId = student2.Id, CandidateId = cand2.Id, SeatNumber = 1, SessionSetId = sessionSetA.Id, Status = ExamTicketStatus.Scheduled };
        var room3Occupant1 = new StudentExamTicket { ShiftId = room3.Id, StudentId = student3.Id, CandidateId = cand3.Id, SeatNumber = 1, SessionSetId = sessionSetA.Id, Status = ExamTicketStatus.Scheduled };
        var room3Occupant2 = new StudentExamTicket { ShiftId = room3.Id, StudentId = student4.Id, CandidateId = cand4.Id, SeatNumber = 2, SessionSetId = sessionSetB.Id, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(head, student1, student2, student3, student4);
        db.ExamStructures.Add(structure);
        db.ExamSets.AddRange(setA, setB);
        db.OfficialExamSessionSets.AddRange(sessionSetA, sessionSetB);
        db.OfficialExamCandidates.AddRange(cand1, cand2, cand3, cand4);
        db.RealExamSessionShifts.AddRange(room2, room3);
        db.StudentExamTickets.AddRange(movingTicket, room2Occupant, room3Occupant1, room3Occupant2);
        await db.SaveChangesAsync();

        var handler = new UpdateExamTicketCommandHandler(db, Clock());

        // Move room1 -> room2 with auto seat (null): seat #1 taken -> #2; setA conflicts in room2 -> clears draft paper cleanly (Wave 2 spec)
        var transferToRoom2 = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, movingTicket.Id, room2.Id, null),
            CancellationToken.None);

        transferToRoom2.IsSuccess.Should().BeTrue(transferToRoom2.Error);
        transferToRoom2.Value.ShiftId.Should().Be(room2.Id);
        transferToRoom2.Value.SeatNumber.Should().Be(2);
        transferToRoom2.Value.SessionSetId.Should().BeNull();
        transferToRoom2.Value.ExamSetId.Should().BeNull();
        transferToRoom2.Value.ExamSetCode.Should().BeNull();
        transferToRoom2.Value.ExamCode.Should().BeNull();

        // Non-conflicting paper in same slot is preserved; moving to room3 where setB also conflicts clears draft paper cleanly
        movingTicket.SessionSetId = sessionSetB.Id;
        movingTicket.SessionSet = sessionSetB;
        await db.SaveChangesAsync();

        var transferBackToRoom1 = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, movingTicket.Id, room1.Id, 3),
            CancellationToken.None);

        transferBackToRoom1.IsSuccess.Should().BeTrue(transferBackToRoom1.Error);
        transferBackToRoom1.Value.ShiftId.Should().Be(room1.Id);
        transferBackToRoom1.Value.SeatNumber.Should().Be(3);
        transferBackToRoom1.Value.SessionSetId.Should().Be(sessionSetB.Id);
        transferBackToRoom1.Value.ExamSetId.Should().Be(setB.Id);
        transferBackToRoom1.Value.ExamSetCode.Should().Be("DE-02");

        var transferToRoom3 = await handler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, movingTicket.Id, room3.Id, 4),
            CancellationToken.None);

        transferToRoom3.IsSuccess.Should().BeTrue(transferToRoom3.Error);
        transferToRoom3.Value.ShiftId.Should().Be(room3.Id);
        transferToRoom3.Value.SeatNumber.Should().Be(4);
        transferToRoom3.Value.SessionSetId.Should().BeNull();
        transferToRoom3.Value.ExamSetId.Should().BeNull();
        transferToRoom3.Value.ExamCode.Should().BeNull();
        movingTicket.ShiftId.Should().Be(room3.Id);
        movingTicket.SeatNumber.Should().Be(4);
        movingTicket.SessionSetId.Should().BeNull();
        movingTicket.ExamCode.Should().BeNull();
    }

    [Fact]
    public async Task UpdateExamTicket_InputAndAuthGuards_ShouldRejectInvalidInputsAndUnauthorizedActors()
    {
        await using var db = CreateDb();
        var (officer, _, _, _, shift) = SeedBasicSession(db, "03", maxSeats: 4);
        var inactiveOfficer = new User { Email = "eo-inactive@fpt.edu.vn", FullName = "Inactive EO", Role = UserRole.ExaminationOfficer, IsActive = false };
        var proctor = new User { Email = "gt-03@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Email = "sv-03@fpt.edu.vn", FullName = "SV 3", StudentCode = "SE183001", Role = UserRole.Student, IsActive = true };
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = student.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        db.Users.AddRange(inactiveOfficer, proctor, student);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        var handler = new UpdateExamTicketCommandHandler(db, Clock());

        (await handler.Handle(new UpdateExamTicketCommand(proctor.Id, UserRole.Proctor, ticket.Id, shift.Id, 2), default))
            .Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new UpdateExamTicketCommand(inactiveOfficer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 2), default))
            .Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.Lecturer, ticket.Id, shift.Id, 2), default))
            .Error.Should().StartWith("FORBIDDEN:");

        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, Guid.Empty, shift.Id, 2), default))
            .Error.Should().StartWith("NOT_FOUND:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, Guid.NewGuid(), shift.Id, 2), default))
            .Error.Should().StartWith("NOT_FOUND:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, Guid.NewGuid(), 2), default))
            .Error.Should().StartWith("NOT_FOUND:");

        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, Guid.Empty, 2), default))
            .Error.Should().StartWith("VALIDATION:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, null, null), default))
            .Error.Should().StartWith("VALIDATION:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 0), default))
            .Error.Should().StartWith("VALIDATION:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, -3), default))
            .Error.Should().StartWith("VALIDATION:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift.Id, 5), default))
            .Error.Should().StartWith("VALIDATION:");
    }

    [Fact]
    public async Task UpdateExamTicket_ShiftSessionAndCapacityGuards_ShouldEnforceStrict3NfBoundaries()
    {
        await using var db = CreateDb();
        var (officer, semester, course, sessionA, roomOpen) = SeedBasicSession(db, "04", maxSeats: 2);
        var sessionConcluded = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "Concluded", ExamDate = DateOnly.FromDateTime(FixedNowUtc.AddDays(5)), Status = "concluded" };
        var sessionOther = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "RE", ExamDate = DateOnly.FromDateTime(FixedNowUtc.AddDays(12)), Status = "scheduled", ExamAttemptType = OfficialExamAttemptType.RetakeExam };

        var roomPublished = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Pub", RoomLab = "Lab Pub", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "scheduled", IsExamPublished = true };
        var roomStarted = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Ended", RoomLab = "Lab Ended", StartTime = FixedNowUtc.AddHours(-2), EndTime = FixedNowUtc.AddMinutes(-1), MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
        var roomInProgress = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "InProg", RoomLab = "Lab InProg", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "in_progress", IsExamPublished = false };
        var roomCompleted = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Done", RoomLab = "Lab Done", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "completed", IsExamPublished = false };
        var roomCancelled = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Cancel", RoomLab = "Lab Cancel", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "cancelled", IsExamPublished = false };
        var roomFull = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Full", RoomLab = "Lab Full", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 1, Status = "scheduled", IsExamPublished = false };
        var roomConcluded = new RealExamSessionShift { SessionId = sessionConcluded.Id, ShiftName = "Concluded", RoomLab = "Lab Conc", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 24, Status = "scheduled", IsExamPublished = false };
        var roomOtherSession = new RealExamSessionShift { SessionId = sessionOther.Id, ShiftName = "RE", RoomLab = "Lab RE", StartTime = FixedNowUtc.AddDays(12), EndTime = FixedNowUtc.AddDays(12).AddHours(2), MaxSeats = 24, Status = "scheduled", IsExamPublished = false };

        var students = Enumerable.Range(1, 8)
            .Select(i => new User { Email = $"sv-04{i}@fpt.edu.vn", FullName = $"SV {i}", StudentCode = $"SE18400{i}", Role = UserRole.Student, IsActive = true })
            .ToArray();

        // Strictly 3NF-valid: unique (shift_id, student_id) and unique (shift_id, seat_number) <= MaxSeats
        var tEditable = new StudentExamTicket { ShiftId = roomOpen.Id, StudentId = students[0].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var tOccupied = new StudentExamTicket { ShiftId = roomOpen.Id, StudentId = students[1].Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled };
        var tInFull = new StudentExamTicket { ShiftId = roomFull.Id, StudentId = students[2].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var tInPub = new StudentExamTicket { ShiftId = roomPublished.Id, StudentId = students[3].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var tInStarted = new StudentExamTicket { ShiftId = roomStarted.Id, StudentId = students[4].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var tInConcluded = new StudentExamTicket { ShiftId = roomConcluded.Id, StudentId = students[5].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };
        var tInProgressShift = new StudentExamTicket { ShiftId = roomInProgress.Id, StudentId = students[6].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        // Room for duplicate-student target test
        var roomDupStudent = new RealExamSessionShift { SessionId = sessionA.Id, ShiftName = "Dup", RoomLab = "Lab Dup", StartTime = FixedNowUtc.AddDays(5), EndTime = FixedNowUtc.AddDays(5).AddHours(2), MaxSeats = 4, Status = "scheduled", IsExamPublished = false };
        var tSameStudentInTarget = new StudentExamTicket { ShiftId = roomDupStudent.Id, StudentId = students[0].Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(students);
        db.OfficialExamSessions.AddRange(sessionConcluded, sessionOther);
        db.RealExamSessionShifts.AddRange(roomPublished, roomStarted, roomInProgress, roomCompleted, roomCancelled, roomFull, roomConcluded, roomOtherSession, roomDupStudent);
        db.StudentExamTickets.AddRange(tEditable, tOccupied, tInFull, tInPub, tInStarted, tInConcluded, tInProgressShift, tSameStudentInTarget);
        await db.SaveChangesAsync();

        var handler = new UpdateExamTicketCommandHandler(db, Clock());

        // Source guards
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tInPub.Id, roomPublished.Id, 2), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tInStarted.Id, roomStarted.Id, 2), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tInConcluded.Id, roomConcluded.Id, 2), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tInProgressShift.Id, roomInProgress.Id, 2), default)).Error.Should().StartWith("CONFLICT:");

        // Target guards (moving into published/in_progress shifts is allowed by KT-03 when papers exist,
        // and returns UNPROCESSABLE: NO_AVAILABLE_EXAM_SET when no handed-over sets exist)
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomPublished.Id, 5), default)).Error.Should().StartWith("UNPROCESSABLE:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomStarted.Id, 5), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomInProgress.Id, 5), default)).Error.Should().StartWith("UNPROCESSABLE:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomCompleted.Id, 5), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomCancelled.Id, 5), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomOtherSession.Id, 1), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomFull.Id, null), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomDupStudent.Id, 2), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tEditable.Id, roomOpen.Id, 2), default)).Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task UpdateExamTicket_UsedOrLockedTicketGuards_ShouldBlockEveryProtectedEvidenceState()
    {
        await using var db = CreateDb();
        var (officer, _, course, session, shift) = SeedBasicSession(db, "05", maxSeats: 24);
        var lecturer = new User { Email = "gv-05@fpt.edu.vn", FullName = "Giảng viên", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Email = "gt-05@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var rubric = new Rubric { CourseId = course.Id, Name = "R5" };
        var question = new ExamQuestion { CourseId = course.Id, RubricId = rubric.Id, Title = "Q", Content = "Content", Difficulty = "medium", BloomLevel = "Apply", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        var students = Enumerable.Range(1, 10)
            .Select(i => new User { Email = $"sv-05{i}@fpt.edu.vn", FullName = $"SV {i}", StudentCode = $"SE18500{i}", Role = UserRole.Student, IsActive = true })
            .ToArray();

        var tLocked = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[0].Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true };
        var tDevice = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[1].Id, SeatNumber = 2, Status = ExamTicketStatus.Scheduled, DeviceId = "dev-01" };
        var tUnlockCount = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[2].Id, SeatNumber = 3, Status = ExamTicketStatus.Scheduled, DeviceUnlockCount = 1 };
        var tInProgress = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[3].Id, SeatNumber = 4, Status = ExamTicketStatus.InProgress };
        var tWithSubmission = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[4].Id, SeatNumber = 5, Status = ExamTicketStatus.Scheduled };
        var tWithAntiCheat = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[5].Id, SeatNumber = 6, Status = ExamTicketStatus.Scheduled };
        var tWithAppeal = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[6].Id, SeatNumber = 7, Status = ExamTicketStatus.Scheduled };
        var tWithAudit = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[7].Id, SeatNumber = 8, Status = ExamTicketStatus.Scheduled };
        var tWithExactAttLog = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[8].Id, SeatNumber = 9, Status = ExamTicketStatus.Scheduled };
        var tWithPrefixedAttLog = new StudentExamTicket { ShiftId = shift.Id, StudentId = students[9].Id, SeatNumber = 10, Status = ExamTicketStatus.Scheduled };

        db.Users.AddRange(lecturer, proctor);
        db.Users.AddRange(students);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.StudentExamTickets.AddRange(tLocked, tDevice, tUnlockCount, tInProgress, tWithSubmission, tWithAntiCheat, tWithAppeal, tWithAudit, tWithExactAttLog, tWithPrefixedAttLog);
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission { TicketId = tWithSubmission.Id, ExamQuestionId = question.Id });
        db.ExamAntiCheatLogs.Add(new ExamAntiCheatLog { ShiftId = shift.Id, TicketId = tWithAntiCheat.Id, StudentId = students[5].Id, EventType = "WINDOW_BLUR", Severity = "warning" });
        db.AppealRequests.Add(new AppealRequest { SessionId = session.Id, TicketId = tWithAppeal.Id, StudentId = students[6].Id, Reason = "Phúc khảo" });
        db.LecturerAudits.Add(new LecturerAudit { TicketId = tWithAudit.Id, LecturerId = lecturer.Id, AuditedScore = 8.0m, OverrideReason = "Hậu kiểm mẫu" });
        db.AuditLogs.Add(new AuditLog { UserId = proctor.Id, Action = "PROCTOR_ATTENDANCE_UPDATED", EntityName = "student_exam_tickets", EntityId = tWithExactAttLog.Id, OldValues = "status=SCHEDULED", NewValues = "status=IN_PROGRESS" });
        db.AuditLogs.Add(new AuditLog { UserId = proctor.Id, Action = "PROCTOR_ATTENDANCE_UPDATED", EntityName = "student_exam_tickets", EntityId = tWithPrefixedAttLog.Id, OldValues = "status=SCHEDULED", NewValues = "status=IN_PROGRESS;seat_number=10" });
        await db.SaveChangesAsync();

        var handler = new UpdateExamTicketCommandHandler(db, Clock());

        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tLocked.Id, shift.Id, 20), default)).Error.Should().StartWith("LOCKED:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tDevice.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tUnlockCount.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tInProgress.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithSubmission.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithAntiCheat.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithAppeal.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithAudit.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithExactAttLog.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
        (await handler.Handle(new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, tWithPrefixedAttLog.Id, shift.Id, 20), default)).Error.Should().StartWith("CONFLICT:");
    }

    [Fact]
    public async Task Controller_UpdateTicket_ShouldMapRfc7807ResponsesAccurately()
    {
        var sender = new Mock<ISender>();
        var controller = new OfficialExamsController(sender.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var ticketId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();

        // 401 when unauthenticated
        var unauth = await controller.UpdateTicket(ticketId, new UpdateExamTicketRequest { SeatNumber = 2 });
        unauth.Should().BeOfType<UnauthorizedResult>();

        // Authenticate as examination_officer
        var actorId = Guid.NewGuid();
        controller.ControllerContext.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("sub", actorId.ToString()),
            new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)
        ], "TestAuth"));

        // 400 on null body
        var nullBody = await controller.UpdateTicket(ticketId, null) as ObjectResult;
        nullBody!.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        nullBody.Value.Should().BeOfType<ProblemDetails>();

        // 403 / 404 / 409 / 400 problem mapping
        foreach (var (error, expectedStatus) in new[]
        {
            ("FORBIDDEN: Không có quyền.", StatusCodes.Status403Forbidden),
            ("LOCKED: Vé đã khóa.", StatusCodes.Status403Forbidden),
            ("NOT_FOUND: Không tìm thấy vé.", StatusCodes.Status404NotFound),
            ("CONFLICT: Ghế đã có thí sinh.", StatusCodes.Status409Conflict),
            ("VALIDATION: Số ghế không hợp lệ.", StatusCodes.Status400BadRequest)
        })
        {
            sender.Setup(s => s.Send(It.IsAny<UpdateExamTicketCommand>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync(Result<ExamTicketResponse>.Failure(error));
            var problemResult = await controller.UpdateTicket(ticketId, new UpdateExamTicketRequest { TargetShiftId = shiftId, SeatNumber = 2 }) as ObjectResult;
            problemResult!.StatusCode.Should().Be(expectedStatus);
            problemResult.Value.Should().BeOfType<ProblemDetails>();
        }

        // 200 OK
        var expectedResponse = new ExamTicketResponse(ticketId, shiftId, Guid.NewGuid(), 4, null, ExamTicketStatus.Scheduled, FixedNowUtc);
        sender.Setup(s => s.Send(It.IsAny<UpdateExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<ExamTicketResponse>.Success(expectedResponse));
        var okResult = await controller.UpdateTicket(ticketId, new UpdateExamTicketRequest { TargetShiftId = shiftId, SeatNumber = 4 }) as OkObjectResult;
        okResult!.StatusCode.Should().Be(StatusCodes.Status200OK);
        okResult.Value.Should().Be(expectedResponse);
    }
}
