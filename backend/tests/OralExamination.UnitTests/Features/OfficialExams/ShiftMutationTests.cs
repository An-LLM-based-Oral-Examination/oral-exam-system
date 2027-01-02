using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public class ShiftMutationTests
{
    private static OralExamDbContext Context() => new(new DbContextOptionsBuilder<OralExamDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private static async Task<(User Actor, RealExamSessionShift Shift)> Seed(OralExamDbContext context)
    {
        var actor = new User { Email = "officer@test.local", FullName = "Officer", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor = new User { Email = "proctor@test.local", FullName = "Proctor", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Email = "lecturer@test.local", FullName = "Lecturer", Role = UserRole.Lecturer, IsActive = true };
        var shift = new RealExamSessionShift { ShiftName = "Morning", RoomLab = "Lab", SessionId = Guid.NewGuid(),
            StartTime = DateTime.UtcNow.AddDays(2), EndTime = DateTime.UtcNow.AddDays(2).AddHours(1),
            ProctorUserId = proctor.Id, ExaminerUserId = examiner.Id };
        context.Users.AddRange(actor, proctor, examiner);
        context.RealExamSessionShifts.Add(shift);
        await context.SaveChangesAsync();
        return (actor, shift);
    }

    private static UpdateExamShiftCommand Update(User actor, RealExamSessionShift shift) => new(actor.Id,
        UserRole.ExaminationOfficer, shift.Id, " Updated ", " Room 2 ", DateTime.UtcNow.AddDays(3),
        DateTime.UtcNow.AddDays(3).AddHours(1), shift.ProctorUserId!.Value, shift.ExaminerUserId!.Value);

    [Fact]
    public async Task Delete_EmptyFutureScheduledShift_RemovesOnlyThatShift()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var other = new RealExamSessionShift { ShiftName = "Other", RoomLab = "Other", SessionId = shift.SessionId };
        context.RealExamSessionShifts.Add(other);
        await context.SaveChangesAsync();
        var result = await new DeleteExamShiftCommandHandler(context).Handle(new(actor.Id, actor.Role, shift.Id), default);
        result.IsSuccess.Should().BeTrue();
        (await context.RealExamSessionShifts.Select(s => s.Id).ToListAsync()).Should().Equal(other.Id);
    }

    [Theory]
    [InlineData("published")]
    [InlineData("active")]
    [InlineData("started")]
    [InlineData("ticket")]
    [InlineData("submission")]
    [InlineData("log")]
    public async Task Delete_Conflict_PreservesShiftAndAllEvidence(string scenario)
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var expected = scenario switch {
            "published" => ShiftMutationErrors.Published, "active" => ShiftMutationErrors.NotScheduled,
            "started" => ShiftMutationErrors.AlreadyStarted, "submission" => ShiftMutationErrors.HasSubmissions,
            "log" => ShiftMutationErrors.HasAntiCheatLogs, _ => ShiftMutationErrors.HasTickets };
        if (scenario == "published") shift.IsExamPublished = true;
        if (scenario == "active") shift.Status = "active";
        if (scenario == "started") shift.StartTime = DateTime.UtcNow;
        if (scenario is "ticket" or "submission" or "log")
        {
            var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 1 };
            context.StudentExamTickets.Add(ticket);
            if (scenario == "submission") context.ExamQuestionSubmissions.Add(new() { TicketId = ticket.Id, ExamQuestionId = Guid.NewGuid() });
            if (scenario == "log") context.ExamAntiCheatLogs.Add(new() { TicketId = ticket.Id, ShiftId = shift.Id,
                StudentId = ticket.StudentId, EventType = "violation" });
        }
        await context.SaveChangesAsync();
        var ticketCount = await context.StudentExamTickets.CountAsync();
        var submissionCount = await context.ExamQuestionSubmissions.CountAsync();
        var logCount = await context.ExamAntiCheatLogs.CountAsync();
        var result = await new DeleteExamShiftCommandHandler(context).Handle(new(actor.Id, actor.Role, shift.Id), default);
        result.Error.Should().Be(expected);
        (await context.RealExamSessionShifts.CountAsync()).Should().Be(1);
        (await context.StudentExamTickets.CountAsync()).Should().Be(ticketCount);
        (await context.ExamQuestionSubmissions.CountAsync()).Should().Be(submissionCount);
        (await context.ExamAntiCheatLogs.CountAsync()).Should().Be(logCount);
    }

    [Fact]
    public async Task Update_UnusedTicketAllowed_PreservesSessionAndAllocation()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var sessionId = shift.SessionId;
        var sessionSetId = Guid.NewGuid();
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 7, SessionSetId = sessionSetId };
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();
        var command = Update(actor, shift);

        // KT-15: Khi ca đã công bố đề (IsExamPublished == true), cấm chỉnh sửa/dời giờ
        shift.IsExamPublished = true;
        await context.SaveChangesAsync();
        var rejected = await new UpdateExamShiftCommandHandler(context).Handle(command, default);
        rejected.IsSuccess.Should().BeFalse();
        rejected.Error.Should().Be(ShiftMutationErrors.Published);

        // KT-15: Khi ca chưa mở đề (!IsExamPublished && !PublishedAt), cho phép dời giờ và giữ nguyên phân bổ vé nháp
        shift.IsExamPublished = false;
        await context.SaveChangesAsync();
        var result = await new UpdateExamShiftCommandHandler(context).Handle(command, default);
        result.IsSuccess.Should().BeTrue(result.Error);
        shift.ShiftName.Should().Be("Updated");
        shift.RoomLab.Should().Be("Room 2");
        shift.StartTime.Should().Be(command.StartTime);
        shift.SessionId.Should().Be(sessionId);
        ticket.SeatNumber.Should().Be(7);
        ticket.SessionSetId.Should().Be(sessionSetId);
        (await context.StudentExamTickets.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Update_CapacityBelowExistingHighestSeat_IsRejectedWithoutMutation()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = Guid.NewGuid(),
            SeatNumber = 20
        });
        await context.SaveChangesAsync();

        var result = await new UpdateExamShiftCommandHandler(context)
            .Handle(Update(actor, shift) with { MaxSeats = 19 }, default);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(ShiftMutationErrors.CapacityBelowAllocation);
        shift.MaxSeats.Should().Be(24);
        shift.ShiftName.Should().Be("Morning");
    }

    [Fact]
    public async Task Update_ValidCapacity_PersistsNewValue()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);

        var result = await new UpdateExamShiftCommandHandler(context)
            .Handle(Update(actor, shift) with { MaxSeats = 40 }, default);

        result.IsSuccess.Should().BeTrue();
        shift.MaxSeats.Should().Be(40);
    }

    [Fact]
    public async Task Update_PolicyChange_PersistsAndWritesAudit()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);

        var result = await new UpdateExamShiftCommandHandler(context).Handle(
            Update(actor, shift) with
            {
                CheckInPhotoPolicy = CheckInPhotoPolicy.Disabled,
                AllowMultipleDisplays = true,
                EnforceUniqueDevice = false,
                EnableKeyboardLockdown = false
            },
            default);

        result.IsSuccess.Should().BeTrue();
        shift.CheckInPhotoPolicy.Should().Be(CheckInPhotoPolicy.Disabled);
        shift.AllowMultipleDisplays.Should().BeTrue();
        shift.EnforceUniqueDevice.Should().BeFalse();
        shift.EnableKeyboardLockdown.Should().BeFalse();
        var audit = await context.AuditLogs.SingleAsync(log =>
            log.Action == "UPDATE_OFFICIAL_EXAM_SHIFT_POLICY" && log.EntityId == shift.Id);
        audit.UserId.Should().Be(actor.Id);
        audit.OldValues.Should().Contain("AllowMultipleDisplays");
        audit.NewValues.Should().Contain("EnforceUniqueDevice");
        audit.NewValues.Should().Contain("EnableKeyboardLockdown");
    }

    [Theory]
    [InlineData("status=IN_PROGRESS", "status=SCHEDULED;seat_number=1", false)]
    [InlineData("status=SCHEDULED", "status=IN_PROGRESS;seat_number=1", false)]
    [InlineData("status=SCHEDULED", "status=SCHEDULED;seat_number=2", true)]
    public async Task Update_AttendanceHistory_PreventsResetBypassButAllowsUnusedSeatChanges(string oldValues, string newValues, bool allowed)
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 1 };
        context.StudentExamTickets.Add(ticket);
        context.AuditLogs.Add(new AuditLog { Action = "PROCTOR_ATTENDANCE_UPDATED", EntityName = "student_exam_tickets",
            EntityId = ticket.Id, OldValues = oldValues, NewValues = newValues });
        await context.SaveChangesAsync();
        var result = await new UpdateExamShiftCommandHandler(context).Handle(Update(actor, shift), default);
        result.IsSuccess.Should().Be(allowed);
        if (!allowed)
        {
            result.Error.Should().Be(ShiftMutationErrors.HasUsedTickets);
            shift.ShiftName.Should().Be("Morning");
        }
        (await context.AuditLogs.CountAsync(log => log.Action == "PROCTOR_ATTENDANCE_UPDATED")).Should().Be(1);
        (await context.AuditLogs.CountAsync(log => log.Action == "UPDATE_OFFICIAL_EXAM_SHIFT_SCHEDULE")).Should().Be(allowed ? 1 : 0);
    }

    [Theory]
    [InlineData(DateTimeKind.Local)]
    [InlineData(DateTimeKind.Unspecified)]
    public async Task Update_NormalizesTimesToUtc(DateTimeKind kind)
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var command = Update(actor, shift);
        var start = DateTime.SpecifyKind(command.StartTime, kind);
        var end = DateTime.SpecifyKind(command.EndTime, kind);
        var result = await new UpdateExamShiftCommandHandler(context).Handle(command with { StartTime = start, EndTime = end }, default);
        result.IsSuccess.Should().BeTrue();
        shift.StartTime.Kind.Should().Be(DateTimeKind.Utc);
        shift.EndTime.Kind.Should().Be(DateTimeKind.Utc);
        shift.StartTime.Should().Be(kind == DateTimeKind.Local ? start.ToUniversalTime() : DateTime.SpecifyKind(start, DateTimeKind.Utc));
        shift.EndTime.Should().Be(kind == DateTimeKind.Local ? end.ToUniversalTime() : DateTime.SpecifyKind(end, DateTimeKind.Utc));
    }

    [Theory]
    [InlineData("checked_in")]
    [InlineData("locked")]
    [InlineData("published")]
    [InlineData("audio")]
    public async Task Update_UsedTicket_RefusesMutation(string scenario)
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var ticket = new StudentExamTicket { ShiftId = shift.Id, StudentId = Guid.NewGuid(), SeatNumber = 1 };
        if (scenario == "checked_in") ticket.Status = "checked_in";
        if (scenario == "locked") ticket.IsLocked = true;
        if (scenario == "published") ticket.GradesPublishedAt = DateTime.UtcNow;
        if (scenario == "audio") ticket.AudioObjectKey = "evidence";
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();
        var result = await new UpdateExamShiftCommandHandler(context).Handle(Update(actor, shift), default);
        result.Error.Should().Be(ShiftMutationErrors.HasUsedTickets);
        shift.ShiftName.Should().Be("Morning");
    }

    [Theory]
    [InlineData(UserRole.Admin, true)]
    [InlineData(UserRole.ExaminationOfficer, false)]
    public async Task Mutations_RejectUnauthorizedPersistedActor(string role, bool active)
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        actor.Role = role;
        actor.IsActive = active;
        await context.SaveChangesAsync();
        (await new DeleteExamShiftCommandHandler(context).Handle(new(actor.Id, UserRole.ExaminationOfficer, shift.Id), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);
        (await new UpdateExamShiftCommandHandler(context).Handle(Update(actor, shift), default))
            .Error.Should().Be(OfficialExamErrors.Forbidden);
        (await context.RealExamSessionShifts.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Update_InvalidNewTimeAndAssignment_LeavesShiftUnchanged()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var handler = new UpdateExamShiftCommandHandler(context);
        (await handler.Handle(Update(actor, shift) with { StartTime = DateTime.UtcNow.AddHours(-1) }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(Update(actor, shift) with { ExaminerUserId = shift.ProctorUserId!.Value }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(Update(actor, shift) with { ProctorUserId = Guid.NewGuid() }, default)).IsSuccess.Should().BeFalse();
        shift.ShiftName.Should().Be("Morning");
    }

    [Fact]
    public async Task Update_UnopenedPastStartShift_BlocksEditsKeepingPastStart_AndAllowsReschedulingToFuture()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var basePast = DateTime.UtcNow.AddMinutes(-15);
        var pastStart = new DateTime(basePast.Year, basePast.Month, basePast.Day, basePast.Hour, basePast.Minute, 37, 412, DateTimeKind.Utc);
        var minuteTruncatedStart = new DateTime(pastStart.Year, pastStart.Month, pastStart.Day, pastStart.Hour, pastStart.Minute, 0, 0, DateTimeKind.Utc);
        shift.StartTime = pastStart;
        shift.EndTime = pastStart.AddHours(1);
        await context.SaveChangesAsync();

        var handler = new UpdateExamShiftCommandHandler(context);

        // Phòng chưa mở đề nhưng đã qua StartTime -> bị khóa sửa tên ca / sức chứa nếu vẫn giữ giờ bắt đầu ở quá khứ
        var keepTruncatedResult = await handler.Handle(
            new UpdateExamShiftCommand(
                actor.Id,
                UserRole.ExaminationOfficer,
                shift.Id,
                "Ca 2 (Đã cập nhật)",
                "Phòng 102",
                minuteTruncatedStart,
                pastStart.AddMinutes(90),
                shift.ProctorUserId!.Value,
                shift.ExaminerUserId!.Value,
                15),
            default);
        keepTruncatedResult.IsSuccess.Should().BeFalse();
        keepTruncatedResult.Error.Should().Contain("SHIFT_LOCKED_AFTER_START_OR_PUBLISH");

        // Chủ động đổi sang một giờ bắt đầu mới nằm trong quá khứ (khác phút) -> vẫn bị chặn
        var movePastResult = await handler.Handle(
            new UpdateExamShiftCommand(
                actor.Id,
                UserRole.ExaminationOfficer,
                shift.Id,
                "Ca 2 Sai Giờ",
                "Phòng 102",
                pastStart.AddMinutes(-30),
                pastStart.AddMinutes(60),
                shift.ProctorUserId!.Value,
                shift.ExaminerUserId!.Value,
                15),
            default);
        movePastResult.IsSuccess.Should().BeFalse();

        // Dời StartTime sang khung giờ tương lai -> thành công và mở lại ca thi
        var futureStart = DateTime.UtcNow.AddHours(2);
        var rescheduleFutureResult = await handler.Handle(
            new UpdateExamShiftCommand(
                actor.Id,
                UserRole.ExaminationOfficer,
                shift.Id,
                "Ca 2 (Dời Sang Tương Lai)",
                "Phòng 102",
                futureStart,
                futureStart.AddMinutes(90),
                shift.ProctorUserId!.Value,
                shift.ExaminerUserId!.Value,
                15),
            default);
        rescheduleFutureResult.IsSuccess.Should().BeTrue(rescheduleFutureResult.Error);
        shift.ShiftName.Should().Be("Ca 2 (Dời Sang Tương Lai)");
        shift.MaxSeats.Should().Be(15);
    }

    [Fact]
    public async Task DeleteSession_WithPreparationRequestedAndZeroAssignments_SupportsClearingUnallocatedCandidates()
    {
        await using var context = Context();
        var officer = new User { Email = "eo-del@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var head = new User { Email = "head-del@test.local", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var lecturer = new User { Email = "lec-del@test.local", FullName = "Lec", Role = UserRole.Lecturer, IsActive = true };
        var s1 = new User { Email = "sv1-del@test.local", FullName = "SV1", StudentCode = "SE990001", Role = UserRole.Student, IsActive = true };
        var s2 = new User { Email = "sv2-del@test.local", FullName = "SV2", StudentCode = "SE990002", Role = UserRole.Student, IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var course = new Course { Code = "ENT001", Name = "English 1", SemesterId = semester.Id, DepartmentHeadUserId = head.Id, IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "ENT001 Empty Session",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = new DateOnly(2026, 12, 20),
            Status = "scheduled",
            RequiredSetCount = 3,
            PreparationRequestedBy = officer.Id,
            PreparationRequestedAt = DateTime.UtcNow.AddMinutes(-10),
            PreparationDeadline = DateTime.UtcNow.AddDays(5)
        };
        context.Users.AddRange(officer, head, lecturer, s1, s2);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.ExamStructures.Add(structure);
        context.OfficialExamSessions.Add(session);
        context.OfficialExamCandidates.AddRange(
            new OfficialExamCandidate { SessionId = session.Id, StudentId = s1.Id, ImportedBy = officer.Id },
            new OfficialExamCandidate { SessionId = session.Id, StudentId = s2.Id, ImportedBy = officer.Id });
        await context.SaveChangesAsync();

        var handler = new DeleteOfficialExamSessionCommandHandler(context);

        // Mặc định (ClearUnallocatedCandidates = false) giữ nguyên hợp đồng cũ: chặn 409 khi còn DSSV
        var blockedDefault = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id),
            default);
        blockedDefault.IsSuccess.Should().BeFalse();
        blockedDefault.Error.Should().StartWith("CONFLICT:");

        // Nếu TBM đã tạo phân công soạn đề -> vẫn chặn kể cả khi bật ClearUnallocatedCandidates = true
        var assignment = new ExamAuthoringAssignment
        {
            CourseId = course.Id,
            SessionId = session.Id,
            StructureId = structure.Id,
            LecturerId = lecturer.Id,
            AssignedBy = head.Id,
            SetCount = 1,
            Deadline = DateTime.UtcNow.AddDays(3)
        };
        context.ExamAuthoringAssignments.Add(assignment);
        await context.SaveChangesAsync();

        var blockedByAssignment = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, ClearUnallocatedCandidates: true),
            default);
        blockedByAssignment.IsSuccess.Should().BeFalse();
        blockedByAssignment.Error.Should().StartWith("CONFLICT:");

        // Không còn phân công soạn đề (dù vẫn có PreparationRequestedAt) -> xóa đợt thi + dọn 2 thí sinh chưa xếp phòng thành công
        context.ExamAuthoringAssignments.Remove(assignment);
        await context.SaveChangesAsync();

        var deleted = await handler.Handle(
            new DeleteOfficialExamSessionCommand(officer.Id, UserRole.ExaminationOfficer, session.Id, ClearUnallocatedCandidates: true),
            default);
        deleted.IsSuccess.Should().BeTrue(deleted.Error);
        (await context.OfficialExamSessions.AnyAsync(s => s.Id == session.Id)).Should().BeFalse();
        (await context.OfficialExamCandidates.AnyAsync(c => c.SessionId == session.Id)).Should().BeFalse();
        (await context.AuditLogs.AnyAsync(a => a.Action == "OFFICIAL_EXAM_SESSION_DELETED" && a.EntityId == session.Id)).Should().BeTrue();
    }

    [Fact]
    public async Task PublishShift_WhenEndTimeAlreadyPassed_ReturnsConflict()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        shift.StartTime = DateTime.UtcNow.AddHours(-2);
        shift.EndTime = DateTime.UtcNow.AddHours(-1);

        var student = new User { Email = "sv-pub@test.local", FullName = "SV", StudentCode = "SE880001", Role = UserRole.Student, IsActive = true };
        var course = new Course { Code = "ENT002", Name = "English 2", IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 30, IsActive = true };
        var examSet = new ExamSet { CourseId = course.Id, StructureId = structure.Id, SetCode = "SET-1", Status = ExamSetStatus.Official, IsActive = true };
        var sessionSet = new OfficialExamSessionSet
        {
            SessionId = shift.SessionId,
            SemesterId = Guid.NewGuid(),
            CourseId = course.Id,
            ExamSetId = examSet.Id,
            StructureId = structure.Id,
            HandedOverBy = actor.Id
        };
        context.Users.Add(student);
        context.Courses.Add(course);
        context.ExamStructures.Add(structure);
        context.ExamSets.Add(examSet);
        context.OfficialExamSessionSets.Add(sessionSet);
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = student.Id,
            SessionSetId = sessionSet.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled
        });
        await context.SaveChangesAsync();

        var result = await new PublishExamShiftCommandHandler(context).Handle(
            new PublishExamShiftCommand(shift.Id, actor.Id, UserRole.ExaminationOfficer),
            default);
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
        shift.IsExamPublished.Should().BeFalse();
    }

    [Fact]
    public async Task CancelShift_BlocksWhenTicketHasPendingDirectCheckInOrEmergencyExitChallenge()
    {
        await using var context = Context();
        var (actor, shift) = await Seed(context);
        var student = new User { Email = "sv-cancel@test.local", FullName = "SV", StudentCode = "SE770001", Role = UserRole.Student, IsActive = true };
        var ticket = new StudentExamTicket
        {
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Scheduled,
            DirectCheckInVerificationStatus = "PENDING",
            DirectCheckInVerificationRequestedAt = DateTime.UtcNow
        };
        context.Users.Add(student);
        context.StudentExamTickets.Add(ticket);
        await context.SaveChangesAsync();

        var handler = new UpdateExamShiftStatusCommandHandler(context);
        var blockedPending = await handler.Handle(
            new UpdateExamShiftStatusCommand(actor.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Cancelled, "Hủy ca kiểm tra vé chờ xác minh"),
            default);
        blockedPending.IsSuccess.Should().BeFalse();
        blockedPending.Error.Should().StartWith("CONFLICT:");

        ticket.DirectCheckInVerificationStatus = "NONE";
        ticket.DirectCheckInVerificationRequestedAt = null;
        context.KioskEmergencyExitChallenges.Add(new KioskEmergencyExitChallenge
        {
            TicketId = ticket.Id,
            IssuedBy = actor.Id,
            DeviceId = "DEV-CANCEL-1",
            KioskSessionTokenHash = "hash-s",
            ChallengeHash = "hash-c",
            Reason = "Emergency",
            ExpiresAt = DateTime.UtcNow.AddMinutes(2)
        });
        await context.SaveChangesAsync();

        var blockedChallenge = await handler.Handle(
            new UpdateExamShiftStatusCommand(actor.Id, UserRole.ExaminationOfficer, shift.Id, ExamShiftWindow.Cancelled, "Hủy ca kiểm tra vé chờ xác minh"),
            default);
        blockedChallenge.IsSuccess.Should().BeFalse();
        blockedChallenge.Error.Should().StartWith("CONFLICT:");
        shift.Status.Should().Be(ExamShiftWindow.Scheduled);
    }

    [Fact]
    public async Task Delete_UniquePerStudentWithUnallocatedCandidates_EnforcesMinimumDemandBeforeAndAfterHandover()
    {
        await using var context = Context();
        var actor = new User { Email = "eo-del-se@test.local", FullName = "EO", Role = UserRole.ExaminationOfficer, IsActive = true };
        var proctor1 = new User { Email = "p1-del-se@test.local", FullName = "P1", Role = UserRole.Proctor, IsActive = true };
        var proctor2 = new User { Email = "p2-del-se@test.local", FullName = "P2", Role = UserRole.Proctor, IsActive = true };
        var examiner1 = new User { Email = "e1-del-se@test.local", FullName = "E1", Role = UserRole.Lecturer, IsActive = true };
        var examiner2 = new User { Email = "e2-del-se@test.local", FullName = "E2", Role = UserRole.Lecturer, IsActive = true };

        var course = new Course { Code = "SWD392", Name = "Architecture", IsActive = true };
        var semester = new Semester { Code = "FA26", Name = "Fall 2026", StartDate = new(2026, 9, 1), EndDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(90)), IsActive = true };
        var structure = new ExamStructure { CourseId = course.Id, Name = "BP", StructureKind = ExamStructureKind.Official, TotalQuestions = 1, DurationMinutes = 60, IsActive = true };
        var session = new OfficialExamSession
        {
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = structure.Id,
            Title = "SE Session",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = new DateOnly(2026, 12, 25),
            Status = "scheduled",
            ExamDistributionMode = ExamDistributionModes.UniquePerStudent,
            RequiredSetCount = 12,
            HandedOverAt = DateTime.UtcNow.AddMinutes(-5)
        };

        var start = DateTime.UtcNow.AddDays(2);
        var end = start.AddHours(1);
        var room1 = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1 - Phòng A",
            RoomLab = "Lab 101",
            MaxSeats = 24,
            StartTime = start,
            EndTime = end,
            OriginalStartTime = start,
            OriginalEndTime = end,
            ProctorUserId = proctor1.Id,
            ExaminerUserId = examiner1.Id,
            Status = ExamShiftWindow.Scheduled
        };
        var room2 = new RealExamSessionShift
        {
            SessionId = session.Id,
            ShiftName = "Ca 1 - Phòng B",
            RoomLab = "Lab 102",
            MaxSeats = 24,
            StartTime = start,
            EndTime = end,
            OriginalStartTime = start,
            OriginalEndTime = end,
            ProctorUserId = proctor2.Id,
            ExaminerUserId = examiner2.Id,
            Status = ExamShiftWindow.Scheduled
        };

        context.Users.AddRange(actor, proctor1, proctor2, examiner1, examiner2);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.ExamStructures.Add(structure);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.AddRange(room1, room2);
        for (var i = 1; i <= 24; i++)
        {
            var sv = new User
            {
                Email = $"sv-del-{i}@test.local",
                FullName = $"SV {i}",
                StudentCode = $"SE190{i:D3}",
                Role = UserRole.Student,
                IsActive = true
            };
            context.Users.Add(sv);
            context.OfficialExamCandidates.Add(new OfficialExamCandidate
            {
                SessionId = session.Id,
                StudentId = sv.Id,
                ImportedBy = actor.Id
            });
        }
        await context.SaveChangesAsync();

        var handler = new DeleteExamShiftCommandHandler(context);

        // 1. Khi đã bàn giao (HandedOverAt != null), xóa phòng 2 khiến 24 thí sinh dồn vào 1 phòng (requiredMinimum = 24 > 12) -> UNPROCESSABLE
        var blockedAfterHandover = await handler.Handle(new DeleteExamShiftCommand(actor.Id, UserRole.ExaminationOfficer, room2.Id), default);
        blockedAfterHandover.IsSuccess.Should().BeFalse();
        blockedAfterHandover.Error.Should().StartWith("UNPROCESSABLE:");
        (await context.RealExamSessionShifts.CountAsync(s => s.SessionId == session.Id)).Should().Be(2);

        // 2. Khi chưa bàn giao (HandedOverAt == null) nhưng đã có RequiredSetCount = 12 -> vẫn phải chặn UNPROCESSABLE
        session.HandedOverAt = null;
        await context.SaveChangesAsync();

        var blockedBeforeHandover = await handler.Handle(new DeleteExamShiftCommand(actor.Id, UserRole.ExaminationOfficer, room2.Id), default);
        blockedBeforeHandover.IsSuccess.Should().BeFalse();
        blockedBeforeHandover.Error.Should().StartWith("UNPROCESSABLE:");
        (await context.RealExamSessionShifts.CountAsync(s => s.SessionId == session.Id)).Should().Be(2);

        // 3. Khi RequiredSetCount = 24 đủ sức chứa cho 24 thí sinh trên 1 phòng -> xóa phòng 2 thành công
        session.RequiredSetCount = 24;
        session.HandedOverAt = DateTime.UtcNow.AddMinutes(-5);
        await context.SaveChangesAsync();

        var allowedDeleteRoom2 = await handler.Handle(new DeleteExamShiftCommand(actor.Id, UserRole.ExaminationOfficer, room2.Id), default);
        allowedDeleteRoom2.IsSuccess.Should().BeTrue(allowedDeleteRoom2.Error);
        (await context.RealExamSessionShifts.Select(s => s.Id).ToListAsync()).Should().Equal(room1.Id);

        // 4. Xóa phòng cuối cùng sau khi đã bàn giao -> vẫn trả CONFLICT
        var blockedLastRoom = await handler.Handle(new DeleteExamShiftCommand(actor.Id, UserRole.ExaminationOfficer, room1.Id), default);
        blockedLastRoom.IsSuccess.Should().BeFalse();
        blockedLastRoom.Error.Should().StartWith("CONFLICT:");
        (await context.RealExamSessionShifts.CountAsync(s => s.SessionId == session.Id)).Should().Be(1);
    }
}
