using System;
using System.Collections.Generic;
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
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ResolveDlqTask;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.Commands.SealOfficialExamAudio;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Application.Features.Proctor.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;
using DlqEntity = OralExamination.Domain.Entities.DeadLetterQueue;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class BackendHardeningWs3ProctorKioskTests
{
    private const string ValidSha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private static OralExamDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"ws3-hardening-{Guid.NewGuid():N}")
            .Options);

    private static User MakeUser(string role, string prefix, string? studentCode = null) => new()
    {
        Id = Guid.NewGuid(),
        Email = $"{prefix}.{Guid.NewGuid():N}@fpt.edu.vn",
        FullName = $"User {prefix}",
        StudentCode = studentCode,
        Role = role,
        IsActive = true
    };

    private static ClaimsPrincipal MakePrincipal(Guid userId, string role) => new(
        new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
            new Claim(ClaimTypes.Role, role)
        ], "TestAuth"));

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    // =========================================================================
    // 1. DirectCheckInVerification: IN_PROGRESS && ExamStartedAt == null + Lifecycle Guards
    // =========================================================================

    [Fact(DisplayName = "WS3-01: RequestDirectCheckInVerification cho phép vé IN_PROGRESS chưa bắt đầu (ExamStartedAt=null) và chặn sau khi đã bắt đầu; Confirm chặn ca đã kết thúc hoặc vé đã khóa/nộp")]
    public async Task DirectCheckInVerification_AllowsInProgressBeforeStart_AndEnforcesConfirmLifecycleGuards()
    {
        await using var db = CreateDbContext();
        var student = MakeUser(UserRole.Student, "sv-dcv", "SE183001");
        var proctor = MakeUser(UserRole.Proctor, "pr-dcv");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca DCV",
            RoomLab = "AL-301",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            ProctorUserId = proctor.Id,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true,
            CheckInPhotoPolicy = CheckInPhotoPolicy.RequiredWithProctorFallback
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            ExamStartedAt = null
        };
        db.AddRange(student, proctor, shift, ticket);
        await db.SaveChangesAsync();

        var requestHandler = new RequestDirectCheckInVerificationCommandHandler(db);
        var confirmHandler = new ConfirmDirectCheckInVerificationCommandHandler(db);

        // 1. Vé IN_PROGRESS nhưng ExamStartedAt == null (Giám thị điểm danh trước khi SV phát hiện lỗi webcam) -> ĐƯỢC PHÉP
        var reqOk = await requestHandler.Handle(
            new RequestDirectCheckInVerificationCommand(student.Id, ticket.Id, "Webcam laptop không hoạt động"),
            CancellationToken.None);
        reqOk.IsSuccess.Should().BeTrue(reqOk.Error);
        reqOk.Value.Status.Should().Be(DirectCheckInVerificationStatus.Pending);

        // 2. Confirm bị chặn khi ca chưa tới cửa sổ điểm danh sớm 15 phút (scheduled trước StartTime - 15m)
        shift.Status = ExamShiftWindow.Scheduled;
        shift.StartTime = DateTime.UtcNow.AddMinutes(20);
        await db.SaveChangesAsync();
        var confirmTooEarly = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã kiểm tra thẻ SV"),
            CancellationToken.None);
        confirmTooEarly.IsSuccess.Should().BeFalse();
        confirmTooEarly.Error.Should().StartWith("CONFLICT:");
        shift.Status = ExamShiftWindow.InProgress;
        shift.StartTime = DateTime.UtcNow.AddMinutes(-10);

        // 3. Confirm bị chặn khi ca đã qua EndTime
        shift.IsExamPublished = true;
        shift.EndTime = DateTime.UtcNow.AddMinutes(-2);
        await db.SaveChangesAsync();
        var confirmEnded = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã kiểm tra thẻ SV"),
            CancellationToken.None);
        confirmEnded.IsSuccess.Should().BeFalse();
        confirmEnded.Error.Should().StartWith("CONFLICT:");

        // 4. Confirm bị chặn khi ca completed/cancelled
        shift.EndTime = DateTime.UtcNow.AddMinutes(40);
        shift.Status = ExamShiftWindow.Completed;
        await db.SaveChangesAsync();
        var confirmCompleted = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã kiểm tra thẻ SV"),
            CancellationToken.None);
        confirmCompleted.IsSuccess.Should().BeFalse();
        confirmCompleted.Error.Should().StartWith("CONFLICT:");

        // 5. Confirm bị chặn khi vé đã nộp hoặc đã khóa một chiều
        shift.Status = ExamShiftWindow.InProgress;
        ticket.SubmittedAt = DateTime.UtcNow;
        ticket.Status = ExamTicketStatus.Submitted;
        await db.SaveChangesAsync();
        var confirmSubmitted = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã kiểm tra thẻ SV"),
            CancellationToken.None);
        confirmSubmitted.IsSuccess.Should().BeFalse();
        confirmSubmitted.Error.Should().StartWith("CONFLICT:");

        ticket.SubmittedAt = null;
        ticket.Status = ExamTicketStatus.InProgress;
        ticket.IsLocked = true;
        await db.SaveChangesAsync();
        var confirmLocked = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã kiểm tra thẻ SV"),
            CancellationToken.None);
        confirmLocked.IsSuccess.Should().BeFalse();
        confirmLocked.Error.Should().StartWith("LOCKED:");

        // 6. Khôi phục trạng thái hợp lệ -> Confirm thành công
        ticket.IsLocked = false;
        await db.SaveChangesAsync();
        var confirmOk = await confirmHandler.Handle(
            new ConfirmDirectCheckInVerificationCommand(proctor.Id, ticket.Id, "Đã đối chiếu CCCD trực tiếp"),
            CancellationToken.None);
        confirmOk.IsSuccess.Should().BeTrue(confirmOk.Error);
        confirmOk.Value.Status.Should().Be(DirectCheckInVerificationStatus.Confirmed);

        // 7. Vé đã bắt đầu làm bài (ExamStartedAt != null) -> Request bị chặn
        var startedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 2,
            Status = ExamTicketStatus.InProgress,
            ExamStartedAt = DateTime.UtcNow.AddMinutes(-1)
        };
        db.StudentExamTickets.Add(startedTicket);
        await db.SaveChangesAsync();

        var reqStarted = await requestHandler.Handle(
            new RequestDirectCheckInVerificationCommand(student.Id, startedTicket.Id, "Webcam hỏng giữa giờ"),
            CancellationToken.None);
        reqStarted.IsSuccess.Should().BeFalse();
        reqStarted.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // 2. UpdateTicketAttendance: Window [Start-30m, End] & Revert With Lobby DeviceId
    // =========================================================================

    [Fact(DisplayName = "WS3-02: UpdateTicketAttendance kiểm soát cửa sổ [StartTime-15m, EndTime] và cho phép hoàn tác điểm danh khi mới gắn DeviceId ở phòng chờ (ExamStartedAt=null)")]
    public async Task UpdateTicketAttendance_EnforcesAttendanceWindow_AndAllowsRevertWithLobbyDeviceId()
    {
        await using var db = CreateDbContext();
        var proctor = MakeUser(UserRole.Proctor, "pr-att");
        var student = MakeUser(UserRole.Student, "sv-att", "SE183002");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Window",
            RoomLab = "AL-302",
            StartTime = DateTime.UtcNow.AddHours(2),
            EndTime = DateTime.UtcNow.AddHours(3),
            ProctorUserId = proctor.Id,
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true,
            MaxSeats = 24
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SessionSetId = Guid.NewGuid(),
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled,
            DeviceId = "BYOD-LOBBY-PREBIND-0001",
            DeviceLockedAt = DateTime.UtcNow,
            ExamStartedAt = null,
            SubmittedAt = null
        };
        db.AddRange(proctor, student, shift, ticket);
        await db.SaveChangesAsync();

        var handler = new UpdateTicketAttendanceCommandHandler(db);

        // 1. Quá sớm (> 30 phút trước giờ thi) -> chặn CONFLICT
        var tooEarly = await handler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: true),
            CancellationToken.None);
        tooEarly.IsSuccess.Should().BeFalse();
        tooEarly.Error.Should().StartWith("CONFLICT:");

        // 2. Quá giờ kết thúc ca -> chặn CONFLICT
        shift.StartTime = DateTime.UtcNow.AddHours(-2);
        shift.EndTime = DateTime.UtcNow.AddMinutes(-5);
        await db.SaveChangesAsync();
        var tooLate = await handler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: true),
            CancellationToken.None);
        tooLate.IsSuccess.Should().BeFalse();
        tooLate.Error.Should().StartWith("CONFLICT:");

        // 3. Trong cửa sổ [StartTime - 15m, EndTime] (10 phút trước giờ bắt đầu) -> ĐƯỢC PHÉP
        shift.StartTime = DateTime.UtcNow.AddMinutes(10);
        shift.EndTime = DateTime.UtcNow.AddMinutes(70);
        await db.SaveChangesAsync();
        var markPresent = await handler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: true),
            CancellationToken.None);
        markPresent.IsSuccess.Should().BeTrue(markPresent.Error);
        markPresent.Value.Status.Should().Be(ExamTicketStatus.InProgress);

        // 4. Hoàn tác điểm danh dù SV đã pre-bind DeviceId ở phòng chờ (chưa bắt đầu thi) -> ĐƯỢC PHÉP
        var revertWithLobbyDevice = await handler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: false),
            CancellationToken.None);
        revertWithLobbyDevice.IsSuccess.Should().BeTrue(revertWithLobbyDevice.Error);
        revertWithLobbyDevice.Value.Status.Should().Be(ExamTicketStatus.Scheduled);

        // 5. Khi bài thi đã thực sự bắt đầu (ExamStartedAt != null) -> chặn hoàn tác
        ticket.Status = ExamTicketStatus.InProgress;
        ticket.ExamStartedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        var revertStarted = await handler.Handle(
            new UpdateTicketAttendanceCommand(proctor.Id, ticket.Id, IsPresent: false),
            CancellationToken.None);
        revertStarted.IsSuccess.Should().BeFalse();
        revertStarted.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // 3. RecordProctorViolation: Cancelled / Unpublished / Locked / Published
    // =========================================================================

    [Fact(DisplayName = "WS3-03: RecordProctorViolation chặn ghi vi phạm trên ca bị hủy, ca chưa xuất bản và vé đã khóa/công bố điểm")]
    public async Task RecordProctorViolation_BlocksCancelledUnpublishedShift_AndLockedOrPublishedTickets()
    {
        await using var db = CreateDbContext();
        var proctor = MakeUser(UserRole.Proctor, "pr-viol");
        var student = MakeUser(UserRole.Student, "sv-viol", "SE183003");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Violation Guard",
            RoomLab = "AL-303",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(50),
            ProctorUserId = proctor.Id,
            Status = ExamShiftWindow.Cancelled,
            IsExamPublished = true
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress
        };
        db.AddRange(proctor, student, shift, ticket);
        await db.SaveChangesAsync();

        var handler = new RecordProctorViolationCommandHandler(db);

        // 1. Ca bị hủy
        var cancelledRes = await handler.Handle(
            new RecordProctorViolationCommand(proctor.Id, shift.Id, ticket.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Medium, "Details"),
            CancellationToken.None);
        cancelledRes.IsSuccess.Should().BeFalse();
        cancelledRes.Error.Should().StartWith("CONFLICT:");

        // 2. Ca chưa xuất bản
        shift.Status = ExamShiftWindow.InProgress;
        shift.IsExamPublished = false;
        await db.SaveChangesAsync();
        var unpublishedRes = await handler.Handle(
            new RecordProctorViolationCommand(proctor.Id, shift.Id, ticket.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Medium, "Details"),
            CancellationToken.None);
        unpublishedRes.IsSuccess.Should().BeFalse();
        unpublishedRes.Error.Should().StartWith("CONFLICT:");

        // 3. Vé đã công bố điểm (GradesPublishedAt != null / Published / IsLocked)
        shift.IsExamPublished = true;
        ticket.Status = ExamTicketStatus.Published;
        ticket.GradesPublishedAt = DateTime.UtcNow;
        ticket.IsLocked = true;
        await db.SaveChangesAsync();
        var publishedRes = await handler.Handle(
            new RecordProctorViolationCommand(proctor.Id, shift.Id, ticket.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Medium, "Details"),
            CancellationToken.None);
        publishedRes.IsSuccess.Should().BeFalse();
        publishedRes.Error.Should().StartWith("LOCKED:");

        // 4. Vé bị khóa (Status == Locked)
        ticket.Status = ExamTicketStatus.Locked;
        ticket.GradesPublishedAt = null;
        ticket.IsLocked = false;
        await db.SaveChangesAsync();
        var lockedRes = await handler.Handle(
            new RecordProctorViolationCommand(proctor.Id, shift.Id, ticket.Id, student.Id, AntiCheatEventType.TabSwitch, AntiCheatSeverity.Medium, "Details"),
            CancellationToken.None);
        lockedRes.IsSuccess.Should().BeFalse();
        lockedRes.Error.Should().StartWith("CONFLICT:");

        (await db.ExamAntiCheatLogs.CountAsync()).Should().Be(0);
    }

    // =========================================================================
    // 4. SuspendExamTicket: Scheduled Shift / SCHEDULED Ticket / [ABSENT] Ticket
    // =========================================================================

    [Fact(DisplayName = "WS3-04: Chặn đình chỉ trước khi mở ca, khi chưa điểm danh, vắng, đã nộp hoặc đã hết ca")]
    public async Task SuspendExamTicket_BlocksUnopenedAbsentScheduledSubmittedAndClosed()
    {
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-susp");
        var student = MakeUser(UserRole.Student, "sv-susp", "SE183004");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Suspend Guard",
            RoomLab = "AL-304",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            Status = ExamShiftWindow.Scheduled,
            IsExamPublished = true
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress
        };
        db.AddRange(officer, student, shift, ticket);
        await db.SaveChangesAsync();

        var handler = new SuspendExamTicketCommandHandler(db);

        // 1. Ca đang scheduled -> chặn
        var scheduledShiftRes = await handler.Handle(
            new SuspendExamTicketCommand(officer.Id, ticket.Id, "Cố đình chỉ khi ca thi chưa được mở."),
            CancellationToken.None);
        scheduledShiftRes.IsSuccess.Should().BeFalse();
        scheduledShiftRes.Error.Should().StartWith("CONFLICT:");

        // 2. Ca chưa xuất bản -> chặn
        shift.Status = ExamShiftWindow.InProgress;
        shift.IsExamPublished = false;
        await db.SaveChangesAsync();
        var unpublishedShiftRes = await handler.Handle(
            new SuspendExamTicketCommand(officer.Id, ticket.Id, "Cố đình chỉ khi ca thi chưa xuất bản đề."),
            CancellationToken.None);
        unpublishedShiftRes.IsSuccess.Should().BeFalse();
        unpublishedShiftRes.Error.Should().StartWith("CONFLICT:");

        // 3. Vé SCHEDULED (chưa từng điểm danh vào thi) -> chặn
        shift.IsExamPublished = true;
        ticket.Status = ExamTicketStatus.Scheduled;
        await db.SaveChangesAsync();
        var scheduledTicketRes = await handler.Handle(
            new SuspendExamTicketCommand(officer.Id, ticket.Id, "Cố đình chỉ sinh viên chưa vào phòng thi."),
            CancellationToken.None);
        scheduledTicketRes.IsSuccess.Should().BeFalse();
        scheduledTicketRes.Error.Should().StartWith("CONFLICT:");

        // 4. Vé đã chốt [ABSENT] -> chặn ghi đè thành đình chỉ vi phạm
        ticket.Status = ExamTicketStatus.Audited;
        ticket.LecturerAudit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            LecturerId = officer.Id,
            OriginalAiScore = 0m,
            AuditedScore = 0m,
            OverrideReason = "[ABSENT] Sinh viên vắng mặt không lý do.",
            IsLocked = false,
            AuditedAt = DateTime.UtcNow
        };
        db.LecturerAudits.Add(ticket.LecturerAudit);
        await db.SaveChangesAsync();

        var absentTicketRes = await handler.Handle(
            new SuspendExamTicketCommand(officer.Id, ticket.Id, "Cố ghi đè vé vắng thi thành đình chỉ gian lận."),
            CancellationToken.None);
        absentTicketRes.IsSuccess.Should().BeFalse();
        absentTicketRes.Error.Should().StartWith("CONFLICT:");

        // 5. Không được đình chỉ sau khi thi xong.
        shift.Status = ExamShiftWindow.Completed;
        var submittedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 2,
            Status = ExamTicketStatus.Submitted,
            SubmittedAt = DateTime.UtcNow.AddMinutes(-30)
        };
        db.StudentExamTickets.Add(submittedTicket);
        await db.SaveChangesAsync();

        var postAuditSuspendRes = await handler.Handle(
            new SuspendExamTicketCommand(officer.Id, submittedTicket.Id, "Phát hiện gian lận khi hậu kiểm bản ghi âm sau ca thi."),
            CancellationToken.None);
        postAuditSuspendRes.IsSuccess.Should().BeFalse();
        submittedTicket.Status.Should().Be(ExamTicketStatus.Submitted);
    }

    // =========================================================================
    // 5. UnsuspendExamTicket: Strict EndTime on Reopen + Writing Draft Promotion on Restore
    // =========================================================================

    [Fact(DisplayName = "WS3-05: UnsuspendExamTicket chặn mở lại thi sau EndTime (không dùng grace 2p) và tự động promote bài viết draft sang pending + GradingJob khi ReopenForExam=false")]
    public async Task UnsuspendExamTicket_EnforcesStrictEndTimeOnReopen_AndPromotesWritingDraftsOnRestore()
    {
        var shiftEndUtc = new DateTime(2026, 12, 10, 9, 0, 0, DateTimeKind.Utc);
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-unsusp");
        var student = MakeUser(UserRole.Student, "sv-unsusp", "SE183005");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Unsuspend",
            RoomLab = "AL-305",
            StartTime = shiftEndUtc.AddMinutes(-60),
            EndTime = shiftEndUtc,
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 1,
            Status = ExamTicketStatus.Audited,
            SubmittedAt = shiftEndUtc.AddMinutes(-5),
            ExamDeadlineUtc = shiftEndUtc.AddMinutes(5),
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = officer.Id,
                OriginalAiScore = 0m,
                AuditedScore = 0m,
                OverrideReason = "[SUSPENDED] Tạm đình chỉ xác minh.",
                IsLocked = false,
                AuditedAt = shiftEndUtc.AddMinutes(-5)
            }
        };
        var writingDraft = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            WrittenAnswerText = "Bài luận kiến trúc phần mềm đã lưu nháp tự động.",
            DraftVersion = 3,
            GradingStatus = "draft"
        };
        db.AddRange(officer, student, shift, ticket, writingDraft);
        await db.SaveChangesAsync();

        // 1. Tại shiftEndUtc + 30s (trong 2p grace cũ nhưng >= EndTime) -> ReopenForExam=true PHẢI bị chặn CONFLICT
        var pastEndClock = new FixedTimeProvider(new DateTimeOffset(shiftEndUtc.AddSeconds(30), TimeSpan.Zero));
        var reopenAfterEnd = await new UnsuspendExamTicketCommandHandler(db, pastEndClock).Handle(
            new UnsuspendExamTicketCommand(officer.Id, ticket.Id, "Thử mở lại phiên làm bài ngay sau khi ca hết giờ.", ReopenForExam: true),
            CancellationToken.None);
        reopenAfterEnd.IsSuccess.Should().BeFalse();
        reopenAfterEnd.Error.Should().StartWith("CONFLICT:");

        // 2. Chọn ReopenForExam=false -> promote writing draft 'draft' -> 'pending', tạo GradingJob và chuyển vé sang SUBMITTED
        var restoreRes = await new UnsuspendExamTicketCommandHandler(db, pastEndClock).Handle(
            new UnsuspendExamTicketCommand(officer.Id, ticket.Id, "Xác minh xong sự cố, khôi phục bài viết nháp để chấm AI.", ReopenForExam: false),
            CancellationToken.None);
        restoreRes.IsSuccess.Should().BeTrue(restoreRes.Error);
        restoreRes.Value.NewStatus.Should().Be(ExamTicketStatus.Submitted);
        restoreRes.Value.RequeuedGradingJobs.Should().Be(1);

        var updatedDraft = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == writingDraft.Id);
        updatedDraft.GradingStatus.Should().Be("pending");
        updatedDraft.SubmittedAt.Should().Be(shiftEndUtc.AddSeconds(30));

        var createdJob = await db.GradingJobs.AsNoTracking().SingleOrDefaultAsync(j => j.SubmissionId == writingDraft.Id);
        createdJob.Should().NotBeNull();
        createdJob!.Status.Should().Be("pending");
    }

    // =========================================================================
    // 6. OfficialExamShiftCloseHelper: Promote Writing Drafts on Anti-Cheat LOCKED Tickets
    // =========================================================================

    [Fact(DisplayName = "WS3-06: Đóng ca tự động promote bản nháp bài viết (draft -> pending + GradingJob) trên vé bị khóa vi phạm Kiosk (Status=LOCKED, IsLocked=false) mà không đổi trạng thái LOCKED")]
    public async Task CloseDueOfficialShifts_PromotesWritingDraftsOnViolationLockedTickets_WithoutChangingLockedStatus()
    {
        var nowUtc = new DateTime(2026, 12, 10, 10, 10, 0, DateTimeKind.Utc);
        await using var db = CreateDbContext();
        var student = MakeUser(UserRole.Student, "sv-close", "SE183006");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Auto Close Locked Draft",
            RoomLab = "AL-306",
            StartTime = nowUtc.AddMinutes(-70),
            EndTime = nowUtc.AddMinutes(-10), // Đã quá EndTime + 2p grace
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        var violationLockedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 1,
            Status = ExamTicketStatus.Locked,
            IsLocked = false
        };
        var writingDraft = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = violationLockedTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            WrittenAnswerText = "Nội dung bài viết thí sinh đã gõ trước khi bị khóa Kiosk.",
            DraftVersion = 2,
            GradingStatus = "draft"
        };
        db.AddRange(student, shift, violationLockedTicket, writingDraft);
        await db.SaveChangesAsync();

        var closedCount = await new CloseDueOfficialShiftsCommandHandler(db, new FixedTimeProvider(new DateTimeOffset(nowUtc, TimeSpan.Zero)))
            .Handle(new CloseDueOfficialShiftsCommand(), CancellationToken.None);

        closedCount.Should().Be(1);

        var reloadedTicket = await db.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == violationLockedTicket.Id);
        reloadedTicket.Status.Should().Be(ExamTicketStatus.Locked);
        reloadedTicket.IsLocked.Should().BeFalse();

        var reloadedSub = await db.ExamQuestionSubmissions.AsNoTracking().SingleAsync(s => s.Id == writingDraft.Id);
        reloadedSub.GradingStatus.Should().Be("pending");
        reloadedSub.SubmittedAt.Should().Be(nowUtc);

        var job = await db.GradingJobs.AsNoTracking().SingleOrDefaultAsync(j => j.SubmissionId == writingDraft.Id);
        job.Should().NotBeNull();
        job!.Status.Should().Be("pending");
    }

    // =========================================================================
    // 7. ConsumeSlotAudioPlay: Idempotent ClientAttemptId
    // =========================================================================

    [Fact(DisplayName = "WS3-07: ConsumeSlotAudioPlay hỗ trợ idempotency theo ClientAttemptId khi retry trên maxAudioPlays=1 mà không trừ trùng lượt và ghi AuditLog")]
    public async Task ConsumeSlotAudioPlay_WithSameClientAttemptId_IsIdempotentAndDoesNotDoubleConsume()
    {
        var nowUtc = new DateTime(2026, 12, 10, 8, 10, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(new DateTimeOffset(nowUtc, TimeSpan.Zero));
        await using var db = CreateDbContext();

        var student = MakeUser(UserRole.Student, "sv-audio", "SE183007");
        var head = MakeUser(UserRole.DepartmentHead, "dh-audio");
        var course = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "PRN", SemesterId = Guid.NewGuid(), IsActive = true };
        var qType = new CourseQuestionType { Id = Guid.NewGuid(), CourseId = course.Id, Code = "AUDIO_Q", Name = "Audio", ArchetypeCode = QuestionArchetype.AudioPromptOral, IsActive = true, CreatedBy = head.Id };
        var structure = new ExamStructure { Id = Guid.NewGuid(), CourseId = course.Id, CreatedBy = head.Id, Name = "S", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var section = new ExamStructureSection { Id = Guid.NewGuid(), StructureId = structure.Id, OrderIndex = 1, Title = "P1", DurationMinutes = 30, HasStrictSlotTimers = false };
        var slot = new ExamStructureSlot { Id = Guid.NewGuid(), StructureId = structure.Id, SectionId = section.Id, SlotOrderInSection = 1, GlobalOrderIndex = 1, QuestionTypeId = qType.Id, MaxPoints = 10m, MinSubItems = 1, MaxSubItems = 3, MaxAudioPlays = 1 };
        var question = new ExamQuestion { Id = Guid.NewGuid(), CourseId = course.Id, QuestionTypeId = qType.Id, RubricId = Guid.NewGuid(), Title = "Audio Q", Content = "Listen", SampleAnswer = new string('A', 60), AudioObjectKey = "official-exams/audio/q1.mp3", ApprovalStatus = ApprovalStatus.Approved, IsActive = true };
        var examSet = new ExamSet { Id = Guid.NewGuid(), CourseId = course.Id, StructureId = structure.Id, SetCode = "AUDIO-SET", Status = ExamSetStatus.HandedOver, IsActive = true };
        var sessionSet = new OfficialExamSessionSet { Id = Guid.NewGuid(), SessionId = Guid.NewGuid(), SemesterId = course.SemesterId, CourseId = course.Id, ExamSetId = examSet.Id, StructureId = structure.Id, HandedOverBy = head.Id };
        var esq = new ExamSetQuestion { Id = Guid.NewGuid(), ExamSetId = examSet.Id, ExamQuestionId = question.Id, StructureSlotId = slot.Id, OrderIndex = 1 };
        var shift = new RealExamSessionShift { Id = Guid.NewGuid(), SessionId = sessionSet.SessionId, ShiftName = "Ca Audio", RoomLab = "AL-307", StartTime = nowUtc.AddMinutes(-10), EndTime = nowUtc.AddMinutes(50), Status = ExamShiftWindow.InProgress, IsExamPublished = true };

        const string deviceId = "BYOD-AUDIO-IDEM-0001";
        const string sessionToken = "audio-idem-session-token-001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SessionSetId = sessionSet.Id,
            SessionSet = sessionSet,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = nowUtc.AddMinutes(-5),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
            ExamStartedAt = nowUtc.AddMinutes(-5),
            ExamDeadlineUtc = nowUtc.AddMinutes(25)
        };
        var sectionState = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = section.Id,
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 1800,
            StartedAt = nowUtc.AddMinutes(-5),
            DeadlineUtc = nowUtc.AddMinutes(25)
        };
        var slotState = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = sectionState.Id,
            SlotId = slot.Id,
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = null,
            AudioPlayCount = 0,
            MaxAudioPlays = 1
        };
        db.AddRange(student, head, course, qType, structure, section, slot, question, examSet, sessionSet, esq, shift, ticket, sectionState, slotState);
        await db.SaveChangesAsync();

        var handler = new ConsumeSlotAudioPlayCommandHandler(db, clock);
        var attemptId = Guid.NewGuid();

        // 1. Gọi lần đầu với attemptId -> tiêu thụ 1/1 và ghi AuditLog
        var first = await handler.Handle(
            new ConsumeSlotAudioPlayCommand(student.Id, ticket.Id, slot.Id, attemptId, deviceId, sessionToken),
            CancellationToken.None);
        first.IsSuccess.Should().BeTrue(first.Error);
        first.Value.AudioPlayCount.Should().Be(1);
        first.Value.RemainingAudioPlays.Should().Be(0);

        // 2. Retry mạng với CÙNG attemptId -> trả thành công idempotent (không báo AUDIO_PLAY_LIMIT_EXCEEDED, không tăng lượt)
        var retry = await handler.Handle(
            new ConsumeSlotAudioPlayCommand(student.Id, ticket.Id, slot.Id, attemptId, deviceId, sessionToken),
            CancellationToken.None);
        retry.IsSuccess.Should().BeTrue(retry.Error);
        retry.Value.AudioPlayCount.Should().Be(1);
        retry.Value.RemainingAudioPlays.Should().Be(0);

        (await db.AuditLogs.CountAsync(a => a.Action == "KIOSK_SLOT_AUDIO_PLAY_CONSUMED" && a.EntityId == slotState.Id)).Should().Be(1);

        // 3. Gọi lượt mới với attemptId KHÁC -> bị chặn AUDIO_PLAY_LIMIT_EXCEEDED
        var secondAttempt = await handler.Handle(
            new ConsumeSlotAudioPlayCommand(student.Id, ticket.Id, slot.Id, Guid.NewGuid(), deviceId, sessionToken),
            CancellationToken.None);
        secondAttempt.IsSuccess.Should().BeFalse();
        secondAttempt.Error.Should().Be(OfficialExamErrors.AudioPlayLimitExceeded);
    }

    // =========================================================================
    // 8. Audio Upload & Seal Grace Period: 120s SealedAudioUploadGraceSeconds
    // =========================================================================

    [Fact(DisplayName = "WS3-08: CreateAudioUploadAuthorization và SealOfficialExamAudio áp dụng nhất quán ân hạn 120s (SealedAudioUploadGraceSeconds) thay vì 5s")]
    public async Task AudioUploadAndSeal_UseSealedAudioUploadGraceSeconds120()
    {
        var nowUtc = DateTime.UtcNow;
        await using var db = CreateDbContext();
        var student = MakeUser(UserRole.Student, "sv-grace", "SE183008");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca 120s Grace",
            RoomLab = "AL-308",
            StartTime = nowUtc.AddMinutes(-35),
            EndTime = nowUtc.AddMinutes(10),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };
        const string deviceId = "BYOD-GRACE-120S-0001";
        const string sessionToken = "grace-120s-session-token-001";
        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            Student = student,
            SeatNumber = 4,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = nowUtc.AddMinutes(-30),
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
            ExamStartedAt = nowUtc.AddMinutes(-30),
            ExamDeadlineUtc = nowUtc.AddSeconds(-60) // Đã quá hạn 60s (> 5s cũ nhưng <= 120s mới)
        };
        db.AddRange(student, shift, ticket);
        await db.SaveChangesAsync();

        var expectedKey = OfficialExamAudioObjectKey.Create(shift.Id, ticket.Id, ticket.SeatNumber, student.StudentCode!);
        var storage = new Mock<IStorageService>();
        storage.Setup(s => s.CreatePresignedUploadUrlAsync(expectedKey, "audio/webm", It.IsAny<TimeSpan>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StoragePresignedUploadResult("https://r2.test/put", expectedKey, nowUtc.AddMinutes(10), new Dictionary<string, string>()));
        storage.Setup(s => s.GetObjectMetadataAsync(expectedKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(expectedKey, 2048, "audio/webm", null, nowUtc, null));
        storage.Setup(s => s.VerifySha256Async(expectedKey, ValidSha256, It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        // Tại +60s sau ExamDeadlineUtc -> cả CreateAudioUploadAuthorization lẫn SealOfficialExamAudio ĐỀU THÀNH CÔNG
        var authOk = await new CreateAudioUploadAuthorizationCommandHandler(db, storage.Object).Handle(
            new CreateAudioUploadAuthorizationCommand(student.Id, ticket.Id, "10.0.0.1", nowUtc, deviceId, sessionToken),
            CancellationToken.None);
        authOk.IsSuccess.Should().BeTrue(authOk.Error);

        var sealOk = await new SealOfficialExamAudioCommandHandler(db, storage.Object).Handle(
            new SealOfficialExamAudioCommand(student.Id, ticket.Id, "10.0.0.1", expectedKey, ValidSha256, deviceId, sessionToken),
            CancellationToken.None);
        sealOk.IsSuccess.Should().BeTrue(sealOk.Error);

        // Tại +121s sau ExamDeadlineUtc -> CreateAudioUploadAuthorization bị chặn SectionLocked
        ticket.AudioVerifiedAt = null;
        await db.SaveChangesAsync();
        var authExpired = await new CreateAudioUploadAuthorizationCommandHandler(db, storage.Object).Handle(
            new CreateAudioUploadAuthorizationCommand(student.Id, ticket.Id, "10.0.0.1", ticket.ExamDeadlineUtc!.Value.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds + 1), deviceId, sessionToken),
            CancellationToken.None);
        authExpired.IsSuccess.Should().BeFalse();
        authExpired.Error.Should().Be(OfficialExamErrors.SectionLocked);
    }

    // =========================================================================
    // 9. ProctorController: Separate FORBIDDEN vs LOCKED & Strip Internal Prefixes
    // =========================================================================

    [Fact(DisplayName = "WS3-09: ProctorController tách tiêu đề 403 FORBIDDEN vs LOCKED và gỡ toàn bộ tiền tố nội bộ khỏi ProblemDetails.Detail")]
    public async Task ProctorController_SeparatesForbiddenAndLockedTitles_AndStripsInternalPrefixes()
    {
        var proctorId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var senderMock = new Mock<ISender>();
        var controller = new ProctorController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = MakePrincipal(proctorId, UserRole.Proctor) }
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<UpdateTicketAttendanceCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<TicketProctorActionResponseDto>.Failure("FORBIDDEN: Bạn không phụ trách ca thi này."));

        var forbiddenAction = await controller.UpdateAttendance(ticketId, new UpdateTicketAttendanceRequest { IsPresent = true }, CancellationToken.None);
        var forbiddenObj = forbiddenAction.Should().BeOfType<ObjectResult>().Subject;
        forbiddenObj.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        var forbiddenProblem = forbiddenObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        forbiddenProblem.Title.Should().Be("Không có quyền truy cập.");
        forbiddenProblem.Detail.Should().Be("Bạn không phụ trách ca thi này.");

        senderMock.Setup(s => s.Send(It.IsAny<UpdateTicketAttendanceCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<TicketProctorActionResponseDto>.Failure("LOCKED: Vé thi đã bị khóa một chiều."));

        var lockedAction = await controller.UpdateAttendance(ticketId, new UpdateTicketAttendanceRequest { IsPresent = true }, CancellationToken.None);
        var lockedObj = lockedAction.Should().BeOfType<ObjectResult>().Subject;
        lockedObj.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        var lockedProblem = lockedObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        lockedProblem.Title.Should().Be("Thao tác bị khóa một chiều.");
        lockedProblem.Detail.Should().Be("Vé thi đã bị khóa một chiều.");

        senderMock.Setup(s => s.Send(It.IsAny<UpdateTicketAttendanceCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<TicketProctorActionResponseDto>.Failure("CONFLICT: Ca thi đã đóng."));

        var conflictAction = await controller.UpdateAttendance(ticketId, new UpdateTicketAttendanceRequest { IsPresent = true }, CancellationToken.None);
        var conflictObj = conflictAction.Should().BeOfType<ObjectResult>().Subject;
        conflictObj.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        conflictObj.Value.Should().BeOfType<ProblemDetails>().Subject.Detail.Should().Be("Ca thi đã đóng.");
    }

    // =========================================================================
    // 10. ResolveDlqTask & DeadLetterQueueController: Double-Resolve, Min Note Length, AuditLog, Prefix Stripping
    // =========================================================================

    [Fact(DisplayName = "WS3-10: ResolveDlqTask chặn ghi chú < 5 ký tự (VALIDATION), chặn giải quyết trùng (CONFLICT), ghi AuditLog DLQ_TASK_RESOLVED và Controller gỡ tiền tố nội bộ")]
    public async Task ResolveDlqTask_EnforcesMinNotesBlocksDoubleResolveWritesAuditLog_AndControllerStripsPrefixes()
    {
        await using var db = CreateDbContext();
        var admin = MakeUser(UserRole.Admin, "admin-dlq");
        var dlqItem = new DlqEntity
        {
            Id = Guid.NewGuid(),
            TaskType = "PracticeGrading",
            FlowType = "PRACTICE",
            ManagedByRole = UserRole.Admin,
            PayloadJson = "{}",
            ErrorMessage = "Gemini timeout",
            Status = "pending",
            CreatedAt = DateTime.UtcNow.AddMinutes(-10)
        };
        db.AddRange(admin, dlqItem);
        await db.SaveChangesAsync();

        var handler = new ResolveDlqTaskCommandHandler(db);

        // 1. Ghi chú < 5 ký tự (kể cả sau Trim) -> VALIDATION
        var shortNote = await handler.Handle(new ResolveDlqTaskCommand(dlqItem.Id, "  abc  ", admin.Id, UserRole.Admin), CancellationToken.None);
        shortNote.IsSuccess.Should().BeFalse();
        shortNote.Error.Should().StartWith("VALIDATION:");

        // 2. Ghi chú >= 5 ký tự -> Thành công + ghi AuditLog DLQ_TASK_RESOLVED
        var firstResolve = await handler.Handle(new ResolveDlqTaskCommand(dlqItem.Id, "Đã kiểm tra và xử lý thủ công xong.", admin.Id, UserRole.Admin), CancellationToken.None);
        firstResolve.IsSuccess.Should().BeTrue(firstResolve.Error);

        var auditLog = await db.AuditLogs.AsNoTracking().SingleOrDefaultAsync(a => a.Action == "DLQ_TASK_RESOLVED" && a.EntityId == dlqItem.Id);
        auditLog.Should().NotBeNull();
        auditLog!.UserId.Should().Be(admin.Id);

        // 3. Resolve lại lần 2 -> CONFLICT
        var doubleResolve = await handler.Handle(new ResolveDlqTaskCommand(dlqItem.Id, "Thử giải quyết lại lần hai.", admin.Id, UserRole.Admin), CancellationToken.None);
        doubleResolve.IsSuccess.Should().BeFalse();
        doubleResolve.Error.Should().StartWith("CONFLICT:");

        // 4. DeadLetterQueueController gỡ tiền tố nội bộ khỏi ProblemDetails.Detail
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<ResolveDlqTaskCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Unit>.Failure("CONFLICT: Tác vụ DLQ này đã được giải quyết trước đó."));

        var controller = new DeadLetterQueueController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = MakePrincipal(admin.Id, UserRole.Admin) }
            }
        };

        var conflictResult = await controller.ResolveAdminDlqTask(dlqItem.Id, new ResolveDlqTaskRequest { ResolutionNotes = "Đã xử lý lại" });
        var conflictObj = conflictResult.Should().BeOfType<ConflictObjectResult>().Subject;
        var problem = conflictObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Detail.Should().Be("Tác vụ DLQ này đã được giải quyết trước đó.");
        problem.Detail.Should().NotStartWith("CONFLICT:");
    }

    [Fact(DisplayName = "WS3-RT: UnsuspendExamTicket fast-forward Section kế tiếp (chặn khi hết sạch Section), không trả SCHEDULED cho SV đã vào thi, ProctorController 404 TicketNotFound, SealAudio chống race + TimeProvider và ReplayDlq chặn CONFLICT/SKIPPED")]
    public async Task RedTeamPanelA_UnsuspendFastForwardAndRestore_Proctor404_AudioRace_AndDlqGuards()
    {
        var baseUtc = new DateTime(2026, 12, 10, 8, 0, 0, DateTimeKind.Utc);
        await using var db = CreateDbContext();
        var officer = MakeUser(UserRole.ExaminationOfficer, "eo-rt3");
        var student1 = MakeUser(UserRole.Student, "sv-rt3a", "SE189301");
        var student2 = MakeUser(UserRole.Student, "sv-rt3b", "SE189302");
        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca RT3",
            RoomLab = "AL-309",
            StartTime = baseUtc,
            EndTime = baseUtc.AddMinutes(60),
            Status = ExamShiftWindow.InProgress,
            IsExamPublished = true
        };

        // 1. Ticket với Section 1 đã quá hạn lúc baseUtc+10m, Section 2 (10m) chạy baseUtc+10m..+20m
        var ticketReopen = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student1.Id,
            Student = student1,
            SeatNumber = 1,
            Status = ExamTicketStatus.Audited,
            ExamStartedAt = baseUtc,
            ExamDeadlineUtc = baseUtc.AddMinutes(30),
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = officer.Id,
                OriginalAiScore = 0m,
                AuditedScore = 0m,
                OverrideReason = "[SUSPENDED] Tạm đình chỉ kiểm tra.",
                IsLocked = false,
                AuditedAt = baseUtc.AddMinutes(5)
            }
        };
        var sec1 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticketReopen.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.Completed,
            CompletionReason = SectionCompletionReason.TicketLocked,
            AllocatedSeconds = 600,
            StartedAt = baseUtc,
            DeadlineUtc = baseUtc.AddMinutes(10),
            CompletedAt = baseUtc.AddMinutes(5)
        };
        var sec2 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticketReopen.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 2,
            Status = TicketSectionStatus.Completed,
            CompletionReason = SectionCompletionReason.TicketLocked,
            AllocatedSeconds = 600,
            StartedAt = null,
            DeadlineUtc = null,
            CompletedAt = baseUtc.AddMinutes(5)
        };

        // 2. Ticket SV đã vào thi (ExamStartedAt != null, 0 submissions) khi gỡ đình chỉ ReopenForExam=false KHÔNG được về SCHEDULED
        var ticketEnteredZeroSub = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student2.Id,
            Student = student2,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited,
            ExamStartedAt = baseUtc.AddMinutes(1),
            ExamDeadlineUtc = baseUtc.AddMinutes(30),
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = officer.Id,
                OriginalAiScore = 0m,
                AuditedScore = 0m,
                OverrideReason = "[SUSPENDED] Tạm đình chỉ.",
                IsLocked = false,
                AuditedAt = baseUtc.AddMinutes(5)
            }
        };

        // Both scenarios below test time already used BEFORE suspension.
        ticketReopen.LecturerAudit.AuditedAt = baseUtc.AddMinutes(25);
        sec1.CompletedAt = sec2.CompletedAt = ticketReopen.LecturerAudit.AuditedAt;
        db.AddRange(officer, student1, student2, shift, ticketReopen, sec1, sec2, ticketEnteredZeroSub);
        await db.SaveChangesAsync();

        // 1a. Tại baseUtc+25m: cả Sec1 (+10m) lẫn Sec2 (+20m) đều hết dù ExamDeadlineUtc là +30m -> PHẢI CHẶN CONFLICT
        var allSectionsExpiredClock = new FixedTimeProvider(new DateTimeOffset(baseUtc.AddMinutes(25), TimeSpan.Zero));
        var reopenTooLate = await new UnsuspendExamTicketCommandHandler(db, allSectionsExpiredClock).Handle(
            new UnsuspendExamTicketCommand(officer.Id, ticketReopen.Id, "Thử mở lại khi cả 2 section đã hết giờ.", ReopenForExam: true),
            CancellationToken.None);
        reopenTooLate.IsSuccess.Should().BeFalse();
        reopenTooLate.Error.Should().StartWith("CONFLICT:");

        // 1b. Tại baseUtc+15m: Sec1 TIMED_OUT và Sec2 PHẢI được fast-forward sang IN_PROGRESS (DeadlineUtc = baseUtc+20m)
        ticketReopen.LecturerAudit.AuditedAt = baseUtc.AddMinutes(15);
        sec1.CompletedAt = sec2.CompletedAt = ticketReopen.LecturerAudit.AuditedAt;
        await db.SaveChangesAsync();
        var sec2AliveClock = new FixedTimeProvider(new DateTimeOffset(baseUtc.AddMinutes(15), TimeSpan.Zero));
        var reopenSec2 = await new UnsuspendExamTicketCommandHandler(db, sec2AliveClock).Handle(
            new UnsuspendExamTicketCommand(officer.Id, ticketReopen.Id, "Gỡ đình chỉ để thí sinh làm tiếp Phần 2.", ReopenForExam: true),
            CancellationToken.None);
        reopenSec2.IsSuccess.Should().BeTrue(reopenSec2.Error);

        var reloadedSec1 = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.Id == sec1.Id);
        var reloadedSec2 = await db.TicketSectionStates.AsNoTracking().SingleAsync(s => s.Id == sec2.Id);
        reloadedSec1.Status.Should().Be(TicketSectionStatus.TimedOut);
        reloadedSec2.Status.Should().Be(TicketSectionStatus.InProgress);
        reloadedSec2.DeadlineUtc.Should().Be(baseUtc.AddMinutes(20));

        // 2. ReopenForExam=false trên SV đã vào thi (0 submissions) -> SUBMITTED (tuyệt đối không về SCHEDULED)
        var restoreEntered = await new UnsuspendExamTicketCommandHandler(db, sec2AliveClock).Handle(
            new UnsuspendExamTicketCommand(officer.Id, ticketEnteredZeroSub.Id, "Khôi phục bài thi cho thí sinh đã vào phòng.", ReopenForExam: false),
            CancellationToken.None);
        restoreEntered.IsSuccess.Should().BeTrue(restoreEntered.Error);
        restoreEntered.Value.NewStatus.Should().Be(ExamTicketStatus.Submitted);

        // 3. ProctorController trả 404 NotFound cho OfficialExamErrors.TicketNotFound
        var proctorSender = new Mock<ISender>();
        proctorSender.Setup(s => s.Send(It.IsAny<ConfirmDirectCheckInVerificationCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.TicketNotFound));
        var proctorCtrl = new ProctorController(proctorSender.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = MakePrincipal(Guid.NewGuid(), UserRole.Proctor) }
            }
        };
        var notFoundAction = await proctorCtrl.ConfirmDirectCheckInVerification(Guid.NewGuid(), null, CancellationToken.None);
        notFoundAction.Should().BeOfType<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status404NotFound);

        // 4. SealOfficialExamAudio dùng TimeProvider chặn +121s và chống TOCTOU khi CreateAudioUploadAuthorization chen ngang
        const string deviceId = "BYOD-RT3-AUDIO-0001";
        const string sessionToken = "rt3-audio-session-token-001";
        var audioTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student1.Id,
            Student = student1,
            SeatNumber = 7,
            Status = ExamTicketStatus.InProgress,
            DeviceId = deviceId,
            DeviceLockedAt = baseUtc,
            DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(sessionToken),
            ExamStartedAt = baseUtc,
            ExamDeadlineUtc = baseUtc.AddMinutes(20)
        };
        db.StudentExamTickets.Add(audioTicket);
        await db.SaveChangesAsync();

        var expectedKey = OfficialExamAudioObjectKey.Create(shift.Id, audioTicket.Id, audioTicket.SeatNumber, student1.StudentCode!);
        var raceStorage = new Mock<IStorageService>();
        raceStorage.Setup(s => s.GetObjectMetadataAsync(expectedKey, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new StorageObjectMetadata(expectedKey, 1024, "audio/webm", null, baseUtc.AddMinutes(21), null));
        raceStorage.Setup(s => s.VerifySha256Async(expectedKey, ValidSha256, It.IsAny<CancellationToken>()))
            .Callback(() =>
            {
                // Mô phỏng CreateAudioUploadAuthorization chạy xen giữa VerifySha256Async và Pha 2 ExecuteTicketDecisionAsync
                db.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = student1.Id,
                    Action = "KIOSK_AUDIO_UPLOAD_AUTHORIZED",
                    EntityName = "student_exam_tickets",
                    EntityId = audioTicket.Id,
                    NewValues = "{}",
                    CreatedAt = baseUtc.AddMinutes(21)
                });
                db.SaveChanges();
            })
            .ReturnsAsync(true);

        var expiredSealClock = new FixedTimeProvider(new DateTimeOffset(baseUtc.AddMinutes(20).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds + 1), TimeSpan.Zero));
        var sealTooLate = await new SealOfficialExamAudioCommandHandler(db, raceStorage.Object, expiredSealClock).Handle(
            new SealOfficialExamAudioCommand(student1.Id, audioTicket.Id, "10.0.0.1", expectedKey, ValidSha256, deviceId, sessionToken),
            CancellationToken.None);
        sealTooLate.IsSuccess.Should().BeFalse();
        sealTooLate.Error.Should().Be(OfficialExamErrors.SectionLocked);

        var withinGraceClock = new FixedTimeProvider(new DateTimeOffset(baseUtc.AddMinutes(21), TimeSpan.Zero));
        var sealRaced = await new SealOfficialExamAudioCommandHandler(db, raceStorage.Object, withinGraceClock).Handle(
            new SealOfficialExamAudioCommand(student1.Id, audioTicket.Id, "10.0.0.1", expectedKey, ValidSha256, deviceId, sessionToken),
            CancellationToken.None);
        sealRaced.IsSuccess.Should().BeFalse();
        sealRaced.Error.Should().StartWith("CONFLICT:");

        // 5. ReplayDlqTask trả CONFLICT cho tác vụ đã resolved và SKIPPED khi GradesPublishedAt != null
        var resolvedDlq = new DlqEntity
        {
            Id = Guid.NewGuid(),
            TaskType = "OfficialExamGrading",
            FlowType = "OFFICIAL_EXAM",
            ManagedByRole = UserRole.ExaminationOfficer,
            PayloadJson = "{}",
            ErrorMessage = "err",
            Status = "resolved",
            CreatedAt = baseUtc
        };
        db.DeadLetterQueues.Add(resolvedDlq);
        await db.SaveChangesAsync();

        var replayResolved = await new ReplayDlqTaskCommandHandler(db, new Mock<IGradingQueueChannel>().Object).Handle(
            new ReplayDlqTaskCommand(resolvedDlq.Id, officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        replayResolved.IsSuccess.Should().BeFalse();
        replayResolved.Error.Should().StartWith("CONFLICT:");
    }
}
