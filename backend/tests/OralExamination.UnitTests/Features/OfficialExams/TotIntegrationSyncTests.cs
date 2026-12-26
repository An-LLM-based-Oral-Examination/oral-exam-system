using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Auth;
using OralExamination.Application.Features.Auth.Commands.ChangePassword;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class TotIntegrationSyncTests
{
    private const string LaptopA = "BYOD-TOT-SYNC-LAPTOP-A001";
    private const string LaptopB = "BYOD-TOT-SYNC-LAPTOP-B002";
    private static readonly byte[] ValidJpegBytes =
    [
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01
    ];

    private sealed class MutableTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _now = utcNow;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTimeOffset value) => _now = value;
        public void Set(DateTime utcValue) => _now = new DateTimeOffset(DateTime.SpecifyKind(utcValue, DateTimeKind.Utc), TimeSpan.Zero);
    }

    private sealed class FakeStorageService(TimeProvider clock, string? expectedSha256Hex = null) : IStorageService
    {
        public Task<string> UploadFileAsync(Stream fileStream, string objectKey, string contentType) =>
            Task.FromResult(objectKey);

        public Task<StoragePresignedUploadResult> CreatePresignedUploadUrlAsync(
            string objectKey,
            string contentType,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedUploadResult(
                $"https://r2.private.test/upload/{objectKey}",
                objectKey,
                clock.GetUtcNow().UtcDateTime.Add(expiresIn),
                new Dictionary<string, string> { ["Content-Type"] = contentType }));

        public Task<StoragePresignedDownloadResult> CreatePresignedDownloadUrlAsync(
            string objectKey,
            TimeSpan expiresIn,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new StoragePresignedDownloadResult(
                $"https://r2.private.test/download/{objectKey}",
                objectKey,
                clock.GetUtcNow().UtcDateTime.Add(expiresIn)));

        public Task<StorageObjectMetadata?> GetObjectMetadataAsync(
            string objectKey,
            CancellationToken cancellationToken = default) =>
            Task.FromResult<StorageObjectMetadata?>(new StorageObjectMetadata(
                objectKey,
                4096,
                "audio/webm",
                "etag-tot-1",
                clock.GetUtcNow().UtcDateTime));

        public Task<bool> ObjectExistsAsync(string objectKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(true);

        public Task<bool> VerifySha256Async(
            string objectKey,
            string expectedHex,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(expectedSha256Hex is null
                || string.Equals(expectedHex, expectedSha256Hex, StringComparison.OrdinalIgnoreCase));
    }

    private sealed record SyncFixture(
        OralExamDbContext Db,
        User Officer,
        User Proctor,
        User Examiner,
        User Student,
        Course Course,
        ExamStructure Structure,
        ExamStructureSection Section1,
        ExamStructureSection Section2,
        ExamStructureSection Section3,
        ExamStructureSlot Slot1,
        ExamStructureSlot Slot2,
        ExamStructureSlot Slot3,
        ExamQuestion OralQuestion,
        ExamQuestionItem OralItem,
        ExamQuestion WritingQuestion,
        ExamQuestion OralQuestion3,
        ExamSet ExamSet,
        OfficialExamSession Session,
        OfficialExamSessionSet SessionSet,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket,
        string DeviceId,
        string SessionToken);

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"tot-sync-{Guid.NewGuid():N}")
            .Options);

    private static (string PublicKeyBase64, Func<Guid, Guid, Guid?, string, long, OfflineSeal> Sign) CreateSealSigner()
    {
        var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var keyB64 = Convert.ToBase64String(ecdsa.ExportSubjectPublicKeyInfo());
        return (keyB64, (ticketId, questionId, itemId, sha256Hex, elapsedMs) =>
        {
            var payload = FormattableString.Invariant(
                $"{ticketId}|{questionId}|{itemId?.ToString() ?? "-"}|{sha256Hex.ToLowerInvariant()}|{elapsedMs}");
            var sigBytes = ecdsa.SignData(
                Encoding.UTF8.GetBytes(payload),
                HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
            return new OfflineSeal(keyB64, elapsedMs, Convert.ToBase64String(sigBytes));
        });
    }

    private static (string Hex, string Base64) ComputeSha256(string content)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(content));
        return (Convert.ToHexString(hash).ToLowerInvariant(), Convert.ToBase64String(hash));
    }

    private static async Task<SyncFixture> SeedFixtureAsync(
        DateTime startUtc,
        DateTime endUtc,
        string shiftStatus = ExamShiftWindow.InProgress,
        bool isExamPublished = true,
        string ticketStatus = ExamTicketStatus.InProgress,
        bool examStarted = true,
        string? resumeState = "ACTIVE",
        bool bindDevice = true,
        bool seedSectionStates = true,
        int section1Minutes = 10,
        int section2Minutes = 10,
        int section3Minutes = 10,
        string checkInPhotoPolicy = CheckInPhotoPolicy.Disabled)
    {
        var db = CreateDb();
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Khảo thí", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"pr.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"ex.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo", Role = UserRole.Lecturer, IsActive = true };
        var head = new User { Id = Guid.NewGuid(), Email = $"dh.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Trưởng BM", Role = UserRole.DepartmentHead, IsActive = true };
        var student = new User { Id = Guid.NewGuid(), Email = $"sv.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Sinh viên", StudentCode = "SE189001", Role = UserRole.Student, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = DateOnly.FromDateTime(startUtc.AddDays(-10)),
            EndDate = DateOnly.FromDateTime(endUtc.AddDays(30)),
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PEN401",
            Name = "English Preparation",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };

        var oralType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL_STD",
            Name = "Oral Standard",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };
        var writingType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "TEXT_WR",
            Name = "Text Writing",
            ArchetypeCode = QuestionArchetype.TextWriting,
            DisplayOrder = 2,
            IsActive = true,
            CreatedBy = head.Id
        };

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Blueprint Tot Sync",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 3,
            DurationMinutes = section1Minutes + section2Minutes + section3Minutes,
            IsActive = true
        };

        var section1 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 1 Speaking",
            Description = "Secret Part 1 instructions",
            DurationMinutes = section1Minutes,
            HasStrictSlotTimers = false
        };
        var section2 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 2,
            Title = "Part 2 Writing",
            Description = "Secret Part 2 instructions",
            DurationMinutes = section2Minutes,
            HasStrictSlotTimers = false
        };
        var section3 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 3,
            Title = "Part 3 Discussion",
            Description = "Secret Part 3 instructions",
            DurationMinutes = section3Minutes,
            HasStrictSlotTimers = false
        };

        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section1.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = oralType.Id,
            Difficulty = QuestionDifficulty.Medium,
            GradingMode = SlotGradingMode.TranscriptRubric,
            MaxPoints = 4m,
            MaxReRecordings = 1
        };
        var slot2 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section2.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 2,
            QuestionTypeId = writingType.Id,
            Difficulty = QuestionDifficulty.Medium,
            GradingMode = SlotGradingMode.TextRubric,
            MaxPoints = 3m
        };
        var slot3 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section3.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 3,
            QuestionTypeId = oralType.Id,
            Difficulty = QuestionDifficulty.Hard,
            GradingMode = SlotGradingMode.TranscriptRubric,
            MaxPoints = 3m,
            MaxReRecordings = 1
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "Core", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }]
        };

        var oralQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = oralType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Secret Oral Title 1",
            Content = "Secret Oral Prompt Content 1",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            IsActive = true
        };
        var oralItem = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = oralQuestion.Id,
            OrderIndex = 1,
            PromptText = "Secret Sub Prompt 1",
            ExpectedAnswer = "Expected Answer 1",
            InternalWeight = 1m
        };
        var writingQuestion = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = writingType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Secret Writing Title 2",
            Content = "Secret Writing Prompt Content 2",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };
        var oralQuestion3 = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = oralType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Secret Oral Title 3",
            Content = "Secret Oral Prompt Content 3",
            SampleAnswer = new string('C', 60),
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Evaluate,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            IsActive = true
        };

        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = examiner.Id,
            SetCode = $"TOT-{Guid.NewGuid():N}"[..12],
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "FE PEN401",
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = shiftStatus == ExamShiftWindow.Scheduled ? "scheduled" : "in_progress",
            ExamStructureId = structure.Id,
            CreatedBy = officer.Id
        };
        var sessionSet = new OfficialExamSessionSet
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            SemesterId = semester.Id,
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            SourceType = SessionSetSourceType.FromBank,
            HandedOverBy = head.Id,
            HandedOverAt = startUtc.AddDays(-1)
        };
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "AL-301",
            MaxSeats = 24,
            StartTime = startUtc,
            EndTime = endUtc,
            OriginalStartTime = startUtc,
            OriginalEndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = isExamPublished,
            CheckInPhotoPolicy = checkInPhotoPolicy
        };

        var token = OfficialExamDeviceGuard.GenerateSessionToken();
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ticketStatus,
            ResumeState = resumeState,
            DeviceId = bindDevice ? LaptopA : null,
            DeviceLockedAt = bindDevice ? startUtc : null,
            DeviceSessionTokenHash = bindDevice ? OfficialExamDeviceGuard.HashSessionToken(token) : null,
            ExamStartedAt = examStarted ? startUtc : null,
            ExamDeadlineUtc = examStarted ? endUtc : null,
            LastSyncAt = examStarted ? startUtc : null
        };

        db.AddRange(
            officer, proctor, examiner, head, student,
            semester, course, oralType, writingType,
            structure, section1, section2, section3,
            slot1, slot2, slot3, rubric,
            oralQuestion, oralItem, writingQuestion, oralQuestion3,
            examSet, session, sessionSet, shift, ticket);
        db.ExamSetQuestions.AddRange(
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = oralQuestion.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = writingQuestion.Id, StructureSlotId = slot2.Id, OrderIndex = 2 },
            new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = oralQuestion3.Id, StructureSlotId = slot3.Id, OrderIndex = 3 });

        if (seedSectionStates && examStarted)
        {
            var sec1Deadline = TicketSectionClockHelper.MinUtc(startUtc.AddMinutes(section1Minutes), endUtc);
            var st1 = new TicketSectionState
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                SectionId = section1.Id,
                SectionOrderIndex = 1,
                AllocatedSeconds = section1Minutes * 60,
                StartedAt = startUtc,
                DeadlineUtc = sec1Deadline,
                Status = TicketSectionStatus.InProgress
            };
            var st2 = new TicketSectionState
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                SectionId = section2.Id,
                SectionOrderIndex = 2,
                AllocatedSeconds = section2Minutes * 60,
                Status = TicketSectionStatus.NotStarted
            };
            var st3 = new TicketSectionState
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                SectionId = section3.Id,
                SectionOrderIndex = 3,
                AllocatedSeconds = section3Minutes * 60,
                Status = TicketSectionStatus.NotStarted
            };
            db.TicketSectionStates.AddRange(st1, st2, st3);
            db.TicketSlotStates.AddRange(
                new TicketSlotState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionStateId = st1.Id, SlotId = slot1.Id, SlotOrderInSection = 1, Status = TicketSlotStatus.InProgress, StartedAt = startUtc },
                new TicketSlotState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionStateId = st2.Id, SlotId = slot2.Id, SlotOrderInSection = 1, Status = TicketSlotStatus.NotStarted },
                new TicketSlotState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionStateId = st3.Id, SlotId = slot3.Id, SlotOrderInSection = 1, Status = TicketSlotStatus.NotStarted });
        }

        await db.SaveChangesAsync();

        return new SyncFixture(
            db, officer, proctor, examiner, student, course, structure,
            section1, section2, section3, slot1, slot2, slot3,
            oralQuestion, oralItem, writingQuestion, oralQuestion3,
            examSet, session, sessionSet, shift, ticket, LaptopA, token);
    }

    // =========================================================================
    // ITEM 1: REMOTE_TOOL_BACKGROUND (LOW, never locks) & REMOTE_CONTROL (temp lock)
    // =========================================================================

    [Fact(DisplayName = "Item 1A: REMOTE_TOOL_BACKGROUND x5 (kể cả client gửi CRITICAL) luôn lưu LOW và tuyệt đối không khóa vé")]
    public async Task Item1_RemoteToolBackground_RepeatedCriticalReports_AlwaysStoresLowAndNeverLocksTicket()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30));
        await using var _ = fx.Db;

        var handler = new LogAntiCheatEventCommandHandler(fx.Db);

        for (var i = 1; i <= 5; i++)
        {
            var res = await handler.Handle(
                new LogAntiCheatEventCommand(
                    fx.Student.Id,
                    fx.Ticket.Id,
                    fx.Shift.Id,
                    fx.Student.Id,
                    AntiCheatEventType.RemoteToolBackground,
                    AntiCheatSeverity.Critical,
                    $"AnyDesk service detected in background #{i}",
                    $"rtb-{i}",
                    fx.DeviceId,
                    fx.SessionToken),
                CancellationToken.None);

            res.IsSuccess.Should().BeTrue(res.Error);
            res.Value.Severity.Should().Be(AntiCheatSeverity.Low);
            res.Value.IsLocked.Should().BeFalse();
        }

        var persistedLogs = await fx.Db.ExamAntiCheatLogs.AsNoTracking()
            .Where(l => l.TicketId == fx.Ticket.Id && l.EventType == AntiCheatEventType.RemoteToolBackground)
            .ToListAsync();
        persistedLogs.Should().HaveCount(5);
        persistedLogs.Should().OnlyContain(l => l.Severity == AntiCheatSeverity.Low);

        var persistedTicket = await fx.Db.StudentExamTickets.AsNoTracking()
            .Include(t => t.LecturerAudit)
            .SingleAsync(t => t.Id == fx.Ticket.Id);
        persistedTicket.Status.Should().Be(ExamTicketStatus.InProgress);
        persistedTicket.IsLocked.Should().BeFalse();
        persistedTicket.SubmittedAt.Should().BeNull();
        persistedTicket.LecturerAudit.Should().BeNull();
    }

    [Fact(DisplayName = "Item 1B: REMOTE_CONTROL trong giờ thi chỉ khóa tạm Status=LOCKED, giữ IsLocked=false và SuspendedAt=null")]
    public async Task Item1_RemoteControl_DuringExam_SetsTemporaryLockedWithoutOneWayLockOrSuspension()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30));
        await using var _ = fx.Db;

        var handler = new LogAntiCheatEventCommandHandler(fx.Db);
        var res = await handler.Handle(
            new LogAntiCheatEventCommand(
                fx.Student.Id,
                fx.Ticket.Id,
                fx.Shift.Id,
                fx.Student.Id,
                AntiCheatEventType.RemoteControl,
                AntiCheatSeverity.High,
                "Active TeamViewer remote session detected",
                "rc-1",
                fx.DeviceId,
                fx.SessionToken),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.Severity.Should().Be(AntiCheatSeverity.Critical);
        res.Value.IsLocked.Should().BeTrue();

        var persistedTicket = await fx.Db.StudentExamTickets.AsNoTracking()
            .Include(t => t.LecturerAudit)
            .Include(t => t.SectionStates)
            .SingleAsync(t => t.Id == fx.Ticket.Id);
        persistedTicket.Status.Should().Be(ExamTicketStatus.Locked);
        persistedTicket.IsLocked.Should().BeFalse();
        persistedTicket.SubmittedAt.Should().BeNull();
        persistedTicket.LecturerAudit.Should().BeNull();
        persistedTicket.SectionStates.Should().Contain(s => s.SectionId == fx.Section1.Id && s.Status == TicketSectionStatus.InProgress);

        (await fx.Db.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.EntityId == fx.Ticket.Id && a.Action == "TICKET_AUTO_LOCKED_CRITICAL_ENVIRONMENT"))
            .Should().BeTrue();
    }

    // =========================================================================
    // ITEM 2: ChangePasswordCommandHandler failures keep AuthVersion & RefreshTokens intact
    // =========================================================================

    [Fact(DisplayName = "Item 2: Đổi mật khẩu thất bại (CURRENT_PASSWORD_WRONG / PASSWORD_UNCHANGED khi MustChangePassword=true) không tăng AuthVersion và không thu hồi RefreshTokens")]
    public async Task Item2_ChangePasswordFailures_KeepAuthVersionAndActiveRefreshTokensIntact()
    {
        await using var db = CreateDb();
        var hasher = new Pbkdf2PasswordHasher();
        const string currentPass = "InitPass@123!";
        var now = DateTime.UtcNow;

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "firstlogin.sv@fpt.edu.vn",
            Username = "svfirst01",
            FullName = "First Login Student",
            StudentCode = "SE189002",
            Role = UserRole.Student,
            IsActive = true,
            MustChangePassword = true,
            AuthVersion = 4,
            PasswordHash = hasher.Hash(currentPass)
        };
        var rt1 = new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            TokenHash = new string('1', 64),
            CreatedAt = now.AddMinutes(-10),
            ExpiresAt = now.AddDays(7),
            RevokedAt = null
        };
        var rt2 = new RefreshToken
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            TokenHash = new string('2', 64),
            CreatedAt = now.AddMinutes(-5),
            ExpiresAt = now.AddDays(7),
            RevokedAt = null
        };
        db.Users.Add(user);
        db.RefreshTokens.AddRange(rt1, rt2);
        await db.SaveChangesAsync();

        var tokenIssuer = new Mock<IAccessTokenIssuer>(MockBehavior.Strict);
        var handler = new ChangePasswordCommandHandler(db, hasher, tokenIssuer.Object, new ChangePasswordCommandValidator());

        // Case 1: CURRENT_PASSWORD_WRONG
        var wrongCurrent = await handler.Handle(
            new ChangePasswordCommand(user.Id, "WrongPass@999!", "BrandNewPass@456!", UserRole.Student),
            CancellationToken.None);
        wrongCurrent.IsSuccess.Should().BeFalse();
        wrongCurrent.Error.Should().Be(AuthErrors.CurrentPasswordWrong);

        var afterWrong = await db.Users.AsNoTracking().SingleAsync(u => u.Id == user.Id);
        afterWrong.AuthVersion.Should().Be(4);
        afterWrong.MustChangePassword.Should().BeTrue();
        (await db.RefreshTokens.AsNoTracking().Where(r => r.UserId == user.Id).ToListAsync())
            .Should().HaveCount(2).And.OnlyContain(r => r.RevokedAt == null && r.ReplacedByTokenHash == null);

        // Case 2: PASSWORD_UNCHANGED on MustChangePassword == true
        var unchanged = await handler.Handle(
            new ChangePasswordCommand(user.Id, currentPass, currentPass, UserRole.Student),
            CancellationToken.None);
        unchanged.IsSuccess.Should().BeFalse();
        unchanged.Error.Should().Be(AuthErrors.PasswordUnchanged);

        var afterUnchanged = await db.Users.AsNoTracking().SingleAsync(u => u.Id == user.Id);
        afterUnchanged.AuthVersion.Should().Be(4);
        afterUnchanged.MustChangePassword.Should().BeTrue();
        (await db.RefreshTokens.AsNoTracking().Where(r => r.UserId == user.Id).ToListAsync())
            .Should().HaveCount(2).And.OnlyContain(r => r.RevokedAt == null && r.ReplacedByTokenHash == null);

        tokenIssuer.VerifyNoOtherCalls();
    }

    // =========================================================================
    // ITEM 3A: TicketState reads HOLD/RESUME_READY/BLOCKED; Proctor ForwardFromRoom + Desktop Report = 1 incident; Idempotent FORWARD
    // =========================================================================

    [Theory(DisplayName = "Item 3A-1: GetOfficialExamTicketState đọc đúng ResumeState HOLD / RESUME_READY / BLOCKED và không lộ FollowUps")]
    [InlineData("HOLD", ExamTicketStatus.InProgress)]
    [InlineData("RESUME_READY", ExamTicketStatus.InProgress)]
    [InlineData("BLOCKED", ExamTicketStatus.Locked)]
    public async Task Item3A_GetOfficialExamTicketState_ReadsRecoveryStates(string resumeState, string ticketStatus)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), ticketStatus: ticketStatus, resumeState: resumeState);
        await using var _ = fx.Db;

        fx.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.OralQuestion.Id,
            QuestionItemId = fx.OralItem.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            GeneratedFollowUpPrompt = "Secret follow-up prompt",
            GradingStatus = "pending",
            SubmittedAt = start.AddMinutes(2)
        });
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        var res = await new GetOfficialExamTicketStateQueryHandler(fx.Db, clock: clock).Handle(
            new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, fx.DeviceId, fx.SessionToken),
            CancellationToken.None);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.ResumeState.Should().Be(resumeState);
        res.Value.FollowUps.Should().BeEmpty();
        res.Value.SubmittedQuestionItemIds.Should().BeEmpty();
    }

    [Fact(DisplayName = "Item 3A-2: Proctor ForwardFromRoom rồi Desktop Report(SESSION_INTERRUPTED) chỉ tạo 1 sự cố; duplicate Proctor FORWARD trả 200 idempotent với đúng 1 AuditLog")]
    public async Task Item3A_ProctorForwardFromRoom_ThenDesktopReport_CreatesSingleIncident_AndDuplicateForwardIsIdempotent()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), resumeState: "ACTIVE");
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        var handler = new RecoveryHandler(fx.Db, clock);

        // 1. Proctor ForwardFromRoom
        var forward1 = await handler.Handle(
            new RecoveryRequest(
                fx.Proctor.Id,
                fx.Ticket.Id,
                Decision: new RecoveryDecision("FORWARD", "Mạng phòng thi chập chờn"),
                ShiftId: fx.Shift.Id),
            CancellationToken.None);
        forward1.IsSuccess.Should().BeTrue(forward1.Error);
        var incidentId = forward1.Value.Should().BeOfType<Guid>().Subject;

        // 2. Desktop subsequently reports SESSION_INTERRUPTED with its own client incident GUID -> reuses the single pending incident
        clock.Set(start.AddMinutes(5).AddSeconds(10));
        var desktopReport = await handler.Handle(
            new RecoveryRequest(
                fx.Student.Id,
                fx.Ticket.Id,
                Report: new SyncReport(0, new IncidentReport(Guid.NewGuid(), "SESSION_INTERRUPTED", clock.GetUtcNow())),
                DeviceId: fx.DeviceId,
                SessionToken: fx.SessionToken),
            CancellationToken.None);
        desktopReport.IsSuccess.Should().BeTrue(desktopReport.Error);

        var incidents = await fx.Db.ExamRecoveryIncidents.AsNoTracking()
            .Where(i => i.TicketId == fx.Ticket.Id && i.Kind == "SESSION_INTERRUPTED")
            .ToListAsync();
        incidents.Should().ContainSingle();
        incidents[0].Id.Should().Be(incidentId);
        incidents[0].Status.Should().Be("FORWARDED");

        // 3. Duplicate Proctor FORWARD via ForwardFromRoom -> 200 OK idempotent, still 1 FORWARD AuditLog
        var duplicateRoomForward = await handler.Handle(
            new RecoveryRequest(
                fx.Proctor.Id,
                fx.Ticket.Id,
                Decision: new RecoveryDecision("FORWARD", "Gửi lặp từ màn phòng thi"),
                ShiftId: fx.Shift.Id),
            CancellationToken.None);
        duplicateRoomForward.IsSuccess.Should().BeTrue(duplicateRoomForward.Error);
        duplicateRoomForward.Value.Should().Be(incidentId);

        // 4. Duplicate Proctor FORWARD via Decide -> 200 OK idempotent, still 1 FORWARD AuditLog
        var duplicateDecideForward = await handler.Handle(
            new RecoveryRequest(
                fx.Proctor.Id,
                incidentId,
                Decision: new RecoveryDecision("FORWARD", "Gửi lặp từ API decide")),
            CancellationToken.None);
        duplicateDecideForward.IsSuccess.Should().BeTrue(duplicateDecideForward.Error);
        duplicateDecideForward.Value.Should().Be(incidentId);

        (await fx.Db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.EntityId == incidentId && a.Action == "FORWARD"))
            .Should().Be(1);
    }

    // =========================================================================
    // ITEM 3B: ReconciliationConfirmed, Hard Blocks, Rich AuditLog & Old-Device Reconnect Guard
    // =========================================================================

    [Fact(DisplayName = "Item 3B-1: Post-start unlock yêu cầu ReconciliationConfirmed=true (422) và ReconciliationConfirmed=true KHÔNG bao giờ bypass PendingAnswerCount / SYNC_TIMEOUT / SESSION_INTERRUPTED / IN_PROGRESS+HOLD")]
    public async Task Item3B_UnlockDevice_RequiresConfirmationAndNeverBypassesHardBlocks()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), resumeState: "ACTIVE");
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(fx.Db, clock);
        const string reason = "Máy laptop cá nhân bị hỏng nguồn cần đổi máy Lab dự phòng.";

        // 1. Post-start with ReconciliationConfirmed == false -> UNPROCESSABLE: DATA_RECONCILIATION_CONFIRMATION_REQUIRED
        var unconfirmed = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, reason, ReconciliationConfirmed: false),
            CancellationToken.None);
        unconfirmed.IsSuccess.Should().BeFalse();
        unconfirmed.Error.Should().StartWith("UNPROCESSABLE:").And.Contain("DATA_RECONCILIATION_CONFIRMATION_REQUIRED");

        // 2. Hard block: PendingAnswerCount > 0 (even with ReconciliationConfirmed == true)
        fx.Ticket.PendingAnswerCount = 2;
        await fx.Db.SaveChangesAsync();
        var pendingBlocked = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, reason, ReconciliationConfirmed: true),
            CancellationToken.None);
        pendingBlocked.IsSuccess.Should().BeFalse();
        pendingBlocked.Error.Should().StartWith("CONFLICT:");
        fx.Ticket.PendingAnswerCount = 0;

        // 3. Hard block: IN_PROGRESS + HOLD (even with 0 incidents and ReconciliationConfirmed == true)
        fx.Ticket.ResumeState = "HOLD";
        await fx.Db.SaveChangesAsync();
        var holdBlocked = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, reason, ReconciliationConfirmed: true),
            CancellationToken.None);
        holdBlocked.IsSuccess.Should().BeFalse();
        holdBlocked.Error.Should().StartWith("CONFLICT:");
        fx.Ticket.ResumeState = "ACTIVE";
        await fx.Db.SaveChangesAsync();

        // 4. Hard blocks: SYNC_TIMEOUT (OPEN / FORWARDED / LATE_ALLOWED) & SESSION_INTERRUPTED (OPEN / FORWARDED)
        var blockingIncidents = new (string Kind, string Status)[]
        {
            ("SYNC_TIMEOUT", "OPEN"),
            ("SYNC_TIMEOUT", "FORWARDED"),
            ("SYNC_TIMEOUT", "LATE_ALLOWED"),
            ("SESSION_INTERRUPTED", "OPEN"),
            ("SESSION_INTERRUPTED", "FORWARDED")
        };

        foreach (var (kind, status) in blockingIncidents)
        {
            var inc = new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                Kind = kind,
                Status = status,
                DetectedAt = start.AddMinutes(4),
                ReportedAt = start.AddMinutes(4)
            };
            fx.Db.ExamRecoveryIncidents.Add(inc);
            await fx.Db.SaveChangesAsync();

            var blockedRes = await unlockHandler.Handle(
                new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, reason, ReconciliationConfirmed: true),
                CancellationToken.None);
            blockedRes.IsSuccess.Should().BeFalse($"{kind}/{status} must block device transfer");
            blockedRes.Error.Should().StartWith("CONFLICT:");

            fx.Db.ExamRecoveryIncidents.Remove(inc);
            await fx.Db.SaveChangesAsync();
        }
    }

    [Fact(DisplayName = "Item 3B-2: Mở khóa hợp lệ sau bắt đầu ghi đầy đủ AuditLog OFFICIAL_TICKET_DEVICE_UNLOCKED")]
    public async Task Item3B_UnlockDevice_ValidPostStart_WritesRichAuditLogPayload()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), resumeState: "RESUME_READY");
        await using var _ = fx.Db;

        var lastSync = start.AddMinutes(4);
        fx.Ticket.LastSyncAt = lastSync;
        fx.Ticket.PendingAnswerCount = 0;

        var approvedIncident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            Kind = "SESSION_INTERRUPTED",
            Status = "APPROVED",
            DetectedAt = start.AddMinutes(3),
            ReportedAt = start.AddMinutes(3),
            ResolvedAt = start.AddMinutes(4),
            ResolvedBy = fx.Officer.Id
        };
        fx.Db.ExamRecoveryIncidents.Add(approvedIncident);
        await fx.Db.SaveChangesAsync();

        var unlockTime = start.AddMinutes(6);
        var clock = new MutableTimeProvider(new DateTimeOffset(unlockTime, TimeSpan.Zero));
        const string reason = "Máy laptop cũ bị hỏng màn hình, đã đối soát toàn bộ bài làm trước khi đổi máy.";
        const string note = "Đã đối chiếu 0 bản ghi chờ đồng bộ.";

        var res = await new UnlockExamTicketDeviceCommandHandler(fx.Db, clock).Handle(
            new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, reason, ReconciliationConfirmed: true, ReconciliationNote: note),
            CancellationToken.None);
        res.IsSuccess.Should().BeTrue(res.Error);

        var audit = await fx.Db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.Action == "OFFICIAL_TICKET_DEVICE_UNLOCKED" && a.EntityId == fx.Ticket.Id);
        using var doc = JsonDocument.Parse(audit.NewValues!);
        var root = doc.RootElement;

        root.GetProperty("actorUserId").GetGuid().Should().Be(fx.Officer.Id);
        root.GetProperty("unlockedAtUtc").GetDateTime().Should().BeCloseTo(unlockTime, TimeSpan.FromSeconds(1));
        root.GetProperty("ticketId").GetGuid().Should().Be(fx.Ticket.Id);
        root.GetProperty("previousDeviceId").GetString().Should().Be(LaptopA);
        root.GetProperty("reason").GetString().Should().Be(reason);
        root.GetProperty("dataReconciliationConfirmed").GetBoolean().Should().BeTrue();
        root.GetProperty("reconciliationResult").GetString().Should().Be("CONFIRMED");
        root.GetProperty("pendingAnswerCountAtUnlock").GetInt32().Should().Be(0);
        root.GetProperty("lastSyncAtUtc").GetDateTime().Should().Be(lastSync);
        root.GetProperty("relatedIncidentIds").EnumerateArray().Select(e => e.GetGuid()).Should().ContainSingle().Which.Should().Be(approvedIncident.Id);

        var relatedIncidents = root.GetProperty("relatedIncidents").EnumerateArray().ToList();
        relatedIncidents.Should().ContainSingle();
        relatedIncidents[0].GetProperty("id").GetGuid().Should().Be(approvedIncident.Id);
        relatedIncidents[0].GetProperty("kind").GetString().Should().Be("SESSION_INTERRUPTED");
        relatedIncidents[0].GetProperty("status").GetString().Should().Be("APPROVED");
    }

    [Theory(DisplayName = "Item 3B-3: Old-device reconnect guard chặn tuyệt đối LaptopA đã thu hồi trên cả 8 endpoint trước và sau khi LaptopB gắn máy (IN_PROGRESS & RESUME_READY)")]
    [InlineData("ACTIVE")]
    [InlineData("RESUME_READY")]
    public async Task Item3B_OldDeviceReconnectGuard_BlocksRevokedDeviceBeforeAndAfterReplacementBind(string initialResumeState)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), resumeState: initialResumeState);
        await using var _ = fx.Db;

        if (initialResumeState == "RESUME_READY")
        {
            fx.Db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                Kind = "SESSION_INTERRUPTED",
                Status = "APPROVED",
                DetectedAt = start.AddMinutes(2),
                ReportedAt = start.AddMinutes(2),
                ResolvedAt = start.AddMinutes(3),
                ResolvedBy = fx.Officer.Id
            });
            await fx.Db.SaveChangesAsync();
        }

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(5), TimeSpan.Zero));
        var storage = new FakeStorageService(clock);

        // EO unlocks LaptopA
        var unlockRes = await new UnlockExamTicketDeviceCommandHandler(fx.Db, clock).Handle(
            new UnlockExamTicketDeviceCommand(fx.Officer.Id, fx.Ticket.Id, "LaptopA hỏng bàn phím cần chuyển sang LaptopB.", ReconciliationConfirmed: true),
            CancellationToken.None);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

        var checkInHandler = new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator());
        var wsHandler = new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage);
        var stateHandler = new GetOfficialExamTicketStateQueryHandler(fx.Db, clock: clock);
        var photoHandler = new UploadTicketCheckInPhotoCommandHandler(fx.Db, storage, clock);
        var submitAnsHandler = new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock);
        var draftHandler = new SaveWritingDraftCommandHandler(fx.Db, clock);
        var completeSecHandler = new CompleteTicketSectionCommandHandler(fx.Db, clock);

        async Task AssertLaptopARejectedOnAllEndpointsAsync(DateTime atUtc, string stage)
        {
            clock.Set(atUtc);

            var c1 = await checkInHandler.Handle(
                new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", atUtc, LaptopA, "4.1.0", SealedRetry: false),
                CancellationToken.None);
            c1.IsSuccess.Should().BeFalse($"CheckIn should reject LaptopA ({stage})");
            c1.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var c2 = await checkInHandler.Handle(
                new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "10.0.0.1", atUtc, LaptopA, "4.1.0", SealedRetry: true),
                CancellationToken.None);
            c2.IsSuccess.Should().BeFalse($"CheckIn(SealedRetry) should reject LaptopA ({stage})");
            c2.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var ws = await wsHandler.Handle(
                new GetMyWorkstationTicketQuery(fx.Student.Id, "10.0.0.1", atUtc, LaptopA, fx.SessionToken),
                CancellationToken.None);
            ws.IsSuccess.Should().BeFalse($"GetMyWorkstationTicket should reject LaptopA ({stage})");
            ws.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var st = await stateHandler.Handle(
                new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, LaptopA, fx.SessionToken),
                CancellationToken.None);
            st.IsSuccess.Should().BeFalse($"GetOfficialExamTicketState should reject LaptopA ({stage})");
            st.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            using var photoStream = new MemoryStream(ValidJpegBytes);
            var ph = await photoHandler.Handle(
                new UploadTicketCheckInPhotoCommand(fx.Student.Id, fx.Ticket.Id, photoStream, ValidJpegBytes.Length, LaptopA, fx.SessionToken),
                CancellationToken.None);
            ph.IsSuccess.Should().BeFalse($"UploadTicketCheckInPhoto should reject LaptopA ({stage})");
            ph.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var sub = await submitAnsHandler.Handle(
                new SubmitOfficialQuestionAnswerCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                    "official-exams/key.webm", new string('a', 64), "init", "init", null, 15, false,
                    LaptopA, fx.SessionToken, fx.OralItem.Id),
                CancellationToken.None);
            sub.IsSuccess.Should().BeFalse($"SubmitOfficialQuestionAnswer should reject LaptopA ({stage})");
            sub.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var dr = await draftHandler.Handle(
                new SaveWritingDraftCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.WritingQuestion.Id, null,
                    "Attempt from revoked device", 1, 10, null, LaptopA, fx.SessionToken),
                CancellationToken.None);
            dr.IsSuccess.Should().BeFalse($"SaveWritingDraft should reject LaptopA ({stage})");
            dr.Error.Should().Be(OfficialExamErrors.DeviceMismatch);

            var sec = await completeSecHandler.Handle(
                new CompleteTicketSectionCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                    SectionCompletionReason.ManualNext, true, LaptopA, fx.SessionToken),
                CancellationToken.None);
            sec.IsSuccess.Should().BeFalse($"CompleteTicketSection should reject LaptopA ({stage})");
            sec.Error.Should().Be(OfficialExamErrors.DeviceMismatch);
        }

        // BEFORE replacement LaptopB binds
        await AssertLaptopARejectedOnAllEndpointsAsync(start.AddMinutes(6), "before LaptopB bind");

        // Replacement LaptopB checks in and continues normally
        var bindB = await checkInHandler.Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "10.0.0.2", start.AddMinutes(7), LaptopB, "4.1.0"),
            CancellationToken.None);
        bindB.IsSuccess.Should().BeTrue(bindB.Error);
        bindB.Value.DeviceId.Should().Be(LaptopB);
        var tokenB = bindB.Value.ActiveSessionToken!;

        var wsB = await wsHandler.Handle(
            new GetMyWorkstationTicketQuery(fx.Student.Id, "10.0.0.2", start.AddMinutes(7), LaptopB, tokenB),
            CancellationToken.None);
        wsB.IsSuccess.Should().BeTrue(wsB.Error);
        wsB.Value.DeviceId.Should().Be(LaptopB);

        var stB = await stateHandler.Handle(
            new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, LaptopB, tokenB),
            CancellationToken.None);
        stB.IsSuccess.Should().BeTrue(stB.Error);
        stB.Value.DeviceId.Should().Be(LaptopB);

        // AFTER replacement LaptopB binds
        await AssertLaptopARejectedOnAllEndpointsAsync(start.AddMinutes(8), "after LaptopB bind");
    }

    // =========================================================================
    // ITEM 4: +119s/+120s/+121s boundaries, masked SYNC_ONLY/SEALED_SYNC, ordered section replay, per-answer SEALED_SYNC
    // =========================================================================

    [Theory(DisplayName = "Item 4a: CreateQuestionAudioUploadAuthorization + SubmitOfficialQuestionAnswer với OfflineSeal tất định tại +119s/+120s (PASS) và +121s (SectionLocked -> PASS sau SYNC_TIMEOUT + ALLOW_LATE)")]
    [InlineData(119, true)]
    [InlineData(120, true)]
    [InlineData(121, false)]
    public async Task Item4a_SealedAudioAuthAndSubmit_Deterministic119_120_121s_AndLateAllow(int offsetSeconds, bool expectInitialPass)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), section1Minutes: 10, section2Minutes: 10, section3Minutes: 10);
        await using var _ = fx.Db;

        var section1Deadline = start.AddMinutes(10);
        var (sealKey, signSeal) = CreateSealSigner();
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(1), TimeSpan.Zero));
        var recoveryHandler = new RecoveryHandler(fx.Db, clock);

        // Register seal anchor at start + 1m
        var anchorRes = await recoveryHandler.Handle(
            new RecoveryRequest(fx.Student.Id, fx.Ticket.Id, new SyncReport(0, SealKey: sealKey),
                DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
            CancellationToken.None);
        anchorRes.IsSuccess.Should().BeTrue(anchorRes.Error);

        var (shaHex, shaBase64) = ComputeSha256($"audio-payload-{offsetSeconds}");
        // Captured at anchor + 60s = start + 2m (strictly inside Section 1)
        var seal = signSeal(fx.Ticket.Id, fx.OralQuestion.Id, fx.OralItem.Id, shaHex, 60_000);

        var atUtc = section1Deadline.AddSeconds(offsetSeconds);
        clock.Set(atUtc);
        var storage = new FakeStorageService(clock, shaHex);
        var authHandler = new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock);
        var submitHandler = new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock);

        var authRes = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64,
                fx.DeviceId, fx.SessionToken, atUtc, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);

        if (expectInitialPass)
        {
            authRes.IsSuccess.Should().BeTrue(authRes.Error);

            var subRes = await submitHandler.Handle(
                new SubmitOfficialQuestionAnswerCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                    authRes.Value.ObjectKey, shaHex, "spoken answer", "spoken answer", null, 35, false,
                    fx.DeviceId, fx.SessionToken, fx.OralItem.Id, Seal: seal),
                CancellationToken.None);
            subRes.IsSuccess.Should().BeTrue(subRes.Error);
            return;
        }

        // At +121s: auth & submit both fail with SectionLocked
        authRes.IsSuccess.Should().BeFalse();
        authRes.Error.Should().Be(OfficialExamErrors.SectionLocked);

        var expectedKey = OfficialExamAudioObjectKey.CreateForQuestion(
            fx.Shift.Id, fx.Ticket.Id, fx.Ticket.SeatNumber, fx.Student.StudentCode!, 1, 0, fx.OralItem.OrderIndex);
        var subFail = await submitHandler.Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                expectedKey, shaHex, "spoken answer", "spoken answer", null, 35, false,
                fx.DeviceId, fx.SessionToken, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);
        subFail.IsSuccess.Should().BeFalse();
        subFail.Error.Should().Be(OfficialExamErrors.SectionLocked);

        // Report SYNC_TIMEOUT at +121s -> EO ALLOW_LATE -> both auth & submit PASS!
        var incidentId = Guid.NewGuid();
        var reportTimeout = await recoveryHandler.Handle(
            new RecoveryRequest(
                fx.Student.Id, fx.Ticket.Id,
                new SyncReport(1, new IncidentReport(incidentId, "SYNC_TIMEOUT", clock.GetUtcNow(), fx.OralQuestion.Id, fx.OralItem.Id, shaHex)),
                DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
            CancellationToken.None);
        reportTimeout.IsSuccess.Should().BeTrue(reportTimeout.Error);

        (await recoveryHandler.Handle(new RecoveryRequest(fx.Proctor.Id, incidentId,
            Decision: new("FORWARD", "Witnessed at seat")), default)).IsSuccess.Should().BeTrue();
        var allowLate = await recoveryHandler.Handle(
            new RecoveryRequest(fx.Officer.Id, incidentId, Decision: new RecoveryDecision("ALLOW_LATE", "Cho phép tải trễ do rớt mạng")),
            CancellationToken.None);
        allowLate.IsSuccess.Should().BeTrue(allowLate.Error);

        var authAfterLate = await authHandler.Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64,
                fx.DeviceId, fx.SessionToken, atUtc, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);
        authAfterLate.IsSuccess.Should().BeTrue(authAfterLate.Error);

        var subAfterLate = await submitHandler.Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                authAfterLate.Value.ObjectKey, shaHex, "spoken answer", "spoken answer", null, 35, false,
                fx.DeviceId, fx.SessionToken, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);
        subAfterLate.IsSuccess.Should().BeTrue(subAfterLate.Error);
    }

    [Theory(DisplayName = "Item 4b: RecoveryHandler.Report(SYNC_TIMEOUT) chặn SYNC_WINDOW_ACTIVE tại +119s/+120s và cho phép tại +121s")]
    [InlineData(119, false)]
    [InlineData(120, false)]
    [InlineData(121, true)]
    public async Task Item4b_SyncTimeoutReport_Deterministic119_120_121s(int offsetSeconds, bool expectSuccess)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var fx = await SeedFixtureAsync(start, start.AddMinutes(30), section1Minutes: 10);
        await using var _ = fx.Db;

        var section1Deadline = start.AddMinutes(10);
        var clock = new MutableTimeProvider(new DateTimeOffset(section1Deadline.AddSeconds(offsetSeconds), TimeSpan.Zero));
        var handler = new RecoveryHandler(fx.Db, clock);
        var (shaHex, _) = ComputeSha256("timeout-boundary");

        var res = await handler.Handle(
            new RecoveryRequest(
                fx.Student.Id,
                fx.Ticket.Id,
                new SyncReport(1, new IncidentReport(Guid.NewGuid(), "SYNC_TIMEOUT", clock.GetUtcNow(), fx.OralQuestion.Id, fx.OralItem.Id, shaHex)),
                DeviceId: fx.DeviceId,
                SessionToken: fx.SessionToken),
            CancellationToken.None);

        res.IsSuccess.Should().Be(expectSuccess, res.Error);
        if (!expectSuccess)
        {
            res.Error.Should().Be("SYNC_WINDOW_ACTIVE");
        }
        else
        {
            (await fx.Db.ExamRecoveryIncidents.CountAsync(i => i.TicketId == fx.Ticket.Id && i.Kind == "SYNC_TIMEOUT"))
                .Should().Be(1);
        }
    }

    [Theory(DisplayName = "Item 4c: SubmitOfficialExam(FinalizePerTurn=true) tất định với TimeProvider tại +119s/+120s (PASS) và +121s (FAIL -> PASS sau SYNC_TIMEOUT + ALLOW_LATE)")]
    [InlineData(119, true)]
    [InlineData(120, true)]
    [InlineData(121, false)]
    public async Task Item4c_SubmitOfficialExamFinalizePerTurn_Deterministic119_120_121s_AndLateAllow(int offsetSeconds, bool expectInitialPass)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var fx = await SeedFixtureAsync(start, end);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(end.AddSeconds(offsetSeconds), TimeSpan.Zero));
        var submitHandler = new SubmitOfficialExamCommandHandler(fx.Db, clock);

        var res = await submitHandler.Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, fx.DeviceId, fx.SessionToken, FinalizePerTurn: true),
            CancellationToken.None);

        if (expectInitialPass)
        {
            res.IsSuccess.Should().BeTrue(res.Error);
            return;
        }

        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("CONFLICT:");

        // Report ticket-level SYNC_TIMEOUT at +121s -> EO ALLOW_LATE -> SubmitOfficialExam PASSES!
        var recoveryHandler = new RecoveryHandler(fx.Db, clock);
        var incidentId = Guid.NewGuid();
        var rep = await recoveryHandler.Handle(
            new RecoveryRequest(
                fx.Student.Id, fx.Ticket.Id,
                new SyncReport(0, new IncidentReport(incidentId, "SYNC_TIMEOUT", clock.GetUtcNow())),
                DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
            CancellationToken.None);
        rep.IsSuccess.Should().BeTrue(rep.Error);

        (await recoveryHandler.Handle(new RecoveryRequest(fx.Proctor.Id, incidentId,
            Decision: new("FORWARD", "Witnessed at seat")), default)).IsSuccess.Should().BeTrue();
        var allow = await recoveryHandler.Handle(
            new RecoveryRequest(fx.Officer.Id, incidentId, Decision: new RecoveryDecision("ALLOW_LATE", "Cho phép chốt bài trễ")),
            CancellationToken.None);
        allow.IsSuccess.Should().BeTrue(allow.Error);

        var resAfterLate = await submitHandler.Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, fx.DeviceId, fx.SessionToken, FinalizePerTurn: true),
            CancellationToken.None);
        resAfterLate.IsSuccess.Should().BeTrue(resAfterLate.Error);
    }

    [Theory(DisplayName = "Item 4d: GetMyWorkstationTicket ở SYNC_ONLY & SEALED_SYNC trả SectionStates, SlotStates, masked Sections & Questions/Items, 0% prompt/media/draft/follow-up")]
    [InlineData("SYNC_ONLY")]
    [InlineData("SEALED_SYNC")]
    public async Task Item4d_GetMyWorkstationTicket_SyncOnlyAndSealedSync_ReturnsMaskedRoutingMetadataAndZeroContent(string resumeState)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        var fx = await SeedFixtureAsync(start, end, resumeState: resumeState);
        await using var _ = fx.Db;

        // Add saved writing draft & follow-up to prove 0% leak
        fx.Db.ExamQuestionSubmissions.AddRange(
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.WritingQuestion.Id,
                IsFollowUp = false,
                FollowUpIndex = 0,
                WrittenAnswerText = "Secret saved essay text",
                DraftVersion = 2,
                GradingStatus = "draft",
                SubmittedAt = start.AddMinutes(5)
            },
            new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = fx.Ticket.Id,
                ExamQuestionId = fx.OralQuestion.Id,
                QuestionItemId = fx.OralItem.Id,
                IsFollowUp = true,
                FollowUpIndex = 1,
                GeneratedFollowUpPrompt = "Secret follow-up prompt",
                GradingStatus = "pending",
                SubmittedAt = start.AddMinutes(6)
            });
        await fx.Db.SaveChangesAsync();

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(12), TimeSpan.Zero));
        var storage = new FakeStorageService(clock);
        var ws = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage)
            .Handle(new GetMyWorkstationTicketQuery(fx.Student.Id, "127.0.0.1", start.AddMinutes(12), fx.DeviceId, fx.SessionToken), CancellationToken.None);

        ws.IsSuccess.Should().BeTrue(ws.Error);
        ws.Value.ResumeState.Should().Be(resumeState);
        ws.Value.SectionStates.Should().NotBeNull().And.HaveCount(3);
        ws.Value.SlotStates.Should().NotBeNull().And.HaveCount(3);

        ws.Value.Sections.Should().NotBeNull().And.HaveCount(3);
        ws.Value.Sections!.Should().OnlyContain(s => s.Title == "—" && s.Description == null);
        ws.Value.Sections![0].QuestionIds.Should().ContainSingle().Which.Should().Be(fx.OralQuestion.Id);

        ws.Value.Questions.Should().NotBeNull().And.HaveCount(3);
        ws.Value.Questions!.Should().OnlyContain(q =>
            q.Title == "—"
            && q.Content == "—"
            && q.AudioPresignedUrl == null
            && q.SavedWritingDraft == null);
        var oralMasked = ws.Value.Questions!.Single(q => q.QuestionId == fx.OralQuestion.Id);
        oralMasked.Items.Should().NotBeNull().And.ContainSingle();
        oralMasked.Items![0].Id.Should().Be(fx.OralItem.Id);
        oralMasked.Items[0].PromptText.Should().Be("—");

        ws.Value.MediaPreCache.Should().BeEmpty();
        ws.Value.FollowUps.Should().BeEmpty();
        ws.Value.SubmittedQuestionItemIds.Should().BeEmpty();
    }

    [Theory(DisplayName = "Item 4e: CompleteTicketSection replay tuần tự & idempotent (MANUAL_NEXT + SECTION_TIMEOUT) trong SEALED_SYNC và SYNC_ONLY, chặn out-of-order & unsealed MANUAL_NEXT")]
    [InlineData("SEALED_SYNC")]
    [InlineData("SYNC_ONLY")]
    public async Task Item4e_CompleteTicketSection_OrderedAndIdempotentReplay_InSealedSyncAndSyncOnly(string resumeState)
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        // Section1=5m, Section2=5m, Section3=20m; current time = start + 15m -> after Part 1 offline MANUAL_NEXT at +3m, Part 2 runs [3m..8m] so Part 2 is already timed out at +15m!
        var fx = await SeedFixtureAsync(start, end, resumeState: resumeState, section1Minutes: 5, section2Minutes: 5, section3Minutes: 20);
        await using var _ = fx.Db;

        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(15), TimeSpan.Zero));
        var handler = new CompleteTicketSectionCommandHandler(fx.Db, clock);

        // 1. Out-of-order Part 2 first -> SectionNotStarted
        var outOfOrder = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section2.Id,
                SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: new DateTimeOffset(start.AddMinutes(6), TimeSpan.Zero)),
            CancellationToken.None);
        outOfOrder.IsSuccess.Should().BeFalse();
        outOfOrder.Error.Should().Be(OfficialExamErrors.SectionNotStarted);

        // 2. Unsealed new MANUAL_NEXT without OfflineCompletedAtUtc -> CONFLICT: SESSION_SYNC_ONLY
        var unsealedManual = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: null),
            CancellationToken.None);
        unsealedManual.IsSuccess.Should().BeFalse();
        unsealedManual.Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");

        // 3. Ordered MANUAL_NEXT with OfflineCompletedAtUtc on Part 1 -> SUCCEEDS (Part 1 Completed at +3m, Part 2 fast-forwarded TimedOut at +8m, Part 3 InProgress)
        var offlineAt = new DateTimeOffset(start.AddMinutes(3), TimeSpan.Zero);
        var part1Ok = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: offlineAt),
            CancellationToken.None);
        part1Ok.IsSuccess.Should().BeTrue(part1Ok.Error);
        part1Ok.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.Completed);
        part1Ok.Value.CompletedSection.CompletedAt.Should().Be(start.AddMinutes(3));

        // 4. Duplicate retry (lost ACK) on Part 1 -> 200 OK idempotently without duplication
        var part1Dup = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: offlineAt),
            CancellationToken.None);
        part1Dup.IsSuccess.Should().BeTrue(part1Dup.Error);
        part1Dup.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.Completed);
        part1Dup.Value.CompletedSection.CompletedAt.Should().Be(start.AddMinutes(3));
        (await fx.Db.TicketSectionStates.CountAsync(s => s.TicketId == fx.Ticket.Id)).Should().Be(3);

        // 5. Ordered SECTION_TIMEOUT on Part 3 when serverTimedOut == true (advance clock past Part 3 deadline +30m, within 2m grace)
        clock.Set(end.AddSeconds(30));
        var part3Timeout = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section3.Id,
                SectionCompletionReason.SectionTimeout, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: null),
            CancellationToken.None);
        part3Timeout.IsSuccess.Should().BeTrue(part3Timeout.Error);
        part3Timeout.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.TimedOut);

        // Duplicate retry on Part 3 SECTION_TIMEOUT -> 200 OK idempotent
        var part3TimeoutDup = await handler.Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section3.Id,
                SectionCompletionReason.SectionTimeout, true, fx.DeviceId, fx.SessionToken,
                OfflineCompletedAtUtc: null),
            CancellationToken.None);
        part3TimeoutDup.IsSuccess.Should().BeTrue(part3TimeoutDup.Error);
        part3TimeoutDup.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.TimedOut);
    }

    [Fact(DisplayName = "Item 4f: Không có full-submit marker (CanEnterSyncOnly=false) + per-answer OfflineSeal sau deadline -> CheckIn(SealedRetry=true) vào SEALED_SYNC, replay section + upload sealed + finalize, chặn sửa mới unsealed")]
    public async Task Item4f_PerAnswerOfflineSealAfterDeadline_EntersSealedSync_ReplaysUploadsFinalizes_AndRejectsUnsealedEdits()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(20);
        var fx = await SeedFixtureAsync(start, end, resumeState: "ACTIVE", section1Minutes: 10, section2Minutes: 5, section3Minutes: 5);
        await using var _ = fx.Db;

        // Register seal anchor before deadline
        var (sealKey, signSeal) = CreateSealSigner();
        var clock = new MutableTimeProvider(new DateTimeOffset(start.AddMinutes(1), TimeSpan.Zero));
        var anchorRes = await new RecoveryHandler(fx.Db, clock).Handle(
            new RecoveryRequest(fx.Student.Id, fx.Ticket.Id, new SyncReport(0, SealKey: sealKey),
                DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
            CancellationToken.None);
        anchorRes.IsSuccess.Should().BeTrue(anchorRes.Error);

        var (shaHex, shaBase64) = ComputeSha256("sealed-after-deadline-audio");
        var seal = signSeal(fx.Ticket.Id, fx.OralQuestion.Id, fx.OralItem.Id, shaHex, 60_000); // captured at start + 2m

        // Move past ExamDeadlineUtc (within +120s grace) without completing sections (CanEnterSyncOnly == false)
        var afterDeadline = end.AddSeconds(40);
        clock.Set(afterDeadline);

        var checkInRes = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", afterDeadline, fx.DeviceId, "4.1.0", SealedRetry: true),
            CancellationToken.None);
        checkInRes.IsSuccess.Should().BeTrue(checkInRes.Error);
        var sealedToken = checkInRes.Value.ActiveSessionToken!;

        var afterCheckInTicket = await fx.Db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == fx.Ticket.Id);
        afterCheckInTicket.ResumeState.Should().Be("SEALED_SYNC");

        var storage = new FakeStorageService(clock, shaHex);

        // 1. Rejects new unsealed writing draft and unsealed audio upload
        var unsealedDraft = await new SaveWritingDraftCommandHandler(fx.Db, clock).Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.WritingQuestion.Id, null, "New unsealed essay", 1, 20, null, fx.DeviceId, sealedToken),
            CancellationToken.None);
        unsealedDraft.IsSuccess.Should().BeFalse();
        unsealedDraft.Error.Should().Be(OfficialExamErrors.SectionLocked);

        var unsealedAudio = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64, fx.DeviceId, sealedToken, afterDeadline, fx.OralItem.Id, Seal: null),
            CancellationToken.None);
        unsealedAudio.IsSuccess.Should().BeFalse();
        unsealedAudio.Error.Should().Be(OfficialExamErrors.SectionLocked);

        // 2. Supports sealed audio upload + submit in SEALED_SYNC (Section 1 deadline = start + 10m -> wait: adjust Section 1 deadline to end so +40s is inside +120s grace of Section 1)
        var sec1Tracked = await fx.Db.TicketSectionStates.SingleAsync(s => s.TicketId == fx.Ticket.Id && s.SectionId == fx.Section1.Id);
        sec1Tracked.DeadlineUtc = end;
        await fx.Db.SaveChangesAsync();

        var sealedAuth = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64, fx.DeviceId, sealedToken, afterDeadline, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);
        sealedAuth.IsSuccess.Should().BeTrue(sealedAuth.Error);

        var sealedSubmit = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock).Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                sealedAuth.Value.ObjectKey, shaHex, "sealed oral", "sealed oral", null, 30, false,
                fx.DeviceId, sealedToken, fx.OralItem.Id, Seal: seal),
            CancellationToken.None);
        sealedSubmit.IsSuccess.Should().BeTrue(sealedSubmit.Error);

        // 3. Supports ordered section replay in SEALED_SYNC
        var replaySec1 = await new CompleteTicketSectionCommandHandler(fx.Db, clock).Handle(
            new CompleteTicketSectionCommand(
                fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                SectionCompletionReason.SectionTimeout, true, fx.DeviceId, sealedToken),
            CancellationToken.None);
        replaySec1.IsSuccess.Should().BeTrue(replaySec1.Error);

        // 4. Finalizes exam cleanly
        var finalizeRes = await new SubmitOfficialExamCommandHandler(fx.Db, clock).Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, fx.DeviceId, sealedToken, FinalizePerTurn: true),
            CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
    }

    [Fact(DisplayName = "Item 4g: Sau +120s ở SEALED_SYNC, tiêu thụ ALLOW_LATE khi nộp đáp án vẫn cho CompleteTicketSection -> SubmitOfficialExam thành công; còn REJECT (ConsumedAt=null) vẫn bị chặn")]
    public async Task Item4g_Post120sSealedSync_AfterConsumingPerAnswerAllowLate_CompleteSectionAndSubmitSucceed_WhilePlainResolveRemainsBlocked()
    {
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(20);
        var afterGrace = end.AddSeconds(150); // Strictly past EndTime + 120s grace!

        // Sub-scenario A: ALLOW_LATE consumed by SubmitOfficialQuestionAnswer -> CompleteTicketSection -> SubmitOfficialExam ALL SUCCEED
        {
            var fx = await SeedFixtureAsync(start, end, resumeState: "SEALED_SYNC", section1Minutes: 10, section2Minutes: 10, section3Minutes: 0);
            await using var _ = fx.Db;

            var clock = new MutableTimeProvider(new DateTimeOffset(afterGrace, TimeSpan.Zero));
            var (shaHex, shaBase64) = ComputeSha256("post-120s-late-allowed-audio");
            var storage = new FakeStorageService(clock, shaHex);
            var recovery = new RecoveryHandler(fx.Db, clock);

            var incidentId = Guid.NewGuid();
            var reportRes = await recovery.Handle(
                new RecoveryRequest(
                    fx.Student.Id, fx.Ticket.Id,
                    new SyncReport(1, new IncidentReport(incidentId, "SYNC_TIMEOUT", clock.GetUtcNow(), fx.OralQuestion.Id, fx.OralItem.Id, shaHex)),
                    DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
                CancellationToken.None);
            reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

            (await recovery.Handle(new RecoveryRequest(fx.Proctor.Id, incidentId,
                Decision: new("FORWARD", "Witnessed at seat")), default)).IsSuccess.Should().BeTrue();
            var allowLateRes = await recovery.Handle(
                new RecoveryRequest(fx.Officer.Id, incidentId, Decision: new RecoveryDecision("ALLOW_LATE", "Cho phép nộp trễ sau sự cố mạng")),
                CancellationToken.None);
            allowLateRes.IsSuccess.Should().BeTrue(allowLateRes.Error);

            var authRes = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
                new CreateQuestionAudioUploadAuthorizationCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64,
                    fx.DeviceId, fx.SessionToken, afterGrace, fx.OralItem.Id),
                CancellationToken.None);
            authRes.IsSuccess.Should().BeTrue(authRes.Error);

            var submitAnswerRes = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock).Handle(
                new SubmitOfficialQuestionAnswerCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                    authRes.Value.ObjectKey, shaHex, "late allowed oral", "late allowed oral", null, 30, false,
                    fx.DeviceId, fx.SessionToken, fx.OralItem.Id),
                CancellationToken.None);
            submitAnswerRes.IsSuccess.Should().BeTrue(submitAnswerRes.Error);

            // Verify ALLOW_LATE was consumed (Status == RESOLVED, ConsumedAt != null)
            var consumedIncident = await fx.Db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == incidentId);
            consumedIncident.Status.Should().Be("RESOLVED");
            consumedIncident.ConsumedAt.Should().NotBeNull();

            // Clear pending answer count (as Kiosk does after flushing answer) and replay deferred section handoff
            fx.Ticket.PendingAnswerCount = 0;
            await fx.Db.SaveChangesAsync();

            var completeSecRes = await new CompleteTicketSectionCommandHandler(fx.Db, clock).Handle(
                new CompleteTicketSectionCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                    SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                    OfflineCompletedAtUtc: new DateTimeOffset(start.AddMinutes(8), TimeSpan.Zero)),
                CancellationToken.None);
            completeSecRes.IsSuccess.Should().BeTrue(completeSecRes.Error);
            completeSecRes.Value.CompletedSection.Status.Should().Be(TicketSectionStatus.Completed);

            var finalizeRes = await new SubmitOfficialExamCommandHandler(fx.Db, clock).Handle(
                new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "127.0.0.1", null, fx.DeviceId, fx.SessionToken, FinalizePerTurn: true),
                CancellationToken.None);
            finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        }

        // Sub-scenario B: EO REJECT (without ALLOW_LATE, ConsumedAt == null) MUST STILL BLOCK CompleteTicketSection past +120s
        {
            var fx = await SeedFixtureAsync(start, end, resumeState: "SEALED_SYNC", section1Minutes: 10, section2Minutes: 10, section3Minutes: 0);
            await using var _ = fx.Db;

            var clock = new MutableTimeProvider(new DateTimeOffset(afterGrace, TimeSpan.Zero));
            var (shaHex, _) = ComputeSha256("post-120s-plain-resolve");
            var recovery = new RecoveryHandler(fx.Db, clock);

            var incidentId = Guid.NewGuid();
            var reportRes = await recovery.Handle(
                new RecoveryRequest(
                    fx.Student.Id, fx.Ticket.Id,
                    new SyncReport(1, new IncidentReport(incidentId, "SYNC_TIMEOUT", clock.GetUtcNow(), fx.OralQuestion.Id, fx.OralItem.Id, shaHex)),
                    DeviceId: fx.DeviceId, SessionToken: fx.SessionToken),
                CancellationToken.None);
            reportRes.IsSuccess.Should().BeTrue(reportRes.Error);

            (await recovery.Handle(new RecoveryRequest(fx.Proctor.Id, incidentId,
                Decision: new("FORWARD", "Witnessed at seat")), default)).IsSuccess.Should().BeTrue();
            var plainResolveRes = await recovery.Handle(
                new RecoveryRequest(fx.Officer.Id, incidentId, Decision: new RecoveryDecision("REJECT", "Đóng sự cố không cho nộp trễ")),
                CancellationToken.None);
            plainResolveRes.IsSuccess.Should().BeTrue(plainResolveRes.Error);

            var resolvedIncident = await fx.Db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == incidentId);
            resolvedIncident.Status.Should().Be("REJECTED");
            resolvedIncident.ConsumedAt.Should().BeNull();

            var blockedManual = await new CompleteTicketSectionCommandHandler(fx.Db, clock).Handle(
                new CompleteTicketSectionCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                    SectionCompletionReason.ManualNext, true, fx.DeviceId, fx.SessionToken,
                    OfflineCompletedAtUtc: new DateTimeOffset(start.AddMinutes(8), TimeSpan.Zero)),
                CancellationToken.None);
            blockedManual.IsSuccess.Should().BeFalse();
            blockedManual.Error.Should().StartWith("CONFLICT:");

            var blockedTimeout = await new CompleteTicketSectionCommandHandler(fx.Db, clock).Handle(
                new CompleteTicketSectionCommand(
                    fx.Student.Id, fx.Ticket.Id, fx.Section1.Id,
                    SectionCompletionReason.SectionTimeout, true, fx.DeviceId, fx.SessionToken),
                CancellationToken.None);
            blockedTimeout.IsSuccess.Should().BeFalse();
            blockedTimeout.Error.Should().StartWith("CONFLICT:");
        }
    }

    [Theory(DisplayName = "Item 4h: Masked SYNC_ONLY/SEALED_SYNC giải đúng ArchetypeCode/GradingMode/QuestionTypeCode khi đọc qua DbContext mới không có navigation QuestionType (kể cả câu legacy slotless)")]
    [InlineData("SYNC_ONLY")]
    [InlineData("SEALED_SYNC")]
    public async Task Item4h_MaskedSyncQuestions_ResolveArchetypeGradingModeAndTypeCode_WithDetachedNullQuestionTypeNavs(string resumeState)
    {
        var dbName = $"tot-sync-detached-{Guid.NewGuid():N}";
        OralExamDbContext OpenDb() =>
            new(new DbContextOptionsBuilder<OralExamDbContext>().UseInMemoryDatabase(dbName).Options);

        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);
        Guid studentId;
        Guid writingWithSlotId;
        Guid legacySlotlessWritingId;
        string sessionToken;

        await using (var seedDb = OpenDb())
        {
            var officer = new User { Id = Guid.NewGuid(), Email = "eo.det@fpt.edu.vn", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
            var head = new User { Id = Guid.NewGuid(), Email = "dh.det@fpt.edu.vn", FullName = "DH", Role = UserRole.DepartmentHead, IsActive = true };
            var student = new User { Id = Guid.NewGuid(), Email = "sv.det@fpt.edu.vn", FullName = "SV", StudentCode = "SE189099", Role = UserRole.Student, IsActive = true };
            studentId = student.Id;

            var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", StartDate = DateOnly.FromDateTime(start.AddDays(-5)), EndDate = DateOnly.FromDateTime(end.AddDays(30)), IsActive = true };
            var course = new Course { Id = Guid.NewGuid(), Code = "PEN401", Name = "English", Credits = 3, SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
            var writingType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "essay_wr", Name = "Essay Writing", ArchetypeCode = QuestionArchetype.TextWriting, DisplayOrder = 1, IsActive = true, CreatedBy = head.Id };
            var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "Detached Struct", StructureKind = ExamStructureKind.Official, TotalQuestions = 2, DurationMinutes = 30, IsActive = true };
            var sec1 = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "Secret Section", DurationMinutes = 30 };
            var slot1 = new ExamStructureSlot { Id = Guid.NewGuid(), SectionId = sec1.Id, StructureId = structure.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = writingType.Id, Difficulty = QuestionDifficulty.Medium, GradingMode = SlotGradingMode.TextRubric, MaxPoints = 10m };
            var rubric = new Rubric { Id = Guid.NewGuid(), CourseId = course.Id, Name = "R", TotalMaxScore = 10m, IsActive = true, Criteria = [new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 10m, Weight = 1m, OrderIndex = 1 }] };

            var qSlotted = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Secret Slotted Writing", Content = "Secret prompt A", SampleAnswer = new string('A', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, SubmittedBy = head.Id, IsActive = true };
            var qLegacySlotless = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = writingType.Id, RubricId = rubric.Id, Title = "Secret Legacy Writing", Content = "Secret prompt B", SampleAnswer = new string('B', 60), Difficulty = QuestionDifficulty.Medium, BloomLevel = BloomLevel.Apply, ApprovalStatus = ApprovalStatus.Approved, SubmittedBy = head.Id, IsActive = true };
            writingWithSlotId = qSlotted.Id;
            legacySlotlessWritingId = qLegacySlotless.Id;

            var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, CreatedBy = head.Id, SetCode = "DET-01", Status = ExamSetStatus.Official, IsActive = true };
            var session = new OfficialExamSession { Id = Guid.NewGuid(), CourseId = course.Id, SemesterId = semester.Id, Title = "FE", ExamDate = DateOnly.FromDateTime(start), Status = "in_progress", ExamStructureId = structure.Id, CreatedBy = officer.Id };
            var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = session.Id, SemesterId = semester.Id, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, SourceType = SessionSetSourceType.FromBank, HandedOverBy = head.Id, HandedOverAt = start.AddDays(-1) };
            var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = session.Id, ShiftName = "Ca 1", RoomLab = "AL-301", MaxSeats = 24, StartTime = start, EndTime = end, OriginalStartTime = start, OriginalEndTime = end, Status = ExamShiftWindow.InProgress, IsExamPublished = true };

            sessionToken = OfficialExamDeviceGuard.GenerateSessionToken();
            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = student.Id,
                SessionSetId = sessionSet.Id,
                SeatNumber = 1,
                Status = ExamTicketStatus.InProgress,
                ResumeState = resumeState,
                DeviceId = LaptopA,
                DeviceLockedAt = start,
                DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
                ExamStartedAt = start,
                ExamDeadlineUtc = end,
                LastSyncAt = start
            };

            seedDb.AddRange(officer, head, student, semester, course, writingType, structure, sec1, slot1, rubric, qSlotted, qLegacySlotless, examSet, session, sessionSet, shift, ticket);
            seedDb.ExamSetQuestions.AddRange(
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = qSlotted.Id, StructureSlotId = slot1.Id, OrderIndex = 1 },
                new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = qLegacySlotless.Id, StructureSlotId = null, OrderIndex = 2 });
            seedDb.TicketSectionStates.Add(new TicketSectionState { Id = Guid.NewGuid(), TicketId = ticket.Id, SectionId = sec1.Id, SectionOrderIndex = 1, AllocatedSeconds = 1800, StartedAt = start, DeadlineUtc = end, Status = TicketSectionStatus.InProgress });
            await seedDb.SaveChangesAsync();
        }

        // Query through a brand-new DbContext so QuestionType navigation properties are NOT populated in change tracker (mirrors AsNoTracking on real PG16)
        await using var readDb = OpenDb();
        var ws = await new GetMyWorkstationTicketQueryHandler(readDb, new GetMyWorkstationTicketQueryValidator())
            .Handle(new GetMyWorkstationTicketQuery(studentId, "127.0.0.1", start.AddMinutes(5), LaptopA, sessionToken), CancellationToken.None);

        ws.IsSuccess.Should().BeTrue(ws.Error);
        ws.Value.ResumeState.Should().Be(resumeState);
        ws.Value.Questions.Should().NotBeNull().And.HaveCount(2);

        var slottedMasked = ws.Value.Questions!.Single(q => q.QuestionId == writingWithSlotId);
        slottedMasked.Title.Should().Be("—");
        slottedMasked.Content.Should().Be("—");
        slottedMasked.AudioPresignedUrl.Should().BeNull();
        slottedMasked.SavedWritingDraft.Should().BeNull();
        slottedMasked.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
        slottedMasked.GradingMode.Should().Be(SlotGradingMode.TextRubric);
        slottedMasked.QuestionTypeCode.Should().Be("ESSAY_WR");

        var legacyMasked = ws.Value.Questions!.Single(q => q.QuestionId == legacySlotlessWritingId);
        legacyMasked.Title.Should().Be("—");
        legacyMasked.Content.Should().Be("—");
        legacyMasked.AudioPresignedUrl.Should().BeNull();
        legacyMasked.SavedWritingDraft.Should().BeNull();
        legacyMasked.ArchetypeCode.Should().Be(QuestionArchetype.TextWriting);
        legacyMasked.GradingMode.Should().Be(SlotGradingMode.TextRubric);
        legacyMasked.QuestionTypeCode.Should().Be("ESSAY_WR");
    }

    // =========================================================================
    // ITEM 5: Pre-shift [StartTime - 15m, StartTime - 1s] even when IsExamPublished=true & Status="in_progress"
    // =========================================================================

    [Fact(DisplayName = "Item 5: Trong [StartTime - 15m, StartTime - 1s] dù ca đã Publish & in_progress: cho phép check-in/ảnh/đối chiếu/điểm danh; chặn tuyệt đối Start/RefreshMedia/UploadAuth/SubmitAnswer/SaveDraft/SubmitExam (ShiftNotOpen) và không lộ đề; mở khóa đúng StartTime")]
    public async Task Item5_PreShiftWindow_BlocksExamStartMediaAndSubmissionEvenWhenPublishedEarly_ThenUnlocksAtExactStartTime()
    {
        var nowUtc = DateTime.UtcNow;
        var startUtc = nowUtc.AddMinutes(10);
        var endUtc = startUtc.AddMinutes(60);

        var fx = await SeedFixtureAsync(
            startUtc,
            endUtc,
            shiftStatus: ExamShiftWindow.InProgress,
            isExamPublished: true,
            ticketStatus: ExamTicketStatus.Scheduled,
            examStarted: false,
            resumeState: null,
            bindDevice: false,
            seedSectionStates: false,
            checkInPhotoPolicy: CheckInPhotoPolicy.RequiredWithProctorFallback);
        await using var _ = fx.Db;

        // Pre-existing follow-up record to ensure 0% leak before StartTime
        fx.Db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = fx.Ticket.Id,
            ExamQuestionId = fx.OralQuestion.Id,
            QuestionItemId = fx.OralItem.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            GeneratedFollowUpPrompt = "Must not leak before StartTime",
            GradingStatus = "pending",
            SubmittedAt = startUtc.AddMinutes(-12)
        });
        await fx.Db.SaveChangesAsync();

        // Phase 1: StartTime - 10m (inside 15m pre-shift check-in window) -> direct verify, photo, attendance, Lobby CheckIn ALL SUCCEED
        var preCheckUtc = nowUtc;
        var clock = new MutableTimeProvider(new DateTimeOffset(preCheckUtc, TimeSpan.Zero));
        var storage = new FakeStorageService(clock);

        var directReqRes = await new RequestDirectCheckInVerificationCommandHandler(fx.Db).Handle(
            new RequestDirectCheckInVerificationCommand(fx.Student.Id, fx.Ticket.Id, "Xác minh trực tiếp tại bàn"),
            CancellationToken.None);
        directReqRes.IsSuccess.Should().BeTrue(directReqRes.Error);

        var directConfirmRes = await new ConfirmDirectCheckInVerificationCommandHandler(fx.Db).Handle(
            new ConfirmDirectCheckInVerificationCommand(fx.Proctor.Id, fx.Ticket.Id, "Đã kiểm tra thẻ sinh viên"),
            CancellationToken.None);
        directConfirmRes.IsSuccess.Should().BeTrue(directConfirmRes.Error);

        using var photoStream = new MemoryStream(ValidJpegBytes);
        var photoRes = await new UploadTicketCheckInPhotoCommandHandler(fx.Db, storage, clock).Handle(
            new UploadTicketCheckInPhotoCommand(fx.Student.Id, fx.Ticket.Id, photoStream, ValidJpegBytes.Length, LaptopA),
            CancellationToken.None);
        photoRes.IsSuccess.Should().BeTrue(photoRes.Error);

        var attendanceRes = await new UpdateTicketAttendanceCommandHandler(fx.Db).Handle(
            new UpdateTicketAttendanceCommand(fx.Proctor.Id, fx.Ticket.Id, IsPresent: true),
            CancellationToken.None);
        attendanceRes.IsSuccess.Should().BeTrue(attendanceRes.Error);

        var checkInRes = await new CheckInExamTicketCommandHandler(fx.Db, new CheckInExamTicketCommandValidator()).Handle(
            new CheckInExamTicketCommand(fx.Student.Id, fx.Ticket.Id, "10.0.0.10", preCheckUtc, LaptopA, "4.1.0"),
            CancellationToken.None);
        checkInRes.IsSuccess.Should().BeTrue(checkInRes.Error);
        var tokenA = checkInRes.Value.ActiveSessionToken!;

        // Phase 2: StartTime - 1s -> ALL exam/media/submit actions MUST FAIL with ShiftNotOpen, and queries leak 0 content
        var oneSecondBefore = startUtc.AddSeconds(-1);
        clock.Set(oneSecondBefore);
        var (shaHex, shaBase64) = ComputeSha256("pre-start-attempt");

        var startEarly = await new StartExamTicketCommandHandler(fx.Db).Handle(
            new StartExamTicketCommand(fx.Student.Id, fx.Ticket.Id, oneSecondBefore, LaptopA, tokenA, "4.1.0"),
            CancellationToken.None);
        startEarly.IsSuccess.Should().BeFalse();
        startEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var mediaEarly = await new RefreshTicketMediaUrlsCommandHandler(fx.Db, storage, clock).Handle(
            new RefreshTicketMediaUrlsCommand(fx.Student.Id, fx.Ticket.Id, LaptopA, tokenA),
            CancellationToken.None);
        mediaEarly.IsSuccess.Should().BeFalse();
        mediaEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var uploadAuthEarly = await new CreateQuestionAudioUploadAuthorizationCommandHandler(fx.Db, storage, clock: clock).Handle(
            new CreateQuestionAudioUploadAuthorizationCommand(fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, shaBase64, LaptopA, tokenA, oneSecondBefore, fx.OralItem.Id),
            CancellationToken.None);
        uploadAuthEarly.IsSuccess.Should().BeFalse();
        uploadAuthEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var submitAnswerEarly = await new SubmitOfficialQuestionAnswerCommandHandler(fx.Db, storage, clock).Handle(
            new SubmitOfficialQuestionAnswerCommand(
                fx.Student.Id, fx.Ticket.Id, fx.OralQuestion.Id, 0, null,
                "official-exams/key.webm", shaHex, "early", "early", null, 10, false, LaptopA, tokenA, fx.OralItem.Id),
            CancellationToken.None);
        submitAnswerEarly.IsSuccess.Should().BeFalse();
        submitAnswerEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var saveDraftEarly = await new SaveWritingDraftCommandHandler(fx.Db, clock).Handle(
            new SaveWritingDraftCommand(fx.Student.Id, fx.Ticket.Id, fx.WritingQuestion.Id, null, "Early draft", 1, 5, null, LaptopA, tokenA),
            CancellationToken.None);
        saveDraftEarly.IsSuccess.Should().BeFalse();
        saveDraftEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var submitExamEarly = await new SubmitOfficialExamCommandHandler(fx.Db, clock).Handle(
            new SubmitOfficialExamCommand(fx.Student.Id, fx.Ticket.Id, "10.0.0.10", null, LaptopA, tokenA, FinalizePerTurn: true),
            CancellationToken.None);
        submitExamEarly.IsSuccess.Should().BeFalse();
        submitExamEarly.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var wsEarly = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage).Handle(
            new GetMyWorkstationTicketQuery(fx.Student.Id, "10.0.0.10", oneSecondBefore, LaptopA, tokenA),
            CancellationToken.None);
        wsEarly.IsSuccess.Should().BeTrue(wsEarly.Error);
        wsEarly.Value.Questions.Should().BeNull();
        wsEarly.Value.MediaPreCache.Should().BeEmpty();
        wsEarly.Value.FollowUps.Should().BeEmpty();

        var stateEarly = await new GetOfficialExamTicketStateQueryHandler(fx.Db, clock: clock).Handle(
            new GetOfficialExamTicketStateQuery(fx.Student.Id, fx.Ticket.Id, LaptopA, tokenA),
            CancellationToken.None);
        stateEarly.IsSuccess.Should().BeTrue(stateEarly.Error);
        stateEarly.Value.FollowUps.Should().BeEmpty();

        // Phase 3: At exact StartTime -> StartExamTicket succeeds and unlocks content & media!
        clock.Set(startUtc);
        var startExact = await new StartExamTicketCommandHandler(fx.Db).Handle(
            new StartExamTicketCommand(fx.Student.Id, fx.Ticket.Id, startUtc, LaptopA, tokenA, "4.1.0"),
            CancellationToken.None);
        startExact.IsSuccess.Should().BeTrue(startExact.Error);
        startExact.Value.ExamStartedAt.Should().Be(startUtc);

        var wsAtStart = await new GetMyWorkstationTicketQueryHandler(fx.Db, new GetMyWorkstationTicketQueryValidator(), storage).Handle(
            new GetMyWorkstationTicketQuery(fx.Student.Id, "10.0.0.10", startUtc, LaptopA, tokenA),
            CancellationToken.None);
        wsAtStart.IsSuccess.Should().BeTrue(wsAtStart.Error);
        wsAtStart.Value.Questions.Should().NotBeNull().And.HaveCount(3);
        wsAtStart.Value.Questions!.Single(q => q.QuestionId == fx.OralQuestion.Id).Title.Should().Be("Secret Oral Title 1");
        wsAtStart.Value.MediaPreCache.Should().NotBeEmpty();
    }
}
