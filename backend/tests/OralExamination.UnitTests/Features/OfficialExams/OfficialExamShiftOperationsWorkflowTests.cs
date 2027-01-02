using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public sealed class OfficialExamShiftOperationsWorkflowTests
{
    private static OralExamDbContext CreateDbContext(bool withLockInterceptor = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"ShiftOps_{Guid.NewGuid():N}");

        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private sealed record SeededShiftFixture(
        User Officer,
        User DeptHead,
        User Proctor,
        User Examiner,
        User AlternateProctor,
        User AlternateExaminer,
        Semester Semester,
        Course Course,
        OfficialExamSession Session,
        RealExamSessionShift Shift);

    private static async Task<SeededShiftFixture> SeedBaseShiftAsync(
        OralExamDbContext context,
        DateTime startUtc,
        DateTime endUtc,
        string shiftStatus = ExamShiftWindow.InProgress,
        bool isExamPublished = true)
    {
        var officer = new User { Id = Guid.NewGuid(), Email = $"eo.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Cán bộ Khảo thí A", Role = UserRole.ExaminationOfficer, IsActive = true };
        var deptHead = new User { Id = Guid.NewGuid(), Email = $"dh.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Trưởng BM SE", Role = UserRole.DepartmentHead, IsActive = true };
        var proctor = new User { Id = Guid.NewGuid(), Email = $"proc1.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị 1", Role = UserRole.Proctor, IsActive = true };
        var examiner = new User { Id = Guid.NewGuid(), Email = $"exam1.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo 1", Role = UserRole.Lecturer, IsActive = true };
        var altProctor = new User { Id = Guid.NewGuid(), Email = $"proc2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám thị 2", Role = UserRole.Proctor, IsActive = true };
        var altExaminer = new User { Id = Guid.NewGuid(), Email = $"exam2.{Guid.NewGuid():N}@fpt.edu.vn", FullName = "Giám khảo 2", Role = UserRole.Lecturer, IsActive = true };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Software Architecture and Design",
            Credits = 3,
            SemesterId = semester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = true
        };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            Title = "Kỳ thi FE SWD392 FA26",
            ExamAttemptType = OfficialExamAttemptType.FinalExam,
            ExamDate = new DateOnly(2026, 11, 20),
            Status = "in_progress",
            CreatedBy = officer.Id
        };

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1 - Sáng",
            RoomLab = "Lab 301",
            MaxSeats = 24,
            StartTime = startUtc,
            EndTime = endUtc,
            ProctorUserId = proctor.Id,
            ExaminerUserId = examiner.Id,
            Status = shiftStatus,
            IsExamPublished = isExamPublished
        };

        context.Users.AddRange(officer, deptHead, proctor, examiner, altProctor, altExaminer);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        await context.SaveChangesAsync();

        return new SeededShiftFixture(officer, deptHead, proctor, examiner, altProctor, altExaminer, semester, course, session, shift);
    }

    private static async Task<User> AddStudentAsync(OralExamDbContext context, string code, string name)
    {
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = $"{code.ToLowerInvariant()}@fpt.edu.vn",
            StudentCode = code,
            FullName = name,
            Role = UserRole.Student,
            IsActive = true
        };
        context.Users.Add(student);
        await context.SaveChangesAsync();
        return student;
    }

    // =========================================================================
    // 1. REASSIGN EXAM SHIFT STAFF
    // =========================================================================

    [Fact]
    public async Task ReassignStaff_ShouldSucceed_OnPublishedInProgressShift_AndWriteAuditLog()
    {
        var now = new DateTime(2026, 11, 20, 8, 30, 0, DateTimeKind.Utc);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddMinutes(-30), now.AddMinutes(30), ExamShiftWindow.InProgress, isExamPublished: true);

        var student = await AddStudentAsync(context, "SE180001", "Nguyễn Văn A");
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.InProgress
        });
        await context.SaveChangesAsync();

        var handler = new ReassignExamShiftStaffCommandHandler(context, new FixedTimeProvider(now));
        var result = await handler.Handle(
            new ReassignExamShiftStaffCommand(
                fixture.Officer.Id,
                UserRole.ExaminationOfficer,
                fixture.Shift.Id,
                fixture.AlternateProctor.Id,
                fixture.AlternateExaminer.Id,
                "Giám thị và giám khảo cũ bận đột xuất."),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.ProctorUserId.Should().Be(fixture.AlternateProctor.Id);
        result.Value.ProctorName.Should().Be(fixture.AlternateProctor.FullName);
        result.Value.ExaminerUserId.Should().Be(fixture.AlternateExaminer.Id);
        result.Value.ExaminerName.Should().Be(fixture.AlternateExaminer.FullName);
        result.Value.UpdatedAt.Should().Be(now);

        var reloaded = await context.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == fixture.Shift.Id);
        reloaded.ProctorUserId.Should().Be(fixture.AlternateProctor.Id);
        reloaded.ExaminerUserId.Should().Be(fixture.AlternateExaminer.Id);

        var auditLog = await context.AuditLogs.AsNoTracking().SingleAsync(a => a.Action == "OFFICIAL_SHIFT_STAFF_REASSIGNED");
        auditLog.EntityName.Should().Be("real_exam_session_shifts");
        auditLog.EntityId.Should().Be(fixture.Shift.Id);
        auditLog.OldValues.Should().Contain(fixture.Proctor.FullName).And.Contain(fixture.Examiner.FullName);
        auditLog.NewValues.Should().Contain(fixture.AlternateProctor.FullName).And.Contain(fixture.AlternateExaminer.FullName).And.Contain("bận đột xuất");
    }

    [Fact]
    public async Task ReassignStaff_ShouldValidate_SamePerson_InvalidRoles_ScheduleConflict_Cancelled_AndPublished()
    {
        var now = new DateTime(2026, 11, 20, 8, 30, 0, DateTimeKind.Utc);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddMinutes(-30), now.AddMinutes(30), ExamShiftWindow.InProgress);
        var handler = new ReassignExamShiftStaffCommandHandler(context, new FixedTimeProvider(now));

        // 1. Non-officer forbidden
        var forbidden = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Examiner.Id, UserRole.Lecturer, fixture.Shift.Id, fixture.AlternateProctor.Id, fixture.AlternateExaminer.Id),
            CancellationToken.None);
        forbidden.IsSuccess.Should().BeFalse();
        forbidden.Error.Should().StartWith("FORBIDDEN:");

        // 2. Same person for proctor & examiner
        var samePerson = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.AlternateProctor.Id, fixture.AlternateProctor.Id),
            CancellationToken.None);
        samePerson.IsSuccess.Should().BeFalse();
        samePerson.Error.Should().Be("VALIDATION: Giám thị và Giám khảo phải là hai người khác nhau.");

        // 3. Wrong role for examiner (passing Proctor as Examiner)
        var wrongRole = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.Proctor.Id, fixture.AlternateProctor.Id),
            CancellationToken.None);
        wrongRole.IsSuccess.Should().BeFalse();
        wrongRole.Error.Should().StartWith("UNPROCESSABLE:");

        // 4. Overlapping active shift: shared Examiner is allowed (offline asynchronous grading), but shared Proctor triggers CONFLICT
        var overlappingShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = fixture.Session.Id,
            ShiftName = "Ca 1 - Phòng 302",
            RoomLab = "Lab 301",
            StartTime = now.AddMinutes(-15),
            EndTime = now.AddMinutes(45),
            ProctorUserId = Guid.NewGuid(),
            ExaminerUserId = fixture.AlternateExaminer.Id,
            Status = ExamShiftWindow.InProgress
        };
        context.RealExamSessionShifts.Add(overlappingShift);
        await context.SaveChangesAsync();

        var examinerOnlyOk = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.Proctor.Id, fixture.AlternateExaminer.Id),
            CancellationToken.None);
        examinerOnlyOk.IsSuccess.Should().BeTrue(examinerOnlyOk.Error);

        overlappingShift.ProctorUserId = fixture.AlternateProctor.Id;
        await context.SaveChangesAsync();

        var conflict = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.AlternateProctor.Id, fixture.AlternateExaminer.Id),
            CancellationToken.None);
        conflict.IsSuccess.Should().BeFalse();
        conflict.Error.Should().StartWith("CONFLICT:");

        // Cancel overlapping shift -> now allowed even with same RoomLab!
        overlappingShift.Status = ExamShiftWindow.Cancelled;
        await context.SaveChangesAsync();

        var afterCancelOk = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.AlternateProctor.Id, fixture.AlternateExaminer.Id),
            CancellationToken.None);
        afterCancelOk.IsSuccess.Should().BeTrue(afterCancelOk.Error);

        // 5. Shift cancelled -> blocked
        fixture.Shift.Status = ExamShiftWindow.Cancelled;
        await context.SaveChangesAsync();
        var cancelledBlock = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.Proctor.Id, fixture.Examiner.Id),
            CancellationToken.None);
        cancelledBlock.IsSuccess.Should().BeFalse();
        cancelledBlock.Error.Should().StartWith("CONFLICT:");

        // 6. Shift has published grades -> blocked
        fixture.Shift.Status = ExamShiftWindow.Completed;
        var student = await AddStudentAsync(context, "SE180002", "SV Published");
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = student.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.Published,
            IsLocked = true,
            GradesPublishedAt = now
        });
        await context.SaveChangesAsync();

        var publishedBlock = await handler.Handle(
            new ReassignExamShiftStaffCommand(fixture.Officer.Id, UserRole.ExaminationOfficer, fixture.Shift.Id, fixture.Proctor.Id, fixture.Examiner.Id),
            CancellationToken.None);
        publishedBlock.IsSuccess.Should().BeFalse();
        publishedBlock.Error.Should().StartWith("CONFLICT:");
    }

    // =========================================================================
    // 2. GET SHIFT OVERVIEW (INCLUDING PROCTOR SCORE HIDING & RBAC)
    // =========================================================================

    [Fact]
    public async Task GetShiftOverview_ShouldReturnFullMetrics_ForAuthorizedRoles_AndHideScoresFromProctor()
    {
        var now = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddHours(-2), now.AddHours(-1), ExamShiftWindow.Completed);

        var sv1 = await AddStudentAsync(context, "SE180101", "Trần Thị 1");
        var sv2 = await AddStudentAsync(context, "SE180102", "Lê Văn 2");
        var sv3 = await AddStudentAsync(context, "SE180103", "Phạm Văn 3");
        var sv4 = await AddStudentAsync(context, "SE180104", "Hoàng Văn 4");

        var t1 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = sv1.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false,
            Submissions = { new ExamQuestionSubmission { Id = Guid.NewGuid(), ExamQuestionId = Guid.NewGuid(), AiScore = 8.50m, GradingStatus = "ai_graded", SubmittedAt = now.AddMinutes(-70) } }
        };
        var t2 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = sv2.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited,
            IsLocked = false,
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = fixture.Officer.Id,
                OriginalAiScore = 6.0m,
                AuditedScore = 0.00m,
                OverrideReason = "[SUSPENDED - Blur=4] Vi phạm rời màn hình Kiosk.",
                AuditedAt = now.AddMinutes(-50)
            }
        };
        var t3 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = sv3.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Audited,
            IsLocked = false,
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = fixture.Examiner.Id,
                OriginalAiScore = 0.00m,
                AuditedScore = 0.00m,
                OverrideReason = "[ABSENT] Vắng thi không lý do.",
                AuditedAt = now.AddMinutes(-40)
            }
        };
        var t4 = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = sv4.Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Locked,
            IsLocked = false // Violation locked
        };

        context.StudentExamTickets.AddRange(t1, t2, t3, t4);
        context.ExamAntiCheatLogs.AddRange(
            new ExamAntiCheatLog { Id = Guid.NewGuid(), ShiftId = fixture.Shift.Id, TicketId = t2.Id, StudentId = sv2.Id, EventType = AntiCheatEventType.WindowBlur, Severity = "HIGH", OccurredAt = now.AddMinutes(-65) },
            new ExamAntiCheatLog { Id = Guid.NewGuid(), ShiftId = fixture.Shift.Id, TicketId = t2.Id, StudentId = sv2.Id, EventType = AntiCheatEventType.WindowBlur, Severity = "HIGH", OccurredAt = now.AddMinutes(-64) });
        context.AuditLogs.AddRange(
            new AuditLog { Id = Guid.NewGuid(), UserId = fixture.Officer.Id, Action = "OFFICIAL_SHIFT_OPENED", EntityName = "real_exam_session_shifts", EntityId = fixture.Shift.Id, NewValues = "opened", CreatedAt = now.AddMinutes(-120) },
            new AuditLog { Id = Guid.NewGuid(), UserId = fixture.Examiner.Id, Action = "OVERRIDE_EXAM_SCORE", EntityName = "student_exam_tickets", EntityId = t1.Id, OldValues = "{\"score\":8.0}", NewValues = "{\"score\":8.5}", CreatedAt = now.AddMinutes(-30) });
        await context.SaveChangesAsync();

        var handler = new GetShiftOverviewQueryHandler(context, new FixedTimeProvider(now));

        // 1. Officer sees full overview including scores and ExamOfficerName
        var officerRes = await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        officerRes.IsSuccess.Should().BeTrue(officerRes.Error);
        var dto = officerRes.Value;
        dto.CourseCode.Should().Be("SWD392");
        dto.SemesterCode.Should().Be("FA26");
        dto.ExamOfficerName.Should().Be(fixture.Officer.FullName);
        dto.Summary.TotalTickets.Should().Be(4);
        dto.Summary.AiGradedCount.Should().Be(1);
        dto.Summary.AuditedCount.Should().Be(2);
        dto.Summary.ViolationLockedCount.Should().Be(1);
        dto.Summary.SuspendedCount.Should().Be(1);
        dto.Summary.AbsentCount.Should().Be(1);
        dto.Summary.CanReassignStaff.Should().BeTrue();
        dto.Summary.CanFinalizeGrading.Should().BeFalse(); // t4 is violation-locked
        dto.Summary.CanPublishGrades.Should().BeFalse();
        dto.RecentAuditLogs.Should().HaveCount(2);

        var st1 = dto.Students.Single(s => s.StudentCode == "SE180101");
        st1.AiScore.Should().Be(8.50m);
        st1.FinalScore.Should().Be(8.50m);

        var st2 = dto.Students.Single(s => s.StudentCode == "SE180102");
        st2.IsSuspended.Should().BeTrue();
        st2.ViolationCount.Should().Be(2);
        st2.FinalScore.Should().Be(0.00m);
        st2.OverrideReason.Should().Contain("[SUSPENDED");

        var st3 = dto.Students.Single(s => s.StudentCode == "SE180103");
        st3.IsAbsent.Should().BeTrue();
        st3.AuditedByName.Should().Be(fixture.Examiner.FullName);

        var st4 = dto.Students.Single(s => s.StudentCode == "SE180104");
        st4.IsViolationLocked.Should().BeTrue();

        // 2. Assigned Proctor sees overview BUT scores, AuditedByName, OverrideReason & score audit payloads are COMPLETELY HIDDEN
        var proctorRes = await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Proctor.Id, UserRole.Proctor), CancellationToken.None);
        proctorRes.IsSuccess.Should().BeTrue(proctorRes.Error);
        proctorRes.Value.Students.Should().HaveCount(4);
        proctorRes.Value.Students.Should().OnlyContain(s =>
            s.AiScore == null
            && s.FinalScore == null
            && s.AuditedByName == null
            && s.AuditedAt == null
            && s.OverrideReason == null);
        proctorRes.Value.RecentAuditLogs.Single(l => l.Action == "OVERRIDE_EXAM_SCORE").NewValues.Should().BeNull();

        // 3. Assigned Examiner & Owning DeptHead succeed
        var examinerRes = await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Examiner.Id, UserRole.Lecturer), CancellationToken.None);
        examinerRes.IsSuccess.Should().BeTrue(examinerRes.Error);
        var deptHeadRes = await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.DeptHead.Id, UserRole.DepartmentHead), CancellationToken.None);
        deptHeadRes.IsSuccess.Should().BeTrue(deptHeadRes.Error);

        // 4. Unassigned Lecturer, Unassigned Proctor, Student are FORBIDDEN
        (await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.AlternateExaminer.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.AlternateProctor.Id, UserRole.Proctor), CancellationToken.None))
            .Error.Should().StartWith("FORBIDDEN:");
        (await handler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, sv1.Id, UserRole.Student), CancellationToken.None))
            .Error.Should().StartWith("FORBIDDEN:");
    }

    // =========================================================================
    // 3. UNSUSPEND EXAM TICKET (REOPEN & RESTORE/REQUEUE & LOCKED GUARD)
    // =========================================================================

    [Fact]
    public async Task UnsuspendTicket_ReopenForExam_ShouldReopenSectionsAndSlots_ClearDevice_AndRejectWhenExpired()
    {
        var now = new DateTime(2026, 11, 20, 8, 20, 0, DateTimeKind.Utc);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddMinutes(-20), now.AddMinutes(40), ExamShiftWindow.InProgress, isExamPublished: true);
        var student = await AddStudentAsync(context, "SE180201", "SV Gỡ Đình Chỉ");

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = student.Id,
            SeatNumber = 5,
            Status = ExamTicketStatus.InProgress,
            DeviceId = "DEV-LAPTOP-0011223344",
            DeviceLockedAt = now.AddMinutes(-18),
            DeviceSessionTokenHash = "hash-abc",
            ExamStartedAt = now.AddMinutes(-18),
            ExamDeadlineUtc = now.AddMinutes(30)
        };
        var sec1 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 1,
            Status = TicketSectionStatus.InProgress,
            AllocatedSeconds = 900,
            StartedAt = now.AddMinutes(-10),
            DeadlineUtc = now.AddMinutes(5)
        };
        var sec2 = new TicketSectionState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionId = Guid.NewGuid(),
            SectionOrderIndex = 2,
            Status = TicketSectionStatus.NotStarted,
            AllocatedSeconds = 900
        };
        var slot1 = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = sec1.Id,
            SlotId = Guid.NewGuid(),
            SlotOrderInSection = 1,
            Status = TicketSlotStatus.InProgress,
            AllocatedSeconds = 300,
            StartedAt = now.AddMinutes(-2),
            DeadlineUtc = now.AddMinutes(3)
        };
        var slot2 = new TicketSlotState
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            SectionStateId = sec1.Id,
            SlotId = Guid.NewGuid(),
            SlotOrderInSection = 2,
            Status = TicketSlotStatus.NotStarted,
            AllocatedSeconds = 300
        };
        var sub = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AiScore = 7.5m,
            FinalScore = 7.5m,
            GradingStatus = "ai_graded",
            SubmittedAt = now.AddMinutes(-5)
        };

        context.StudentExamTickets.Add(ticket);
        context.TicketSectionStates.AddRange(sec1, sec2);
        context.TicketSlotStates.AddRange(slot1, slot2);
        context.ExamQuestionSubmissions.Add(sub);
        await context.SaveChangesAsync();

        // Suspend ticket first
        var suspendRes = await new SuspendExamTicketCommandHandler(context, new FixedTimeProvider(now)).Handle(
            new SuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Tạm đình chỉ nhầm do lỗi popup cập nhật Windows.", 4),
            CancellationToken.None);
        suspendRes.IsSuccess.Should().BeTrue(suspendRes.Error);

        // Now unsuspend with ReopenForExam = true
        var unsuspendHandler = new UnsuspendExamTicketCommandHandler(context, new FixedTimeProvider(now));

        // Short reason rejected
        var badReason = await unsuspendHandler.Handle(
            new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Quá ngắn", ReopenForExam: true),
            CancellationToken.None);
        badReason.IsSuccess.Should().BeFalse();
        badReason.Error.Should().Be("VALIDATION: Lý do gỡ đình chỉ bắt buộc từ 10 đến 500 ký tự.");

        var reopenRes = await unsuspendHandler.Handle(
            new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Đã xác minh sự cố hệ điều hành khách quan, mở lại ca thi cho SV.", ReopenForExam: true),
            CancellationToken.None);
        reopenRes.IsSuccess.Should().BeTrue(reopenRes.Error);
        reopenRes.Value.NewStatus.Should().Be(ExamTicketStatus.InProgress);
        reopenRes.Value.ReopenedForExam.Should().BeTrue();
        reopenRes.Value.RequeuedGradingJobs.Should().Be(0);

        var reloadedTicket = await context.StudentExamTickets
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .SingleAsync(t => t.Id == ticket.Id);

        reloadedTicket.Status.Should().Be(ExamTicketStatus.InProgress);
        reloadedTicket.SubmittedAt.Should().BeNull();
        reloadedTicket.LecturerAudit.Should().BeNull();
        reloadedTicket.DeviceId.Should().BeNull();
        reloadedTicket.DeviceLockedAt.Should().BeNull();
        reloadedTicket.DeviceSessionTokenHash.Should().BeNull();

        var reloadedSub = reloadedTicket.Submissions.Single();
        reloadedSub.IsSuspicious.Should().BeFalse();
        reloadedSub.SuspiciousReason.Should().BeNull();
        reloadedSub.FinalScore.Should().Be(7.5m);
        reloadedSub.GradingStatus.Should().Be("ai_graded");

        reloadedTicket.SectionStates.Single(s => s.SectionOrderIndex == 1).Status.Should().Be(TicketSectionStatus.InProgress);
        reloadedTicket.SectionStates.Single(s => s.SectionOrderIndex == 1).CompletionReason.Should().BeNull();
        reloadedTicket.SectionStates.Single(s => s.SectionOrderIndex == 2).Status.Should().Be(TicketSectionStatus.NotStarted);
        reloadedTicket.SlotStates.Single(s => s.SlotOrderInSection == 1).Status.Should().Be(TicketSlotStatus.InProgress);
        reloadedTicket.SlotStates.Single(s => s.SlotOrderInSection == 2).Status.Should().Be(TicketSlotStatus.NotStarted);

        // The student's remaining clock is frozen, but the shift end is absolute.
        reloadedTicket.ResumeState.Should().Be("RESUME_READY");
        var suspendAgain = await new SuspendExamTicketCommandHandler(context, new FixedTimeProvider(now.AddMinutes(1))).Handle(
            new SuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Đình chỉ lần 2 để kiểm tra hết giờ mở lại.", 4),
            CancellationToken.None);
        suspendAgain.IsSuccess.Should().BeTrue(suspendAgain.Error);

        var expiredReopen = await new UnsuspendExamTicketCommandHandler(context, new FixedTimeProvider(now.AddMinutes(40)))
            .Handle(new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Thử mở lại sau khi hết thời gian làm bài.", ReopenForExam: true), CancellationToken.None);
        expiredReopen.IsSuccess.Should().BeFalse();
        expiredReopen.Error.Should().Contain("Ca thi đã hết khung giờ");
    }

    [Fact]
    public async Task UnsuspendTicket_RestoreForGrading_ShouldRequeueUnscoredJobs_AndBlockAfterOneWayLock()
    {
        var now = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddHours(-2), now.AddHours(-1), ExamShiftWindow.Completed);
        var student = await AddStudentAsync(context, "SE180202", "SV Khôi Phục Chấm Lại");

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = student.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited,
            IsLocked = false,
            SubmittedAt = now.AddMinutes(-70),
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = fixture.Officer.Id,
                OriginalAiScore = 0m,
                AuditedScore = 0m,
                OverrideReason = "[SUSPENDED] Đình chỉ nhầm cần chấm lại.",
                IsLocked = false,
                AuditedAt = now.AddMinutes(-65)
            }
        };
        var subGraded = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AiScore = 8.0m,
            FinalScore = 0.0m,
            GradingStatus = "audited",
            IsSuspicious = true,
            SuspiciousReason = "[SUSPENDED] Đình chỉ nhầm cần chấm lại."
        };
        var subUnscored = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AiScore = null,
            FinalScore = 0.0m,
            GradingStatus = "audited",
            IsSuspicious = true,
            SuspiciousReason = "[SUSPENDED] Đình chỉ nhầm cần chấm lại."
        };
        var failedJob = new GradingJob
        {
            Id = Guid.NewGuid(),
            SubmissionId = subUnscored.Id,
            Status = "failed",
            AttemptCount = 3,
            LastError = "timeout"
        };

        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.AddRange(subGraded, subUnscored);
        context.GradingJobs.Add(failedJob);
        await context.SaveChangesAsync();

        var handler = new UnsuspendExamTicketCommandHandler(context, new FixedTimeProvider(now));
        var restoreRes = await handler.Handle(
            new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Xác minh không gian lận, khôi phục bài nộp để chấm lại.", ReopenForExam: false),
            CancellationToken.None);

        restoreRes.IsSuccess.Should().BeTrue(restoreRes.Error);
        restoreRes.Value.NewStatus.Should().Be(ExamTicketStatus.Submitted);
        restoreRes.Value.RequeuedGradingJobs.Should().Be(1);

        var reloadedJob = await context.GradingJobs.AsNoTracking().SingleAsync(j => j.Id == failedJob.Id);
        reloadedJob.Status.Should().Be("pending");
        reloadedJob.AttemptCount.Should().Be(0);
        reloadedJob.NextAttemptAt.Should().Be(now);

        // Calling unsuspend again on non-suspended ticket -> CONFLICT
        var secondTry = await handler.Handle(
            new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Gọi lại gỡ đình chỉ khi không còn bị đình chỉ.", ReopenForExam: false),
            CancellationToken.None);
        secondTry.IsSuccess.Should().BeFalse();
        secondTry.Error.Should().StartWith("CONFLICT:");

        // Completed shifts reject new suspensions. Finalization still blocks further changes.
        failedJob.Status = "completed";
        subUnscored.AiScore = subUnscored.FinalScore = 7m;
        subUnscored.GradingStatus = "ai_graded";
        ticket.Status = ExamTicketStatus.AiGraded;
        await context.SaveChangesAsync();

        var lateSuspension = await new SuspendExamTicketCommandHandler(context, new FixedTimeProvider(now)).Handle(
            new SuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Đình chỉ chính thức sau xác minh biên bản."),
            CancellationToken.None);
        lateSuspension.IsSuccess.Should().BeFalse();
        var finalizeRes = await new FinalizeShiftGradingCommandHandler(context, new FixedTimeProvider(now))
            .Handle(new FinalizeShiftGradingCommand(fixture.Examiner.Id, fixture.Shift.Id), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);

        var lockedUnsuspend = await handler.Handle(
            new UnsuspendExamTicketCommand(fixture.Officer.Id, ticket.Id, "Cố gỡ đình chỉ sau khi Giám khảo đã chốt khóa một chiều.", ReopenForExam: false),
            CancellationToken.None);
        lockedUnsuspend.IsSuccess.Should().BeFalse();
        lockedUnsuspend.Error.Should().StartWith("LOCKED:");
    }

    // =========================================================================
    // 4 & 5. END-TO-END: MARK ABSENT -> FINALIZE SHIFT GRADING -> PUBLISH GRADES
    // =========================================================================

    [Fact]
    public async Task EndToEnd_MarkAbsent_FinalizeShiftGrading_PublishGrades_WithOneWayLockInterceptor()
    {
        var now = new DateTime(2026, 11, 20, 10, 30, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(now);
        await using var context = CreateDbContext(withLockInterceptor: true);
        var fixture = await SeedBaseShiftAsync(context, now.AddHours(-2), now.AddHours(-1), ExamShiftWindow.Completed);

        var svAiGraded = await AddStudentAsync(context, "SE180301", "SV AI Graded");
        var svAudited = await AddStudentAsync(context, "SE180302", "SV Audited");
        var svSuspended = await AddStudentAsync(context, "SE180303", "SV Suspended");
        var svAbsent = await AddStudentAsync(context, "SE180304", "SV Absent");

        var tAi = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = svAiGraded.Id,
            SeatNumber = 1,
            Status = ExamTicketStatus.AiGraded,
            IsLocked = false,
            SubmittedAt = now.AddMinutes(-70),
            Submissions = { new ExamQuestionSubmission { Id = Guid.NewGuid(), ExamQuestionId = Guid.NewGuid(), AiScore = 8.50m, FinalScore = null, GradingStatus = "ai_graded", SubmittedAt = now.AddMinutes(-70) } }
        };
        var tAudited = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = svAudited.Id,
            SeatNumber = 2,
            Status = ExamTicketStatus.Audited,
            IsLocked = false,
            SubmittedAt = now.AddMinutes(-70),
            Submissions = { new ExamQuestionSubmission { Id = Guid.NewGuid(), ExamQuestionId = Guid.NewGuid(), AiScore = 7.0m, FinalScore = 7.75m, GradingStatus = "audited", SubmittedAt = now.AddMinutes(-70) } },
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = fixture.Examiner.Id,
                OriginalAiScore = 7.0m,
                AuditedScore = 7.75m,
                OverrideReason = "Giám khảo đã hậu kiểm và cộng thêm ý đúng.",
                IsLocked = false,
                AuditedAt = now.AddMinutes(-50)
            }
        };
        var tSuspended = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = svSuspended.Id,
            SeatNumber = 3,
            Status = ExamTicketStatus.Audited,
            IsLocked = false,
            SubmittedAt = now.AddMinutes(-70),
            LecturerAudit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                LecturerId = fixture.Officer.Id,
                OriginalAiScore = 0m,
                AuditedScore = 0m,
                OverrideReason = "[SUSPENDED] Vi phạm mở tài liệu.",
                IsLocked = false,
                AuditedAt = now.AddMinutes(-55)
            }
        };
        var tAbsent = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = fixture.Shift.Id,
            StudentId = svAbsent.Id,
            SeatNumber = 4,
            Status = ExamTicketStatus.Scheduled,
            IsLocked = false
        };

        context.StudentExamTickets.AddRange(tAi, tAudited, tSuspended, tAbsent);
        await context.SaveChangesAsync();

        var markAbsentHandler = new MarkAbsentTicketsCommandHandler(context, clock);
        var finalizeHandler = new FinalizeShiftGradingCommandHandler(context, clock);
        var publishHandler = new PublishGradesCommandHandler(context);
        var overviewHandler = new GetShiftOverviewQueryHandler(context, clock);

        // Step 1: ExaminationOfficer CANNOT call FinalizeShiftGrading
        var officerFinalize = await finalizeHandler.Handle(new FinalizeShiftGradingCommand(fixture.Officer.Id, fixture.Shift.Id), CancellationToken.None);
        officerFinalize.IsSuccess.Should().BeFalse();
        officerFinalize.Error.Should().StartWith("FORBIDDEN:");

        // Overview before using the optional explicit absent-marking endpoint.
        var ov1 = await overviewHandler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        ov1.Value.Summary.CanMarkAbsent.Should().BeTrue();
        ov1.Value.Summary.CanFinalizeGrading.Should().BeTrue();
        ov1.Value.Summary.CanPublishGrades.Should().BeFalse();

        // Step 4: MarkAbsent marks ONLY tAbsent with 0.00m and [ABSENT] prefix
        var absentRes = await markAbsentHandler.Handle(new MarkAbsentTicketsCommand(fixture.Examiner.Id, fixture.Shift.Id, "Không điểm danh dự thi."), CancellationToken.None);
        absentRes.IsSuccess.Should().BeTrue(absentRes.Error);
        absentRes.Value.MarkedCount.Should().Be(1);
        absentRes.Value.MarkedStudentCodes.Should().ContainSingle().Which.Should().Be("SE180304");

        // Step 5: PublishGrades is STILL blocked with GradingNotFinalized before Examiner finalizes!
        var preFinalizePublish = await publishHandler.Handle(new PublishGradesCommand(fixture.Shift.Id, fixture.Officer.Id), CancellationToken.None);
        preFinalizePublish.IsSuccess.Should().BeFalse();
        preFinalizePublish.Error.Should().Be(PublishGradesErrors.GradingNotFinalized);

        var ov2 = await overviewHandler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        // KT-10: ExaminationOfficer is permitted to seal unlocked [ABSENT] tickets early before FinalizeShiftGrading.
        ov2.Value.Summary.CanMarkAbsent.Should().BeTrue();
        ov2.Value.Summary.CanFinalizeGrading.Should().BeTrue();
        ov2.Value.Summary.CanPublishGrades.Should().BeFalse();
        ov2.Value.Summary.AbsentCount.Should().Be(1);

        var ov2Examiner = await overviewHandler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Examiner.Id, UserRole.Lecturer), CancellationToken.None);
        ov2Examiner.Value.Summary.CanMarkAbsent.Should().BeFalse();

        // Step 6: Assigned Examiner finalizes all 4 tickets atomically
        var finalizeRes = await finalizeHandler.Handle(new FinalizeShiftGradingCommand(fixture.Examiner.Id, fixture.Shift.Id), CancellationToken.None);
        finalizeRes.IsSuccess.Should().BeTrue(finalizeRes.Error);
        finalizeRes.Value.FinalizedCount.Should().Be(4);
        finalizeRes.Value.AlreadyFinalizedCount.Should().Be(0);
        finalizeRes.Value.TotalTickets.Should().Be(4);

        var ov3 = await overviewHandler.Handle(new GetShiftOverviewQuery(fixture.Shift.Id, fixture.Officer.Id, UserRole.ExaminationOfficer), CancellationToken.None);
        ov3.Value.Summary.CanFinalizeGrading.Should().BeFalse();
        ov3.Value.Summary.CanPublishGrades.Should().BeTrue();
        ov3.Value.Summary.FinalizedCount.Should().Be(4);

        // Step 7: Officer publishes grades -> OneWayLockInterceptor permits LOCKED -> PUBLISHED upgrade!
        var publishRes = await publishHandler.Handle(new PublishGradesCommand(fixture.Shift.Id, fixture.Officer.Id), CancellationToken.None);
        publishRes.IsSuccess.Should().BeTrue(publishRes.Error);
        publishRes.Value.TotalPublished.Should().Be(4);

        var persistedTickets = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Submissions)
            .Include(t => t.LecturerAudit)
            .Where(t => t.ShiftId == fixture.Shift.Id)
            .OrderBy(t => t.SeatNumber)
            .ToListAsync();

        persistedTickets.Should().OnlyContain(t => t.Status == ExamTicketStatus.Published && t.IsLocked && t.GradesPublishedAt != null);
        persistedTickets[0].Submissions.Single().FinalScore.Should().Be(8.50m);
        persistedTickets[3].LecturerAudit!.AuditedScore.Should().Be(0.00m);
        persistedTickets[3].LecturerAudit!.OverrideReason.Should().StartWith("[ABSENT]");
        persistedTickets[3].LecturerAudit!.IsLocked.Should().BeTrue();
    }

    [Fact]
    public async Task MarkAbsent_ShouldReject_BeforeShiftEnds_AndForUnauthorizedActors()
    {
        var now = new DateTime(2026, 11, 20, 8, 30, 0, DateTimeKind.Utc);
        var clock = new FixedTimeProvider(now);
        await using var context = CreateDbContext();
        var fixture = await SeedBaseShiftAsync(context, now.AddMinutes(-30), now.AddMinutes(30), ExamShiftWindow.InProgress);

        var handler = new MarkAbsentTicketsCommandHandler(context, clock);

        // Proctor forbidden
        var procRes = await handler.Handle(new MarkAbsentTicketsCommand(fixture.Proctor.Id, fixture.Shift.Id), CancellationToken.None);
        procRes.IsSuccess.Should().BeFalse();
        procRes.Error.Should().StartWith("FORBIDDEN:");

        // Unassigned lecturer forbidden
        var unassignedRes = await handler.Handle(new MarkAbsentTicketsCommand(fixture.AlternateExaminer.Id, fixture.Shift.Id), CancellationToken.None);
        unassignedRes.IsSuccess.Should().BeFalse();
        unassignedRes.Error.Should().StartWith("FORBIDDEN:");

        // Shift not ended -> CONFLICT
        var notEndedRes = await handler.Handle(new MarkAbsentTicketsCommand(fixture.Officer.Id, fixture.Shift.Id), CancellationToken.None);
        notEndedRes.IsSuccess.Should().BeFalse();
        notEndedRes.Error.Should().StartWith("CONFLICT:");
    }
}
