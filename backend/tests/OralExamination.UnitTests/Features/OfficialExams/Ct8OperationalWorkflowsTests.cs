using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using OfficeOpenXml;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.Commands.UnpublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.ExportSessionExcel;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.GetRetakeCandidatesFromFe;
using OralExamination.Application.Features.OfficialExams.Queries.GetSemesterEligibleExamCourses;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Reporting;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Ct8OperationalWorkflowsTests
{
    private static readonly DateTime FixedNowUtc = new(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc);

    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
    }

    private static TimeProvider Clock() => new FixedTimeProvider(FixedNowUtc);

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"Ct8_{Guid.NewGuid():N}")
            .AddInterceptors(new OralExamination.Infrastructure.Persistence.Interceptors.OneWayLockInterceptor())
            .Options);

    private static (User Officer, User DeptHead, User Lecturer, User Proctor, AcademicProgram Program, Semester Semester, Course Course, OfficialExamSession Session, ExamStructure Structure, ExamSet SetA, ExamSet SetB, OfficialExamSessionSet SessionSetA, OfficialExamSessionSet SessionSetB)
        SeedSessionWithTwoSets(OralExamDbContext db, string courseCode = "SWD392", string programCode = "SE", string distributionMode = ExamDistributionModes.UniquePerStudent)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = $"dh-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Id = Guid.NewGuid(), Email = $"gv-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"gt-{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = programCode, Name = $"Ngành {programCode}", DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = courseCode, Name = $"Môn {courseCode}", SemesterId = semester.Id, AcademicProgramId = program.Id, DepartmentHeadUserId = deptHead.Id, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = deptHead.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            ExamDistributionMode = distributionMode,
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            Title = $"{courseCode} FE",
            ExamDate = new DateOnly(2026, 11, 25),
            Status = "scheduled"
        };
        var setA = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = deptHead.Id, SetCode = "SET-A", Status = ExamSetStatus.Official, IsActive = true };
        var setB = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = deptHead.Id, SetCode = "SET-B", Status = ExamSetStatus.Official, IsActive = true };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setA.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = deptHead.Id, HandedOverAt = FixedNowUtc.AddDays(-2) };
        var ssB = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setB.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = deptHead.Id, HandedOverAt = FixedNowUtc.AddDays(-1) };

        db.AddRange(officer, deptHead, lecturer, proctor, program, semester, course, structure, session, setA, setB, ssA, ssB);
        return (officer, deptHead, lecturer, proctor, program, semester, course, session, structure, setA, setB, ssA, ssB);
    }

    // =========================================================================
    // KT-03: Lock ticket moves on started/published shifts & allow after Safe Unpublish on pre-start shifts
    // =========================================================================

    [Fact]
    public async Task Kt03_UpdateAndAssignTicket_Should_Block_Started_Or_Published_Shifts_And_Succeed_Between_PreStart_Unpublished_Shifts()
    {
        await using var db = CreateDb();
        var (officer, _, lecturer, proctor, _, _, _, session, _, setA, setB, ssA, ssB) = SeedSessionWithTwoSets(db);
        var student = new User { Id = Guid.NewGuid(), Email = "sv-kt03@fpt.edu.vn", FullName = "SV KT03", StudentCode = "SE180101", Role = UserRole.Student, IsActive = true };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };

        var startedShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca Đang Thi", RoomLab = "Lab 100",
            StartTime = FixedNowUtc.AddMinutes(-10), EndTime = FixedNowUtc.AddHours(2),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.InProgress, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-20)
        };
        var futureShift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(1), EndTime = FixedNowUtc.AddHours(3),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };
        var futureShift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(4), EndTime = FixedNowUtc.AddHours(6),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc.AddMinutes(-5)
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = futureShift1.Id, StudentId = student.Id, CandidateId = cand.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled
        };
        ticket.AssignExamCode("SWD392-FA26-CA1-FE-123456");

        db.AddRange(student, cand, startedShift, futureShift1, futureShift2, ticket);
        await db.SaveChangesAsync();

        var updateHandler = new UpdateExamTicketCommandHandler(db, Clock());
        var assignHandler = new AssignExamTicketCommandHandler(db, new AssignExamTicketCommandValidator(), Clock());

        // 1. Moving into an already-started or published shift is strictly blocked
        var blockedIntoStarted = await updateHandler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, startedShift.Id, 2),
            CancellationToken.None);
        blockedIntoStarted.IsSuccess.Should().BeFalse();
        blockedIntoStarted.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        var blockedIntoPublished = await updateHandler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, futureShift2.Id, 3),
            CancellationToken.None);
        blockedIntoPublished.IsSuccess.Should().BeFalse();
        blockedIntoPublished.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // 2. After EO revokes premature exam publication on futureShift2 (0 activity), transfer succeeds cleanly
        var unpub = await new UnpublishExamShiftCommandHandler(db, Clock()).Handle(
            new UnpublishExamShiftCommand(futureShift2.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        unpub.IsSuccess.Should().BeTrue(unpub.Error);

        var moved = await updateHandler.Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, futureShift2.Id, 3, "Chuyển thí sinh sang ca chiều chưa mở đề."),
            CancellationToken.None);

        moved.IsSuccess.Should().BeTrue(moved.Error);
        moved.Value.ShiftId.Should().Be(futureShift2.Id);
        moved.Value.SeatNumber.Should().Be(3);

        var audit = await db.AuditLogs.SingleAsync(a => a.Action == "OFFICIAL_EXAM_TICKET_UPDATED" && a.EntityId == ticket.Id);
        using (var doc = System.Text.Json.JsonDocument.Parse(audit.NewValues!))
        {
            doc.RootElement.GetProperty("Reason").GetString().Should().Contain("Chuyển thí sinh sang ca chiều");
        }

        // 3. Move back via AssignExamTicketCommandHandler in-place between two pre-start unpublished shifts
        var reassigned = await assignHandler.Handle(
            new AssignExamTicketCommand(officer.Id, futureShift1.Id, student.Id, 2, null, Reason: "Khảo thí điều phối lại vào Ca 1"),
            CancellationToken.None);

        reassigned.IsSuccess.Should().BeTrue(reassigned.Error);
        reassigned.Value.Id.Should().Be(ticket.Id);
        reassigned.Value.CandidateId.Should().Be(cand.Id);
        reassigned.Value.ShiftId.Should().Be(futureShift1.Id);
        reassigned.Value.SeatNumber.Should().Be(2);
    }

    [Fact]
    public async Task Kt03_UnpublishExamShift_Should_Succeed_When_No_Activity_And_Block_When_Device_Or_CheckIn_Exists()
    {
        await using var db = CreateDb();
        var (officer, _, _, proctor, _, semester, _, session, _, _, _, ssA, _) = SeedSessionWithTwoSets(db);
        var student = new User { Id = Guid.NewGuid(), Email = "sv-unpub@fpt.edu.vn", FullName = "SV Unpub", StudentCode = "SE180102", Role = UserRole.Student, IsActive = true };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 201",
            StartTime = FixedNowUtc.AddHours(2), EndTime = FixedNowUtc.AddHours(4),
            ProctorUserId = proctor.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = true, PublishedAt = FixedNowUtc
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = cand.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled
        };
        db.AddRange(student, cand, shift, ticket);
        await db.SaveChangesAsync();

        var handler = new UnpublishExamShiftCommandHandler(db, Clock());

        // Non-EO forbidden
        var forbidden = await handler.Handle(new UnpublishExamShiftCommand(shift.Id, proctor.Id, UserRole.Proctor), CancellationToken.None);
        forbidden.Error.Should().StartWith("FORBIDDEN:");

        // Clean SCHEDULED shift with 0 activity -> unpublish succeeds
        var ok = await handler.Handle(new UnpublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        ok.IsSuccess.Should().BeTrue(ok.Error);
        ok.Value.IsExamPublished.Should().BeFalse();
        shift.IsExamPublished.Should().BeFalse();
        shift.PublishedAt.Should().BeNull();
        (await db.AuditLogs.AnyAsync(a => a.Action == "OFFICIAL_SHIFT_UNPUBLISHED" && a.EntityId == shift.Id)).Should().BeTrue();

        // Already unpublished -> 409 SHIFT_NOT_PUBLISHED
        var alreadyUnpublished = await handler.Handle(new UnpublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        alreadyUnpublished.Error.Should().Contain("SHIFT_NOT_PUBLISHED");

        // Re-publish and bind a device -> 409 SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS
        shift.IsExamPublished = true;
        shift.PublishedAt = FixedNowUtc;
        ticket.DeviceId = "kiosk-device-0123456789";
        await db.SaveChangesAsync();

        var blockedByDevice = await handler.Handle(new UnpublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        blockedByDevice.Error.Should().Contain("SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS");

        // Closed semester guard
        ticket.DeviceId = null;
        semester.IsActive = false;
        await db.SaveChangesAsync();
        var closedSem = await handler.Handle(new UnpublishExamShiftCommand(shift.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        closedSem.Error.Should().Contain("SEMESTER_CLOSED_OR_ENDED");
    }

    // =========================================================================
    // System-Fault Whole-Shift Cancellation & Exposed ExamSet Isolation
    // =========================================================================

    [Fact]
    public async Task CancelShiftDueToSystemFault_Should_Snapshot_Dedupe_R2_Revoke_Exposed_Set_And_Reallocate_With_Distinct_Set()
    {
        await using var db = CreateDb();
        var (officer, _, lecturer, proctor, _, _, course, session, _, setA, setB, ssA, ssB) = SeedSessionWithTwoSets(db);
        session.RequiredSetCount = 2;
        session.HandedOverAt = FixedNowUtc.AddDays(-1);
        var student = new User { Id = Guid.NewGuid(), Email = "sv-kt12@fpt.edu.vn", FullName = "SV KT12", StudentCode = "SE180201", Role = UserRole.Student, IsActive = true };
        var cand = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R1" };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "C1", MaxScore = 10m, Weight = 1m };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Content", SampleAnswer = new string('A', 60) };

        var shift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(-1), EndTime = FixedNowUtc.AddHours(1),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.InProgress, IsExamPublished = true
        };
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(2), EndTime = FixedNowUtc.AddHours(4),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = student.Id, CandidateId = cand.Id,
            SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Submitted,
            IsLocked = false, DeviceId = "dev-1234567890123456",
            ExamStartedAt = FixedNowUtc.AddMinutes(-30), SubmittedAt = FixedNowUtc.AddMinutes(-5),
            AudioObjectKey = "official-exams/master.webm", CheckInPhotoObjectKey = "official-exams/checkin.jpg"
        };
        ticket.AssignExamCode("SWD392-FA26-CA1-FE-111111");

        var parentSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id, IsFollowUp = false,
            AudioObjectKey = "official-exams/sub-parent.webm", AudioHashSha256 = "abc", TranscriptWhisper = "Answer",
            AiScore = 6.5m, GradingStatus = "ai_graded"
        };
        parentSub.RecordingTakes.Add(new RecordingTake { SubmissionId = parentSub.Id, TakeNumber = 1, ObjectKey = "official-exams/sub-parent.webm", Hash = "abc", VerifiedAt = FixedNowUtc });
        parentSub.RecordingTakes.Add(new RecordingTake { SubmissionId = parentSub.Id, TakeNumber = 2, ObjectKey = "official-exams/take-2.webm", Hash = "def", VerifiedAt = FixedNowUtc });
        var followUpSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id, IsFollowUp = true,
            ParentSubmissionId = parentSub.Id, FollowUpIndex = 1, FollowUpPrompt = "Why?",
            AudioObjectKey = "official-exams/sub-fu.webm", GradingStatus = "pending"
        };
        var audit = new LecturerAudit
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, LecturerId = lecturer.Id,
            OriginalAiScore = 6.5m, AuditedScore = 6.5m, OverrideReason = "Tạm hậu kiểm", IsLocked = false
        };
        var auditDetail = new LecturerAuditDetail
        {
            Id = Guid.NewGuid(), AuditId = audit.Id, CriterionId = criterion.Id, SubmissionId = parentSub.Id, AiScore = 6.5m, AuditedScore = 6.5m
        };
        var incident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "FORWARDED",
            DetectedAt = FixedNowUtc.AddMinutes(-15), ReportedAt = FixedNowUtc.AddMinutes(-14), Reason = "Mất kết nối phòng thi"
        };
        var dlq = new OralExamination.Domain.Entities.DeadLetterQueue
        {
            Id = Guid.NewGuid(), TaskType = "OFFICIAL_GRADING", CorrelationId = followUpSub.Id,
            ErrorMessage = "Transient timeout", Status = "pending"
        };
        var existingDeletion = new PendingRecordingDeletion
        {
            Id = Guid.NewGuid(), ObjectKey = "official-exams/sub-parent.webm", DeleteAfterUtc = FixedNowUtc.AddHours(-1)
        };

        db.AddRange(student, cand, rubric, criterion, question, shift1, shift2, ticket, parentSub, followUpSub, audit, auditDetail, incident, dlq, existingDeletion);
        await db.SaveChangesAsync();

        var cancelRes = await new UpdateExamShiftStatusCommandHandler(db, Clock()).Handle(
            new UpdateExamShiftStatusCommand(
                officer.Id,
                UserRole.ExaminationOfficer,
                shift1.Id,
                ExamShiftWindow.Cancelled,
                "Sự cố sập nguồn điện toàn phòng Lab 101 không thể khôi phục kịp trong ca",
                CancelDueToSystemFault: true),
            CancellationToken.None);

        cancelRes.IsSuccess.Should().BeTrue(cancelRes.Error);
        cancelRes.Value.Status.Should().Be(ExamShiftWindow.Cancelled);
        cancelRes.Value.AssignedTicketsCount.Should().Be(0);

        // Ticket & children removed, Candidate preserved, DLQ abandoned, R2 deduplicated, exposed SetA revoked
        (await db.StudentExamTickets.CountAsync(t => t.ShiftId == shift1.Id)).Should().Be(0);
        (await db.OfficialExamCandidates.CountAsync(c => c.Id == cand.Id)).Should().Be(1);
        (await db.ExamQuestionSubmissions.CountAsync(s => s.TicketId == ticket.Id)).Should().Be(0);
        (await db.ExamRecoveryIncidents.CountAsync(i => i.Id == incident.Id)).Should().Be(0);
        (await db.LecturerAudits.CountAsync(a => a.TicketId == ticket.Id)).Should().Be(0);
        (await db.PendingRecordingDeletions.CountAsync()).Should().Be(5); // 1 existing + 4 net-new keys
        (await db.DeadLetterQueues.AsNoTracking().SingleAsync(d => d.Id == dlq.Id)).Status.Should().Be("abandoned");
        (await db.OfficialExamSessionSets.AsNoTracking().SingleAsync(ss => ss.Id == ssA.Id)).RevokedAt.Should().NotBeNull();
        (await db.OfficialExamSessions.AsNoTracking().SingleAsync(s => s.Id == session.Id)).HandedOverAt.Should().BeNull();

        var faultAudit = await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.Action == UpdateExamShiftStatusCommandHandler.SystemFaultCancelledAuditAction && a.EntityId == shift1.Id);
        faultAudit.NewValues.Should().Contain("official-exams/take-2.webm");

        // Re-allocating into future Shift 2 gives a brand-new TicketId and automatically picks non-exposed SetB!
        var allocRes = await new AutoAllocateSessionStudentsCommandHandler(db, clock: Clock()).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, [shift2.Id], AssignHandedOverExamSets: true),
            CancellationToken.None);
        allocRes.IsSuccess.Should().BeTrue(allocRes.Error);
        var newTicket = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.ShiftId == shift2.Id && t.StudentId == student.Id);
        newTicket.Id.Should().NotBe(ticket.Id);
        newTicket.SessionSetId.Should().Be(ssB.Id);
    }

    [Fact]
    public async Task CancelShiftDueToSystemFault_Should_Enforce_Reason_Lock_And_Block_Exposed_ExamSet_Even_When_Sibling_Room_Survives()
    {
        await using var db = CreateDb();
        var (officer, _, _, proctor, _, _, _, session, _, setA, _, ssA, ssB) = SeedSessionWithTwoSets(db, "ENT403", "ENT", ExamDistributionModes.SharedPerShift);
        var student1 = new User { Id = Guid.NewGuid(), Email = "sv-sf1@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE180202", Role = UserRole.Student, IsActive = true };
        var student2 = new User { Id = Guid.NewGuid(), Email = "sv-sf2@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE180203", Role = UserRole.Student, IsActive = true };
        var cand1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student1.Id, ImportedBy = officer.Id };
        var cand2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student2.Id, ImportedBy = officer.Id };

        var room1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1 - Lab 101", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(-1), EndTime = FixedNowUtc.AddHours(1),
            OriginalStartTime = FixedNowUtc.AddHours(-1), OriginalEndTime = FixedNowUtc.AddHours(1),
            ProctorUserId = proctor.Id, MaxSeats = 24, Status = ExamShiftWindow.InProgress, IsExamPublished = true
        };
        var siblingRoom2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1 - Lab 102", RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(-1), EndTime = FixedNowUtc.AddHours(1),
            OriginalStartTime = FixedNowUtc.AddHours(-1), OriginalEndTime = FixedNowUtc.AddHours(1),
            ProctorUserId = proctor.Id, MaxSeats = 24, Status = ExamShiftWindow.InProgress, IsExamPublished = true
        };
        var makeupShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "Lab 103",
            StartTime = FixedNowUtc.AddHours(3), EndTime = FixedNowUtc.AddHours(5),
            OriginalStartTime = FixedNowUtc.AddHours(3), OriginalEndTime = FixedNowUtc.AddHours(5),
            ProctorUserId = proctor.Id, MaxSeats = 24, Status = ExamShiftWindow.Scheduled, IsExamPublished = false
        };

        var ticket1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = room1.Id, StudentId = student1.Id, CandidateId = cand1.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };
        var ticket2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = siblingRoom2.Id, StudentId = student2.Id, CandidateId = cand2.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress };

        db.OfficialExamSessionSets.Remove(ssB);
        db.AddRange(student1, student2, cand1, cand2, room1, siblingRoom2, makeupShift, ticket1, ticket2);
        await db.SaveChangesAsync();

        var handler = new UpdateExamShiftStatusCommandHandler(db, Clock());

        // 1. Reason < 15 chars -> 422 SYSTEM_FAULT_REASON_TOO_SHORT
        var shortReason = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, room1.Id, ExamShiftWindow.Cancelled, "Quá ngắn", CancelDueToSystemFault: true),
            CancellationToken.None);
        shortReason.Error.Should().Contain("SYSTEM_FAULT_REASON_TOO_SHORT");

        // 2. Cancel room1 due to system fault while siblingRoom2 survives with SetA:
        // ssA remains un-revoked for siblingRoom2, BUT SetA is marked exposed and CANNOT be allocated to makeupShift!
        var ok = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, room1.Id, ExamShiftWindow.Cancelled, "Sự cố mất mạng toàn bộ phòng Lab 101 kéo dài quá giờ", CancelDueToSystemFault: true),
            CancellationToken.None);
        ok.IsSuccess.Should().BeTrue(ok.Error);
        (await db.OfficialExamSessionSets.AsNoTracking().SingleAsync(ss => ss.Id == ssA.Id)).RevokedAt.Should().BeNull();

        var allocNoFreshPaper = await new AutoAllocateSessionStudentsCommandHandler(db, clock: Clock()).Handle(
            new AutoAllocateSessionStudentsCommand(officer.Id, session.Id, [makeupShift.Id], AssignHandedOverExamSets: true),
            CancellationToken.None);
        allocNoFreshPaper.IsSuccess.Should().BeFalse();
        allocNoFreshPaper.Error.Should().StartWith("UNPROCESSABLE:");

        // 3. Locked ticket on siblingRoom2 -> 403 LOCKED: SHIFT_HAS_LOCKED_OR_PUBLISHED_TICKETS
        ticket2.IsLocked = true;
        await db.SaveChangesAsync();
        var locked = await handler.Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, siblingRoom2.Id, ExamShiftWindow.Cancelled, new string('x', 20), CancelDueToSystemFault: true),
            CancellationToken.None);
        locked.Error.Should().StartWith("LOCKED:");
    }

    // =========================================================================
    // KT-04 & KT-05: AcademicProgram projection & Semester/Program filters
    // =========================================================================

    [Fact]
    public async Task Kt04_Kt05_Sessions_Shifts_And_EligibleCourses_Should_Include_And_Filter_By_AcademicProgram_And_Semester()
    {
        await using var db = CreateDb();
        var (officer, _, _, _, programSe, semester1, courseSe, sessionSe, _, _, _, _, _) = SeedSessionWithTwoSets(db, "PRN231", "SE");

        var programEnt = new AcademicProgram { Id = Guid.NewGuid(), Code = "ENT", Name = "English", IsActive = true };
        var semester2 = new Semester { Id = Guid.NewGuid(), Code = "SP27", Name = "Spring 2027", StartDate = new DateOnly(2027, 1, 1), EndDate = new DateOnly(2027, 4, 30), IsActive = true };
        var courseEnt = new Course { Id = Guid.NewGuid(), Code = "ENT403", Name = "English 4", SemesterId = semester2.Id, AcademicProgramId = programEnt.Id, IsActive = true };
        var sessionEnt = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = courseEnt.Id, SemesterId = semester2.Id,
            ExamDistributionMode = ExamDistributionModes.SharedPerShift, Title = "ENT403 FE", ExamDate = new DateOnly(2027, 3, 1), Status = "scheduled"
        };
        var shiftSe = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionSe.Id, ShiftName = "Ca SE", RoomLab = "Lab 1", StartTime = FixedNowUtc.AddDays(1), EndTime = FixedNowUtc.AddDays(1).AddHours(2), Status = "scheduled" };
        var shiftEnt = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionEnt.Id, ShiftName = "Ca ENT", RoomLab = "Lab 2", StartTime = FixedNowUtc.AddDays(2), EndTime = FixedNowUtc.AddDays(2).AddHours(2), Status = "scheduled" };

        db.AddRange(programEnt, semester2, courseEnt, sessionEnt, shiftSe, shiftEnt);
        await db.SaveChangesAsync();

        // GetOfficialExamSessions filtered by AcademicProgramId
        var sessionsHandler = new GetOfficialExamSessionsQueryHandler(db);
        var entSessions = await sessionsHandler.Handle(
            new GetOfficialExamSessionsQuery(ActorUserId: officer.Id, ActorRole: UserRole.ExaminationOfficer, AcademicProgramId: programEnt.Id),
            CancellationToken.None);
        entSessions.IsSuccess.Should().BeTrue(entSessions.Error);
        entSessions.Value.Should().ContainSingle(s => s.Id == sessionEnt.Id);
        entSessions.Value[0].AcademicProgramId.Should().Be(programEnt.Id);
        entSessions.Value[0].AcademicProgramCode.Should().Be("ENT");
        entSessions.Value[0].AcademicProgramName.Should().Be("English");

        // GetExamShifts filtered by SemesterId (including Course.SemesterId fallback) & AcademicProgramId
        var shiftsHandler = new GetExamShiftsQueryHandler(db);
        var entShifts = await shiftsHandler.Handle(
            new GetExamShiftsQuery(ActorUserId: officer.Id, ActorRole: UserRole.ExaminationOfficer, SemesterId: semester2.Id, AcademicProgramId: programEnt.Id),
            CancellationToken.None);
        entShifts.IsSuccess.Should().BeTrue(entShifts.Error);
        entShifts.Value.Should().ContainSingle(s => s.Id == shiftEnt.Id);

        // GetSemesterEligibleExamCourses includes AcademicProgram info
        var eligibleHandler = new GetSemesterEligibleExamCoursesQueryHandler(db);
        var eligible = await eligibleHandler.Handle(new GetSemesterEligibleExamCoursesQuery(officer.Id, semester1.Id), CancellationToken.None);
        eligible.IsSuccess.Should().BeTrue(eligible.Error);
        eligible.Value.Should().ContainSingle(c => c.CourseId == courseSe.Id);
        eligible.Value[0].AcademicProgramId.Should().Be(programSe.Id);
        eligible.Value[0].AcademicProgramCode.Should().Be("SE");
        eligible.Value[0].AcademicProgramName.Should().Be("Ngành SE");
    }

    // =========================================================================
    // KT-06: FE Unenrolled Warning, RE Passed-in-FE Cross-Check & Retake Auto-Fetch
    // =========================================================================

    [Fact]
    public async Task Kt06_FeUnenrolledWarning_RePassedInFeWarning_And_GetRetakeCandidatesFromFe_Should_Work_Accurately()
    {
        await using var db = CreateDb();
        var (officer, deptHead, lecturer, proctor, _, semester, course, feSession, structure, setA, _, ssA, _) = SeedSessionWithTwoSets(db);
        var cls = new Class { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, LecturerId = lecturer.Id, Code = "SE1801", Name = "SE1801", IsActive = true };

        var svPass = new User { Id = Guid.NewGuid(), Email = "pass@fpt.edu.vn", FullName = "Pass", StudentCode = "SE180301", Role = UserRole.Student, IsActive = true };
        var svFail499 = new User { Id = Guid.NewGuid(), Email = "fail@fpt.edu.vn", FullName = "Fail", StudentCode = "SE180302", Role = UserRole.Student, IsActive = true };
        var svAbsent = new User { Id = Guid.NewGuid(), Email = "abs@fpt.edu.vn", FullName = "Absent", StudentCode = "SE180303", Role = UserRole.Student, IsActive = true };
        var svSuspended = new User { Id = Guid.NewGuid(), Email = "susp@fpt.edu.vn", FullName = "Suspended", StudentCode = "SE180304", Role = UserRole.Student, IsActive = true };
        var svUnenrolled = new User { Id = Guid.NewGuid(), Email = "unenr@fpt.edu.vn", FullName = "Unenrolled", StudentCode = "SE180305", Role = UserRole.Student, IsActive = true };

        // Enroll svPass & svFail499; svUnenrolled is NOT enrolled
        db.AddRange(cls, svPass, svFail499, svAbsent, svSuspended, svUnenrolled);
        db.ClassEnrollments.AddRange(
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = svPass.Id, Status = "enrolled" },
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = cls.Id, StudentId = svFail499.Id, Status = "enrolled" });

        // Slot-weighted FE exam: Slot 1 (MaxPoints = 4), Slot 2 (MaxPoints = 6) -> svPass gets 5.00m exact, svFail499 gets 4.99m
        var sec = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "S1", DurationMinutes = 30 };
        var qt = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = deptHead.Id };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, QuestionTypeId = qt.Id, GlobalOrderIndex = 1, SlotOrderInSection = 1, MaxPoints = 4m };
        var slot2 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec.Id, StructureId = structure.Id, QuestionTypeId = qt.Id, GlobalOrderIndex = 2, SlotOrderInSection = 2, MaxPoints = 6m };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R" };
        var q1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "C1", SampleAnswer = new string('A', 60) };
        var q2 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q2", Content = "C2", SampleAnswer = new string('B', 60) };
        setA.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = setA.Id, StructureSlotId = slot1.Id, ExamQuestionId = q1.Id, OrderIndex = 1 });
        setA.ExamSetQuestions.Add(new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = setA.Id, StructureSlotId = slot2.Id, ExamQuestionId = q2.Id, OrderIndex = 2 });

        var feShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = feSession.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddDays(-5), EndTime = FixedNowUtc.AddDays(-5).AddHours(2),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, Status = "completed", IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddDays(-4)
        };
        var tPass = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = svPass.Id, CandidateId = Guid.NewGuid(), SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        // Weighted score: 5.0 * 4/10 + 5.0 * 6/10 = 5.00m
        tPass.Submissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = tPass.Id, ExamQuestionId = q1.Id, AiScore = 5.0m, FinalScore = 5.0m, GradingStatus = "audited" });
        tPass.Submissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = tPass.Id, ExamQuestionId = q2.Id, AiScore = 5.0m, FinalScore = 5.0m, GradingStatus = "audited" });

        var tFail = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = svFail499.Id, CandidateId = Guid.NewGuid(), SessionSetId = ssA.Id, SeatNumber = 2, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        tFail.LecturerAudit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = tFail.Id, LecturerId = lecturer.Id, OriginalAiScore = 4.99m, AuditedScore = 4.99m, OverrideReason = "Chấm lại", IsLocked = true };

        var tAbs = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = svAbsent.Id, CandidateId = Guid.NewGuid(), SessionSetId = ssA.Id, SeatNumber = 3, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        tAbs.LecturerAudit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = tAbs.Id, LecturerId = lecturer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[ABSENT] Vắng thi", IsLocked = true };

        var tSusp = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = feShift.Id, StudentId = svSuspended.Id, CandidateId = Guid.NewGuid(), SessionSetId = ssA.Id, SeatNumber = 4, Status = ExamTicketStatus.Published, IsLocked = true, GradesPublishedAt = FixedNowUtc.AddDays(-4) };
        tSusp.LecturerAudit = new LecturerAudit { Id = Guid.NewGuid(), TicketId = tSusp.Id, LecturerId = lecturer.Id, OriginalAiScore = 0m, AuditedScore = 0m, OverrideReason = "[SUSPENDED] Vi phạm", IsLocked = true };

        var reSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id,
            ExamAttemptType = OfficialExamAttemptType.RetakeExam, Title = "SWD392 RE", ExamDate = new DateOnly(2026, 12, 10), Status = "scheduled"
        };

        db.AddRange(sec, qt, slot1, slot2, rubric, q1, q2, feShift, tPass, tFail, tAbs, tSusp, reSession);
        await db.SaveChangesAsync();

        // 1. FE AddSessionCandidates: non-blocking unenrolled warning
        var addHandler = new AddSessionCandidatesCommandHandler(db);
        var feAdd = await addHandler.Handle(
            new AddSessionCandidatesCommand(officer.Id, feSession.Id, ["SE180305"], null),
            CancellationToken.None);
        feAdd.IsSuccess.Should().BeTrue(feAdd.Error);
        feAdd.Value.AddedCount.Should().Be(1);
        feAdd.Value.UnenrolledWarningCodes.Should().BeEquivalentTo(["SE180305"]);

        // 2. GetRetakeCandidatesFromFe returns Fail (<5), Absent, Suspended; excludes Pass (>=5)
        var retakeHandler = new GetRetakeCandidatesFromFeQueryHandler(db);
        var retakeRes = await retakeHandler.Handle(new GetRetakeCandidatesFromFeQuery(officer.Id, reSession.Id), CancellationToken.None);
        retakeRes.IsSuccess.Should().BeTrue(retakeRes.Error);
        retakeRes.Value.FeSessionId.Should().Be(feSession.Id);
        retakeRes.Value.Candidates.Should().HaveCount(3);
        retakeRes.Value.Candidates.Should().Contain(c => c.StudentCode == "SE180302" && c.FeScore == 4.99m && c.RetakeReason == "FAILED_BELOW_5");
        retakeRes.Value.Candidates.Should().Contain(c => c.StudentCode == "SE180303" && c.RetakeReason == "ABSENT");
        retakeRes.Value.Candidates.Should().Contain(c => c.StudentCode == "SE180304" && c.RetakeReason == "SUSPENDED");
        retakeRes.Value.Candidates.Should().NotContain(c => c.StudentCode == "SE180301");

        // Passing an FE session to GetRetakeCandidatesFromFe -> 422 INVALID_SESSION_ATTEMPT_TYPE
        var wrongType = await retakeHandler.Handle(new GetRetakeCandidatesFromFeQuery(officer.Id, feSession.Id), CancellationToken.None);
        wrongType.Error.Should().Contain("INVALID_SESSION_ATTEMPT_TYPE");

        // 3. RE PreviewImport & AddSessionCandidates flag svPass in PassedInFeCodes (non-blocking)
        var previewHandler = new PreviewSessionCandidateImportQueryHandler(db);
        var previewRes = await previewHandler.Handle(
            new PreviewSessionCandidateImportQuery(officer.Id, reSession.Id, "APPEND", [new CandidateRosterImportRow(2, "SE180301"), new CandidateRosterImportRow(3, "SE180302")]),
            CancellationToken.None);
        previewRes.IsSuccess.Should().BeTrue(previewRes.Error);
        previewRes.Value.CanCommit.Should().BeTrue();
        previewRes.Value.PassedInFeCodes.Should().BeEquivalentTo(["SE180301"]);

        var reAdd = await addHandler.Handle(
            new AddSessionCandidatesCommand(officer.Id, reSession.Id, ["SE180301", "SE180302"], null),
            CancellationToken.None);
        reAdd.IsSuccess.Should().BeTrue(reAdd.Error);
        reAdd.Value.AddedCount.Should().Be(2);
        reAdd.Value.PassedInFeCodes.Should().BeEquivalentTo(["SE180301"]);
    }

    // =========================================================================
    // KT-07: Session-Wide PublishGrades, ExportSessionExcel & Early Partial Publish HTTP 409
    // =========================================================================

    [Fact]
    public async Task Kt07_PublishSessionGrades_And_ExportSessionExcel_Should_Publish_Atomically_And_Generate_Workbook()
    {
        await using var db = CreateDb();
        var (officer, deptHead, lecturer, proctor, _, semester, course, session, _, _, _, ssA, ssB) = SeedSessionWithTwoSets(db);
        var otherDeptHead = new User { Id = Guid.NewGuid(), Email = "other-dh@fpt.edu.vn", FullName = "Other DH", Role = UserRole.DepartmentHead, IsActive = true };
        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv1-kt07@fpt.edu.vn", FullName = "=cmd|' /C calc'!A0", StudentCode = "SE180401", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv2-kt07@fpt.edu.vn", FullName = "Nguyễn Văn B", StudentCode = "SE180402", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R" };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q", Content = "C", SampleAnswer = new string('A', 60) };

        var shift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 101",
            StartTime = FixedNowUtc.AddHours(-3), EndTime = FixedNowUtc.AddHours(-1),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, Status = "completed",
            IsExamPublished = true, GradingFinalizedAt = FixedNowUtc.AddMinutes(-30)
        };
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "Lab 102",
            StartTime = FixedNowUtc.AddHours(-3), EndTime = FixedNowUtc.AddHours(-1),
            ProctorUserId = proctor.Id, ExaminerUserId = lecturer.Id, Status = "completed",
            IsExamPublished = true, GradingFinalizedAt = null // Not finalized yet!
        };

        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = sv1.Id, CandidateId = c1.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };
        t1.AssignExamCode("SWD392-FA26-CA1-FE-100001");
        t1.Submissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t1.Id, ExamQuestionId = question.Id, AiScore = 8.0m, FinalScore = 8.0m, GradingStatus = "audited" });

        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift2.Id, StudentId = sv2.Id, CandidateId = c2.Id, SessionSetId = ssB.Id, SeatNumber = 1, Status = ExamTicketStatus.Audited, IsLocked = false };
        t2.AssignExamCode("SWD392-FA26-CA1-FE-100002");
        t2.Submissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t2.Id, ExamQuestionId = question.Id, AiScore = 7.5m, FinalScore = null, GradingStatus = "ai_graded" });

        db.AddRange(otherDeptHead, sv1, sv2, rubric, question, shift1, shift2, c1, c2, t1, t2);
        await db.SaveChangesAsync();

        var publishSessionHandler = new PublishSessionGradesCommandHandler(db, clock: Clock());
        var exporter = new ExamGradeReportExporter();
        var exportHandler = new ExportSessionExcelQueryHandler(db, exporter, Clock());

        // Atomic failure when shift2 is not finalized (0 shifts published!)
        var atomicFail = await publishSessionHandler.Handle(new PublishSessionGradesCommand(session.Id, officer.Id), CancellationToken.None);
        atomicFail.IsSuccess.Should().BeFalse();
        atomicFail.Error.Should().Contain("GRADING_NOT_FINALIZED");
        t1.Status.Should().Be(ExamTicketStatus.Locked);
        t1.GradesPublishedAt.Should().BeNull();

        // Export blocked before full publication
        var preExport = await exportHandler.Handle(new ExportSessionExcelQuery(session.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        preExport.IsSuccess.Should().BeFalse();
        preExport.Error.Should().Contain("SESSION_NOT_FULLY_PUBLISHED");

        // Finalize shift2 -> PublishSessionGrades succeeds atomically
        shift2.GradingFinalizedAt = FixedNowUtc.AddMinutes(-10);
        t2.IsLocked = true;
        t2.Status = ExamTicketStatus.Locked;
        await db.SaveChangesAsync();

        var published = await publishSessionHandler.Handle(new PublishSessionGradesCommand(session.Id, officer.Id), CancellationToken.None);
        published.IsSuccess.Should().BeTrue(published.Error);
        published.Value.PublishedShiftCount.Should().Be(2);
        published.Value.TotalPublishedTickets.Should().Be(2);
        published.Value.SessionStatus.Should().Be("concluded");
        t2.Submissions.Single().FinalScore.Should().Be(7.5m);
        shift1.CertificateHash.Should().HaveLength(64);
        shift2.CertificateHash.Should().HaveLength(64);
        (await db.Notifications.CountAsync(n => n.Type == "OFFICIAL_GRADES_PUBLISHED")).Should().Be(2);

        // Calling PublishSessionGrades again when 100% of shifts are already published -> 409 ALREADY_PUBLISHED
        var duplicatePublish = await publishSessionHandler.Handle(new PublishSessionGradesCommand(session.Id, officer.Id), CancellationToken.None);
        duplicatePublish.IsSuccess.Should().BeFalse();
        duplicatePublish.Error.Should().Contain("ALREADY_PUBLISHED");

        // Non-owning department_head -> 403 FORBIDDEN on ExportSessionExcel
        var forbiddenDh = await exportHandler.Handle(new ExportSessionExcelQuery(session.Id, otherDeptHead.Id, UserRole.DepartmentHead), CancellationToken.None);
        forbiddenDh.Error.Should().StartWith("FORBIDDEN:");

        // Owning department_head -> 200 valid .xlsx workbook with formula-injection sanitization
        var exported = await exportHandler.Handle(new ExportSessionExcelQuery(session.Id, deptHead.Id, UserRole.DepartmentHead), CancellationToken.None);
        exported.IsSuccess.Should().BeTrue(exported.Error);
        exported.Value.FileName.Should().EndWith(".xlsx");

        using var ms = new MemoryStream(exported.Value.FileContents);
        using var pkg = new ExcelPackage(ms);
        var ws = pkg.Workbook.Worksheets["Tổng hợp toàn đợt"];
        ws.Should().NotBeNull();
        ws!.Cells[8, 5].Text.Should().Be("SE180401");
        ws.Cells[8, 6].Text.Should().StartWith("'="); // SafeText formula-injection guard
        ws.Cells[9, 5].Text.Should().Be("SE180402");
    }

    [Fact]
    public async Task Kt07_Controller_PublishGrades_Should_Return_409_For_EarlyPartialPublish()
    {
        var sender = new Mock<ISender>();
        var officerId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        var controller = new OfficialExamsController(sender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim("sub", officerId.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.ExaminationOfficer)
                    ], "TestAuth"))
                }
            }
        };

        sender.Setup(s => s.Send(It.Is<PublishGradesCommand>(c => c.ShiftId == shiftId && !c.ConfirmEarlyPartialPublish), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<PublishGradesResponseDto>.Failure(
                "CONFLICT: EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED: Đợt thi vẫn còn ca/phòng khác chưa kết thúc giờ thi."));

        var result = await controller.PublishGrades(shiftId, new PublishGradesRequest { ConfirmEarlyPartialPublish = false });
        var obj = result.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Extensions["errorCode"].Should().Be("EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED");
    }

    [Fact]
    public async Task Kt07_PublishSessionGrades_Should_PublishRemainingUnpublishedShifts_AfterEarlyPartialPublish_UnderOneWayLockInterceptor()
    {
        await using var db = CreateDb();
        var (officer, _, lecturer, proctor, _, _, course, session, _, _, _, ssA, ssB) = SeedSessionWithTwoSets(db);

        var sv1 = new User { Id = Guid.NewGuid(), Email = "sv-p1@fpt.edu.vn", FullName = "SV 1", StudentCode = "SE189901", Role = UserRole.Student, IsActive = true };
        var sv2 = new User { Id = Guid.NewGuid(), Email = "sv-p2@fpt.edu.vn", FullName = "SV 2", StudentCode = "SE189902", Role = UserRole.Student, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric", TotalMaxScore = 10m };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, RubricId = rubric.Id, Title = "Q1", Content = "Explain", SampleAnswer = new string('x', 60), ApprovalStatus = "APPROVED", IsActive = true };

        var shift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 201",
            StartTime = FixedNowUtc.AddHours(-3),
            EndTime = FixedNowUtc.AddHours(-2),
            Status = ExamShiftWindow.Completed,
            GradingFinalizedAt = FixedNowUtc.AddHours(-1),
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecturer.Id
        };
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 2",
            RoomLab = "Lab 202",
            StartTime = FixedNowUtc.AddMinutes(-30),
            EndTime = FixedNowUtc.AddMinutes(30),
            Status = ExamShiftWindow.InProgress,
            ProctorUserId = proctor.Id,
            ExaminerUserId = lecturer.Id
        };
        var c1 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv1.Id, ImportedBy = officer.Id };
        var c2 = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = sv2.Id, ImportedBy = officer.Id };
        var t1 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift1.Id, StudentId = sv1.Id, CandidateId = c1.Id, SessionSetId = ssA.Id, SeatNumber = 1, Status = ExamTicketStatus.Locked, IsLocked = true };
        t1.AssignExamCode("SWD392-FA26-CA1-FE-200001");
        t1.Submissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t1.Id, ExamQuestionId = question.Id, AiScore = 8.5m, FinalScore = 8.5m, GradingStatus = "audited" });

        var t2 = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift2.Id, StudentId = sv2.Id, CandidateId = c2.Id, SessionSetId = ssB.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress, IsLocked = false };
        t2.AssignExamCode("SWD392-FA26-CA2-FE-200002");

        db.AddRange(sv1, sv2, rubric, question, shift1, shift2, c1, c2, t1, t2);
        await db.SaveChangesAsync();

        // 1. Early partial publish of shift1 while shift2 is still InProgress requires ConfirmEarlyPartialPublish = true
        var singlePublishHandler = new PublishGradesCommandHandler(db, clock: Clock());
        var blockedEarly = await singlePublishHandler.Handle(new PublishGradesCommand(shift1.Id, officer.Id, ConfirmEarlyPartialPublish: false), CancellationToken.None);
        blockedEarly.IsSuccess.Should().BeFalse();
        blockedEarly.Error.Should().Contain("EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED");

        var confirmedEarly = await singlePublishHandler.Handle(new PublishGradesCommand(shift1.Id, officer.Id, ConfirmEarlyPartialPublish: true), CancellationToken.None);
        confirmedEarly.IsSuccess.Should().BeTrue(confirmedEarly.Error);

        // 2. Later, shift2 completes and is finalized -> PublishSessionGrades publishes remaining shift2 cleanly without violating OneWayLock on shift1
        var laterClock = new FixedTimeProvider(FixedNowUtc.AddHours(2));
        shift2.Status = ExamShiftWindow.Completed;
        shift2.GradingFinalizedAt = FixedNowUtc.AddHours(1);
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = t2.Id, ExamQuestionId = question.Id, AiScore = 7.0m, FinalScore = 7.0m, GradingStatus = "audited" });
        t2.Status = ExamTicketStatus.Locked;
        t2.IsLocked = true;
        await db.SaveChangesAsync();

        var batchPublish = await new PublishSessionGradesCommandHandler(db, clock: laterClock)
            .Handle(new PublishSessionGradesCommand(session.Id, officer.Id), CancellationToken.None);

        batchPublish.IsSuccess.Should().BeTrue(batchPublish.Error);
        batchPublish.Value.PublishedShiftCount.Should().Be(1);
        batchPublish.Value.TotalPublishedTickets.Should().Be(1);
        batchPublish.Value.SessionStatus.Should().Be("concluded");
    }
}
