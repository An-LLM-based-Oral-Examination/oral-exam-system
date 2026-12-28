using System;
using System.Collections.Generic;
using System.Linq;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Infrastructure.Persistence.Interceptors;
using OralExamination.Application.Features.Appeals;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Appeals.Handlers;

public class CreateAppealCommandHandlerTests
{
    private sealed class FixedClock(DateTime now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(now);
    }

    [Theory]
    [InlineData(-1, true)]
    [InlineData(0, false)]
    [InlineData(1, false)]
    public async Task Task03_DeadlineBoundary_IsEnforcedBeforeWriting(long offsetTicks, bool succeeds)
    {
        using var context = CreateDbContext();
        var (student, _, ticket, _) = await SeedDataAsync(context);
        var publication = new DateTime(2026, 11, 14, 0, 0, 0, DateTimeKind.Utc);
        ticket.GradesPublishedAt = publication;
        await context.SaveChangesAsync();
        var handler = new CreateAppealCommandHandler(context, clock: new FixedClock(publication.AddHours(72).AddTicks(offsetTicks)));
        var result = await handler.Handle(new CreateAppealCommand(student.Id, ticket.Id, null, "Đề nghị xem lại điểm."), CancellationToken.None);
        result.IsSuccess.Should().Be(succeeds);
        (await context.AppealRequests.CountAsync()).Should().Be(succeeds ? 1 : 0);
    }

    [Fact]
    public async Task Task03_AcknowledgedTicket_CannotCreateAppeal()
    {
        using var context = CreateDbContext();
        var (student, _, ticket, _) = await SeedDataAsync(context);
        ticket.StudentAcknowledgementStatus = "ACKNOWLEDGED";
        await context.SaveChangesAsync();
        var result = await new CreateAppealCommandHandler(context).Handle(new CreateAppealCommand(student.Id, ticket.Id, null, "Đề nghị xem lại điểm."), CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        (await context.AppealRequests.CountAsync()).Should().Be(0);
    }

    [Theory]
    [InlineData(AppealStatus.Pending)]
    [InlineData(AppealStatus.InReview)]
    public async Task Task03_OpenAppeal_PreventsAcknowledgement(string status)
    {
        using var context = CreateDbContext();
        var (student, deptHead, ticket, _) = await SeedDataAsync(context);
        context.AppealRequests.Add(new AppealRequest { TicketId = ticket.Id, StudentId = student.Id, SessionId = ticket.Shift.SessionId, AssignedTo = deptHead.Id, Reason = "Đang phúc khảo", Status = status });
        await context.SaveChangesAsync();
        var result = await new OralExamination.Application.Features.Student.Commands.AcknowledgeOfficialGrade.AcknowledgeOfficialGradeCommandHandler(context)
            .Handle(new(ticket.Id, student.Id), CancellationToken.None);
        result.IsSuccess.Should().BeFalse();
        ticket.StudentAcknowledgementStatus.Should().Be("PENDING");
    }

    private OralExamDbContext CreateDbContext(string? databaseName = null, bool enforceLocks = false)
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName ?? Guid.NewGuid().ToString());
        if (enforceLocks)
            options.AddInterceptors(new OneWayLockInterceptor());

