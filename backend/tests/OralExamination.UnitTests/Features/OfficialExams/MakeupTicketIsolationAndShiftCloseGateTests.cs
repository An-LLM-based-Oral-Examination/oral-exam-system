using System;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.RescheduleTicketForMakeup;
using OralExamination.Application.Features.OfficialExams.Commands.UnpublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class MakeupTicketIsolationAndShiftCloseGateTests
{
    private static readonly Regex KioskArchiveKeyRegex = new("^[a-z0-9_-]{1,128}$", RegexOptions.Compiled);

    private sealed class MutableClock(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _now = initialUtc;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTime utc) => _now = new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"a7-a9-isolation-{Guid.NewGuid():N}")
            .AddInterceptors(new OneWayLockInterceptor())
            .Options);

    [Fact]
    public async Task A7_RescheduleTicketForMakeup_RotatesStorageNamespace_IsolatesAllHistoricalAttemptState_AndPreservesAudit()
    {
        await using var db = CreateDb();
        var t0 = new DateTime(2026, 12, 29, 8, 0, 0, DateTimeKind.Utc);
        var clock = new MutableClock(t0);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.a7@fpt.edu.vn", FullName = "EO A7", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = "dh.a7@fpt.edu.vn", FullName = "DH A7", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.a7@fpt.edu.vn", FullName = "Proctor A7", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.a7@fpt.edu.vn", FullName = "Examiner A7", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.a7@fpt.edu.vn", FullName = "Student A7", StudentCode = "SE189901", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(t0.AddDays(-15)),
            EndDate = DateOnly.FromDateTime(t0.AddDays(30)),
            IsActive = true
        };
        var program = new AcademicProgram { Id = Guid.NewGuid(), Code = "SE", Name = "Software Engineering", IsActive = true };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Software Architecture",
            Credits = 3,
            SemesterId = semester.Id,
            AcademicProgramId = program.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL_STD",
            Name = "Oral Standard",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = deptHead.Id
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = deptHead.Id,
            Name = "SWD392 Official v1",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Section 1",
            DurationMinutes = 30
        };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qType.Id,
            MaxPoints = 10m,
            InputMode = ExamInputMode.VoiceOnly,
            GradingMode = SlotGradingMode.TranscriptRubric
        };
        var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "Rubric 10" };
        var criterion = new RubricCriterion { Id = Guid.NewGuid(), RubricId = rubric.Id, CriterionName = "Accuracy", MaxScore = 10m, Weight = 1m };

        var q1 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Question Set A",
            Content = "Explain CQRS trade-offs.",
            SampleAnswer = new string('A', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };
        var q2 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Question Set B",
            Content = "Explain Outbox pattern.",
            SampleAnswer = new string('B', 60),
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };

        var setA = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "SET-A",
            Status = ExamSetStatus.Official,
            CreatedBy = deptHead.Id,
            IsActive = true
        };
        var setB = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "SET-B",
            Status = ExamSetStatus.Official,
            CreatedBy = deptHead.Id,
            IsActive = true
        };
        var esqA = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = setA.Id, ExamQuestionId = q1.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
        var esqB = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = setB.Id, ExamQuestionId = q2.Id, StructureSlotId = slot.Id, OrderIndex = 1 };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "FE SWD392 FA26",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDistributionMode = ExamDistributionModes.UniquePerStudent,
            ExamDate = DateOnly.FromDateTime(t0),
            Status = "in_progress",
            RequiredSetCount = 2,
            HandedOverAt = t0.AddHours(-2),
            CreatedBy = officer.Id
        };
        var ssA = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setA.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = deptHead.Id, HandedOverAt = t0.AddHours(-2) };
        var ssB = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = setB.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = deptHead.Id, HandedOverAt = t0.AddHours(-2) };

        var shift1 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "BE-301",
            StartTime = t0.AddMinutes(-30),
            EndTime = t0.AddMinutes(30),
            OriginalStartTime = t0.AddMinutes(-30),
            OriginalEndTime = t0.AddMinutes(30),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            PublishedAt = t0.AddMinutes(-30),
            CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled
        };
        var shift2 = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 2",
            RoomLab = "BE-302",
            StartTime = t0.AddHours(2),
            EndTime = t0.AddHours(3),
            OriginalStartTime = t0.AddHours(2),
            OriginalEndTime = t0.AddHours(3),
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true,
            PublishedAt = t0,
            CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled
        };

        var candidate = new OfficialExamCandidate { Id = Guid.NewGuid(), SessionId = session.Id, StudentId = student.Id, ImportedBy = officer.Id };
        const string sameLaptopDeviceId = "BYOD-MAKEUP-LAPTOP-0001";
        var rawTokenShift1 = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = ssA.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = sameLaptopDeviceId,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawTokenShift1),
            DeviceUnlockCount = 2,
            ExamStartedAt = t0.AddMinutes(-25),
            ExamDeadlineUtc = t0.AddMinutes(8),
            CompensatedSeconds = 180,
            ResumeState = "ACTIVE"
        };
        ticket.AssignExamCode("SWD392-FA26-CA1-FE-000001");

        var shift1Namespace = TicketConfiguration.StorageNamespace(ticket);
        KioskArchiveKeyRegex.IsMatch(shift1Namespace).Should().BeTrue();

        var oldHash = new string('a', 64);
        var resumedIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "RESUMED",
            CompensationSeconds = 180,
            DetectedAt = t0.AddMinutes(-20),
            ReportedAt = t0.AddMinutes(-19),
            ResolvedBy = officer.Id,
            ResolvedAt = t0.AddMinutes(-18),
            ConsumedAt = t0.AddMinutes(-17),
            Reason = "Mất điện cục bộ phòng BE-301"
        };
        var lateAllowedIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "UPLOAD_PENDING",
            Status = "LATE_ALLOWED",
            QuestionId = q1.Id,
            CaptureId = oldHash,
            DetectedAt = t0.AddMinutes(-12),
            ReportedAt = t0.AddMinutes(-10),
            ResolvedBy = officer.Id,
            ResolvedAt = t0.AddMinutes(-9),
            Reason = "Cho phép nộp bù ở ca 1"
        };
        var uploadRejectedIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "SYNC_TIMEOUT",
            Status = "UPLOAD_REJECTED",
            QuestionId = q2.Id,
            CaptureId = new string('b', 64),
            DetectedAt = t0.AddMinutes(-8),
            ReportedAt = t0.AddMinutes(-7)
        };
        var resolvedNoRecIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            Kind = "NO_VALID_RECORDING",
            Status = "RESOLVED",
            QuestionId = q1.Id,
            DetectedAt = t0.AddMinutes(-6),
            ReportedAt = t0.AddMinutes(-5),
            ResolvedBy = officer.Id,
            ResolvedAt = t0.AddMinutes(-4)
        };

        db.AddRange(
            officer, deptHead, proctor, examiner, student,
            semester, program, course, qType, structure, section, slot, rubric, criterion,
            q1, q2, setA, setB, esqA, esqB, session, ssA, ssB, shift1, shift2,
            candidate, ticket,
            resumedIncident, lateAllowedIncident, uploadRejectedIncident, resolvedNoRecIncident);

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            EntityName = "ExamRecoveryCause",
            EntityId = resumedIncident.Id,
            UserId = proctor.Id,
            Action = "SYSTEM",
            CreatedAt = t0.AddMinutes(-19)
        });

        // Shift 1 had Proctor physical attendance + 2 device unlocks where count=2 required a device change from sameLaptopDeviceId
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            UserId = proctor.Id,
            Action = "PROCTOR_ATTENDANCE_UPDATED",
            OldValues = "status=SCHEDULED",
            NewValues = "status=IN_PROGRESS;seat_number=1",
            CreatedAt = t0.AddMinutes(-28)
        });
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            UserId = officer.Id,
            Action = "OFFICIAL_TICKET_DEVICE_UNLOCKED",
            NewValues = JsonSerializer.Serialize(new
            {
                shiftId = shift1.Id,
                previousDeviceId = sameLaptopDeviceId,
                deviceUnlockCount = 2,
                deviceChangeRequired = true
            }),
            CreatedAt = t0.AddMinutes(-15)
        });

        // Shift 1 saturated 32 seal anchors
        for (var idx = 0; idx < 32; idx++)
        {
            db.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                EntityName = "StudentExamTicket",
                EntityId = ticket.Id,
                UserId = student.Id,
                Action = "KIOSK_SEAL_ANCHOR",
                NewValues = $"SHIFT1_ANCHOR_{idx:D2}",
                CreatedAt = t0.AddMinutes(-24).AddSeconds(idx)
            });
        }

        await db.SaveChangesAsync();

        // Act 1: EO reschedules ticket for makeup to Shift 2
        var rescheduleHandler = new RescheduleTicketForMakeupCommandHandler(db, clock);
        var makeupRes = await rescheduleHandler.Handle(
            new RescheduleTicketForMakeupCommand(
                officer.Id,
                UserRole.ExaminationOfficer,
                ticket.Id,
                shift2.Id,
                "Hủy kết quả ca 1 do hỏng thiết bị âm thanh giữa chừng, xếp thi bù ca 2"),
            CancellationToken.None);

        makeupRes.IsSuccess.Should().BeTrue(makeupRes.Error);
        var shift2Namespace = makeupRes.Value.Ticket.StorageNamespace;
        shift2Namespace.Should().Be($"{ticket.Id:D}_{shift2.Id:D}");
        shift2Namespace.Should().NotBe(shift1Namespace);
        KioskArchiveKeyRegex.IsMatch(shift2Namespace!).Should().BeTrue();

        // Verify all 4 historical incidents are marked VOIDED_MAKEUP while AuditLogs keep VoidedSnapshot + per-incident history
        var allIncidents = await db.ExamRecoveryIncidents.AsNoTracking().Where(i => i.TicketId == ticket.Id).ToListAsync();
        allIncidents.Should().HaveCount(4);
        allIncidents.Should().OnlyContain(i => i.Status == RecoveryGate.VoidedMakeupStatus);
        (await db.OperationalIncidents().Where(i => i.TicketId == ticket.Id).CountAsync()).Should().Be(0);

        var voidAudit = await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.Action == "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP" && a.EntityId == ticket.Id);
        voidAudit.NewValues.Should().Contain("\"CompensationSeconds\":180");
        voidAudit.NewValues.Should().Contain("\"Status\":\"RESUMED\"");
        voidAudit.NewValues.Should().Contain("\"Status\":\"LATE_ALLOWED\"");
        voidAudit.NewValues.Should().Contain("\"Status\":\"UPLOAD_REJECTED\"");

        var archiveInbox = await new RecoveryHandler(db, clock).Handle(
            new IncidentInbox(officer.Id, History: true),
            CancellationToken.None);
        archiveInbox.IsSuccess.Should().BeTrue(archiveInbox.Error);
        using (var archiveDoc = JsonDocument.Parse(JsonSerializer.Serialize(archiveInbox.Value)))
        {
            var rows = archiveDoc.RootElement.EnumerateArray().ToList();
            rows.Should().HaveCount(4);
            foreach (var row in rows)
            {
                row.GetProperty("Status").GetString().Should().Be(RecoveryGate.VoidedMakeupStatus);
                row.GetProperty("ShiftId").GetGuid().Should().Be(shift1.Id);
                row.GetProperty("RoomLab").GetString().Should().Be("BE-301");
                row.GetProperty("ShiftName").GetString().Should().Be("Ca 1");
                row.GetProperty("SeatNumber").GetInt32().Should().Be(1);
            }
        }

        // Active inboxes (non-archive, summary, and Shift 2 room monitor) must return empty for Shift 2
        var activeOfficerInbox = await new RecoveryHandler(db, clock).Handle(
            new IncidentInbox(officer.Id, History: false),
            CancellationToken.None);
        activeOfficerInbox.IsSuccess.Should().BeTrue(activeOfficerInbox.Error);
        JsonSerializer.Serialize(activeOfficerInbox.Value).Should().Be("[]");

        var summaryInbox = await new RecoveryHandler(db, clock).Handle(
            new IncidentInbox(officer.Id, Summary: true),
            CancellationToken.None);
        summaryInbox.IsSuccess.Should().BeTrue(summaryInbox.Error);
        JsonSerializer.Serialize(summaryInbox.Value).Should().Be("[]");

        var shift2RoomInbox = await new RecoveryHandler(db, clock).Handle(
            new IncidentInbox(proctor.Id, Room: shift2.Id),
            CancellationToken.None);
        shift2RoomInbox.IsSuccess.Should().BeTrue(shift2RoomInbox.Error);
        JsonSerializer.Serialize(shift2RoomInbox.Value).Should().Be("[]");

        // Pre-open coordination on Shift 2 (KT-03 Unpublish + seat update) must NOT be poisoned by Shift 1's voided incidents/attendance,
        // while physical ticket deletion / shift cancellation that would destroy Shift 1's audit records MUST be blocked!
        var unpublishShift2 = await new UnpublishExamShiftCommandHandler(db, clock).Handle(
            new UnpublishExamShiftCommand(shift2.Id, officer.Id, UserRole.ExaminationOfficer),
            CancellationToken.None);
        unpublishShift2.IsSuccess.Should().BeTrue(unpublishShift2.Error);

        var seatChangeRes = await new UpdateExamTicketCommandHandler(db, clock).Handle(
            new UpdateExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id, shift2.Id, SeatNumber: 5, Reason: "Xếp lại ghế ở ca thi bù"),
            CancellationToken.None);
        seatChangeRes.IsSuccess.Should().BeTrue(seatChangeRes.Error);
        seatChangeRes.Value.SeatNumber.Should().Be(5);
        seatChangeRes.Value.StorageNamespace.Should().Be(shift2Namespace);

        var hardDeleteBlocked = await new DeleteExamTicketCommandHandler(db).Handle(
            new DeleteExamTicketCommand(officer.Id, UserRole.ExaminationOfficer, ticket.Id),
            CancellationToken.None);
        hardDeleteBlocked.IsSuccess.Should().BeFalse();
        hardDeleteBlocked.Error.Should().Contain("MAKEUP_AUDIT_HISTORY_PROTECTED");

        var cancelShift2Blocked = await new UpdateExamShiftStatusCommandHandler(db, clock).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift2.Id, ExamShiftWindow.Cancelled, "Thử hủy phòng chứa vé thi bù"),
            CancellationToken.None);
        cancelShift2Blocked.IsSuccess.Should().BeFalse();
        cancelShift2Blocked.Error.Should().Contain("MAKEUP_AUDIT_HISTORY_PROTECTED");

        // Restore seat 1 & published state on Shift 2 before running live Shift 2 exam assertions
        var restoreSeat = await db.StudentExamTickets.SingleAsync(t => t.Id == ticket.Id);
        restoreSeat.SeatNumber = 1;
        shift2.IsExamPublished = true;
        shift2.PublishedAt = t0;
        await db.SaveChangesAsync();

        // Act 2: Advance clock into Shift 2 and verify clean isolation across every Kiosk & Backend gate
        var shift2Now = t0.AddHours(2).AddMinutes(5);
        clock.Set(shift2Now);
        shift1.Status = ExamShiftWindow.Completed;
        shift2.Status = ExamShiftWindow.InProgress;

        var trackedTicket = await db.StudentExamTickets.SingleAsync(t => t.Id == ticket.Id);
        var rawTokenShift2 = OfficialExamDeviceGuard.GenerateSessionToken();
        trackedTicket.Status = ExamTicketStatus.InProgress;
        trackedTicket.DeviceId = sameLaptopDeviceId;
        trackedTicket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawTokenShift2);
        trackedTicket.ExamStartedAt = shift2Now.AddMinutes(-2);
        trackedTicket.ExamDeadlineUtc = shift2Now.AddMinutes(28);
        await db.SaveChangesAsync();

        // 2a. Old LATE_ALLOWED & UPLOAD_REJECTED permits/locks do not leak into Shift 2 (verified via Approval + public UploadAuthorization gate)
        (await RecoveryGate.Approval(db, ticket.Id, q1.Id, null, oldHash, CancellationToken.None)).Should().BeNull();
        (await RecoveryGate.BlocksTransfer(db, ticket.Id, CancellationToken.None)).Should().BeFalse();

        var storageMock = new Mock<IStorageService>();
        storageMock
            .Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, string _, TimeSpan ttl, string? _, CancellationToken _) =>
                new StoragePresignedUploadResult(key, "https://r2.test/upload", shift2Now.Add(ttl), new System.Collections.Generic.Dictionary<string, string>()));
        var newAnswerShaBase64 = Convert.ToBase64String(Enumerable.Repeat((byte)0x5C, 32).ToArray());
        var uploadAuthRes = await new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storageMock.Object, clock: clock).Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(
                student.Id,
                ticket.Id,
                q2.Id,
                FollowUpIndex: 0,
                ExpectedSha256Base64: newAnswerShaBase64,
                DeviceId: sameLaptopDeviceId,
                KioskSessionToken: rawTokenShift2,
                AtUtc: shift2Now),
            CancellationToken.None);
        uploadAuthRes.IsSuccess.Should().BeTrue(uploadAuthRes.Error);

        // 2b. Workstation & TicketState queries expose new StorageNamespace and do NOT leak Shift 1's FREEZE RecoveryMode
        var wsValidator = new InlineValidator<GetMyWorkstationTicketQuery>();
        var wsRes = await new GetMyWorkstationTicketQueryHandler(db, wsValidator).Handle(
            new GetMyWorkstationTicketQuery(student.Id, "127.0.0.1", shift2Now, sameLaptopDeviceId, rawTokenShift2, KioskSecurityOptions.DefaultMinimumSupportedVersion),
            CancellationToken.None);
        wsRes.IsSuccess.Should().BeTrue(wsRes.Error);
        wsRes.Value.StorageNamespace.Should().Be(shift2Namespace);
        wsRes.Value.RecoveryMode.Should().BeNull();
        wsRes.Value.FrozenRemainingSeconds.Should().BeNull();

        var stateRes = await new GetOfficialExamTicketStateQueryHandler(db, clock: clock).Handle(
            new GetOfficialExamTicketStateQuery(student.Id, ticket.Id, sameLaptopDeviceId, rawTokenShift2, KioskSecurityOptions.DefaultMinimumSupportedVersion),
            CancellationToken.None);
        stateRes.IsSuccess.Should().BeTrue(stateRes.Error);
        stateRes.Value.StorageNamespace.Should().Be(shift2Namespace);
        stateRes.Value.RecoveryMode.Should().BeNull();

        // 2d. Recovery sync endpoint returns storageNamespace, 0 operational incidents, and accepts new seal anchor despite Shift 1's 32 anchors
        var shift2SealKey = new string('K', 124);
        var syncRes = await new RecoveryHandler(db, clock).Handle(
            new RecoveryRequest(
                student.Id,
                ticket.Id,
                Report: new SyncReport(0, SealKey: shift2SealKey),
                DeviceId: sameLaptopDeviceId,
                SessionToken: rawTokenShift2),
            CancellationToken.None);
        syncRes.IsSuccess.Should().BeTrue(syncRes.Error);
        var syncJson = JsonSerializer.Serialize(syncRes.Value);
        syncJson.Should().Contain($"\"storageNamespace\":\"{shift2Namespace}\"");
        syncJson.Should().Contain("\"recoveryMode\":\"NONE\"");
        syncJson.Should().Contain("\"incidents\":[]");
        (await db.AuditLogs.CountAsync(a =>
            a.EntityId == ticket.Id && a.Action == "KIOSK_SEAL_ANCHOR" && a.CreatedAt >= trackedTicket.ExamStartedAt.Value))
            .Should().Be(1);

        // 2e. Device unlock in Shift 2 (even on same clock tick as voidAudit) with shiftId = shift2.Id is isolated by shiftId, not shadowed by Shift 1's count=2 log
        trackedTicket.DeviceId = null;
        trackedTicket.DeviceSessionTokenHash = null;
        trackedTicket.DeviceUnlockCount = 1;
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            UserId = officer.Id,
            Action = "OFFICIAL_TICKET_DEVICE_UNLOCKED",
            NewValues = JsonSerializer.Serialize(new
            {
                shiftId = shift2.Id,
                previousDeviceId = sameLaptopDeviceId,
                deviceUnlockCount = 1,
                deviceChangeRequired = false
            }),
            CreatedAt = voidAudit.CreatedAt
        });
        await db.SaveChangesAsync();

        var revokedInShift2 = await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
            db,
            trackedTicket,
            sameLaptopDeviceId,
            isSealedRetry: false,
            CancellationToken.None);
        revokedInShift2.Should().BeFalse();

        // 2f. After submitting Shift 2 answer, submission-status issues RequiredAnswers manifest (not blocked by Shift 1's voided UPLOAD_REJECTED)
        trackedTicket.Status = ExamTicketStatus.Submitted;
        trackedTicket.SubmittedAt = shift2Now.AddMinutes(10);
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = q2.Id,
            FollowUpIndex = 0,
            IsFollowUp = false,
            AudioObjectKey = $"official-exams/{shift2.Id:D}/{ticket.Id:D}/01_SE189901_Q01_F0.webm",
            AudioHashSha256 = new string('d', 64),
            AudioVerifiedAt = shift2Now.AddMinutes(9),
            RecordingCount = 1,
            RecordingFinalized = true,
            GradingStatus = "pending",
            SubmittedAt = shift2Now.AddMinutes(9)
        });
        await db.SaveChangesAsync();

        var statusRes = await new GetOfficialExamSubmissionStatusQueryHandler(db).Handle(
            new GetOfficialExamSubmissionStatusQuery(student.Id, ticket.Id),
            CancellationToken.None);
        statusRes.IsSuccess.Should().BeTrue(statusRes.Error);
        statusRes.Value.StorageNamespace.Should().Be(shift2Namespace);
        statusRes.Value.RequiredAnswers.Should().NotBeNull();
        statusRes.Value.RequiredAnswers.Should().ContainSingle(r => r.QuestionId == q2.Id && r.State == "RECEIVED");
    }

    [Fact]
    public async Task A9_BlocksClose_And_ManualShiftClose_ProtectCompensatedTicketWithoutLastSyncAt()
    {
        await using var db = CreateDb();
        var baseNow = new DateTime(2026, 12, 29, 10, 1, 0, DateTimeKind.Utc);
        var clock = new MutableClock(baseNow);
        var shiftStart = baseNow.AddMinutes(-51);
        var shiftEnd = baseNow.AddMinutes(-1);

        var officer = new User { Id = Guid.NewGuid(), Email = "eo.a9@fpt.edu.vn", FullName = "EO A9", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = "pr.a9@fpt.edu.vn", FullName = "Proctor A9", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = "ex.a9@fpt.edu.vn", FullName = "Examiner A9", Role = UserRole.Lecturer, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = "sv.a9@fpt.edu.vn", FullName = "Student A9", StudentCode = "SE189902", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(shiftStart.AddDays(-10)),
            EndDate = DateOnly.FromDateTime(shiftEnd.AddDays(20)),
            IsActive = true
        };
        var course = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", Credits = 3, SemesterId = semester.Id, IsActive = true };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE SWD392",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = DateOnly.FromDateTime(shiftStart),
            Status = "in_progress",
            CreatedBy = officer.Id
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "BE-401",
            StartTime = shiftStart,
            EndTime = shiftEnd,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            MaxSeats = 24,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            PublishedAt = shiftStart
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "BYOD-A9-DEVICE-0001",
            ExamStartedAt = shiftStart.AddMinutes(5),
            ExamDeadlineUtc = shiftEnd.AddMinutes(2),
            CompensatedSeconds = 120,
            PendingAnswerCount = 0,
            LastSyncAt = null,
            ResumeState = "ACTIVE"
        };

        db.AddRange(officer, proctor, examiner, student, semester, course, session, shift, ticket);
        await db.SaveChangesAsync();

        // 1. While inside compensated deadline + 120s grace (LastSyncAt == null), BlocksClose must return true
        var duringCompensatedWindow = shiftEnd.AddMinutes(1);
        (await RecoveryGate.BlocksClose(db, shift.Id, CancellationToken.None, duringCompensatedWindow)).Should().BeTrue();

        var duringGraceWindow = ticket.ExamDeadlineUtc!.Value.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds - 5);
        (await RecoveryGate.BlocksClose(db, shift.Id, CancellationToken.None, duringGraceWindow)).Should().BeTrue();

        // Manual shift close at clock=10:01 (inside ExamDeadlineUtc 10:01 + 120s grace = 10:03) must also be rejected with CONFLICT
        var manualCloseBlocked = await new UpdateExamShiftStatusCommandHandler(db, clock).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Completed),
            CancellationToken.None);
        manualCloseBlocked.IsSuccess.Should().BeFalse();
        manualCloseBlocked.Error.Should().StartWith("CONFLICT:");

        // 2. Once past ExamDeadlineUtc + 120s grace, both BlocksClose and manual shift close unblock cleanly
        var afterGraceWindow = ticket.ExamDeadlineUtc.Value.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds + 1);
        clock.Set(afterGraceWindow);
        (await RecoveryGate.BlocksClose(db, shift.Id, CancellationToken.None, afterGraceWindow)).Should().BeFalse();
        var manualCloseAllowed = await new UpdateExamShiftStatusCommandHandler(db, clock).Handle(
            new UpdateExamShiftStatusCommand(officer.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Completed),
            CancellationToken.None);
        manualCloseAllowed.IsSuccess.Should().BeTrue(manualCloseAllowed.Error);
    }
}
