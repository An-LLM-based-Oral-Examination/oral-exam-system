using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.ExportShiftExcel;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Wave2AutoCloseAndStatusTests
{
    private sealed class FixedTimeProvider(DateTime utcNow) : TimeProvider
    {
        private readonly DateTimeOffset _utcNow = new(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc));
        public override DateTimeOffset GetUtcNow() => _utcNow;
    }

    private static OralExamDbContext CreateContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    private sealed class FaultInjectingShiftDbContext(
        DbContextOptions<OralExamDbContext> options,
        Guid failOnShiftId) : OralExamDbContext(options)
    {
        public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        {
            var isSavingFaultedShift = ChangeTracker.Entries<RealExamSessionShift>()
                .Any(e => e.Entity.Id == failOnShiftId && e.State == EntityState.Modified);
            if (isSavingFaultedShift)
            {
                throw new InvalidOperationException("Simulated persistence failure on faulted shift.");
            }

            return base.SaveChangesAsync(cancellationToken);
        }
    }

    private sealed class CapturingReportExporter : IExamGradeReportExporter
    {
        public ExamShiftGradeReport? CapturedExcelReport { get; private set; }

        public byte[] ExportExcel(ExamShiftGradeReport report)
        {
            CapturedExcelReport = report;
            return [0x50, 0x4B, 0x03, 0x04];
        }

        public byte[] ExportPdf(ExamShiftGradeReport report) => [0x25, 0x50, 0x44, 0x46];
    }

    [Fact]
    public async Task CloseDueOfficialShifts_AutoSubmitsInteractedTickets_DemotesUntouchedInProgress_AndRespectsGraceWindow()
    {
        await using var db = CreateContext();
        var nowUtc = new DateTime(2026, 12, 12, 10, 0, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(nowUtc);

        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, Name = "Official v1", Version = 1, StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var question = new ExamQuestion { CourseId = course.Id, QuestionTypeId = qt.Id, Title = "Q1", Content = "Explain Clean Architecture", BloomLevel = "Understand", Difficulty = "medium", IsActive = true };
        var examSet = new ExamSet { CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-01", Status = ExamSetStatus.HandedOver, IsActive = true };
        var examSetQuestion = new ExamSetQuestion { ExamSetId = examSet.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, ExamStructureId = structure.Id, Title = "FE SWD392", ExamDate = new(2026, 12, 12), Status = "scheduled" };
        var sessionSet = new OfficialExamSessionSet { SessionId = session.Id, ExamSetId = examSet.Id, StructureId = structure.Id };

        var s1 = new User { Email = "s1@fpt.edu.vn", FullName = "SV Khong Lam", StudentCode = "SE180001", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Email = "s2@fpt.edu.vn", FullName = "SV Co Lam", StudentCode = "SE180002", Role = UserRole.Student, IsActive = true };
        var s3 = new User { Email = "s3@fpt.edu.vn", FullName = "SV Chi Diem Danh", StudentCode = "SE180003", Role = UserRole.Student, IsActive = true };

        // Due shift: EndTime = now - 3min (> 2min grace)
        var dueShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "P101",
            StartTime = nowUtc.AddMinutes(-63),
            EndTime = nowUtc.AddMinutes(-3),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            MaxSeats = 24
        };
        // Still inside 2-minute submission grace window
        var graceShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 2",
            RoomLab = "P102",
            StartTime = nowUtc.AddMinutes(-61),
            EndTime = nowUtc.AddSeconds(-45),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            MaxSeats = 24
        };
        // Scheduled shift never opened -> must NOT be auto-closed
        var scheduledShift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 3",
            RoomLab = "P103",
            StartTime = nowUtc.AddMinutes(-90),
            EndTime = nowUtc.AddMinutes(-30),
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = false,
            MaxSeats = 24
        };

        // Ticket 1: checked in on BYOD Kiosk, answered 0 questions
        var ticketNoAnswer = new StudentExamTicket
        {
            ShiftId = dueShift.Id,
            StudentId = s1.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "BYOD-001",
            ExamStartedAt = nowUtc.AddMinutes(-55)
        };
        // Ticket 2: checked in on BYOD Kiosk, answered Q1
        var ticketAnswered = new StudentExamTicket
        {
            ShiftId = dueShift.Id,
            StudentId = s2.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "BYOD-002",
            ExamStartedAt = nowUtc.AddMinutes(-55),
            Submissions =
            [
                new ExamQuestionSubmission
                {
                    ExamQuestionId = question.Id,
                    TranscriptWhisper = "Clean Architecture tách Domain khỏi Infrastructure.",
                    GradingStatus = "pending",
                    SubmittedAt = nowUtc.AddMinutes(-20)
                }
            ]
        };
        // Ticket 3: physical attendance only (DeviceId == null, no interaction)
        var ticketAttendanceOnly = new StudentExamTicket
        {
            ShiftId = dueShift.Id,
            StudentId = s3.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.InProgress
        };

        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.ExamStructures.Add(structure);
        db.ExamQuestions.Add(question);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(examSetQuestion);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.Users.AddRange(s1, s2, s3);
        db.RealExamSessionShifts.AddRange(dueShift, graceShift, scheduledShift);
        db.StudentExamTickets.AddRange(ticketNoAnswer, ticketAnswered, ticketAttendanceOnly);
        await db.SaveChangesAsync();

        var handler = new CloseDueOfficialShiftsCommandHandler(db, clock);
        var closedCount = await handler.Handle(new CloseDueOfficialShiftsCommand(), default);

        closedCount.Should().Be(1);

        var reloadedDue = await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == dueShift.Id);
        var reloadedGrace = await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == graceShift.Id);
        var reloadedScheduled = await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == scheduledShift.Id);
        reloadedDue.Status.Should().Be(ExamShiftWindow.Completed);
        reloadedGrace.Status.Should().Be(ExamShiftWindow.InProgress);
        reloadedScheduled.Status.Should().Be(ExamShiftWindow.Scheduled);

        var officer = new User { Email = "eo-autoclose@fpt.edu.vn", FullName = "EO AutoClose", Role = UserRole.ExaminationOfficer, IsActive = true };
        db.Users.Add(officer);
        await db.SaveChangesAsync();

        var reloadedT1 = await db.StudentExamTickets.AsNoTracking().Include(t => t.Submissions).SingleAsync(t => t.Id == ticketNoAnswer.Id);
        var reloadedT2 = await db.StudentExamTickets.AsNoTracking().Include(t => t.Submissions).SingleAsync(t => t.Id == ticketAnswered.Id);
        var reloadedT3 = await db.StudentExamTickets.AsNoTracking().Include(t => t.Submissions).SingleAsync(t => t.Id == ticketAttendanceOnly.Id);

        reloadedT1.Status.Should().Be(ExamTicketStatus.Submitted);
        reloadedT1.SubmittedAt.Should().Be(nowUtc);
        reloadedT1.Submissions.Should().ContainSingle();

        reloadedT2.Status.Should().Be(ExamTicketStatus.Submitted);
        reloadedT2.SubmittedAt.Should().Be(nowUtc);

        reloadedT3.Status.Should().Be(ExamTicketStatus.Audited);
        reloadedT3.SubmittedAt.Should().Be(nowUtc);
        (await db.AuditLogs.AnyAsync(a => a.Action == "SHIFT_CLOSE_FORCED_ZERO_UNSTARTED" && a.EntityId == reloadedT3.Id))
            .Should().BeTrue();

        var overview = await new GetShiftOverviewQueryHandler(db, clock).Handle(
            new GetShiftOverviewQuery(dueShift.Id, officer.Id, UserRole.ExaminationOfficer), default);
        overview.IsSuccess.Should().BeTrue(overview.Error);
        overview.Value!.Summary.NoAnswerCount.Should().Be(2);
        overview.Value.Students.Single(s => s.TicketId == ticketNoAnswer.Id).HasNoAnswers.Should().BeTrue();
        overview.Value.Students.Single(s => s.TicketId == ticketNoAnswer.Id).AnsweredSubmissionCount.Should().Be(0);
        overview.Value.Students.Single(s => s.TicketId == ticketAnswered.Id).HasNoAnswers.Should().BeFalse();
        overview.Value.Students.Single(s => s.TicketId == ticketAnswered.Id).AnsweredSubmissionCount.Should().Be(1);
        overview.Value.Students.Single(s => s.TicketId == ticketAttendanceOnly.Id).HasNoAnswers.Should().BeTrue();
        overview.Value.Students.Single(s => s.TicketId == ticketAttendanceOnly.Id).IsAbsent.Should().BeFalse();
        overview.Value.Students.Single(s => s.TicketId == ticketAttendanceOnly.Id).CheckedInAt.Should().NotBeNull();

        var autoCloseLogs = await db.AuditLogs.AsNoTracking()
            .Where(l => l.Action == "OFFICIAL_EXAM_SHIFT_AUTO_CLOSED" && l.EntityId == dueShift.Id)
            .ToListAsync();
        autoCloseLogs.Should().ContainSingle();
        autoCloseLogs[0].UserId.Should().BeNull();
        autoCloseLogs[0].EntityName.Should().Be("real_exam_session_shifts");

        // Idempotent second tick
        var secondTickClosed = await handler.Handle(new CloseDueOfficialShiftsCommand(), default);
        secondTickClosed.Should().Be(0);
    }

    [Fact]
    public async Task ShiftOverview_And_AuditEvidence_DistinguishNoAnswer_FromAbsentSuspendedPendingStt_AndRedactForProctor()
    {
        await using var db = CreateContext();
        var officer = new User { Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "proctor@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "examiner@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var students = Enumerable.Range(1, 6).Select(i => new User
        {
            Email = $"sv{i}@fpt.edu.vn",
            FullName = $"Sinh vien {i}",
            StudentCode = $"SE18100{i}",
            Role = UserRole.Student,
            IsActive = true
        }).ToList();

        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "PRN222", Name = ".NET", SemesterId = semester.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var q1 = new ExamQuestion { CourseId = course.Id, QuestionTypeId = qt.Id, Title = "Q1", Content = "Content 1", BloomLevel = "Understand", Difficulty = "medium", IsActive = true };
        var q2 = new ExamQuestion { CourseId = course.Id, QuestionTypeId = qt.Id, Title = "Q2", Content = "Content 2", BloomLevel = "Apply", Difficulty = "medium", IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE PRN222", ExamDate = new(2026, 12, 12), Status = "completed" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "P201",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24
        };

        // 1: No answers (AI graded 0.00 via NON_ANSWER_GUARD)
        var tNoAnswer = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[0].Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-65),
            Submissions =
            [
                new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" },
                new ExamQuestionSubmission { ExamQuestionId = q2.Id, TranscriptWhisper = "   ", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" }
            ]
        };

        // 2: Answered 1 of 2 questions -> NOT HasNoAnswers
        var tPartial = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[1].Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.AiGraded,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-65),
            Submissions =
            [
                new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "DI helps decouple layers.", AiScore = 8m, FinalScore = 8m, GradingStatus = "ai_graded" },
                new ExamQuestionSubmission { ExamQuestionId = q2.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" }
            ]
        };

        // 3: Absent -> IsAbsent = true, HasNoAnswers = false
        var tAbsent = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[2].Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            LecturerAudit = new LecturerAudit { LecturerId = examiner.Id, AuditedScore = 0m, OriginalAiScore = 0m, OverrideReason = "[ABSENT] Vắng thi không lý do" }
        };

        // 4: Suspended -> IsSuspended = true, HasNoAnswers = false
        var tSuspended = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[3].Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            LecturerAudit = new LecturerAudit { LecturerId = officer.Id, AuditedScore = 0m, OriginalAiScore = 0m, OverrideReason = "[SUSPENDED - Blur=3] Rời màn hình" }
        };

        // 5: Master audio uploaded, Whisper STT still pending -> MUST NOT show HasNoAnswers yet
        var tPendingStt = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[4].Id,
            SeatNumber = 5,
            Status = ExamTicketStatus.Submitted,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-61),
            AudioObjectKey = "official/5_SE181005.webm",
            Submissions =
            [
                new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", GradingStatus = "transcribing" }
            ]
        };

        // 6: Blank STT transcript, but examiner listened and gave 6.5 -> NOT HasNoAnswers
        var tAuditedPositive = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = students[5].Id,
            SeatNumber = 6,
            Status = ExamTicketStatus.Audited,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-65),
            Submissions =
            [
                new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 6.5m, GradingStatus = "audited" }
            ],
            LecturerAudit = new LecturerAudit { LecturerId = examiner.Id, AuditedScore = 6.5m, OriginalAiScore = 0m, OverrideReason = "Nghe trực tiếp audio sinh viên trả lời đúng ý chính" }
        };

        // 7: Master audio with failed submission replayed via DLQ (GradingJob.Status == pending) -> BOTH ShiftOverview & AuditEvidence must return HasNoAnswers=false
        var dlqStudent = new User { Email = "sv7@fpt.edu.vn", FullName = "Sinh vien 7", StudentCode = "SE181007", Role = UserRole.Student, IsActive = true };
        var dlqSub = new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", GradingStatus = "failed" };
        var dlqJob = new GradingJob { SubmissionId = dlqSub.Id, Status = "pending", AttemptCount = 1, NextAttemptAt = DateTime.UtcNow };
        var tDlqReplay = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = dlqStudent.Id,
            SeatNumber = 7,
            Status = ExamTicketStatus.AiGraded,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-65),
            AudioObjectKey = "official/7_SE181007.webm",
            Submissions = [dlqSub]
        };

        db.Users.AddRange(officer, proctor, examiner, dlqStudent);
        db.Users.AddRange(students);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.ExamQuestions.AddRange(q1, q2);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.AddRange(tNoAnswer, tPartial, tAbsent, tSuspended, tPendingStt, tAuditedPositive, tDlqReplay);
        db.GradingJobs.Add(dlqJob);
        await db.SaveChangesAsync();

        var overviewHandler = new GetShiftOverviewQueryHandler(db);
        var eoOverview = await overviewHandler.Handle(new GetShiftOverviewQuery(shift.Id, officer.Id, UserRole.ExaminationOfficer), default);
        eoOverview.IsSuccess.Should().BeTrue(eoOverview.Error);
        eoOverview.Value!.Summary.NoAnswerCount.Should().Be(1);
        eoOverview.Value.Students.Single(s => s.TicketId == tNoAnswer.Id).HasNoAnswers.Should().BeTrue();
        eoOverview.Value.Students.Single(s => s.TicketId == tNoAnswer.Id).AnsweredSubmissionCount.Should().Be(0);
        eoOverview.Value.Students.Single(s => s.TicketId == tPartial.Id).HasNoAnswers.Should().BeFalse();
        eoOverview.Value.Students.Single(s => s.TicketId == tPartial.Id).AnsweredSubmissionCount.Should().Be(1);
        eoOverview.Value.Students.Single(s => s.TicketId == tAbsent.Id).HasNoAnswers.Should().BeFalse();
        eoOverview.Value.Students.Single(s => s.TicketId == tSuspended.Id).HasNoAnswers.Should().BeFalse();
        eoOverview.Value.Students.Single(s => s.TicketId == tPendingStt.Id).HasNoAnswers.Should().BeFalse();
        eoOverview.Value.Students.Single(s => s.TicketId == tAuditedPositive.Id).HasNoAnswers.Should().BeFalse();
        eoOverview.Value.Students.Single(s => s.TicketId == tDlqReplay.Id).HasNoAnswers.Should().BeFalse();

        // Proctor must have NoAnswerCount & HasNoAnswers redacted
        var proctorOverview = await overviewHandler.Handle(new GetShiftOverviewQuery(shift.Id, proctor.Id, UserRole.Proctor), default);
        proctorOverview.IsSuccess.Should().BeTrue(proctorOverview.Error);
        proctorOverview.Value!.Summary.NoAnswerCount.Should().Be(0);
        proctorOverview.Value.Students.Should().OnlyContain(s => !s.HasNoAnswers && s.AnsweredSubmissionCount == 0);

        // Audit evidence also exposes HasNoAnswers & AnsweredSubmissionCount consistently (including DLQ replayed GradingJob)
        var evidenceHandler = new GetAuditEvidenceQueryHandler(db);
        var evidence = await evidenceHandler.Handle(new GetAuditEvidenceQuery(shift.Id, officer.Id), default);
        evidence.IsSuccess.Should().BeTrue(evidence.Error);
        evidence.Value!.Single(e => e.TicketId == tNoAnswer.Id).HasNoAnswers.Should().BeTrue();
        evidence.Value.Single(e => e.TicketId == tPartial.Id).AnsweredSubmissionCount.Should().Be(1);
        evidence.Value.Single(e => e.TicketId == tPartial.Id).HasNoAnswers.Should().BeFalse();
        evidence.Value.Single(e => e.TicketId == tDlqReplay.Id).HasNoAnswers.Should().BeFalse();
    }

    [Fact]
    public async Task GetStudentDashboard_PopulatesShiftStatus_SubmittedAt_AndHidesHasNoAnswersUntilPublished()
    {
        await using var db = CreateContext();
        var student = new User { Email = "sv-dash@fpt.edu.vn", FullName = "SV Dashboard", StudentCode = "SE182999", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWP391", Name = "Capstone", SemesterId = semester.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var q1 = new ExamQuestion { CourseId = course.Id, QuestionTypeId = qt.Id, Title = "Q1", Content = "Explain", BloomLevel = "Understand", Difficulty = "medium", IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWP391", ExamDate = new(2026, 12, 12) };

        var now = DateTime.UtcNow;
        var completedShift = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "P101", StartTime = now.AddMinutes(-30), EndTime = now.AddMinutes(30), Status = ExamShiftWindow.Completed };
        var publishedShift = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 2", RoomLab = "P102", StartTime = now.AddDays(-1), EndTime = now.AddDays(-1).AddHours(1), Status = ExamShiftWindow.Completed };
        var cancelledShift = new RealExamSessionShift { SessionId = session.Id, ShiftName = "Ca 3", RoomLab = "P103", StartTime = now.AddMinutes(-10), EndTime = now.AddMinutes(50), Status = ExamShiftWindow.Cancelled };

        var tSubmittedUnpublished = new StudentExamTicket
        {
            ShiftId = completedShift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Submitted,
            SubmittedAt = now.AddMinutes(-5),
            Submissions = [new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", GradingStatus = "pending" }]
        };
        var tPublishedNoAnswer = new StudentExamTicket
        {
            ShiftId = publishedShift.Id,
            StudentId = student.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            SubmittedAt = now.AddDays(-1).AddMinutes(40),
            GradesPublishedAt = now.AddHours(-2),
            Submissions = [new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" }]
        };
        var tCancelled = new StudentExamTicket
        {
            ShiftId = cancelledShift.Id,
            StudentId = student.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Scheduled
        };
        var dlqSub = new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "failed" };
        var dlqJob = new GradingJob { SubmissionId = dlqSub.Id, Status = "pending", AttemptCount = 1, NextAttemptAt = now };
        var tPublishedDlqReplay = new StudentExamTicket
        {
            ShiftId = publishedShift.Id,
            StudentId = student.Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            SubmittedAt = now.AddDays(-1).AddMinutes(45),
            GradesPublishedAt = now.AddHours(-2),
            AudioObjectKey = "official/4_SE182999.webm",
            Submissions = [dlqSub]
        };

        db.Users.Add(student);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.ExamQuestions.Add(q1);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.AddRange(completedShift, publishedShift, cancelledShift);
        db.StudentExamTickets.AddRange(tSubmittedUnpublished, tPublishedNoAnswer, tCancelled, tPublishedDlqReplay);
        db.GradingJobs.Add(dlqJob);
        await db.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(db).Handle(new GetStudentDashboardQuery(student.Id), default);
        result.IsSuccess.Should().BeTrue(result.Error);

        var dto1 = result.Value!.OfficialExamTickets.Single(x => x.TicketId == tSubmittedUnpublished.Id);
        dto1.ShiftStatus.Should().Be(ExamShiftWindow.Completed);
        dto1.SubmittedAt.Should().NotBeNull();
        dto1.IsGradesPublished.Should().BeFalse();
        dto1.HasNoAnswers.Should().BeFalse();

        var dto2 = result.Value.OfficialExamTickets.Single(x => x.TicketId == tPublishedNoAnswer.Id);
        dto2.ShiftStatus.Should().Be(ExamShiftWindow.Completed);
        dto2.IsGradesPublished.Should().BeTrue();
        dto2.HasNoAnswers.Should().BeTrue();

        var dto3 = result.Value.OfficialExamTickets.Single(x => x.TicketId == tCancelled.Id);
        dto3.ShiftStatus.Should().Be(ExamShiftWindow.Cancelled);
        dto3.SubmittedAt.Should().BeNull();
        dto3.HasNoAnswers.Should().BeFalse();

        var dto4 = result.Value.OfficialExamTickets.Single(x => x.TicketId == tPublishedDlqReplay.Id);
        dto4.IsGradesPublished.Should().BeTrue();
        dto4.HasNoAnswers.Should().BeFalse();
    }

    [Fact]
    public async Task CloseDueOfficialShifts_ClearsDirtyChangeTrackerOnFailure_AndContinuesClosingNextShift()
    {
        var dbName = Guid.NewGuid().ToString();
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(dbName)
            .Options;

        var nowUtc = new DateTime(2026, 12, 12, 12, 0, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(nowUtc);

        Guid faultedShiftId;
        Guid healthyShiftId;
        Guid healthyTicketId;

        await using (var seedDb = new OralExamDbContext(options))
        {
            var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
            var course = new Course { Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
            var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = new(2026, 12, 12), Status = "scheduled" };
            var s1 = new User { Email = "f1@fpt.edu.vn", FullName = "Fault SV", StudentCode = "SE185001", Role = UserRole.Student, IsActive = true };
            var s2 = new User { Email = "f2@fpt.edu.vn", FullName = "Healthy SV", StudentCode = "SE185002", Role = UserRole.Student, IsActive = true };

            var faultedShift = new RealExamSessionShift
            {
                SessionId = session.Id,
                ShiftName = "Ca Loi",
                RoomLab = "P101",
                StartTime = nowUtc.AddMinutes(-90),
                EndTime = nowUtc.AddMinutes(-30),
                Status = ExamShiftWindow.InProgress,
                IsExamPublished = true,
                MaxSeats = 24
            };
            var healthyShift = new RealExamSessionShift
            {
                SessionId = session.Id,
                ShiftName = "Ca Tot",
                RoomLab = "P102",
                StartTime = nowUtc.AddMinutes(-80),
                EndTime = nowUtc.AddMinutes(-20),
                Status = ExamShiftWindow.InProgress,
                IsExamPublished = true,
                MaxSeats = 24
            };
            var t1 = new StudentExamTicket { ShiftId = faultedShift.Id, StudentId = s1.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress, DeviceId = "BYOD-F1" };
            var t2 = new StudentExamTicket { ShiftId = healthyShift.Id, StudentId = s2.Id, SeatNumber = 1, Status = ExamTicketStatus.InProgress, DeviceId = "BYOD-H1" };

            faultedShiftId = faultedShift.Id;
            healthyShiftId = healthyShift.Id;
            healthyTicketId = t2.Id;

            seedDb.Semesters.Add(semester);
            seedDb.Courses.Add(course);
            seedDb.OfficialExamSessions.Add(session);
            seedDb.Users.AddRange(s1, s2);
            seedDb.RealExamSessionShifts.AddRange(faultedShift, healthyShift);
            seedDb.StudentExamTickets.AddRange(t1, t2);
            await seedDb.SaveChangesAsync();
        }

        await using var faultDb = new FaultInjectingShiftDbContext(options, faultedShiftId);
        var handler = new CloseDueOfficialShiftsCommandHandler(faultDb, clock);
        var closedCount = await handler.Handle(new CloseDueOfficialShiftsCommand(), default);

        closedCount.Should().Be(1);

        await using var verifyDb = new OralExamDbContext(options);
        (await verifyDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == faultedShiftId))
            .Status.Should().Be(ExamShiftWindow.InProgress);
        (await verifyDb.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == healthyShiftId))
            .Status.Should().Be(ExamShiftWindow.Completed);
        (await verifyDb.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == healthyTicketId))
            .Status.Should().Be(ExamTicketStatus.Submitted);
    }

    [Fact]
    public async Task ExportShiftExcel_And_CertificateRows_LabelNoAnswerTicket_WithoutOverwritingAbsentOrCustomReason_OrChangingHash()
    {
        await using var db = CreateContext();
        var now = new DateTime(2026, 12, 12, 14, 0, 0, DateTimeKind.Utc);

        var officer = new User { Email = "eo-report@fpt.edu.vn", FullName = "EO Report", Role = UserRole.ExaminationOfficer, IsActive = true };
        var examiner = new User { Email = "ex-report@fpt.edu.vn", FullName = "Examiner Report", Role = UserRole.Lecturer, IsActive = true };
        var sNoAnswer = new User { Email = "r1@fpt.edu.vn", FullName = "SV Khong Lam", StudentCode = "SE190101", Role = UserRole.Student, IsActive = true };
        var sAbsent = new User { Email = "r2@fpt.edu.vn", FullName = "SV Vang", StudentCode = "SE190102", Role = UserRole.Student, IsActive = true };
        var sAnsweredWrong = new User { Email = "r3@fpt.edu.vn", FullName = "SV Tra Loi Sai", StudentCode = "SE190103", Role = UserRole.Student, IsActive = true };
        var sDlqPending = new User { Email = "r4@fpt.edu.vn", FullName = "SV Dang Replay DLQ", StudentCode = "SE190104", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
        var qt = new CourseQuestionType { CourseId = course.Id, Code = "ORAL", Name = "Vấn đáp", ArchetypeCode = QuestionArchetype.OralStandard, IsActive = true };
        var q1 = new ExamQuestion { CourseId = course.Id, QuestionTypeId = qt.Id, Title = "Q1", Content = "Explain", BloomLevel = "Understand", Difficulty = "medium", IsActive = true };
        var session = new OfficialExamSession { CourseId = course.Id, SemesterId = semester.Id, Title = "FE SWD392", ExamDate = new(2026, 12, 12), Status = "completed" };
        var shift = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca Export 1",
            RoomLab = "P301",
            StartTime = now.AddHours(-2),
            EndTime = now.AddHours(-1),
            Status = ExamShiftWindow.Completed,
            IsExamPublished = true,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24
        };

        var tNoAnswer = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = sNoAnswer.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            SubmittedAt = now.AddMinutes(-65),
            GradesPublishedAt = now.AddMinutes(-10),
            Submissions = [new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" }]
        };
        var tAbsent = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = sAbsent.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Locked,
            IsLocked = true,
            GradesPublishedAt = now.AddMinutes(-10),
            LecturerAudit = new LecturerAudit { LecturerId = examiner.Id, AuditedScore = 0m, OriginalAiScore = 0m, OverrideReason = "[ABSENT] Vắng thi" }
        };
        var tAnsweredWrong = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = sAnsweredWrong.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            SubmittedAt = now.AddMinutes(-65),
            GradesPublishedAt = now.AddMinutes(-10),
            Submissions = [new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "Trả lời lạc đề hoàn toàn.", AiScore = 0m, FinalScore = 0m, GradingStatus = "ai_graded" }]
        };
        var dlqSub = new ExamQuestionSubmission { ExamQuestionId = q1.Id, TranscriptWhisper = "", AiScore = 0m, FinalScore = 0m, GradingStatus = "failed" };
        var dlqJob = new GradingJob { SubmissionId = dlqSub.Id, Status = "pending", AttemptCount = 1, NextAttemptAt = now };
        var tDlqPending = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = sDlqPending.Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            SubmittedAt = now.AddMinutes(-65),
            GradesPublishedAt = now.AddMinutes(-10),
            AudioObjectKey = "official/4_SE190104.webm",
            Submissions = [dlqSub]
        };

        db.Users.AddRange(officer, examiner, sNoAnswer, sAbsent, sAnsweredWrong, sDlqPending);
        db.Semesters.Add(semester);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qt);
        db.ExamQuestions.Add(q1);
        db.OfficialExamSessions.Add(session);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.AddRange(tNoAnswer, tAbsent, tAnsweredWrong, tDlqPending);
        db.GradingJobs.Add(dlqJob);
        await db.SaveChangesAsync();

        var exporter = new CapturingReportExporter();
        var result = await new ExportShiftExcelQueryHandler(db, exporter).Handle(
            new ExportShiftExcelQuery(shift.Id, officer.Id), default);

        result.IsSuccess.Should().BeTrue(result.Error);
        exporter.CapturedExcelReport.Should().NotBeNull();
        var rows = exporter.CapturedExcelReport!.Rows;
        rows.Should().HaveCount(4);

        rows.Single(r => r.StudentCode == "SE190101").OverrideReason.Should().Be("Không làm câu nào (0.00đ)");
        rows.Single(r => r.StudentCode == "SE190102").OverrideReason.Should().Be("[ABSENT] Vắng thi");
        rows.Single(r => r.StudentCode == "SE190103").OverrideReason.Should().BeNull();
        rows.Single(r => r.StudentCode == "SE190104").OverrideReason.Should().BeNull();

        // Deterministic certificate hash must NOT depend on display OverrideReason
        var rowsWithBlankReason = rows.Select(r => new ShiftGradeRowDto
        {
            Index = r.Index,
            SeatNumber = r.SeatNumber,
            StudentCode = r.StudentCode,
            FullName = r.FullName,
            Email = r.Email,
            AiScore = r.AiScore,
            FinalScore = r.FinalScore,
            TicketStatus = r.TicketStatus,
            IsLocked = r.IsLocked,
            OverrideReason = null,
            AudioHashSha256 = r.AudioHashSha256
        }).ToList();
        ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, rows)
            .Should().Be(ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, rowsWithBlankReason));
    }
}