        return new OralExamDbContext(options.Options);
    }

    private async Task<(User Student, User DeptHead, StudentExamTicket Ticket, ExamQuestionSubmission Submission)> SeedDataAsync(OralExamDbContext context)
    {
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.test@fpt.edu.vn",
            FullName = "Nguyễn Văn Sinh Viên",
            StudentCode = "SE170123",
            Role = UserRole.Student,
            IsActive = true
        };

        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "depthead.test@fpt.edu.vn",
            FullName = "TS. Trưởng Bộ Môn KTPM",
            Role = UserRole.DepartmentHead,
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
            HasFollowUp = true,
            IsActive = true
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric PRN231 Barem 10.0",
            TotalMaxScore = 10.00m,
            IsActive = true
        };

        var question = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = rubric.Id,
            Title = "Câu hỏi kiến trúc Clean Architecture",
            Content = "Phân tích 4 tầng trong Clean Architecture .NET 8.",
            Difficulty = "hard",
            BloomLevel = BloomLevel.Analyze,
            IsActive = true
        };

        var session = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            ExamStructureId = Guid.NewGuid(),
            Title = "Ca thi Vấn đáp Chính thức PRN231",
            ExamDate = new DateOnly(2026, 10, 10),
            Status = "grading"
        };

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            ShiftName = "Ca 1 - Sáng",
            RoomLab = "Lab 301",
            StartTime = DateTime.UtcNow.AddHours(-2),
            EndTime = DateTime.UtcNow.AddHours(-1),
            Status = "completed"
        };

        var ticket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            SeatNumber = 12,
            IpAddress = "192.168.1.102",
            Status = ExamTicketStatus.Published,
            GradesPublishedAt = DateTime.UtcNow,
            IsLocked = false
        };

        var submission = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = question.Id,
            TranscriptWhisper = "Clean Architecture gồm 4 tầng Domain, Application, Infrastructure và API.",
            AiScore = 6.50m,
            FinalScore = 6.50m,
            GradingStatus = "audited"
        };

        var examinationOfficer = new User
        {
            Id = Guid.NewGuid(),
            Email = "examofficer.test@fpt.edu.vn",
            FullName = "Cán Bộ Khảo Thí",
            Role = UserRole.ExaminationOfficer,
            IsActive = true
        };

        context.Users.AddRange(student, deptHead, examinationOfficer);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Rubrics.Add(rubric);
        context.ExamQuestions.Add(question);
        context.OfficialExamSessions.Add(session);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(ticket);
        context.ExamQuestionSubmissions.Add(submission);

        await context.SaveChangesAsync();

        return (student, deptHead, ticket, submission);
    }

    [Fact(DisplayName = "1. Handle nộp đơn phúc khảo thành công và giữ AssignedTo = null ở bước 1 (chưa gán trước cho Officer/TBM)")]
    public async Task Handle_Should_Create_Appeal_And_Leave_AssignedTo_Null()
    {
        using var context = CreateDbContext();
        var (student, deptHead, ticket, submission) = await SeedDataAsync(context);

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: submission.Id,
            Reason: "Em đã phân tích đầy đủ 4 tầng Clean Architecture nhưng chỉ được 6.5 điểm, kính mong thầy cô chấm phúc khảo."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.TicketId.Should().Be(ticket.Id);
        result.Value.StudentId.Should().Be(student.Id);
        result.Value.Status.Should().Be(AppealStatus.Pending);
        result.Value.AssignedTo.Should().BeNull();
        result.Value.AssignedToName.Should().BeNull();
        result.Value.OriginalScore.Should().Be(6.50m);

        var savedAppeal = await context.AppealRequests.FirstOrDefaultAsync(a => a.Id == result.Value.Id);
        savedAppeal.Should().NotBeNull();
        savedAppeal!.Status.Should().Be(AppealStatus.Pending);
        savedAppeal.AssignedTo.Should().BeNull();

        var notified = await context.Notifications.AnyAsync(n => n.UserId == deptHead.Id && n.RelatedEntityId == savedAppeal.Id);
        notified.Should().BeTrue();
    }

    [Fact(DisplayName = "2. Handle trả về Failure khi vé thi không tồn tại")]
    public async Task Handle_Should_Fail_When_Ticket_Not_Found()
    {
        using var context = CreateDbContext();
        var (student, _, _, _) = await SeedDataAsync(context);

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: Guid.NewGuid(),
            SubmissionId: null,
            Reason: "Đơn phúc khảo với mã vé thi không tồn tại."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Vé thi không tồn tại");
    }

    [Fact(DisplayName = "3. Handle trả về Failure khi sinh viên không sở hữu vé thi này")]
    public async Task Handle_Should_Fail_When_Student_Does_Not_Own_Ticket()
    {
        using var context = CreateDbContext();
        var (_, _, ticket, _) = await SeedDataAsync(context);

        var otherStudent = new User
        {
            Id = Guid.NewGuid(),
            Email = "other@fpt.edu.vn",
            FullName = "Sinh Viên Khác",
            Role = UserRole.Student,
            IsActive = true
        };
        context.Users.Add(otherStudent);
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: otherStudent.Id,
            TicketId: ticket.Id,
            SubmissionId: null,
            Reason: "Cố tình nộp đơn phúc khảo cho vé thi của bạn khác."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Sinh viên không sở hữu vé thi này");
    }

    [Fact(DisplayName = "4. Handle trả về Failure khi đã có đơn phúc khảo đang PENDING")]
    public async Task Handle_Should_Fail_When_Pending_Appeal_Already_Exists()
    {
        using var context = CreateDbContext();
        var (student, deptHead, ticket, submission) = await SeedDataAsync(context);

        var existingAppeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = Guid.NewGuid(),
            SubmissionId = submission.Id,
            Reason = "Đơn phúc khảo lần 1",
            Status = AppealStatus.Pending,
            AssignedTo = deptHead.Id
        };
        context.AppealRequests.Add(existingAppeal);
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: submission.Id,
            Reason: "Nộp lại đơn phúc khảo lần 2 trong khi đơn 1 đang chờ duyệt."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("đã tồn tại và đang chờ xử lý");
    }

    [Fact(DisplayName = "4b. Handle trả về Failure khi đã có đơn phúc khảo đang IN_REVIEW")]
    public async Task Handle_Should_Fail_When_InReview_Appeal_Already_Exists()
    {
        using var context = CreateDbContext();
        var (student, deptHead, ticket, submission) = await SeedDataAsync(context);

        var existingAppeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = student.Id,
            SessionId = Guid.NewGuid(),
            SubmissionId = submission.Id,
            Reason = "Đơn phúc khảo lần 1 đang được thẩm định",
            Status = AppealStatus.InReview,
            AssignedTo = deptHead.Id
        };
        context.AppealRequests.Add(existingAppeal);
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: submission.Id,
            Reason: "Nộp lại đơn phúc khảo lần 2 trong khi đơn 1 đang ở trạng thái IN_REVIEW."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("đã tồn tại và đang chờ xử lý");
    }

    [Fact(DisplayName = "5. Handle vẫn nộp đơn thành công với AssignedTo = null ngay cả khi hệ thống chưa có Trưởng Bộ Môn hay Khảo thí")]
    public async Task Handle_Should_Succeed_With_Null_AssignedTo_When_No_DepartmentHead_Or_Officer()
    {
        using var context = CreateDbContext();
        var (student, deptHead, ticket, _) = await SeedDataAsync(context);

        // Đổi role deptHead thành lecturer để không có Officer hay DeptHead nào
        deptHead.Role = UserRole.Lecturer;
        var examinationOfficer = await context.Users.SingleAsync(user => user.Role == UserRole.ExaminationOfficer);

        var admin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin.test@fpt.edu.vn",
            FullName = "Quản Trị Viên Hệ Thống",
            Role = UserRole.Admin,
            IsActive = true
        };
        context.Users.Add(admin);
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: null,
            Reason: "Kính mong phúc khảo tổng thể điểm bài thi vấn đáp."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.AssignedTo.Should().BeNull();
        result.Value.AssignedToName.Should().BeNull();
    }

    [Theory(DisplayName = "6. Handle trả về Failure khi vé thi chưa ở trạng thái PUBLISHED hoặc LOCKED")]
    [InlineData("SCHEDULED")]
    [InlineData("IN_PROGRESS")]
    [InlineData("SUBMITTED")]
    [InlineData("AI_GRADED")]
    [InlineData("AUDITED")]
    public async Task Handle_Should_Fail_When_Ticket_Status_Is_Not_Published_Or_Locked(string unreleasedStatus)
    {
        using var context = CreateDbContext();
        var (student, _, ticket, submission) = await SeedDataAsync(context);

        ticket.Status = unreleasedStatus;
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: submission.Id,
            Reason: "Nộp đơn phúc khảo khi ca thi chưa được công bố điểm chính thức."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:").And.Contain("đã được công bố chính thức");
    }

    [Fact(DisplayName = "7. Handle nộp đơn phúc khảo thành công khi vé thi ở trạng thái LOCKED")]
    public async Task Handle_Should_Succeed_When_Ticket_Status_Is_Locked()
    {
        using var context = CreateDbContext();
        var (student, _, ticket, submission) = await SeedDataAsync(context);

        ticket.Status = ExamTicketStatus.Locked;
        ticket.IsLocked = true;
        await context.SaveChangesAsync();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(
            StudentId: student.Id,
            TicketId: ticket.Id,
            SubmissionId: submission.Id,
            Reason: "Nộp đơn phúc khảo sau khi điểm thi đã bị khóa một chiều (LOCKED)."
        );

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.TicketId.Should().Be(ticket.Id);
    }

    [Fact(DisplayName = "8. Chặn mở thêm đơn phúc khảo chéo phạm vi (toàn vé <-> từng câu) khi đã có đơn đang mở")]
    public async Task Handle_Should_Block_CrossScope_OpenAppeal_Between_WholeTicket_And_PerSubmission()
    {
        // Case A: Đã có đơn toàn vé (SubmissionId = null) đang mở -> chặn tạo thêm đơn theo từng câu
        using (var contextA = CreateDbContext())
        {
            var (student, _, ticket, submission) = await SeedDataAsync(contextA);
            contextA.AppealRequests.Add(new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = ticket.Shift.SessionId,
                SubmissionId = null,
                Reason = "Đơn toàn vé đang chờ Khảo thí phân công.",
                Status = AppealStatus.SubmittedToExamOffice
            });
            await contextA.SaveChangesAsync();

            var resultA = await new CreateAppealCommandHandler(contextA).Handle(
                new CreateAppealCommand(student.Id, ticket.Id, submission.Id, "Cố tạo thêm đơn đích danh câu hỏi."),
                CancellationToken.None);

            resultA.IsSuccess.Should().BeFalse();
            resultA.Error.Should().StartWith("CONFLICT:");
            resultA.Error.Should().Contain("đã tồn tại và đang chờ xử lý");
        }

        // Case B: Đã có đơn theo câu (SubmissionId != null) đang AssignedToLecturer -> chặn tạo thêm đơn toàn vé
        using (var contextB = CreateDbContext())
        {
            var (student, _, ticket, submission) = await SeedDataAsync(contextB);
            contextB.AppealRequests.Add(new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = ticket.Shift.SessionId,
                SubmissionId = submission.Id,
                Reason = "Đơn theo câu đang được GV độc lập chấm lại.",
                Status = AppealStatus.AssignedToLecturer,
                AssignedTo = Guid.NewGuid()
            });
            await contextB.SaveChangesAsync();

            var resultB = await new CreateAppealCommandHandler(contextB).Handle(
                new CreateAppealCommand(student.Id, ticket.Id, null, "Cố tạo thêm đơn toàn vé khi đơn câu hỏi đang mở."),
                CancellationToken.None);

            resultB.IsSuccess.Should().BeFalse();
            resultB.Error.Should().StartWith("CONFLICT:");
            resultB.Error.Should().Contain("đã tồn tại và đang chờ xử lý");
        }
    }

    [Fact(DisplayName = "9. Chặn nộp lặp lại cùng phạm vi sau khi đã REJECTED/APPROVED và chặn chéo phạm vi sau APPROVED")]
    public async Task Handle_Should_Block_ReAppeal_After_Resolved_And_CrossScope_After_Approved()
    {
        // Case A: Đơn câu 1 đã REJECTED -> chặn nộp lại câu 1, nhưng vẫn cho phép nộp cho câu 2 khác phạm vi
        using (var contextA = CreateDbContext())
        {
            var (student, _, ticket, sub1) = await SeedDataAsync(contextA);
            var sub2 = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = sub1.ExamQuestionId,
                TranscriptWhisper = "Câu trả lời số 2 đầy đủ.",
                AiScore = 5.50m,
                FinalScore = 5.50m,
                GradingStatus = "ai_graded"
            };
            contextA.ExamQuestionSubmissions.Add(sub2);
            contextA.AppealRequests.Add(new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = ticket.Shift.SessionId,
                SubmissionId = sub1.Id,
                Reason = "Đơn câu 1 trước đó đã bị từ chối.",
                Status = AppealStatus.Rejected
            });
            await contextA.SaveChangesAsync();

            var handler = new CreateAppealCommandHandler(contextA);
            var retrySame = await handler.Handle(
                new CreateAppealCommand(student.Id, ticket.Id, sub1.Id, "Nộp lặp lại câu 1 sau khi bị từ chối."),
                CancellationToken.None);
            retrySame.IsSuccess.Should().BeFalse();
            retrySame.Error.Should().StartWith("CONFLICT:");

            var appealSub2 = await handler.Handle(
                new CreateAppealCommand(student.Id, ticket.Id, sub2.Id, "Nộp phúc khảo hợp lệ cho câu 2."),
                CancellationToken.None);
            appealSub2.IsSuccess.Should().BeTrue(appealSub2.Error);
            appealSub2.Value.SubmissionId.Should().Be(sub2.Id);
        }

        // Case B: Đơn toàn vé đã APPROVED -> chặn tạo thêm đơn đích danh câu hỏi
        using (var contextB = CreateDbContext())
        {
            var (student, _, ticket, submission) = await SeedDataAsync(contextB);
            contextB.AppealRequests.Add(new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = ticket.Shift.SessionId,
                SubmissionId = null,
                Reason = "Đơn toàn vé đã được phê duyệt.",
                Status = AppealStatus.Approved
            });
            await contextB.SaveChangesAsync();

            var crossRes = await new CreateAppealCommandHandler(contextB).Handle(
                new CreateAppealCommand(student.Id, ticket.Id, submission.Id, "Thử nộp thêm đơn câu lẻ sau khi đơn toàn vé đã duyệt."),
                CancellationToken.None);
            crossRes.IsSuccess.Should().BeFalse();
            crossRes.Error.Should().StartWith("CONFLICT:");
        }

        // Case C: Đơn theo câu đã APPROVED -> chặn tạo thêm đơn toàn vé
        using (var contextC = CreateDbContext())
        {
            var (student, _, ticket, submission) = await SeedDataAsync(contextC);
            contextC.AppealRequests.Add(new AppealRequest
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                StudentId = student.Id,
                SessionId = ticket.Shift.SessionId,
                SubmissionId = submission.Id,
                Reason = "Đơn theo câu đã được phê duyệt.",
                Status = AppealStatus.Approved
            });
            await contextC.SaveChangesAsync();

            var crossRes = await new CreateAppealCommandHandler(contextC).Handle(
                new CreateAppealCommand(student.Id, ticket.Id, null, "Thử nộp thêm đơn toàn vé sau khi đơn theo câu đã duyệt."),
                CancellationToken.None);
            crossRes.IsSuccess.Should().BeFalse();
            crossRes.Error.Should().StartWith("CONFLICT:");
        }
    }

    [Fact(DisplayName = "10. Chặn nộp đơn phúc khảo trỏ trực tiếp vào câu hỏi phụ (IsFollowUp == true)")]
    public async Task Handle_Should_Reject_Appeal_Targeting_FollowUpSubmission()
    {
        using var context = CreateDbContext();
        var (student, _, ticket, submission) = await SeedDataAsync(context);

        var followUp = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = submission.ExamQuestionId,
            IsFollowUp = true,
            ParentSubmissionId = submission.Id,
            FollowUpIndex = 1,
            FollowUpPrompt = "Hãy phân tích sâu hơn tầng Domain.",
            TranscriptWhisper = "Tầng Domain chứa Entities và Enums không phụ thuộc hạ tầng.",
            AiScore = 8.00m,
            FinalScore = 8.00m,
            GradingStatus = "ai_graded"
        };
        context.ExamQuestionSubmissions.Add(followUp);
        await context.SaveChangesAsync();

        var result = await new CreateAppealCommandHandler(context).Handle(
            new CreateAppealCommand(student.Id, ticket.Id, followUp.Id, "Thử phúc khảo trực tiếp câu hỏi phụ."),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("UNPROCESSABLE:");
    }

    [Fact(DisplayName = "11. Ghi nhận OriginalScore theo điểm hiệu dụng đã gộp follow-up đồng bộ Student Portal")]
    public async Task Handle_Should_Record_EffectiveOriginalScore_IncludingFollowUpBonus()
    {
        using var context = CreateDbContext();
        var (student, _, ticket, submission) = await SeedDataAsync(context);

        submission.GradingStatus = "ai_graded";
        submission.AiScore = 6.00m;
        submission.FinalScore = 6.00m;

        var followUp = new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            ExamQuestionId = submission.ExamQuestionId,
            IsFollowUp = true,
            ParentSubmissionId = submission.Id,
            FollowUpIndex = 1,
            FollowUpPrompt = "Nêu quy tắc phụ thuộc của Clean Architecture.",
            TranscriptWhisper = "Mọi phụ thuộc hướng vào Domain ở tâm.",
            AiScore = 8.00m,
            FinalScore = 8.00m,
            GradingStatus = "ai_graded"
        };
        context.ExamQuestionSubmissions.Add(followUp);
        await context.SaveChangesAsync();

        var result = await new CreateAppealCommandHandler(context).Handle(
            new CreateAppealCommand(student.Id, ticket.Id, submission.Id, "Kính mong chấm lại câu hỏi chính kèm phần trả lời phụ."),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value.OriginalScore.Should().Be(8.00m, "OriginalScore của đơn theo câu phải phản ánh điểm hiệu dụng có cộng hưởng follow-up giống Student Portal");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AbsentOrEmptyPaper_AllowsOnlyWholeTicket(bool absent)
    {
        await using var context = CreateDbContext();
        var (student, _, ticket, sub) = await SeedDataAsync(context);
        sub.TranscriptWhisper = null;
        sub.FinalScore = sub.AiScore = 0;
        if (absent)
            context.LecturerAudits.Add(new LecturerAudit { TicketId = ticket.Id, LecturerId = student.Id, OverrideReason = "[ABSENT] Vắng thi" });
        await context.SaveChangesAsync();

        var result = await new GetOfficialExamGradeQueryHandler(context).Handle(new(ticket.Id, student.Id), default);
        result.Value!.InternalAppeal.WholeTicketOnly.Should().BeTrue();
        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(student.Id, ticket.Id, sub.Id, "Kiểm tra dữ liệu bài thi.");
        (await handler.Handle(command, default)).Error.Should().Contain("toàn bài");
        (await handler.Handle(command with { SubmissionId = null }, default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task DirectRegrade_PreservesAbsentMarkerWhenSavingNotes()
    {
        await using var context = CreateDbContext();
        var (student, lecturer, ticket, sub) = await SeedDataAsync(context);
        lecturer.Role = UserRole.Lecturer;
        AppealPaper.Assign(context, ticket, sub.ExamQuestionId);
        context.ExamQuestionSubmissions.Remove(sub);
        context.LecturerAudits.Add(new LecturerAudit
        {
            TicketId = ticket.Id, LecturerId = Guid.NewGuid(), OverrideReason = "[ABSENT] Vắng thi"
        });
        await context.SaveChangesAsync();

        var created = await new CreateAppealCommandHandler(context).Handle(
            new(student.Id, ticket.Id, null, "Đề nghị kiểm tra lại tình trạng dự thi."), default);
        created.IsSuccess.Should().BeTrue(created.Error);
        var appeal = await context.AppealRequests.SingleAsync();
        appeal.AssignedTo = lecturer.Id;
        appeal.Status = AppealStatus.AssignedToLecturer;
        await context.SaveChangesAsync();
        context.ChangeTracker.Clear();

        var result = await new RegradeAppealCommandHandler(context).Handle(
            new(appeal.Id, lecturer.Id, 0m, "Đã kiểm tra lại thông tin dự thi.", [new(sub.ExamQuestionId, null, 0m)]), default);
        result.IsSuccess.Should().BeTrue(result.Error);
        (await context.LecturerAudits.AsNoTracking().SingleAsync()).OverrideReason.Should().StartWith("[ABSENT]");
    }

    [Fact]
    public async Task DirectRegrade_ClearsAbsentMarkerWhenApprovingPositiveScore()
    {
        await using var context = CreateDbContext();
        var (student, lecturer, ticket, sub) = await SeedDataAsync(context);
        lecturer.Role = UserRole.Lecturer;
        AppealPaper.Assign(context, ticket, sub.ExamQuestionId);
        context.ExamQuestionSubmissions.Remove(sub);
        context.LecturerAudits.Add(new LecturerAudit
        {
            TicketId = ticket.Id,
            LecturerId = Guid.NewGuid(),
            OriginalAiScore = 0m,
            AuditedScore = 0m,
            OverrideReason = "[ABSENT] Vắng thi"
        });
        await context.SaveChangesAsync();

        var created = await new CreateAppealCommandHandler(context).Handle(
            new(student.Id, ticket.Id, null, "Em có dự thi nhưng bị đánh nhầm vắng thi."), default);
        created.IsSuccess.Should().BeTrue(created.Error);
        var appeal = await context.AppealRequests.SingleAsync();
        appeal.AssignedTo = lecturer.Id;
        appeal.Status = AppealStatus.AssignedToLecturer;
        await context.SaveChangesAsync();
        context.ChangeTracker.Clear();

        var result = await new RegradeAppealCommandHandler(context).Handle(
            new(appeal.Id, lecturer.Id, 0m, "Đã đối chiếu bằng chứng dự thi và chấm lại đạt 7.5 điểm.", [new(sub.ExamQuestionId, null, 7.5m)]), default);
        result.IsSuccess.Should().BeTrue(result.Error);

        context.ChangeTracker.Clear();
        var reloadedTicket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.LecturerAudit)
            .SingleAsync(t => t.Id == ticket.Id);
        reloadedTicket.LecturerAudit.Should().NotBeNull();
        reloadedTicket.LecturerAudit!.AuditedScore.Should().Be(7.5m);
        reloadedTicket.LecturerAudit.OverrideReason.Should().NotStartWith("[ABSENT]");
        reloadedTicket.LecturerAudit.OverrideReason.Should().Contain("[ĐÃ ĐIỀU CHỈNH VẮNG THI]");
        reloadedTicket.LecturerAudit.OverrideReason.Should().Contain("Vắng thi");
        reloadedTicket.LecturerAudit.OverrideReason.Should().Contain("Đã đối chiếu bằng chứng dự thi");
        AppealWindowPolicy.IsAbsentOrSuspended(reloadedTicket).Should().BeFalse();
        AppealWindowPolicy.WholeTicketOnly(reloadedTicket).Should().BeFalse();

        var grade = await new GetOfficialExamGradeQueryHandler(context).Handle(new(ticket.Id, student.Id), default);
        grade.IsSuccess.Should().BeTrue(grade.Error);
        grade.Value!.TotalScore.Should().Be(7.5m);
        grade.Value.InternalAppeal.WholeTicketOnly.Should().BeFalse();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MissingItem_AppealUsesAssignedScopeAndWeightedScoreWithoutCreatingASubmission(bool direct)
    {
        var dbName = Guid.NewGuid().ToString();
        await using var context = CreateDbContext(dbName);
        var (student, lecturer, ticket, sub) = await SeedDataAsync(context);
        lecturer.Role = UserRole.Lecturer;
        ticket.IsLocked = true;
        var officer = await context.Users.SingleAsync(u => u.Role == UserRole.ExaminationOfficer);
        var question = await context.ExamQuestions.SingleAsync();
        var item = new ExamQuestionItem { ExamQuestionId = question.Id, OrderIndex = 1, PromptText = "Ý một", InternalWeight = 1m };
        var missing = new ExamQuestionItem { ExamQuestionId = question.Id, OrderIndex = 2, PromptText = "Ý hai", InternalWeight = 3m };
        context.AddRange(item, missing);
        sub.QuestionItem = item;
        var session = await context.OfficialExamSessions.SingleAsync();
        var set = new ExamSet { SetCode = "APPEAL-TEST", CourseId = question.CourseId, StructureId = session.ExamStructureId!.Value };
        set.ExamSetQuestions.Add(new ExamSetQuestion { ExamQuestion = question });
        ticket.SessionSet = new OfficialExamSessionSet
        {
            ExamSet = set, SessionId = session.Id, SemesterId = session.SemesterId,
            StructureId = set.StructureId, CourseId = question.CourseId, HandedOverBy = officer.Id
        };
        context.Add(ticket.SessionSet);
        await context.SaveChangesAsync();
        context.ChangeTracker.Clear();

        var handler = new CreateAppealCommandHandler(context);
        var command = new CreateAppealCommand(student.Id, ticket.Id, null, "Kiểm tra câu trả lời bị thiếu.", question.Id, missing.Id);
        (await handler.Handle(command with { TargetItemId = Guid.NewGuid() }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(command with { TargetQuestionId = Guid.NewGuid() }, default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(command with { TargetItemId = item.Id }, default)).IsSuccess.Should().BeFalse();
        var created = await handler.Handle(command, default);
        created.IsSuccess.Should().BeTrue(created.Error);
        created.Value.TargetQuestionId.Should().Be(question.Id);
        created.Value.TargetItemId.Should().Be(missing.Id);
        created.Value.CourseCode.Should().Be("PRN231");
        created.Value.SemesterCode.Should().Be("FA26");
        var appeal = await context.AppealRequests.SingleAsync();
        appeal.TargetItemId.Should().Be(missing.Id);
        appeal.SubmissionId.Should().BeNull();
        var evidence = await new GetAppealEvidenceQueryHandler(context).Handle(new(appeal.Id, officer.Id), default);
        var row = evidence.Value!.MissingQuestions!.Single();
        row.QuestionItemPrompt.Should().Be("Ý hai");
        row.EffectiveMaxPoints.Should().Be(7.5m);
        row.SubmissionId.Should().BeNull();
        row.FinalScore.Should().BeNull();

        appeal.AssignedTo = lecturer.Id;
        appeal.Status = direct ? AppealStatus.AssignedToLecturer : AppealStatus.RegradedByLecturer;
        appeal.ProposedScore = direct ? null : 8m;
        await context.SaveChangesAsync();
        await using var locked = CreateDbContext(dbName, enforceLocks: true);
        var decision = direct
            ? await new RegradeAppealCommandHandler(locked).Handle(
                new(appeal.Id, lecturer.Id, 8m, "Đã kiểm tra lại bằng chứng."), default)
            : await new ReviewAppealDecisionCommandHandler(locked).Handle(
                new(appeal.Id, officer.Id, AppealStatus.Approved, 8m, "Đã kiểm tra lại bằng chứng."), default);
        decision.IsSuccess.Should().BeTrue(decision.Error);
        decision.Value.Status.Should().Be(AppealStatus.Approved);
        decision.Value.TargetItemId.Should().Be(missing.Id);
        context.ChangeTracker.Clear();
        var grade = await new GetOfficialExamGradeQueryHandler(context).Handle(new(ticket.Id, student.Id), default);
        grade.Value!.TotalScore.Should().Be(7.63m); // 6.5 × 25% + 8 × 75%
        grade.Value.DetailedScorecard.Single(q => q.QuestionItemId == missing.Id).Score.Should().Be(8m);
        grade.Value.InternalAppeal.CanAppeal.Should().BeTrue(
            "Đơn phúc khảo theo câu/ý bỏ trống (TargetQuestionId != null) không phải đơn toàn bài nên không được chặn sai như đơn toàn bài đã xử lý.");
        (await context.ExamQuestionSubmissions.CountAsync()).Should().Be(1);
    }
}
