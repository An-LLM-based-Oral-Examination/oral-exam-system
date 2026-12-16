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
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.KioskEmergencyExit;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Mf04RuntimeProctorAuditRegressionTests
{
    private const string DeviceA = "BYOD-AUDIT-RUNTIME-DEVICE-01";
    private const string SessionTokenA = "audit-runtime-session-token-0001";
    private static readonly byte[] ValidJpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private sealed class FixedTimeProvider(DateTimeOffset nowUtc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => nowUtc;
    }

    private static OralExamDbContext CreateDb() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"mf04-runtime-audit-{Guid.NewGuid():N}")
            .Options);

    private static async Task<(
        User Officer,
        User Proctor,
        User Student,
        Course Course,
        ExamStructureSection Section,
        ExamStructureSlot Slot,
        ExamQuestion Question,
        ExamQuestionItem QuestionItem,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket)> SeedScenarioAsync(
        OralExamDbContext db,
        DateTime nowUtc,
        string archetypeCode = QuestionArchetype.StimulusMultiOral,
        string questionTypeCode = "CUSTOM_LISTEN",
        bool examStarted = false,
        string? itemTtsKey = null,
        bool includeQuestionAudio = true,
        int? prepSeconds = null,
        int? maxAudioPlays = 2)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "SV Audit", StudentCode = "SE181234", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = new(2026, 12, 31), IsActive = true };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = semester.Id, IsActive = true };
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = questionTypeCode,
            Name = "Loại câu hỏi tùy chỉnh",
            ArchetypeCode = archetypeCode,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = officer.Id
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Content", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = officer.Id,
            Name = "Blueprint",
            StructureKind = ExamStructureKind.Official,
            Version = 1,
            TotalQuestions = 1,
            DurationMinutes = 20,
            IsActive = true
        };
        var section = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Phần 1",
            DurationMinutes = 20,
            HasStrictSlotTimers = false
        };
        var slot = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            SectionId = section.Id,
            GlobalOrderIndex = 1,
            SlotOrderInSection = 1,
            QuestionTypeId = qType.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 10m,
            InputMode = ExamInputMode.VoiceWithTranscriptEdit,
            TranscriptBufferSeconds = 60,
            PrepSeconds = prepSeconds,
            MinSubItems = 1,
            MaxSubItems = 5,
            MaxAudioPlays = maxAudioPlays,
            GradingMode = SlotGradingMode.TranscriptRubric
        };
        var item1 = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            OrderIndex = 1,
            PromptText = "Câu hỏi con bí mật #1",
            InternalWeight = 1m,
            PromptTtsAudioKey = itemTtsKey
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Title = "Tiêu đề đề thi bí mật",
            Content = "Nội dung đề thi bí mật cần che ở Lobby",
            ImageUrl = "/uploads/secret.png",
            ImageDescription = "Mô tả hình bí mật",
            AudioObjectKey = includeQuestionAudio ? $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3" : null,
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            IsPaperCopy = true,
            IsActive = true,
            Items = [item1]
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            SetCode = "SET-AUDIT-01",
            Status = ExamSetStatus.Official,
            IsActive = true,
            CreatedBy = officer.Id
        };
        var esq = new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = question.Id,
            StructureSlotId = slot.Id,
            OrderIndex = 1
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "Final Audit",
            ExamDate = DateOnly.FromDateTime(nowUtc),
            Status = "in_progress"
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            HandedOverBy = officer.Id,
            HandedOverAt = nowUtc.AddHours(-1)
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca Audit",
            RoomLab = "Lab 101",
            StartTime = nowUtc.AddMinutes(-10),
            EndTime = nowUtc.AddMinutes(50),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            ProctorUserId = proctor.Id,
            CertificateHash = "sha256-secret-cert-hash-001",
            MaxSeats = 24
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.InProgress,
            DeviceId = DeviceA,
            DeviceLockedAt = nowUtc.AddMinutes(-5),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(SessionTokenA),
            ExamStartedAt = examStarted ? nowUtc.AddMinutes(-4) : null,
            ExamDeadlineUtc = examStarted ? nowUtc.AddMinutes(16) : null
        };

        db.AddRange(officer, proctor, student, semester, course, qType, rubric, structure, section, slot, question, examSet, esq, session, sessionSet, shift, ticket);
        await db.SaveChangesAsync();
        return (officer, proctor, student, course, section, slot, question, item1, shift, ticket);
    }

    [Fact(DisplayName = "RT-01 (#215-🔴1): Lobby (ExamStartedAt == null) giữ Questions.Count > 0 + MediaPreCache nhưng redact toàn bộ nội dung đề")]
    public async Task GetMyWorkstationTicket_BeforeStart_RedactsPromptWhileKeepingLobbyCompatibility()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        var (_, _, student, _, _, _, question, _, _, ticket) = await SeedScenarioAsync(db, nowUtc, examStarted: false);

        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, TimeSpan ttl, CancellationToken _) =>
                new StoragePresignedDownloadResult($"https://r2.test/{key}", key, nowUtc.Add(ttl)));

        var handler = new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator(), storage.Object);

        var lobbyRes = await handler.Handle(new(student.Id, "10.0.0.1", nowUtc, DeviceA, SessionTokenA), default);
        lobbyRes.IsSuccess.Should().BeTrue(lobbyRes.Error);
        lobbyRes.Value.MediaPreCache.Should().HaveCount(1, "Desktop Kiosk v2.0 needs mediaPreCache in Lobby");
        var lobbyQ = lobbyRes.Value.Questions.Should().ContainSingle().Subject;
        lobbyQ.QuestionId.Should().Be(question.Id);
        lobbyQ.Title.Should().Be("Nội dung đang chờ bắt đầu");
        lobbyQ.Content.Should().BeEmpty();
        lobbyQ.ImageUrl.Should().BeNull();
        lobbyQ.ImageDescription.Should().BeNull();
        lobbyQ.AudioPresignedUrl.Should().BeNull();
        lobbyQ.AuthoringConfigJson.Should().BeNull();
        lobbyQ.Items.Should().BeEmpty();

        // Khi ExamStartedAt != null -> trả trọn nội dung đề
        ticket.ExamStartedAt = nowUtc;
        ticket.ExamDeadlineUtc = nowUtc.AddMinutes(20);
        await db.SaveChangesAsync();

        var startedRes = await handler.Handle(new(student.Id, "10.0.0.1", nowUtc.AddSeconds(2), DeviceA, SessionTokenA), default);
        startedRes.IsSuccess.Should().BeTrue(startedRes.Error);
        var startedQ = startedRes.Value.Questions.Should().ContainSingle().Subject;
        startedQ.Title.Should().Be("Tiêu đề đề thi bí mật");
        startedQ.Content.Should().Be("Nội dung đề thi bí mật cần che ở Lobby");
        startedQ.AudioPresignedUrl.Should().NotBeNullOrWhiteSpace();
        startedQ.Items.Should().ContainSingle();
    }

    [Fact(DisplayName = "RT-02 (#215-🔴2 & 🟡6): CreateQuestionAudioUploadAuthorization ghi fencing AuditLog, không xóa R2 khi đã niêm phong & ép PrepSeconds trên Code tùy chỉnh")]
    public async Task CreateQuestionAudioUploadAuthorization_RespectsPrepGuardOnCustomCodeAndWritesFencingAudit()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        var (_, _, student, _, section, slot, question, item1, _, ticket) = await SeedScenarioAsync(
            db, nowUtc, questionTypeCode: "MY_NEW_CUSTOM_TYPE", examStarted: true, prepSeconds: 30);

        var secState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1200,
            StartedAt = nowUtc.AddSeconds(-10),
            DeadlineUtc = nowUtc.AddMinutes(19)
        };
        db.TicketSectionStates.Add(secState);
        db.TicketSlotStates.Add(new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = secState.Id,
            SlotId = slot.Id,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = 300,
            StartedAt = nowUtc.AddSeconds(-10),
            DeadlineUtc = nowUtc.AddSeconds(290)
        });
        await db.SaveChangesAsync();

        var storage = new Mock<IStorageService>(MockBehavior.Strict);
        var handler = new CreateQuestionAudioUploadAuthorizationCommandHandler(db, storage.Object);

        // 1. Đang trong 30s prep (mới qua 10s) -> phải trả SLOT_PREPARING dù Code tùy chỉnh không nằm trong danh sách cũ
        var prepRes = await handler.Handle(
            new(student.Id, ticket.Id, question.Id, 0, null, DeviceA, SessionTokenA, nowUtc, item1.Id), default);
        prepRes.IsSuccess.Should().BeFalse();
        prepRes.Error.Should().Be(OfficialExamErrors.Preparing);

        // 1b. Sau khi hết prep, cấp quyền tải lên ghi fencing AuditLog KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED
        storage.Setup(s => s.DeleteObjectAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        storage.Setup(s => s.CreatePresignedUploadUrlAsync(It.IsAny<string>(), "audio/webm", It.IsAny<TimeSpan>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string key, string ct, TimeSpan ttl, string? _, CancellationToken _) =>
                new StoragePresignedUploadResult($"https://r2.test/put/{key}", key, nowUtc.Add(ttl), new Dictionary<string, string> { ["Content-Type"] = ct }));
        var okAuth = await handler.Handle(
            new(student.Id, ticket.Id, question.Id, 0, null, DeviceA, SessionTokenA, nowUtc.AddSeconds(31), item1.Id), default);
        okAuth.IsSuccess.Should().BeTrue(okAuth.Error);
        (await db.AuditLogs.CountAsync(a =>
            a.Action == CreateQuestionAudioUploadAuthorizationCommandHandler.QuestionAudioUploadAuthorizedAction
            && a.EntityId == ticket.Id)).Should().Be(1);

        // 2. Sau khi hết prep, nếu đã có submission AudioVerifiedAt != null -> chặn AudioAlreadySealed và không gọi thêm DeleteObjectAsync
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            QuestionItemId = item1.Id,
            FollowUpIndex = 0,
            AudioVerifiedAt = nowUtc.AddSeconds(35),
            GradingStatus = "pending"
        });
        await db.SaveChangesAsync();

        var sealedRes = await handler.Handle(
            new(student.Id, ticket.Id, question.Id, 0, null, DeviceA, SessionTokenA, nowUtc.AddSeconds(40), item1.Id), default);
        sealedRes.IsSuccess.Should().BeFalse();
        sealedRes.Error.Should().Be(OfficialExamErrors.AudioAlreadySealed);
        storage.Verify(s => s.DeleteObjectAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "RT-03 (#215-🔴3): Heartbeat giữ ShouldTerminateExam=false trong 5s ân hạn sau ExamDeadlineUtc/EndTime và true sau +5s")]
    public async Task KioskHeartbeat_GrantsFiveSecondGraceBeforeTerminatingExam()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        var (_, _, student, _, _, _, _, _, shift, ticket) = await SeedScenarioAsync(db, nowUtc, examStarted: true);
        ticket.ExamDeadlineUtc = nowUtc.AddMinutes(10);
        shift.EndTime = nowUtc.AddMinutes(10);
        await db.SaveChangesAsync();

        var atDeadline = await new KioskHeartbeatCommandHandler(db, new FixedTimeProvider(ticket.ExamDeadlineUtc.Value))
            .Handle(new(student.Id, ticket.Id, DeviceA, SessionTokenA, "2.0.0", "10.0.0.1"), default);
        atDeadline.IsSuccess.Should().BeTrue(atDeadline.Error);
        atDeadline.Value.ShouldTerminateExam.Should().BeFalse();

        var withinGrace = await new KioskHeartbeatCommandHandler(db, new FixedTimeProvider(ticket.ExamDeadlineUtc.Value.AddSeconds(4)))
            .Handle(new(student.Id, ticket.Id, DeviceA, SessionTokenA, "2.0.0", "10.0.0.1"), default);
        withinGrace.IsSuccess.Should().BeTrue(withinGrace.Error);
        withinGrace.Value.ShouldTerminateExam.Should().BeFalse();

        var pastGrace = await new KioskHeartbeatCommandHandler(db, new FixedTimeProvider(ticket.ExamDeadlineUtc.Value.AddSeconds(6)))
            .Handle(new(student.Id, ticket.Id, DeviceA, SessionTokenA, "2.0.0", "10.0.0.1"), default);
        pastGrace.IsSuccess.Should().BeTrue(pastGrace.Error);
        pastGrace.Value.ShouldTerminateExam.Should().BeTrue();
    }

    [Fact(DisplayName = "RT-04 (#215-🔴6): AUDIO_PROMPT_ORAL thiếu PromptTtsAudioKey vẫn giữ PromptText cho TTS & ConsumeSlotAudioPlay trừ lượt bình thường")]
    public async Task AudioPromptOral_WithoutPreGeneratedR2Audio_RetainsFallbackTextAndTracksPlayLimit()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        var (_, _, student, _, section, slot, _, _, _, ticket) = await SeedScenarioAsync(
            db, nowUtc,
            archetypeCode: QuestionArchetype.AudioPromptOral,
            questionTypeCode: "PART4C_CUSTOM",
            examStarted: true,
            itemTtsKey: null,
            includeQuestionAudio: false,
            maxAudioPlays: 1);

        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1200,
            StartedAt = nowUtc.AddMinutes(-2),
            DeadlineUtc = nowUtc.AddMinutes(18)
        });
        await db.SaveChangesAsync();

        var ws = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator())
            .Handle(new(student.Id, "10.0.0.1", nowUtc, DeviceA, SessionTokenA), default);
        ws.IsSuccess.Should().BeTrue(ws.Error);
        ws.Value.Questions!.Single().Items!.Single().PromptText.Should().Be("Câu hỏi con bí mật #1");

        var consumeHandler = new ConsumeSlotAudioPlayCommandHandler(db, new FixedTimeProvider(nowUtc));
        var play1 = await consumeHandler.Handle(new(student.Id, ticket.Id, slot.Id, Guid.NewGuid(), DeviceA, SessionTokenA), default);
        play1.IsSuccess.Should().BeTrue(play1.Error);
        play1.Value.AudioPlayCount.Should().Be(1);
        play1.Value.RemainingAudioPlays.Should().Be(0);

        var play2 = await consumeHandler.Handle(new(student.Id, ticket.Id, slot.Id, Guid.NewGuid(), DeviceA, SessionTokenA), default);
        play2.IsSuccess.Should().BeFalse();
        play2.Error.Should().Be(OfficialExamErrors.AudioPlayLimitExceeded);
    }

    [Fact(DisplayName = "RT-05 (#215-🔴7 & /teamwork #2): Hoàn tác điểm danh chặn khi đã gắn BYOD; khi chưa gắn sẽ xóa sạch ảnh/xác minh & thu hồi challenge; Unlock cũng thu hồi challenge; Proctor không thấy CertificateHash")]
    public async Task AttendanceUndo_UnlockRevokesChallenges_AndProctorCertificateHashRedaction()
    {
        await using var db = CreateDb();
        var nowUtc = DateTime.UtcNow;
        var (officer, proctor, _, _, _, _, _, _, shift, ticket) = await SeedScenarioAsync(db, nowUtc, examStarted: false);

        var openChallenge = new KioskEmergencyExitChallenge
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            IssuedBy = officer.Id,
            DeviceId = DeviceA,
            KioskSessionTokenHash = ticket.DeviceSessionTokenHash!,
            ChallengeHash = new string('b', 64),
            Reason = "Test emergency exit revoke",
            CreatedAt = nowUtc.AddMinutes(-1),
            ExpiresAt = nowUtc.AddMinutes(2)
        };
        db.KioskEmergencyExitChallenges.Add(openChallenge);
        await db.SaveChangesAsync();

        // 1. EO UnlockDevice -> thu hồi openChallenge
        var unlockRes = await new UnlockExamTicketDeviceCommandHandler(db, new FixedTimeProvider(nowUtc))
            .Handle(new(officer.Id, ticket.Id, "Máy sinh viên bị đứng màn hình cần mở khóa chuyển máy."), default);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);
        (await db.KioskEmergencyExitChallenges.AsNoTracking().SingleAsync(c => c.Id == openChallenge.Id)).RevokedAt.Should().NotBeNull();

        // 2. Vé đã bắt đầu đồng hồ (ExamStartedAt != null) -> hoàn tác điểm danh phải chặn 409
        ticket.DeviceUnlockCount = 0;
        ticket.ExamStartedAt = nowUtc.AddMinutes(-2);
        await db.SaveChangesAsync();
        var attendanceHandler = new UpdateTicketAttendanceCommandHandler(db);
        var blockedUndo = await attendanceHandler.Handle(new(proctor.Id, ticket.Id, IsPresent: false), default);
        blockedUndo.IsSuccess.Should().BeFalse();
        blockedUndo.Error.Should().StartWith("CONFLICT:");

        // 3. Vé mới gắn DeviceId ở phòng chờ (ExamStartedAt == null && DeviceUnlockCount == 0) -> hoàn tác xóa sạch DeviceId/SessionToken/CheckInPhoto/DirectCheckInVerification & thu hồi challenge
        ticket.ExamStartedAt = null;
        ticket.DeviceId = DeviceA;
        ticket.DeviceLockedAt = nowUtc.AddMinutes(-3);
        ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(SessionTokenA);
        ticket.CheckedInAt = nowUtc.AddMinutes(-3);
        ticket.CheckInPhotoObjectKey = "official-exams/photo.jpg";
        ticket.CheckInPhotoSha256 = new string('a', 64);
        ticket.CheckInPhotoCapturedAt = nowUtc.AddMinutes(-3);
        ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.Pending;
        ticket.DirectCheckInVerificationRequestedAt = nowUtc.AddMinutes(-2);
        ticket.DirectCheckInVerificationReason = "Camera error";
        var secondChallenge = new KioskEmergencyExitChallenge
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            IssuedBy = officer.Id,
            DeviceId = DeviceA,
            KioskSessionTokenHash = "hash",
            ChallengeHash = "hash2",
            Reason = "Pending challenge before undo",
            CreatedAt = nowUtc,
            ExpiresAt = nowUtc.AddMinutes(2)
        };
        db.KioskEmergencyExitChallenges.Add(secondChallenge);
        await db.SaveChangesAsync();

        var undoOk = await attendanceHandler.Handle(new(proctor.Id, ticket.Id, IsPresent: false), default);
        undoOk.IsSuccess.Should().BeTrue(undoOk.Error);
        var reverted = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id);
        reverted.Status.Should().Be(ExamTicketStatus.Scheduled);
        reverted.DeviceId.Should().BeNull();
        reverted.DeviceLockedAt.Should().BeNull();
        reverted.DeviceSessionTokenHash.Should().BeNull();
        reverted.CheckInPhotoObjectKey.Should().BeNull();
        reverted.CheckInPhotoCapturedAt.Should().BeNull();
        reverted.DirectCheckInVerificationStatus.Should().Be(DirectCheckInVerificationStatus.None);
        (await db.KioskEmergencyExitChallenges.AsNoTracking().SingleAsync(c => c.Id == secondChallenge.Id)).RevokedAt.Should().NotBeNull();

        // 4. GetShiftOverview ẩn CertificateHash đối với Proctor, giữ nguyên cho EO
        var overviewHandler = new GetShiftOverviewQueryHandler(db, new FixedTimeProvider(nowUtc));
        var proctorOverview = await overviewHandler.Handle(new(shift.Id, proctor.Id, UserRole.Proctor), default);
        proctorOverview.IsSuccess.Should().BeTrue(proctorOverview.Error);
        proctorOverview.Value.CertificateHash.Should().BeNull();

        var eoOverview = await overviewHandler.Handle(new(shift.Id, officer.Id, UserRole.ExaminationOfficer), default);
        eoOverview.IsSuccess.Should().BeTrue(eoOverview.Error);
        eoOverview.Value.CertificateHash.Should().Be("sha256-secret-cert-hash-001");
        eoOverview.Value.Students.Should().ContainSingle().Which.CheckedInAt.Should().BeNull();
    }

    [Fact(DisplayName = "RT-06 (#215-🟡3, 🟡5, 🟡7, 🟡8, 🟢2): Check-in photo xóa Pending, EmergencyExit không phân biệt hoa thường, Unsuspend/LogAntiCheat/ProctorViolation/StartExam guards")]
    public async Task SecondaryGuards_WorkAcrossUploadEmergencyExitUnsuspendAntiCheatViolationAndStart()
    {
        await using var db = CreateDb();
        var nowUtc = new DateTime(2026, 12, 16, 8, 0, 0, DateTimeKind.Utc);
        var (officer, proctor, student, _, section, _, _, _, shift, ticket) = await SeedScenarioAsync(db, nowUtc, examStarted: false);
        var clock = new FixedTimeProvider(nowUtc);

        // 1. Emergency Exit chấp nhận chuỗi chữ thường khi nhập tay (#215-🟡5)
        var issued = await new IssueKioskEmergencyExitChallengeCommandHandler(db, new KioskSecurityOptions(), clock)
            .Handle(new(officer.Id, ticket.Id, "Cần thoát Kiosk kiểm tra lỗi thiết bị của thí sinh."), default);
        issued.IsSuccess.Should().BeTrue(issued.Error);
        var consumedLower = await new ConsumeKioskEmergencyExitChallengeCommandHandler(db, clock)
            .Handle(new(student.Id, ticket.Id, DeviceA, SessionTokenA, issued.Value.Challenge.ToLowerInvariant()), default);
        consumedLower.IsSuccess.Should().BeTrue(consumedLower.Error);

        // 2. StartExamTicket chặn khi bắt buộc ảnh check-in nhưng chưa có ảnh/xác minh (#215-🟢2)
        shift.CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredWithProctorFallback;
        ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.Pending;
        ticket.DirectCheckInVerificationRequestedAt = nowUtc.AddMinutes(-1);
        ticket.DirectCheckInVerificationReason = "Webcam tạm lỗi";
        await db.SaveChangesAsync();

        var startBlocked = await new StartExamTicketCommandHandler(db)
            .Handle(new(student.Id, ticket.Id, nowUtc, DeviceA, SessionTokenA), default);
        startBlocked.IsSuccess.Should().BeFalse();
        startBlocked.Error.Should().Contain("CHECK_IN_PHOTO_REQUIRED");

        // 3. Upload ảnh thành công tự xóa DirectCheckInVerificationStatus=Pending (#215-🟡3)
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(s => s.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan ttl, CancellationToken _) => new StoragePresignedDownloadResult($"https://r2.test/{k}", k, nowUtc.Add(ttl)));
        using var photoStream = new MemoryStream(ValidJpegBytes);
        var photoRes = await new UploadTicketCheckInPhotoCommandHandler(db, storage.Object, clock)
            .Handle(new(student.Id, ticket.Id, photoStream, ValidJpegBytes.Length, DeviceA, SessionTokenA), default);
        photoRes.IsSuccess.Should().BeTrue(photoRes.Error);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == ticket.Id))
            .DirectCheckInVerificationStatus.Should().Be(DirectCheckInVerificationStatus.None);

        // 4. StartExamTicket chặn khi đã quá giờ shift.EndTime (#215-🟢2)
        var startLate = await new StartExamTicketCommandHandler(db)
            .Handle(new(student.Id, ticket.Id, shift.EndTime.AddSeconds(1), DeviceA, SessionTokenA), default);
        startLate.IsSuccess.Should().BeFalse();
        startLate.Error.Should().Be(OfficialExamErrors.ShiftClosed);

        // 5. RecordProctorViolation chặn vé SCHEDULED (#215-🟡8)
        ticket.Status = ExamTicketStatus.Scheduled;
        await db.SaveChangesAsync();
        var violationScheduled = await new RecordProctorViolationCommandHandler(db)
            .Handle(new(proctor.Id, shift.Id, ticket.Id, student.Id, AntiCheatEventType.ProctorReportedViolation, AntiCheatSeverity.High, "Nói chuyện trong phòng thi"), default);
        violationScheduled.IsSuccess.Should().BeFalse();
        violationScheduled.Error.Should().Contain("SCHEDULED");

        // 6. UnsuspendExamTicket chặn ReopenForExam=true khi mọi Section đã ManualNext (#215-🟡7)
        ticket.Status = ExamTicketStatus.Locked;
        ticket.ExamStartedAt = nowUtc.AddMinutes(-5);
        ticket.ExamDeadlineUtc = nowUtc.AddMinutes(15);
        db.TicketSectionStates.Add(new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.Completed,
            CompletionReason = SectionCompletionReason.ManualNext,
            AllocatedSeconds = 1200,
            StartedAt = nowUtc.AddMinutes(-5),
            CompletedAt = nowUtc.AddMinutes(-1)
        });
        db.LecturerAudits.Add(new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            LecturerId = officer.Id,
            AuditedScore = 0m,
            OverrideReason = "[SUSPENDED] Test suspension",
            AuditedAt = nowUtc.AddSeconds(-30)
        });
        await db.SaveChangesAsync();

        var reopenDone = await new UnsuspendExamTicketCommandHandler(db, clock)
            .Handle(new(officer.Id, ticket.Id, "Gỡ đình chỉ để mở lại phòng thi cho thí sinh.", ReopenForExam: true), default);
        reopenDone.IsSuccess.Should().BeFalse();
        reopenDone.Error.Should().Contain("đã hoàn thành");

        // 7. LogAntiCheatEvent chặn vé đã kết thúc/khóa kể cả vai trò Staff & ca cancelled (#215-🟡8)
        ticket.Status = ExamTicketStatus.Published;
        ticket.IsLocked = true;
        await db.SaveChangesAsync();
        var staffLogPublished = await new LogAntiCheatEventCommandHandler(db)
            .Handle(new(officer.Id, ticket.Id, shift.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.High, "Late log after publish"), default);
        staffLogPublished.IsSuccess.Should().BeFalse();
        staffLogPublished.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "RT-07 (#215-🟡9): OfficialExamKioskController & OfficialExamSubmissionsController chặn phiên bản Kiosk cũ với 426 KIOSK_UPGRADE_REQUIRED")]
    public async Task RuntimeControllers_EnforceMinimumKioskVersionWhenEnabled()
    {
        var sender = new Mock<ISender>(MockBehavior.Strict);
        var options = new KioskSecurityOptions { EnforceMinimumVersion = true, MinimumSupportedVersion = "2.5.0" };
        var studentId = Guid.NewGuid();
        var identity = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", studentId.ToString("D")), new Claim(ClaimTypes.Role, UserRole.Student)], "test"));

        var kioskHttp = new DefaultHttpContext { User = identity };
        kioskHttp.Request.Headers[OfficialExamDeviceGuard.KioskVersionHeaderName] = "2.1.0";
        var kioskCtrl = new OfficialExamKioskController(sender.Object, options)
        {
            ControllerContext = new ControllerContext { HttpContext = kioskHttp }
        };

        var playRes = await kioskCtrl.ConsumeSlotAudioPlay(Guid.NewGuid(), Guid.NewGuid(), null, default);
        var playObj = playRes.Should().BeOfType<ObjectResult>().Subject;
        playObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        playObj.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");

        var subHttp = new DefaultHttpContext { User = identity };
        subHttp.Request.Headers[OfficialExamDeviceGuard.KioskVersionHeaderName] = "2.1.0";
        var subCtrl = new OfficialExamSubmissionsController(sender.Object, options)
        {
            ControllerContext = new ControllerContext { HttpContext = subHttp }
        };

        var answerRes = await subCtrl.SubmitQuestionAnswer(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new SubmitOfficialQuestionAnswerRequest { FollowUpIndex = 0, WrittenAnswerText = "hello", DraftVersion = 1, TimeSpentSeconds = 10 },
            default);
        var answerObj = answerRes.Should().BeOfType<ObjectResult>().Subject;
        answerObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        answerObj.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
    }

    [Fact(DisplayName = "RT-08 (Gate 2): OfficialExamsController.StartTicket truyền ResolveKioskVersion() sang StartExamTicketCommand — phiên bản cũ/thiếu trả 426, hợp lệ trả 200")]
    public async Task OfficialExamsController_StartTicket_ForwardsKioskVersionHeaderAndEnforcesMinimumVersion()
    {
        await using var db = CreateDb();
        var nowUtc = DateTime.UtcNow;
        var (_, _, student, _, _, _, _, _, _, ticket) = await SeedScenarioAsync(db, nowUtc, examStarted: false);

        var options = new KioskSecurityOptions { EnforceMinimumVersion = true, MinimumSupportedVersion = "2.5.0" };
        var realHandler = new StartExamTicketCommandHandler(db, options);
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<StartExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .Returns((StartExamTicketCommand cmd, CancellationToken ct) => realHandler.Handle(cmd, ct));

        var identity = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("sub", student.Id.ToString("D")), new Claim(ClaimTypes.Role, UserRole.Student)],
            "test"));

        OfficialExamsController BuildController(string? kioskVersionHeader)
        {
            var http = new DefaultHttpContext { User = identity };
            http.Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName] = DeviceA;
            http.Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName] = SessionTokenA;
            if (kioskVersionHeader is not null)
            {
                http.Request.Headers[OfficialExamDeviceGuard.KioskVersionHeaderName] = kioskVersionHeader;
            }
            return new OfficialExamsController(sender.Object)
            {
                ControllerContext = new ControllerContext { HttpContext = http }
            };
        }

        // 1. Thiếu header X-Kiosk-Version -> 426 KIOSK_UPGRADE_REQUIRED
        var missingRes = await BuildController(null).StartTicket(ticket.Id, default);
        var missingObj = missingRes.Should().BeOfType<ObjectResult>().Subject;
        missingObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        missingObj.Value.Should().BeOfType<ProblemDetails>().Subject.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");

        // 2. Phiên bản cũ 2.1.0 -> 426 KIOSK_UPGRADE_REQUIRED
        var oldRes = await BuildController("2.1.0").StartTicket(ticket.Id, default);
        var oldObj = oldRes.Should().BeOfType<ObjectResult>().Subject;
        oldObj.StatusCode.Should().Be(StatusCodes.Status426UpgradeRequired);
        var oldProblem = oldObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        oldProblem.Extensions["errorCode"].Should().Be("KIOSK_UPGRADE_REQUIRED");
        oldProblem.Extensions["minimumSupportedVersion"].Should().Be("2.5.0");

        // 3. Phiên bản hợp lệ 2.5.0 -> 200 OK & khởi chạy đồng hồ thành công
        var okRes = await BuildController("2.5.0").StartTicket(ticket.Id, default);
        var okObj = okRes.Should().BeOfType<OkObjectResult>().Subject;
        okObj.Value.Should().BeOfType<StartExamTicketResponse>().Subject.TicketId.Should().Be(ticket.Id);
    }
}
