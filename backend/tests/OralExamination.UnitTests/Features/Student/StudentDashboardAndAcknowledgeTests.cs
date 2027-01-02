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
using OralExamination.Application.Features.Student.Commands.AcknowledgeOfficialGrade;
using OralExamination.Application.Features.Student.Queries.GetStudentDashboard;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Persistence.Interceptors;
using Xunit;

namespace OralExamination.UnitTests.Features.Student;

public class StudentDashboardAndAcknowledgeTests
{
    private static OralExamDbContext CreateDbContext(string? dbName = null, bool withLockInterceptor = false)
    {
        var builder = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: dbName ?? Guid.NewGuid().ToString());

        if (withLockInterceptor)
        {
            builder.AddInterceptors(new OneWayLockInterceptor());
        }

        return new OralExamDbContext(builder.Options);
    }

    [Theory]
    [InlineData(true, true, true, false)]
    [InlineData(true, false, false, true)]
    [InlineData(false, true, false, false)]
    public async Task Dashboard_Distinguishes_Absent_From_Blank_After_Publication(
        bool published, bool absent, bool expectedAbsent, bool expectedBlank)
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(), Email = "student@example.test", FullName = "Student",
            StudentCode = "SE100001", Role = UserRole.Student, IsActive = true
        };
        context.Users.Add(student);
        var semesterId = Guid.NewGuid();
        context.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = Guid.NewGuid(), StudentId = student.Id, SeatNumber = 1,
            Shift = new RealExamSessionShift
            {
                ShiftName = "Ca 1", RoomLab = "Lab 414",
                StartTime = DateTime.UtcNow.AddHours(-2), EndTime = DateTime.UtcNow.AddHours(-1),
                Session = new OfficialExamSession
                {
                    Title = "Thi cuối kỳ", ExamDate = DateOnly.FromDateTime(DateTime.UtcNow),
                    SemesterId = semesterId, ExamStructureId = Guid.NewGuid(),
                    Course = new Course { Code = "SWR302", Name = "Software Requirements", SemesterId = semesterId }
                }
            },
            Status = published ? ExamTicketStatus.Published : ExamTicketStatus.Audited,
            IsLocked = published,
            GradesPublishedAt = published ? DateTime.UtcNow : null,
            SubmittedAt = absent ? null : DateTime.UtcNow,
            LecturerAudit = new LecturerAudit
            {
                LecturerId = Guid.NewGuid(), AuditedScore = 0m,
                OverrideReason = absent ? "[ABSENT] Vắng thi" : "Không trả lời câu nào"
            }
        });
        await context.SaveChangesAsync();
        context.ChangeTracker.Clear();

        var result = await new GetStudentDashboardQueryHandler(context)
            .Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        var ticket = result.Value.OfficialExamTickets.Should().ContainSingle().Which;
        ticket.IsAbsent.Should().Be(expectedAbsent);
        ticket.HasNoAnswers.Should().Be(expectedBlank);
    }

    [Fact(DisplayName = "BE-V03: GetStudentDashboardQueryHandler tổng hợp đầy đủ Practice, MockExam, Quota, Mastery và OfficialExam")]
    public async Task GetStudentDashboard_Should_Return_Complete_Aggregated_Stats()
    {
        using var context = CreateDbContext();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = today.AddDays(-30),
            EndDate = today.AddDays(60),
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "SW Architecture and Design",
            Credits = 3,
            SemesterId = semester.Id,
            MaxMockExamsPerDay = 4,
            IsActive = true
        };

        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "se170888@fpt.edu.vn",
            FullName = "Lê Vũ Hoàng",
            StudentCode = "SE170888",
            Role = UserRole.Student,
            IsActive = true
        };

        var cls = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1701",
            CourseId = course.Id,
            Course = course,
            SemesterId = semester.Id,
            IsActive = true
        };

        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = cls.Id,
            Class = cls,
            StudentId = student.Id,
            Student = student
        };

        var quota = new MockExamQuota
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            QuotaDate = today,
            UsedCount = 1
        };

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Name = "Rubric SWD392",
            TotalMaxScore = 10.0m
        };

        var criterion = new RubricCriterion
        {
            Id = Guid.NewGuid(),
            RubricId = rubric.Id,
            CriterionName = "CLO1 - Design Patterns",
            BloomLevel = "Apply",
            MaxScore = 5.0m,
            Weight = 0.5m
        };

        var practiceSession = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            Status = "completed"
        };

        var practiceAnswer = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = practiceSession.Id,
            QuestionId = Guid.NewGuid(),
            StudentId = student.Id,
            AnswerText = "Strategy pattern giúp hoán đổi thuật toán lúc runtime.",
            IsFollowUp = false,
            Status = "graded"
        };

        var eval = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "practice",
            PracticeAnswerId = practiceAnswer.Id,
            PracticeAnswer = practiceAnswer,
            TotalScore = 8.0m
        };

        var evalDetail = new AiEvaluationDetail
        {
            Id = Guid.NewGuid(),
            EvaluationId = eval.Id,
            Evaluation = eval,
            CriterionId = criterion.Id,
            Criterion = criterion,
            Score = 4.0m
        };

        var mockSession = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            Status = "completed",
            TotalScore = 7.5m,
            ExpiresAt = DateTime.UtcNow.AddMinutes(30)
        };

        var officialSession = new OfficialExamSession
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Course = course,
            SemesterId = semester.Id,
            ExamStructureId = Guid.NewGuid(),
            Title = "Thi Vấn Đáp Cuối Kỳ SWD392",
            ExamDate = today.AddDays(5)
        };

        var shift = new RealExamSessionShift
        {
            Id = Guid.NewGuid(),
            SessionId = officialSession.Id,
            Session = officialSession,
            ShiftName = "Ca 2",
            RoomLab = "Lab 302",
            StartTime = DateTime.UtcNow.AddDays(5),
            EndTime = DateTime.UtcNow.AddDays(5).AddHours(2)
        };

        var unPublishedTicket = new StudentExamTicket
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            Shift = shift,
            StudentId = student.Id,
            SeatNumber = 12,
            Status = ExamTicketStatus.Submitted,
            IsLocked = false
        };
        unPublishedTicket.Submissions.Add(new ExamQuestionSubmission
        {
            Id = Guid.NewGuid(),
            TicketId = unPublishedTicket.Id,
            ExamQuestionId = Guid.NewGuid(),
            AiScore = 9.0m,
            FinalScore = 9.0m
        });

        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Users.Add(student);
        context.Classes.Add(cls);
        context.ClassEnrollments.Add(enrollment);
        context.MockExamQuotas.Add(quota);
        context.Rubrics.Add(rubric);
        context.RubricCriteria.Add(criterion);
        context.PracticeSessions.Add(practiceSession);
        context.PracticeAnswers.Add(practiceAnswer);
        context.AiEvaluations.Add(eval);
        context.AiEvaluationDetails.Add(evalDetail);
        context.MockExamSessions.Add(mockSession);
        context.OfficialExamSessions.Add(officialSession);
        context.RealExamSessionShifts.Add(shift);
        context.StudentExamTickets.Add(unPublishedTicket);
        await context.SaveChangesAsync();

        var handler = new GetStudentDashboardQueryHandler(context);
        var result = await handler.Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.StudentCode.Should().Be("SE170888");
        result.Value.TotalPracticeSessions.Should().Be(1);
        result.Value.CompletedPracticeSessions.Should().Be(1);
        result.Value.AveragePracticeScore.Should().Be(8.00m);
        result.Value.TotalMockExams.Should().Be(1);
        result.Value.CompletedMockExams.Should().Be(1);
        result.Value.AverageMockExamScore.Should().Be(7.50m);

        result.Value.CourseQuotas.Should().ContainSingle();
        result.Value.CourseQuotas[0].MaxMockExamsPerDay.Should().Be(4);
        result.Value.CourseQuotas[0].UsedMockExamsToday.Should().Be(1);
        result.Value.CourseQuotas[0].RemainingMockExamsToday.Should().Be(3);

        result.Value.CriterionMastery.Should().ContainSingle();
        result.Value.CriterionMastery[0].CriterionName.Should().Be("CLO1 - Design Patterns");
        result.Value.CriterionMastery[0].AverageScorePercentage.Should().Be(80.00m); // 4.0 / 5.0 = 80%

        // Điểm ca thi thật chưa công bố (SUBMITTED, IsLocked = false) tuyệt đối không bị lộ trên Dashboard
        result.Value.OfficialExamTickets.Should().ContainSingle();
        result.Value.OfficialExamTickets[0].FinalScore.Should().BeNull();
    }

    [Fact(DisplayName = "MF-04 AcknowledgeOfficialGrade: Cho phép sinh viên xác nhận điểm (ACKNOWLEDGED) trên vé thi đã khóa One-Way Lock")]
    public async Task AcknowledgeOfficialGrade_Should_Succeed_On_Locked_Published_Ticket()
    {
        var dbName = Guid.NewGuid().ToString();
        var studentId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();

        using (var seedContext = CreateDbContext(dbName, withLockInterceptor: false))
        {
            seedContext.StudentExamTickets.Add(new StudentExamTicket
            {
                Id = ticketId,
                ShiftId = Guid.NewGuid(),
                StudentId = studentId,
                SeatNumber = 5,
                Status = ExamTicketStatus.Published,
                GradesPublishedAt = DateTime.UtcNow,
                IsLocked = true,
                StudentAcknowledgementStatus = "PENDING"
            });
            await seedContext.SaveChangesAsync();
        }

        using var activeContext = CreateDbContext(dbName, withLockInterceptor: true);
        var handler = new AcknowledgeOfficialGradeCommandHandler(activeContext);
        var result = await handler.Handle(new AcknowledgeOfficialGradeCommand(ticketId, studentId), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.StudentAcknowledgementStatus.Should().Be("ACKNOWLEDGED");

        var updatedTicket = await activeContext.StudentExamTickets.FindAsync(ticketId);
        updatedTicket!.StudentAcknowledgementStatus.Should().Be("ACKNOWLEDGED");
        updatedTicket.IsLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "MF-04 AcknowledgeOfficialGrade: Chặn xác nhận điểm khi vé chưa công bố hoặc không thuộc về sinh viên")]
    public async Task AcknowledgeOfficialGrade_Should_Reject_When_Not_Published_Or_Wrong_Student()
    {
        using var context = CreateDbContext(withLockInterceptor: true);
        var studentId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();

        context.StudentExamTickets.Add(new StudentExamTicket
        {
            Id = ticketId,
            ShiftId = Guid.NewGuid(),
            StudentId = studentId,
            SeatNumber = 2,
            Status = ExamTicketStatus.Submitted,
            IsLocked = false
        });
        await context.SaveChangesAsync();

        var handler = new AcknowledgeOfficialGradeCommandHandler(context);

        var wrongStudentResult = await handler.Handle(
            new AcknowledgeOfficialGradeCommand(ticketId, Guid.NewGuid()),
            CancellationToken.None);
        wrongStudentResult.IsSuccess.Should().BeFalse();
        wrongStudentResult.Error.Should().Contain("không có quyền");

        var unpublishedResult = await handler.Handle(
            new AcknowledgeOfficialGradeCommand(ticketId, studentId),
            CancellationToken.None);
        unpublishedResult.IsSuccess.Should().BeFalse();
        unpublishedResult.Error.Should().Contain("sau khi Phòng Khảo thí đã công bố điểm");
    }

    [Fact(DisplayName = "BE-V03 StudentController: Trích xuất StudentId từ Claims và trả về 200 OK")]
    public async Task StudentController_Should_Return_200_When_Authenticated()
    {
        var senderMock = new Mock<ISender>();
        var controller = new StudentController(senderMock.Object);
        var studentId = Guid.NewGuid();

        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, studentId.ToString()),
            new(ClaimTypes.Role, "student")
        };
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
            }
        };

        senderMock
            .Setup(s => s.Send(It.Is<GetStudentDashboardQuery>(q => q.StudentId == studentId), It.IsAny<CancellationToken>()))
            .ReturnsAsync(OralExamination.Application.Common.Models.Result<OralExamination.Application.Features.Student.DTOs.StudentDashboardDto>.Success(
                new OralExamination.Application.Features.Student.DTOs.StudentDashboardDto
                {
                    StudentId = studentId,
                    StudentCode = "SE170123",
                    FullName = "Nguyễn Quang Thành"
                }));

        var response = await controller.GetDashboard(null, CancellationToken.None);
        response.Should().BeOfType<OkObjectResult>();
    }

    [Fact(DisplayName = "R3 GetStudentDashboard: Áp dụng múi giờ GMT+7 cho QuotaDate và fallback MaxMockExamsPerDay = 3 khi cấu hình <= 0")]
    public async Task GetStudentDashboard_Should_Use_VietnamDate_And_Fallback_Default_Quota_When_Zero()
    {
        using var context = CreateDbContext();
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
            Code = "SWR302",
            Name = "Software Requirements",
            Credits = 3,
            SemesterId = semester.Id,
            MaxMockExamsPerDay = 0, // Chưa cấu hình -> fallback = 3
            IsActive = true
        };
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.vnquota@fpt.edu.vn",
            FullName = "Nguyễn Đăng Hải",
            StudentCode = "SE170555",
            Role = "student",
            IsActive = true
        };

        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer.vnquota@fpt.edu.vn",
            FullName = "Giảng Viên SWR302",
            Role = "lecturer",
            IsActive = true
        };
        var enrolledClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1801-SWR302",
            Name = "Lớp SWR302 SE1801",
            JoinCode = "SWR302J",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = enrolledClass.Id,
            StudentId = student.Id,
            Status = "enrolled",
            EnrolledAt = DateTime.UtcNow
        };

        var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.Users.AddRange(student, lecturer);
        context.Classes.Add(enrolledClass);
        context.ClassEnrollments.Add(enrollment);
        context.MockExamQuotas.Add(new MockExamQuota
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            QuotaDate = todayVn,
            UsedCount = 2
        });
        await context.SaveChangesAsync();

        var handler = new GetStudentDashboardQueryHandler(context);
        var result = await handler.Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.CourseQuotas.Should().ContainSingle();
        result.Value.CourseQuotas[0].MaxMockExamsPerDay.Should().Be(3);
        result.Value.CourseQuotas[0].UsedMockExamsToday.Should().Be(2);
        result.Value.CourseQuotas[0].RemainingMockExamsToday.Should().Be(1);
    }

    [Fact(DisplayName = "R4 GetStudentDashboard: Bảo toàn ca thi thử quá giờ đã có câu trả lời ở trạng thái submitted chờ AI chấm bù thay vì ép 0.0đ")]
    public async Task GetStudentDashboard_WhenExpiredMockSessionHasUnscoredAnswers_ShouldMarkSubmittedForDeferredGrading()
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.deferred@fpt.edu.vn",
            FullName = "Nguyễn Trọng Tốt",
            StudentCode = "SE170777",
            Role = UserRole.Student,
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "ENT203",
            Name = "English Speaking",
            Credits = 3,
            MaxMockExamsPerDay = 3,
            IsActive = true
        };
        var expiredWithAnswers = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-40),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-10),
            TotalScore = null
        };
        expiredWithAnswers.Answers.Add(new MockExamAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = expiredWithAnswers.Id,
            QuestionId = Guid.NewGuid(),
            OrderIndex = 1,
            AnswerText = "I usually practice English speaking with my classmates every afternoon.",
            Status = "answered",
            IsFollowUp = false,
            AnsweredAt = DateTime.UtcNow.AddMinutes(-20)
        });

        context.Users.Add(student);
        context.Courses.Add(course);
        context.MockExamSessions.Add(expiredWithAnswers);
        await context.SaveChangesAsync();

        var handler = new GetStudentDashboardQueryHandler(context);
        var result = await handler.Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        var updatedSession = await context.MockExamSessions.FindAsync(expiredWithAnswers.Id);
        updatedSession!.Status.Should().Be("submitted");
        updatedSession.TotalScore.Should().BeNull();
        result.Value.AverageMockExamScore.Should().BeNull();
    }

    [Fact(DisplayName = "GetStudentDashboard: Tự động đóng phiên thi thử hết giờ có mốc tạm dừng cũ quá 15 phút")]
    public async Task GetStudentDashboard_WhenExpiredMockSessionHasLegacyPauseBeyondLimit_GradesAtExpiry()
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.paused@fpt.edu.vn",
            FullName = "Nguyễn Văn Paused",
            StudentCode = "SE170888",
            Role = UserRole.Student,
            IsActive = true
        };
        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWT301",
            Name = "Software Testing",
            Credits = 3,
            MaxMockExamsPerDay = 3,
            IsActive = true
        };
        var pausedSession = new MockExamSession
        {
            Id = Guid.NewGuid(),
            StudentId = student.Id,
            CourseId = course.Id,
            Status = "in_progress",
            StartedAt = DateTime.UtcNow.AddMinutes(-50),
            ExpiresAt = DateTime.UtcNow.AddMinutes(-10),
            PausedAt = DateTime.UtcNow.AddMinutes(-20)
        };

        context.Users.Add(student);
        context.Courses.Add(course);
        context.MockExamSessions.Add(pausedSession);
        await context.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(context)
            .Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        var sessionInDb = await context.MockExamSessions.FindAsync(pausedSession.Id);
        sessionInDb!.Status.Should().Be("graded");
        sessionInDb.SubmittedAt.Should().Be(pausedSession.ExpiresAt);
    }

    [Fact(DisplayName = "GetStudentDashboard: Sinh viên chỉ ghi danh môn bị ẩn mềm (PRF192) nhận CourseQuotas rỗng, không lộ các môn active khác")]
    public async Task GetStudentDashboard_WhenEnrolledOnlyInInactiveCourseOrDisabledOffering_ReturnsEmptyCourseQuotas()
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.prf192@fpt.edu.vn",
            FullName = "Nguyễn Văn PRF",
            StudentCode = "SE170999",
            Role = UserRole.Student,
            IsActive = true
        };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var hiddenCourse = new Course { Id = Guid.NewGuid(), Code = "PRF192", Name = "Programming Fundamentals", SemesterId = semester.Id, IsActive = false };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "SWT301", Name = "Software Testing", SemesterId = semester.Id, IsActive = true };
        var hiddenOffering = new CourseOffering { Id = Guid.NewGuid(), CourseId = hiddenCourse.Id, SemesterId = semester.Id, IsEnabled = false };
        var hiddenClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1801",
            Name = "PRF192 Class",
            CourseId = hiddenCourse.Id,
            SemesterId = semester.Id,
            CourseOfferingId = hiddenOffering.Id,
            IsActive = false
        };
        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = hiddenClass.Id,
            StudentId = student.Id,
            Status = "enrolled"
        };

        context.Users.Add(student);
        context.Semesters.Add(semester);
        context.Courses.AddRange(hiddenCourse, activeCourse);
        context.CourseOfferings.Add(hiddenOffering);
        context.Classes.Add(hiddenClass);
        context.ClassEnrollments.Add(enrollment);
        await context.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(context)
            .Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.CourseQuotas.Should().BeEmpty("không được fallback sang toàn bộ môn active khác khi sinh viên chỉ ghi danh môn bị ẩn mềm");
    }

    [Fact(DisplayName = "M1-F5-01: GetStudentDashboard trả CourseQuotas rỗng khi sinh viên chưa ghi danh lớp nào dù có môn active trong hệ thống")]
    public async Task GetStudentDashboard_WhenStudentHasNoEnrollments_ReturnsEmptyCourseQuotas_EvenWithActiveCourses()
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.noenroll@fpt.edu.vn",
            FullName = "Nguyễn Chưa Ghi Danh",
            StudentCode = "SE170888",
            Role = UserRole.Student,
            IsActive = true
        };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "PRN231", Name = "Cross-Platform", SemesterId = semester.Id, IsActive = true };
        context.Users.Add(student);
        context.Semesters.Add(semester);
        context.Courses.Add(activeCourse);
        await context.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(context)
            .Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.CourseQuotas.Should().BeEmpty();
    }

    [Fact(DisplayName = "M1-F5-02: GetStudentDashboard loại trừ ghi danh có Status khác 'enrolled' (dropped/pending)")]
    public async Task GetStudentDashboard_WhenEnrollmentStatusIsNotEnrolled_ExcludesCourseFromQuotas()
    {
        using var context = CreateDbContext();
        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student.dropped@fpt.edu.vn",
            FullName = "Nguyễn Đã Rút Lớp",
            StudentCode = "SE170889",
            Role = UserRole.Student,
            IsActive = true
        };
        var semester = new Semester { Id = Guid.NewGuid(), Code = "FA26", Name = "Fall 2026", IsActive = true };
        var activeCourse = new Course { Id = Guid.NewGuid(), Code = "SWD392", Name = "Architecture", SemesterId = semester.Id, IsActive = true };
        var activeClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1802",
            Name = "SWD392 Class",
            JoinCode = "SWD392J",
            CourseId = activeCourse.Id,
            SemesterId = semester.Id,
            IsActive = true
        };
        var droppedEnrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = activeClass.Id,
            StudentId = student.Id,
            Status = "dropped"
        };
        context.Users.Add(student);
        context.Semesters.Add(semester);
        context.Courses.Add(activeCourse);
        context.Classes.Add(activeClass);
        context.ClassEnrollments.Add(droppedEnrollment);
        await context.SaveChangesAsync();

        var result = await new GetStudentDashboardQueryHandler(context)
            .Handle(new GetStudentDashboardQuery(student.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.CourseQuotas.Should().BeEmpty();
    }
}
