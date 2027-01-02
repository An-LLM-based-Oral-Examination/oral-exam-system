using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetStudentMyClasses;
using OralExamination.Application.Features.Admin.Commands.UpdateUserRole;
using OralExamination.Application.Features.Admin.Commands.UpdateUserStatus;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;
using OralExamination.Application.Features.OfficialExams.Commands.StartDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.OfficialExams.Queries.GetTicketCheckInPhotoUrl;
using OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class Wave1Mf04ProductionReadinessTests
{
    private static readonly byte[] ValidJpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01];

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        private DateTimeOffset _now = utcNow;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Set(DateTimeOffset value) => _now = value;
    }

    private static OralExamDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"wave1-mf04-{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string prefix, bool isActive = true, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = isActive
    };

    private static async Task<(
        User Officer,
        User Proctor,
        User LecturerProctor,
        User Examiner,
        User Student,
        AcademicProgram Program,
        Semester Semester,
        Course Course,
        ExamStructure Structure,
        ExamStructureSection Section1,
        ExamStructureSection Section2,
        ExamQuestion Question,
        ExamQuestionItem Item,
        ExamSet ExamSet,
        OfficialExamSession Session,
        OfficialExamSessionSet SessionSet,
        RealExamSessionShift Shift,
        StudentExamTicket Ticket,
        string DeviceId,
        string SessionToken)> SeedRichScenarioAsync(
        OralExamDbContext db,
        DateTime startUtc,
        DateTime endUtc,
        string shiftStatus = ExamShiftWindow.InProgress,
        bool isExamPublished = true,
        string ticketStatus = ExamTicketStatus.InProgress,
        string? resumeState = "ACTIVE",
        string courseCode = "SWD392",
        string programCode = "SE",
        bool useLecturerAsProctor = false)
    {
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo");
        var proctor = MakeUser(UserRole.Proctor, "proctor");
        var lecturerProctor = MakeUser(UserRole.Lecturer, "lec-proctor");
        var examiner = MakeUser(UserRole.Lecturer, "examiner");
        var student = MakeUser(UserRole.Student, "student", studentCode: "SE181234");
        var head = MakeUser(UserRole.DepartmentHead, "head");

        var program = new AcademicProgram
        {
            Id = Guid.NewGuid(),
            Code = programCode,
            Name = $"Program {programCode}",
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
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
            Code = courseCode,
            Name = $"Course {courseCode}",
            Credits = 3,
            SemesterId = semester.Id,
            AcademicProgramId = program.Id,
            AcademicProgram = program,
            DepartmentHeadUserId = head.Id,
            IsActive = true
        };
        var qType = new CourseQuestionType
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Code = "ORAL",
            Name = "Oral Standard",
            ArchetypeCode = QuestionArchetype.OralStandard,
            DisplayOrder = 1,
            IsActive = true,
            CreatedBy = head.Id
        };
        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = head.Id,
            Name = "Official Blueprint",
            StructureKind = ExamStructureKind.Official,
            TotalQuestions = 1,
            DurationMinutes = 30,
            IsActive = true
        };
        var section1 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 1,
            Title = "Part 1",
            DurationMinutes = 10
        };
        var section2 = new ExamStructureSection
        {
            Id = Guid.NewGuid(),
            StructureId = structure.Id,
            OrderIndex = 2,
            Title = "Part 2",
            DurationMinutes = 20
        };
        var slot1 = new ExamStructureSlot
        {
            Id = Guid.NewGuid(),
            SectionId = section1.Id,
            StructureId = structure.Id,
            SlotOrderInSection = 1,
            GlobalOrderIndex = 1,
            QuestionTypeId = qType.Id,
            Difficulty = QuestionDifficulty.Medium,
            MaxPoints = 10m
        };
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric 10",
            TotalMaxScore = 10m,
            IsActive = true,
            Criteria =
            [
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C1", MaxScore = 5m, Weight = 0.5m, OrderIndex = 1 },
                new RubricCriterion { Id = Guid.NewGuid(), CriterionName = "C2", MaxScore = 5m, Weight = 0.5m, OrderIndex = 2 }
            ]
        };
        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            QuestionTypeId = qType.Id,
            RubricId = rubric.Id,
            Rubric = rubric,
            Title = "Official Question 1",
            Content = "Explain dependency inversion principle in detail.",
            SampleAnswer = new string('A', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            SubmittedBy = examiner.Id,
            AudioObjectKey = $"exam-media/questions/{course.Id:D}/{Guid.NewGuid():N}.mp3",
            IsActive = true
        };
        var item = new ExamQuestionItem
        {
            Id = Guid.NewGuid(),
            ExamQuestionId = question.Id,
            OrderIndex = 1,
            PromptText = "Sub prompt 1",
            ExpectedAnswer = "Expected answer 1",
            InternalWeight = 1m
        };
        var examSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            StructureId = structure.Id,
            CreatedBy = examiner.Id,
            SetCode = $"SET-{Guid.NewGuid():N}"[..14],
            Status = ExamSetStatus.Official,
            IsActive = true
        };
        var setQuestion = new ExamSetQuestion
        {
            Id = Guid.NewGuid(),
            ExamSetId = examSet.Id,
            ExamQuestionId = question.Id,
            StructureSlotId = slot1.Id,
            OrderIndex = 1
        };
        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = $"{courseCode} Final Exam",
            ExamDate = DateOnly.FromDateTime(startUtc),
            Status = shiftStatus == ExamShiftWindow.Scheduled ? "scheduled" : "in_progress",
            ExamStructureId = structure.Id,
            ExamDistributionMode = ExamDistributionModes.Resolve(programCode, courseCode),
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
        var assignedProctorId = useLecturerAsProctor ? lecturerProctor.Id : proctor.Id;
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1",
            RoomLab = "Lab 201",
            MaxSeats = 24,
            StartTime = startUtc,
            EndTime = endUtc,
            OriginalStartTime = startUtc,
            OriginalEndTime = endUtc,
            ProctorUserId = assignedProctorId,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = isExamPublished,
            CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredWithProctorFallback
        };
        const string deviceId = "BYOD-WAVE1-DEVICE-0001";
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
            DeviceId = deviceId,
            DeviceLockedAt = startUtc,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(token),
            ExamStartedAt = ticketStatus == ExamTicketStatus.InProgress ? startUtc : null,
            ExamDeadlineUtc = ticketStatus == ExamTicketStatus.InProgress ? endUtc : null,
            LastSyncAt = ticketStatus == ExamTicketStatus.InProgress ? startUtc : null
        };

        db.AddRange(
            officer, proctor, lecturerProctor, examiner, student, head,
            program, semester, course, qType, structure, section1, section2, slot1,
            rubric, question, item, examSet, setQuestion, session, sessionSet, shift, ticket);
        db.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = course.Id,
            LecturerUserId = examiner.Id,
            AssignedByUserId = head.Id,
            IsActive = true
        });
        await db.SaveChangesAsync();

        return (officer, proctor, lecturerProctor, examiner, student, program, semester, course, structure,
            section1, section2, question, item, examSet, session, sessionSet, shift, ticket, deviceId, token);
    }

    // -------------------------------------------------------------------------
    // [P0-1] Suspend × Recovery Deadlock
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "EO-02: Đình chỉ đóng yêu cầu thi tiếp, giữ sự cố đồng bộ độc lập và không chặn đóng ca")]
    public async Task P0_1_SuspendExamTicket_ClosesResumeOnly_AndUnblocksShiftClose()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-15), now.AddMinutes(30), resumeState: "HOLD");

        var incOpen = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED",
            Status = "FORWARDED", DetectedAt = now.AddMinutes(-5), ReportedAt = now.AddMinutes(-5)
        };
        var incLate = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SYNC_TIMEOUT",
            Status = "LATE_ALLOWED", DetectedAt = now.AddMinutes(-3), ReportedAt = now.AddMinutes(-3)
        };
        db.ExamRecoveryIncidents.AddRange(incOpen, incLate);
        await db.SaveChangesAsync();

        // Trước khi đình chỉ -> vé InProgress có incident mở -> BlocksClose = true
        (await RecoveryGate.BlocksClose(db, s.Shift.Id, default, now)).Should().BeTrue();

        var suspendRes = await new SuspendExamTicketCommandHandler(db).Handle(
            new SuspendExamTicketCommand(s.Officer.Id, s.Ticket.Id, "Vi phạm mang thiết bị thu phát vào phòng thi"),
            default);
        suspendRes.IsSuccess.Should().BeTrue(suspendRes.Error);

        var reloadedIncidents = await db.ExamRecoveryIncidents.AsNoTracking()
            .Where(i => i.TicketId == s.Ticket.Id)
            .ToListAsync();
        reloadedIncidents.Should().HaveCount(2);
        reloadedIncidents.Single(i => i.Id == incLate.Id).Status.Should().Be("LATE_ALLOWED");
        reloadedIncidents.Should().ContainSingle(i =>
            i.Id == incOpen.Id &&
            i.Status == "RESOLVED"
            && i.ResolvedBy == s.Officer.Id
            && i.ResolvedAt.HasValue
            && i.Reason == "Tự động đóng do đình chỉ vé thi");
        s.Ticket.ResumeState.Should().Be("ACTIVE");
        reloadedIncidents.Single(i => i.Id == incOpen.Id).DetectedAt.Should().Be(now.AddMinutes(-5));

        var incidentAudits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == "exam_recovery_incidents" && a.Action == "RESOLVE")
            .ToListAsync();
        incidentAudits.Should().ContainSingle(a => a.EntityId == incOpen.Id);

        // Sau khi đình chỉ -> BlocksClose = false
        (await RecoveryGate.BlocksClose(db, s.Shift.Id, default, now)).Should().BeFalse();

        // Ngay cả nếu còn incident OPEN gắn vào vé đã Audited/Submitted/Locked -> BlocksClose vẫn không deadlock
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED",
            Status = "OPEN", DetectedAt = now, ReportedAt = now
        });
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksClose(db, s.Shift.Id, default, now)).Should().BeFalse();
    }

    // -------------------------------------------------------------------------
    // [P0-2 BE + P1-1] Lecturer-as-Proctor 100% Closure
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-2 + P1-1: Giảng viên làm Giám thị được mở đề, xem ảnh check-in, xem tổng quan ca (ẩn điểm), gọi policy và bị khóa deactivation/role-change")]
    public async Task P0_2_And_P1_1_LecturerAsProctor_FullClosure()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(
            db,
            now.AddMinutes(-10),
            now.AddMinutes(50),
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: false,
            ticketStatus: ExamTicketStatus.Scheduled,
            resumeState: null,
            useLecturerAsProctor: true);
        s.Ticket.CheckInPhotoObjectKey = $"official-exams/shifts/{s.Shift.Id:D}/check-in/01_SE181234.jpg";
        s.Ticket.CheckInPhotoCapturedAt = now.AddMinutes(-2);
        s.Ticket.CheckInPhotoSha256 = new string('a', 64);
        s.Shift.CertificateHash = "secret-cert-hash";
        await db.SaveChangesAsync();

        // 1. PublishExamShift succeeds with active Lecturer as ProctorUserId
        var publishRes = await new PublishExamShiftCommandHandler(db).Handle(
            new PublishExamShiftCommand(s.Shift.Id, s.Officer.Id, UserRole.ExaminationOfficer),
            default);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);

        // 2. GetTicketCheckInPhotoUrl allows assigned Lecturer proctor
        var storage = new Mock<IStorageService>();
        storage.Setup(st => st.CreatePresignedDownloadUrlAsync(s.Ticket.CheckInPhotoObjectKey!, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.test/photo", s.Ticket.CheckInPhotoObjectKey!, now.AddMinutes(5)));
        var photoRes = await new GetTicketCheckInPhotoUrlQueryHandler(db, storage.Object).Handle(
            new GetTicketCheckInPhotoUrlQuery(s.LecturerProctor.Id, s.Ticket.Id),
            default);
        photoRes.IsSuccess.Should().BeTrue(photoRes.Error);
        photoRes.Value.PreviewUrl.Should().Be("https://r2.test/photo");

        // 3. GetShiftOverview allows assigned Lecturer proctor and redacts CertificateHash like Proctor
        var overviewRes = await new GetShiftOverviewQueryHandler(db).Handle(
            new GetShiftOverviewQuery(s.Shift.Id, s.LecturerProctor.Id, UserRole.Lecturer),
            default);
        overviewRes.IsSuccess.Should().BeTrue(overviewRes.Error);
        overviewRes.Value.CertificateHash.Should().BeNull();

        // 4. OfficialExamsController.GetKioskEnvironmentPolicy includes lecturer in [Authorize(Roles = ...)]
        var policyMethod = typeof(OfficialExamsController).GetMethod(nameof(OfficialExamsController.GetKioskEnvironmentPolicy));
        policyMethod.Should().NotBeNull();
        var authAttr = policyMethod!.GetCustomAttribute<AuthorizeAttribute>();
        authAttr.Should().NotBeNull();
        authAttr!.Roles!.Split(',').Select(r => r.Trim()).Should().Contain(UserRole.Lecturer);

        // 5. P1-1: Admin cannot deactivate or change role of Lecturer assigned as ProctorUserId on active shift
        var admin = MakeUser(UserRole.Admin, "admin");
        db.Users.Add(admin);
        await db.SaveChangesAsync();

        var deactivateRes = await new UpdateUserStatusCommandHandler(db).Handle(
            new UpdateUserStatusCommand(admin.Id, s.LecturerProctor.Id, IsActive: false, Reason: "Test lock"),
            default);
        deactivateRes.IsSuccess.Should().BeFalse();
        deactivateRes.Error.Should().Contain("Giám thị");

        var roleChangeRes = await new UpdateUserRoleCommandHandler(db).Handle(
            new UpdateUserRoleCommand(admin.Id, s.LecturerProctor.Id, UserRole.Proctor),
            default);
        roleChangeRes.IsSuccess.Should().BeFalse();
        roleChangeRes.Error.Should().Contain("Giám thị");
    }

    // -------------------------------------------------------------------------
    // [P0-4 BE] Pre-Check Photo & Direct Check-In Before Exam Publish
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-4: Cho phép tải ảnh check-in và yêu cầu/xác nhận đối chiếu trực tiếp khi ca scheduled trong khung giờ dù chưa Publish đề")]
    public async Task P0_4_PreCheckPhotoAndDirectVerification_AllowedBeforeExamPublish_WithinScheduledWindow()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(
            db,
            now.AddMinutes(-5),
            now.AddMinutes(55),
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: false,
            ticketStatus: ExamTicketStatus.Scheduled,
            resumeState: null);
        s.Ticket.DeviceId = null;
        s.Ticket.DeviceSessionTokenHash = null;
        await db.SaveChangesAsync();

        // 1. Direct check-in request & confirm succeed before IsExamPublished
        var reqRes = await new RequestDirectCheckInVerificationCommandHandler(db).Handle(
            new RequestDirectCheckInVerificationCommand(s.Student.Id, s.Ticket.Id, "Webcam laptop không phản hồi"),
            default);
        reqRes.IsSuccess.Should().BeTrue(reqRes.Error);

        var confirmRes = await new ConfirmDirectCheckInVerificationCommandHandler(db).Handle(
            new ConfirmDirectCheckInVerificationCommand(s.Proctor.Id, s.Ticket.Id, "Đã kiểm tra thẻ SV trực tiếp"),
            default);
        confirmRes.IsSuccess.Should().BeTrue(confirmRes.Error);
        confirmRes.Value.Status.Should().Be(DirectCheckInVerificationStatus.Confirmed);

        // 2. Upload check-in photo also succeeds before IsExamPublished inside scheduled window
        var storage = new Mock<IStorageService>();
        storage.Setup(st => st.UploadFileAsync(It.IsAny<Stream>(), It.IsAny<string>(), "image/jpeg"))
            .ReturnsAsync((Stream _, string k, string _) => k);
        storage.Setup(st => st.CreatePresignedDownloadUrlAsync(It.IsAny<string>(), TimeSpan.FromMinutes(5), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string k, TimeSpan _, CancellationToken _) => new StoragePresignedDownloadResult("https://r2.test/pic", k, now.AddMinutes(5)));

        using var photoStream = new MemoryStream(ValidJpegBytes);
        var uploadRes = await new UploadTicketCheckInPhotoCommandHandler(db, storage.Object, new FixedTimeProvider(now)).Handle(
            new UploadTicketCheckInPhotoCommand(s.Student.Id, s.Ticket.Id, photoStream, ValidJpegBytes.Length, "BYOD-PRECHECK-UNPUB-01"),
            default);
        uploadRes.IsSuccess.Should().BeTrue(uploadRes.Error);

        // 3. Inside 15-minute early pre-shift window (10m before StartTime) -> allowed even before IsExamPublished
        s.Shift.StartTime = now.AddMinutes(10);
        await db.SaveChangesAsync();
        using var earlyAllowedStream = new MemoryStream(ValidJpegBytes);
        var earlyAllowedRes = await new UploadTicketCheckInPhotoCommandHandler(db, storage.Object, new FixedTimeProvider(now)).Handle(
            new UploadTicketCheckInPhotoCommand(s.Student.Id, s.Ticket.Id, earlyAllowedStream, ValidJpegBytes.Length, "BYOD-PRECHECK-UNPUB-01"),
            default);
        earlyAllowedRes.IsSuccess.Should().BeTrue(earlyAllowedRes.Error);

        // 4. Outside 15-minute early pre-shift window (16m before StartTime) -> rejected with ATTENDANCE_WINDOW_NOT_OPEN
        s.Shift.StartTime = now.AddMinutes(16);
        await db.SaveChangesAsync();
        using var earlyStream = new MemoryStream(ValidJpegBytes);
        var earlyRes = await new UploadTicketCheckInPhotoCommandHandler(db, storage.Object, new FixedTimeProvider(now)).Handle(
            new UploadTicketCheckInPhotoCommand(s.Student.Id, s.Ticket.Id, earlyStream, ValidJpegBytes.Length, "BYOD-PRECHECK-UNPUB-01"),
            default);
        earlyRes.IsSuccess.Should().BeFalse();
        earlyRes.Error.Should().Contain("ATTENDANCE_WINDOW_NOT_OPEN");
    }

    // -------------------------------------------------------------------------
    // [P0-5b BE] Device Unlock After SESSION_INTERRUPTED Approval
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-5b: Mở khóa thiết bị cho phép sau khi SESSION_INTERRUPTED đã APPROVED/DENIED và chỉ chặn khi OPEN/FORWARDED hoặc SYNC_TIMEOUT hoạt động")]
    public async Task P0_5b_UnlockDevice_AllowedAfterApprovedSessionInterrupted_BlockedForOpenOrSyncTimeout()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-10), now.AddMinutes(50), resumeState: "HOLD");
        var incident = new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED",
            Status = "FORWARDED", DetectedAt = now.AddMinutes(-2), ReportedAt = now.AddMinutes(-2)
        };
        db.ExamRecoveryIncidents.Add(incident);
        await db.SaveChangesAsync();

        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(db, new FixedTimeProvider(now));

        // 1. Unapproved FORWARDED SESSION_INTERRUPTED -> blocked
        (await RecoveryGate.BlocksTransfer(db, s.Ticket.Id, default)).Should().BeTrue();
        var blocked = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(s.Officer.Id, s.Ticket.Id, "Thử mở khóa khi chưa duyệt sự cố"),
            default);
        blocked.IsSuccess.Should().BeFalse();

        // 2. Approved SESSION_INTERRUPTED -> allowed!
        incident.Status = "APPROVED";
        s.Ticket.ResumeState = "RESUME_READY";
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksTransfer(db, s.Ticket.Id, default)).Should().BeFalse();

        var allowed = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(s.Officer.Id, s.Ticket.Id, "Máy cũ hỏng nguồn, đã duyệt sự cố để đổi máy dự phòng", ReconciliationConfirmed: true),
            default);
        allowed.IsSuccess.Should().BeTrue(allowed.Error);
        s.Ticket.DeviceId.Should().BeNull();

        // 3. Rebind device & verify SYNC_TIMEOUT LATE_ALLOWED still blocks transfer
        s.Ticket.DeviceId = "BYOD-WAVE1-BACKUP-0002";
        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SYNC_TIMEOUT",
            Status = "LATE_ALLOWED", DetectedAt = now, ReportedAt = now
        });
        await db.SaveChangesAsync();
        (await RecoveryGate.BlocksTransfer(db, s.Ticket.Id, default)).Should().BeTrue();
    }

    // -------------------------------------------------------------------------
    // [P0-6b/c BE] Offline SEALED_SYNC Replay & Post-Expiry Approval
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P0-6b/c: Duyệt APPROVE_RESUME sau hạn chuyển vé sang SEALED_SYNC và CompleteTicketSection cho phép replay offline khi SEALED_SYNC")]
    public async Task P0_6bc_PostExpiryApproval_TransitionsToSealedSync_AndAllowsOfflineSectionReplay()
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(20);
        var s = await SeedRichScenarioAsync(db, start, end, resumeState: "HOLD");
        s.Ticket.ExamDeadlineUtc = end;
        s.Ticket.LastSyncAt = start.AddMinutes(2);
        db.TicketSectionStates.AddRange(
            new TicketSectionState
            {
                TicketId = s.Ticket.Id, SectionId = s.Section1.Id, SectionOrderIndex = 1,
                AllocatedSeconds = 600, StartedAt = start, DeadlineUtc = start.AddMinutes(10),
                Status = TicketSectionStatus.InProgress
            },
            new TicketSectionState
            {
                TicketId = s.Ticket.Id, SectionId = s.Section2.Id, SectionOrderIndex = 2,
                AllocatedSeconds = 600, Status = TicketSectionStatus.NotStarted
            });
        await db.SaveChangesAsync();

        // Student reports interruption after exam deadline (08:21 > 08:20), proctor forwards at 08:22
        var clock = new FixedTimeProvider(new DateTimeOffset(start.AddMinutes(21), TimeSpan.Zero));
        var recovery = new RecoveryHandler(db, clock);
        var incId = Guid.NewGuid();
        (await recovery.Handle(
            new RecoveryRequest(s.Student.Id, s.Ticket.Id,
                new SyncReport(1, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
                DeviceId: s.DeviceId, SessionToken: s.SessionToken),
            default)).IsSuccess.Should().BeTrue();

        clock.Set(new DateTimeOffset(start.AddMinutes(22), TimeSpan.Zero));
        (await recovery.Handle(
            new RecoveryRequest(s.Proctor.Id, incId, Decision: new("FORWARD", "Mất mạng phòng thi")),
            default)).IsSuccess.Should().BeTrue();

        // EO approves at 08:23 (past deadline 08:20!) -> transitions to SEALED_SYNC + RESOLVED
        clock.Set(new DateTimeOffset(start.AddMinutes(23), TimeSpan.Zero));
        var approveRes = await recovery.Handle(
            new RecoveryRequest(s.Officer.Id, incId, Decision: new("APPROVE_RESUME", "Cho nộp bài niêm phong")),
            default);
        approveRes.IsSuccess.Should().BeTrue(approveRes.Error);
        s.Ticket.ResumeState.Should().Be("SEALED_SYNC");
        (await db.ExamRecoveryIncidents.SingleAsync(i => i.Id == incId)).Status.Should().Be("RESOLVED");

        // Kiosk awaitResume poll still gets 200 OK in SEALED_SYNC
        var pollRes = await recovery.Handle(
            new RecoveryRequest(s.Student.Id, s.Ticket.Id,
                new SyncReport(1, new IncidentReport(incId, "SESSION_INTERRUPTED", clock.GetUtcNow())),
                DeviceId: s.DeviceId, SessionToken: s.SessionToken),
            default);
        pollRes.IsSuccess.Should().BeTrue(pollRes.Error);

        // Live advance (no OfflineCompletedAtUtc) in SEALED_SYNC still rejected with SESSION_SYNC_ONLY
        var completeHandler = new CompleteTicketSectionCommandHandler(db, clock);
        var liveRes = await completeHandler.Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken),
            default);
        liveRes.IsSuccess.Should().BeFalse();
        liveRes.Error.Should().Be("CONFLICT: SESSION_SYNC_ONLY");

        // 2b. Offline replay past +120s grace (08:23 > 08:22) WITHOUT LATE_ALLOWED -> rejected per Decision 6-A
        var lateBlockedRes = await completeHandler.Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken, start.AddMinutes(5)),
            default);
        lateBlockedRes.IsSuccess.Should().BeFalse();
        lateBlockedRes.Error.Should().Contain("2 phút ân hạn");

        // 2c. Offline replay at exactly +120s grace (08:22) succeeds in SEALED_SYNC
        clock.Set(new DateTimeOffset(end.AddSeconds(120), TimeSpan.Zero));
        var replayRes = await completeHandler.Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken, start.AddMinutes(5)),
            default);
        replayRes.IsSuccess.Should().BeTrue(replayRes.Error);
        var sec1 = await db.TicketSectionStates.AsNoTracking().SingleAsync(x => x.SectionId == s.Section1.Id);
        var sec2 = await db.TicketSectionStates.AsNoTracking().SingleAsync(x => x.SectionId == s.Section2.Id);
        sec1.Status.Should().Be(TicketSectionStatus.Completed);
        sec1.CompletedAt.Should().Be(start.AddMinutes(5));
        sec2.Status.Should().Be(TicketSectionStatus.TimedOut);
        sec2.StartedAt.Should().Be(start.AddMinutes(5));
    }

    // -------------------------------------------------------------------------
    [Fact]
    public async Task RoomSummary_MatchesForwardedAndUnforwardedQueueTimes()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-30), now.AddMinutes(10));
        var id = Guid.NewGuid();
        db.ExamRecoveryIncidents.AddRange(
            new ExamRecoveryIncident {
                Id = id, TicketId = s.Ticket.Id, Kind = "SESSION_INTERRUPTED", Status = "FORWARDED",
                DetectedAt = now.AddMinutes(-5), ReportedAt = now.AddMinutes(-4)
            },
            new ExamRecoveryIncident {
                Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "STORAGE_ERROR", Status = "OPEN",
                DetectedAt = now.AddMinutes(-2), ReportedAt = now.AddMinutes(-2)
            });
        db.AuditLogs.Add(new AuditLog {
            Id = Guid.NewGuid(), EntityName = "exam_recovery_incidents", EntityId = id,
            Action = "FORWARD", UserId = s.Proctor.Id, CreatedAt = now.AddMinutes(-1)
        });
        await db.SaveChangesAsync();
        var handler = new RecoveryHandler(db);
        var result = await handler.Handle(new IncidentInbox(s.Officer.Id, Summary: true), default);
        var items = JsonSerializer.SerializeToElement(result.Value).EnumerateArray().ToArray();
        items.Should().HaveCount(2);
        foreach (var item in items)
        {
            item.GetProperty("ShiftId").GetGuid().Should().Be(s.Shift.Id);
            var queued = item.GetProperty("Id").GetGuid() == id ? now.AddMinutes(-1) : now.AddMinutes(-2);
            item.GetProperty("queuedAt").GetDateTime().Should().Be(queued);
        }
    }

    // EO-02: preserve evidence, expire the right to suspend.
    // -------------------------------------------------------------------------
    [Theory]
    [InlineData("submitted")]
    [InlineData("completed")]
    [InlineData("end-time")]
    public async Task P0_8_UnresolvedDiscipline_ExpiresWithoutOverwritingEvidence(string cutoff)
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-30), now.AddMinutes(10));

        // Proctor submits violation with RequestSuspension = true during in_progress shift
        var recRes = await new RecordProctorViolationCommandHandler(db).Handle(
            new RecordProctorViolationCommand(
                s.Proctor.Id, s.Shift.Id, s.Ticket.Id, null,
                AntiCheatEventType.ProctorReportedViolation, AntiCheatSeverity.Critical,
                "Phát hiện sử dụng điện thoại trong phòng thi", "evt-p0-8", RequestSuspension: true),
            default);
        recRes.IsSuccess.Should().BeTrue(recRes.Error);
        var logId = (await DisciplineReview.Pending(db).SingleAsync()).Id;

        var live = new RecoveryHandler(db);
        var liveInbox = await live.Handle(new IncidentInbox(s.Officer.Id), default);
        var liveRow = JsonSerializer.SerializeToElement(liveInbox.Value)[0];
        liveRow.GetProperty("canSuspend").GetBoolean().Should().BeTrue();
        liveRow.GetProperty("pendingDisciplineId").GetGuid().Should().Be(logId);
        var summary = await live.Handle(new IncidentInbox(s.Officer.Id, Summary: true), default);
        var proposal = JsonSerializer.SerializeToElement(summary.Value)[0];
        proposal.GetProperty("ShiftId").GetGuid().Should().Be(s.Shift.Id);
        proposal.GetProperty("queuedAt").GetDateTime().Should().Be(liveRow.GetProperty("queuedAt").GetDateTime());
        if (cutoff == "completed") s.Shift.Status = ExamShiftWindow.Completed;
        if (cutoff == "submitted")
        {
            s.Ticket.Status = ExamTicketStatus.Submitted;
            s.Ticket.SubmittedAt = now;
        }
        await db.SaveChangesAsync();

        var clock = new FixedTimeProvider(cutoff == "end-time" ? s.Shift.EndTime : now);
        var inboxHandler = new RecoveryHandler(db, clock);
        var summaryRes = await inboxHandler.Handle(new IncidentInbox(s.Officer.Id, Summary: true), default);
        summaryRes.IsSuccess.Should().BeTrue(summaryRes.Error);
        JsonSerializer.Serialize(summaryRes.Value).Should().NotContain(logId.ToString());

        var historyRes = await inboxHandler.Handle(new IncidentInbox(s.Officer.Id, History: true), default);
        historyRes.IsSuccess.Should().BeTrue(historyRes.Error);
        var row = JsonSerializer.SerializeToElement(historyRes.Value)[0];
        row.GetProperty("Id").GetGuid().Should().Be(logId);
        row.GetProperty("Status").GetString().Should().Be("EXPIRED");
        row.GetProperty("canSuspend").GetBoolean().Should().BeFalse();
        row.GetProperty("pendingDisciplineId").ValueKind.Should().Be(JsonValueKind.Null);

        var suspendHandler = new SuspendExamTicketCommandHandler(db, clock);
        var sender = new Mock<ISender>();
        sender.Setup(m => m.Send(It.IsAny<SuspendExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .Returns((SuspendExamTicketCommand cmd, CancellationToken ct) => suspendHandler.Handle(cmd, ct));
        var reviewer = new ReviewViolationCommandHandler(db, sender.Object, clock);
        var decision = new ReviewViolationCommand(s.Officer.Id, logId, true, "Xác minh biên bản vi phạm quy chế phòng thi");
        (await reviewer.Handle(decision, default)).IsSuccess.Should().BeFalse();
        (await reviewer.Handle(decision with { Suspend = false }, default)).IsSuccess.Should().BeFalse();
        (await suspendHandler.Handle(new(s.Officer.Id, s.Ticket.Id, decision.Reason), default)).IsSuccess.Should().BeFalse();
        var lateProposal = await new RecordProctorViolationCommandHandler(db, clock: clock).Handle(
            new(s.Proctor.Id, s.Shift.Id, s.Ticket.Id, null, AntiCheatEventType.ProctorReportedViolation,
                AntiCheatSeverity.Critical, "Đề nghị sau hạn", "late", RequestSuspension: true), default);
        lateProposal.IsSuccess.Should().BeFalse();
        (await db.LecturerAudits.CountAsync()).Should().Be(0);
        (await db.ExamAntiCheatLogs.CountAsync()).Should().Be(1);
        (await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == s.Ticket.Id)).Status
            .Should().Be(cutoff == "submitted" ? ExamTicketStatus.Submitted : ExamTicketStatus.InProgress);
    }

    // -------------------------------------------------------------------------
    // [P1-2] UpdateExamShiftStatusCommandHandler does not start Lobby clocks
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-2: Mở ca thủ công sang in_progress KHÔNG tự set ExamStartedAt hay tạo đồng hồ Section/Slot cho vé đang chờ ở Lobby")]
    public async Task P1_2_ManualShiftStart_DoesNotStartLobbyTicketClocks()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(
            db, now.AddMinutes(-5), now.AddMinutes(55),
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: false,
            ticketStatus: ExamTicketStatus.InProgress,
            resumeState: null);
        // Proctor marked attendance early (Status=InProgress, DeviceId!=null), but student has NOT clicked Start (ExamStartedAt=null)
        s.Ticket.ExamStartedAt = null;
        s.Ticket.ExamDeadlineUtc = null;
        await db.SaveChangesAsync();

        var res = await new UpdateExamShiftStatusCommandHandler(db).Handle(
            new UpdateExamShiftStatusCommand(s.Officer.Id, UserRole.ExaminationOfficer, s.Shift.Id, ExamShiftWindow.InProgress),
            default);
        res.IsSuccess.Should().BeTrue(res.Error);

        var reloaded = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == s.Ticket.Id);
        reloaded.ExamStartedAt.Should().BeNull();
        reloaded.ExamDeadlineUtc.Should().BeNull();
        (await db.TicketSectionStates.CountAsync(x => x.TicketId == s.Ticket.Id)).Should().Be(0);
        (await db.TicketSlotStates.CountAsync(x => x.TicketId == s.Ticket.Id)).Should().Be(0);
    }

    // -------------------------------------------------------------------------
    // [P1-3] Centralized English Course Detection & AcademicProgramCode Mapping
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-3: ENT403/PEN401 dưới mã ngành ENG thống nhất SHARED_PER_SHIFT, STT tiếng Anh và map AcademicProgramCode trên ExamSetDto")]
    public async Task P1_3_EnglishCourseDetection_And_ExamSetAcademicProgramCodeMapping()
    {
        ExamDistributionModes.Resolve("ENG", "ENT403").Should().Be(ExamDistributionModes.SharedPerShift);
        ExamDistributionModes.Resolve("ENG", "PEN401").Should().Be(ExamDistributionModes.SharedPerShift);
        ExamDistributionModes.Resolve("ENT", "CRS101").Should().Be(ExamDistributionModes.SharedPerShift);
        ExamDistributionModes.Resolve("SE", "SWD392").Should().Be(ExamDistributionModes.UniquePerStudent);
        ExamDistributionModes.Resolve("SE", "ENW492").Should().Be(ExamDistributionModes.UniquePerStudent);
        ExamDistributionModes.Resolve("SE", "ENTERPRISE101").Should().Be(ExamDistributionModes.UniquePerStudent);

        SpeechCourseLanguage.UsesEnglishStt("ENG", "ENT403").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("ENG", "PEN401").Should().BeTrue();
        SpeechCourseLanguage.UsesEnglishStt("SE", "SWD392").Should().BeFalse();

        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-10), now.AddMinutes(50), courseCode: "ENT403", programCode: "ENG");
        s.Session.ExamDistributionMode.Should().Be(ExamDistributionModes.SharedPerShift);

        var getRes = await new GetExamSetByIdQueryHandler(db).Handle(
            new GetExamSetByIdQuery(s.ExamSet.Id, s.Examiner.Id, UserRole.Lecturer),
            default);
        getRes.IsSuccess.Should().BeTrue(getRes.Error);
        getRes.Value.AcademicProgramCode.Should().Be("ENG");

        // UpdateExamSet (on a draft set without handover) also maps AcademicProgramCode
        var draftSet = new ExamSet
        {
            Id = Guid.NewGuid(),
            CourseId = s.Course.Id,
            StructureId = s.Structure.Id,
            CreatedBy = s.Examiner.Id,
            SetCode = "SET-ENG-DRAFT",
            Status = ExamSetStatus.Draft,
            IsActive = true
        };
        db.ExamSets.Add(draftSet);
        await db.SaveChangesAsync();

        var updateRes = await new UpdateExamSetCommandHandler(db).Handle(
            new UpdateExamSetCommand(draftSet.Id, "SET-ENG-DRAFT", null, s.Examiner.Id, UserRole.Lecturer),
            default);
        updateRes.IsSuccess.Should().BeTrue(updateRes.Error);
        updateRes.Value.AcademicProgramCode.Should().Be("ENG");
    }

    // -------------------------------------------------------------------------
    // [P1-4 BE] GetStudentMyClasses filters active semester
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-4: GetStudentMyClasses lọc bỏ lớp thuộc học kỳ đã đóng (Semester.IsActive == false)")]
    public async Task P1_4_GetStudentMyClasses_ExcludesInactiveSemesterClasses()
    {
        await using var db = CreateDb();
        var student = MakeUser(UserRole.Student, "sv-sem", studentCode: "SE185555");
        var activeSem = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var closedSem = new Semester { Id = Guid.NewGuid(), Code = "SU26", Name = "Summer 2026", IsActive = false };
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN231", SemesterId = activeSem.Id, IsActive = true };
        var activeClass = new Class { Id = Guid.NewGuid(), Code = "SE1801", Name = "Active", CourseId = course.Id, SemesterId = activeSem.Id, IsActive = true };
        var closedClass = new Class { Id = Guid.NewGuid(), Code = "SE1701", Name = "Closed", CourseId = course.Id, SemesterId = closedSem.Id, IsActive = true };
        db.AddRange(student, activeSem, closedSem, course, activeClass, closedClass);
        db.ClassEnrollments.AddRange(
            new ClassEnrollment { ClassId = activeClass.Id, StudentId = student.Id, Status = "enrolled" },
            new ClassEnrollment { ClassId = closedClass.Id, StudentId = student.Id, Status = "enrolled" });
        await db.SaveChangesAsync();

        var res = await new GetStudentMyClassesQueryHandler(db).Handle(new GetStudentMyClassesQuery(student.Id), default);
        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.Should().ContainSingle().Which.ClassId.Should().Be(activeClass.Id);
    }

    // -------------------------------------------------------------------------
    // [P1-5] MutateQuestion blocks DeptHead on lecturer-authored ExamQuestion drafts
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-5: Trưởng bộ môn bị chặn FORBIDDEN khi Update hoặc SoftDelete bản nháp ExamQuestion do Giảng viên soạn")]
    public async Task P1_5_MutateQuestion_BlocksDepartmentHeadUpdatingOrDeletingLecturerExamQuestionDraft()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-10), now.AddMinutes(50));
        var headId = s.Course.DepartmentHeadUserId!.Value;
        var clo = new CourseClo { Id = Guid.NewGuid(), CourseId = s.Course.Id, CloCode = "CLO1", Description = "Desc", BloomLevel = BloomLevel.Apply, OrderIndex = 1, IsActive = true };
        var draftExam = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = s.Course.Id,
            CloId = clo.Id,
            QuestionTypeId = s.Question.QuestionTypeId,
            RubricId = s.Question.RubricId,
            Title = "Lecturer Draft",
            Content = "Draft content",
            SampleAnswer = new string('B', 60),
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            SubmittedBy = s.Examiner.Id,
            ApprovalStatus = ApprovalStatus.Draft,
            IsActive = false
        };
        db.AddRange(clo, draftExam);
        await db.SaveChangesAsync();

        var handler = new MutateQuestionCommandHandler(db);
        var updateDto = new UpdateQuestionDraftDto(
            "Hijacked", "Hijacked content", new string('C', 60), ["KP1"],
            QuestionDifficulty.Medium, BloomLevel.Apply, null, clo.Id, RubricId: s.Question.RubricId);

        var headUpdate = await handler.Handle(
            new MutateQuestionCommand(draftExam.Id, headId, UserRole.DepartmentHead, QuestionMutationKind.Update, updateDto),
            default);
        headUpdate.IsSuccess.Should().BeFalse();
        headUpdate.Error.Should().StartWith("FORBIDDEN:");

        var headDelete = await handler.Handle(
            new MutateQuestionCommand(draftExam.Id, headId, UserRole.DepartmentHead, QuestionMutationKind.SoftDelete),
            default);
        headDelete.IsSuccess.Should().BeFalse();
        headDelete.Error.Should().StartWith("FORBIDDEN:");

        // DepartmentHead CAN still SetActive on approved ExamQuestion
        var headToggle = await handler.Handle(
            new MutateQuestionCommand(s.Question.Id, headId, UserRole.DepartmentHead, QuestionMutationKind.SetActive, Active: false),
            default);
        headToggle.IsSuccess.Should().BeTrue(headToggle.Error);
    }

    // -------------------------------------------------------------------------
    // [P1-7] GetOfficialExamTicketState works during HOLD/RESUME_READY/BLOCKED & filters unconfirmed takes
    // -------------------------------------------------------------------------
    [Theory(DisplayName = "P1-7: GetOfficialExamTicketState cho phép gọi khi HOLD/RESUME_READY/BLOCKED và lọc bản ghi âm chưa chốt khi ACTIVE")]
    [InlineData("HOLD")]
    [InlineData("RESUME_READY")]
    [InlineData("BLOCKED")]
    public async Task P1_7_GetOfficialExamTicketState_AllowsRecoveryStates_AndFiltersUnconfirmedTakes(string recoveryState)
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(db, now.AddMinutes(-10), now.AddMinutes(50), resumeState: recoveryState);

        var res = await new GetOfficialExamTicketStateQueryHandler(db).Handle(
            new GetOfficialExamTicketStateQuery(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.ResumeState.Should().Be(recoveryState);
        res.Value.FollowUps.Should().BeEmpty();
        res.Value.SubmittedQuestionItemIds.Should().BeEmpty();

        // Switch to ACTIVE with an unconfirmed take (SelectedTakeNumber = 1, RecordingFinalized = false)
        s.Ticket.ResumeState = "ACTIVE";
        db.ExamQuestionSubmissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = s.Ticket.Id,
            ExamQuestionId = s.Question.Id,
            QuestionItemId = s.Item.Id,
            FollowUpIndex = 0,
            SelectedTakeNumber = 1,
            RecordingFinalized = false,
            AudioObjectKey = $"official-exams/{s.Shift.Id:D}/{s.Ticket.Id:D}/t1.webm",
            AudioVerifiedAt = now.AddMinutes(-1),
            GradingStatus = "pending",
            SubmittedAt = now.AddMinutes(-1)
        });
        await db.SaveChangesAsync();

        var activeRes = await new GetOfficialExamTicketStateQueryHandler(db).Handle(
            new GetOfficialExamTicketStateQuery(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        activeRes.IsSuccess.Should().BeTrue(activeRes.Error);
        activeRes.Value.FollowUps.Should().BeEmpty();
        activeRes.Value.SubmittedQuestionItemIds.Should().BeEmpty();
    }

    // -------------------------------------------------------------------------
    // [D5] RefreshTicketMediaUrls rejects SCHEDULED tickets / scheduled shifts and allows active IN_PROGRESS tickets
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "D5 (updated P1-9b): RefreshTicketMediaUrls chặn vé SCHEDULED hoặc ca scheduled và chỉ cấp URL khi vé IN_PROGRESS + ca in_progress đã công bố")]
    public async Task P1_9b_RefreshTicketMediaUrls_RejectsScheduledTicketOrShift_AndAllowsInProgressTicket()
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(
            db, now.AddMinutes(-10), now.AddMinutes(50),
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: true,
            ticketStatus: ExamTicketStatus.Scheduled,
            resumeState: null);

        var storage = new Mock<IStorageService>();
        storage.Setup(st => st.CreatePresignedDownloadUrlAsync(s.Question.AudioObjectKey!, It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedDownloadResult("https://r2.test/refreshed-audio", s.Question.AudioObjectKey!, now.AddMinutes(5)));

        var handler = new RefreshTicketMediaUrlsCommandHandler(db, storage.Object, new FixedTimeProvider(now));

        // 1. SCHEDULED ticket at Lobby -> MUST be rejected (no media URL leakage before start)
        var scheduledTicketRes = await handler.Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        scheduledTicketRes.IsSuccess.Should().BeFalse();
        scheduledTicketRes.Error.Should().Be(OfficialExamErrors.TicketNotInProgress);

        // 2. IN_PROGRESS ticket while shift is still scheduled -> MUST be rejected with ShiftNotOpen
        s.Ticket.Status = ExamTicketStatus.InProgress;
        await db.SaveChangesAsync();
        var scheduledShiftRes = await handler.Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        scheduledShiftRes.IsSuccess.Should().BeFalse();
        scheduledShiftRes.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        // 3. Unpublished in_progress shift -> MUST still be rejected with ShiftNotOpen
        s.Shift.Status = ExamShiftWindow.InProgress;
        s.Shift.IsExamPublished = false;
        await db.SaveChangesAsync();
        var unpubRes = await handler.Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        unpubRes.IsSuccess.Should().BeFalse();
        unpubRes.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        // 4. IN_PROGRESS ticket at Lobby (ExamStartedAt == null) -> returns empty MediaPreCache (no pre-start leak)
        s.Shift.IsExamPublished = true;
        await db.SaveChangesAsync();
        var preStartLobbyRes = await handler.Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        preStartLobbyRes.IsSuccess.Should().BeTrue(preStartLobbyRes.Error);
        preStartLobbyRes.Value.MediaPreCache.Should().BeEmpty();

        // 5. Once started (ExamStartedAt != null) + published in_progress shift within window -> SUCCEEDS with presigned URLs
        s.Ticket.ExamStartedAt = now;
        s.Ticket.ExamDeadlineUtc = now.AddMinutes(30);
        s.Ticket.ResumeState = "ACTIVE";
        await db.SaveChangesAsync();
        var activeRes = await handler.Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, s.DeviceId, s.SessionToken),
            default);
        activeRes.IsSuccess.Should().BeTrue(activeRes.Error);
        activeRes.Value.MediaPreCache.Should().ContainSingle(m => m.DownloadUrl == "https://r2.test/refreshed-audio");
    }

    // -------------------------------------------------------------------------
    // [P1-11] StartDueOfficialShifts checks Session status & active Proctor/Examiner
    // -------------------------------------------------------------------------
    [Theory(DisplayName = "P1-11: StartDueOfficialShifts không tự mở ca nếu Kỳ thi đã hủy/kết thúc hoặc Giám thị/Giám khảo ngừng hoạt động")]
    [InlineData("cancelled", true, true)]
    [InlineData("concluded", true, true)]
    [InlineData("scheduled", false, true)]
    [InlineData("scheduled", true, false)]
    public async Task P1_11_StartDueOfficialShifts_SkipsCancelledSessionOrInactiveStaff(
        string sessionStatus, bool proctorActive, bool examinerActive)
    {
        await using var db = CreateDb();
        var now = DateTime.UtcNow;
        var s = await SeedRichScenarioAsync(
            db, now.AddMinutes(-5), now.AddMinutes(55),
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: true,
            ticketStatus: ExamTicketStatus.Scheduled,
            resumeState: null);
        s.Session.Status = sessionStatus;
        s.Proctor.IsActive = proctorActive;
        s.Examiner.IsActive = examinerActive;
        await db.SaveChangesAsync();

        var started = await new StartDueOfficialShiftsCommandHandler(db, new FixedTimeProvider(now))
            .Handle(new StartDueOfficialShiftsCommand(), default);

        started.Should().Be(0);
        (await db.RealExamSessionShifts.AsNoTracking().SingleAsync(x => x.Id == s.Shift.Id))
            .Status.Should().Be(ExamShiftWindow.Scheduled);
    }

    // -------------------------------------------------------------------------
    // [B1] AttachSessionEvidence clamps rollback <= 45s gracefully and flags > 45s rollback with INVALID_CAPTURE_TIME + FORWARD reset
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "B1 (updated P1-12): AttachSessionEvidence kẹp lùi <= 45s về LastSyncAt và gắn INVALID_CAPTURE_TIME + reset DetectedAt khi FORWARD nếu lùi > 45s")]
    public async Task P1_12_AttachSessionEvidence_Enforces45sRollbackThreshold_AndResetsOnForward()
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 22, 9, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(30);

        // Case A: Rollback 60s (> 45s) -> logs INVALID_CAPTURE_TIME, preserves capture evidence, and FORWARD resets DetectedAt to forward time
        var sOver = await SeedRichScenarioAsync(db, start, end, resumeState: "HOLD");
        sOver.Ticket.LastSyncAt = start.AddMinutes(5);
        await db.SaveChangesAsync();

        var reportTime = start.AddMinutes(7);
        var handlerOver = new RecoveryHandler(db, new FixedTimeProvider(new DateTimeOffset(reportTime, TimeSpan.Zero)));
        var overId = Guid.NewGuid();
        var overRes = await handlerOver.Handle(
            new RecoveryRequest(sOver.Student.Id, sOver.Ticket.Id,
                new SyncReport(0, new IncidentReport(overId, "SESSION_INTERRUPTED", new DateTimeOffset(start.AddMinutes(4), TimeSpan.Zero), sOver.Question.Id, sOver.Item.Id, "cap-rec-over")),
                DeviceId: sOver.DeviceId, SessionToken: sOver.SessionToken),
            default);
        overRes.IsSuccess.Should().BeTrue(overRes.Error);

        var incOver = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == overId);
        incOver.CaptureId.Should().Be("cap-rec-over");
        incOver.DetectedAt.Should().Be(reportTime);
        (await db.AuditLogs.AnyAsync(a => a.EntityId == overId && a.Action == "INVALID_CAPTURE_TIME")).Should().BeTrue();

        var forwardTime = start.AddMinutes(8);
        var forwardHandler = new RecoveryHandler(db, new FixedTimeProvider(new DateTimeOffset(forwardTime, TimeSpan.Zero)));
        var fwdRes = await forwardHandler.Handle(
            new RecoveryRequest(sOver.Proctor.Id, overId, Decision: new("FORWARD", "Giám thị chuyển yêu cầu")),
            default);
        fwdRes.IsSuccess.Should().BeTrue(fwdRes.Error);
        (await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == overId))
            .DetectedAt.Should().Be(forwardTime);

        // Case B: Rollback 30s (<= 45s) -> clamps gracefully to LastSyncAt without INVALID_CAPTURE_TIME
        var sWithin = await SeedRichScenarioAsync(db, start, end, resumeState: "HOLD");
        sWithin.Ticket.LastSyncAt = start.AddMinutes(5);
        await db.SaveChangesAsync();

        var withinId = Guid.NewGuid();
        var withinRes = await handlerOver.Handle(
            new RecoveryRequest(sWithin.Student.Id, sWithin.Ticket.Id,
                new SyncReport(0, new IncidentReport(withinId, "SESSION_INTERRUPTED", new DateTimeOffset(start.AddMinutes(5).AddSeconds(-30), TimeSpan.Zero), sWithin.Question.Id, sWithin.Item.Id, "cap-rec-within")),
                DeviceId: sWithin.DeviceId, SessionToken: sWithin.SessionToken),
            default);
        withinRes.IsSuccess.Should().BeTrue(withinRes.Error);

        var incWithin = await db.ExamRecoveryIncidents.AsNoTracking().SingleAsync(i => i.Id == withinId);
        incWithin.DetectedAt.Should().Be(start.AddMinutes(5));
        (await db.AuditLogs.AnyAsync(a => a.EntityId == withinId && a.Action == "INVALID_CAPTURE_TIME")).Should().BeFalse();
    }

    // -------------------------------------------------------------------------
    // [P1-13] UnsuspendExamTicket uses ExamShiftWindow.EndFor(ticket)
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "P1-13: UnsuspendExamTicket(ReopenForExam=true) cho mở lại trong đệm ca thi và chặn cứng khi đã qua Shift.EndTime cố định")]
    public async Task P1_13_UnsuspendExamTicket_ReopenForExam_RespectsCompensatedEndForTicket()
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var examBaseEnd = start.AddMinutes(30);
        var shiftEnd = start.AddMinutes(45); // 30m blueprint + 15m in-shift buffer
        var frozenDeadline = examBaseEnd.AddMinutes(8); // 08:38 <= Shift.EndTime (08:45)
        var s = await SeedRichScenarioAsync(db, start, shiftEnd, ticketStatus: ExamTicketStatus.Audited, resumeState: "ACTIVE");
        s.Ticket.CompensatedSeconds = 480;
        s.Ticket.ExamDeadlineUtc = frozenDeadline;
        s.Ticket.SubmittedAt = start.AddMinutes(25);
        db.LecturerAudits.Add(new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = s.Ticket.Id,
            LecturerId = s.Officer.Id,
            OriginalAiScore = 0m,
            AuditedScore = 0m,
            OverrideReason = "[SUSPENDED] Nhầm lẫn cần gỡ đình chỉ",
            IsLocked = false,
            AuditedAt = start.AddMinutes(26)
        });
        db.TicketSectionStates.Add(new TicketSectionState
        {
            TicketId = s.Ticket.Id,
            SectionId = s.Section1.Id,
            SectionOrderIndex = 1,
            AllocatedSeconds = 1800,
            StartedAt = start,
            DeadlineUtc = frozenDeadline,
            Status = TicketSectionStatus.Completed,
            CompletedAt = start.AddMinutes(26),
            CompletionReason = SectionCompletionReason.TicketLocked
        });
        await db.SaveChangesAsync();

        // Now is 08:33 — past base 30m exam end (08:30), inside frozen deadline (08:38) and fixed Shift.EndTime (08:45)!
        var nowInsideBuffer = examBaseEnd.AddMinutes(3);
        var res = await new UnsuspendExamTicketCommandHandler(db, new FixedTimeProvider(new DateTimeOffset(nowInsideBuffer, TimeSpan.Zero)))
            .Handle(new UnsuspendExamTicketCommand(
                s.Officer.Id, s.Ticket.Id, "Xác minh nhầm đối tượng, mở lại phiên thi trong hạn đóng băng của ca", ReopenForExam: true),
                default);

        res.IsSuccess.Should().BeTrue(res.Error);
        res.Value.NewStatus.Should().Be(ExamTicketStatus.InProgress);
        res.Value.ReopenedForExam.Should().BeTrue();
    }

    // -------------------------------------------------------------------------
    // [Tốt Alignment Mục 5 — Decisions 9 & 10-A] Early 15m Check-In + Strict StartTime Guard
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "Mục 5 (9 & 10-A): Điểm danh/vào Lobby mở trước 15 phút (kể cả chưa mở đề), nhưng StartExam và lộ đề bị chặn trước StartTime dù EO mở đề sớm")]
    public async Task Muc5_PreShift15mCheckInAllowed_ButStartAndMediaBlockedBeforeStartTimeEvenWhenPublishedEarly()
    {
        await using var db = CreateDb();
        var shiftStart = DateTime.UtcNow.AddMinutes(10); // 08:00; now is 07:50 (inside 15m early window)
        var shiftEnd = shiftStart.AddMinutes(60);
        var now = shiftStart.AddMinutes(-10);

        var s = await SeedRichScenarioAsync(
            db, shiftStart, shiftEnd,
            shiftStatus: ExamShiftWindow.Scheduled,
            isExamPublished: false,
            ticketStatus: ExamTicketStatus.Scheduled,
            resumeState: null);
        s.Ticket.DeviceId = null;
        s.Ticket.DeviceSessionTokenHash = null;
        s.Ticket.ExamStartedAt = null;
        s.Ticket.CheckInPhotoObjectKey = $"official-exams/shifts/{s.Shift.Id:D}/check-in/ok.jpg";
        await db.SaveChangesAsync();

        // 1. At StartTime - 15m (07:45) with IsExamPublished = false: Proctor attendance & Student Lobby check-in succeed
        var attendanceRes = await new UpdateTicketAttendanceCommandHandler(db).Handle(
            new UpdateTicketAttendanceCommand(s.Proctor.Id, s.Ticket.Id, IsPresent: true),
            default);
        attendanceRes.IsSuccess.Should().BeTrue(attendanceRes.Error);

        var checkInHandler = new CheckInExamTicketCommandHandler(db, new CheckInExamTicketCommandValidator());
        var lobbyRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", now, DeviceId: "BYOD-EARLY-LOBBY-0001", KioskVersion: "0.3.0"),
            default);
        lobbyRes.IsSuccess.Should().BeTrue(lobbyRes.Error);
        var sessionToken = lobbyRes.Value.ActiveSessionToken;
        sessionToken.Should().NotBeNullOrWhiteSpace();

        // 1b. While STILL unpublished & scheduled at StartTime - 10m (after attendance + device bind):
        //     GetMyWorkstationTicket poll and CheckIn reconnect MUST still succeed without kicking student out of Lobby,
        //     and Questions MUST stay null!
        var prePublishWsRes = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator()).Handle(
            new GetMyWorkstationTicketQuery(s.Student.Id, "10.0.0.1", now, "BYOD-EARLY-LOBBY-0001", sessionToken),
            default);
        prePublishWsRes.IsSuccess.Should().BeTrue(prePublishWsRes.Error);
        prePublishWsRes.Value.Questions.Should().BeNull();

        var prePublishReconnect = await checkInHandler.Handle(
            new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", now, DeviceId: "BYOD-EARLY-LOBBY-0001", KioskVersion: "0.3.0"),
            default);
        prePublishReconnect.IsSuccess.Should().BeTrue(prePublishReconnect.Error);
        sessionToken = prePublishReconnect.Value.ActiveSessionToken!;

        // 1c. EO can unlock a broken BYOD device during the 15m pre-shift check-in window even before IsExamPublished
        var preShiftUnlock = await new UnlockExamTicketDeviceCommandHandler(db, new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero))).Handle(
            new UnlockExamTicketDeviceCommand(s.Officer.Id, s.Ticket.Id, "Máy sinh viên hỏng trong 15 phút điểm danh trước giờ thi"),
            default);
        preShiftUnlock.IsSuccess.Should().BeTrue(preShiftUnlock.Error);

        var rebindRes = await checkInHandler.Handle(
            new CheckInExamTicketCommand(s.Student.Id, s.Ticket.Id, "10.0.0.1", now, DeviceId: "BYOD-EARLY-LOBBY-0002", KioskVersion: "0.3.0"),
            default);
        rebindRes.IsSuccess.Should().BeTrue(rebindRes.Error);
        sessionToken = rebindRes.Value.ActiveSessionToken!;

        // 2. EO publishes & opens shift early at 07:50 -> StartExamTicket, RefreshTicketMediaUrls & GetMyWorkstationTicket Questions MUST still be blocked before 08:00!
        s.Shift.IsExamPublished = true;
        s.Shift.Status = ExamShiftWindow.InProgress;
        await db.SaveChangesAsync();

        var earlyStartRes = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(s.Student.Id, s.Ticket.Id, now, "BYOD-EARLY-LOBBY-0002", sessionToken, "0.3.0"),
            default);
        earlyStartRes.IsSuccess.Should().BeFalse();
        earlyStartRes.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var earlyMediaStorage = new Mock<IStorageService>(MockBehavior.Strict);
        var earlyRefreshRes = await new RefreshTicketMediaUrlsCommandHandler(db, earlyMediaStorage.Object, new FixedTimeProvider(new DateTimeOffset(now, TimeSpan.Zero))).Handle(
            new RefreshTicketMediaUrlsCommand(s.Student.Id, s.Ticket.Id, "BYOD-EARLY-LOBBY-0002", sessionToken),
            default);
        earlyRefreshRes.IsSuccess.Should().BeFalse();
        earlyRefreshRes.Error.Should().Be(OfficialExamErrors.ShiftNotOpen);

        var earlyWsRes = await new GetMyWorkstationTicketQueryHandler(db, new GetMyWorkstationTicketQueryValidator()).Handle(
            new GetMyWorkstationTicketQuery(s.Student.Id, "10.0.0.1", now, "BYOD-EARLY-LOBBY-0002", sessionToken),
            default);
        earlyWsRes.IsSuccess.Should().BeTrue(earlyWsRes.Error);
        earlyWsRes.Value.Questions.Should().BeNull();

        // 3. At exact StartTime (08:00) -> StartExamTicket succeeds!
        var onTimeStartRes = await new StartExamTicketCommandHandler(db).Handle(
            new StartExamTicketCommand(s.Student.Id, s.Ticket.Id, shiftStart, "BYOD-EARLY-LOBBY-0002", sessionToken, "0.3.0"),
            default);
        onTimeStartRes.IsSuccess.Should().BeTrue(onTimeStartRes.Error);
    }

    // -------------------------------------------------------------------------
    // [Tốt Alignment Mục 4 (6-A) & Mục 3B (3-A/5-A)] LATE_ALLOWED Replay & Unlock Reconciliation Audit
    // -------------------------------------------------------------------------
    [Fact(DisplayName = "Mục 4 (6-A) & Mục 3B: CompleteTicketSection quá +120s cho phép khi có SYNC_TIMEOUT LATE_ALLOWED; UnlockExamTicketDevice ghi AuditLog đối soát")]
    public async Task Muc4And3B_LateAllowedPermitsSealedSectionReplay_AndUnlockRecordsReconciliationAudit()
    {
        await using var db = CreateDb();
        var start = new DateTime(2026, 12, 22, 8, 0, 0, DateTimeKind.Utc);
        var end = start.AddMinutes(20);
        var s = await SeedRichScenarioAsync(db, start, end, resumeState: "SEALED_SYNC");
        s.Ticket.ExamDeadlineUtc = end;
        db.TicketSectionStates.AddRange(
            new TicketSectionState
            {
                TicketId = s.Ticket.Id, SectionId = s.Section1.Id, SectionOrderIndex = 1,
                AllocatedSeconds = 600, StartedAt = start, DeadlineUtc = start.AddMinutes(10),
                Status = TicketSectionStatus.InProgress
            },
            new TicketSectionState
            {
                TicketId = s.Ticket.Id, SectionId = s.Section2.Id, SectionOrderIndex = 2,
                AllocatedSeconds = 600, Status = TicketSectionStatus.NotStarted
            });
        // At +150s past Shift.EndTime, Gói 3 (04-A) hard cutoff rejects even with LATE_ALLOWED;
        // whereas mid-shift (before Shift.EndTime + 120s), LATE_ALLOWED permits sealed offline section replay.
        var atShiftGraceCutoff = new FixedTimeProvider(new DateTimeOffset(end.AddSeconds(150), TimeSpan.Zero));
        var blockedWithoutLateRes = await new CompleteTicketSectionCommandHandler(db, atShiftGraceCutoff).Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken, start.AddMinutes(5)),
            default);
        blockedWithoutLateRes.IsSuccess.Should().BeFalse();
        blockedWithoutLateRes.Error.Should().Contain("2 phút ân hạn");

        db.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
        {
            Id = Guid.NewGuid(), TicketId = s.Ticket.Id, Kind = "SYNC_TIMEOUT",
            Status = "LATE_ALLOWED", DetectedAt = end.AddSeconds(125), ReportedAt = end.AddSeconds(125)
        });
        await db.SaveChangesAsync();

        var blockedPastCutoffEvenWithLate = await new CompleteTicketSectionCommandHandler(db, atShiftGraceCutoff).Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken, start.AddMinutes(5)),
            default);
        blockedPastCutoffEvenWithLate.IsSuccess.Should().BeFalse();
        blockedPastCutoffEvenWithLate.Error.Should().Contain("2 phút ân hạn");

        var midShiftClock = new FixedTimeProvider(new DateTimeOffset(start.AddMinutes(15), TimeSpan.Zero));
        var replayRes = await new CompleteTicketSectionCommandHandler(db, midShiftClock).Handle(
            new CompleteTicketSectionCommand(s.Student.Id, s.Ticket.Id, s.Section1.Id, "MANUAL_NEXT", true, s.DeviceId, s.SessionToken, start.AddMinutes(5)),
            default);
        replayRes.IsSuccess.Should().BeTrue(replayRes.Error);

        // UnlockExamTicketDevice rejects ReconciliationNote > 500 chars with UNPROCESSABLE, and persists valid note in AuditLog
        var unlockScenario = await SeedRichScenarioAsync(db, start, end.AddMinutes(30), resumeState: "RESUME_READY");
        var unlockClock = new FixedTimeProvider(new DateTimeOffset(start.AddMinutes(10), TimeSpan.Zero));
        var unlockHandler = new UnlockExamTicketDeviceCommandHandler(db, unlockClock);
        var noteTooLong = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(
                unlockScenario.Officer.Id,
                unlockScenario.Ticket.Id,
                "Máy cũ sập nguồn, đã kiểm tra không còn bài chờ",
                ReconciliationConfirmed: true,
                ReconciliationNote: new string('A', 501)),
            default);
        noteTooLong.IsSuccess.Should().BeFalse();
        noteTooLong.Error.Should().StartWith("UNPROCESSABLE:");

        var unlockRes = await unlockHandler.Handle(
            new UnlockExamTicketDeviceCommand(
                unlockScenario.Officer.Id,
                unlockScenario.Ticket.Id,
                "Máy cũ sập nguồn, đã kiểm tra không còn bài chờ",
                ReconciliationConfirmed: true,
                ReconciliationNote: "Đã đối soát 0 bài chờ cùng giám thị"),
            default);
        unlockRes.IsSuccess.Should().BeTrue(unlockRes.Error);

        var audit = await db.AuditLogs.AsNoTracking()
            .SingleAsync(a => a.EntityId == unlockScenario.Ticket.Id && a.Action == "OFFICIAL_TICKET_DEVICE_UNLOCKED");
        using var auditJson = JsonDocument.Parse(audit.NewValues!);
        auditJson.RootElement.GetProperty("reconciliationConfirmed").GetBoolean().Should().BeTrue();
        auditJson.RootElement.GetProperty("reconciliationNote").GetString().Should().Be("Đã đối soát 0 bài chờ cùng giám thị");
    }
}
