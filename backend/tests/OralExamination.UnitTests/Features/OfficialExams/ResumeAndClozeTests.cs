using System;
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
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;
using OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Commands.SealOfficialExamAudio;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public partial class ResumeAndClozeTests
{
    [Fact]
    public async Task PendingUpload_ProctorVerifiesThenOfficerApprovesExactTurnsAndRejectsFailedRetry()
    {
        await using var db = CreateDb();
        var start = DateTime.UtcNow;
        var seed = await SeedSessionTicketAsync(db, start, start.AddHours(1), start.AddMinutes(45));
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5)));
        var handler = new RecoveryHandler(db, clock);
        var hash = RecoveryGate.WritingHash("turn 1");
        var first = new IncidentReport(Guid.NewGuid(), "UPLOAD_PENDING", clock.GetUtcNow().AddSeconds(-120),
            seed.Question.Id, seed.Item.Id, hash);
        var second = first with { Id = Guid.NewGuid(), FollowUpIndex = 1, CaptureId = RecoveryGate.WritingHash("turn 2") };
        Task<Result<object>> Report(IncidentReport input) => handler.Handle(new RecoveryRequest(seed.Student.Id,
            seed.Ticket.Id, new SyncReport(2, input), DeviceId: seed.DeviceId, SessionToken: seed.Token), default);
        Task<Result<object>> Act(Guid actor, string action, string note = "Verified at seat") =>
            handler.Handle(new RecoveryRequest(actor, first.Id, Decision: new(action, note)), default);

        (await Report(first with { DetectedAt = clock.GetUtcNow().AddSeconds(-119) })).Error.Should().Be("RETRY_WINDOW_ACTIVE");
        (await Report(first)).IsSuccess.Should().BeTrue();
        (await Report(first with { Id = Guid.NewGuid() })).IsSuccess.Should().BeTrue();
        (await Report(second)).IsSuccess.Should().BeTrue();
        db.ExamRecoveryIncidents.Should().HaveCount(2);
        (await Report(first with { Id = Guid.NewGuid(), CaptureId = second.CaptureId })).Error.Should().Be("INCIDENT_CONFLICT");
        (await Act(seed.Officer.Id, "ALLOW_LATE")).IsSuccess.Should().BeFalse();
        (await Act(seed.Proctor.Id, "FORWARD", "  ")).Error.Should().Be("REASON_REQUIRED");
        (await Act(seed.Proctor.Id, "FORWARD")).IsSuccess.Should().BeTrue();
        (await Act(seed.Proctor.Id, "ALLOW_LATE")).Error.Should().Be("FORBIDDEN");
        (await Act(seed.Officer.Id, "ALLOW_LATE")).IsSuccess.Should().BeTrue();
        db.ExamRecoveryIncidents.Should().OnlyContain(i => i.Status == "LATE_ALLOWED" && i.ConsumedAt == null);
        (await RecoveryGate.Approval(db, seed.Ticket.Id, seed.Question.Id, seed.Item.Id, second.CaptureId, default)).Should().BeNull();
        var permit = await RecoveryGate.Approval(db, seed.Ticket.Id, seed.Question.Id, seed.Item.Id, second.CaptureId, default, 1);
        permit.Should().NotBeNull();
        RecoveryGate.Consume(permit, clock.GetUtcNow().UtcDateTime);
        await db.SaveChangesAsync();
        (await Report(first with { EvidenceCode = "UPLOAD_REJECTED" })).IsSuccess.Should().BeTrue();
        (await Act(seed.Officer.Id, "REJECT", " ")).Error.Should().Be("REASON_REQUIRED");
        (await Act(seed.Officer.Id, "REJECT")).IsSuccess.Should().BeTrue();
        (await Act(seed.Officer.Id, "ALLOW_LATE")).IsSuccess.Should().BeFalse();
        (await RecoveryGate.Approval(db, seed.Ticket.Id, seed.Question.Id, seed.Item.Id, hash, default)).Should().BeNull();
        permit!.Status.Should().Be("RESOLVED");
        seed.Ticket.CompensatedSeconds.Should().Be(0);
    }

    [Fact]
    public async Task InvalidRecording_IsNotAnUploadPermit_AndClosedReportIsIdempotent()
    {
        await using var db = CreateDb();
        var start = DateTime.UtcNow;
        var seed = await SeedSessionTicketAsync(db, start, start.AddHours(1), start.AddMinutes(45));
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5)));
        var handler = new RecoveryHandler(db, clock);
        var incident = new IncidentReport(Guid.NewGuid(), "NO_VALID_RECORDING", clock.GetUtcNow(),
            seed.Question.Id, seed.Item.Id, "turn-0");
        var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0, incident),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, incident.Id, Decision: new("FORWARD", "Checked")), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, incident.Id, Decision: new("ALLOW_LATE", "Checked")), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, incident.Id, Decision: new("RESOLVE", "No valid take")), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        db.ExamRecoveryIncidents.Single().Status.Should().Be("RESOLVED");
    }

    [Theory]
    [InlineData("HOLD")]
    [InlineData("RESUME_READY")]
    [InlineData("BLOCKED")]
    public void PendingOrDeniedCannotSubmit(string state)
    {
        var ticket = new StudentExamTicket { ResumeState = state };
        Assert.Equal("CONFLICT: SESSION_RESUME_REQUIRED",
            OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, null, null, false));
    }

    [Fact]
    public void SealedRetryCannotAccessExam()
    {
        var ticket = new StudentExamTicket { ResumeState = "SYNC_ONLY" };
        Assert.Equal("CONFLICT: SESSION_SYNC_ONLY",
            OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, null, null, false, requiresExamAccess: true));
    }

    [Fact]
    public void CompensatedDeadlineIsPerTicketEvenWithoutNavigationProperty()
    {
        var shift = new RealExamSessionShift { EndTime = DateTime.UtcNow };
        var deadline = shift.EndTime.AddMinutes(4);
        var ticket = new StudentExamTicket { ExamDeadlineUtc = deadline, CompensatedSeconds = 240 };
        Assert.Equal(deadline, ExamShiftWindow.EndFor(ticket, shift));
        Assert.Equal(shift.EndTime, ExamShiftWindow.EndFor(new StudentExamTicket(), shift));
    }

    [Theory]
    [InlineData("Learn [1:cus____].\n\nShow [2:re_____].", true)]
    [InlineData("Learn [1:cus____]. Show [2:re_____].", false)]
    [InlineData("Learn [1:cus____].\n\nShow [1:re_____].", false)]
    [InlineData("Learn [1:cut____].\n\nShow [2:re_____].", false)]
    [InlineData("Learn [1:customs].\n\nShow [2:re_____].", false)]
    public void ClozeMatchesPassagesAndHints(string content, bool valid)
    {
        var slot = new ExamStructureSlot {
            ItemGroupsJson = SlotPresentationRules.Serialize(new[] { new ItemGroupRule("CLOZE", "Words", 2, 1, 2) })
        };
        var items = new[] { "customs", "respect" }.Select((word, index) =>
            new ExamQuestionItem { OrderIndex = index + 1, PromptText = word, ExpectedAnswer = word });
        Assert.Equal(valid, SlotPresentationRules.CheckQuestion(slot, null, items, content) == null);
    }

    private sealed class MutableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
        public void Set(DateTimeOffset value) => now = value;
        public void Advance(TimeSpan delta) => now = now.Add(delta);
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"resume-cloze-{Guid.NewGuid():N}")
            .Options);

    private static async Task<(User Officer, User Proctor, User Examiner, User Student, OfficialExamSession Session, RealExamSessionShift Shift, StudentExamTicket Ticket, ExamSet ExamSet, ExamQuestion Question, ExamQuestionItem Item, string DeviceId, string Token)>
        SeedSessionTicketAsync(
            OralExamDbContext db,
            DateTime startUtc,
            DateTime endUtc,
            DateTime examDeadlineUtc,
            string? resumeState = "ACTIVE",
            string roomLab = "Lab 301",
            Action<ExamStructureSection>? configureSections = null)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Sinh viên", StudentCode = "SE180099", Role = UserRole.Student, IsActive = true };
        var sem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(startUtc.AddDays(-10)), EndDate = DateOnly.FromDateTime(endUtc.AddDays(30)), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = sem.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, DisplayOrder = 1, IsActive = true, CreatedBy = officer.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = officer.Id, Name = "Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, Difficulty = "medium", MaxPoints = 10m };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = rubric.Id, Rubric = rubric, Title = "Q1", Content = "Content", SampleAnswer = new string('A', 60), Difficulty = "medium", BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, SubmittedBy = examiner.Id, IsActive = true };
        var item = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "Sub 1", ExpectedAnswer = "Ans 1", InternalWeight = 1m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-1", Status = ExamSetStatus.Official, IsActive = true };
        var setQuestion = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = sem.Id, Title = "Kỳ thi", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", ExamStructureId = structure.Id, CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = sem.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = officer.Id, HandedOverAt = startUtc.AddDays(-1) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = roomLab, MaxSeats = 24, StartTime = startUtc, EndTime = endUtc, OriginalStartTime = startUtc, OriginalEndTime = endUtc, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true };
        const string deviceId = "BYOD-RESUME-TEST-0001";
        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            ResumeState = resumeState,
            DeviceId = deviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token),
            ExamStartedAt = startUtc,
            ExamDeadlineUtc = examDeadlineUtc,
            LastSyncAt = startUtc
        };

        db.Users.AddRange(officer, proctor, examiner, student);
        db.Semesters.Add(sem);
        db.Courses.Add(course);
        db.CourseQuestionTypes.Add(qType);
        db.ExamStructures.Add(structure);
        db.ExamStructureSections.Add(section);
        db.ExamStructureSlots.Add(slot);
        configureSections?.Invoke(section);
        db.Rubrics.Add(rubric);
        db.ExamQuestions.Add(question);
        db.ExamQuestionItems.Add(item);
        db.ExamSets.Add(examSet);
        db.ExamSetQuestions.Add(setQuestion);
        db.OfficialExamSessions.Add(session);
        db.OfficialExamSessionSets.Add(sessionSet);
        db.RealExamSessionShifts.Add(shift);
        db.StudentExamTickets.Add(ticket);
        await db.SaveChangesAsync();

        return (officer, proctor, examiner, student, session, shift, ticket, examSet, question, item, deviceId, token);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void SlotPresentationRules_ReadGroupsAndReadRoleplay_ReturnNullForNullOrWhitespace(string? json)
    {
        SlotPresentationRules.ReadGroups(json).Should().BeNull();
        SlotPresentationRules.ReadRoleplay(json).Should().BeNull();
    }

    [Fact]
    public async Task SessionRecovery_OpenSession_PreservesValidEvidenceEvenAfterDelayedReporting()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var seed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "HOLD");

        // Ghi âm gián đoạn sau lần đồng bộ gần nhất, máy báo lại sau chín phút.
        var now = startUtc.AddMinutes(15);
        seed.Ticket.LastSyncAt = startUtc.AddMinutes(5);
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        var staleCaptureReport = new IncidentReport(
            Guid.NewGuid(),
            "SESSION_INTERRUPTED",
            new DateTimeOffset(startUtc.AddMinutes(6), TimeSpan.Zero),
            seed.Question.Id,
            seed.Item.Id,
            "cap-stale");
        var res1 = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0, staleCaptureReport),
                DeviceId: seed.DeviceId, SessionToken: seed.Token),
            CancellationToken.None);
        res1.IsSuccess.Should().BeTrue(res1.Error);
        var inc1 = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == staleCaptureReport.Id);
        inc1.DetectedAt.Should().Be(startUtc.AddMinutes(6));

        // Thời điểm ghi âm gần đây cũng được giữ nguyên.
        var inc2Id = Guid.NewGuid();
        var validDetectedAt = now.AddSeconds(-20);
        var seed2 = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "HOLD");
        seed2.Ticket.LastSyncAt = startUtc.AddMinutes(5);
        await db.SaveChangesAsync();

        var validCaptureReport = new IncidentReport(
            inc2Id,
            "SESSION_INTERRUPTED",
            new DateTimeOffset(validDetectedAt, TimeSpan.Zero),
            seed2.Question.Id,
            seed2.Item.Id,
            "cap-valid");
        var res2 = await handler.Handle(
            new RecoveryRequest(seed2.Student.Id, seed2.Ticket.Id, new SyncReport(0, validCaptureReport),
                DeviceId: seed2.DeviceId, SessionToken: seed2.Token),
            CancellationToken.None);
        res2.IsSuccess.Should().BeTrue(res2.Error);
        var inc2 = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == inc2Id);
        inc2.DetectedAt.Should().Be(validDetectedAt);

        // Không có ghi âm, tạm dùng thời điểm báo lỗi trước khi giám thị chuyển yêu cầu.
        var seed3 = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "HOLD");
        seed3.Ticket.LastSyncAt = startUtc.AddMinutes(5);
        await db.SaveChangesAsync();
        var noCaptureReport = new IncidentReport(
            Guid.NewGuid(),
            "SESSION_INTERRUPTED",
            new DateTimeOffset(now.AddSeconds(-30), TimeSpan.Zero));
        var res3 = await handler.Handle(
            new RecoveryRequest(seed3.Student.Id, seed3.Ticket.Id, new SyncReport(0, noCaptureReport),
                DeviceId: seed3.DeviceId, SessionToken: seed3.Token),
            CancellationToken.None);
        res3.IsSuccess.Should().BeTrue(res3.Error);
        var inc3 = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == noCaptureReport.Id);
        inc3.DetectedAt.Should().Be(now);
    }

    [Theory]
    [InlineData("APPROVE_RESUME", null, "RESUME_READY")]
    [InlineData("DENY_RESUME", "  ", "BLOCKED")]
    [InlineData("DENY_RESUME", null, "BLOCKED")]
    public async Task SessionRecovery_OnlyOfficerCanDecide_RequiresNoteForDenialOnly(string action, string? note, string expectedState)
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, start, end, end, resumeState: "HOLD");
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(4)));
        var handler = new RecoveryHandler(db, clock);
        var id = Guid.NewGuid();
        var report = new IncidentReport(id, "SESSION_INTERRUPTED", clock.GetUtcNow());
        (await handler.Handle(new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0, report),
            DeviceId: seed.DeviceId, SessionToken: seed.Token), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new("FORWARD", note)), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new("FORWARD", "Mic")), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new(action, note)), default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new(action, new string('x', 501))), default)).IsSuccess.Should().BeFalse();
        if (action == "DENY_RESUME")
        {
            (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new(action, note)), default)).IsSuccess.Should().BeFalse();
            seed.Ticket.ResumeState.Should().Be("HOLD");
            note = "Confirmed violation";
        }
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new(action, note)), default)).IsSuccess.Should().BeTrue();
        seed.Ticket.ResumeState.Should().Be(expectedState);
        var incident = await db.ExamRecoveryIncidents.SingleAsync(x => x.Id == id);
        incident.Reason.Should().Be(note);
        incident.ResolvedBy.Should().Be(seed.Officer.Id);
        (await db.AuditLogs.CountAsync(l => l.EntityId == id && l.Action == action)).Should().Be(1);
    }

    [Theory]
    [InlineData("capture", 4, false)]
    [InlineData(null, 4, false)]
    [InlineData("before-sync-within-45s", 2, false)]
    [InlineData("before-sync-over-45s", 2, true)]
    [InlineData("future", 5, true)]
    public async Task SessionRecovery_DeviceCaptureAloneCannotGrantTime(
        string? captureId, int minute, bool expectInvalidCaptureTime)
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, start, end, end, resumeState: "HOLD");
        seed.Ticket.LastSyncAt = start.AddMinutes(3);
        await db.SaveChangesAsync();
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(4).AddSeconds(30)));
        var handler = new RecoveryHandler(db, clock);
        var id = Guid.NewGuid();
        var detectedOffset = captureId == "before-sync-within-45s"
            ? new DateTimeOffset(start.AddMinutes(3).AddSeconds(-30), TimeSpan.Zero)
            : new DateTimeOffset(start.AddMinutes(minute), TimeSpan.Zero);
        var signal = new IncidentReport(id, "SESSION_INTERRUPTED", detectedOffset,
            seed.Question.Id, seed.Item.Id, captureId, EvidenceCode: "APP_CRASH");
        var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0, signal),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(30)); // 09:05
        var forwardAt = clock.GetUtcNow().UtcDateTime;
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new("FORWARD", "Sự cố")), default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromMinutes(2)); // 09:07
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new("APPROVE_RESUME", "Đã xác minh")), default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromMinutes(3)); // 09:10
        var resume = report with { ResumeId = id, Report = new SyncReport(0) };
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromMinutes(1));
        (await handler.Handle(resume, default)).IsSuccess.Should().BeTrue();
        var incident = await db.ExamRecoveryIncidents.SingleAsync(x => x.Id == id);
        incident.CaptureId.Should().Be(captureId);
        incident.CompensationSeconds.Should().Be(0);
        seed.Ticket.CompensatedSeconds.Should().Be(0);
        seed.Ticket.ExamDeadlineUtc.Should().Be(end);
        (await db.AuditLogs.CountAsync(l => l.EntityId == id && l.EntityName == "ExamRecoveryCause" && l.Action == "UNKNOWN")).Should().Be(1);
        var hasInvalidCaptureAudit = await db.AuditLogs.AnyAsync(a => a.EntityId == id && a.Action == "INVALID_CAPTURE_TIME");
        hasInvalidCaptureAudit.Should().Be(expectInvalidCaptureTime);
        if (expectInvalidCaptureTime || captureId is null)
        {
            incident.DetectedAt.Should().Be(forwardAt);
        }
    }

    [Fact]
    public async Task SessionRecovery_CapsSingleAndCumulativeIncidentCompensationAt300Seconds_IndependentlyOfFollowUp()
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, start, end, end, resumeState: "HOLD");
        // Follow-up compensation (e.g. 90s) lives on ticket.CompensatedSeconds and must NOT consume the 300s incident cap.
        db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, start.AddMinutes(4)));
        seed.Ticket.CompensatedSeconds = 90;
        seed.Ticket.ExamDeadlineUtc = end.AddSeconds(90);
        seed.Ticket.LastSyncAt = start.AddMinutes(3);
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(4).AddSeconds(30)));
        var handler = new RecoveryHandler(db, clock);
        var id = Guid.NewGuid();
        var signal = new IncidentReport(id, "SESSION_INTERRUPTED", new DateTimeOffset(start.AddMinutes(4)),
            seed.Question.Id, seed.Item.Id, "capture-long");
        var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id, new SyncReport(0, signal),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(report, default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(30)); // 09:05
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, id, Decision: new("FORWARD", "Sự cố kéo dài")), default)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromMinutes(15)); // 09:20 (960s raw downtime -> must clamp to 300s)
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, id, Decision: new("APPROVE_RESUME", "Duyệt")), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(report with { ResumeId = id, Report = new SyncReport(0) }, default)).IsSuccess.Should().BeTrue();

        var incident = await db.ExamRecoveryIncidents.SingleAsync(x => x.Id == id);
        incident.CompensationSeconds.Should().Be(OfficialExamRules.MaxRecoveryCompensatedSeconds);
        seed.Ticket.CompensatedSeconds.Should().Be(90 + OfficialExamRules.MaxRecoveryCompensatedSeconds);
        seed.Ticket.ExamDeadlineUtc.Should().Be(end.AddSeconds(90 + OfficialExamRules.MaxRecoveryCompensatedSeconds));
    }

    [Fact]
    public async Task SessionRecovery_Resume_AccumulatesDowntime_NextShiftOverlapGuard_AllowsParallelRooms_AndClampsSectionSlots()
    {
        // Phần A: Trần bù tích lũy 300s trên các sự cố SESSION_INTERRUPTED trước và cập nhật hạn phần, bài.
        await using (var db = CreateDb())
        {
            var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
            var endUtc = startUtc.AddMinutes(30);
            var seed = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "ACTIVE");

            var secState = new TicketSectionState
            {
                Id = Guid.NewGuid(),
                TicketId = seed.Ticket.Id,
                SectionId = Guid.NewGuid(),
                SectionOrderIndex = 1,
                Status = TicketSectionStatus.InProgress,
                AllocatedSeconds = 1800,
                StartedAt = startUtc,
                DeadlineUtc = endUtc
            };
            var slotState = new TicketSlotState
            {
                Id = Guid.NewGuid(),
                TicketId = seed.Ticket.Id,
                SectionStateId = secState.Id,
                SlotId = Guid.NewGuid(),
                SlotOrderInSection = 1,
                Status = TicketSlotStatus.InProgress,
                AllocatedSeconds = 1800,
                StartedAt = startUtc,
                DeadlineUtc = endUtc
            };
            db.TicketSectionStates.Add(secState);
            db.TicketSlotStates.Add(slotState);
            db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = seed.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "RESUMED",
                DetectedAt = startUtc.AddMinutes(2),
                ReportedAt = startUtc.AddMinutes(2),
                ResolvedAt = startUtc.AddMinutes(5),
                ConsumedAt = startUtc.AddMinutes(6).AddSeconds(10),
                CompensationSeconds = 250
            });
            db.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, startUtc.AddMinutes(10)));
            seed.Ticket.CompensatedSeconds = 250;
            seed.Ticket.ExamDeadlineUtc = endUtc;
            seed.Ticket.LastSyncAt = startUtc.AddMinutes(10);
            seed.Ticket.ResumeState = "HOLD";
            await db.SaveChangesAsync();

            var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(10), TimeSpan.Zero));
            var handler = new RecoveryHandler(db, clock);
            var incId = Guid.NewGuid();
            var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
                DeviceId: seed.DeviceId, SessionToken: seed.Token);
            (await handler.Handle(report, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("FORWARD", "Mất điện")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            clock.Advance(TimeSpan.FromSeconds(100));
            (await handler.Handle(new RecoveryRequest(seed.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho thi tiếp")), CancellationToken.None)).IsSuccess.Should().BeTrue();

            var resumeRes = await handler.Handle(
                report with { ResumeId = incId, Report = new SyncReport(0) },
                CancellationToken.None);
            resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
            // Đã dùng 250s ở sự cố trước -> sự cố mới 100s bị kẹp còn 50s để chạm trần tích lũy 300s.
            seed.Ticket.CompensatedSeconds.Should().Be(OfficialExamRules.MaxRecoveryCompensatedSeconds);
            seed.Ticket.ExamDeadlineUtc.Should().Be(endUtc.AddSeconds(50));
            secState.DeadlineUtc.Should().Be(seed.Ticket.ExamDeadlineUtc);
            slotState.DeadlineUtc.Should().Be(secState.DeadlineUtc);
        }

        // Phần B: Kiểm chứng Next-Shift Overlap Guard với phòng song song cùng SessionId không chặn, còn phòng/cán bộ trùng thì chặn đúng theo 15p điểm danh + 2p gửi bài
        await using (var db2 = CreateDb())
        {
            var startUtc = new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc);
            var endUtc = startUtc.AddMinutes(30);
            var seed = await SeedSessionTicketAsync(db2, startUtc, endUtc, endUtc, resumeState: "HOLD", roomLab: "Lab 301");
            seed.Ticket.LastSyncAt = startUtc.AddMinutes(10);
            db2.AuditLogs.Add(RecoveryEvidenceFixture.Fault(seed.Ticket, startUtc.AddMinutes(10)));

            // Phòng song song khác RoomLab & khác Proctor/Examiner trong CÙNG SessionId không được chặn
            var otherProctor = new User { Id = Guid.NewGuid(), Email = "p2@fpt.edu.vn", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
            var otherExaminer = new User { Id = Guid.NewGuid(), Email = "e2@fpt.edu.vn", FullName = "E2", Role = UserRole.Lecturer, IsActive = true };
            db2.Users.AddRange(otherProctor, otherExaminer);
            db2.RealExamSessionShifts.Add(new RealExamSessionShift
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                ShiftName = "Ca sau phòng khác",
                RoomLab = "Lab 399",
                MaxSeats = 24,
                StartTime = DateTime.SpecifyKind(endUtc, DateTimeKind.Unspecified),
                EndTime = DateTime.SpecifyKind(endUtc.AddMinutes(45), DateTimeKind.Unspecified),
                ProctorUserId = otherProctor.Id,
                ExaminerUserId = otherExaminer.Id,
                Status = ExamShiftWindow.Scheduled
            });

            // Ca kế tiếp dùng chung RoomLab bắt đầu sau endUtc 20 phút (trừ 15p điểm danh + 2p SubmissionGracePeriod -> tối đa bù 180s)
            db2.RealExamSessionShifts.Add(new RealExamSessionShift
            {
                Id = Guid.NewGuid(),
                SessionId = seed.Session.Id,
                ShiftName = "Ca sau cùng phòng",
                RoomLab = "  lab 301 ",
                MaxSeats = 24,
                StartTime = DateTime.SpecifyKind(endUtc.AddMinutes(20), DateTimeKind.Unspecified),
                EndTime = DateTime.SpecifyKind(endUtc.AddMinutes(50), DateTimeKind.Unspecified),
                ProctorUserId = null,
                ExaminerUserId = null,
                Status = ExamShiftWindow.Scheduled
            });
            await db2.SaveChangesAsync();

            var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(10), TimeSpan.Zero));
            var handler = new RecoveryHandler(db2, clock);
            var incId = Guid.NewGuid();
            var report = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
                DeviceId: seed.DeviceId, SessionToken: seed.Token);
            (await handler.Handle(report, CancellationToken.None)).IsSuccess.Should().BeTrue();
            (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("FORWARD", "Mất mạng")), CancellationToken.None)).IsSuccess.Should().BeTrue();
            clock.Advance(TimeSpan.FromSeconds(300));
            (await handler.Handle(new RecoveryRequest(seed.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Duyệt")), CancellationToken.None)).IsSuccess.Should().BeTrue();

            var resumeRes = await handler.Handle(report with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
            resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
            seed.Ticket.CompensatedSeconds.Should().Be(180);
            seed.Ticket.ExamDeadlineUtc.Should().Be(endUtc.AddSeconds(180));
            ExamShiftWindow.ContainsWithSubmissionGrace(seed.Shift, endUtc.AddMinutes(5), ExamShiftWindow.EndFor(seed.Ticket)).Should().BeTrue();
            ExamShiftWindow.ContainsWithSubmissionGrace(seed.Shift, endUtc.AddMinutes(5).AddSeconds(1), ExamShiftWindow.EndFor(seed.Ticket)).Should().BeFalse();
        }
    }

    [Fact]
    public async Task SessionRecovery_SessionInterrupted_ProtectsForwardedEvidence_ValidatesQuestionAndTime_AndForwardNeverMutatesInvalidTicket()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var seed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "HOLD");
        var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(5), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        // 1. DetectedAt > now + 5m -> INVALID_INCIDENT
        var futureReport = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(Guid.NewGuid(), "SESSION_INTERRUPTED", clock.GetUtcNow().AddMinutes(6))),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(futureReport, CancellationToken.None)).Error.Should().Be("INVALID_INCIDENT");

        // 2. QuestionItemId without QuestionId -> INVALID_ITEM; wrong QuestionId -> INVALID_QUESTION
        var orphanItemReport = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(Guid.NewGuid(), "SESSION_INTERRUPTED", clock.GetUtcNow(), null, seed.Item.Id, "cap-1")),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(orphanItemReport, CancellationToken.None)).Error.Should().Be("INVALID_ITEM");

        var wrongQuestionReport = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(Guid.NewGuid(), "SESSION_INTERRUPTED", clock.GetUtcNow(), Guid.NewGuid(), null, "cap-1")),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(wrongQuestionReport, CancellationToken.None)).Error.Should().Be("INVALID_QUESTION");

        // 3. Tạo incident OPEN không có CaptureId -> FORWARD -> client gửi lại CaptureId != null không được ghi đè và vẫn trả 200 OK (no-op)
        var incId = Guid.NewGuid();
        var openReq = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(openReq, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("FORWARD", "Chuyển khảo thí")), CancellationToken.None)).IsSuccess.Should().BeTrue();

        var backfillAttempt = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, "tamper-cap")),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        var backfillRes = await handler.Handle(backfillAttempt, CancellationToken.None);
        backfillRes.IsSuccess.Should().BeTrue(backfillRes.Error);
        var storedInc = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == incId);
        storedInc.Status.Should().Be("FORWARDED");
        storedInc.CaptureId.Should().BeNull();
        storedInc.QuestionId.Should().BeNull();
        storedInc.QuestionItemId.Should().BeNull();

        // 4. ForwardFromRoom trên vé đã khóa không được gọi OpenSession hay thay đổi ResumeState
        var lockedSeed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "ACTIVE");
        lockedSeed.Ticket.IsLocked = true;
        await db.SaveChangesAsync();

        var forwardLocked = await handler.Handle(
            new RecoveryRequest(lockedSeed.Proctor.Id, lockedSeed.Ticket.Id,
                Decision: new("FORWARD", "Thử forward vé đã khóa"), ShiftId: lockedSeed.Shift.Id),
            CancellationToken.None);
        forwardLocked.IsSuccess.Should().BeFalse();
        forwardLocked.Error.Should().Be("INCIDENT_NOT_OPEN");
        lockedSeed.Ticket.ResumeState.Should().Be("ACTIVE");
        (await db.ExamRecoveryIncidents.AnyAsync(i => i.TicketId == lockedSeed.Ticket.Id)).Should().BeFalse();
    }

    [Fact]
    public async Task Phase2_StartExamTicket_SetsActiveForLobbyStudent_AndControllerReadsXKioskRecoveryHeader()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var seed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: null);
        // Lobby check-in trước khi mở ca -> UpdateExamShiftStatus đặt ExamStartedAt nhưng ResumeState vẫn null
        seed.Ticket.ExamStartedAt = startUtc;
        await db.SaveChangesAsync();

        var startRes = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(seed.Student.Id, seed.Ticket.Id, startUtc.AddMinutes(1), seed.DeviceId, seed.Token,
                SupportsRecovery: true, RequireApproval: true),
            CancellationToken.None);
        startRes.IsSuccess.Should().BeTrue(startRes.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id)).ResumeState.Should().Be("ACTIVE");

        // OfficialExamsController.StartTicket chỉ đặt RequireApproval = true khi X-Kiosk-Recovery == "2"
        var captured = new System.Collections.Generic.List<StartExamTicketCommand>();
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<StartExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .Callback<IRequest<Result<StartExamTicketResponse>>, CancellationToken>((cmd, _) => captured.Add((StartExamTicketCommand)cmd))
            .ReturnsAsync(Result<StartExamTicketResponse>.Success(new StartExamTicketResponse(seed.Ticket.Id, startUtc, startUtc.AddMinutes(30), null, null, null, false)));

        OfficialExamsController BuildController(string? recoveryHeader)
        {
            var http = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(
                    [new Claim(ClaimTypes.NameIdentifier, seed.Student.Id.ToString()), new Claim(ClaimTypes.Role, UserRole.Student)], "Test"))
            };
            if (recoveryHeader is not null) http.Request.Headers["X-Kiosk-Recovery"] = recoveryHeader;
            return new OfficialExamsController(sender.Object) { ControllerContext = new ControllerContext { HttpContext = http } };
        }

        await BuildController(null).StartTicket(seed.Ticket.Id, CancellationToken.None);
        await BuildController("2").StartTicket(seed.Ticket.Id, CancellationToken.None);
        captured.Should().HaveCount(2);
        captured[0].RequireApproval.Should().BeFalse();
        captured[1].RequireApproval.Should().BeTrue();
    }

    [Fact]
    public async Task Phase2_CheckInSealedRetry_BlocksMidExamBypass_AndSyncOnlyBlocksAllExamOpsExceptFinalSubmit()
    {
        await using var db = CreateDb();
        var startUtc = DateTime.UtcNow.AddMinutes(-15);
        var seed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "ACTIVE");
        var sec = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1800,
            StartedAt = startUtc,
            DeadlineUtc = startUtc.AddMinutes(30)
        };
        db.TicketSectionStates.Add(sec);
        seed.Ticket.PendingAnswerCount = 0;
        await db.SaveChangesAsync();

        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        // 1. Section chưa Completed -> SealedRetry: true vẫn phải vào HOLD (không thể bypass thành SYNC_ONLY)
        var midExamBypass = await checkInHandler.Handle(
            new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", startUtc.AddMinutes(5), seed.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        midExamBypass.IsSuccess.Should().BeTrue(midExamBypass.Error);
        var afterBypassAttempt = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id);
        afterBypassAttempt.ResumeState.Should().Be("HOLD");

        // 2. Khi tất cả Section đã Completed & PendingAnswerCount == 0 -> SealedRetry: true mới được vào SYNC_ONLY
        var trackedTicket = await db.StudentExamTickets.SingleAsync(t => t.Id == seed.Ticket.Id);
        trackedTicket.ResumeState = "ACTIVE";
        sec.Status = TicketSectionStatus.Completed;
        sec.CompletedAt = startUtc.AddMinutes(10);
        await db.SaveChangesAsync();

        var sealedOk = await checkInHandler.Handle(
            new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", startUtc.AddMinutes(11), seed.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        sealedOk.IsSuccess.Should().BeTrue(sealedOk.Error);
        var syncToken = sealedOk.Value.ActiveSessionToken!;
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id)).ResumeState.Should().Be("SYNC_ONLY");

        // 3. GetMyWorkstationTicket chỉ trả masked routing metadata (không lộ nội dung đề/media/draft), giữ Sections masked & SectionStates, ẩn FollowUps/SubmittedQuestionItemIds và trả CompensatedSeconds khi SYNC_ONLY
        trackedTicket.CompensatedSeconds = 120;
        await db.SaveChangesAsync();
        var wsRes = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(seed.Student.Id, "127.0.0.1", startUtc.AddMinutes(11), seed.DeviceId, syncToken), CancellationToken.None);
        wsRes.IsSuccess.Should().BeTrue(wsRes.Error);
        wsRes.Value.ResumeState.Should().Be("SYNC_ONLY");
        wsRes.Value.Questions.Should().NotBeNull().And.ContainSingle();
        var maskedQ = wsRes.Value.Questions![0];
        maskedQ.QuestionId.Should().Be(seed.Question.Id);
        maskedQ.Title.Should().Be("—");
        maskedQ.Content.Should().Be("—");
        maskedQ.AudioPresignedUrl.Should().BeNull();
        maskedQ.SavedWritingDraft.Should().BeNull();
        maskedQ.Items.Should().NotBeNull().And.ContainSingle();
        maskedQ.Items![0].Id.Should().Be(seed.Item.Id);
        maskedQ.Items[0].PromptText.Should().Be("—");
        wsRes.Value.Sections.Should().NotBeNull().And.ContainSingle();
        wsRes.Value.Sections![0].Title.Should().Be("—");
        wsRes.Value.Sections[0].Description.Should().BeNull();
        wsRes.Value.SectionStates.Should().NotBeNull().And.ContainSingle(s => s.SectionId == sec.SectionId);
        wsRes.Value.FollowUps.Should().BeEmpty();
        wsRes.Value.SubmittedQuestionItemIds.Should().BeEmpty();
        wsRes.Value.CompensatedSeconds.Should().Be(120);

        // 4. Các endpoint làm bài đều chặn SESSION_SYNC_ONLY, trừ SubmitOfficialExamCommandHandler
        var stubStorage = new Mock<OralExamination.Application.Common.Interfaces.IStorageService>().Object;
        (await new CompleteTicketSectionCommandHandler(db).Handle(
            new CompleteTicketSectionCommand(seed.Student.Id, seed.Ticket.Id, sec.SectionId, "MANUAL_NEXT", false, seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new CompleteTicketSlotCommandHandler(db).Handle(
            new CompleteTicketSlotCommand(seed.Student.Id, seed.Ticket.Id, Guid.NewGuid(), "MANUAL_NEXT", false, seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new SaveWritingDraftCommandHandler(db).Handle(
            new SaveWritingDraftCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, null, "text", 1, 10, null, seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new SelectRecordingCommandHandler(db).Handle(
            new SelectRecordingCommand(seed.Student.Id, seed.Ticket.Id, seed.DeviceId, syncToken, new(seed.Question.Id, null, 1, 1, true)), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new CreateQuestionAudioUploadAuthorizationCommandHandler(db, stubStorage).Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, 0, new string('a', 64), seed.DeviceId, syncToken, startUtc.AddMinutes(11)), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new CreateAudioUploadAuthorizationCommandHandler(db, stubStorage).Handle(
            new CreateAudioUploadAuthorizationCommand(seed.Student.Id, seed.Ticket.Id, new string('a', 64), startUtc.AddMinutes(11), seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new SealOfficialExamAudioCommandHandler(db, stubStorage).Handle(
            new SealOfficialExamAudioCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", "key.webm", new string('a', 64), seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");
        (await new SubmitOfficialQuestionAnswerCommandHandler(db, stubStorage).Handle(
            new SubmitOfficialQuestionAnswerCommand(seed.Student.Id, seed.Ticket.Id, seed.Question.Id, 0, null, "key.webm", new string('a', 64), "init", "init", null, 10, false, seed.DeviceId, syncToken), CancellationToken.None))
            .Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");

        var finalSubmit = await new SubmitOfficialExamCommandHandler(db).Handle(
            new SubmitOfficialExamCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", null, seed.DeviceId, syncToken, FinalizePerTurn: true), CancellationToken.None);
        finalSubmit.IsSuccess.Should().BeTrue(finalSubmit.Error);
    }

    [Fact]
    public async Task Phase2_DenyResume_LocksTicketUnblocksClose_AllowsBlockedReadOnlyPoll_AndCanReconnectAllowsActive()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "ACTIVE");

        // CanReconnect cho phép vé ACTIVE dù đã quá EndFor + 2m miễn ca vẫn đang mở
        ExamShiftWindow.CanReconnect(seed.Ticket, endUtc.AddMinutes(5)).Should().BeTrue();

        var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(10), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        // Chuyển sang HOLD -> FORWARD -> DENY_RESUME -> ticket.Status == Locked (IsLocked = false) -> không chặn đóng ca
        seed.Ticket.ResumeState = "HOLD";
        await db.SaveChangesAsync();
        var incId = Guid.NewGuid();
        var req = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(2, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await handler.Handle(req, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("FORWARD", "Mất điện")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, incId, Decision: new("DENY_RESUME", "Vi phạm")), CancellationToken.None)).IsSuccess.Should().BeTrue();

        seed.Ticket.Status.Should().Be(ExamTicketStatus.Locked);
        seed.Ticket.IsLocked.Should().BeFalse();
        seed.Ticket.ResumeState.Should().Be("BLOCKED");
        (await RecoveryGate.BlocksClose(db, seed.Shift.Id, CancellationToken.None)).Should().BeFalse();

        // Desktop awaitResume poll vẫn nhận 200 OK với resumeState = "BLOCKED" mà không sửa PendingAnswerCount
        var blockedPoll = await handler.Handle(
            req with { Report = new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())) },
            CancellationToken.None);
        blockedPoll.IsSuccess.Should().BeTrue(blockedPoll.Error);
        seed.Ticket.PendingAnswerCount.Should().Be(2);

        // Kiểm chứng APPROVE_RESUME chặn EXAM_ENDED khi hết giờ & cho phép DENY_RESUME từ APPROVED
        var seed2 = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "HOLD");
        var inc2Id = Guid.NewGuid();
        var req2 = new RecoveryRequest(seed2.Student.Id, seed2.Ticket.Id,
            new SyncReport(0, new IncidentReport(inc2Id, "SESSION_INTERRUPTED", new DateTimeOffset(startUtc.AddMinutes(10), TimeSpan.Zero))),
            DeviceId: seed2.DeviceId, SessionToken: seed2.Token);
        (await handler.Handle(req2, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed2.Proctor.Id, inc2Id, Decision: new("FORWARD", "Ngắt kết nối")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed2.Officer.Id, inc2Id, Decision: new("APPROVE_RESUME", "Duyệt lần 1")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        seed2.Ticket.ResumeState.Should().Be("RESUME_READY");
        // EO có thể DENY_RESUME khi vé đang RESUME_READY (trường hợp sinh viên quá hạn chưa vào lại)
        (await handler.Handle(new RecoveryRequest(seed2.Officer.Id, inc2Id, Decision: new("DENY_RESUME", "Hết giờ chưa vào lại")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        seed2.Ticket.ResumeState.Should().Be("BLOCKED");
        seed2.Ticket.Status.Should().Be(ExamTicketStatus.Locked);

        // APPROVE_RESUME sau khi DetectedAt >= deadline phải chuyển vé sang SEALED_SYNC và đánh dấu sự cố RESOLVED
        var seed3 = await SeedSessionTicketAsync(db, startUtc, endUtc, startUtc.AddMinutes(5), resumeState: "HOLD");
        seed3.Ticket.LastSyncAt = startUtc.AddMinutes(10);
        await db.SaveChangesAsync();
        var inc3Id = Guid.NewGuid();
        var req3 = new RecoveryRequest(seed3.Student.Id, seed3.Ticket.Id,
            new SyncReport(0, new IncidentReport(inc3Id, "SESSION_INTERRUPTED", new DateTimeOffset(startUtc.AddMinutes(10), TimeSpan.Zero))),
            DeviceId: seed3.DeviceId, SessionToken: seed3.Token);
        (await handler.Handle(req3, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed3.Proctor.Id, inc3Id, Decision: new("FORWARD", "Trễ")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        var approveExpired = await handler.Handle(new RecoveryRequest(seed3.Officer.Id, inc3Id, Decision: new("APPROVE_RESUME", "Cho nộp bài đã niêm phong")), CancellationToken.None);
        approveExpired.IsSuccess.Should().BeTrue(approveExpired.Error);
        seed3.Ticket.ResumeState.Should().Be("SEALED_SYNC");
        var expiredIncident = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == inc3Id);
        expiredIncident.Status.Should().Be("RESOLVED");
        expiredIncident.ConsumedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task Phase2_Workstation_ExcludesUnfinalizedTake1_And_RecoveryClearsCanReplaceInterruptedRecordingAfterResubmit()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "HOLD");
        seed.Ticket.LastSyncAt = startUtc.AddMinutes(5);

        // 1. Tạo bản ghi Take 1 chưa chốt (SelectedTakeNumber = 1, RecordingFinalized = false) -> không được tính vào FollowUps & SubmittedQuestionItemIds
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            QuestionItemId = seed.Item.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            SelectedTakeNumber = 1,
            RecordingCount = 1,
            RecordingFinalized = false,
            AudioObjectKey = $"official-exams/{seed.Shift.Id:D}/{seed.Ticket.Id:D}/t1.webm",
            AudioVerifiedAt = startUtc.AddMinutes(2),
            GradingStatus = "pending",
            SubmittedAt = startUtc.AddMinutes(2)
        };
        db.ExamQuestionSubmissions.Add(sub);
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(5), TimeSpan.Zero));
        var recovery = new RecoveryHandler(db, clock);
        var incId = Guid.NewGuid();
        var rep = new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, "cap-take2")),
            DeviceId: seed.DeviceId, SessionToken: seed.Token);
        (await recovery.Handle(rep, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await recovery.Handle(new RecoveryRequest(seed.Proctor.Id, incId, Decision: new("FORWARD", "Lỗi mic")), CancellationToken.None)).IsSuccess.Should().BeTrue();
        clock.Advance(TimeSpan.FromSeconds(15));
        (await recovery.Handle(new RecoveryRequest(seed.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho vào lại")), CancellationToken.None)).IsSuccess.Should().BeTrue();

        var resumeRes = await recovery.Handle(rep with { ResumeId = incId, Report = new SyncReport(0) }, CancellationToken.None);
        resumeRes.IsSuccess.Should().BeTrue(resumeRes.Error);
        var jsonBeforeSubmit = System.Text.Json.JsonSerializer.Serialize(resumeRes.Value);
        jsonBeforeSubmit.Should().Contain("\"canReplaceInterruptedRecording\":true");

        // Khi Take 1 chưa finalize -> GetMyWorkstationTicket KHÔNG đưa vào FollowUps / SubmittedQuestionItemIds
        var wsUnfinalized = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(seed.Student.Id, "127.0.0.1", startUtc.AddMinutes(6), seed.DeviceId, seed.Token), CancellationToken.None);
        wsUnfinalized.IsSuccess.Should().BeTrue(wsUnfinalized.Error);
        wsUnfinalized.Value.FollowUps.Should().BeEmpty();
        wsUnfinalized.Value.SubmittedQuestionItemIds.Should().BeEmpty();

        // Sau khi nộp lại bản mới (SubmittedAt >= ConsumedAt & RecordingFinalized = true) -> canReplaceInterruptedRecording = false nhưng CaptureId giữ nguyên, và Workstation đưa vào FollowUps + SubmittedQuestionItemIds
        sub.SubmittedAt = clock.GetUtcNow().UtcDateTime.AddSeconds(5);
        sub.RecordingFinalized = true;
        await db.SaveChangesAsync();

        var pollAfterSubmit = await recovery.Handle(rep with { Report = new SyncReport(0) }, CancellationToken.None);
        pollAfterSubmit.IsSuccess.Should().BeTrue(pollAfterSubmit.Error);
        var jsonAfterSubmit = System.Text.Json.JsonSerializer.Serialize(pollAfterSubmit.Value);
        jsonAfterSubmit.Should().Contain("\"canReplaceInterruptedRecording\":false");
        jsonAfterSubmit.Should().Contain("cap-take2");

        var wsFinalized = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(seed.Student.Id, "127.0.0.1", startUtc.AddMinutes(7), seed.DeviceId, seed.Token), CancellationToken.None);
        wsFinalized.IsSuccess.Should().BeTrue(wsFinalized.Error);
        wsFinalized.Value.FollowUps.Should().ContainSingle();
        wsFinalized.Value.SubmittedQuestionItemIds.Should().Equal(seed.Item.Id);
    }

    [Fact]
    public async Task Phase2_SyncTimeout_NormalizesUppercaseHash_RetiredRefundRejectedEvenWithDraft_AndSlotDeadlineClamps()
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "ACTIVE");

        var slot = await db.ExamStructureSlots.SingleAsync();
        var secState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionId = slot.SectionId,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1800,
            StartedAt = startUtc,
            DeadlineUtc = endUtc
        };
        var slotDeadline = startUtc.AddMinutes(10);
        var slotState = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            SectionStateId = secState.Id,
            SlotId = slot.Id,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.TimedOut,
            AllocatedSeconds = 600,
            StartedAt = startUtc,
            DeadlineUtc = slotDeadline
        };
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            QuestionItemId = seed.Item.Id,
            GradingStatus = "draft",
            RecordingFinalized = true,
            SubmittedAt = startUtc.AddMinutes(2)
        });
        db.TicketSectionStates.Add(secState);
        db.TicketSlotStates.Add(slotState);
        await db.SaveChangesAsync();

        // Tại start + 12.5p: vượt slotDeadline + 120s grace (dù section endUtc còn dài) -> SYNC_TIMEOUT chấp nhận và lưu hash chữ thường
        var now = slotDeadline.AddSeconds(125);
        var clock = new MutableTimeProvider(new DateTimeOffset(now, TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);
        var upperHash = RecoveryGate.WritingHash("answer").ToUpperInvariant();
        var syncIncId = Guid.NewGuid();
        var syncRes = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(1, new IncidentReport(syncIncId, "SYNC_TIMEOUT", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, upperHash)),
                DeviceId: seed.DeviceId, SessionToken: seed.Token),
            CancellationToken.None);
        syncRes.IsSuccess.Should().BeTrue(syncRes.Error);

        var storedSync = await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == syncIncId);
        storedSync.CaptureId.Should().Be(upperHash.ToLowerInvariant());

        (await handler.Handle(new RecoveryRequest(seed.Proctor.Id, syncIncId, Decision: new("FORWARD", "Witnessed")), default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new RecoveryRequest(seed.Officer.Id, syncIncId, Decision: new("ALLOW_LATE", "OK")), CancellationToken.None))
            .IsSuccess.Should().BeTrue();
        (await RecoveryGate.Approval(db, seed.Ticket.Id, seed.Question.Id, seed.Item.Id, upperHash, CancellationToken.None))
            .Should().NotBeNull();

        var refundRes = await handler.Handle(
            new RecoveryRequest(seed.Student.Id, seed.Ticket.Id,
                new SyncReport(1, new IncidentReport(Guid.NewGuid(), "RECORDING_REFUND", clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, "cap-ref-1")),
                DeviceId: seed.DeviceId, SessionToken: seed.Token),
            CancellationToken.None);
        refundRes.Error.Should().Be("INVALID_INCIDENT");
    }

    [Fact]
    public async Task Gate2_SectionlessTicket_WithZeroOrDraftSubmissions_CannotBypassHoldViaSealedRetry()
    {
        await using var db = CreateDb();
        var startUtc = DateTime.UtcNow.AddMinutes(-15);
        var seed = await SeedSessionTicketAsync(db, startUtc, startUtc.AddMinutes(30), startUtc.AddMinutes(30), resumeState: "ACTIVE");
        seed.Ticket.PendingAnswerCount = 0;
        await db.SaveChangesAsync();

        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());

        // 1. Sectionless ticket (0 TicketSectionStates) với 0 bài nộp gửi X-Kiosk-Sealed: 1 -> PHẢI bị ép HOLD, cấm vào SYNC_ONLY
        var zeroSubRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", startUtc.AddMinutes(2), seed.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        zeroSubRes.IsSuccess.Should().BeTrue(zeroSubRes.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id)).ResumeState.Should().Be("HOLD");

        // 2. Chỉ có bản nháp draft cũng phải bị ép HOLD
        var tracked = await db.StudentExamTickets.SingleAsync(t => t.Id == seed.Ticket.Id);
        tracked.ResumeState = "ACTIVE";
        var draftSub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            QuestionItemId = seed.Item.Id,
            GradingStatus = "draft",
            SubmittedAt = startUtc.AddMinutes(3)
        };
        db.ExamQuestionSubmissions.Add(draftSub);
        await db.SaveChangesAsync();

        var draftRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", startUtc.AddMinutes(4), seed.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        draftRes.IsSuccess.Should().BeTrue(draftRes.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id)).ResumeState.Should().Be("HOLD");

        // 3. Khi mọi ExamSetQuestion đều đã có bài nộp chính thức (non-draft) -> SealedRetry mới được vào SYNC_ONLY
        tracked.ResumeState = "ACTIVE";
        draftSub.GradingStatus = "pending";
        await db.SaveChangesAsync();

        var submittedRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(seed.Student.Id, seed.Ticket.Id, "127.0.0.1", startUtc.AddMinutes(5), seed.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        submittedRes.IsSuccess.Should().BeTrue(submittedRes.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == seed.Ticket.Id)).ResumeState.Should().Be("SYNC_ONLY");
    }

    [Theory]
    [InlineData("RECORDING_INTERRUPTED")]
    [InlineData("RECORDING_REFUND")]
    public async Task Recovery_RecordingIncident_RejectedEvenIfRecordingFinalized(string kind)
    {
        await using var db = CreateDb();
        var startUtc = new DateTime(2026, 12, 20, 8, 0, 0, DateTimeKind.Utc);
        var endUtc = startUtc.AddMinutes(30);
        var seed = await SeedSessionTicketAsync(db, startUtc, endUtc, endUtc, resumeState: "ACTIVE");

        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = seed.Ticket.Id,
            ExamQuestionId = seed.Question.Id,
            QuestionItemId = seed.Item.Id,
            IsFollowUp = false,
            GradingStatus = "pending",
            RecordingFinalized = true,
            SubmittedAt = startUtc.AddMinutes(5)
        });
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(startUtc.AddMinutes(6), TimeSpan.Zero));
        var handler = new RecoveryHandler(db, clock);

        var result = await handler.Handle(
            new RecoveryRequest(
                seed.Student.Id,
                seed.Ticket.Id,
                new SyncReport(0, new IncidentReport(Guid.NewGuid(), kind, clock.GetUtcNow(), seed.Question.Id, seed.Item.Id, $"cap-{kind}")),
                DeviceId: seed.DeviceId,
                SessionToken: seed.Token),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be("INVALID_INCIDENT");
    }
}
