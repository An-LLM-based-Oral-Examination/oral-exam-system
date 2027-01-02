using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class M1ShiftCloseReceiptTests
{
    private static readonly DateTime End = new(2026, 12, 30, 10, 0, 0, DateTimeKind.Utc);
    private sealed class Clock(int seconds) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(End.AddSeconds(seconds));
    }

    [Theory]
    [InlineData("FORCE_ZERO", true, true, false)]
    [InlineData("CONFIRM_NO_DATA", true, true, false)]
    [InlineData("CONFIRM_NO_DATA", false, false, false)]
    [InlineData("CONFIRM_NO_DATA", true, false, true)]
    [InlineData("GRADE_AS_IS", false, false, false)]
    [InlineData("GRADE_AS_IS", false, true, true)]
    public async Task Eo07_VerifiesDecisionAgainstEvidence(string decision, bool confirmed, bool writing, bool allowed)
    {
        await using var db = NewDb();
        var (ticket, answer, officer) = Seed(db);
        answer.WrittenAnswerText = writing ? "Valid essay" : null;
        db.AuditLogs.Add(new AuditLog { Id = Guid.NewGuid(), EntityName = "student_exam_tickets", EntityId = ticket.Id,
            Action = "RECONCILIATION_05A_REQUIRED", CreatedAt = End });
        await db.SaveChangesAsync();
        var handler = new ResolveTicketReconciliationCommandHandler(db, new Clock(123));
        var command = new ResolveTicketReconciliationCommand(ticket.Id, officer.Id, officer.Role, decision,
            decision == "GRADE_AS_IS" ? "" : "Đã kiểm tra khả năng khôi phục.", confirmed);
        var result = await handler.Handle(command, default);
        Assert.Equal(allowed, result.IsSuccess);
        if (allowed) Assert.False((await handler.Handle(command, default)).IsSuccess);
        else Assert.Null(ticket.LecturerAudit);
        if (allowed && !writing) Assert.Equal(0m, ticket.LecturerAudit!.AuditedScore);
    }

    [Fact]
    public async Task Eo07_RetriesFailedEssayWithoutZeroingOrDuplicatingJob()
    {
        await using var db = NewDb();
        var (ticket, answer, officer) = Seed(db);
        answer.WrittenAnswerText = "Valid essay";
        answer.GradingStatus = "failed";
        db.GradingJobs.Add(new GradingJob { SubmissionId = answer.Id, Status = "failed", AttemptCount = 3 });
        db.AuditLogs.Add(new AuditLog { Id = Guid.NewGuid(), EntityName = "student_exam_tickets",
            EntityId = ticket.Id, Action = "RECONCILIATION_05A_REQUIRED", CreatedAt = End });
        await db.SaveChangesAsync();
        var result = await new ResolveTicketReconciliationCommandHandler(db, new Clock(123))
            .Handle(new(ticket.Id, officer.Id, officer.Role, "GRADE_AS_IS", ""), default);
        Assert.True(result.IsSuccess, result.Error);
        var job = await db.GradingJobs.AsNoTracking().SingleAsync();
        Assert.Equal("pending", job.Status);
        Assert.Equal(0, job.AttemptCount);
        Assert.Null(answer.FinalScore);
    }
    [Theory]
    [InlineData("complete", 0)]
    [InlineData("pending", 1)]
    [InlineData("different", 1)]
    [InlineData("other", 1)]
    [InlineData("fault", 1)]
    public async Task Eo08_OnlyVerifiedCompleteDeliveryResolvesOnce(string scenario, int remaining)
    {
        await using var db = NewDb();
        var (ticket, answer, officer) = Seed(db);
        ticket.Shift.Status = ExamShiftWindow.Completed;
        ticket.PendingAnswerCount = scenario == "pending" ? 1 : 0;
        answer.WrittenAnswerText = "Final essay";
        answer.GradingStatus = "pending";
        var delivery = new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = ticket.Id,
            QuestionId = answer.ExamQuestionId, Kind = "SYNC_TIMEOUT", Status = "RESOLVED",
            CaptureId = RecoveryGate.WritingHash(scenario == "different" ? "Old essay" : "Final essay"), ConsumedAt = End };
        db.ExamRecoveryIncidents.Add(delivery);
        if (scenario == "other")
            db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident { Id = Guid.NewGuid(), TicketId = ticket.Id,
                Kind = "STORAGE_ERROR", Status = "OPEN" });
        db.AuditLogs.Add(new AuditLog { EntityName = "exam_recovery_incidents", EntityId = delivery.Id,
            Action = PostShiftDelivery.Proof, CreatedAt = End });
        var requiredId = Guid.NewGuid();
        db.AuditLogs.Add(new AuditLog { Id = requiredId, EntityName = "student_exam_tickets", EntityId = ticket.Id,
            Action = "RECONCILIATION_05A_REQUIRED", CreatedAt = End, UserId = officer.Id,
            NewValues = System.Text.Json.JsonSerializer.Serialize(new { trigger = scenario == "fault" ? "TIME_TRUNCATED_BY_SHIFT_END" : "MISSING_EVIDENCE" }) });
        await db.SaveChangesAsync();
        for (int i = 0; i < 2; i++)
            await PostShiftDelivery.CompleteAsync(db, ticket, End.AddMinutes(5), default);
        var resolved = await db.AuditLogs.Where(a => a.Action == "RECONCILIATION_05A_RESOLVED").ToListAsync();
        Assert.Equal(1 - remaining, resolved.Count);
        if (remaining == 0) Assert.Contains(requiredId.ToString(), resolved.Single().NewValues);
        Assert.False(ticket.IsLocked);
    }

    private static OralExamDbContext NewDb() => new(new DbContextOptionsBuilder<OralExamDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static (StudentExamTicket Ticket, ExamQuestionSubmission Answer, User Officer) Seed(OralExamDbContext db)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = "eo@example.org", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = Guid.NewGuid(), Name = "M1", StructureKind = ExamStructureKind.Official, Version = 1 };
        var session = new OfficialExamSession { SemesterId = Guid.NewGuid(), Id = Guid.NewGuid(), CourseId = structure.CourseId, Title = "M1", CreatedBy = officer.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "M1", RoomLab = "Lab", StartTime = End.AddHours(-1), EndTime = End, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = structure.CourseId, Title = "Q1", Content = "Prompt" };
        var set = new ExamSet { Id = Guid.NewGuid(), CourseId = structure.CourseId, StructureId = structure.Id, SetCode = "SET-M1" };
        var placement = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = set.Id, ExamQuestionId = question.Id, OrderIndex = 1 };
        var sessionSet = new OfficialExamSessionSet { SemesterId = session.SemesterId, HandedOverBy = officer.Id, Id = Guid.NewGuid(), SessionId = session.Id, ExamSetId = set.Id, StructureId = structure.Id, CourseId = structure.CourseId };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(), StudentId = Guid.NewGuid(), ShiftId = shift.Id, SessionSetId = sessionSet.Id,
            Status = ExamTicketStatus.Submitted, ExamStartedAt = shift.StartTime, SubmittedAt = End
        };
        var answer = new ExamQuestionSubmission { Id = Guid.NewGuid(), TicketId = ticket.Id, ExamQuestionId = question.Id, SubmittedAt = End.AddMinutes(-1) };
        db.AddRange(officer, structure, session, shift, question, set, placement, sessionSet, ticket, answer);
        return (ticket, answer, officer);
    }

    [Theory]
    [InlineData(true, "RECEIVED")]
    [InlineData(false, "MISSING_EVIDENCE")]
    public async Task GradingFailureDoesNotInvalidateVerifiedAudio(bool verified, string expected)
    {
        await using var db = NewDb();
        var (ticket, answer, _) = Seed(db);
        answer.GradingStatus = "failed";
        answer.RoleplayResponseMode = "AUDIO_ONLY";
        answer.AudioObjectKey = "student.webm";
        answer.AudioHashSha256 = new string('a', 64);
        answer.AudioVerifiedAt = verified ? End : null;
        await db.SaveChangesAsync();
        Assert.Equal(1, await new CloseDueOfficialShiftsCommandHandler(db, new Clock(121)).Handle(new(), default));
        var status = await new GetOfficialExamSubmissionStatusQueryHandler(db).Handle(new(ticket.StudentId, ticket.Id), default);
        Assert.Equal(expected, Assert.Single(status.Value!.RequiredAnswers!).State);
        Assert.Equal(!verified, await db.AuditLogs.AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityId == ticket.Id));
    }

    [Fact]
    public async Task ShiftCloseDoesNotConsumeUndeliveredEssayOrIssueReceiptForOldText()
    {
        await using var db = NewDb();
        var (ticket, answer, officer) = Seed(db);
        answer.WrittenAnswerText = "server fallback";
        answer.RecordingCount = 0;
        var incident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = ticket.Id, QuestionId = answer.ExamQuestionId,
            Kind = "UPLOAD_PENDING", CaptureId = RecoveryGate.WritingHash("new sealed text"),
            DetectedAt = End.AddMinutes(-1), ReportedAt = End
        };
        db.ExamRecoveryIncidents.Add(incident);
        await db.SaveChangesAsync();
        Assert.Equal(1, await new CloseDueOfficialShiftsCommandHandler(db, new Clock(121)).Handle(new(), default));
        Assert.Equal("RESOLVED", incident.Status);
        Assert.Null(incident.ConsumedAt);
        var status = await new GetOfficialExamSubmissionStatusQueryHandler(db).Handle(new(ticket.StudentId, ticket.Id), default);
        Assert.Equal("MISSING_EVIDENCE", Assert.Single(status.Value!.RequiredAnswers!).State);
        Assert.Equal("server fallback", answer.WrittenAnswerText);
        var result = await new ResolveTicketReconciliationCommandHandler(db, new Clock(122)).Handle(
            new(ticket.Id, officer.Id, officer.Role, "GRADE_AS_IS", "Use available server evidence"), default);
        Assert.True(result.IsSuccess, result.Error);
        Assert.NotNull(incident.ConsumedAt);
    }

    [Theory]
    [InlineData(120, false)]
    [InlineData(121, true)]
    public async Task ReconciliationWaitsUntilSealedDeliveryWindowHasElapsed(int seconds, bool allowed)
    {
        await using var db = NewDb();
        var (ticket, answer, officer) = Seed(db);
        ticket.Status = ExamTicketStatus.InProgress;
        ticket.SubmittedAt = null;
        answer.WrittenAnswerText = "essay";
        answer.RecordingCount = 0;
        db.AuditLogs.Add(new AuditLog { Id = Guid.NewGuid(), EntityName = "student_exam_tickets", EntityId = ticket.Id, Action = "RECONCILIATION_05A_REQUIRED", CreatedAt = End });
        await db.SaveChangesAsync();
        var result = await new ResolveTicketReconciliationCommandHandler(db, new Clock(seconds)).Handle(
            new(ticket.Id, officer.Id, officer.Role, "GRADE_AS_IS", "Use available server evidence"), default);
        Assert.Equal(allowed, result.IsSuccess);
        if (!allowed) Assert.Contains("SHIFT_STILL_ACTIVE_FOR_RECONCILIATION", result.Error);
    }

    [Fact]
    public async Task ForceZeroRejectsTicketWhenLecturerAuditIsAlreadyLocked()
    {
        await using var db = NewDb();
        var (ticket, answer, _) = Seed(db);
        var courseId = db.ExamStructures.Local.Single().CourseId;
        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "dh@example.org",
            FullName = "DH",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var course = new Course
        {
            Id = courseId,
            Code = "PEN401",
            Name = "English",
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        answer.WrittenAnswerText = "Submitted text";
        var lockedAudit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            LecturerId = deptHead.Id,
            OriginalAiScore = 7m,
            AuditedScore = 7m,
            OverrideReason = "Locked audit",
            IsLocked = true,
            AuditedAt = End
        };
        db.AddRange(
            deptHead,
            course,
            lockedAudit,
            new AuditLog
            {
                Id = Guid.NewGuid(),
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                Action = "RECONCILIATION_05A_REQUIRED",
                CreatedAt = End
            });
        await db.SaveChangesAsync();

        var result = await new ResolveTicketReconciliationCommandHandler(db, new Clock(125)).Handle(
            new(ticket.Id, deptHead.Id, deptHead.Role, "FORCE_ZERO", "Biên bản đã khóa sổ không được ghi đè."),
            default);

        Assert.False(result.IsSuccess);
        Assert.Contains("TICKET_LOCKED", result.Error);
        Assert.True((await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.Id == lockedAudit.Id)).IsLocked);
        Assert.Equal(7m, (await db.LecturerAudits.AsNoTracking().SingleAsync(a => a.Id == lockedAudit.Id)).AuditedScore);
    }

    [Fact]
    public async Task GradeAsIsDoesNotPromoteSubmittedTicketWhenNoScoreTargetSubmissionsExist()
    {
        await using var db = NewDb();
        var (ticket, answer, _) = Seed(db);
        var courseId = db.ExamStructures.Local.Single().CourseId;
        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "dh2@example.org",
            FullName = "DH2",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var course = new Course
        {
            Id = courseId,
            Code = "PEN402",
            Name = "English 2",
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        // Timed roleplay follow-up turn only (not a score target because IsFollowUp && RoleplayResponseMode != null)
        answer.IsFollowUp = true;
        answer.RoleplayResponseMode = "AUDIO_ONLY";
        answer.ParentSubmissionId = Guid.NewGuid();
        answer.FollowUpIndex = 1;
        answer.FollowUpPrompt = "Can you elaborate?";
        answer.WrittenAnswerText = "Follow-up response";
        answer.GradingStatus = "ai_graded";
        answer.AiScore = 6m;
        db.AddRange(
            deptHead,
            course,
            new AuditLog
            {
                Id = Guid.NewGuid(),
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                Action = "RECONCILIATION_05A_REQUIRED",
                CreatedAt = End
            });
        await db.SaveChangesAsync();

        var result = await new ResolveTicketReconciliationCommandHandler(db, new Clock(125)).Handle(
            new(ticket.Id, deptHead.Id, deptHead.Role, "GRADE_AS_IS", "Giải tỏa cờ đối soát chờ chấm câu chính."),
            default);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(ExamTicketStatus.Submitted, (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id)).Status);
    }

    [Fact]
    public async Task GetShiftOverviewHydratesReconciliationMetadataForDepartmentHead()
    {
        await using var db = NewDb();
        var (ticket, answer, _) = Seed(db);
        var courseId = db.ExamStructures.Local.Single().CourseId;
        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "dh-overview@example.org",
            FullName = "Trưởng Bộ Môn",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var student = new User
        {
            Id = ticket.StudentId,
            Email = "sv05a@example.org",
            StudentCode = "SE180999",
            FullName = "Lê Văn B",
            Role = UserRole.Student,
            IsActive = true
        };
        var session = db.OfficialExamSessions.Local.Single();
        var semester = new Semester
        {
            Id = session.SemesterId,
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(End.AddMonths(-2)),
            EndDate = DateOnly.FromDateTime(End.AddMonths(1))
        };
        var course = new Course
        {
            Id = courseId,
            SemesterId = semester.Id,
            Code = "PEN401",
            Name = "English",
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        answer.WrittenAnswerText = "Submitted essay";
        answer.GradingStatus = "ai_graded";
        answer.AiScore = 7.5m;
        db.AddRange(
            semester,
            deptHead,
            student,
            course,
            new AuditLog
            {
                Id = Guid.NewGuid(),
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                Action = "RECONCILIATION_05A_REQUIRED",
                NewValues = System.Text.Json.JsonSerializer.Serialize(new { trigger = "DEAD_DEVICE_SWITCH" }),
                CreatedAt = End
            });
        await db.SaveChangesAsync();

        var overview = await new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(db)
            .Handle(new(ticket.ShiftId, deptHead.Id, deptHead.Role), default);

        Assert.True(overview.IsSuccess, overview.Error);
        var row = Assert.Single(overview.Value!.Students);
        Assert.True(row.HasPending05AReconciliation);
        Assert.NotNull(row.Reconciliation);
        Assert.Equal("Đổi máy khi chưa đồng bộ", row.Reconciliation!.Cause);
        Assert.Equal(1, row.Reconciliation.Received);
        Assert.Equal(0, row.Reconciliation.Missing);
        Assert.Null(row.Reconciliation.Decision);
    }
}
