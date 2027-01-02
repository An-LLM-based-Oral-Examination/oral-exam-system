using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Common.Security;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.AdjustInClassSubmissionScore;
using OralExamination.Application.Features.InClassShifts.Commands.ActivateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.CloseDueInClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.CloseInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.ExpirePersonalInClassExams;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Commands.FinishStudentInClassExam;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSubmissions;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;
using OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;
using OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.InClassShifts;

public class InClassShiftTests
{
    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    private static async Task<(User Lecturer, User Student, User OtherStudent, Course Course, Class Class)>
        SeedBaseDataAsync(OralExamDbContext context)
    {
        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer@fe.edu.vn",
            FullName = "Giảng viên SWP391",
            Role = UserRole.Lecturer,
            IsActive = true
        };

        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student@fe.edu.vn",
            FullName = "Sinh viên Nguyễn Văn A",
            StudentCode = "SE170001",
            Role = UserRole.Student,
            IsActive = true
        };

        var otherStudent = new User
        {
            Id = Guid.NewGuid(),
            Email = "otherstudent@fe.edu.vn",
            FullName = "Sinh viên Ngoài Lớp",
            StudentCode = "SE170999",
            Role = UserRole.Student,
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWP391",
            Name = "Software Development Project",
            IsActive = true
        };

        var classEntity = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1701",
            Name = "Lớp KTPM 1701",
            CourseId = course.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };

        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            StudentId = student.Id,
            Status = "enrolled"
        };

        context.Users.AddRange(lecturer, student, otherStudent);
        context.Courses.Add(course);
        context.Classes.Add(classEntity);
        context.ClassEnrollments.Add(enrollment);
        await context.SaveChangesAsync();

        return (lecturer, student, otherStudent, course, classEntity);
    }

    [Fact(DisplayName = "MF-05: Giảng viên cùng môn không được quản lý ca thi của lớp đồng nghiệp")]
    public async Task SameCourseDifferentClassLecturer_CannotManageOrReadShift()
    {
        using var context = CreateDbContext();
        var (owner, student, _, course, courseClass) = await SeedBaseDataAsync(context);
        var colleague = new User
        {
            Email = "colleague@fpt.edu.vn", FullName = "Giảng viên cùng môn",
            Role = UserRole.Lecturer, IsActive = true
        };
        context.Users.Add(colleague);
        context.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = course.Id, LecturerUserId = colleague.Id,
            AssignedByUserId = owner.Id, IsActive = true
        });
        var shift = new InClassExamShift
        {
            ClassId = courseClass.Id, LecturerId = owner.Id,
            ShiftName = "Ca của giảng viên chủ lớp",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            Status = "IN_PROGRESS", TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32)
        };
        context.InClassExamShifts.Add(shift);
        var submission = new InClassExamSubmission
        {
            ShiftId = shift.Id, StudentId = student.Id, QuestionId = Guid.NewGuid(),
            Transcript = "Bài làm", Status = "AI_GRADED", FinalScore = 7m
        };
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync();

        var start = DateTime.UtcNow.AddMinutes(5);
        var create = await new CreateInClassShiftCommandHandler(context, new CreateInClassShiftCommandValidator())
            .Handle(new CreateInClassShiftCommand(colleague.Id, courseClass.Id, "Ca trái quyền", start, start.AddMinutes(30)), CancellationToken.None);
        var activate = await new ActivateInClassShiftCommandHandler(context)
            .Handle(new ActivateInClassShiftCommand(colleague.Id, shift.Id), CancellationToken.None);
        var close = await new CloseInClassShiftCommandHandler(context, new Mock<IGradingQueueChannel>().Object)
            .Handle(new CloseInClassShiftCommand(colleague.Id, shift.Id), CancellationToken.None);
        var byId = await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(colleague.Id, shift.Id), CancellationToken.None);
        var byClass = await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(colleague.Id, courseClass.Id), CancellationToken.None);
        var password = await new GetInClassShiftCurrentPasswordQueryHandler(context, new Mock<IPasswordHasher>().Object)
            .Handle(new GetInClassShiftCurrentPasswordQuery(colleague.Id, shift.Id), CancellationToken.None);
        var submissions = await new GetInClassShiftSubmissionsQueryHandler(context)
            .Handle(new GetInClassShiftSubmissionsQuery(colleague.Id, shift.Id), CancellationToken.None);
        var adjust = await new AdjustInClassSubmissionScoreCommandHandler(context, new AdjustInClassSubmissionScoreCommandValidator())
            .Handle(new AdjustInClassSubmissionScoreCommand(colleague.Id, submission.Id, 9m, "Không được phép"), CancellationToken.None);

        foreach (var error in new[] { create.Error, activate.Error, close.Error, byId.Error,
                     byClass.Error, password.Error, submissions.Error, adjust.Error })
        {
            error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
        }
        shift.Status.Should().Be("IN_PROGRESS");
        submission.FinalScore.Should().Be(7m);

        shift.Status = "CLOSED";
        await context.SaveChangesAsync();
        var finalize = await new FinalizeInClassShiftGradesCommandHandler(context)
            .Handle(new FinalizeInClassShiftGradesCommand(colleague.Id, shift.Id), CancellationToken.None);
        finalize.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact(DisplayName = "MF-05: Chỉ giảng viên vận hành ca; Trưởng BM chỉ xem ca thuộc môn phụ trách")]
    public async Task HeadAndAdmin_CannotOperateLecturerShift_AndHeadReadIsCourseScoped()
    {
        using var context = CreateDbContext();
        var (owner, _, _, course, courseClass) = await SeedBaseDataAsync(context);
        var head = new User { Email = "head-mf05@fpt.edu.vn", FullName = "Head", Role = UserRole.DepartmentHead, IsActive = true };
        var foreignHead = new User { Email = "foreign-mf05@fpt.edu.vn", FullName = "Foreign Head", Role = UserRole.DepartmentHead, IsActive = true };
        var admin = new User { Email = "admin-mf05@fpt.edu.vn", FullName = "Admin", Role = UserRole.Admin, IsActive = true };
        context.Users.AddRange(head, foreignHead, admin);
        course.DepartmentHeadUserId = head.Id;
        var shift = new InClassExamShift
        {
            ClassId = courseClass.Id, LecturerId = owner.Id,
            ShiftName = "Ca học phần", StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30), Status = "IN_PROGRESS",
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32)
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var start = DateTime.UtcNow.AddMinutes(5);
        foreach (var actor in new[] { head, admin })
        {
            var create = await new CreateInClassShiftCommandHandler(context, new CreateInClassShiftCommandValidator())
                .Handle(new CreateInClassShiftCommand(actor.Id, courseClass.Id, "Ca sai quyền", start, start.AddMinutes(20)), CancellationToken.None);
            var activate = await new ActivateInClassShiftCommandHandler(context)
                .Handle(new ActivateInClassShiftCommand(actor.Id, shift.Id), CancellationToken.None);
            var close = await new CloseInClassShiftCommandHandler(context, new Mock<IGradingQueueChannel>().Object)
                .Handle(new CloseInClassShiftCommand(actor.Id, shift.Id), CancellationToken.None);
            var password = await new GetInClassShiftCurrentPasswordQueryHandler(context, new Mock<IPasswordHasher>().Object)
                .Handle(new GetInClassShiftCurrentPasswordQuery(actor.Id, shift.Id), CancellationToken.None);
            var submissions = await new GetInClassShiftSubmissionsQueryHandler(context)
                .Handle(new GetInClassShiftSubmissionsQuery(actor.Id, shift.Id), CancellationToken.None);
            foreach (var error in new[] { create.Error, activate.Error, close.Error, password.Error, submissions.Error })
                error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
        }

        (await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(head.Id, shift.Id), CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(foreignHead.Id, shift.Id), CancellationToken.None)).Error
            .Should().Be(InClassShiftErrors.LecturerNotAuthorized);
        (await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(foreignHead.Id, courseClass.Id), CancellationToken.None)).Error
            .Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact]
    public async Task CreateInClassShift_Success_GeneratesValidSecretKeyAndScheduledStatus()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, _, _, course, classEntity) = await SeedBaseDataAsync(context);
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi mẫu ngân hàng môn",
            Content = "Giải thích nguyên lý SOLID trong thiết kế hướng đối tượng?",
            SampleAnswer = "SOLID gồm 5 nguyên lý giúp mã nguồn dễ bảo trì, mở rộng và kiểm thử độc lập.",
            KeyPoints = "[\"SRP\", \"DIP\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        await context.SaveChangesAsync();
        var validator = new CreateInClassShiftCommandValidator();
        var handler = new CreateInClassShiftCommandHandler(context, validator);

        var startTime = DateTime.UtcNow.AddMinutes(5);
        var endTime = startTime.AddMinutes(45);
        var command = new CreateInClassShiftCommand(lecturer.Id, classEntity.Id, "Kiểm tra miệng Sprint 1", startTime, endTime);

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.ShiftName.Should().Be("Kiểm tra miệng Sprint 1");
        result.Value.Status.Should().Be("SCHEDULED");
        result.Value.IsLocked.Should().BeFalse();

        var createdShift = await context.InClassExamShifts.FirstOrDefaultAsync(s => s.Id == result.Value.Id);
        createdShift.Should().NotBeNull();
        createdShift!.TotpSecretKey.Should().NotBeNullOrWhiteSpace();
        createdShift.TotpSecretKey.Length.Should().Be(64); // 32 bytes hex
    }

    [Fact]
    public async Task CreateInClassShift_InvalidTimeRange_FailsValidation()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var validator = new CreateInClassShiftCommandValidator();
        var handler = new CreateInClassShiftCommandHandler(context, validator);

        var startTime = DateTime.UtcNow.AddMinutes(30);
        var endTime = DateTime.UtcNow.AddMinutes(10); // End < Start
        var command = new CreateInClassShiftCommand(lecturer.Id, classEntity.Id, "Ca thi lỗi thời gian", startTime, endTime);

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.InvalidTimeRange);
    }

    [Fact]
    public async Task CreateInClassShift_InactiveCourse_ReturnsClassNotFound()
    {
        using var context = CreateDbContext();
        var (lecturer, _, _, course, classEntity) = await SeedBaseDataAsync(context);
        course.IsActive = false;
        await context.SaveChangesAsync();

        var handler = new CreateInClassShiftCommandHandler(context, new CreateInClassShiftCommandValidator());
        var startTime = DateTime.UtcNow.AddMinutes(5);
        var result = await handler.Handle(
            new CreateInClassShiftCommand(
                lecturer.Id,
                classEntity.Id,
                "Ca không được tạo trên môn đã khóa",
                startTime,
                startTime.AddMinutes(30)),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.ClassNotFound);
        context.InClassExamShifts.Should().BeEmpty();
    }

    [Fact]
    public async Task GetCurrentPassword_Success_ReturnsValidTotpAndSavesAuditRecord()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, _, _, _, classEntity) = await SeedBaseDataAsync(context);
        var mockPasswordHasher = new Mock<IPasswordHasher>();
        mockPasswordHasher.Setup(p => p.Hash(It.IsAny<string>())).Returns("hashed_otp");

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi kiểm tra kiến thức OOP",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var handler = new GetInClassShiftCurrentPasswordQueryHandler(context, mockPasswordHasher.Object);
        var query = new GetInClassShiftCurrentPasswordQuery(lecturer.Id, shift.Id);

        // Act
        var result = await handler.Handle(query, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.CurrentPassword.Should().HaveLength(6);
        result.Value.RemainingSeconds.Should().BeInRange(1, 300);

        // Verify record in InClassShiftPasswords
        var savedPassword = await context.InClassShiftPasswords.FirstOrDefaultAsync(p => p.ShiftId == shift.Id);
        savedPassword.Should().NotBeNull();
        savedPassword!.PlainCode.Should().Be(TotpPasswordHelper.RedactedPlainCode);
        savedPassword.PasswordHash.Should().Be("hashed_otp");
    }

    [Fact]
    public async Task EnterInClassShift_CorrectOtp_SuccessAndAdvancesStatusToInProgress()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi Clean Architecture",
            Content = "Trình bày vai trò của Domain Layer trong Clean Architecture?",
            SampleAnswer = "Domain Layer chứa Entities, Value Objects, Enums và quy tắc nghiệp vụ cốt lõi độc lập.",
            KeyPoints = "[\"Entities\", \"Domain Rules\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });

        var secret = TotpPasswordHelper.GenerateSecretKey(32);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Vấn đáp Kiến trúc Clean Architecture",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = secret,
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        string validCurrentOtp = TotpPasswordHelper.GenerateCode(secret);
        var validator = new EnterInClassShiftCommandValidator();
        var handler = new EnterInClassShiftCommandHandler(context, validator, new Mock<IGradingQueueChannel>().Object);

        var command = new EnterInClassShiftCommand(student.Id, shift.Id, validCurrentOtp);

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be("JOINED");

        var participant = await context.InClassShiftParticipants
            .FirstOrDefaultAsync(p => p.ShiftId == shift.Id && p.StudentId == student.Id);
        participant.Should().NotBeNull();
        participant!.Status.Should().Be("JOINED");

        var updatedShift = await context.InClassExamShifts.FindAsync(shift.Id);
        updatedShift!.Status.Should().Be("IN_PROGRESS");
    }

    [Fact]
    public async Task EnterInClassShift_WrongOtp_ReturnsInvalidOtpError()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi Clean Architecture",
            Content = "Trình bày vai trò của Domain Layer trong Clean Architecture?",
            SampleAnswer = "Domain Layer chứa Entities, Value Objects, Enums và quy tắc nghiệp vụ cốt lõi độc lập.",
            KeyPoints = "[\"Entities\", \"Domain Rules\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });

        var secret = TotpPasswordHelper.GenerateSecretKey(32);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Vấn đáp bảo mật",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = secret,
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var validator = new EnterInClassShiftCommandValidator();
        var handler = new EnterInClassShiftCommandHandler(context, validator, new Mock<IGradingQueueChannel>().Object);

        var command = new EnterInClassShiftCommand(student.Id, shift.Id, "000000"); // wrong OTP

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.InvalidOtp);
    }

    [Fact]
    public async Task EnterInClassShift_StudentNotEnrolled_ReturnsStudentNotEnrolledError()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, _, otherStudent, _, classEntity) = await SeedBaseDataAsync(context);

        var secret = TotpPasswordHelper.GenerateSecretKey(32);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi lớp SE1701",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = secret,
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        string validOtp = TotpPasswordHelper.GenerateCode(secret);
        var validator = new EnterInClassShiftCommandValidator();
        var handler = new EnterInClassShiftCommandHandler(context, validator, new Mock<IGradingQueueChannel>().Object);

        var command = new EnterInClassShiftCommand(otherStudent.Id, shift.Id, validOtp);

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.StudentNotEnrolled);
    }

    [Fact]
    public async Task GetMyInClassShifts_HidesShiftWhenCourseIsInactive()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);
        context.InClassExamShifts.Add(new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca chỉ hiển thị khi môn còn hoạt động",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        });
        await context.SaveChangesAsync();

        var handler = new GetMyInClassShiftsQueryHandler(context);
        var activeResult = await handler.Handle(
            new GetMyInClassShiftsQuery(student.Id),
            CancellationToken.None);
        activeResult.Value.Should().ContainSingle();

        course.IsActive = false;
        await context.SaveChangesAsync();
        var inactiveResult = await handler.Handle(
            new GetMyInClassShiftsQuery(student.Id),
            CancellationToken.None);
        inactiveResult.Value.Should().BeEmpty();
    }

    [Fact(DisplayName = "MF-05: GetMyInClassShifts ẩn tuyệt đối MyFinalScore trước FINALIZED và trả đúng CourseName + MyFinalScore sau FINALIZED")]
    public async Task GetMyInClassShifts_HidesMyFinalScoreBeforeFinalized_AndReturnsScoreAndCourseNameAfterFinalized()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var shift1 = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi MF-05 kiểm tra khóa điểm",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            TotalQuestionsPerStudent = 2,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED",
            IsLocked = false,
            IsAutoPublishGrades = true
        };
        var participant1 = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = student.Id,
            Status = "GRADED",
            TotalAiScore = 8.20m,
            TotalFinalScore = 8.75m
        };
        var sub1 = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(),
            Transcript = "Câu trả lời đã chấm hậu kiểm nhưng chưa chốt sổ",
            AiScore = 8.20m,
            FinalScore = 8.75m,
            Status = "AUDITED"
        };
        context.InClassExamShifts.Add(shift1);
        context.InClassShiftParticipants.Add(participant1);
        context.InClassExamSubmissions.Add(sub1);
        await context.SaveChangesAsync();

        var handler = new GetMyInClassShiftsQueryHandler(context);

        // 1. Trước khi giảng viên bấm Chốt sổ (CLOSED, IsLocked = false): cấm lộ điểm
        var beforeFinalized = await handler.Handle(new GetMyInClassShiftsQuery(student.Id), CancellationToken.None);
        beforeFinalized.IsSuccess.Should().BeTrue();
        var beforeDto = beforeFinalized.Value!.Should().ContainSingle().Subject;
        beforeDto.CourseName.Should().Be(course.Name);
        beforeDto.MyFinalScore.Should().BeNull();

        // 2. Sau khi chốt sổ (FINALIZED, IsLocked = true): hiển thị điểm chính thức
        shift1.Status = "FINALIZED";
        shift1.IsLocked = true;
        shift1.FinalizedAt = DateTime.UtcNow;
        participant1.Status = "FINALIZED";
        await context.SaveChangesAsync();

        var afterFinalized = await handler.Handle(new GetMyInClassShiftsQuery(student.Id), CancellationToken.None);
        afterFinalized.IsSuccess.Should().BeTrue();
        var afterDto = afterFinalized.Value!.Should().ContainSingle().Subject;
        afterDto.CourseName.Should().Be(course.Name);
        afterDto.MyFinalScore.Should().Be(8.75m);

        // 3. Fallback tính trung bình câu chính khi TotalFinalScore và TotalAiScore đều null trên ca đã FINALIZED
        participant1.TotalFinalScore = null;
        participant1.TotalAiScore = null;
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(),
            Transcript = "Câu chính 2",
            AiScore = 7.25m,
            FinalScore = null,
            IsFollowUp = false,
            Status = "AI_GRADED"
        });
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift1.Id,
            StudentId = student.Id,
            QuestionId = sub1.QuestionId,
            ParentSubmissionId = sub1.Id,
            Transcript = "Câu phụ không tính riêng vào trung bình",
            AiScore = 10.0m,
            FinalScore = 10.0m,
            IsFollowUp = true,
            Status = "AI_GRADED"
        });
        await context.SaveChangesAsync();

        var fallbackFinalized = await handler.Handle(new GetMyInClassShiftsQuery(student.Id), CancellationToken.None);
        fallbackFinalized.IsSuccess.Should().BeTrue();
        // (8.75 + 7.25) / 2 = 8.00
        fallbackFinalized.Value!.Should().ContainSingle().Which.MyFinalScore.Should().Be(8.00m);
    }

    [Fact]
    public async Task SubmitInClassShiftAnswer_Success_EnqueuesGradingAndDoesNotStoreAudio()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var questionId = Guid.NewGuid();
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi Singleton Pattern",
            Content = "Trình bày bản chất của Singleton Pattern?",
            SampleAnswer = "Singleton đảm bảo một lớp chỉ có duy nhất một instance trong suốt vòng đời ứng dụng.",
            KeyPoints = "[\"Single Instance\", \"Global Access\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi Design Patterns",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false,
            IsAutoPublishGrades = false
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            Status = "JOINED"
        };
        context.InClassShiftParticipants.Add(participant);
        await context.SaveChangesAsync();

        var mockQueueChannel = new Mock<IGradingQueueChannel>();
        GradingTask? enqueuedTask = null;
        mockQueueChannel.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Callback<GradingTask, CancellationToken>((t, _) => enqueuedTask = t)
            .Returns(ValueTask.CompletedTask);

        var validator = new SubmitInClassShiftAnswerCommandValidator();
        var handler = new SubmitInClassShiftAnswerCommandHandler(context, mockQueueChannel.Object, validator);

        var command = new SubmitInClassShiftAnswerCommand(
            student.Id,
            shift.Id,
            questionId,
            "Mô hình Singleton đảm bảo một lớp chỉ có duy nhất một instance trong toàn bộ ứng dụng."
        );

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be("SUBMITTED");

        // Verify entity persisted in DB
        var submission = await context.InClassExamSubmissions.FirstOrDefaultAsync(s => s.Id == result.Value.SubmissionId);
        submission.Should().NotBeNull();
        submission!.Transcript.Should().Contain("Singleton");
        submission.Status.Should().Be("SUBMITTED");

        // Verify participant updated to SUBMITTED
        var updatedParticipant = await context.InClassShiftParticipants.FindAsync(participant.Id);
        updatedParticipant!.Status.Should().Be("SUBMITTED");

        // Verify task pushed to channel with InClassSubmissionId
        enqueuedTask.Should().NotBeNull();
        enqueuedTask!.InClassSubmissionId.Should().Be(submission.Id);
        enqueuedTask.TaskType.Should().Be("InClass");
        enqueuedTask.AnswerText.Should().Contain("Singleton");
    }

    [Fact]
    public async Task AdjustInClassSubmissionScore_Success_UpdatesScoreAndSetsStatusAudited()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var questionId = Guid.NewGuid();
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi Singleton Pattern",
            Content = "Trình bày bản chất của Singleton Pattern?",
            SampleAnswer = "Singleton đảm bảo một lớp chỉ có duy nhất một instance trong suốt vòng đời ứng dụng.",
            KeyPoints = "[\"Single Instance\", \"Global Access\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi chấm hậu kiểm",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false,
            IsAutoPublishGrades = false
        };
        context.InClassExamShifts.Add(shift);

        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(),
            Transcript = "Em xin trả lời về Factory Method...",
            AiScore = 7.50m,
            AiFeedback = "Câu trả lời đúng ý nhưng chưa nêu nhược điểm",
            FinalScore = 7.50m,
            Status = "AI_GRADED",
            SubmittedAt = DateTime.UtcNow
        };
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync();

        var validator = new AdjustInClassSubmissionScoreCommandValidator();
        var handler = new AdjustInClassSubmissionScoreCommandHandler(context, validator);

        var command = new AdjustInClassSubmissionScoreCommand(
            lecturer.Id,
            submission.Id,
            8.50m,
            "Cộng 1 điểm vì sinh viên giải thích rất tốt về Open/Closed Principle"
        );

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.FinalScore.Should().Be(8.50m);
        result.Value.Status.Should().Be("AUDITED");
        result.Value.LecturerNotes.Should().Contain("Cộng 1 điểm");

        var updatedSubmission = await context.InClassExamSubmissions.FindAsync(submission.Id);
        updatedSubmission!.FinalScore.Should().Be(8.50m);
        updatedSubmission.Status.Should().Be("AUDITED");
    }

    [Fact]
    public async Task FinalizeInClassShiftGrades_Success_LocksShiftAndActivatesOneWayLock()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi chốt điểm quá trình",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED",
            IsLocked = false,
            IsAutoPublishGrades = false
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = Guid.NewGuid(),
            Status = "SUBMITTED"
        };
        context.InClassShiftParticipants.Add(participant);
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = participant.StudentId,
            QuestionId = participant.AssignedQuestionId.Value,
            Transcript = "Bài đã được AI chấm xong.",
            AiScore = 8.25m,
            FinalScore = 8.25m,
            Status = "AI_GRADED"
        });
        await context.SaveChangesAsync();

        var handler = new FinalizeInClassShiftGradesCommandHandler(context);
        var command = new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id);

        // Act
        var result = await handler.Handle(command, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be("FINALIZED");
        result.Value.IsLocked.Should().BeTrue();
        result.Value.FinalizedAt.Should().NotBeNull();

        var lockedShift = await context.InClassExamShifts.FindAsync(shift.Id);
        lockedShift!.Status.Should().Be("FINALIZED");
        lockedShift.IsLocked.Should().BeTrue();
        (await context.InClassShiftParticipants.FindAsync(participant.Id))!.Status.Should().Be("FINALIZED");
    }

    [Fact]
    public async Task FinalizeInClassShiftGrades_WhenShiftOpenOrSubmissionPending_DoesNotLock()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca chưa đủ điều kiện chốt",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = Guid.NewGuid(),
            Status = "SUBMITTED"
        });
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(),
            Transcript = "Bài đang chờ chấm.",
            Status = "SUBMITTED"
        });
        await context.SaveChangesAsync();

        var handler = new FinalizeInClassShiftGradesCommandHandler(context);
        var openResult = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id),
            CancellationToken.None);

        openResult.IsSuccess.Should().BeFalse();
        (await context.InClassExamShifts.FindAsync(shift.Id))!.IsLocked.Should().BeFalse();

        shift.Status = "CLOSED";
        await context.SaveChangesAsync();
        var pendingResult = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id),
            CancellationToken.None);

        pendingResult.IsSuccess.Should().BeFalse();
        (await context.InClassExamShifts.FindAsync(shift.Id))!.IsLocked.Should().BeFalse();
    }

    [Fact]
    public async Task Queries_GetById_Submissions_ByClass_WorkAsExpected()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var questionId = Guid.NewGuid();
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi Singleton Pattern",
            Content = "Trình bày bản chất của Singleton Pattern?",
            SampleAnswer = "Singleton đảm bảo một lớp chỉ có duy nhất một instance trong suốt vòng đời ứng dụng.",
            KeyPoints = "[\"Single Instance\", \"Global Access\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi truy vấn tổng hợp",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false,
            IsAutoPublishGrades = false
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            Status = "JOINED"
        };
        context.InClassShiftParticipants.Add(participant);

        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = Guid.NewGuid(),
            Transcript = "Bài nộp truy vấn",
            Status = "SUBMITTED"
        };
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync();

        // 1. Test GetInClassShiftByIdQuery
        var getByIdHandler = new GetInClassShiftByIdQueryHandler(context);
        var detailResult = await getByIdHandler.Handle(new GetInClassShiftByIdQuery(lecturer.Id, shift.Id), CancellationToken.None);
        detailResult.IsSuccess.Should().BeTrue();
        detailResult.Value.Participants.Should().HaveCount(1);
        detailResult.Value.Submissions.Should().HaveCount(1);

        // 2. Test GetInClassShiftSubmissionsQuery
        var getSubmissionsHandler = new GetInClassShiftSubmissionsQueryHandler(context);
        var subsResult = await getSubmissionsHandler.Handle(new GetInClassShiftSubmissionsQuery(lecturer.Id, shift.Id), CancellationToken.None);
        subsResult.IsSuccess.Should().BeTrue();
        subsResult.Value.Should().HaveCount(1);

        // 3. Test GetInClassShiftsByClassQuery
        var getByClassHandler = new GetInClassShiftsByClassQueryHandler(context);
        var byClassResult = await getByClassHandler.Handle(new GetInClassShiftsByClassQuery(lecturer.Id, classEntity.Id), CancellationToken.None);
        byClassResult.IsSuccess.Should().BeTrue();
        byClassResult.Value.Should().HaveCount(1);

        // 4. Test GetStudentInClassSubmissionQuery
        var getStudentSubHandler = new GetStudentInClassSubmissionQueryHandler(context);
        var studentSubResult = await getStudentSubHandler.Handle(new GetStudentInClassSubmissionQuery(student.Id, shift.Id), CancellationToken.None);
        studentSubResult.IsSuccess.Should().BeTrue();
        studentSubResult.Value.Transcript.Should().Be("Bài nộp truy vấn");
    }

    [Fact]
    public async Task EnterInClassShift_AutoAssignsApprovedQuestion_AndEnforcesQuestionMatchAndNoDuplicateSubmit()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, otherStudent, course, classEntity) = await SeedBaseDataAsync(context);

        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            StudentId = otherStudent.Id,
            Status = "enrolled"
        });

        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi 1: Phân biệt Stack và Heap",
            Content = "Trình bày sự khác biệt giữa vùng nhớ Stack và vùng nhớ Heap?",
            SampleAnswer = "Stack lưu biến cục bộ và khung hàm tự giải phóng, còn Heap lưu dữ liệu cấp phát động.",
            KeyPoints = "[\"Stack\", \"Heap\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var q2 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi 2: Nguyên lý SOLID",
            Content = "Giải thích nguyên lý Dependency Inversion trong SOLID?",
            SampleAnswer = "Module cấp cao không phụ thuộc vào module cấp thấp mà cả hai phụ thuộc vào abstraction.",
            KeyPoints = "[\"DIP\", \"Abstraction\"]",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Apply,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var otherCourseQuestion = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = Guid.NewGuid(),
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi môn khác",
            Content = "Nội dung câu hỏi môn khác",
            SampleAnswer = "Câu trả lời mẫu cho câu hỏi thuộc môn học khác dùng để kiểm thử chặn gian lận.",
            KeyPoints = "[\"Other\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        context.PracticeQuestions.AddRange(q1, q2, otherCourseQuestion);

        var secretKey = TotpPasswordHelper.GenerateSecretKey(32);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi tự động bốc câu hỏi",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = secretKey,
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        string otp = TotpPasswordHelper.GenerateCode(secretKey);
        var enterHandler = new EnterInClassShiftCommandHandler(context, new EnterInClassShiftCommandValidator(), new Mock<IGradingQueueChannel>().Object);

        // Act 1: Student 1 enters shift -> auto-assigned a question
        var enterRes1 = await enterHandler.Handle(new EnterInClassShiftCommand(student.Id, shift.Id, otp), CancellationToken.None);
        enterRes1.IsSuccess.Should().BeTrue();
        enterRes1.Value.AssignedQuestionId.Should().NotBeNull();
        enterRes1.Value.AssignedQuestion.Should().NotBeNull();

        // Re-entering returns the exact same assigned question (idempotent)
        var reEnterRes1 = await enterHandler.Handle(new EnterInClassShiftCommand(student.Id, shift.Id, otp), CancellationToken.None);
        reEnterRes1.IsSuccess.Should().BeTrue();
        reEnterRes1.Value.AssignedQuestionId.Should().Be(enterRes1.Value.AssignedQuestionId);

        // Act 2: Student 2 enters shift -> anti-collision picks the other question
        var enterRes2 = await enterHandler.Handle(new EnterInClassShiftCommand(otherStudent.Id, shift.Id, otp), CancellationToken.None);
        enterRes2.IsSuccess.Should().BeTrue();
        enterRes2.Value.AssignedQuestionId.Should().NotBeNull();
        enterRes2.Value.AssignedQuestionId!.Value.Should().NotBe(enterRes1.Value.AssignedQuestionId!.Value);

        // Act 3: Student 1 tries to submit with wrong question ID -> blocked by QuestionMismatch
        var mockQueue = new Mock<IGradingQueueChannel>();
        mockQueue.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(context, mockQueue.Object, new SubmitInClassShiftAnswerCommandValidator());

        var mismatchRes = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, otherCourseQuestion.Id, "Câu trả lời gian lận đổi câu hỏi"),
            CancellationToken.None);
        mismatchRes.IsSuccess.Should().BeFalse();
        mismatchRes.Error.Should().Be(InClassShiftErrors.QuestionMismatch);

        // Act 4: Student 1 submits with assigned question -> succeeds
        var validSubRes = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, enterRes1.Value.AssignedQuestionId!.Value, "Em trả lời đúng câu hỏi được giao."),
            CancellationToken.None);
        validSubRes.IsSuccess.Should().BeTrue();

        // Act 5: Retry cùng payload phải idempotent để không kẹt bài khi client mất response.
        var retryRes = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, enterRes1.Value.AssignedQuestionId!.Value, "Em trả lời đúng câu hỏi được giao."),
            CancellationToken.None);
        retryRes.IsSuccess.Should().BeTrue();
        retryRes.Value.SubmissionId.Should().Be(validSubRes.Value.SubmissionId);

        // Nội dung khác vẫn bị chặn để không sửa bài đã nộp.
        var duplicateRes = await submitHandler.Handle(
            new SubmitInClassShiftAnswerCommand(student.Id, shift.Id, enterRes1.Value.AssignedQuestionId!.Value, "Em nộp lần 2."),
            CancellationToken.None);
        duplicateRes.IsSuccess.Should().BeFalse();
        duplicateRes.Error.Should().Be(InClassShiftErrors.DuplicateSubmission);
    }

    [Fact]
    public async Task GetInClassShiftById_ForStudent_IsolatesOwnRecordsAndMasksUnfinalizedScores()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, otherStudent, _, classEntity) = await SeedBaseDataAsync(context);

        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            StudentId = otherStudent.Id,
            Status = "enrolled"
        });

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi kiểm thử BOLA",
            StartTime = DateTime.UtcNow,
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            IsLocked = false,
            IsAutoPublishGrades = false
        };
        context.InClassExamShifts.Add(shift);

        context.InClassShiftParticipants.AddRange(
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, Status = "SUBMITTED" },
            new InClassShiftParticipant { Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = otherStudent.Id, Status = "SUBMITTED" }
        );

        context.InClassExamSubmissions.AddRange(
            new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = student.Id,
                QuestionId = Guid.NewGuid(),
                Transcript = "Bài làm của sinh viên A",
                AiScore = 8.50m,
                AiFeedback = "Nhận xét AI cho A",
                FinalScore = 8.50m,
                LecturerNotes = "Ghi chú nháp của GV",
                Status = "AI_GRADED"
            },
            new InClassExamSubmission
            {
                Id = Guid.NewGuid(),
                ShiftId = shift.Id,
                StudentId = otherStudent.Id,
                QuestionId = Guid.NewGuid(),
                Transcript = "Bài làm của sinh viên B",
                AiScore = 9.00m,
                AiFeedback = "Nhận xét AI cho B",
                FinalScore = 9.00m,
                Status = "AI_GRADED"
            }
        );
        await context.SaveChangesAsync();

        var ownId = context.InClassExamSubmissions.Single(s => s.StudentId == student.Id && s.ShiftId == shift.Id).Id;
        context.AiEvaluations.Add(new AiEvaluation
        {
            AnswerType = "in_class", StudentId = student.Id, InClassSubmissionId = ownId, TotalScore = 8.5m,
            Details = [
                new AiEvaluationDetail
                {
                    Criterion = new RubricCriterion { CriterionName = "Explanation", MaxScore = 4, OrderIndex = 2 },
                    Score = 3.5m, Comment = "Good example"
                },
                new AiEvaluationDetail
                {
                    Criterion = new RubricCriterion { CriterionName = "Accuracy", MaxScore = 6, OrderIndex = 1 },
                    Score = 5
                }
            ]
        });
        await context.SaveChangesAsync();

        var getByIdHandler = new GetInClassShiftByIdQueryHandler(context);
        var getMySubHandler = new GetStudentInClassSubmissionQueryHandler(context);

        // Act 1: Student queries before shift is finalized -> sees only own record, and scores are masked (null)
        var studentDetailBefore = await getByIdHandler.Handle(new GetInClassShiftByIdQuery(student.Id, shift.Id), CancellationToken.None);
        studentDetailBefore.IsSuccess.Should().BeTrue();
        studentDetailBefore.Value.Participants.Should().ContainSingle(p => p.StudentId == student.Id);
        studentDetailBefore.Value.Submissions.Should().ContainSingle(s => s.StudentId == student.Id);
        studentDetailBefore.Value.Submissions[0].AiScore.Should().BeNull();
        studentDetailBefore.Value.Submissions[0].FinalScore.Should().BeNull();
        studentDetailBefore.Value.Submissions[0].LecturerNotes.Should().BeNull();

        var mySubBefore = await getMySubHandler.Handle(new GetStudentInClassSubmissionQuery(student.Id, shift.Id), CancellationToken.None);
        mySubBefore.IsSuccess.Should().BeTrue();
        mySubBefore.Value.FinalScore.Should().BeNull();
        mySubBefore.Value.CriteriaScores.Should().BeEmpty();
        studentDetailBefore.Value.Submissions[0].CriteriaScores.Should().BeEmpty();

        // Act 2: Finalize shift -> Student can now see finalized score
        shift.Status = "CLOSED";
        await context.SaveChangesAsync();
        var finalizeHandler = new FinalizeInClassShiftGradesCommandHandler(context);
        (await finalizeHandler.Handle(new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id), CancellationToken.None)).IsSuccess.Should().BeTrue();

        var mySubAfter = await getMySubHandler.Handle(new GetStudentInClassSubmissionQuery(student.Id, shift.Id), CancellationToken.None);
        mySubAfter.IsSuccess.Should().BeTrue();
        mySubAfter.Value.FinalScore.Should().Be(8.50m);
        mySubAfter.Value.AiScore.Should().Be(8.50m);
        var after = await getByIdHandler.Handle(new GetInClassShiftByIdQuery(student.Id, shift.Id), CancellationToken.None);
        var scores = after.Value.Submissions.Single().CriteriaScores;
        scores.Select(c => c.CriterionName).Should().Equal("Accuracy", "Explanation");
        scores[1].Score.Should().Be(3.5m);
        scores[1].MaxScore.Should().Be(4m);
        scores[1].Comment.Should().Be("Good example");
        mySubAfter.Value.CriteriaScores.Should().Equal(scores);
        var other = await getByIdHandler.Handle(new GetInClassShiftByIdQuery(otherStudent.Id, shift.Id), CancellationToken.None);
        other.Value.Submissions.Single().CriteriaScores.Should().BeEmpty();
    }

    [Fact]
    public async Task InClassShift_SelectedPool_FollowUp_IsAvailableBeforeScoresAreFinalized()
    {
        // Arrange
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var selectedClo = new CourseClo
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloCode = "CLO1",
            Description = "Thiết kế kiến trúc phân tán",
            BloomLevel = BloomLevel.Analyze,
            OrderIndex = 1,
            IsActive = true
        };
        var excludedClo = new CourseClo
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloCode = "CLO2",
            Description = "Chuẩn đầu ra ngoài ca thi",
            BloomLevel = BloomLevel.Remember,
            OrderIndex = 2,
            IsActive = true
        };
        context.CourseClos.AddRange(selectedClo, excludedClo);

        var q1 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = selectedClo.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu 1: Kiến trúc Microservices",
            Content = "So sánh Microservices và Monolith?",
            SampleAnswer = "Microservices chia nhỏ theo bounded context, triển khai độc lập nhưng phức tạp vận hành.",
            KeyPoints = "[\"Bounded Context\", \"Independent Deployment\"]",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var q2 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = selectedClo.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu 2: Event-Driven Architecture",
            Content = "Khi nào nên dùng Outbox Pattern?",
            SampleAnswer = "Dùng Outbox Pattern để đảm bảo tính nhất quán nguyên tử giữa ghi DB và phát sự kiện.",
            KeyPoints = "[\"Outbox\", \"Atomicity\"]",
            Difficulty = QuestionDifficulty.Hard,
            BloomLevel = BloomLevel.Evaluate,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var excludedQ3 = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CloId = excludedClo.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu 3: Không nằm trong SELECTED_CLOS",
            Content = "Câu hỏi này không nằm trong danh sách chọn của giảng viên",
            SampleAnswer = "Câu trả lời mẫu cho câu hỏi ngoài tập SELECTED_CLOS của ca thi trên lớp.",
            KeyPoints = "[\"Excluded\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Remember,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        context.PracticeQuestions.AddRange(q1, q2, excludedQ3);
        await context.SaveChangesAsync();

        // 1. Giảng viên tạo ca thi với SELECTED_CLOS (2 câu), HasFollowUp = true (tối đa 2 câu phụ), IsAutoPublishGrades = true
        var createHandler = new CreateInClassShiftCommandHandler(context, new CreateInClassShiftCommandValidator());
        var createRes = await createHandler.Handle(new CreateInClassShiftCommand(
            lecturer.Id,
            classEntity.Id,
            "Kiểm tra vấn đáp Giữa kỳ (2 câu + Follow-up)",
            DateTime.UtcNow.AddMinutes(-1),
            DateTime.UtcNow.AddMinutes(45),
            Description: "Kiểm tra kiến trúc phân tán",
            QuestionPoolMode: "SELECTED_CLOS",
            SelectedQuestionIds: null,
            TotalQuestionsPerStudent: 2,
            HasFollowUp: true,
            MaxFollowUpQuestions: 2,
            IsAutoPublishGrades: true,
            SelectedDifficulties: new List<string> { "medium", "hard" },
            SelectedCloIds: new List<Guid> { selectedClo.Id }
        ), CancellationToken.None);

        createRes.IsSuccess.Should().BeTrue();
        createRes.Value.QuestionPoolMode.Should().Be("SELECTED_CLOS");
        createRes.Value.TotalQuestionsPerStudent.Should().Be(2);
        createRes.Value.HasFollowUp.Should().BeTrue();
        createRes.Value.MaxFollowUpQuestions.Should().Be(2);
        createRes.Value.IsAutoPublishGrades.Should().BeTrue();

        var shiftEntity = await context.InClassExamShifts.FindAsync(createRes.Value.Id);
        shiftEntity!.Status = "IN_PROGRESS";
        await context.SaveChangesAsync();
        string otp = TotpPasswordHelper.GenerateCode(shiftEntity.TotpSecretKey);

        // 2. Sinh viên vào ca thi -> nhận đúng 2 câu hỏi trong SELECTED_POOL (không dính excludedQ3)
        var enterHandler = new EnterInClassShiftCommandHandler(context, new EnterInClassShiftCommandValidator(), new Mock<IGradingQueueChannel>().Object);
        var enterRes = await enterHandler.Handle(new EnterInClassShiftCommand(student.Id, shiftEntity.Id, otp), CancellationToken.None);
        enterRes.IsSuccess.Should().BeTrue();
        enterRes.Value.AssignedQuestionIds.Should().NotBeNull();
        enterRes.Value.AssignedQuestionIds.Should().BeEquivalentTo(new[] { q1.Id, q2.Id });
        enterRes.Value.AssignedQuestions.Should().HaveCount(2);

        // 3. Sinh viên nộp câu trả lời chính cho Câu 1 và Câu 2
        var mockQueue = new Mock<IGradingQueueChannel>();
        mockQueue.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);
        var submitHandler = new SubmitInClassShiftAnswerCommandHandler(context, mockQueue.Object, new SubmitInClassShiftAnswerCommandValidator());

        var subQ1 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student.Id, shiftEntity.Id, q1.Id, "Microservices chia nhỏ theo Bounded Context."
        ), CancellationToken.None);
        subQ1.IsSuccess.Should().BeTrue();

        var subQ2 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student.Id, shiftEntity.Id, q2.Id, "Outbox Pattern lưu sự kiện vào cùng transaction DB."
        ), CancellationToken.None);
        subQ2.IsSuccess.Should().BeTrue();

        // 4. Giả lập AI chấm xong Câu 1 và sinh câu hỏi phụ FollowUpPrompt
        var subQ1Entity = await context.InClassExamSubmissions.FindAsync(subQ1.Value.SubmissionId);
        subQ1Entity!.AiScore = 8.0m;
        subQ1Entity.FinalScore = 8.0m;
        subQ1Entity.AiFeedback = "Trả lời tốt, cần làm rõ giao tiếp bất đồng bộ.";
        subQ1Entity.FollowUpPrompt = "Làm thế nào xử lý lỗi phân tán khi gọi giữa 2 Microservices?";
        subQ1Entity.Status = "AI_GRADED";
        await context.SaveChangesAsync();

        // 5. Sinh viên thấy câu hỏi phụ, còn điểm chỉ hiển thị sau khi chốt ca.
        var getByIdHandler = new GetInClassShiftByIdQueryHandler(context);
        var studentView = await getByIdHandler.Handle(new GetInClassShiftByIdQuery(student.Id, shiftEntity.Id), CancellationToken.None);
        studentView.IsSuccess.Should().BeTrue();
        var q1Dto = studentView.Value.Submissions.First(s => s.Id == subQ1.Value.SubmissionId);
        q1Dto.AiScore.Should().BeNull();
        q1Dto.FinalScore.Should().BeNull();
        q1Dto.FollowUpPrompt.Should().Contain("2 Microservices");

        // 6. Sinh viên nộp câu trả lời Follow-up thứ 1 cho Câu 1
        var subFollowUp1 = await submitHandler.Handle(new SubmitInClassShiftAnswerCommand(
            student.Id,
            shiftEntity.Id,
            q1.Id,
            "Em dùng Saga Pattern và Circuit Breaker với Polly.",
            IsFollowUp: true,
            ParentSubmissionId: subQ1.Value.SubmissionId,
            FollowUpIndex: 1
        ), CancellationToken.None);
        subFollowUp1.IsSuccess.Should().BeTrue();
        subFollowUp1.Value.IsFollowUp.Should().BeTrue();
        subFollowUp1.Value.FollowUpIndex.Should().Be(1);

        shiftEntity.Status = "FINALIZED";
        await context.SaveChangesAsync();

        var finalizedView = await getByIdHandler.Handle(
            new GetInClassShiftByIdQuery(student.Id, shiftEntity.Id), CancellationToken.None);
        finalizedView.IsSuccess.Should().BeTrue();
        var finalizedQ1 = finalizedView.Value.Submissions.First(s => s.Id == subQ1.Value.SubmissionId);
        finalizedQ1.AiScore.Should().Be(8.0m);
        finalizedQ1.FinalScore.Should().Be(8.0m);
    }

    [Fact]
    public async Task SubmitFollowUp_RejectsForeignParentAndNonContiguousIndex()
    {
        using var context = CreateDbContext();
        var (lecturer, student, otherStudent, course, classEntity) = await SeedBaseDataAsync(context);
        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            StudentId = otherStudent.Id,
            Status = "enrolled"
        });
        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi bảo vệ chuỗi follow-up",
            Content = "Giải thích nguyên tắc least privilege.",
            SampleAnswer = "Chỉ cấp đúng quyền tối thiểu cần thiết cho từng danh tính và từng thao tác.",
            KeyPoints = "[\"least privilege\"]",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Analyze,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca kiểm tra follow-up",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS",
            HasFollowUp = true,
            MaxFollowUpQuestions = 1
        };
        context.PracticeQuestions.Add(question);
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.AddRange(
            new InClassShiftParticipant
            {
                Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id,
                Status = "IN_PROGRESS", AssignedQuestionId = question.Id
            },
            new InClassShiftParticipant
            {
                Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = otherStudent.Id,
                Status = "IN_PROGRESS", AssignedQuestionId = question.Id
            });
        var foreignParent = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = otherStudent.Id,
            QuestionId = question.Id,
            Transcript = "Bài chính của sinh viên khác",
            FollowUpPrompt = "Hãy nêu một ví dụ.",
            Status = "AI_GRADED"
        };
        var ownParent = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            Transcript = "Bài chính của sinh viên hiện tại",
            FollowUpPrompt = "Hãy nêu một ví dụ.",
            Status = "AI_GRADED"
        };
        context.InClassExamSubmissions.AddRange(foreignParent, ownParent);
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        queue.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);
        var handler = new SubmitInClassShiftAnswerCommandHandler(
            context, queue.Object, new SubmitInClassShiftAnswerCommandValidator());

        var foreignResult = await handler.Handle(new SubmitInClassShiftAnswerCommand(
            student.Id, shift.Id, question.Id, "Câu trả lời phụ đánh cắp parent",
            IsFollowUp: true, ParentSubmissionId: foreignParent.Id, FollowUpIndex: 1), CancellationToken.None);
        foreignResult.IsSuccess.Should().BeFalse();
        foreignResult.Error.Should().Be(InClassShiftErrors.InvalidFollowUpParent);

        var skippedIndexResult = await handler.Handle(new SubmitInClassShiftAnswerCommand(
            student.Id, shift.Id, question.Id, "Câu trả lời phụ nhảy chỉ số",
            IsFollowUp: true, ParentSubmissionId: ownParent.Id, FollowUpIndex: 2), CancellationToken.None);
        skippedIndexResult.IsSuccess.Should().BeFalse();
        skippedIndexResult.Error.Should().Be(InClassShiftErrors.InvalidFollowUpIndex);
    }

    [Fact]
    public async Task CloseInClassShift_Manual_ClosesOpenShift()
    {
        using var context = CreateDbContext();
        var (lecturer, _, _, _, classEntity) = await SeedBaseDataAsync(context);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đóng thủ công",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var handler = new CloseInClassShiftCommandHandler(context, new Mock<IGradingQueueChannel>().Object);
        var result = await handler.Handle(new CloseInClassShiftCommand(lecturer.Id, shift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Status.Should().Be("CLOSED");
        (await context.InClassExamShifts.FindAsync(shift.Id))!.Status.Should().Be("CLOSED");
    }

    [Fact]
    public async Task CloseDueInClassShifts_ClosesShiftWhenEndTimePassed_AndKeepsFinalized()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var due = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca tới giờ",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(-1),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        var finalized = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca đã chốt",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(-1),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "FINALIZED",
            IsLocked = true
        };
        context.InClassExamShifts.AddRange(due, finalized);
        await context.SaveChangesAsync();

        var closed = await new CloseDueInClassShiftsCommandHandler(context, new Mock<IGradingQueueChannel>().Object)
            .Handle(new CloseDueInClassShiftsCommand(), CancellationToken.None);

        closed.Should().Be(1);
        (await context.InClassExamShifts.FindAsync(due.Id))!.Status.Should().Be("CLOSED");
        (await context.InClassExamShifts.FindAsync(finalized.Id))!.Status.Should().Be("FINALIZED");

        var enter = await new EnterInClassShiftCommandHandler(context, new EnterInClassShiftCommandValidator(), new Mock<IGradingQueueChannel>().Object)
            .Handle(new EnterInClassShiftCommand(student.Id, due.Id, "000000"), CancellationToken.None);
        enter.IsSuccess.Should().BeFalse();
        enter.Error.Should().Be(InClassShiftErrors.ShiftClosed);
    }

    [Fact]
    public async Task CloseInClassShift_SubmitsUnansweredQuestionsForAiGrading()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var questionId = Guid.NewGuid();
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca còn bài chưa nộp",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = $"[\"{questionId}\"]",
            Status = "JOINED"
        });
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        var handler = new CloseInClassShiftCommandHandler(context, queue.Object);
        var result = await handler.Handle(new CloseInClassShiftCommand(lecturer.Id, shift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        (await context.InClassExamShifts.FindAsync(shift.Id))!.Status.Should().Be("CLOSED");
        // P0-16: Đóng ca thủ công phải tôn trọng grace window 2 phút để FE kịp đẩy bản nháp cuối qua SignalR.
        (await context.InClassExamSubmissions.Where(item => item.ShiftId == shift.Id).CountAsync()).Should().Be(0);
        (await context.InClassShiftParticipants.SingleAsync()).Status.Should().Be("JOINED");
        queue.Verify(channel => channel.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()), Times.Never);

        // Sau khi hết 2 phút grace window, worker tự nộp các câu còn thiếu và enqueue AI grading.
        shift.UpdatedAt = DateTime.UtcNow - InClassShiftLifecycle.ClosedAnswerGrace - TimeSpan.FromSeconds(5);
        await context.SaveChangesAsync();

        var finalizedCount = await InClassShiftAutoSubmit.SubmitMissingAsync(
            context,
            queue.Object,
            CancellationToken.None,
            shift.Id,
            respectClosedGrace: true);
        finalizedCount.Should().Be(1);

        var submission = await context.InClassExamSubmissions.SingleAsync(item => item.ShiftId == shift.Id);
        submission.StudentId.Should().Be(student.Id);
        submission.QuestionId.Should().Be(questionId);
        submission.Transcript.Should().BeEmpty();
        submission.Status.Should().Be("SUBMITTED");
        (await context.InClassShiftParticipants.SingleAsync()).Status.Should().Be("SUBMITTED");
        queue.Verify(channel => channel.EnqueueAsync(
            It.Is<GradingTask>(task => task.InClassSubmissionId == submission.Id && task.TaskType == "InClass"),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task ExpirePersonalInClassExams_WhenExamDurationElapsed_SubmitsAndEnqueuesAi()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var questionId = Guid.NewGuid();
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca hết giờ cá nhân",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 10,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = $"[\"{questionId}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-15),
            Status = "JOINED"
        });
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        var created = await new ExpirePersonalInClassExamsCommandHandler(context, queue.Object)
            .Handle(new ExpirePersonalInClassExamsCommand(), CancellationToken.None);

        created.Should().Be(1);
        var participant = await context.InClassShiftParticipants.SingleAsync();
        participant.Status.Should().Be("SUBMITTED");
        var submission = await context.InClassExamSubmissions.SingleAsync();
        submission.QuestionId.Should().Be(questionId);
        submission.Transcript.Should().BeEmpty();
        queue.Verify(channel => channel.EnqueueAsync(
            It.Is<GradingTask>(task => task.InClassSubmissionId == submission.Id && task.TaskType == "InClass"),
            It.IsAny<CancellationToken>()), Times.Once);
        (await context.InClassExamShifts.FindAsync(shift.Id))!.Status.Should().Be("IN_PROGRESS");
    }

    [Fact]
    public async Task ResumeInClassShift_WhenTimeRemaining_ReturnsQuestionsAndRemainingSeconds()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);
        var questionId = Guid.NewGuid();
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu resume",
            Content = "Nội dung câu resume",
            SampleAnswer = "Mẫu",
            KeyPoints = "[]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca resume",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(40),
            ExamDurationMinutes = 20,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = $"[\"{questionId}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-3),
            Status = "JOINED"
        });
        await context.SaveChangesAsync();

        var result = await new ResumeInClassShiftCommandHandler(context, new Mock<IGradingQueueChannel>().Object)
            .Handle(new ResumeInClassShiftCommand(student.Id, shift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.TimedOut.Should().BeFalse();
        result.Value.Status.Should().Be("JOINED");
        result.Value.RemainingSeconds.Should().BeGreaterThan(0);
        result.Value.AssignedQuestions.Should().ContainSingle(q => q.QuestionId == questionId);
        (await context.InClassShiftParticipants.SingleAsync()).Status.Should().Be("JOINED");
    }

    [Fact]
    public async Task ResumeInClassShift_WhenPersonalTimeExpired_FinalizesAndReportsTimedOut()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);
        var questionId = Guid.NewGuid();
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = questionId,
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hết giờ",
            Content = "Nội dung",
            SampleAnswer = "Mẫu",
            KeyPoints = "[]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca resume hết giờ",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 5,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = $"[\"{questionId}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-20),
            Status = "JOINED"
        });
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        var result = await new ResumeInClassShiftCommandHandler(context, queue.Object)
            .Handle(new ResumeInClassShiftCommand(student.Id, shift.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.TimedOut.Should().BeTrue();
        result.Value.Status.Should().Be("SUBMITTED");
        result.Value.RemainingSeconds.Should().Be(0);
        queue.Verify(channel => channel.EnqueueAsync(
            It.IsAny<GradingTask>(),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "InClassShiftAutoSubmit: SubmitMissingAsync và SubmitExpiredPersonalExamsAsync lọc sạch terminal participants")]
    public async Task AutoSubmit_Should_FilterTerminalStatuses_Cleanly()
    {
        using var context = CreateDbContext();
        var gradingQueueMock = new Mock<IGradingQueueChannel>();
        var shiftId = Guid.NewGuid();

        var shift = new InClassExamShift
        {
            Id = shiftId,
            ClassId = Guid.NewGuid(),
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca test auto submit",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 5,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);

        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftId,
            StudentId = Guid.NewGuid(),
            Status = "SUBMITTED"
        });
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shiftId,
            StudentId = Guid.NewGuid(),
            Status = "JOINED"
        });
        await context.SaveChangesAsync();

        var missingAction = () => InClassShiftAutoSubmit.SubmitMissingAsync(
            context, gradingQueueMock.Object, CancellationToken.None, shiftId);
        await missingAction.Should().NotThrowAsync();

        var expiredAction = () => InClassShiftAutoSubmit.SubmitExpiredPersonalExamsAsync(
            context, gradingQueueMock.Object, CancellationToken.None, shiftId);
        await expiredAction.Should().NotThrowAsync();
    }

    [Fact(DisplayName = "MF-05: Finish phải tạo submission còn thiếu trước khi đánh dấu đã nộp")]
    public async Task FinishStudentExam_CreatesMissingMainSubmissionsBeforeCompleting()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var questionIds = new[] { Guid.NewGuid(), Guid.NewGuid() };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca kiểm tra finish an toàn",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 20,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionIds[0],
            AssignedQuestionIdsJson = $"[\"{questionIds[0]}\",\"{questionIds[1]}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-2),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(participant);
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = questionIds[0],
            Transcript = "Câu trả lời đã lưu",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        queue.Setup(channel => channel.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);
        var handler = new FinishStudentInClassExamCommandHandler(context, queue.Object);

        var result = await handler.Handle(
            new FinishStudentInClassExamCommand(student.Id, shift.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        participant.Status.Should().Be("SUBMITTED");
        var submissions = await context.InClassExamSubmissions
            .Where(item => item.ShiftId == shift.Id && item.StudentId == student.Id && !item.IsFollowUp)
            .ToListAsync();
        submissions.Should().HaveCount(2);
        submissions.Single(item => item.QuestionId == questionIds[1]).Transcript.Should().BeEmpty();
        queue.Verify(channel => channel.EnqueueAsync(
            It.Is<GradingTask>(task => task.QuestionId == questionIds[1]),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "MF-05: Auto-submit phải phục hồi participant SUBMITTED nhưng chưa có submission")]
    public async Task AutoSubmit_RepairsSubmittedParticipantWithoutSubmissions()
    {
        using var context = CreateDbContext();
        var questionId = Guid.NewGuid();
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = Guid.NewGuid(),
            LecturerId = Guid.NewGuid(),
            ShiftName = "Ca dữ liệu lỗi cần phục hồi",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(-1),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = Guid.NewGuid(),
            AssignedQuestionId = questionId,
            AssignedQuestionIdsJson = $"[\"{questionId}\"]",
            Status = "SUBMITTED"
        });
        await context.SaveChangesAsync();

        var queue = new Mock<IGradingQueueChannel>();
        queue.Setup(channel => channel.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);

        var created = await InClassShiftAutoSubmit.SubmitMissingAsync(
            context, queue.Object, CancellationToken.None, shift.Id);

        created.Should().Be(1);
        (await context.InClassExamSubmissions.SingleAsync()).QuestionId.Should().Be(questionId);
        queue.Verify(channel => channel.EnqueueAsync(
            It.Is<GradingTask>(task => task.QuestionId == questionId),
            It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact(DisplayName = "MF-05: submissionsCount phải dựa trên bài thực tế, không dựa trên cờ SUBMITTED")]
    public async Task GetShift_SubmissionsCountDoesNotCountParticipantWithoutSubmission()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca kiểm tra thống kê",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(10),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            Status = "SUBMITTED"
        });
        await context.SaveChangesAsync();

        var result = await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(lecturer.Id, classEntity.Id), CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().ContainSingle();
        result.Value.Single().SubmissionsCount.Should().Be(0);
    }

    [Fact(DisplayName = "F-001: FinalizeInClassShiftGrades cấm Admin và Trưởng BM khác môn chốt điểm")]
    public async Task FinalizeInClassShiftGrades_WhenCalledByAdminOrUnassignedDeptHead_ReturnsLecturerNotAuthorized()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var admin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin@fpt.edu.vn",
            FullName = "Admin User",
            Role = UserRole.Admin,
            IsActive = true
        };
        var foreignHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "foreignhead@fpt.edu.vn",
            FullName = "Foreign Dept Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        context.Users.AddRange(admin, foreignHead);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz 1",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(-10),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED"
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var handler = new FinalizeInClassShiftGradesCommandHandler(context);

        // Act & Assert 1: Admin không được phép finalize
        var adminResult = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(admin.Id, shift.Id),
            CancellationToken.None);
        adminResult.IsSuccess.Should().BeFalse();
        adminResult.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);

        // Act & Assert 2: Trưởng BM khác môn không được phép finalize
        var foreignHeadResult = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(foreignHead.Id, shift.Id),
            CancellationToken.None);
        foreignHeadResult.IsSuccess.Should().BeFalse();
        foreignHeadResult.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact(DisplayName = "F-001: FinalizeInClassShiftGrades cấm Trưởng BM chốt điểm ca thi trong lớp")]
    public async Task FinalizeInClassShiftGrades_WhenCalledByDeptHead_ReturnsLecturerNotAuthorized()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var courseHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "coursehead@fpt.edu.vn",
            FullName = "Course Dept Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        context.Users.Add(courseHead);
        course.DepartmentHeadUserId = courseHead.Id;

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz Finalize",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(-10),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED"
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var handler = new FinalizeInClassShiftGradesCommandHandler(context);
        var result = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(courseHead.Id, shift.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact(DisplayName = "F-001: FinalizeInClassShiftGrades cho phép Giảng viên phụ trách ca chốt điểm")]
    public async Task FinalizeInClassShiftGrades_WhenCalledByAssignedLecturer_Succeeds()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz Finalize Lecturer",
            StartTime = DateTime.UtcNow.AddMinutes(-40),
            EndTime = DateTime.UtcNow.AddMinutes(-10),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED"
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var handler = new FinalizeInClassShiftGradesCommandHandler(context);
        var result = await handler.Handle(
            new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        shift.Status.Should().Be("FINALIZED");
        shift.IsLocked.Should().BeTrue();
    }

    [Fact(DisplayName = "F-005: AdjustInClassSubmissionScore tính điểm tổng thống nhất với Finalize khi có follow-up")]
    public async Task AdjustInClassSubmissionScore_WhenFollowUpPresent_TotalFinalScoreMatchesFinalizeScore()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Khái niệm DI trong .NET",
            Content = "Khái niệm DI trong .NET?",
            SampleAnswer = "Dependency Injection là design pattern...",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.PracticeQuestions.Add(question);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz Scoring Test",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED"
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = question.Id,
            AssignedQuestionIdsJson = $"[\"{question.Id}\"]",
            Status = "SUBMITTED"
        };
        context.InClassShiftParticipants.Add(participant);

        // Câu chính: điểm 4.0
        var mainSub = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            Transcript = "Câu trả lời chính",
            AiScore = 4.0m,
            FinalScore = 4.0m,
            Status = "AI_GRADED",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-20),
            GradedAt = DateTime.UtcNow.AddMinutes(-19)
        };
        // Câu phụ: điểm 8.0
        var fuSub = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            IsFollowUp = true,
            FollowUpIndex = 1,
            ParentSubmissionId = mainSub.Id,
            Transcript = "Câu trả lời phụ mở rộng",
            AiScore = 8.0m,
            FinalScore = 8.0m,
            Status = "AI_GRADED",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-15),
            GradedAt = DateTime.UtcNow.AddMinutes(-14)
        };
        context.InClassExamSubmissions.AddRange(mainSub, fuSub);
        await context.SaveChangesAsync();

        // Giảng viên hậu kiểm nâng điểm câu phụ lên 9.0
        var adjustValidator = new AdjustInClassSubmissionScoreCommandValidator();
        var adjustHandler = new AdjustInClassSubmissionScoreCommandHandler(context, adjustValidator);
        var adjustResult = await adjustHandler.Handle(
            new AdjustInClassSubmissionScoreCommand(lecturer.Id, fuSub.Id, 9.0m, "Hậu kiểm câu phụ"),
            CancellationToken.None);

        adjustResult.IsSuccess.Should().BeTrue();

        // participant.TotalFinalScore sau khi Adjust phải là Max(4.0, 9.0) = 9.0 (thay vì trung bình cộng (4+9)/2 = 6.5)
        var updatedParticipant = await context.InClassShiftParticipants.FindAsync(participant.Id);
        updatedParticipant!.TotalFinalScore.Should().Be(9.0m);

        // Finalize ca thi cũng phải giữ nguyên 9.0
        var finalizeHandler = new FinalizeInClassShiftGradesCommandHandler(context);
        var finalizeResult = await finalizeHandler.Handle(
            new FinalizeInClassShiftGradesCommand(lecturer.Id, shift.Id),
            CancellationToken.None);

        finalizeResult.IsSuccess.Should().BeTrue();
        var finalizedParticipant = await context.InClassShiftParticipants.FindAsync(participant.Id);
        finalizedParticipant!.TotalFinalScore.Should().Be(9.0m, "Điểm finalize phải khớp 100% với điểm sau khi hậu kiểm");
    }

    [Fact(DisplayName = "F-007: AdjustInClassSubmissionScore cấm Admin và Trưởng BM điều chỉnh điểm")]
    public async Task AdjustInClassSubmissionScore_WhenCalledByAdminOrDeptHead_ReturnsLecturerNotAuthorized()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var admin = new User
        {
            Id = Guid.NewGuid(),
            Email = "admin2@fpt.edu.vn",
            FullName = "Admin User 2",
            Role = UserRole.Admin,
            IsActive = true
        };
        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "depthead2@fpt.edu.vn",
            FullName = "Dept Head 2",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        context.Users.AddRange(admin, deptHead);

        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Câu hỏi F-007",
            Content = "Nội dung...",
            SampleAnswer = "Trả lời...",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.PracticeQuestions.Add(question);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz F007",
            StartTime = DateTime.UtcNow.AddMinutes(-30),
            EndTime = DateTime.UtcNow.AddMinutes(-5),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "CLOSED"
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = question.Id,
            AssignedQuestionIdsJson = $"[\"{question.Id}\"]",
            Status = "SUBMITTED"
        };
        context.InClassShiftParticipants.Add(participant);

        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            QuestionId = question.Id,
            IsFollowUp = false,
            FollowUpIndex = 0,
            Transcript = "Câu trả lời sinh viên",
            AiScore = 5.0m,
            FinalScore = 5.0m,
            Status = "AI_GRADED",
            SubmittedAt = DateTime.UtcNow.AddMinutes(-20),
            GradedAt = DateTime.UtcNow.AddMinutes(-19)
        };
        context.InClassExamSubmissions.Add(submission);
        await context.SaveChangesAsync();

        var adjustValidator = new AdjustInClassSubmissionScoreCommandValidator();
        var adjustHandler = new AdjustInClassSubmissionScoreCommandHandler(context, adjustValidator);

        // Admin cố tình sửa điểm -> Bị chặn
        var adminResult = await adjustHandler.Handle(
            new AdjustInClassSubmissionScoreCommand(admin.Id, submission.Id, 8.0m, "Admin sửa điểm"),
            CancellationToken.None);
        adminResult.IsSuccess.Should().BeFalse();
        adminResult.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);

        // Trưởng BM cố tình sửa điểm -> Bị chặn
        var deptHeadResult = await adjustHandler.Handle(
            new AdjustInClassSubmissionScoreCommand(deptHead.Id, submission.Id, 8.0m, "DeptHead sửa điểm"),
            CancellationToken.None);
        deptHeadResult.IsSuccess.Should().BeFalse();
        deptHeadResult.Error.Should().Be(InClassShiftErrors.LecturerNotAuthorized);
    }

    [Fact(DisplayName = "F-004: SubmitInClassShiftAnswer nộp lại cùng nội dung transcript trả về kết quả thành công idempotent")]
    public async Task SubmitInClassShiftAnswer_WhenIdempotentResubmit_SucceedsWithoutConflict()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var question = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            Title = "Câu hỏi nộp bài",
            Content = "Nội dung câu hỏi...",
            SampleAnswer = "Câu trả lời mẫu...",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };
        context.PracticeQuestions.Add(question);

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "PRN231 Quiz Submit Test",
            StartTime = DateTime.UtcNow.AddMinutes(-20),
            EndTime = DateTime.UtcNow.AddMinutes(20),
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);

        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = question.Id,
            AssignedQuestionIdsJson = $"[\"{question.Id}\"]",
            Status = "IN_PROGRESS"
        };
        context.InClassShiftParticipants.Add(participant);
        await context.SaveChangesAsync();

        var queueMock = new Mock<IGradingQueueChannel>();
        queueMock.Setup(q => q.EnqueueAsync(It.IsAny<GradingTask>(), It.IsAny<CancellationToken>()))
            .Returns(ValueTask.CompletedTask);

        var validator = new SubmitInClassShiftAnswerCommandValidator();
        var handler = new SubmitInClassShiftAnswerCommandHandler(context, queueMock.Object, validator);

        var command = new SubmitInClassShiftAnswerCommand(
            student.Id,
            shift.Id,
            question.Id,
            "Em xin trình bày về Dependency Injection trong ASP.NET Core.",
            false,
            null,
            0);

        // Lần 1: nộp thành công
        var result1 = await handler.Handle(command, CancellationToken.None);
        result1.IsSuccess.Should().BeTrue();

        // Lần 2: nộp lại cùng nội dung transcript (idempotent replay)
        var result2 = await handler.Handle(command, CancellationToken.None);
        result2.IsSuccess.Should().BeTrue();
        result2.Value!.SubmissionId.Should().Be(result1.Value!.SubmissionId);
    }

    [Fact(DisplayName = "MF-05 Question Images: Enter, Resume và GetById ánh xạ đầy đủ ImageUrl và ImageDescription")]
    public async Task EnterResumeAndGetById_ProjectsQuestionImageUrlAndDescription()
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, course, classEntity) = await SeedBaseDataAsync(context);

        var imageQuestion = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi có sơ đồ kiến trúc",
            Content = "Phân tích sơ đồ Clean Architecture bên dưới.",
            SampleAnswer = "Domain ở trung tâm, Application chứa use cases, Infrastructure & API phụ thuộc vào trong.",
            KeyPoints = "[\"Domain\", \"Dependency Rule\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Analyze,
            ImageUrl = "/uploads/questions/202611/arch.png",
            ImageDescription = "Sơ đồ Clean Architecture 4 tầng",
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        var textOnlyQuestion = new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi thuần văn bản",
            Content = "Giải thích nguyên lý Dependency Inversion.",
            SampleAnswer = "Các module cấp cao không nên phụ thuộc vào module cấp thấp; cả hai nên phụ thuộc vào abstraction.",
            KeyPoints = "[\"DIP\", \"Abstraction\"]",
            Difficulty = QuestionDifficulty.Medium,
            BloomLevel = BloomLevel.Understand,
            ImageUrl = null,
            ImageDescription = null,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        };

        context.PracticeQuestions.AddRange(imageQuestion, textOnlyQuestion);

        var secret = TotpPasswordHelper.GenerateSecretKey(32);
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca thi có hình minh họa",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 20,
            TotalQuestionsPerStudent = 2,
            QuestionPoolMode = InClassShiftPoolConfig.AllCourseBank,
            SelectedDifficultiesJson = "[\"easy\",\"medium\",\"hard\"]",
            TotpSecretKey = secret,
            Status = "IN_PROGRESS",
            IsLocked = false
        };
        context.InClassExamShifts.Add(shift);
        await context.SaveChangesAsync();

        var otp = TotpPasswordHelper.GenerateCode(secret);
        var queueMock = new Mock<IGradingQueueChannel>();

        // 1. EnterInClassShiftCommandHandler
        var enterResult = await new EnterInClassShiftCommandHandler(
                context,
                new EnterInClassShiftCommandValidator(),
                queueMock.Object)
            .Handle(new EnterInClassShiftCommand(student.Id, shift.Id, otp), CancellationToken.None);

        enterResult.IsSuccess.Should().BeTrue();
        enterResult.Value!.AssignedQuestions.Should().NotBeNull().And.HaveCount(2);

        var enterImgDto = enterResult.Value.AssignedQuestions!.Single(q => q.QuestionId == imageQuestion.Id);
        enterImgDto.ImageUrl.Should().Be("/uploads/questions/202611/arch.png");
        enterImgDto.ImageDescription.Should().Be("Sơ đồ Clean Architecture 4 tầng");

        var enterTextDto = enterResult.Value.AssignedQuestions!.Single(q => q.QuestionId == textOnlyQuestion.Id);
        enterTextDto.ImageUrl.Should().BeNull();
        enterTextDto.ImageDescription.Should().BeNull();

        enterResult.Value.AssignedQuestion.Should().NotBeNull();
        enterResult.Value.AssignedQuestion!.Should().Be(
            enterResult.Value.AssignedQuestions!.First(q => q.QuestionId == enterResult.Value.AssignedQuestionId));

        // 2. ResumeInClassShiftCommandHandler
        var resumeResult = await new ResumeInClassShiftCommandHandler(context, queueMock.Object)
            .Handle(new ResumeInClassShiftCommand(student.Id, shift.Id), CancellationToken.None);

        resumeResult.IsSuccess.Should().BeTrue();
        resumeResult.Value!.AssignedQuestions.Should().NotBeNull().And.HaveCount(2);

        var resumeImgDto = resumeResult.Value.AssignedQuestions!.Single(q => q.QuestionId == imageQuestion.Id);
        resumeImgDto.ImageUrl.Should().Be("/uploads/questions/202611/arch.png");
        resumeImgDto.ImageDescription.Should().Be("Sơ đồ Clean Architecture 4 tầng");

        var resumeTextDto = resumeResult.Value.AssignedQuestions!.Single(q => q.QuestionId == textOnlyQuestion.Id);
        resumeTextDto.ImageUrl.Should().BeNull();
        resumeTextDto.ImageDescription.Should().BeNull();

        resumeResult.Value.AssignedQuestion.Should().Be(
            resumeResult.Value.AssignedQuestions!.First(q => q.QuestionId == resumeResult.Value.AssignedQuestionId));

        // 3. GetInClassShiftByIdQueryHandler (cả sinh viên lẫn giảng viên)
        foreach (var actorId in new[] { student.Id, lecturer.Id })
        {
            var detailResult = await new GetInClassShiftByIdQueryHandler(context)
                .Handle(new GetInClassShiftByIdQuery(actorId, shift.Id), CancellationToken.None);

            detailResult.IsSuccess.Should().BeTrue();
            var participantDto = detailResult.Value!.Participants.Should().ContainSingle().Subject;
            participantDto.AssignedQuestions.Should().NotBeNull().And.HaveCount(2);

            var detailImgDto = participantDto.AssignedQuestions!.Single(q => q.QuestionId == imageQuestion.Id);
            detailImgDto.ImageUrl.Should().Be("/uploads/questions/202611/arch.png");
            detailImgDto.ImageDescription.Should().Be("Sơ đồ Clean Architecture 4 tầng");

            var detailTextDto = participantDto.AssignedQuestions!.Single(q => q.QuestionId == textOnlyQuestion.Id);
            detailTextDto.ImageUrl.Should().BeNull();
            detailTextDto.ImageDescription.Should().BeNull();

            participantDto.AssignedQuestion.Should().Be(
                participantDto.AssignedQuestions!.First(q => q.QuestionId == participantDto.AssignedQuestionId));
        }
    }

    [Fact(DisplayName = "MF-05 Consistency: Chỉ chấp nhận ClassEnrollment.Status == 'enrolled', từ chối hoặc loại trừ trạng thái 'ACTIVE' ở cả 6 handlers")]
    public async Task EnrollmentStatus_MustStrictlyRequireEnrolled_AndRejectActiveDrift()
    {
        using var context = CreateDbContext();
        var (lecturer, enrolledStudent, activeDriftStudent, course, courseClass) = await SeedBaseDataAsync(context);

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };
        context.Semesters.Add(semester);
        course.SemesterId = semester.Id;

        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = courseClass.Id,
            StudentId = activeDriftStudent.Id,
            Status = "ACTIVE"
        });

        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = courseClass.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca kiểm tra consistency",
            TotpSecretKey = "SECRET123456",
            Status = "ACTIVE",
            StartTime = DateTime.UtcNow.AddMinutes(-10),
            EndTime = DateTime.UtcNow.AddMinutes(30)
        };
        context.InClassExamShifts.Add(shift);

        var questionId = Guid.NewGuid();
        context.InClassExamSubmissions.Add(new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = activeDriftStudent.Id,
            QuestionId = questionId,
            Transcript = "Bài nộp kiểm tra trạng thái enrollment",
            Status = "SUBMITTED",
            SubmittedAt = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        // 1. MarkInClassParticipantAbsentCommandHandler rejects "ACTIVE"
        var markAbsentResult = await new OralExamination.Application.Features.InClassShifts.Commands.MarkInClassParticipantAbsent.MarkInClassParticipantAbsentCommandHandler(context)
            .Handle(
                new OralExamination.Application.Features.InClassShifts.Commands.MarkInClassParticipantAbsent.MarkInClassParticipantAbsentCommand(
                    lecturer.Id, shift.Id, activeDriftStudent.Id),
                CancellationToken.None);
        markAbsentResult.IsSuccess.Should().BeFalse();
        markAbsentResult.Error.Should().Contain(InClassShiftErrors.StudentNotEnrolled);

        // 2. GetInClassShiftByIdQueryHandler rejects "ACTIVE" student and accepts "enrolled" student
        var getByIdActive = await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(activeDriftStudent.Id, shift.Id), CancellationToken.None);
        getByIdActive.IsSuccess.Should().BeFalse();
        getByIdActive.Error.Should().Be(InClassShiftErrors.StudentNotEnrolled);

        var getByIdEnrolled = await new GetInClassShiftByIdQueryHandler(context)
            .Handle(new GetInClassShiftByIdQuery(enrolledStudent.Id, shift.Id), CancellationToken.None);
        getByIdEnrolled.IsSuccess.Should().BeTrue();

        // 3. GetInClassShiftsByClassQueryHandler rejects "ACTIVE" student and accepts "enrolled" student
        var byClassActive = await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(activeDriftStudent.Id, courseClass.Id), CancellationToken.None);
        byClassActive.IsSuccess.Should().BeFalse();
        byClassActive.Error.Should().Be(InClassShiftErrors.StudentNotEnrolled);

        var byClassEnrolled = await new GetInClassShiftsByClassQueryHandler(context)
            .Handle(new GetInClassShiftsByClassQuery(enrolledStudent.Id, courseClass.Id), CancellationToken.None);
        byClassEnrolled.IsSuccess.Should().BeTrue();
        byClassEnrolled.Value.Should().ContainSingle(s => s.Id == shift.Id);

        // 4. GetMyInClassShiftsQueryHandler excludes "ACTIVE" student and includes "enrolled" student
        var myShiftsActive = await new GetMyInClassShiftsQueryHandler(context)
            .Handle(new GetMyInClassShiftsQuery(activeDriftStudent.Id), CancellationToken.None);
        myShiftsActive.IsSuccess.Should().BeTrue();
        myShiftsActive.Value.Should().BeEmpty();

        var myShiftsEnrolled = await new GetMyInClassShiftsQueryHandler(context)
            .Handle(new GetMyInClassShiftsQuery(enrolledStudent.Id), CancellationToken.None);
        myShiftsEnrolled.IsSuccess.Should().BeTrue();
        myShiftsEnrolled.Value.Should().ContainSingle(s => s.Id == shift.Id);

        // 5. GetStudentInClassSubmissionQueryHandler rejects "ACTIVE" student without participant record
        var submissionActive = await new GetStudentInClassSubmissionQueryHandler(context)
            .Handle(new GetStudentInClassSubmissionQuery(activeDriftStudent.Id, shift.Id), CancellationToken.None);
        submissionActive.IsSuccess.Should().BeFalse();
        submissionActive.Error.Should().Be(InClassShiftErrors.StudentNotEnrolled);

        // 6. ExportInClassShiftGradesQueryHandler excludes unparticipated "ACTIVE" enrollment while including "enrolled"
        context.InClassExamSubmissions.RemoveRange(context.InClassExamSubmissions);
        await context.SaveChangesAsync();

        InClassShiftGradeReport? capturedReport = null;
        var exporterMock = new Mock<IInClassShiftReportExporter>();
        exporterMock.Setup(e => e.ExportExcel(It.IsAny<InClassShiftGradeReport>()))
            .Callback<InClassShiftGradeReport>(r => capturedReport = r)
            .Returns([1, 2, 3]);

        var exportResult = await new OralExamination.Application.Features.InClassShifts.Queries.ExportInClassShiftGrades.ExportInClassShiftGradesQueryHandler(context, exporterMock.Object)
            .Handle(
                new OralExamination.Application.Features.InClassShifts.Queries.ExportInClassShiftGrades.ExportInClassShiftGradesQuery(
                    lecturer.Id, shift.Id),
                CancellationToken.None);
        exportResult.IsSuccess.Should().BeTrue();
        capturedReport.Should().NotBeNull();
        capturedReport!.Rows.Should().ContainSingle(r => r.StudentCode == enrolledStudent.StudentCode);
        capturedReport.Rows.Should().NotContain(r => r.StudentCode == activeDriftStudent.StudentCode);
    }

    [Fact]
    public async Task OralBlueprint_ValidatesTotalsAndKeepsCourseBankFollowUps()
    {
        using var context = CreateDbContext();
        var (lecturer, _, _, course, classEntity) = await SeedBaseDataAsync(context);
        context.PracticeQuestions.Add(new PracticeQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            RubricId = Guid.NewGuid(),
            Title = "Câu hỏi mẫu ngân hàng môn",
            Content = "Giải thích nguyên lý SOLID trong thiết kế hướng đối tượng?",
            SampleAnswer = "SOLID gồm 5 nguyên lý giúp mã nguồn dễ bảo trì, mở rộng và kiểm thử độc lập.",
            KeyPoints = "[\"SRP\", \"DIP\"]",
            Difficulty = QuestionDifficulty.Easy,
            BloomLevel = BloomLevel.Understand,
            ApprovalStatus = ApprovalStatus.Approved,
            IsActive = true
        });
        await context.SaveChangesAsync();
        var validator = new CreateInClassShiftCommandValidator();
        var handler = new CreateInClassShiftCommandHandler(context, validator);

        var startTime = DateTime.UtcNow.AddMinutes(5);
        var endTime = startTime.AddMinutes(45);
        var command = new CreateInClassShiftCommand(lecturer.Id, classEntity.Id, "Vấn đáp", startTime, endTime,
            HasFollowUp: true, Blueprint: [new("Phần 1", 20, [], 1)]);
        var invalid = await handler.Handle(command with { ExamDurationMinutes = 19 }, CancellationToken.None);
        invalid.IsSuccess.Should().BeFalse();
        var result = await handler.Handle(command, CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        result.Value!.HasFollowUp.Should().BeTrue();
        result.Value.Blueprint!.Single().QuestionCount.Should().Be(1);
    }

    [Theory]
    [InlineData(false, false, "GRADED")]
    [InlineData(true, false, "GRADED")]
    [InlineData(true, true, "SUBMITTED")]
    public async Task FinishStudentExam_OnlyWaitsForSubmittedAnswers(bool includeFollowUp, bool pending, string expected)
    {
        using var context = CreateDbContext();
        var (lecturer, student, _, _, classEntity) = await SeedBaseDataAsync(context);
        var questionIds = new[] { Guid.NewGuid(), Guid.NewGuid() };
        var shift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classEntity.Id,
            LecturerId = lecturer.Id,
            ShiftName = "Ca kiểm tra finish an toàn",
            StartTime = DateTime.UtcNow.AddMinutes(-5),
            EndTime = DateTime.UtcNow.AddMinutes(30),
            ExamDurationMinutes = 20,
            HasFollowUp = true, MaxFollowUpQuestions = 2,
            TotpSecretKey = TotpPasswordHelper.GenerateSecretKey(32),
            Status = "IN_PROGRESS"
        };
        var participant = new InClassShiftParticipant
        {
            Id = Guid.NewGuid(),
            ShiftId = shift.Id,
            StudentId = student.Id,
            AssignedQuestionId = questionIds[0],
            AssignedQuestionIdsJson = $"[\"{questionIds[0]}\",\"{questionIds[1]}\"]",
            JoinedAt = DateTime.UtcNow.AddMinutes(-2),
            Status = "IN_PROGRESS"
        };
        context.InClassExamShifts.Add(shift);
        context.InClassShiftParticipants.Add(participant);
        foreach (var id in questionIds)
        {
            var main = new InClassExamSubmission
            {
                Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, QuestionId = id,
                Transcript = "Câu chính", AiScore = 5m, Status = "AI_GRADED", SubmittedAt = DateTime.UtcNow,
                FollowUpPrompt = "Hãy giải thích thêm."
            };
            context.InClassExamSubmissions.Add(main);
            if (includeFollowUp)
                context.InClassExamSubmissions.Add(new InClassExamSubmission
                {
                    Id = Guid.NewGuid(), ShiftId = shift.Id, StudentId = student.Id, QuestionId = id,
                    Transcript = "Câu phụ", IsFollowUp = true, ParentSubmissionId = main.Id, FollowUpIndex = 1,
                    Status = pending ? "SUBMITTED" : "AI_GRADED", AiScore = pending ? null : 7m,
                    SubmittedAt = DateTime.UtcNow
                });
        }
        await context.SaveChangesAsync();
        var queue = new Mock<IGradingQueueChannel>();
        var result = await new FinishStudentInClassExamCommandHandler(context, queue.Object).Handle(
            new FinishStudentInClassExamCommand(student.Id, shift.Id), CancellationToken.None);
        result.IsSuccess.Should().BeTrue(result.Error);
        var saved = await context.InClassShiftParticipants.AsNoTracking().SingleAsync(p => p.Id == participant.Id);
        saved.Status.Should().Be(expected);
        saved.FinishedAt.Should().NotBeNull();
        queue.VerifyNoOtherCalls();
    }
}
