using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams.Commands.PublishGrades;

public class PublishGradesCommandHandlerTests
{
    private sealed class DuringShift(RealExamSessionShift shift) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => shift.StartTime.AddMinutes(5);
    }

    private OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new OralExamDbContext(options);
    }

    private async Task<(User Lecturer, RealExamSessionShift Shift, List<StudentExamTicket> Tickets)> SeedShiftDataAsync(
        OralExamDbContext context,
        int ticketCount = 3,
        bool allScored = true,
        bool finalized = false)
    {
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "publisher.exam@fpt.edu.vn",
            FullName = "Cán bộ Khảo thí công bố điểm",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };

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
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Applications with .NET",
            Credits = 3,
            SemesterId = semester.Id,
            IsActive = true
        };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = Guid.NewGuid(),
            Title = "Kỳ thi Vấn đáp Chính thức Lab PRN231",
            ExamDate = new DateOnly(2026, 10, 20),
            Status = "in_progress"
        };

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1 - Sáng (Phòng Lab 301)",
            RoomLab = "Lab 301",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            IsExamPublished = true,
            Status = "in_progress",
            GradingFinalizedAt = finalized ? DateTime.UtcNow : null
        };

        context.Users.Add(lecturer);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);

        var tickets = new List<StudentExamTicket>();

        for (int i = 1; i <= ticketCount; i++)
        {
            var student = new User
            {
                Id = Guid.NewGuid(),
                Email = $"student{i}@fpt.edu.vn",
                FullName = $"Sinh Viên Thí Sinh {i}",
                StudentCode = $"SE17000{i}",
                Role = UserRole.Student,
                IsActive = true
            };
            context.Users.Add(student);

            var ticket = new StudentExamTicket
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = student.Id,
                SeatNumber = i,
                IpAddress = $"192.168.1.{100 + i}",
                Status = finalized ? ExamTicketStatus.Locked : ExamTicketStatus.Audited,
                IsLocked = finalized
            };

            // Nếu allScored = true, tất cả đều có điểm. Nếu false, sinh viên cuối cùng chưa có điểm.
            bool isCurrentScored = allScored || (i < ticketCount);

            var submission = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = Guid.NewGuid(),
                AudioR2Url = $"https://pub-r2.oralexam.fpt.edu.vn/exams/{shift.Id}/{i}_{student.StudentCode}.webm",
                AudioHashSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                TranscriptWhisper = "Thí sinh trình bày về Clean Architecture và Repository Pattern.",
                AiScore = isCurrentScored ? 8.5m : null,
                FinalScore = isCurrentScored ? 8.5m : null,
                GradingStatus = isCurrentScored ? "audited" : "pending"
            };

            ticket.Submissions.Add(submission);
            tickets.Add(ticket);
            context.StudentExamTickets.Add(ticket);
            context.ExamQuestionSubmissions.Add(submission);
        }

        await context.SaveChangesAsync();

        return (lecturer, shift, tickets);
    }

    [Fact(DisplayName = "1. HARD VERIFICATION GATE: Công bố điểm THÀNH CÔNG khi 100% sinh viên ca thi có điểm và đã chốt điểm")]
    public async Task Handle_Should_Publish_Successfully_When_100_Percent_Students_Scored()
    {
        using var context = CreateDbContext();
        var (lecturer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 3, allScored: true, finalized: true);

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.ShiftId.Should().Be(shift.Id);
        result.Value.TotalPublished.Should().Be(3);
        result.Value.Message.Should().Contain("Đã công bố điểm thành công cho toàn bộ 3/3 sinh viên");

        // Kiểm tra One-Way Lock đã được kích hoạt trong CSDL
        var updatedTickets = await context.StudentExamTickets
            .Where(t => t.ShiftId == shift.Id)
            .ToListAsync();

        updatedTickets.Should().HaveCount(3);
        updatedTickets.Should().OnlyContain(t => t.IsLocked == true);
        updatedTickets.Should().OnlyContain(t => t.Status == ExamTicketStatus.Published);
        updatedTickets.Should().OnlyContain(t => t.GradesPublishedAt == result.Value.PublishedAt);

        var updatedShift = await context.RealExamSessionShifts.FindAsync(shift.Id);
        updatedShift!.Status.Should().Be("completed");
    }

    [Fact(DisplayName = "2. HARD VERIFICATION GATE: Chặn công bố điểm khi CÒN SINH VIÊN THIẾU ĐIỂM")]
    public async Task Handle_Should_Fail_When_Any_Student_Lacks_Score()
    {
        using var context = CreateDbContext();
        // 3 sinh viên nhưng sinh viên thứ 3 chưa có điểm (allScored = false)
        var (lecturer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 3, allScored: false);

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be("Không thể công bố điểm. Còn sinh viên chưa có điểm hoàn chỉnh.");

        // Kiểm tra không có vé nào bị khóa sai
        var untouchedTickets = await context.StudentExamTickets
            .Where(t => t.ShiftId == shift.Id)
            .ToListAsync();

        untouchedTickets.Should().OnlyContain(t => t.IsLocked == false);
        untouchedTickets.Should().OnlyContain(t => t.Status != ExamTicketStatus.Published);
    }

    [Fact(DisplayName = "3. Handle trả về Failure khi ca thi không tồn tại")]
    public async Task Handle_Should_Fail_When_Shift_Not_Found()
    {
        using var context = CreateDbContext();
        var (lecturer, _, _) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(Guid.NewGuid(), lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be("Ca thi không tồn tại trong hệ thống.");
    }

    [Fact(DisplayName = "4. Handle trả về Failure khi giảng viên không tồn tại")]
    public async Task Handle_Should_Fail_When_Lecturer_Not_Found()
    {
        using var context = CreateDbContext();
        var (_, shift, _) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, Guid.NewGuid());

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.ActorNotFound);
    }

    [Fact(DisplayName = "5. Handle trả về Failure khi người thực hiện không có quyền (ví dụ: student)")]
    public async Task Handle_Should_Fail_When_User_Has_No_Permission()
    {
        using var context = CreateDbContext();
        var (_, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);

        // Lấy student của vé thi để thử publish
        var studentId = tickets[0].StudentId;

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, studentId);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Người dùng không có quyền công bố điểm ca thi");
    }

    [Fact(DisplayName = "BE-11: Tài khoản giảng viên bị khóa không được publish")]
    public async Task Handle_Should_Fail_When_Lecturer_Is_Inactive()
    {
        using var context = CreateDbContext();
        var (lecturer, shift, _) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);
        lecturer.IsActive = false;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, lecturer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.Forbidden);
    }

    [Fact(DisplayName = "6. Handle trả về Failure khi ca thi không có vé thi nào")]
    public async Task Handle_Should_Fail_When_Shift_Has_No_Tickets()
    {
        using var context = CreateDbContext();
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer.empty@fpt.edu.vn",
            FullName = "GV Empty",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };

        var emptyShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            ShiftName = "Ca Thi Rỗng",
            RoomLab = "Lab 101",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddHours(1),
            Status = "scheduled"
        };

        context.Users.Add(lecturer);
        context.RealExamSessionShifts.Add(emptyShift);
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(emptyShift.Id, lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be("Ca thi không có vé thi nào để công bố điểm.");
    }

    [Fact(DisplayName = "7. Handle trả về Failure khi ca thi đã được công bố điểm trước đó (Idempotent Guard)")]
    public async Task Handle_Should_Fail_When_Shift_Already_Locked()
    {
        using var context = CreateDbContext();
        var (lecturer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true);

        // Khóa trước cả 2 vé thi
        foreach (var t in tickets)
        {
            t.IsLocked = true;
            t.Status = ExamTicketStatus.Published;
        }
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.AlreadyPublished);
    }

    [Fact(DisplayName = "8. Sinh viên có LecturerAudit thẩm định ghi nhận điểm thành công ngay cả khi submission chưa có điểm")]
    public async Task Handle_Should_Pass_When_Student_Scored_Via_LecturerAudit()
    {
        using var context = CreateDbContext();
        var (lecturer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: false);

        var ticket = tickets[0];
        var auditor = new User
        {
            Email = "auditor@publishgrades.test", FullName = "Assigned examiner", Role = UserRole.Lecturer, IsActive = true
        };
        context.Users.Add(auditor);
        // Thêm LecturerAudit cho vé thi này
        var audit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            LecturerId = auditor.Id,
            OriginalAiScore = 0m,
            AuditedScore = 9.00m,
            OverrideReason = "Giảng viên đã nghe lại audio và chấm 9.00 điểm trực tiếp.",
            IsLocked = false
        };
        context.LecturerAudits.Add(audit);
        ticket.LecturerAudit = audit;
        ticket.Status = ExamTicketStatus.Locked;
        ticket.IsLocked = true;
        shift.GradingFinalizedAt = DateTime.UtcNow;
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.TotalPublished.Should().Be(1);

        var updatedAudit = await context.LecturerAudits.FindAsync(audit.Id);
        updatedAudit!.IsLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "9. ExaminationOfficer có quyền công bố điểm ca thi (RBAC 6 roles)")]
    public async Task Handle_Should_Pass_When_Actor_Is_ExaminationOfficer()
    {
        using var context = CreateDbContext();
        var (_, shift, _) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true, finalized: true);

        var examOfficer = new User
        {
            Id = Guid.NewGuid(),
            Email = "officer.exam@fpt.edu.vn",
            FullName = "Cán Bộ Khảo Thí",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };
        context.Users.Add(examOfficer);
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, examOfficer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.TotalPublished.Should().Be(2);
    }

    [Fact(DisplayName = "10. UT-DEF-001 (TH1): Chặn công bố điểm toàn ca khi còn vé LOCKED do vi phạm Kiosk (IsLocked=false) dù đã có điểm AI")]
    public async Task Handle_Should_Block_When_Violation_Locked_Ticket_Has_Not_Been_Suspended()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true);

        var violatingTicket = tickets[1];
        violatingTicket.Status = ExamTicketStatus.Locked;
        violatingTicket.IsLocked = false;
        violatingTicket.Submissions.First().GradingStatus = "ai_graded";
        violatingTicket.Submissions.First().AiScore = 8.0m;
        violatingTicket.Submissions.First().FinalScore = null;
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var result = await handler.Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);

        var persistedTickets = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id)
            .OrderBy(t => t.SeatNumber)
            .ToListAsync();

        persistedTickets.Should().HaveCount(2);
        persistedTickets.Should().OnlyContain(t => t.GradesPublishedAt == null);
        persistedTickets[0].Status.Should().Be(ExamTicketStatus.Audited);
        persistedTickets[0].IsLocked.Should().BeFalse();
        persistedTickets[1].Status.Should().Be(ExamTicketStatus.Locked);
        persistedTickets[1].IsLocked.Should().BeFalse();

        var persistedShift = await context.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id);
        persistedShift.CertificateHash.Should().BeNull();
    }

    [Fact(DisplayName = "11. UT-DEF-001 (TH2): Sau khi Khảo thí gọi SuspendExamTicket (AUDITED, 0đ), PublishGrades thành công và công bố toàn ca")]
    public async Task Handle_Should_Publish_After_Violation_Locked_Ticket_Is_Suspended_By_ExamOfficer()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true);

        var violatingTicket = tickets[1];
        violatingTicket.Status = ExamTicketStatus.Locked;
        violatingTicket.IsLocked = false;
        violatingTicket.Submissions.First().GradingStatus = "ai_graded";
        violatingTicket.Submissions.First().AiScore = 8.0m;
        violatingTicket.Submissions.First().FinalScore = null;
        await context.SaveChangesAsync();

        var suspendHandler = new SuspendExamTicketCommandHandler(context, new DuringShift(shift));
        var suspendResult = await suspendHandler.Handle(
            new SuspendExamTicketCommand(
                officer.Id,
                violatingTicket.Id,
                "Vi phạm rời cửa sổ Kiosk quá 3 lần trong ca thi chính thức.",
                BlurViolationCount: 4),
            CancellationToken.None);

        suspendResult.IsSuccess.Should().BeTrue(because: suspendResult.Error);
        suspendResult.Value.Status.Should().Be(ExamTicketStatus.Audited);
        suspendResult.Value.IsSuspended.Should().BeTrue();

        var examiner = new User
        {
            Id = Guid.NewGuid(),
            Email = "examiner.utdef001@fpt.edu.vn",
            FullName = "Giám khảo chốt điểm",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(examiner);
        shift.ExaminerUserId = examiner.Id;
        await context.SaveChangesAsync();

        var finalizeResult = await new FinalizeShiftGradingCommandHandler(context).Handle(
            new FinalizeShiftGradingCommand(examiner.Id, shift.Id),
            CancellationToken.None);
        finalizeResult.IsSuccess.Should().BeTrue(because: finalizeResult.Error);

        var publishHandler = new PublishGradesCommandHandler(context);
        var publishResult = await publishHandler.Handle(
            new PublishGradesCommand(shift.Id, officer.Id),
            CancellationToken.None);

        publishResult.IsSuccess.Should().BeTrue(because: publishResult.Error);
        publishResult.Value.TotalPublished.Should().Be(2);

        var persistedTickets = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
            .Where(t => t.ShiftId == shift.Id)
            .OrderBy(t => t.SeatNumber)
            .ToListAsync();

        persistedTickets.Should().OnlyContain(t => t.Status == ExamTicketStatus.Published && t.IsLocked);
        persistedTickets[1].LecturerAudit.Should().NotBeNull();
        persistedTickets[1].LecturerAudit!.AuditedScore.Should().Be(0.00m);
        persistedTickets[1].LecturerAudit!.OverrideReason.Should().Contain("[SUSPENDED - Blur=4]");
        persistedTickets[1].LecturerAudit!.IsLocked.Should().BeTrue();
        persistedTickets[1].Submissions.Should().OnlyContain(s => s.FinalScore == 0.00m && s.IsSuspicious);
    }

    [Fact(DisplayName = "12. P0-02 Guard: Vé khóa điểm tay hợp lệ (Status=LOCKED, IsLocked=true) vẫn được PublishGrades nâng lên PUBLISHED")]
    public async Task Handle_Should_Allow_Manually_Locked_Ticket_With_IsLocked_True()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true, finalized: true);

        var manuallyLockedTicket = tickets[1];
        manuallyLockedTicket.Status = ExamTicketStatus.Locked;
        manuallyLockedTicket.IsLocked = true;
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);
        var result = await handler.Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue(because: result.Error);
        result.Value.TotalPublished.Should().Be(2);

        var persistedTickets = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id)
            .ToListAsync();
        persistedTickets.Should().OnlyContain(t =>
            t.Status == ExamTicketStatus.Published
            && t.IsLocked
            && t.GradesPublishedAt == result.Value.PublishedAt);

        var persistedShift = await context.RealExamSessionShifts.AsNoTracking().SingleAsync(s => s.Id == shift.Id);
        persistedShift.CertificateHash.Should().NotBeNullOrWhiteSpace();
        persistedShift.CertificateHash!.Length.Should().Be(64);
    }

    [Fact(DisplayName = "13. UT-DEF-001 (Edge): Chặn công bố điểm khi vé LOCKED (IsLocked=false) dù đã có LecturerAudit trước đó")]
    public async Task Handle_Should_Block_Violation_Locked_Ticket_Even_When_Unsealed_LecturerAudit_Exists()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true);

        var violatingTicket = tickets[1];
        violatingTicket.Status = ExamTicketStatus.Locked;
        violatingTicket.IsLocked = false;
        var audit = new LecturerAudit
        {
            Id = Guid.NewGuid(),
            TicketId = violatingTicket.Id,
            LecturerId = officer.Id,
            OriginalAiScore = 7.0m,
            AuditedScore = 7.5m,
            OverrideReason = "Bản hậu kiểm cũ trước khi vé bị khóa vi phạm.",
            IsLocked = false
        };
        context.LecturerAudits.Add(audit);
        violatingTicket.LecturerAudit = audit;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);
    }

    [Fact(DisplayName = "14. P0-02 Negative Guard: Vé LOCKED (IsLocked=true) nhưng thiếu điểm hoàn chỉnh vẫn bị PublishGrades chặn")]
    public async Task Handle_Should_Block_Manually_Locked_Ticket_When_Submission_Is_Incomplete()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: false);

        var incompleteLockedTicket = tickets[1];
        incompleteLockedTicket.Status = ExamTicketStatus.Locked;
        incompleteLockedTicket.IsLocked = true;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);
    }

    [Fact(DisplayName = "15. UT-DEF-001 Bypass Guard: LockExamTicket chặn khóa tay vé vi phạm Kiosk (Status=LOCKED, IsLocked=false) để không vô hiệu hóa SuspendExamTicket")]
    public async Task LockExamTicket_Should_Reject_Violation_Locked_Ticket_And_Keep_SuspendExamTicket_Available()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true);

        var examiner = new User
        {
            Id = Guid.NewGuid(),
            Email = "examiner.guard@fpt.edu.vn",
            FullName = "Giám khảo ca thi",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(examiner);
        shift.ExaminerUserId = examiner.Id;

        var violatingTicket = tickets[1];
        violatingTicket.Status = ExamTicketStatus.Locked;
        violatingTicket.IsLocked = false;
        violatingTicket.Submissions.First().GradingStatus = "ai_graded";
        violatingTicket.Submissions.First().AiScore = 8.0m;
        violatingTicket.Submissions.First().FinalScore = null;
        await context.SaveChangesAsync();

        var lockResult = await new LockExamTicketCommandHandler(context)
            .Handle(new LockExamTicketCommand(examiner.Id, violatingTicket.Id), CancellationToken.None);

        lockResult.IsSuccess.Should().BeFalse();
        lockResult.Error.Should().StartWith("CONFLICT:");

        var reloaded = await context.StudentExamTickets.AsNoTracking().SingleAsync(t => t.Id == violatingTicket.Id);
        reloaded.Status.Should().Be(ExamTicketStatus.Locked);
        reloaded.IsLocked.Should().BeFalse();

        // Phòng Khảo thí vẫn đình chỉ 0đ được bình thường
        var suspendResult = await new SuspendExamTicketCommandHandler(context, new DuringShift(shift)).Handle(
            new SuspendExamTicketCommand(officer.Id, violatingTicket.Id, "Xác nhận vi phạm quy chế rời cửa sổ phòng thi.", 4),
            CancellationToken.None);
        suspendResult.IsSuccess.Should().BeTrue(because: suspendResult.Error);
        suspendResult.Value.Status.Should().Be(ExamTicketStatus.Audited);
    }

    [Fact(DisplayName = "16. Ca thi chưa kết thúc thì báo lỗi và không thay đổi vé thi")]
    public async Task Handle_Should_Fail_Without_Mutation_When_Shift_Has_Not_Ended()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);
        shift.Status = "in_progress";
        shift.EndTime = DateTime.UtcNow.AddMinutes(30);
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.ShiftNotEnded);
        tickets[0].IsLocked.Should().BeFalse();
        tickets[0].Status.Should().Be(ExamTicketStatus.Audited);
        tickets[0].GradesPublishedAt.Should().BeNull();
        shift.Status.Should().Be("in_progress");
        shift.CertificateHash.Should().BeNull();
    }

    [Fact(DisplayName = "17. LecturerAudit thiếu lý do override thì chưa đủ điều kiện công bố")]
    public async Task Handle_Should_Fail_When_LecturerAudit_Has_No_OverrideReason()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: false);
        var auditor = new User { Email = "auditor.no-reason@test", FullName = "Auditor", Role = UserRole.Lecturer, IsActive = true };
        var audit = new LecturerAudit
        {
            TicketId = tickets[0].Id,
            LecturerId = auditor.Id,
            OriginalAiScore = 0m,
            AuditedScore = 8m,
            OverrideReason = "   "
        };
        context.Users.Add(auditor);
        context.LecturerAudits.Add(audit);
        tickets[0].LecturerAudit = audit;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);
        tickets[0].IsLocked.Should().BeFalse();
        audit.IsLocked.Should().BeFalse();
    }

    [Fact(DisplayName = "18. AI score hợp lệ được đồng bộ sang FinalScore khi công bố")]
    public async Task Handle_Should_Copy_AiScore_To_FinalScore_When_Publishing()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);
        var ticket = tickets[0];
        var submission = ticket.Submissions.Single();
        ticket.Status = ExamTicketStatus.Locked;
        ticket.IsLocked = true;
        shift.GradingFinalizedAt = DateTime.UtcNow;
        submission.GradingStatus = "ai_graded";
        submission.AiScore = 8.5m;
        submission.FinalScore = null;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        submission.FinalScore.Should().Be(8.5m);
        ticket.IsLocked.Should().BeTrue();
        ticket.Status.Should().Be(ExamTicketStatus.Published);
    }

    [Theory(DisplayName = "19. Điểm ngoài khoảng 0-10 không được công bố")]
    [InlineData(-0.01)]
    [InlineData(10.01)]
    public async Task Handle_Should_Fail_When_Score_Is_Outside_Valid_Range(double invalidScore)
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);
        var submission = tickets[0].Submissions.Single();
        submission.AiScore = (decimal)invalidScore;
        submission.FinalScore = (decimal)invalidScore;
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);
        tickets[0].IsLocked.Should().BeFalse();
    }

    [Theory(DisplayName = "20. Grading job chưa completed thì chưa được công bố")]
    [InlineData("pending")]
    [InlineData("failed")]
    public async Task Handle_Should_Fail_When_GradingJob_Is_Not_Completed(string jobStatus)
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true);
        var submission = tickets[0].Submissions.Single();
        var job = new GradingJob { SubmissionId = submission.Id, Status = jobStatus, Submission = submission };
        submission.GradingJob = job;
        context.GradingJobs.Add(job);
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.IncompleteGrades);
        tickets[0].IsLocked.Should().BeFalse();
    }

    [Fact(DisplayName = "21. HARD GATE: Chặn PublishGrades khi vé đang ở AI_GRADED (IsLocked=false) chưa được Giám khảo chốt điểm")]
    public async Task Handle_Should_Block_When_Tickets_Are_AiGraded_And_Not_Finalized()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true, finalized: false);
        foreach (var ticket in tickets)
        {
            ticket.Status = ExamTicketStatus.AiGraded;
            ticket.IsLocked = false;
            ticket.Submissions.First().GradingStatus = "ai_graded";
        }
        await context.SaveChangesAsync();

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.GradingNotFinalized);
        tickets.Should().OnlyContain(t => !t.IsLocked && t.Status == ExamTicketStatus.AiGraded && t.GradesPublishedAt == null);
    }

    [Fact(DisplayName = "22. HARD GATE: Chặn PublishGrades khi vé đang ở AUDITED (IsLocked=false) chưa được Giám khảo chốt điểm")]
    public async Task Handle_Should_Block_When_Tickets_Are_Audited_And_Not_Finalized()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true, finalized: false);

        var result = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(PublishGradesErrors.GradingNotFinalized);
        tickets.Should().OnlyContain(t => !t.IsLocked && t.Status == ExamTicketStatus.Audited && t.GradesPublishedAt == null);
    }

    [Fact]
    public async Task ConfirmingTheOnlyTicket_RequiresExplicitShiftHandoff_BeforePublication()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 1);
        var examiner = new User
        {
            Email = "examiner.handoff@example.test", FullName = "Examiner", Role = UserRole.Lecturer, IsActive = true
        };
        context.Users.Add(examiner);
        shift.ExaminerUserId = examiner.Id;
        await context.SaveChangesAsync();

        var locked = await new LockExamTicketCommandHandler(context)
            .Handle(new LockExamTicketCommand(examiner.Id, tickets.Single().Id), default);
        locked.IsSuccess.Should().BeTrue(locked.Error);
        tickets.Single().IsLocked.Should().BeTrue();
        shift.GradingFinalizedAt.Should().BeNull();

        var publish = new PublishGradesCommandHandler(context);
        var command = new PublishGradesCommand(shift.Id, officer.Id);
        (await publish.Handle(command, default)).Error.Should().Be(PublishGradesErrors.GradingNotFinalized);
        tickets.Single().GradesPublishedAt.Should().BeNull();

        var finalize = new FinalizeShiftGradingCommandHandler(context);
        var handoff = new FinalizeShiftGradingCommand(examiner.Id, shift.Id);
        var first = await finalize.Handle(handoff, default);
        first.IsSuccess.Should().BeTrue(first.Error);
        first.Value.FinalizedCount.Should().Be(0);
        shift.GradingFinalizedAt.Should().NotBeNull();
        var repeat = await finalize.Handle(handoff, default);
        repeat.Value.FinalizedAt.Should().Be(first.Value.FinalizedAt);
        context.AuditLogs.Count(x => x.EntityId == shift.Id && x.Action == "SHIFT_GRADING_FINALIZED").Should().Be(1);
        (await publish.Handle(command, default)).IsSuccess.Should().BeTrue();
    }

    [Fact(DisplayName = "23. HARD GATE: PublishGrades thành công ngay sau khi Giám khảo gọi FinalizeShiftGradingCommandHandler")]
    public async Task Handle_Should_Succeed_Immediately_After_Examiner_Finalizes_Shift_Grading()
    {
        using var context = CreateDbContext();
        var (officer, shift, tickets) = await SeedShiftDataAsync(context, ticketCount: 2, allScored: true, finalized: false);

        var examiner = new User
        {
            Id = Guid.NewGuid(),
            Email = "examiner.finalize.gate@fpt.edu.vn",
            FullName = "Giám khảo ca thi",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(examiner);
        shift.ExaminerUserId = examiner.Id;
        await context.SaveChangesAsync();

        // Trước khi chốt điểm -> bị chặn GradingNotFinalized
        var prePublish = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);
        prePublish.IsSuccess.Should().BeFalse();
        prePublish.Error.Should().Be(PublishGradesErrors.GradingNotFinalized);

        // Giám khảo chốt điểm toàn ca
        var finalize = await new FinalizeShiftGradingCommandHandler(context)
            .Handle(new FinalizeShiftGradingCommand(examiner.Id, shift.Id), CancellationToken.None);
        finalize.IsSuccess.Should().BeTrue(finalize.Error);
        finalize.Value.FinalizedCount.Should().Be(2);
        finalize.Value.TotalTickets.Should().Be(2);

        // Khảo thí công bố điểm thành công ngay sau đó
        var publish = await new PublishGradesCommandHandler(context)
            .Handle(new PublishGradesCommand(shift.Id, officer.Id), CancellationToken.None);
        publish.IsSuccess.Should().BeTrue(publish.Error);
        publish.Value.TotalPublished.Should().Be(2);
        tickets.Should().OnlyContain(t => t.Status == ExamTicketStatus.Published && t.IsLocked && t.GradesPublishedAt != null);
    }

    [Fact(DisplayName = "24. KT-07: Chặn công bố sớm từng phòng khi còn phòng khác chưa kết thúc, cho phép khi ConfirmEarlyPartialPublish = true")]
    public async Task Handle_Should_Require_ConfirmEarlyPartialPublish_When_Another_Shift_Has_Not_Ended()
    {
        using var context = CreateDbContext();
        var (officer, shift1, tickets) = await SeedShiftDataAsync(context, ticketCount: 1, allScored: true, finalized: true);

        var otherActiveShift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = shift1.SessionId,
            ShiftName = "Ca 2 - Chiều",
            RoomLab = "Lab 302",
            StartTime = DateTime.UtcNow.AddMinutes(-15),
            EndTime = DateTime.UtcNow.AddHours(1),
            IsExamPublished = true,
            Status = "in_progress"
        };
        context.RealExamSessionShifts.Add(otherActiveShift);
        await context.SaveChangesAsync();

        var handler = new PublishGradesCommandHandler(context);

        // Without confirmation -> 409 CONFLICT: EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED
        var blocked = await handler.Handle(new PublishGradesCommand(shift1.Id, officer.Id), CancellationToken.None);
        blocked.IsSuccess.Should().BeFalse();
        blocked.Error.Should().Contain("EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED");
        tickets.Single().Status.Should().Be(ExamTicketStatus.Locked);
        tickets.Single().GradesPublishedAt.Should().BeNull();

        // With confirmation -> succeeds & sends student notification
        var confirmed = await handler.Handle(
            new PublishGradesCommand(shift1.Id, officer.Id, ConfirmEarlyPartialPublish: true),
            CancellationToken.None);
        confirmed.IsSuccess.Should().BeTrue(confirmed.Error);
        tickets.Single().Status.Should().Be(ExamTicketStatus.Published);
        tickets.Single().GradesPublishedAt.Should().NotBeNull();
        (await context.Notifications.CountAsync(n =>
            n.UserId == tickets.Single().StudentId
            && n.Type == "OFFICIAL_GRADES_PUBLISHED")).Should().Be(1);
    }
}
