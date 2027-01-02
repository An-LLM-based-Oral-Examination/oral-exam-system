using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using OralExamination.API.Middlewares;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;
using OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04RuntimeSyncGo1To5Tests
{
    private static readonly byte[] ValidJpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];
    private static readonly string ValidShaHex = new('a', 64);

    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
        public void Advance(TimeSpan delta) => _now = _now.Add(delta);
    }

    private sealed class StubStorage(TimeProvider clock) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            Task.FromResult(objectKey);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedUploadResult(
                $"https://r2.test/put/{objectKey}", objectKey, clock.GetUtcNow().UtcDateTime.Add(expiresIn),
                new Dictionary<string, string> { ["Content-Type"] = contentType }));

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult(
                $"https://r2.test/get/{objectKey}", objectKey, clock.GetUtcNow().UtcDateTime.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(new StorageObjectMetadata(objectKey, 1024, "audio/webm", "etag", clock.GetUtcNow().UtcDateTime));

        public Task<bool> VerifySha256Async(string objectKey, string expectedSha256, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> DeleteObjectAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<byte[]> DownloadObjectAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(Array.Empty<byte>());
    }

    private sealed record SeededFixture(
        OralExamDbContext Db,
        User Officer,
        User DeptHead,
        User Proctor,
        User Examiner,
        User Student,
        Semester Semester,
        Course Course,
        ExamStructure Structure,
        ExamStructureSection Section1,
        ExamStructureSlot Slot1,
        ExamQuestion Question,
        ExamQuestionItem Item1,
        ExamSet ExamSet,
        OfficialExamSession Session,
        OfficialExamSessionSet SessionSet,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket);

    private static async Task<SeededFixture> SeedFixtureAsync(
        DateTime startUtc,
        DateTime endUtc,
        bool assignSessionSet = true,
        bool publishExam = true,
        string shiftStatus = ExamShiftWindow.InProgress,
        int sectionMinutes = 20,
        int? strictSlotSeconds = null,
        bool hasFollowUp = false,
        string checkInPhotoPolicy = CheckInPhotoPolicy.Disabled)
    {
        var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-sync-{Guid.NewGuid():N}")
            .Options);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "Student", StudentCode = "SE190101", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = head.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = sectionMinutes, IsActive = true };
        var section1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = sectionMinutes, HasStrictSlotTimers = strictSlotSeconds.HasValue };
        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section1.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qType.Id,
            MaxPoints = 10m,
            DurationSeconds = strictSlotSeconds,
            HasFollowUp = hasFollowUp,
            MaxFollowUpQuestions = hasFollowUp ? 2 : 0,
            MaxReRecordings = 1,
            InputMode = ExamInputMode.VoiceOnly
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Secret Title",
            Content = "Secret Prompt Content",
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "Item 1 prompt", InternalWeight = 1m };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-1", Status = ExamSetStatus.Official, IsActive = true };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FE", ExamDate = DateOnly.FromDateTime(startUtc), Status = "in_progress", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = startUtc.AddDays(-1) };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 101",
            StartTime = startUtc,
            EndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = publishExam,
            CheckInPhotoPolicy = checkInPhotoPolicy,
            MaxSeats = 24
        };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = assignSessionSet ? sessionSet.Id : null,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        };

        db.AddRange(officer, head, proctor, examiner, student, semester, course, qType, rubric, structure, section1, slot1, question, item1, examSet, esq, session, sessionSet, shift, candidate, ticket);
        await db.SaveChangesAsync();
        return new(db, officer, head, proctor, examiner, student, semester, course, structure, section1, slot1, question, item1, examSet, session, sessionSet, shift, ticket);
    }

    // =========================================================================
    // T1–T6: Gói 1 — Two-Way Locked Attendance [-15m, +10m], Decoupling, & Lobby Media Guard
    // =========================================================================

    [Fact(DisplayName = "T1–T4: Gói 1 — Khóa điểm danh 2 chiều [-15m, +10m], độc lập SessionSetId, idempotent CheckedInAt & chặn undo sau ExamStartedAt")]
    public async Task T1_To_T4_TwoWayAttendanceWindow_SessionSetDecoupling_Idempotency_AndRevokeGuard()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60);
        var fx = await SeedFixtureAsync(start, end, assignSessionSet: false, publishExam: false, shiftStatus: ExamShiftWindow.Scheduled);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(-16), TimeSpan.Zero));
        var attend = new UpdateTicketAttendanceCommandHandler(fx.Db, clock);

        TicketConfiguration.AttendanceTime(fx.Ticket).Should().BeNull();
        // T1: -16m -> 409 ATTENDANCE_WINDOW_NOT_OPEN
        var tooEarly = await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default);
        tooEarly.IsSuccess.Should().BeFalse();
        tooEarly.Error.Should().Be(OfficialExamErrors.AttendanceWindowNotOpen);

        // T2: -15m exact with SessionSetId == null -> 200 OK, IN_PROGRESS, CheckedInAt set
        clock.Set(start.AddMinutes(-15));
        var openOk = await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default);
        openOk.IsSuccess.Should().BeTrue(openOk.Error);
        fx.Ticket.Status.Should().Be(ExamTicketStatus.InProgress);
        var originalCheckedInAt = fx.Ticket.CheckedInAt;
        TicketConfiguration.AttendanceTime(fx.Ticket).Should().Be(start.AddMinutes(-15));

        // T3a: Repeat IsPresent = true at +2m preserves original CheckedInAt
        clock.Set(start.AddMinutes(2));
        var repeatOk = await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default);
        repeatOk.IsSuccess.Should().BeTrue(repeatOk.Error);
        fx.Ticket.CheckedInAt.Should().Be(originalCheckedInAt);

        // T3b: Undo after ExamStartedAt != null -> 409 CANNOT_REVOKE_ATTENDANCE_AFTER_EXAM_START
        fx.Ticket.ExamStartedAt = start.AddMinutes(1);
        await fx.Db.SaveChangesAsync();
        var revokeStarted = await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: false), default);
        revokeStarted.IsSuccess.Should().BeFalse();
        revokeStarted.Error.Should().Be(OfficialExamErrors.CannotRevokeAttendanceAfterExamStart);
        fx.Ticket.ExamStartedAt = null;
        await fx.Db.SaveChangesAsync();

        // T4: +10m01s -> mark & undo both fail with ATTENDANCE_WINDOW_CLOSED; GetShiftAttendance reports IsAttendanceLocked = true
        clock.Set(start.AddMinutes(10).AddSeconds(1));
        (await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).Error
            .Should().Be(OfficialExamErrors.AttendanceWindowClosed);
        (await attend.Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: false), default)).Error
            .Should().Be(OfficialExamErrors.AttendanceWindowClosed);

        var monitor = await new GetShiftAttendanceQueryHandler(fx.Db, clock)
            .Handle(new(fx.Shift.Id, fx.Proctor.Id), default);
        monitor.IsSuccess.Should().BeTrue(monitor.Error);
        monitor.Value.AttendanceOpensAtUtc.Should().Be(start.AddMinutes(-15));
        monitor.Value.AttendanceClosesAtUtc.Should().Be(start.AddMinutes(10));
        monitor.Value.IsAttendanceWindowOpen.Should().BeFalse();
        monitor.Value.IsAttendanceLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "T5–T6: Gói 1 — SV đã điểm danh (+5m) bind/ảnh/xác minh/Lobby/Start sau +10m, Start >= EndTime bị 409 & Lobby trả placeholder + mediaPreCache=[]")]
    public async Task T5_T6_CheckedInStudentContinuesAfter10m_StartGuards_AndPreStartMediaGuard()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60);
        var fx = await SeedFixtureAsync(start, end, assignSessionSet: true, publishExam: true, shiftStatus: ExamShiftWindow.InProgress, checkInPhotoPolicy: CheckInPhotoPolicy.RequiredWithProctorFallback);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        var storage = new StubStorage(clock);

        // Proctor marks student present at +5m
        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default))
            .IsSuccess.Should().BeTrue();

        // Advance past +10m attendance cutoff to +12m: already IN_PROGRESS student can still upload photo, verify, bind device, enter Lobby & start!
        clock.Set(start.AddMinutes(12));
        const string devId = "BYOD-G1-DEVICE-0001";

        using var jpg = new MemoryStream(ValidJpegBytes);
        var photoRes = await new UploadTicketCheckInPhotoCommandHandler(fx.Db, storage, clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, jpg, ValidJpegBytes.Length, devId), default);
        photoRes.IsSuccess.Should().BeTrue(photoRes.Error);

        var checkInRes = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator(), storage)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime, devId, "0.3.0"), default);
        checkInRes.IsSuccess.Should().BeTrue(checkInRes.Error);
        var token = checkInRes.Value.ActiveSessionToken!;

        // T6: Pre-start Lobby returns placeholder questions + empty mediaPreCache!
        var lobby = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new(fx.Student.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime, devId, token), default);
        lobby.IsSuccess.Should().BeTrue(lobby.Error);
        lobby.Value.MediaPreCache.Should().BeEmpty();
        var lobbyQ = lobby.Value.Questions.Should().ContainSingle().Subject;
        lobbyQ.Title.Should().Be("Nội dung đang chờ bắt đầu");
        lobbyQ.Content.Should().BeEmpty();
        lobbyQ.AudioPresignedUrl.Should().BeNull();
        lobbyQ.Items.Should().BeEmpty();
        lobby.Value.Sections.Should().NotBeNullOrEmpty();

        // T5: StartExamTicket rejects now >= Shift.EndTime with 409, succeeds at +12m (< EndTime)
        var startHandler = new StartExamTicketCommandHandler(fx.Db);
        var tooLateStart = await startHandler.Handle(new(fx.Student.Id, fx.Ticket.Id, end, devId, token), default);
        tooLateStart.IsSuccess.Should().BeFalse();

        var startOk = await startHandler.Handle(new(fx.Student.Id, fx.Ticket.Id, clock.GetUtcNow().UtcDateTime, devId, token), default);
        startOk.IsSuccess.Should().BeTrue(startOk.Error);

        // Once started, workstation returns real question + mediaPreCache; at now >= Shift.EndTime stops exposing questions
        var startedWs = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new(fx.Student.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime.AddSeconds(1), devId, token), default);
        startedWs.IsSuccess.Should().BeTrue(startedWs.Error);
        startedWs.Value.MediaPreCache.Should().ContainSingle();
        startedWs.Value.Questions![0].Title.Should().Be("Secret Title");

        var afterEndWs = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new(fx.Student.Id, "10.0.0.1", end, devId, token), default);
        afterEndWs.IsSuccess.Should().BeTrue(afterEndWs.Error);
        afterEndWs.Value.Questions.Should().BeNull();
    }

    // =========================================================================
    // T7–T9: Gói 2 — Universal FREEZE, Shift.EndTime Hard Cap, #6, #9 & Caller Audit
    // =========================================================================

    [Fact(DisplayName = "T7–T9: Gói 2 — Universal FREEZE cho mọi nguyên nhân, kẹp trần Shift.EndTime & TIME_TRUNCATED_BY_SHIFT_END, bảo vệ HOLD ở Heartbeat/Clock")]
    public async Task T7_To_T9_UniversalFreeze_ShiftEndCap_TruncationAudit_AndFrozenTicketProtection()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30); // Shift.EndTime = 08:30
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 25, strictSlotSeconds: 1500, hasFollowUp: true);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero));
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", start, "BYOD-G2-DEVICE-0001"), default);
        var token = checkIn.Value.ActiveSessionToken!;
        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(fx.Db).Handle(new(fx.Student.Id, fx.Ticket.Id, start, "BYOD-G2-DEVICE-0001", token, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

        // Seed legacy timed TicketSlotState (remaining 20m = 1200s from 08:05) to test FrozenRemainingSlotSeconds clamp to Shift.EndTime
        var secState = await fx.Db.TicketSectionStates.SingleAsync(s => s.TicketId == fx.Ticket.Id);
        var slotState = await fx.Db.TicketSlotStates.SingleAsync(s => s.TicketId == fx.Ticket.Id);
        slotState.AllocatedSeconds = 1500;
        slotState.StartedAt = start;
        slotState.DeadlineUtc = start.AddMinutes(25);
        await fx.Db.SaveChangesAsync();

        // T7 (#6): Proctor FORWARDs first at 08:05 while OPEN/FORWARDED -> student attaches EMERGENCY_EXIT evidence afterward
        clock.Set(start.AddMinutes(5));
        fx.Ticket.ResumeState = "HOLD";
        fx.Ticket.LastSyncAt = start.AddMinutes(4);
        await fx.Db.SaveChangesAsync();

        var recovery = new RecoveryHandler(fx.Db, clock);
        var fwd = await recovery.Handle(new RecoveryRequest(fx.Proctor.Id, fx.Ticket.Id, Decision: new("FORWARD", "Ngắt kết nối lúc 08:05"), ShiftId: fx.Shift.Id), default);
        fwd.IsSuccess.Should().BeTrue(fwd.Error);
        var incId = (Guid)fwd.Value;

        var attach = await recovery.Handle(new RecoveryRequest(
            fx.Student.Id, fx.Ticket.Id,
            new SyncReport(0, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow(), fx.Question.Id, fx.Item1.Id, "cap-g2", EvidenceCode: "EMERGENCY_EXIT")),
            DeviceId: "BYOD-G2-DEVICE-0001", SessionToken: token), default);
        attach.IsSuccess.Should().BeTrue(attach.Error);

        // T9: While HOLD at 08:27 (past original section deadline 08:25, before Shift.EndTime 08:30), ClockHelper & Heartbeat MUST NOT fast-forward HOLD!
        clock.Set(start.AddMinutes(27));
        var ffOutcome = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
            fx.Db, fx.Ticket, fx.Shift, clock.GetUtcNow().UtcDateTime, default);
        ffOutcome.AutoSubmittedOnTimeout.Should().BeFalse();

        var hb = await new KioskHeartbeatCommandHandler(fx.Db, clock).Handle(
            new(fx.Student.Id, fx.Ticket.Id, "BYOD-G2-DEVICE-0001", token, "0.3.0", "10.0.0.1"), default);
        hb.IsSuccess.Should().BeFalse();
        hb.Error.Should().Be("CONFLICT: SESSION_RESUME_REQUIRED");

        // Advance to 08:28 -> only 2m (120s) left before Shift.EndTime 08:30, while preserved freeze remaining was 20m (1200s)!
        clock.Set(start.AddMinutes(28));
        var stateHold = await new GetOfficialExamTicketStateQueryHandler(fx.Db, clock: clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "BYOD-G2-DEVICE-0001", token), default);
        stateHold.IsSuccess.Should().BeTrue(stateHold.Error);
        stateHold.Value.RecoveryMode.Should().Be("FREEZE");
        stateHold.Value.FrozenRemainingSeconds.Should().Be(120);
        stateHold.Value.FrozenRemainingSlotSeconds.Should().Be(120);

        // Approve & Resume at 08:28 -> T7 Universal FREEZE applies even for PERSONAL; T8: Deadlines clamped to Shift.EndTime (08:30) and TIME_TRUNCATED_BY_SHIFT_END logged!
        (await recovery.Handle(new RecoveryRequest(fx.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho vào làm nốt 2 phút cuối ca")), default))
            .IsSuccess.Should().BeTrue();
        var resume = await recovery.Handle(new RecoveryRequest(
            fx.Student.Id, fx.Ticket.Id, new SyncReport(0), DeviceId: "BYOD-G2-DEVICE-0001", SessionToken: token, ResumeId: incId), default);
        resume.IsSuccess.Should().BeTrue(resume.Error);
        var resumeJson = JsonSerializer.SerializeToElement(resume.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        resumeJson.GetProperty("recoveryMode").GetString().Should().Be("FREEZE");

        var reloadedTicket = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        reloadedTicket.ExamDeadlineUtc.Should().Be(end);
        ExamShiftWindow.EndFor(reloadedTicket, fx.Shift).Should().Be(end);
        TicketSectionClockHelper.ResolveEffectiveExamDeadline(reloadedTicket, fx.Shift).Should().Be(end);

        var truncLog = await fx.Db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.Action == "TIME_TRUNCATED_BY_SHIFT_END" && a.EntityName == "student_exam_tickets" && a.EntityId == fx.Ticket.Id);
        JsonDocument.Parse(truncLog.NewValues!).RootElement.GetProperty("truncatedSeconds").GetInt32().Should().BeGreaterThan(0);

        // T9: Caller checks — GetExamShifts & GetOfficialExamBusySchedules never exceed Shift.EndTime
        var busy = await new GetOfficialExamBusySchedulesQueryHandler(fx.Db).Handle(new(fx.Officer.Id, UserRole.ExaminationOfficer, fx.Semester.Id), default);
        busy.IsSuccess.Should().BeTrue(busy.Error);
        busy.Value.Single(b => b.ShiftId == fx.Shift.Id).EndTime.Should().Be(end);

        var shifts = await new GetExamShiftsQueryHandler(fx.Db).Handle(
            new GetExamShiftsQuery(SessionId: fx.Session.Id, ActorUserId: fx.Officer.Id, ActorRole: UserRole.ExaminationOfficer),
            default);
        shifts.IsSuccess.Should().BeTrue(shifts.Error);
        shifts.Value.Single(s => s.Id == fx.Shift.Id).ExtendedEndTime.Should().Be(end);
    }

    // =========================================================================
    // T10–T11: Gói 3 — Cross-Shift Sealed Retry 03-B & Hard Cutoff 04-A
    // =========================================================================

    [Fact(DisplayName = "T10–T11: Gói 3 — 03-B mid-shift retry không cần ALLOW_LATE, chặn câu mới sau Shift.EndTime & 04-A cutoff cứng tại +120s")]
    public async Task T10_T11_MidShiftSealedRetry_BlockNewAnswersAfterEndTime_AndHardCutoffAt120s()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 10);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero));
        var storage = new StubStorage(clock);
        const string devId = "BYOD-G3-DEVICE-0001";

        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", start, devId), default);
        var token = checkIn.Value.ActiveSessionToken!;
        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(fx.Db).Handle(new(fx.Student.Id, fx.Ticket.Id, start, devId, token, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var sealKey = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        var recovery = new RecoveryHandler(fx.Db, clock);
        (await recovery.Handle(new RecoveryRequest(fx.Student.Id, fx.Ticket.Id, new SyncReport(0, SealKey: sealKey), DeviceId: devId, SessionToken: token), default))
            .IsSuccess.Should().BeTrue();

        var shaBytes = SHA256.HashData(Encoding.UTF8.GetBytes("sealed-mid-shift"));
        var shaHex = Convert.ToHexString(shaBytes).ToLowerInvariant();
        var shaBase64 = Convert.ToBase64String(shaBytes);
        var sealData = $"{fx.Ticket.Id}|{fx.Question.Id}|{fx.Item1.Id}|{shaHex}|{60_000}";
        var seal = new OfflineSeal(sealKey, 60_000, Convert.ToBase64String(signer.SignData(Encoding.UTF8.GetBytes(sealData), HashAlgorithmName.SHA256)));

        // T10: Mid-shift at partDeadline + 180s (08:13 < 08:30): 03-B sealed retry succeeds without ALLOW_LATE!
        clock.Set(start.AddMinutes(13));
        var midAuth = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
            new(fx.Student.Id, fx.Ticket.Id, fx.Question.Id, 0, shaBase64, devId, token, clock.GetUtcNow().UtcDateTime, fx.Item1.Id, Seal: seal),
            default);
        midAuth.IsSuccess.Should().BeTrue(midAuth.Error);

        // T10: Brand-new unsealed audio auth / answer after Shift.EndTime (+10s) is rejected (409)!
        clock.Set(end.AddSeconds(10));
        var newAuthAfterEnd = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
            new(fx.Student.Id, fx.Ticket.Id, fx.Question.Id, 0, shaBase64, devId, token, clock.GetUtcNow().UtcDateTime, fx.Item1.Id, Seal: null),
            default);
        newAuthAfterEnd.IsSuccess.Should().BeFalse();

        // T11: At Shift.EndTime + 100s -> RecoveryGate.BlocksClose == true (due to PendingAnswerCount > 0 or HOLD); at +119s sealed submit succeeds
        fx.Ticket.PendingAnswerCount = 1;
        await fx.Db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(fx.Db, fx.Shift.Id, default, end.AddSeconds(100))).Should().BeTrue();
        (await RecoveryGate.BlocksClose(fx.Db, fx.Shift.Id, default, end.AddSeconds(121))).Should().BeFalse();

        // At +121s: LATE_ALLOWED cannot bypass 04-A hard cutoff on SubmitOfficialExam or CompleteTicketSection!
        clock.Set(end.AddSeconds(121));
        fx.Ticket.PendingAnswerCount = 0;
        fx.Db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            Kind = "SYNC_TIMEOUT",
            Status = "LATE_ALLOWED",
            DetectedAt = end.AddSeconds(121),
            ReportedAt = end.AddSeconds(121)
        });
        await fx.Db.SaveChangesAsync();

        var lateSubmit = await new SubmitOfficialExamCommandHandler(fx.Db, clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", null, devId, token, FinalizePerTurn: true), default);
        lateSubmit.IsSuccess.Should().BeFalse();

        var lateSection = await new CompleteTicketSectionCommandHandler(fx.Db, clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, fx.Section1.Id, SectionCompletionReason.ManualNext, true, devId, token, start.AddMinutes(5)), default);
        lateSection.IsSuccess.Should().BeFalse();
    }

    // =========================================================================
    // T12–T13: Gói 4 — Emergency Dead-Device Replacement Before Shift.EndTime
    // =========================================================================

    [Fact(DisplayName = "T12–T13: Gói 4 — Chặn unlock khi >= Shift.EndTime, validate reason >= 15, ForceDeadDeviceReplacement khi ACTIVE + PendingAnswerCount=2, chặn Device A & Device B submit MISSING_EVIDENCE")]
    public async Task T12_T13_DeadDeviceReplacement_Guards_Freeze_LostPendingReconciliation_AndDeviceBSubmit()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60);
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using var _ = fx.Db;

        // T12: Controller Authorize attribute enforces examination_officer only
        var unlockAuth = typeof(OfficialExamsController)
            .GetMethod(nameof(OfficialExamsController.UnlockTicketDevice))!
            .GetCustomAttribute<AuthorizeAttribute>()!;
        unlockAuth.Roles.Should().Be("examination_officer");

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        const string devA = "BYOD-G4-DEVICE-A-0001";
        const string devB = "BYOD-G4-DEVICE-B-0002";

        var checkInA = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime, devA), default);
        var tokenA = checkInA.Value.ActiveSessionToken!;
        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(fx.Db).Handle(new(fx.Student.Id, fx.Ticket.Id, clock.GetUtcNow().UtcDateTime, devA, tokenA), default)).IsSuccess.Should().BeTrue();

        // Simulate ACTIVE with PendingAnswerCount = 2 + stale OPEN upload incident on Device A
        fx.Ticket.PendingAnswerCount = 2;
        fx.Db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            Kind = "UPLOAD_PENDING",
            Status = "OPEN",
            DetectedAt = start.AddMinutes(6),
            ReportedAt = start.AddMinutes(6)
        });
        await fx.Db.SaveChangesAsync();

        // T12a: Unlock at now >= Shift.EndTime -> 409 SHIFT_ALREADY_ENDED_FOR_DEVICE_SWITCH
        var endClock = new MutableTimeProvider(new DateTimeOffset(end, TimeSpan.Zero));
        var endedStandard = await new UnlockExamTicketDeviceCommandHandler(fx.Db, endClock)
            .Handle(new(fx.Officer.Id, fx.Ticket.Id, "Lý do hợp lệ dài hơn 15 ký tự.", ForceDeadDeviceReplacement: false), default);
        endedStandard.Error.Should().Be(OfficialExamErrors.ShiftAlreadyEndedForDeviceSwitch);
        var endedForce = await new UnlockExamTicketDeviceCommandHandler(fx.Db, endClock)
            .Handle(new(fx.Officer.Id, fx.Ticket.Id, "Lý do hợp lệ dài hơn 15 ký tự.", ForceDeadDeviceReplacement: true), default);
        endedForce.Error.Should().Be(OfficialExamErrors.ShiftAlreadyEndedForDeviceSwitch);

        // T12b: Reason < 15 chars on ForceDeadDeviceReplacement = true -> 422
        clock.Set(start.AddMinutes(10));
        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(fx.Db, clock);
        var shortReason = await unlockHandler.Handle(
            new(fx.Officer.Id, fx.Ticket.Id, "Ngắn quá 14", ForceDeadDeviceReplacement: true), default);
        shortReason.IsSuccess.Should().BeFalse();
        shortReason.Error.Should().StartWith("UNPROCESSABLE:");

        // T13: ForceDeadDeviceReplacement = true while ACTIVE & PendingAnswerCount = 2 before Shift.EndTime
        var forceRes = await unlockHandler.Handle(
            new(fx.Officer.Id, fx.Ticket.Id, "Laptop cũ của thí sinh bị chết nguồn đột ngột giữa ca.", ForceDeadDeviceReplacement: true),
            default);
        forceRes.IsSuccess.Should().BeTrue(forceRes.Error);
        forceRes.Value.DeadDeviceReplaced.Should().BeTrue();
        forceRes.Value.FreezeApplied.Should().BeTrue();
        forceRes.Value.Reconciliation05ARequired.Should().BeTrue();
        forceRes.Value.RecoveryIncidentId.Should().NotBeNull();

        var afterUnlock = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        afterUnlock.DeviceId.Should().BeNull();
        afterUnlock.DeviceSessionTokenHash.Should().BeNull();
        afterUnlock.ResumeState.Should().Be("RESUME_READY");
        afterUnlock.PendingAnswerCount.Should().Be(0);
        afterUnlock.DeviceUnlockCount.Should().Be(1);

        (await fx.Db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == forceRes.Value.RecoveryIncidentId))
            .Status.Should().Be("APPROVED");
        (await fx.Db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Kind == "UPLOAD_PENDING"))
            .Status.Should().Be("RESOLVED");
        (await fx.Db.AuditLogs.AsNoTracking().AnyAsync(a => a.Action == "OFFICIAL_TICKET_DEVICE_UNLOCKED" && a.EntityName == "student_exam_tickets" && a.EntityId == fx.Ticket.Id))
            .Should().BeTrue();
        (await fx.Db.AuditLogs.AsNoTracking().AnyAsync(a => a.Action == "RECONCILIATION_05A_REQUIRED" && a.EntityName == "student_exam_tickets" && a.EntityId == fx.Ticket.Id))
            .Should().BeTrue();

        // Device A is permanently blocked from rebinding!
        var deviceARebind = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", start.AddMinutes(11), devA), default);
        deviceARebind.IsSuccess.Should().BeFalse();

        // Device B binds, calls ResumeAsync, and submits -> RequiredAnswers reports MISSING_EVIDENCE
        clock.Set(start.AddMinutes(12));
        var bindB = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.2", clock.GetUtcNow().UtcDateTime, devB), default);
        bindB.IsSuccess.Should().BeTrue(bindB.Error);
        var tokenB = bindB.Value.ActiveSessionToken!;

        var resumeB = await new RecoveryHandler(fx.Db, clock).Handle(new RecoveryRequest(
            fx.Student.Id, fx.Ticket.Id, new SyncReport(0), DeviceId: devB, SessionToken: tokenB, ResumeId: forceRes.Value.RecoveryIncidentId), default);
        resumeB.IsSuccess.Should().BeTrue(resumeB.Error);

        var submitB = await new SubmitOfficialExamCommandHandler(fx.Db, clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.2", null, devB, tokenB, FinalizePerTurn: true), default);
        submitB.IsSuccess.Should().BeTrue(submitB.Error);
        submitB.Value.RequiredAnswers.Should().NotBeNull().And.ContainSingle(r => r.State == "MISSING_EVIDENCE");
    }

    // =========================================================================
    // T14: Gói 5 Unit — GET /submission & /submission-status + All 3 Submit Paths + 05-A Gates
    // =========================================================================

    [Fact(DisplayName = "T14: Gói 5 — /submission & /submission-status alias, RequiredAnswers null trước nộp, 3 trạng thái sau nộp (RECEIVED/UNANSWERED/MISSING_EVIDENCE)")]
    public async Task T14_SubmissionStatusRoutes_PreSubmitNull_AndThreeStateReceiptsOnSubmit()
    {
        var getStatusMethod = typeof(OfficialExamSubmissionsController)
            .GetMethod(nameof(OfficialExamSubmissionsController.GetSubmissionStatus))!;
        var httpGets = getStatusMethod.GetCustomAttributes<HttpGetAttribute>().Select(a => a.Template).ToList();
        httpGets.Should().Contain(["submission", "submission-status"]);

        var resolveMethod = typeof(OfficialExamsController)
            .GetMethod(nameof(OfficialExamsController.ResolveTicketReconciliation))!;
        resolveMethod.GetCustomAttribute<AuthorizeAttribute>()!.Roles.Should().Be("lecturer,department_head,examination_officer");

        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(1), TimeSpan.Zero));
        const string dev = "BYOD-G5-UNIT-0001";
        var checkIn = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime, dev), default);
        var token = checkIn.Value.ActiveSessionToken!;
        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(fx.Db).Handle(new(fx.Student.Id, fx.Ticket.Id, clock.GetUtcNow().UtcDateTime, dev, token), default)).IsSuccess.Should().BeTrue();

        // Pre-submit invariant: RequiredAnswers == null
        var statusHandler = new GetOfficialExamSubmissionStatusQueryHandler(fx.Db);
        var preSubmit = await statusHandler.Handle(new(fx.Student.Id, fx.Ticket.Id), default);
        preSubmit.IsSuccess.Should().BeTrue(preSubmit.Error);
        preSubmit.Value.RequiredAnswers.Should().BeNull();

        // Finalize clean blank -> UNANSWERED on both submit & idempotent replay & GET status
        var submitHandler = new SubmitOfficialExamCommandHandler(fx.Db, clock);
        var firstSubmit = await submitHandler.Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", null, dev, token, FinalizePerTurn: true), default);
        firstSubmit.IsSuccess.Should().BeTrue(firstSubmit.Error);
        firstSubmit.Value.RequiredAnswers.Should().ContainSingle(r => r.State == "UNANSWERED");

        var idempotentReplay = await submitHandler.Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", null, dev, token, FinalizePerTurn: true), default);
        idempotentReplay.IsSuccess.Should().BeTrue(idempotentReplay.Error);
        idempotentReplay.Value.RequiredAnswers.Should().ContainSingle(r => r.State == "UNANSWERED");

        var postSubmit = await statusHandler.Handle(new(fx.Student.Id, fx.Ticket.Id), default);
        postSubmit.IsSuccess.Should().BeTrue(postSubmit.Error);
        postSubmit.Value.RequiredAnswers.Should().ContainSingle(r => r.State == "UNANSWERED");

        // Now attach verified audio on the submission -> RECEIVED
        var sub = await fx.Db.ExamQuestionSubmissions.SingleAsync(s => s.TicketId == fx.Ticket.Id);
        sub.AudioObjectKey = "official-exams/x/1.webm";
        sub.AudioHashSha256 = ValidShaHex;
        sub.AudioVerifiedAt = clock.GetUtcNow().UtcDateTime;
        sub.RecordingFinalized = true;
        await fx.Db.SaveChangesAsync();

        var afterVerified = await statusHandler.Handle(new(fx.Student.Id, fx.Ticket.Id), default);
        afterVerified.Value.RequiredAnswers.Should().ContainSingle(r => r.State == "RECEIVED");
    }

    // =========================================================================
    // P1-2 & Gate 2 Challenger Regression Tests
    // =========================================================================

    [Fact(DisplayName = "P1-2: ForceDeadDeviceReplacement sau EffectiveExamDeadline nhưng trước Shift.EndTime -> SEALED_SYNC, Resolve SESSION_INTERRUPTED, FreezeApplied=false & Device B nộp sạch")]
    public async Task P1_2_ForceDeadDeviceReplacement_PastEffectiveExamDeadlineWithinShift_SetsSealedSyncAndResolvesIncidents()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60); // 60m shift
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 20); // 20m exam inside 60m shift -> EffectiveExamDeadline = 08:20 < 09:00
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero));
        const string devA = "BYOD-P12-DEVICE-A-0001";
        const string devB = "BYOD-P12-DEVICE-B-0002";

        var checkInA = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", clock.GetUtcNow().UtcDateTime, devA), default);
        checkInA.IsSuccess.Should().BeTrue(checkInA.Error);
        var tokenA = checkInA.Value.ActiveSessionToken!;

        (await new UpdateTicketAttendanceCommandHandler(fx.Db, clock).Handle(new(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(fx.Db).Handle(new(fx.Student.Id, fx.Ticket.Id, clock.GetUtcNow().UtcDateTime, devA, tokenA, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

        // Simulate SESSION_INTERRUPTED at/after EffectiveExamDeadline (08:20), then Device A dies at t = 23m (< Shift.EndTime 09:00)
        fx.Db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "FORWARDED",
            DetectedAt = start.AddMinutes(20),
            ReportedAt = start.AddMinutes(20)
        });
        await fx.Db.SaveChangesAsync();

        clock.Set(start.AddMinutes(23));
        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(fx.Db, clock);
        var forceRes = await unlockHandler.Handle(
            new(fx.Officer.Id, fx.Ticket.Id, "Máy cũ sập nguồn sau khi hết giờ làm bài nhưng vẫn còn trong ca.", ForceDeadDeviceReplacement: true),
            default);
        forceRes.IsSuccess.Should().BeTrue(forceRes.Error);
        forceRes.Value.DeadDeviceReplaced.Should().BeTrue();
        forceRes.Value.FreezeApplied.Should().BeFalse();
        forceRes.Value.Reconciliation05ARequired.Should().BeFalse();

        var reloadedTicket = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        reloadedTicket.ResumeState.Should().Be("SEALED_SYNC");
        reloadedTicket.DeviceId.Should().BeNull();
        reloadedTicket.DeviceSessionTokenHash.Should().BeNull();
        reloadedTicket.PendingAnswerCount.Should().Be(0);

        var incidents = await fx.Db.ExamRecoveryIncidents.AsNoTracking()
            .Where(i => i.TicketId == fx.Ticket.Id && i.Kind == "SESSION_INTERRUPTED")
            .ToListAsync();
        incidents.Should().NotBeEmpty();
        incidents.Should().OnlyContain(i => i.Status == "RESOLVED" && i.ConsumedAt == start.AddMinutes(23));

        // Device B binds at t = 24m and submits cleanly in SEALED_SYNC mode
        clock.Set(start.AddMinutes(24));
        var bindB = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator())
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.2", clock.GetUtcNow().UtcDateTime, devB), default);
        bindB.IsSuccess.Should().BeTrue(bindB.Error);

        var submitB = await new SubmitOfficialExamCommandHandler(fx.Db, clock)
            .Handle(new(fx.Student.Id, fx.Ticket.Id, "10.0.0.2", null, devB, bindB.Value.ActiveSessionToken!, FinalizePerTurn: true), default);
        submitB.IsSuccess.Should().BeTrue(submitB.Error);
        submitB.Value.Status.Should().Be(ExamTicketStatus.Submitted);
    }

    [Fact(DisplayName = "Challenger Gap 1: DirectCheckInVerification (Request & Confirm) — Scheduled tại +10m01s bị ATTENDANCE_WINDOW_CLOSED, InProgress tại +12m hợp lệ")]
    public async Task ChallengerGap1_DirectCheckInVerification_ScheduledClosedAfter10m_InProgressAllowedAt12m()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60);

        // Case A: Scheduled ticket at StartTime + 10m01s -> ATTENDANCE_WINDOW_CLOSED on both Request & Confirm
        var fxScheduled = await SeedFixtureAsync(start, end, checkInPhotoPolicy: CheckInPhotoPolicy.RequiredWithProctorFallback);
        await using (fxScheduled.Db)
        {
            var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(10).AddSeconds(1), TimeSpan.Zero));
            var reqHandler = new RequestDirectCheckInVerificationCommandHandler(fxScheduled.Db, clock);
            var reqAt10m01 = await reqHandler.Handle(new(fxScheduled.Student.Id, fxScheduled.Ticket.Id, "Webcam máy tính bị hỏng phần cứng."), default);
            reqAt10m01.IsSuccess.Should().BeFalse();
            reqAt10m01.Error.Should().Be(OfficialExamErrors.AttendanceWindowClosed);

            // Seed a pre-existing Pending verification to ensure ConfirmDirectCheckInVerification also enforces +10m cutoff for Scheduled tickets
            fxScheduled.Ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.Pending;
            fxScheduled.Ticket.DirectCheckInVerificationReason = "Yêu cầu trước khi hết hạn.";
            fxScheduled.Ticket.DirectCheckInVerificationRequestedAt = start.AddMinutes(5);
            await fxScheduled.Db.SaveChangesAsync();

            var confirmHandler = new ConfirmDirectCheckInVerificationCommandHandler(fxScheduled.Db, clock);
            var confirmAt10m01 = await confirmHandler.Handle(new(fxScheduled.Proctor.Id, fxScheduled.Ticket.Id, "Đã quá giờ"), default);
            confirmAt10m01.IsSuccess.Should().BeFalse();
            confirmAt10m01.Error.Should().Be(OfficialExamErrors.AttendanceWindowClosed);
        }

        // Case B: InProgress ticket (checked in before +10m, ExamStartedAt == null) at +12m -> Request & Confirm both allowed!
        var fxInProgress = await SeedFixtureAsync(start, end, checkInPhotoPolicy: CheckInPhotoPolicy.RequiredWithProctorFallback);
        await using (fxInProgress.Db)
        {
            fxInProgress.Ticket.Status = ExamTicketStatus.InProgress;
            fxInProgress.Ticket.CheckedInAt = start.AddMinutes(5);
            await fxInProgress.Db.SaveChangesAsync();

            var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(12), TimeSpan.Zero));
            var reqRes = await new RequestDirectCheckInVerificationCommandHandler(fxInProgress.Db, clock)
                .Handle(new(fxInProgress.Student.Id, fxInProgress.Ticket.Id, "Webcam không nhận diện được khuôn mặt."), default);
            reqRes.IsSuccess.Should().BeTrue(reqRes.Error);
            reqRes.Value.Status.Should().Be(DirectCheckInVerificationStatus.Pending);

            var confirmRes = await new ConfirmDirectCheckInVerificationCommandHandler(fxInProgress.Db, clock)
                .Handle(new(fxInProgress.Proctor.Id, fxInProgress.Ticket.Id, "Đã đối chiếu CCCD trực tiếp tại phòng thi."), default);
            confirmRes.IsSuccess.Should().BeTrue(confirmRes.Error);
            confirmRes.Value.Status.Should().Be(DirectCheckInVerificationStatus.Confirmed);
        }
    }

    [Fact(DisplayName = "Challenger Gap 2: SubmitOfficialQuestionAnswer (Oral & TextWriting) — chặn câu mới sau Shift.EndTime (+10s), chấp nhận seal/draft tại +119s, chặn +121s dù có LATE_ALLOWED")]
    public async Task ChallengerGap2_SubmitOfficialQuestionAnswer_OralAndTextWriting_EndTimeAndGraceCutoff120s()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        await using var db = new OralExamDbContext(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-cg2-{Guid.NewGuid():N}")
            .Options);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = "dh@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex@fpt.edu.vn", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv@fpt.edu.vn", FullName = "Student", StudentCode = "SE190101", Role = UserRole.Student, IsActive = true };

        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "SWD392", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var oralType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "ORAL", Name = "Oral", ArchetypeCode = QuestionArchetype.OralStandard, CreatedBy = head.Id, IsActive = true };
        var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "WRITING", Name = "Writing", ArchetypeCode = QuestionArchetype.TextWriting, CreatedBy = head.Id, IsActive = true };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };
        var writingRubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "RW", TotalMaxScore = 10m, IsActive = true, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "W1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };

        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "BP CG2", StructureKind = ExamStructureKind.Official, TotalQuestions = 3, DurationMinutes = 30, IsActive = true };
        var section1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Part 1", DurationMinutes = 30 };
        var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section1.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = oralType.Id, MaxPoints = 4m, InputMode = ExamInputMode.VoiceOnly };
        var writingSlot = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section1.Id, StructureId = structure.Id, SlotOrderInSection = 2, GlobalOrderIndex = 2, QuestionTypeId = writingType.Id, MaxPoints = 3m, GradingMode = SlotGradingMode.TextRubric, InputMode = ExamInputMode.VoiceOnly };
        var slot3 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = section1.Id, StructureId = structure.Id, SlotOrderInSection = 3, GlobalOrderIndex = 3, QuestionTypeId = oralType.Id, MaxPoints = 3m, InputMode = ExamInputMode.VoiceOnly };

        var oralQuestion1 = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Oral 1", Content = "Oral 1 prompt", SampleAnswer = new string('A', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var item1 = new ExamQuestionItem { Id = Guid.NewGuid(), ExamQuestionId = oralQuestion1.Id, OrderIndex = 1, PromptText = "Item 1 prompt", InternalWeight = 1m };
        var writingQuestion = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = writingRubric.Id, Title = "Writing Prompt", Content = "Write an architectural summary.", SampleAnswer = new string('W', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var secondOralQuestion = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = oralType.Id, RubricId = rubric.Id, Title = "Second Oral", Content = "Second oral prompt", SampleAnswer = new string('O', 60), ApprovalStatus = ApprovalStatus.Approved, IsActive = true };

        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-CG2", Status = ExamSetStatus.Official, IsActive = true };
        var esq1 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = oralQuestion1.Id, StructureSlotId = slot1.Id, OrderIndex = 1 };
        var esq2 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = writingQuestion.Id, StructureSlotId = writingSlot.Id, OrderIndex = 2 };
        var esq3 = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = secondOralQuestion.Id, StructureSlotId = slot3.Id, OrderIndex = 3 };

        var session = new OfficialExamSession { Id = Guid.NewGuid(), SemesterId = semester.Id, CourseId = course.Id, ExamStructureId = structure.Id, ExamAttemptType = OfficialExamAttemptType.FinalExam, Title = "FE CG2", ExamDate = DateOnly.FromDateTime(start), Status = "in_progress", CreatedBy = officer.Id };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = officer.Id, HandedOverAt = start.AddDays(-1) };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca CG2", RoomLab = "Lab 101", StartTime = start, EndTime = end, ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id, Status = ExamShiftWindow.InProgress, IsExamPublished = true, MaxSeats = 24 };
        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        var ticket = new StudentExamTicket { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, CandidateId = candidate.Id, SessionSetId = sessionSet.Id, SeatNumber = 1, Status = ExamTicketStatus.Scheduled };

        db.AddRange(officer, head, proctor, examiner, student, semester, course, oralType, writingType, rubric, writingRubric,
            structure, section1, slot1, writingSlot, slot3, oralQuestion1, item1, writingQuestion, secondOralQuestion,
            examSet, esq1, esq2, esq3, session, sessionSet, shift, candidate, ticket);
        await db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero));
        var storage = new StubStorage(clock);
        const string devId = "BYOD-CG2-DEVICE-0001";

        var checkIn = await new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator())
            .Handle(new(student.Id, ticket.Id, "10.0.0.1", start, devId), default);
        var token = checkIn.Value.ActiveSessionToken!;
        (await new UpdateTicketAttendanceCommandHandler(db, clock).Handle(new(proctor.Id, ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
        (await new StartExamTicketCommandHandler(db).Handle(new(student.Id, ticket.Id, start, devId, token, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

        using var signer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var sealKey = Convert.ToBase64String(signer.ExportSubjectPublicKeyInfo());
        (await new RecoveryHandler(db, clock).Handle(new RecoveryRequest(student.Id, ticket.Id, new SyncReport(0, SealKey: sealKey), DeviceId: devId, SessionToken: token), default))
            .IsSuccess.Should().BeTrue();

        // Save Writing draft at t = 10m (before Shift.EndTime)
        clock.Set(start.AddMinutes(10));
        const string savedDraftText = "Saved clean architecture draft before shift end.";
        var draftSave = await new SaveWritingDraftCommandHandler(db, clock).Handle(
            new(student.Id, ticket.Id, writingQuestion.Id, null, savedDraftText, DraftVersion: 1, TimeSpentSeconds: 30, DeviceId: devId, KioskSessionToken: token),
            default);
        draftSave.IsSuccess.Should().BeTrue(draftSave.Error);

        // Prepare sealed Oral answer 1 (captured at +1m relative to anchor start)
        var sha1Bytes = SHA256.HashData(Encoding.UTF8.GetBytes("oral-1-sealed"));
        var sha1Hex = Convert.ToHexString(sha1Bytes).ToLowerInvariant();
        var seal1 = new OfflineSeal(
            sealKey,
            60_000,
            Convert.ToBase64String(signer.SignData(Encoding.UTF8.GetBytes($"{ticket.Id}|{oralQuestion1.Id}|{item1.Id}|{sha1Hex}|60000"), HashAlgorithmName.SHA256)));
        var key1 = OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, ticket.SeatNumber, student.StudentCode!, 1, 0, item1.OrderIndex);

        var submitHandler = new SubmitOfficialQuestionAnswerCommandHandler(db, storage, clock);

        // 1) Brand-new answers after Shift.EndTime (+10s) MUST be rejected (409) for both Oral and TextWriting!
        clock.Set(end.AddSeconds(10));
        var brandNewOralAfterEnd = await submitHandler.Handle(
            new(student.Id, ticket.Id, oralQuestion1.Id, 0, null, key1, sha1Hex, null, null, null, 20, false, devId, token, item1.Id, Seal: null),
            default);
        brandNewOralAfterEnd.IsSuccess.Should().BeFalse();

        var brandNewWritingAfterEnd = await submitHandler.Handle(
            new(student.Id, ticket.Id, writingQuestion.Id, 0, null, null, null, null, null, null, 45, false, devId, token, null,
                WrittenAnswerText: "Brand new writing text never saved before shift end.", DraftVersion: 2),
            default);
        brandNewWritingAfterEnd.IsSuccess.Should().BeFalse();

        // 2) At Shift.EndTime + 119s: sealed Oral AND saved-draft Writing finalize MUST both succeed!
        clock.Set(end.AddSeconds(119));
        var sealedOralAt119 = await submitHandler.Handle(
            new(student.Id, ticket.Id, oralQuestion1.Id, 0, null, key1, sha1Hex, null, null, null, 20, false, devId, token, item1.Id, Seal: seal1),
            default);
        sealedOralAt119.IsSuccess.Should().BeTrue(sealedOralAt119.Error);

        var savedDraftAt119 = await submitHandler.Handle(
            new(student.Id, ticket.Id, writingQuestion.Id, 0, null, null, null, null, null, null, 35, false, devId, token, null,
                WrittenAnswerText: savedDraftText, DraftVersion: 1),
            default);
        savedDraftAt119.IsSuccess.Should().BeTrue(savedDraftAt119.Error);

        // 3) At Shift.EndTime + 121s: even with LATE_ALLOWED, Oral answer is rejected (409)!
        var sha2Hex = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("oral-2-too-late"))).ToLowerInvariant();
        var key2 = OfficialExamAudioObjectKey.CreateForQuestion(shift.Id, ticket.Id, ticket.SeatNumber, student.StudentCode!, 3, 0, null);
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            QuestionId = secondOralQuestion.Id,
            Kind = "SYNC_TIMEOUT",
            Status = "LATE_ALLOWED",
            CaptureId = sha2Hex,
            DetectedAt = end.AddMinutes(-1),
            ReportedAt = end.AddMinutes(-1)
        });
        await db.SaveChangesAsync();

        clock.Set(end.AddSeconds(121));
        var oralAt121WithLateAllowed = await submitHandler.Handle(
            new(student.Id, ticket.Id, secondOralQuestion.Id, 0, null, key2, sha2Hex, null, null, null, 15, false, devId, token, null),
            default);
        oralAt121WithLateAllowed.IsSuccess.Should().BeFalse();
    }

    [Fact(DisplayName = "Challenger Gap 3: ResolveTicketReconciliation — chặn IsLocked (403 LOCKED), DepartmentHead khác môn (403 FORBIDDEN), decision/reason sai (422)")]
    public async Task ChallengerGap3_ResolveTicketReconciliation_EnforcesOneWayLock_DepartmentHeadOwnership_AndValidation()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var fx = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using var _ = fx.Db;

        var otherHead = new User { Id = Guid.NewGuid(), Email = "other-dh@fpt.edu.vn", FullName = "Other DH", Role = UserRole.DepartmentHead, IsActive = true };
        fx.Db.Users.Add(otherHead);
        fx.Db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = fx.Officer.Id,
            Action = "RECONCILIATION_05A_REQUIRED",
            EntityName = "student_exam_tickets",
            EntityId = fx.Ticket.Id,
            NewValues = "{\"trigger\":\"TEST\"}",
            CreatedAt = start.AddMinutes(5)
        });
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(10), TimeSpan.Zero));
        var handler = new ResolveTicketReconciliationCommandHandler(fx.Db, clock);

        // 422 Validation: invalid decision
        var badDecision = await handler.Handle(
            new(fx.Ticket.Id, fx.Officer.Id, UserRole.ExaminationOfficer, "INVALID_MODE", "Lý do hợp lệ dài hơn mười lăm ký tự."),
            default);
        badDecision.IsSuccess.Should().BeFalse();
        badDecision.Error.Should().StartWith("UNPROCESSABLE:");

        // 422 Validation: reason < 15 characters
        var shortReason = await handler.Handle(
            new(fx.Ticket.Id, fx.Officer.Id, UserRole.ExaminationOfficer, "CONFIRM_NO_DATA", "Quá ngắn", true),
            default);
        shortReason.IsSuccess.Should().BeFalse();
        shortReason.Error.Should().StartWith("UNPROCESSABLE:");

        // 403 RBAC: DepartmentHead not owning the course
        var nonOwnerHead = await handler.Handle(
            new(fx.Ticket.Id, otherHead.Id, UserRole.DepartmentHead, "GRADE_AS_IS", "Trưởng bộ môn môn khác không được duyệt."),
            default);
        nonOwnerHead.IsSuccess.Should().BeFalse();
        nonOwnerHead.Error.Should().StartWith("FORBIDDEN:");

        // 403 RBAC: Unassigned Lecturer (not shift.ExaminerUserId) is blocked
        var unassignedLecturer = new User { Id = Guid.NewGuid(), Email = "unassigned-lec@fpt.edu.vn", FullName = "Unassigned GV", Role = UserRole.Lecturer, IsActive = true };
        fx.Db.Users.Add(unassignedLecturer);
        await fx.Db.SaveChangesAsync();
        var nonExaminer = await handler.Handle(
            new(fx.Ticket.Id, unassignedLecturer.Id, UserRole.Lecturer, "FORCE_ZERO", "Giảng viên không được phân công chấm ca này không được duyệt."),
            default);
        nonExaminer.IsSuccess.Should().BeFalse();
        nonExaminer.Error.Should().StartWith("FORBIDDEN:");

        // 403 OneWayLock: ticket.IsLocked == true
        fx.Ticket.IsLocked = true;
        await fx.Db.SaveChangesAsync();

        var lockedTicket = await handler.Handle(
            new(fx.Ticket.Id, fx.Officer.Id, UserRole.ExaminationOfficer, "FORCE_ZERO", "Vé đã khóa một chiều không thể đối soát."),
            default);
        lockedTicket.IsSuccess.Should().BeFalse();
        lockedTicket.Error.Should().StartWith("LOCKED:");
    }

    [Fact(DisplayName = "RT-P0-1..4 & P1-5: Khóa MediaPreCache pre-start trên CheckIn/RefreshUrls, bảo toàn giờ đóng băng khi đổi máy chết nguồn sau hạn gốc, gắn 05-A ngay khi cắt giờ/AI_GRADED, chặn đối soát giữa ca & xóa CheckedInAt vé vắng")]
    public async Task RedTeam_AllFiveFindings_RegressionSuite()
    {
        var start = new DateTime(2026, 12, 30, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(60);

        // 1) P0-1: CheckInExamTicket & RefreshTicketMediaUrls hide MediaPreCache while ExamStartedAt == null
        var fx1 = await SeedFixtureAsync(start, end, sectionMinutes: 20);
        await using (fx1.Db)
        {
            var clock1 = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(1), TimeSpan.Zero));
            var storage1 = new Mock<IStorageService>();
            storage1.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
                .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                    new StoragePresignedDownloadResult($"https://r2.test/{key}", key, start.Add(ttl)));

            (await new UpdateTicketAttendanceCommandHandler(fx1.Db, clock1).Handle(new(fx1.Proctor.Id, fx1.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();

            var preStartCheckIn = await new CheckInExamTicketCommandHandler(fx1.Db, new CheckInExamTicketCommandValidator(), storage1.Object)
                .Handle(new(fx1.Student.Id, fx1.Ticket.Id, "10.0.0.1", start.AddMinutes(1), "BYOD-RTP01-DEV-0001"), default);
            preStartCheckIn.IsSuccess.Should().BeTrue(preStartCheckIn.Error);
            preStartCheckIn.Value.MediaPreCache.Should().BeEmpty();

            var preStartRefresh = await new OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls.RefreshTicketMediaUrlsCommandHandler(fx1.Db, storage1.Object, clock1)
                .Handle(new(fx1.Student.Id, fx1.Ticket.Id, "BYOD-RTP01-DEV-0001", preStartCheckIn.Value.ActiveSessionToken!), default);
            preStartRefresh.IsSuccess.Should().BeTrue(preStartRefresh.Error);
            preStartRefresh.Value.MediaPreCache.Should().BeEmpty();
        }

        // 2) P0-2 & P0-4(a): ForceDeadDeviceReplacement at t=23m when SESSION_INTERRUPTED DetectedAt=10m (< 20m deadline) preserves RESUME_READY + 10m frozen time, and blocks mid-shift ResolveTicketReconciliation
        var fx2 = await SeedFixtureAsync(start, end, sectionMinutes: 20);
        await using (fx2.Db)
        {
            var clock2 = new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero));
            const string devA = "BYOD-RTP02-DEVA-0001";
            const string devB = "BYOD-RTP02-DEVB-0002";

            var checkInA = await new CheckInExamTicketCommandHandler(fx2.Db, new CheckInExamTicketCommandValidator())
                .Handle(new(fx2.Student.Id, fx2.Ticket.Id, "10.0.0.1", start, devA), default);
            (await new UpdateTicketAttendanceCommandHandler(fx2.Db, clock2).Handle(new(fx2.Proctor.Id, fx2.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
            (await new StartExamTicketCommandHandler(fx2.Db).Handle(new(fx2.Student.Id, fx2.Ticket.Id, start, devA, checkInA.Value.ActiveSessionToken!, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

            var incidentId = Guid.NewGuid();
            fx2.Ticket.ResumeState = "HOLD";
            fx2.Ticket.PendingAnswerCount = 1;
            fx2.Db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = incidentId,
                TicketId = fx2.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "FORWARDED",
                DetectedAt = start.AddMinutes(10),
                ReportedAt = start.AddMinutes(10)
            });
            await fx2.Db.SaveChangesAsync();

            clock2.Set(start.AddMinutes(23)); // Past original 08:20 deadline, but DetectedAt was 08:10 (10m remaining!)
            var unlockRes = await new UnlockExamTicketDeviceCommandHandler(fx2.Db, clock2)
                .Handle(new(fx2.Officer.Id, fx2.Ticket.Id, "Máy cũ sập nguồn lúc 08:10 khi thí sinh còn 10 phút làm bài.", ForceDeadDeviceReplacement: true), default);
            unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);
            unlockRes.Value.FreezeApplied.Should().BeTrue();
            unlockRes.Value.Reconciliation05ARequired.Should().BeTrue();

            // P0-4(a): Mid-shift ResolveTicketReconciliation while student is still IN_PROGRESS before Shift.EndTime + 2m MUST be blocked!
            var midShiftResolve = await new ResolveTicketReconciliationCommandHandler(fx2.Db, clock2)
                .Handle(new(fx2.Ticket.Id, fx2.Officer.Id, UserRole.ExaminationOfficer, "GRADE_AS_IS", "Thử đối soát sớm khi sinh viên đang làm bài trên máy mới."), default);
            midShiftResolve.IsSuccess.Should().BeFalse();
            midShiftResolve.Error.Should().Contain("SHIFT_STILL_ACTIVE_FOR_RECONCILIATION");

            // Device B binds at 08:24 and resumes with 10 minutes preserved (new deadline = 08:34)!
            clock2.Set(start.AddMinutes(24));
            var checkInB = await new CheckInExamTicketCommandHandler(fx2.Db, new CheckInExamTicketCommandValidator())
                .Handle(new(fx2.Student.Id, fx2.Ticket.Id, "10.0.0.2", start.AddMinutes(24), devB), default);
            checkInB.IsSuccess.Should().BeTrue(checkInB.Error);

            var resumeB = await new RecoveryHandler(fx2.Db, clock2)
                .Handle(new RecoveryRequest(fx2.Student.Id, fx2.Ticket.Id, new SyncReport(0), DeviceId: devB, SessionToken: checkInB.Value.ActiveSessionToken!, ResumeId: incidentId), default);
            resumeB.IsSuccess.Should().BeTrue(resumeB.Error);

            var resumedTicket = await fx2.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx2.Ticket.Id);
            resumedTicket.ResumeState.Should().Be("ACTIVE");
            resumedTicket.ExamDeadlineUtc.Should().Be(start.AddMinutes(34));
        }

        // 3) P0-3 & P0-4(b): ResumeAsync truncation immediately writes RECONCILIATION_05A_REQUIRED (blocking LockExamTicket & showing on GetShiftOverview before shift close);
        //    APPROVE_RESUME after Shift.EndTime writes RECONCILIATION_05A_REQUIRED; and GRADE_AS_IS settles failed missing rows on Status==LOCKED (!IsLocked)
        var fx3 = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using (fx3.Db)
        {
            var clock3 = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(40), TimeSpan.Zero));
            const string dev3 = "BYOD-RTP03-DEV-0001";
            var ci3 = await new CheckInExamTicketCommandHandler(fx3.Db, new CheckInExamTicketCommandValidator())
                .Handle(new(fx3.Student.Id, fx3.Ticket.Id, "10.0.0.1", start, dev3), default);
            (await new UpdateTicketAttendanceCommandHandler(fx3.Db, new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero))).Handle(new(fx3.Proctor.Id, fx3.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
            (await new StartExamTicketCommandHandler(fx3.Db).Handle(new(fx3.Student.Id, fx3.Ticket.Id, start.AddMinutes(40), dev3, ci3.Value.ActiveSessionToken!, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

            var inc3 = new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = fx3.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "APPROVED",
                DetectedAt = start.AddMinutes(45), // 15m left until 09:00
                ReportedAt = start.AddMinutes(45),
                ResolvedBy = fx3.Officer.Id,
                ResolvedAt = start.AddMinutes(55)
            };
            fx3.Ticket.ResumeState = "RESUME_READY";
            fx3.Db.ExamRecoveryIncidents.Add(inc3);
            await fx3.Db.SaveChangesAsync();

            // Resume at 08:55 -> 08:55 + 15m = 09:10 > 09:00 Shift.EndTime -> truncated by 10m -> MUST immediately emit RECONCILIATION_05A_REQUIRED!
            clock3.Set(start.AddMinutes(55));
            var resumeTrunc = await new RecoveryHandler(fx3.Db, clock3)
                .Handle(new RecoveryRequest(fx3.Student.Id, fx3.Ticket.Id, new SyncReport(0), DeviceId: dev3, SessionToken: ci3.Value.ActiveSessionToken!, ResumeId: inc3.Id), default);
            resumeTrunc.IsSuccess.Should().BeTrue(resumeTrunc.Error);

            var overviewBeforeClose = await new OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview.GetShiftOverviewQueryHandler(fx3.Db, clock3)
                .Handle(new(fx3.Shift.Id, fx3.Officer.Id, UserRole.ExaminationOfficer), default);
            overviewBeforeClose.IsSuccess.Should().BeTrue(overviewBeforeClose.Error);
            overviewBeforeClose.Value.Summary.Pending05AReconciliationCount.Should().Be(1);
            overviewBeforeClose.Value.Students.Single(s => s.TicketId == fx3.Ticket.Id).HasPending05AReconciliation.Should().BeTrue();

            // Now suppose ticket becomes LOCKED (!IsLocked, e.g. DENY_RESUME later) with a failed unverified submission
            fx3.Ticket.Status = ExamTicketStatus.Locked;
            fx3.Ticket.ResumeState = "BLOCKED";
            fx3.Shift.Status = ExamShiftWindow.Completed;
            var failedSub = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx3.Ticket.Id,
                ExamQuestionId = fx3.Question.Id,
                RecordingCount = 1,
                AudioObjectKey = $"official-exams/{fx3.Shift.Id:D}/{fx3.Ticket.Id:D}/missing.webm",
                AudioVerifiedAt = null,
                GradingStatus = "failed",
                RequiresPronunciationReview = true,
                SubmittedAt = start.AddMinutes(56)
            };
            var pendingJob = new GradingJob { Id = Guid.NewGuid(), SubmissionId = failedSub.Id, Status = "pending" };
            fx3.Db.AddRange(failedSub, pendingJob);
            await fx3.Db.SaveChangesAsync();

            clock3.Set(end.AddMinutes(5));
            var resolveLocked = await new ResolveTicketReconciliationCommandHandler(fx3.Db, clock3)
                .Handle(new(fx3.Ticket.Id, fx3.Officer.Id, UserRole.ExaminationOfficer, "CONFIRM_NO_DATA", "Đã kiểm tra, không còn bản ghi có thể khôi phục.", true), default);
            resolveLocked.IsSuccess.Should().BeTrue(resolveLocked.Error);

            var settledLockedTicket = await fx3.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx3.Ticket.Id);
            settledLockedTicket.Status.Should().Be(ExamTicketStatus.Locked);
            settledLockedTicket.IsLocked.Should().BeFalse();

            var settledFailedSub = await fx3.Db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == failedSub.Id);
            settledFailedSub.GradingStatus.Should().Be("audited");
            settledFailedSub.FinalScore.Should().Be(0.00m);
            settledFailedSub.RequiresPronunciationReview.Should().BeFalse();
        }

        // 4) P0-3(a): APPROVE_RESUME right after Shift.EndTime (09:00:05) when DetectedAt=08:45 (< deadline 09:00) MUST emit RECONCILIATION_05A_REQUIRED
        var fx4 = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using (fx4.Db)
        {
            var clock4 = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(40), TimeSpan.Zero));
            const string dev4 = "BYOD-RTP03A-DEV-0001";
            var ci4 = await new CheckInExamTicketCommandHandler(fx4.Db, new CheckInExamTicketCommandValidator())
                .Handle(new(fx4.Student.Id, fx4.Ticket.Id, "10.0.0.1", start, dev4), default);
            (await new UpdateTicketAttendanceCommandHandler(fx4.Db, new MutableTimeProvider(new DateTimeOffset(start, TimeSpan.Zero))).Handle(new(fx4.Proctor.Id, fx4.Ticket.Id, IsPresent: true), default)).IsSuccess.Should().BeTrue();
            (await new StartExamTicketCommandHandler(fx4.Db).Handle(new(fx4.Student.Id, fx4.Ticket.Id, start.AddMinutes(40), dev4, ci4.Value.ActiveSessionToken!, RequireApproval: true), default)).IsSuccess.Should().BeTrue();

            var inc4 = new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = fx4.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "FORWARDED",
                DetectedAt = start.AddMinutes(45),
                ReportedAt = start.AddMinutes(45)
            };
            fx4.Ticket.ResumeState = "HOLD";
            fx4.Db.ExamRecoveryIncidents.Add(inc4);
            await fx4.Db.SaveChangesAsync();

            clock4.Set(end.AddSeconds(5));
            var approveAfterEnd = await new RecoveryHandler(fx4.Db, clock4)
                .Handle(new RecoveryRequest(fx4.Officer.Id, inc4.Id, Decision: new RecoveryDecision("APPROVE_RESUME", "Duyệt ngay sau khi hết giờ ca thi.")), default);
            approveAfterEnd.IsSuccess.Should().BeTrue(approveAfterEnd.Error);

            (await fx4.Db.AuditLogs.AnyAsync(a => a.EntityName == "student_exam_tickets" && a.EntityId == fx4.Ticket.Id && a.Action == "TIME_TRUNCATED_BY_SHIFT_END")).Should().BeTrue();
            (await fx4.Db.AuditLogs.AnyAsync(a => a.EntityName == "student_exam_tickets" && a.EntityId == fx4.Ticket.Id && a.Action == "RECONCILIATION_05A_REQUIRED")).Should().BeTrue();
        }

        // 5) P0-3(c): AI_GRADED ticket that still has an unverified failed submission when shift closes MUST be flagged 05-A
        var fx5 = await SeedFixtureAsync(start, end, sectionMinutes: 30);
        await using (fx5.Db)
        {
            fx5.Ticket.Status = ExamTicketStatus.AiGraded;
            fx5.Ticket.CheckedInAt = start.AddMinutes(-2);
            fx5.Ticket.ExamStartedAt = start;
            fx5.Ticket.SubmittedAt = end.AddMinutes(-5);
            fx5.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx5.Ticket.Id,
                ExamQuestionId = fx5.Question.Id,
                QuestionItemId = fx5.Item1.Id,
                RecordingCount = 1,
                AudioObjectKey = $"official-exams/{fx5.Shift.Id:D}/{fx5.Ticket.Id:D}/unverified-on-aigraded.webm",
                AudioVerifiedAt = null,
                GradingStatus = "failed",
                SubmittedAt = end.AddMinutes(-6)
            });
            await fx5.Db.SaveChangesAsync();

            var clock5 = new MutableTimeProvider(new DateTimeOffset(end.AddMinutes(3), TimeSpan.Zero));
            (await new OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts.CloseDueOfficialShiftsCommandHandler(fx5.Db, clock5)
                .Handle(new(), default)).Should().Be(1);

            (await fx5.Db.AuditLogs.AnyAsync(a => a.EntityName == "student_exam_tickets" && a.EntityId == fx5.Ticket.Id && a.Action == "RECONCILIATION_05A_REQUIRED")).Should().BeTrue();
        }
    }
}
