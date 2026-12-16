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
using OralExamination.Application.Features.AcademicHierarchy.Commands.AssignDepartmentHead;
using OralExamination.Application.Features.AcademicHierarchy.Commands.AssignLecturersToCourse;
using OralExamination.Application.Features.AcademicHierarchy.Commands.CreateClass;
using OralExamination.Application.Features.AcademicHierarchy.Commands.DeleteClass;
using OralExamination.Application.Features.AcademicHierarchy.Commands.JoinClass;
using OralExamination.Application.Features.AcademicHierarchy.Commands.ResetClassPassword;
using OralExamination.Application.Features.AcademicHierarchy.Commands.UpdateClass;
using OralExamination.Application.Features.AcademicHierarchy.DTOs;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetClassDetail;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetCourseLecturers;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetLecturerClasses;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetStudentMyClasses;
using OralExamination.Application.Features.AcademicHierarchy.Queries.SearchAvailableClasses;
using OralExamination.Application.Features.Courses.Commands.CreateCourse;
using OralExamination.Application.Features.Courses.Commands.CreateCourseClo;
using OralExamination.Application.Features.Courses.Commands.UpdateCourse;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;
using OralExamination.Application.Features.Semesters.Queries.GetAcademicClasses;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.AcademicHierarchy;

public class AcademicHierarchyTests
{
    private readonly IPasswordHasher _passwordHasher = new Pbkdf2PasswordHasher();

    private OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new OralExamDbContext(options);
    }

    private static (Semester semester, Course course, User deptHead, User lecturer, User student) SeedBaseData(OralExamDbContext context)
    {
        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };

        var deptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "head@fpt.edu.vn",
            FullName = "Department Head User",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };

        var lecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer@fpt.edu.vn",
            FullName = "Lecturer User",
            Role = UserRole.Lecturer,
            IsActive = true
        };

        var student = new User
        {
            Id = Guid.NewGuid(),
            Email = "student@fpt.edu.vn",
            FullName = "Student User",
            StudentCode = "SE180001",
            Role = UserRole.Student,
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "Cross-Platform .NET Development",
            SemesterId = semester.Id,
            DepartmentHeadUserId = null,
            IsActive = true
        };

        context.Semesters.Add(semester);
        context.Users.AddRange(deptHead, lecturer, student);
        context.Courses.Add(course);
        context.SaveChanges();

        return (semester, course, deptHead, lecturer, student);
    }

    #region 1. AssignDepartmentHead Tests

    [Fact(DisplayName = "1.1. Admin gán Trưởng BM thành công -> Cập nhật DepartmentHeadUserId")]
    public async Task AssignDepartmentHead_With_Valid_Data_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (_, course, deptHead, _, _) = SeedBaseData(context);

        var validator = new AssignDepartmentHeadCommandValidator();
        var handler = new AssignDepartmentHeadCommandHandler(context, validator);

        var command = new AssignDepartmentHeadCommand(course.Id, deptHead.Id, "admin");
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.CourseId.Should().Be(course.Id);
        result.Value.DepartmentHeadUserId.Should().Be(deptHead.Id);
        result.Value.DepartmentHeadName.Should().Be(deptHead.FullName);

        var updatedCourse = await context.Courses.FindAsync(course.Id);
        updatedCourse!.DepartmentHeadUserId.Should().Be(deptHead.Id);
    }

    [Fact(DisplayName = "1.2. Admin gán Trưởng BM thất bại khi Course không tồn tại")]
    public async Task AssignDepartmentHead_Course_Not_Found_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (_, _, deptHead, _, _) = SeedBaseData(context);

        var validator = new AssignDepartmentHeadCommandValidator();
        var handler = new AssignDepartmentHeadCommandHandler(context, validator);

        var command = new AssignDepartmentHeadCommand(Guid.NewGuid(), deptHead.Id, "admin");
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Không tìm thấy môn học");
    }

    [Fact(DisplayName = "1.3. Admin gán Trưởng BM thất bại khi User không có role department_head")]
    public async Task AssignDepartmentHead_With_Invalid_Role_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (_, course, _, _, student) = SeedBaseData(context);

        var validator = new AssignDepartmentHeadCommandValidator();
        var handler = new AssignDepartmentHeadCommandHandler(context, validator);

        var command = new AssignDepartmentHeadCommand(course.Id, student.Id, "admin");
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("không có vai trò Trưởng bộ môn");
    }

    [Fact(DisplayName = "1.4. Validator chặn CourseId hoặc DepartmentHeadUserId rỗng")]
    public async Task AssignDepartmentHead_Validation_Failure()
    {
        await using var context = CreateDbContext();
        var validator = new AssignDepartmentHeadCommandValidator();
        var handler = new AssignDepartmentHeadCommandHandler(context, validator);

        var command = new AssignDepartmentHeadCommand(Guid.Empty, Guid.Empty);
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().NotBeNullOrWhiteSpace();
    }

    #endregion

    #region 2. AssignLecturersToCourse Tests

    [Fact(DisplayName = "2.1. Trưởng BM phân công danh sách Giảng viên thành công -> Lưu CourseLecturer")]
    public async Task AssignLecturersToCourse_With_Valid_Lecturers_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;

        var lecturer2 = new User
        {
            Id = Guid.NewGuid(),
            Email = "lecturer2@fpt.edu.vn",
            FullName = "Lecturer User 2",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(lecturer2);
        await context.SaveChangesAsync();

        var validator = new AssignLecturersToCourseCommandValidator();
        var handler = new AssignLecturersToCourseCommandHandler(context, validator);

        var command = new AssignLecturersToCourseCommand(
            course.Id,
            new List<Guid> { lecturer.Id, lecturer2.Id },
            deptHead.Id,
            semester.Id,
            "department_head");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.AssignedCount.Should().Be(2);
        result.Value.Lecturers.Should().HaveCount(2);

        var assigned = await context.CourseLecturers
            .Where(cl => cl.CourseId == course.Id)
            .ToListAsync();

        assigned.Should().HaveCount(2);
        assigned.Should().OnlyContain(cl => cl.IsActive);
    }

    [Fact(DisplayName = "2.2. Trưởng BM phân công thất bại khi danh sách có role không phải lecturer")]
    public async Task AssignLecturersToCourse_With_Non_Lecturer_Role_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, student) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;
        await context.SaveChangesAsync();

        var validator = new AssignLecturersToCourseCommandValidator();
        var handler = new AssignLecturersToCourseCommandHandler(context, validator);

        var command = new AssignLecturersToCourseCommand(
            course.Id,
            new List<Guid> { lecturer.Id, student.Id }, // student is not lecturer
            deptHead.Id,
            semester.Id,
            "department_head");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("không có vai trò Giảng viên");
    }

    [Fact(DisplayName = "2.3. Trưởng BM phân công thất bại khi User ID không tồn tại")]
    public async Task AssignLecturersToCourse_User_Not_Found_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, _, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;
        await context.SaveChangesAsync();

        var validator = new AssignLecturersToCourseCommandValidator();
        var handler = new AssignLecturersToCourseCommandHandler(context, validator);

        var command = new AssignLecturersToCourseCommand(
            course.Id,
            new List<Guid> { Guid.NewGuid() },
            deptHead.Id,
            semester.Id,
            "department_head");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Một số giảng viên không tồn tại");
    }

    [Fact(DisplayName = "2.4. Phân công lại giảng viên đã được gán trước đó -> Kích hoạt lại IsActive = true")]
    public async Task AssignLecturersToCourse_Reactivate_Existing_Assignment()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;

        var existingCl = new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            SemesterId = semester.Id,
            IsActive = false, // previously deactivated
            AssignedAt = DateTime.UtcNow.AddDays(-10),
            CreatedAt = DateTime.UtcNow.AddDays(-10),
            UpdatedAt = DateTime.UtcNow.AddDays(-10)
        };
        context.CourseLecturers.Add(existingCl);
        await context.SaveChangesAsync();

        var validator = new AssignLecturersToCourseCommandValidator();
        var handler = new AssignLecturersToCourseCommandHandler(context, validator);

        var command = new AssignLecturersToCourseCommand(
            course.Id,
            new List<Guid> { lecturer.Id },
            deptHead.Id,
            semester.Id,
            "department_head");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.AssignedCount.Should().Be(1);

        var reloaded = await context.CourseLecturers.FindAsync(existingCl.Id);
        reloaded!.IsActive.Should().BeTrue();
    }

    #endregion

    #region 3. CreateClass Tests

    [Fact(DisplayName = "3.1. Giảng viên tạo lớp học có JoinCode & Password băm thành công")]
    public async Task CreateClass_With_JoinCode_And_Password_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);

        context.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            SemesterId = semester.Id,
            IsActive = true
        });
        await context.SaveChangesAsync();

        var validator = new CreateClassCommandValidator();
        var handler = new CreateClassCommandHandler(context, _passwordHasher, validator);

        var command = new CreateClassCommand(
            Code: "SE1802-NET",
            Name: "Lớp SE1802 .NET Web API",
            CourseId: course.Id,
            SemesterId: semester.Id,
            LecturerId: lecturer.Id,
            JoinCode: "JOIN1802",
            Password: "SecurePassword123!",
            MaxStudents: 30,
            AllowSelfEnrollment: true,
            IsJoinEnabled: true);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.Code.Should().Be("SE1802-NET");
        result.Value.Name.Should().Be("Lớp SE1802 .NET Web API");
        result.Value.JoinCode.Should().Be("JOIN1802");
        result.Value.HasPassword.Should().BeTrue();
        result.Value.JoinPassword.Should().Be("SecurePassword123!");
        typeof(Class).GetProperty("JoinPasswordPlain").Should().BeNull();
        typeof(ClassDetailDto).GetProperty("JoinPassword").Should().NotBeNull();
        typeof(LecturerClassItemDto).GetProperty("JoinPassword").Should().BeNull();

        var savedClass = await context.Classes.FindAsync(result.Value.Id);
        savedClass.Should().NotBeNull();
        savedClass!.JoinPasswordHash.Should().NotBeNull();
        savedClass.JoinPasswordHash.Should().NotBe("SecurePassword123!");
        _passwordHasher.Verify("SecurePassword123!", savedClass.JoinPasswordHash!).Should().BeTrue();
    }

    [Fact(DisplayName = "3.2. Giảng viên tạo lớp không truyền JoinCode -> Sinh JoinCode tự động")]
    public async Task CreateClass_Without_JoinCode_Should_Auto_Generate()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);

        context.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            SemesterId = semester.Id,
            IsActive = true
        });
        await context.SaveChangesAsync();

        var validator = new CreateClassCommandValidator();
        var handler = new CreateClassCommandHandler(context, _passwordHasher, validator);

        var command = new CreateClassCommand(
            Code: "SE1803-NET",
            Name: "Lớp SE1803 .NET",
            CourseId: course.Id,
            SemesterId: semester.Id,
            LecturerId: lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.JoinCode.Should().NotBeNullOrWhiteSpace();
        result.Value.JoinCode.Length.Should().Be(8);
        result.Value.HasPassword.Should().BeFalse();
    }

    [Fact(DisplayName = "3.3. Giảng viên tạo lớp trùng mã Code -> Báo lỗi đã tồn tại")]
    public async Task CreateClass_Duplicate_Code_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);

        context.CourseLecturers.Add(new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            SemesterId = semester.Id,
            IsActive = true
        });

        var existingClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1801-NET",
            Name = "Lớp SE1801-NET",
            JoinCode = "SE1801NET",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id
        };
        context.Classes.Add(existingClass);
        await context.SaveChangesAsync();

        var validator = new CreateClassCommandValidator();
        var handler = new CreateClassCommandHandler(context, _passwordHasher, validator);

        var command = new CreateClassCommand(
            Code: "se1801-net", // duplicate case-insensitive
            Name: "Trùng mã lớp",
            CourseId: course.Id,
            SemesterId: semester.Id,
            LecturerId: lecturer.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("Mã lớp học đã tồn tại");
    }

    [Fact(DisplayName = "3.4. Giảng viên chưa được Trưởng BM phân công vào course_lecturers gọi CreateClass -> Bị chặn FORBIDDEN")]
    public async Task CreateClass_Unassigned_Lecturer_Should_Return_Forbidden()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, _) = SeedBaseData(context);

        var validator = new CreateClassCommandValidator();
        var handler = new CreateClassCommandHandler(context, _passwordHasher, validator);

        var command = new CreateClassCommand(
            Code: "SE1804-UNASSIGNED",
            Name: "Lớp chưa được phân công",
            CourseId: course.Id,
            SemesterId: semester.Id,
            LecturerId: lecturer.Id,
            ActorRole: "lecturer");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("FORBIDDEN");
    }

    [Fact(DisplayName = "3.5. ClassesController.CreateClass chặn 403 Forbidden khi giảng viên cố tình truyền LecturerId của giảng viên khác")]
    public async Task ClassesController_CreateClass_Impersonating_Another_Lecturer_Should_Return_403()
    {
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);

        var callerLecturerId = Guid.NewGuid();
        var otherLecturerId = Guid.NewGuid();

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, callerLecturerId.ToString()),
                    new Claim(ClaimTypes.Role, "lecturer")
                ], "TestAuth"))
            }
        };

        var request = new CreateClassRequest(
            Code: "SE1899-IMP",
            Name: "Lớp mạo danh",
            CourseId: Guid.NewGuid(),
            SemesterId: Guid.NewGuid(),
            LecturerId: otherLecturerId);

        var actionResult = await controller.CreateClass(request);

        var objectResult = actionResult.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        senderMock.Verify(s => s.Send(It.IsAny<CreateClassCommand>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    #endregion

    #region 4. JoinClass Tests

    [Fact(DisplayName = "4.1. Sinh viên join lớp đúng code & password thành công -> JoinedViaCode = true")]
    public async Task JoinClass_With_Correct_Code_And_Password_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var passwordHash = _passwordHasher.Hash("Secret123!");
        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1804-NET",
            Name = "Lớp SE1804-NET",
            JoinCode = "SE1804CODE",
            JoinPasswordHash = passwordHash,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "se1804code", "Secret123!");
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value.ClassId.Should().Be(targetClass.Id);
        result.Value.Status.Should().Be("enrolled");

        var enrollment = await context.ClassEnrollments
            .FirstOrDefaultAsync(e => e.ClassId == targetClass.Id && e.StudentId == student.Id);

        enrollment.Should().NotBeNull();
        enrollment!.JoinedViaCode.Should().BeTrue();
        enrollment.JoinMethod.Should().Be("PASSWORD");
        enrollment.Status.Should().Be("enrolled");
    }

    [Fact(DisplayName = "4.2. Sinh viên join lớp sai password -> Báo lỗi INVALID_PASSWORD")]
    public async Task JoinClass_With_Wrong_Password_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var passwordHash = _passwordHasher.Hash("Secret123!");
        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1805-NET",
            Name = "Lớp SE1805-NET",
            JoinCode = "SE1805CODE",
            JoinPasswordHash = passwordHash,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "SE1805CODE", "WrongPassword!");
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("INVALID_PASSWORD");
    }

    [Fact(DisplayName = "4.3. Sinh viên join lớp bị khóa is_join_enabled = false -> Báo lỗi JOIN_DISABLED")]
    public async Task JoinClass_When_Join_Disabled_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1806-NET",
            Name = "Lớp SE1806-NET",
            JoinCode = "SE1806CODE",
            IsJoinEnabled = false, // Lock join
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "SE1806CODE", null);
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("JOIN_DISABLED");
    }

    [Fact(DisplayName = "4.4. Sinh viên đã ghi danh cố join lại -> Báo lỗi ALREADY_ENROLLED")]
    public async Task JoinClass_Already_Enrolled_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1807-NET",
            Name = "Lớp SE1807-NET",
            JoinCode = "SE1807CODE",
            IsJoinEnabled = true,
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(targetClass);

        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = targetClass.Id,
            StudentId = student.Id,
            Status = "enrolled",
            JoinedViaCode = true,
            JoinMethod = "PASSWORD"
        };
        context.ClassEnrollments.Add(enrollment);
        await context.SaveChangesAsync();

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "SE1807CODE", null);
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("ALREADY_ENROLLED");
    }

    [Fact(DisplayName = "4.5. Sinh viên join lớp không tồn tại -> Báo lỗi NOT_FOUND")]
    public async Task JoinClass_Not_Found_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (_, _, _, _, student) = SeedBaseData(context);

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "NONEXISTENT", null);
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("NOT_FOUND");
    }

    [Fact(DisplayName = "4.6. Sinh viên join lớp không đặt mật khẩu -> Thành công")]
    public async Task JoinClass_Without_Password_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1808-NET",
            Name = "Lớp SE1808-NET",
            JoinCode = "SE1808CODE",
            JoinPasswordHash = null, // No password
            IsJoinEnabled = true,
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var validator = new JoinClassCommandValidator();
        var handler = new JoinClassCommandHandler(context, _passwordHasher, validator);

        var command = new JoinClassCommand(student.Id, "SE1808CODE", null);
        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.ClassId.Should().Be(targetClass.Id);
    }

    #endregion

    #region 5. Queries Tests

    [Fact(DisplayName = "5.1. GetCourseLecturers trả về danh sách giảng viên của môn học")]
    public async Task GetCourseLecturers_Should_Return_List()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;

        var cl = new CourseLecturer
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            SemesterId = semester.Id,
            IsActive = true
        };
        context.CourseLecturers.Add(cl);
        await context.SaveChangesAsync();

        var handler = new GetCourseLecturersQueryHandler(context);
        var query = new GetCourseLecturersQuery(course.Id, deptHead.Id, semester.Id);
        var result = await handler.Handle(query, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().HaveCount(1);
        result.Value[0].LecturerId.Should().Be(lecturer.Id);
        result.Value[0].FullName.Should().Be(lecturer.FullName);
    }

    [Fact(DisplayName = "5.2. GetStudentMyClasses trả về danh sách lớp học của sinh viên")]
    public async Task GetStudentMyClasses_Should_Return_List()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1809-NET",
            Name = "Lớp SE1809-NET",
            JoinCode = "SE1809CODE",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id
        };
        context.Classes.Add(targetClass);

        var enrollment = new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = targetClass.Id,
            StudentId = student.Id,
            Status = "enrolled",
            JoinedViaCode = true,
            JoinMethod = "PASSWORD"
        };
        context.ClassEnrollments.Add(enrollment);
        await context.SaveChangesAsync();

        var handler = new GetStudentMyClassesQueryHandler(context);
        var query = new GetStudentMyClassesQuery(student.Id);
        var result = await handler.Handle(query, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().HaveCount(1);
        result.Value[0].ClassId.Should().Be(targetClass.Id);
        result.Value[0].ClassCode.Should().Be("SE1809-NET");

        course.IsActive = false;
        await context.SaveChangesAsync();
        var afterCourseDisabled = await handler.Handle(query, CancellationToken.None);
        afterCourseDisabled.Value.Should().BeEmpty();
    }

    [Fact(DisplayName = "5.3. GetLecturerClasses ẩn lớp thuộc môn đã ngừng hoạt động")]
    public async Task GetLecturerClasses_Should_Hide_Inactive_Academic_Context()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, _) = SeedBaseData(context);
        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1810-CSD",
            Name = "Lớp SE1810-CSD",
            JoinCode = "SE1810CSD",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsActive = true
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var handler = new GetLecturerClassesQueryHandler(context);
        var activeResult = await handler.Handle(
            new GetLecturerClassesQuery(LecturerId: lecturer.Id),
            CancellationToken.None);
        activeResult.Value.Should().ContainSingle(item => item.ClassId == targetClass.Id);

        course.IsActive = false;
        await context.SaveChangesAsync();
        var inactiveResult = await handler.Handle(
            new GetLecturerClassesQuery(LecturerId: lecturer.Id),
            CancellationToken.None);
        inactiveResult.Value.Should().BeEmpty();
    }

    #endregion

    #region 6. Controller HTTP Action Tests

    [Fact(DisplayName = "6.1. ClassesController.CreateClass trả về 201 Created")]
    public async Task ClassesController_CreateClass_Should_Return_201()
    {
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);

        var responseDto = new CreateClassResponseDto(
            Guid.NewGuid(), "SE1810-NET", "Lớp SE1810", "JOIN1810",
            Guid.NewGuid(), "PRN231", "Cross-Platform .NET",
            Guid.NewGuid(), "FA26",
            Guid.NewGuid(), "Lecturer Name",
            35, true, true, true, DateTime.UtcNow);

        senderMock
            .Setup(s => s.Send(It.IsAny<CreateClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CreateClassResponseDto>.Success(responseDto));

        var request = new CreateClassRequest("SE1810-NET", "Lớp SE1810", Guid.NewGuid(), Guid.NewGuid());
        var actionResult = await controller.CreateClass(request);

        var objectResult = actionResult.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status201Created);
    }

    [Fact(DisplayName = "6.2. ClassesController.JoinClass trả về 200 OK khi thành công")]
    public async Task ClassesController_JoinClass_Should_Return_200()
    {
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);

        var studentId = Guid.NewGuid();
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
                    new Claim(ClaimTypes.Role, "student")
                ], "TestAuth"))
            }
        };

        var responseDto = new JoinClassResponseDto(
            Guid.NewGuid(), "SE1810-NET", "Lớp SE1810",
            Guid.NewGuid(), "PRN231", "Cross-Platform .NET",
            Guid.NewGuid(), "FA26",
            Guid.NewGuid(), "Lecturer Name",
            DateTime.UtcNow, "enrolled", "PASSWORD");

        senderMock
            .Setup(s => s.Send(It.IsAny<JoinClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<JoinClassResponseDto>.Success(responseDto));

        var request = new JoinClassRequest("JOIN1810", "Password123!");
        var actionResult = await controller.JoinClass(request);

        var okResult = actionResult.Should().BeOfType<OkObjectResult>().Subject;
        okResult.StatusCode.Should().Be(StatusCodes.Status200OK);
    }

    [Fact(DisplayName = "6.3. ClassesController.JoinClass trả về 400 BadRequest khi sai mật khẩu")]
    public async Task ClassesController_JoinClass_InvalidPassword_Should_Return_400()
    {
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);

        var studentId = Guid.NewGuid();
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
                    new Claim(ClaimTypes.Role, "student")
                ], "TestAuth"))
            }
        };

        senderMock
            .Setup(s => s.Send(It.IsAny<JoinClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<JoinClassResponseDto>.Failure("INVALID_PASSWORD: Mật khẩu tham gia lớp học không chính xác."));

        var request = new JoinClassRequest("JOIN1810", "WrongPass");
        var actionResult = await controller.JoinClass(request);

        var badRequestResult = actionResult.Should().BeOfType<BadRequestObjectResult>().Subject;
        badRequestResult.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
    }

    [Fact(DisplayName = "6.4. CoursesController.AssignDepartmentHead trả về 200 OK")]
    public async Task CoursesController_AssignDepartmentHead_Should_Return_200()
    {
        var senderMock = new Mock<ISender>();
        var controller = new CoursesController(senderMock.Object);

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                    new Claim(ClaimTypes.Role, "admin")
                ], "TestAuth"))
            }
        };

        var courseId = Guid.NewGuid();
        var deptHeadId = Guid.NewGuid();
        var responseDto = new AssignDepartmentHeadResponseDto(
            courseId, "PRN231", "Cross-Platform .NET",
            deptHeadId, "Dept Head Name", "head@fpt.edu.vn");

        senderMock
            .Setup(s => s.Send(It.IsAny<AssignDepartmentHeadCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AssignDepartmentHeadResponseDto>.Success(responseDto));

        var request = new AssignDepartmentHeadRequest(deptHeadId);
        var actionResult = await controller.AssignDepartmentHead(courseId, request);

        var okResult = actionResult.Should().BeOfType<OkObjectResult>().Subject;
        okResult.StatusCode.Should().Be(StatusCodes.Status200OK);
    }

    [Fact(DisplayName = "6.5. CoursesController.AssignLecturers trả về 200 OK")]
    public async Task CoursesController_AssignLecturers_Should_Return_200()
    {
        var senderMock = new Mock<ISender>();
        var controller = new CoursesController(senderMock.Object);

        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                    new Claim(ClaimTypes.Role, "department_head")
                ], "TestAuth"))
            }
        };

        var courseId = Guid.NewGuid();
        var responseDto = new AssignLecturersToCourseResponseDto(
            courseId, "PRN231", "Cross-Platform .NET", 1, new List<CourseLecturerDto>());

        senderMock
            .Setup(s => s.Send(It.IsAny<AssignLecturersToCourseCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AssignLecturersToCourseResponseDto>.Success(responseDto));

        var request = new AssignLecturersToCourseRequest(new List<Guid> { Guid.NewGuid() });
        var actionResult = await controller.AssignLecturers(courseId, request);

        var okResult = actionResult.Should().BeOfType<OkObjectResult>().Subject;
        okResult.StatusCode.Should().Be(StatusCodes.Status200OK);
    }

    #endregion

    #region 7. R5 Hardening: CreateCourse, UpdateCourse, ResetClassPassword, BOLA & Inactive User Guards

    [Fact(DisplayName = "7.1. Admin tạo môn học mới (CreateCourse) thành công, chuẩn hóa mã viết hoa và gán Trưởng BM")]
    public async Task CreateCourse_With_Valid_Data_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, _, deptHead, _, _) = SeedBaseData(context);

        var handler = new CreateCourseCommandHandler(context);
        var command = new CreateCourseCommand(
            Code: "  swd392  ",
            Name: "Software Architecture and Design",
            Credits: 3,
            Description: "Kiến trúc phần mềm",
            DepartmentHeadUserId: deptHead.Id,
            MaxMockExamsPerDay: 4,
            MockExamDurationMinutes: 25,
            MockExamTotalQuestions: 5,
            IsActive: true,
            SemesterId: semester.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Code.Should().Be("SWD392");
        result.Value.Name.Should().Be("Software Architecture and Design");
        result.Value.MaxMockExamsPerDay.Should().Be(4);

        var createdInDb = await context.Courses.FirstOrDefaultAsync(c => c.Id == result.Value.Id);
        createdInDb.Should().NotBeNull();
        createdInDb!.DepartmentHeadUserId.Should().Be(deptHead.Id);
    }

    [Fact(DisplayName = "7.2. Admin tạo môn học trùng mã Code -> Bị chặn CONFLICT")]
    public async Task CreateCourse_With_Duplicate_Code_Should_Fail()
    {
        await using var context = CreateDbContext();
        SeedBaseData(context);

        var handler = new CreateCourseCommandHandler(context);
        var command = new CreateCourseCommand(
            Code: "prn231",
            Name: "Duplicate Course");

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "7.3. Chặn gán Trưởng bộ môn có IsActive = false trong AssignDepartmentHead và CreateCourse")]
    public async Task AssignOrCreateCourse_With_Inactive_DepartmentHead_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (_, course, deptHead, _, _) = SeedBaseData(context);
        deptHead.IsActive = false;
        await context.SaveChangesAsync();

        var assignHandler = new AssignDepartmentHeadCommandHandler(context, new AssignDepartmentHeadCommandValidator());
        var assignResult = await assignHandler.Handle(
            new AssignDepartmentHeadCommand(course.Id, deptHead.Id, "admin"),
            CancellationToken.None);

        assignResult.IsSuccess.Should().BeFalse();
        assignResult.Error.Should().Contain("đang bị khóa hoặc vô hiệu hóa");

        var createCourseHandler = new CreateCourseCommandHandler(context);
        var createResult = await createCourseHandler.Handle(
            new CreateCourseCommand("SWR302", "Software Requirements", DepartmentHeadUserId: deptHead.Id),
            CancellationToken.None);

        createResult.IsSuccess.Should().BeFalse();
        createResult.Error.Should().Contain("đang bị khóa hoặc vô hiệu hóa");
    }

    [Fact(DisplayName = "7.4. Admin cập nhật môn học (UpdateCourse) thành công")]
    public async Task UpdateCourse_With_Valid_Data_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, _, _) = SeedBaseData(context);

        var handler = new UpdateCourseCommandHandler(context);
        var command = new UpdateCourseCommand(
            CourseId: course.Id,
            Code: "prn231-new",
            Name: "Advanced .NET Microservices",
            Credits: 4,
            Description: "Updated description",
            DepartmentHeadUserId: deptHead.Id,
            MaxMockExamsPerDay: 5,
            MockExamDurationMinutes: 30,
            MockExamTotalQuestions: 6,
            IsActive: true,
            SemesterId: semester.Id);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Code.Should().Be("PRN231-NEW");
        result.Value.Credits.Should().Be(4);
        result.Value.MaxMockExamsPerDay.Should().Be(5);
    }

    [Fact(DisplayName = "7.5. Giảng viên phụ trách lớp đổi mật khẩu và JoinCode (ResetClassPassword) thành công")]
    public async Task ResetClassPassword_By_Assigned_Lecturer_Should_Succeed()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, _) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1820",
            Name = "Lớp SE1820",
            JoinCode = "OLDJOIN1",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsJoinEnabled = true
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var handler = new ResetClassPasswordCommandHandler(context, _passwordHasher);
        var command = new ResetClassPasswordCommand(
            ClassId: targetClass.Id,
            ActorUserId: lecturer.Id,
            NewPassword: "NewSecretPassword99!",
            NewJoinCode: "newjoin2",
            IsJoinEnabled: false,
            ActorRole: UserRole.Lecturer);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.JoinCode.Should().Be("NEWJOIN2");
        result.Value.HasPassword.Should().BeTrue();
        result.Value.IsJoinEnabled.Should().BeFalse();
        result.Value.JoinPassword.Should().Be("NewSecretPassword99!");

        var updatedClass = await context.Classes.FindAsync(targetClass.Id);
        _passwordHasher.Verify("NewSecretPassword99!", updatedClass!.JoinPasswordHash!).Should().BeTrue();
    }

    [Fact(DisplayName = "7.6. Chặn BOLA trên ResetClassPassword khi Giảng viên khác hoặc Trưởng BM môn khác gọi")]
    public async Task ResetClassPassword_By_Other_Lecturer_Or_Other_DeptHead_Should_Fail_Forbidden()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead1, lecturer1, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead1.Id;

        var otherLecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "other.lecturer@fpt.edu.vn",
            FullName = "Other Lecturer",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        var otherDeptHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "other.head@fpt.edu.vn",
            FullName = "Other Dept Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1821",
            Name = "Lớp SE1821",
            JoinCode = "JOIN1821",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer1.Id,
            IsJoinEnabled = true
        };
        context.Users.AddRange(otherLecturer, otherDeptHead);
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var handler = new ResetClassPasswordCommandHandler(context, _passwordHasher);

        var otherLecResult = await handler.Handle(
            new ResetClassPasswordCommand(targetClass.Id, otherLecturer.Id, "Pass1234!", ActorRole: UserRole.Lecturer),
            CancellationToken.None);
        otherLecResult.IsSuccess.Should().BeFalse();
        otherLecResult.Error.Should().StartWith("FORBIDDEN:");

        var otherHeadResult = await handler.Handle(
            new ResetClassPasswordCommand(targetClass.Id, otherDeptHead.Id, "Pass1234!", ActorRole: UserRole.DepartmentHead),
            CancellationToken.None);
        otherHeadResult.IsSuccess.Should().BeFalse();
        otherHeadResult.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact(DisplayName = "7.7. Chặn BOLA giữa 2 Trưởng bộ môn khác môn trên AssignLecturers, CreateClass, UpdateCourseConfig và CreateCourseClo")]
    public async Task DepartmentHead_BOLA_Across_Different_Courses_Should_Be_Blocked()
    {
        await using var context = CreateDbContext();
        var (semester, courseA, deptHeadA, lecturer, _) = SeedBaseData(context);
        courseA.DepartmentHeadUserId = deptHeadA.Id;

        var deptHeadB = new User
        {
            Id = Guid.NewGuid(),
            Email = "head.b@fpt.edu.vn",
            FullName = "Department Head B",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        context.Users.Add(deptHeadB);
        await context.SaveChangesAsync();

        // 1. AssignLecturersToCourse bởi deptHeadB vào courseA của deptHeadA
        var assignLecturersHandler = new AssignLecturersToCourseCommandHandler(context, new AssignLecturersToCourseCommandValidator());
        var assignRes = await assignLecturersHandler.Handle(
            new AssignLecturersToCourseCommand(courseA.Id, new List<Guid> { lecturer.Id }, deptHeadB.Id, semester.Id, UserRole.DepartmentHead),
            CancellationToken.None);
        assignRes.IsSuccess.Should().BeFalse();
        assignRes.Error.Should().StartWith("FORBIDDEN:");

        // 2. CreateClass bởi deptHeadB vào courseA của deptHeadA
        var createClassHandler = new CreateClassCommandHandler(context, _passwordHasher, new CreateClassCommandValidator());
        var createClassRes = await createClassHandler.Handle(
            new CreateClassCommand("SE1890-BOLA", "Lớp BOLA", courseA.Id, semester.Id, deptHeadB.Id, ActorRole: $"department_head:{deptHeadB.Id}"),
            CancellationToken.None);
        createClassRes.IsSuccess.Should().BeFalse();
        createClassRes.Error.Should().StartWith("FORBIDDEN:");

        // 3. UpdateCourseConfiguration bởi deptHeadB vào courseA của deptHeadA
        var updateConfigHandler = new UpdateCourseConfigurationCommandHandler(context);
        var updateConfigRes = await updateConfigHandler.Handle(
            new UpdateCourseConfigurationCommand(courseA.Id, 60, 2, true) { ActorRole = $"department_head:{deptHeadB.Id}" },
            CancellationToken.None);
        updateConfigRes.IsSuccess.Should().BeFalse();
        updateConfigRes.Error.Should().StartWith("FORBIDDEN:");

        // 4. CreateCourseClo bởi deptHeadB vào courseA của deptHeadA
        var createCloHandler = new CreateCourseCloCommandHandler(context);
        var createCloRes = await createCloHandler.Handle(
            new CreateCourseCloCommand(courseA.Id, "CLO9", "Mô tả CLO BOLA", BloomLevel.Apply, 1, $"department_head:{deptHeadB.Id}"),
            CancellationToken.None);
        createCloRes.IsSuccess.Should().BeFalse();
        createCloRes.Error.Should().StartWith("FORBIDDEN:");
    }

    [Fact(DisplayName = "7.8. Chặn phân công giảng viên bị khóa (IsActive = false) trong AssignLecturersToCourse")]
    public async Task AssignLecturersToCourse_With_Inactive_Lecturer_Should_Fail()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer, _) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;
        lecturer.IsActive = false;
        await context.SaveChangesAsync();

        var handler = new AssignLecturersToCourseCommandHandler(context, new AssignLecturersToCourseCommandValidator());
        var command = new AssignLecturersToCourseCommand(
            course.Id,
            new List<Guid> { lecturer.Id },
            deptHead.Id,
            semester.Id,
            UserRole.DepartmentHead);

        var result = await handler.Handle(command, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Contain("đang bị khóa hoặc vô hiệu hóa");
    }

    [Fact(DisplayName = "7.9. Chặn sinh viên có IsActive = false tham gia lớp học và phân biệt JoinMethod INVITATION / PASSWORD")]
    public async Task JoinClass_With_Inactive_Student_Should_Fail_And_JoinMethod_Should_Reflect_Password()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);
        student.IsActive = false;

        var openClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1830",
            Name = "Lớp Mở Không Mật Khẩu",
            JoinCode = "OPEN1830",
            JoinPasswordHash = null,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 35
        };
        context.Classes.Add(openClass);
        await context.SaveChangesAsync();

        var handler = new JoinClassCommandHandler(context, _passwordHasher, new JoinClassCommandValidator());

        var inactiveResult = await handler.Handle(new JoinClassCommand(student.Id, "OPEN1830"), CancellationToken.None);
        inactiveResult.IsSuccess.Should().BeFalse();
        inactiveResult.Error.Should().StartWith("FORBIDDEN:");

        student.IsActive = true;
        await context.SaveChangesAsync();

        var activeResult = await handler.Handle(new JoinClassCommand(student.Id, "OPEN1830"), CancellationToken.None);
        activeResult.IsSuccess.Should().BeTrue();
        activeResult.Value.JoinMethod.Should().Be("INVITATION");
    }

    [Fact(DisplayName = "7.10. GetAcademicClassesQuery lọc chính xác theo LecturerId và trả về JoinCode, IsJoinEnabled, HasPassword")]
    public async Task GetAcademicClasses_Filter_By_LecturerId_Should_Return_Matching_Classes()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer1, _) = SeedBaseData(context);

        var lecturer2 = new User
        {
            Id = Guid.NewGuid(),
            Email = "lec2@fpt.edu.vn",
            FullName = "Lecturer Two",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(lecturer2);

        context.Classes.AddRange(
            new Class
            {
                Id = Guid.NewGuid(),
                Code = "SE1841",
                Name = "Lớp GV 1",
                JoinCode = "JOIN1841",
                JoinPasswordHash = _passwordHasher.Hash("Pass1!"),
                IsJoinEnabled = true,
                CourseId = course.Id,
                SemesterId = semester.Id,
                LecturerId = lecturer1.Id,
                IsActive = true
            },
            new Class
            {
                Id = Guid.NewGuid(),
                Code = "SE1842",
                Name = "Lớp GV 2",
                JoinCode = "JOIN1842",
                JoinPasswordHash = null,
                IsJoinEnabled = false,
                CourseId = course.Id,
                SemesterId = semester.Id,
                LecturerId = lecturer2.Id,
                IsActive = true
            });
        await context.SaveChangesAsync();

        var handler = new GetAcademicClassesQueryHandler(context);
        var result = await handler.Handle(
            new GetAcademicClassesQuery(course.Id, semester.Id, true, lecturer1.Id, lecturer1.Id, UserRole.Lecturer),
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().ContainSingle();
        result.Value[0].Code.Should().Be("SE1841");
        result.Value[0].JoinCode.Should().Be("JOIN1841");
        result.Value[0].HasPassword.Should().BeTrue();
        result.Value[0].IsJoinEnabled.Should().BeTrue();
    }

    [Fact(DisplayName = "M1-F3-01: CoursesController.AssignDepartmentHead ánh xạ CONFLICT -> 409 và AssignLecturers ánh xạ NOT_FOUND -> 404")]
    public async Task CoursesController_Maps_Conflict_409_And_NotFound_404_Properly()
    {
        var senderMock = new Mock<ISender>();
        var controller = new CoursesController(senderMock.Object);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                    new Claim(ClaimTypes.Role, "admin")
                ], "TestAuth"))
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<AssignDepartmentHeadCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AssignDepartmentHeadResponseDto>.Failure("CONFLICT: Môn học thuộc ngành đã có TBM cấp ngành."));
        var conflictResult = await controller.AssignDepartmentHead(Guid.NewGuid(), new AssignDepartmentHeadRequest(Guid.NewGuid()));
        var conflictObj = conflictResult.Should().BeAssignableTo<ObjectResult>().Subject;
        conflictObj.StatusCode.Should().Be(StatusCodes.Status409Conflict);

        senderMock.Setup(s => s.Send(It.IsAny<AssignLecturersToCourseCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AssignLecturersToCourseResponseDto>.Failure("NOT_FOUND: Một số giảng viên không tồn tại trong hệ thống."));
        var notFoundResult = await controller.AssignLecturers(Guid.NewGuid(), new AssignLecturersToCourseRequest([Guid.NewGuid()]));
        var notFoundObj = notFoundResult.Should().BeAssignableTo<ObjectResult>().Subject;
        notFoundObj.StatusCode.Should().Be(StatusCodes.Status404NotFound);
    }

    [Fact(DisplayName = "M1-F3-02: GetCourseLecturersQueryHandler và AssignLecturersToCourseCommandHandler trả tiền tố NOT_FOUND:/VALIDATION:")]
    public async Task CourseLecturers_And_AssignLecturers_ReturnStandardPrefixes()
    {
        await using var context = CreateDbContext();
        var (_, course, deptHead, _, student) = SeedBaseData(context);
        course.DepartmentHeadUserId = deptHead.Id;
        await context.SaveChangesAsync();

        var getLecturersRes = await new GetCourseLecturersQueryHandler(context)
            .Handle(new GetCourseLecturersQuery(Guid.NewGuid(), deptHead.Id), CancellationToken.None);
        getLecturersRes.IsSuccess.Should().BeFalse();
        getLecturersRes.Error.Should().StartWith("NOT_FOUND:");

        var assignHandler = new AssignLecturersToCourseCommandHandler(context, new AssignLecturersToCourseCommandValidator());
        var missingLecturerRes = await assignHandler.Handle(
            new AssignLecturersToCourseCommand(course.Id, [Guid.NewGuid()], deptHead.Id, ActorRole: UserRole.DepartmentHead),
            CancellationToken.None);
        missingLecturerRes.IsSuccess.Should().BeFalse();
        missingLecturerRes.Error.Should().StartWith("NOT_FOUND:");

        var nonLecturerRes = await assignHandler.Handle(
            new AssignLecturersToCourseCommand(course.Id, [student.Id], deptHead.Id, ActorRole: UserRole.DepartmentHead),
            CancellationToken.None);
        nonLecturerRes.IsSuccess.Should().BeFalse();
        nonLecturerRes.Error.Should().StartWith("VALIDATION:");
    }

    [Theory(DisplayName = "M1-F4-01: ClassesController.JoinClass ánh xạ ALREADY_ENROLLED/CONFLICT -> 409, FORBIDDEN/Inactive -> 403, JoinDisabled -> 400")]
    [InlineData("ALREADY_ENROLLED: Sinh viên đã ghi danh vào lớp học này rồi.", StatusCodes.Status409Conflict)]
    [InlineData("CONFLICT: Lớp học đã đạt số lượng sinh viên tối đa.", StatusCodes.Status409Conflict)]
    [InlineData("FORBIDDEN: Lớp học không cho phép sinh viên tự ghi danh.", StatusCodes.Status403Forbidden)]
    [InlineData("JOIN_DISABLED: Lớp học đã bị vô hiệu hóa.", StatusCodes.Status403Forbidden)]
    [InlineData("JOIN_DISABLED: Course offering của lớp hiện đang bị vô hiệu hóa.", StatusCodes.Status403Forbidden)]
    [InlineData("JOIN_DISABLED: Môn học của lớp hiện đang bị vô hiệu hóa.", StatusCodes.Status403Forbidden)]
    [InlineData("JOIN_DISABLED: Lớp học hiện đang khóa tính năng tham gia.", StatusCodes.Status400BadRequest)]
    public async Task ClassesController_JoinClass_MapsStatusCodesProperly(string error, int expectedStatus)
    {
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);
        var studentId = Guid.NewGuid();
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, studentId.ToString()),
                    new Claim(ClaimTypes.Role, "student")
                ], "TestAuth"))
            }
        };

        senderMock.Setup(s => s.Send(It.IsAny<JoinClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<JoinClassResponseDto>.Failure(error));

        var actionResult = await controller.JoinClass(new JoinClassRequest("JOINCODE"));
        var objectResult = actionResult.Should().BeAssignableTo<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(expectedStatus);
    }

    [Fact(DisplayName = "M1-F4-02: JoinClassCommandHandler trả FORBIDDEN khi AllowSelfEnrollment=false và CONFLICT khi đầy sĩ số")]
    public async Task JoinClassHandler_ReturnsForbidden_WhenNoSelfEnroll_AndConflict_WhenFull()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student1) = SeedBaseData(context);
        var student2 = new User
        {
            Id = Guid.NewGuid(),
            Email = "sv2.full@fpt.edu.vn",
            FullName = "Student Two",
            Role = UserRole.Student,
            IsActive = true
        };
        context.Users.Add(student2);

        var noSelfClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "NOSELF-01",
            Name = "No Self Enroll",
            JoinCode = "NOSELF01",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = false
        };
        var fullClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "FULL-01",
            Name = "Full Class",
            JoinCode = "FULL01",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 1,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };
        context.Classes.AddRange(noSelfClass, fullClass);
        context.ClassEnrollments.Add(new ClassEnrollment
        {
            Id = Guid.NewGuid(),
            ClassId = fullClass.Id,
            StudentId = student1.Id,
            Status = "enrolled"
        });
        await context.SaveChangesAsync();

        var handler = new JoinClassCommandHandler(context, _passwordHasher, new JoinClassCommandValidator());

        var noSelfRes = await handler.Handle(new JoinClassCommand(student1.Id, "NOSELF01"), CancellationToken.None);
        noSelfRes.IsSuccess.Should().BeFalse();
        noSelfRes.Error.Should().StartWith("FORBIDDEN:");

        var fullRes = await handler.Handle(new JoinClassCommand(student2.Id, "FULL01"), CancellationToken.None);
        fullRes.IsSuccess.Should().BeFalse();
        fullRes.Error.Should().StartWith("CONFLICT:");
    }

    [Fact(DisplayName = "M1-F4-03: UpdateClass & DeleteClass xử lý đầy đủ 200/204, 403, 404, 409 (sĩ số/trùng mã/ca thi đang chạy) và ẩn lớp đã xóa mềm")]
    public async Task UpdateAndDeleteClass_EnforceOwnership_Capacity_UniqueCode_ShiftGuard_AndSoftDisableVisibility()
    {
        await using var context = CreateDbContext();
        var (semester, course, deptHead, lecturer1, student) = SeedBaseData(context);
        var otherLecturer = new User
        {
            Id = Guid.NewGuid(),
            Email = "other.lec.crud@fpt.edu.vn",
            FullName = "Other Lecturer",
            Role = UserRole.Lecturer,
            IsActive = true
        };
        context.Users.Add(otherLecturer);

        var classA = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1850",
            Name = "Original Class",
            JoinCode = "JOIN1850",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer1.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };
        var classB = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1851",
            Name = "Other Class",
            JoinCode = "JOIN1851",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer1.Id,
            MaxStudents = 30,
            IsActive = true
        };
        context.Classes.AddRange(classA, classB);
        context.ClassEnrollments.AddRange(
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = classA.Id, StudentId = student.Id, Status = "enrolled" },
            new ClassEnrollment { Id = Guid.NewGuid(), ClassId = classA.Id, StudentId = Guid.NewGuid(), Status = "enrolled" });
        await context.SaveChangesAsync();

        var updateHandler = new UpdateClassCommandHandler(context);
        var deleteHandler = new DeleteClassCommandHandler(context);

        // Update 404
        (await updateHandler.Handle(new UpdateClassCommand(Guid.NewGuid(), lecturer1.Id, UserRole.Lecturer, "X", 20), CancellationToken.None))
            .Error.Should().StartWith("NOT_FOUND:");

        // Update 403 non-owner
        (await updateHandler.Handle(new UpdateClassCommand(classA.Id, otherLecturer.Id, UserRole.Lecturer, "X", 20), CancellationToken.None))
            .Error.Should().StartWith("FORBIDDEN:");

        // Update 409 MaxStudents < enrolledCount (2)
        (await updateHandler.Handle(new UpdateClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer, "Updated", 1), CancellationToken.None))
            .Error.Should().StartWith("CONFLICT:");

        // Update 409 duplicate Code
        (await updateHandler.Handle(new UpdateClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer, "Updated", 25, Code: "se1851"), CancellationToken.None))
            .Error.Should().StartWith("CONFLICT:");

        // Update 200 OK
        var updateOk = await updateHandler.Handle(
            new UpdateClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer, "Updated Name", 25, AllowSelfEnrollment: false, IsJoinEnabled: false, Code: "se1850-v2"),
            CancellationToken.None);
        updateOk.IsSuccess.Should().BeTrue();
        updateOk.Value.Name.Should().Be("Updated Name");
        updateOk.Value.Code.Should().Be("SE1850-V2");
        updateOk.Value.MaxStudents.Should().Be(25);
        updateOk.Value.AllowSelfEnrollment.Should().BeFalse();

        // Delete 403 non-owner
        (await deleteHandler.Handle(new DeleteClassCommand(classA.Id, otherLecturer.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("FORBIDDEN:");

        // Delete 404 missing
        (await deleteHandler.Handle(new DeleteClassCommand(Guid.NewGuid(), lecturer1.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("NOT_FOUND:");

        // Delete 409 when active shift exists
        var activeShift = new InClassExamShift
        {
            Id = Guid.NewGuid(),
            ClassId = classA.Id,
            ShiftName = "Active Shift",
            Status = "IN_PROGRESS",
            TotpSecretKey = "12345678901234567890123456789012"
        };
        context.InClassExamShifts.Add(activeShift);
        await context.SaveChangesAsync();

        (await deleteHandler.Handle(new DeleteClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("CONFLICT:");

        // Block delete while shift is CLOSED (unfinalized) or FINALIZED (preserves grade history)
        activeShift.Status = "CLOSED";
        activeShift.IsLocked = false;
        await context.SaveChangesAsync();

        (await deleteHandler.Handle(new DeleteClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("CONFLICT:");

        activeShift.Status = "FINALIZED";
        activeShift.IsLocked = true;
        await context.SaveChangesAsync();

        (await deleteHandler.Handle(new DeleteClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer), CancellationToken.None))
            .Error.Should().StartWith("CONFLICT:");

        // Allow delete once class has no active/recorded exam shifts
        context.InClassExamShifts.Remove(activeShift);
        await context.SaveChangesAsync();

        var deleteOk = await deleteHandler.Handle(new DeleteClassCommand(classA.Id, lecturer1.Id, UserRole.Lecturer), CancellationToken.None);
        deleteOk.IsSuccess.Should().BeTrue();

        var softDisabled = await context.Classes.AsNoTracking().FirstAsync(c => c.Id == classA.Id);
        softDisabled.IsActive.Should().BeFalse();
        softDisabled.IsJoinEnabled.Should().BeFalse();

        // Hidden from GetLecturerClasses, SearchAvailableClasses, GetStudentMyClasses, and student GetClassDetail
        var lecList = await new GetLecturerClassesQueryHandler(context)
            .Handle(new GetLecturerClassesQuery(LecturerId: lecturer1.Id, IncludeInactive: false), CancellationToken.None);
        lecList.Value.Should().NotContain(c => c.ClassId == classA.Id);

        var searchList = await new SearchAvailableClassesQueryHandler(context)
            .Handle(new SearchAvailableClassesQuery(CurrentStudentId: student.Id), CancellationToken.None);
        searchList.Value.Should().NotContain(c => c.ClassId == classA.Id);

        var myList = await new GetStudentMyClassesQueryHandler(context)
            .Handle(new GetStudentMyClassesQuery(student.Id), CancellationToken.None);
        myList.Value.Should().NotContain(c => c.ClassId == classA.Id);

        var studentDetail = await new GetClassDetailQueryHandler(context)
            .Handle(new GetClassDetailQuery(classA.Id, student.Id, "student"), CancellationToken.None);
        studentDetail.IsSuccess.Should().BeFalse();
        studentDetail.Error.Should().StartWith("NOT_FOUND:");

        // Controller HTTP 200 & 204 checks
        var senderMock = new Mock<ISender>();
        var controller = new ClassesController(senderMock.Object);
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([
                    new Claim(ClaimTypes.NameIdentifier, lecturer1.Id.ToString()),
                    new Claim(ClaimTypes.Role, "lecturer")
                ], "TestAuth"))
            }
        };
        senderMock.Setup(s => s.Send(It.IsAny<UpdateClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<LecturerClassItemDto>.Success(updateOk.Value));
        senderMock.Setup(s => s.Send(It.IsAny<DeleteClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result.Success());

        var putRes = await controller.UpdateClass(classA.Id, new UpdateClassRequest("Updated Name", 25));
        putRes.Should().BeOfType<OkObjectResult>();

        var delRes = await controller.DeleteClass(classA.Id);
        delRes.Should().BeOfType<NoContentResult>();
    }

    [Fact(DisplayName = "M1-F4-04: ClassRosterAccess đồng bộ với AcademicCourseOwnership khi AcademicProgram.DepartmentHeadUserId == Guid.Empty cho Get/Update/Delete")]
    public async Task ClassRosterAccess_WhenProgramDepartmentHeadIsEmpty_FallsBackConsistentlyAcrossGetUpdateAndDelete()
    {
        await using var context = CreateDbContext();
        var (semester, course, headB, lecturer, _) = SeedBaseData(context);
        var otherHead = new User
        {
            Id = Guid.NewGuid(),
            Email = "other.head@fpt.edu.vn",
            FullName = "Other Head",
            Role = UserRole.DepartmentHead,
            IsActive = true
        };
        var program = new AcademicProgram
        {
            Id = Guid.NewGuid(),
            Code = "SE",
            Name = "Software Engineering",
            DepartmentHeadUserId = Guid.Empty,
            IsActive = true
        };
        course.AcademicProgramId = program.Id;
        course.DepartmentHeadUserId = headB.Id;

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1860",
            Name = "Fallback Ownership Class",
            JoinCode = "JOIN1860",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };
        context.Users.Add(otherHead);
        context.AcademicPrograms.Add(program);
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var getHandler = new GetClassDetailQueryHandler(context);
        var updateHandler = new UpdateClassCommandHandler(context);
        var deleteHandler = new DeleteClassCommandHandler(context);

        var otherGet = await getHandler.Handle(new GetClassDetailQuery(targetClass.Id, otherHead.Id, UserRole.DepartmentHead), CancellationToken.None);
        otherGet.IsSuccess.Should().BeFalse();
        otherGet.Error.Should().StartWith("FORBIDDEN:");

        var otherUpdate = await updateHandler.Handle(new UpdateClassCommand(targetClass.Id, otherHead.Id, UserRole.DepartmentHead, "Blocked", 25), CancellationToken.None);
        otherUpdate.IsSuccess.Should().BeFalse();
        otherUpdate.Error.Should().StartWith("FORBIDDEN:");

        var otherDelete = await deleteHandler.Handle(new DeleteClassCommand(targetClass.Id, otherHead.Id, UserRole.DepartmentHead), CancellationToken.None);
        otherDelete.IsSuccess.Should().BeFalse();
        otherDelete.Error.Should().StartWith("FORBIDDEN:");

        var headGet = await getHandler.Handle(new GetClassDetailQuery(targetClass.Id, headB.Id, UserRole.DepartmentHead), CancellationToken.None);
        headGet.IsSuccess.Should().BeTrue();
        headGet.Value.ClassId.Should().Be(targetClass.Id);

        var headUpdate = await updateHandler.Handle(new UpdateClassCommand(targetClass.Id, headB.Id, UserRole.DepartmentHead, "Updated By HeadB", 28), CancellationToken.None);
        headUpdate.IsSuccess.Should().BeTrue();
        headUpdate.Value.Name.Should().Be("Updated By HeadB");

        var headDelete = await deleteHandler.Handle(new DeleteClassCommand(targetClass.Id, headB.Id, UserRole.DepartmentHead), CancellationToken.None);
        headDelete.IsSuccess.Should().BeTrue();
    }

    [Fact(DisplayName = "M1-F4-05: UpdateClass với AllowSelfEnrollment = null giữ nguyên giá trị false hiện có")]
    public async Task UpdateClass_WhenAllowSelfEnrollmentIsNull_PreservesExistingFalseValue()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, _) = SeedBaseData(context);

        var targetClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1861",
            Name = "No Self Enroll Class",
            JoinCode = "JOIN1861",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = false
        };
        context.Classes.Add(targetClass);
        await context.SaveChangesAsync();

        var updateHandler = new UpdateClassCommandHandler(context);
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<UpdateClassCommand>(), It.IsAny<CancellationToken>()))
            .Returns((UpdateClassCommand cmd, CancellationToken ct) => updateHandler.Handle(cmd, ct));

        var controller = new ClassesController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([
                        new Claim(ClaimTypes.NameIdentifier, lecturer.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.Lecturer)
                    ], "TestAuth"))
                }
            }
        };

        var partialPut = await controller.UpdateClass(targetClass.Id, new UpdateClassRequest("Renamed Class", 28));
        var okResult = partialPut.Should().BeOfType<OkObjectResult>().Subject;
        var updatedDto = okResult.Value.Should().BeOfType<LecturerClassItemDto>().Subject;
        updatedDto.Name.Should().Be("Renamed Class");
        updatedDto.AllowSelfEnrollment.Should().BeFalse();

        var persisted = await context.Classes.AsNoTracking().FirstAsync(c => c.Id == targetClass.Id);
        persisted.AllowSelfEnrollment.Should().BeFalse();

        var explicitEnable = await controller.UpdateClass(
            targetClass.Id,
            new UpdateClassRequest("Renamed Class", 28, AllowSelfEnrollment: true));
        var enabledOk = explicitEnable.Should().BeOfType<OkObjectResult>().Subject;
        enabledOk.Value.Should().BeOfType<LecturerClassItemDto>().Which.AllowSelfEnrollment.Should().BeTrue();
    }

    [Fact(DisplayName = "M1-F4-06: JoinClass trả 403 Forbidden khi CourseOffering hoặc Course bị vô hiệu hóa, giữ 400 khi IsJoinEnabled = false")]
    public async Task JoinClass_WhenCourseOfferingOrCourseDisabled_Returns403Forbidden_WhileIsJoinDisabledReturns400BadRequest()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, student) = SeedBaseData(context);

        var disabledOffering = new CourseOffering
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            SemesterId = semester.Id,
            IsEnabled = false
        };
        var inactiveCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392",
            Name = "Inactive Course",
            SemesterId = semester.Id,
            IsActive = false
        };

        var classDisabledOffering = new Class
        {
            Id = Guid.NewGuid(),
            Code = "OFFER-OFF",
            Name = "Disabled Offering Class",
            JoinCode = "OFFEROFF",
            CourseId = course.Id,
            CourseOfferingId = disabledOffering.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };
        var classInactiveCourse = new Class
        {
            Id = Guid.NewGuid(),
            Code = "COURSE-OFF",
            Name = "Inactive Course Class",
            JoinCode = "COURSEOFF",
            CourseId = inactiveCourse.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };
        var classJoinDisabled = new Class
        {
            Id = Guid.NewGuid(),
            Code = "JOIN-OFF",
            Name = "Join Disabled Class",
            JoinCode = "JOINOFF1",
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = false,
            AllowSelfEnrollment = true
        };

        context.CourseOfferings.Add(disabledOffering);
        context.Courses.Add(inactiveCourse);
        context.Classes.AddRange(classDisabledOffering, classInactiveCourse, classJoinDisabled);
        await context.SaveChangesAsync();

        var joinHandler = new JoinClassCommandHandler(context, _passwordHasher, new JoinClassCommandValidator());
        var senderMock = new Mock<ISender>();
        senderMock.Setup(s => s.Send(It.IsAny<JoinClassCommand>(), It.IsAny<CancellationToken>()))
            .Returns((JoinClassCommand cmd, CancellationToken ct) => joinHandler.Handle(cmd, ct));

        var controller = new ClassesController(senderMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([
                        new Claim(ClaimTypes.NameIdentifier, student.Id.ToString()),
                        new Claim(ClaimTypes.Role, UserRole.Student)
                    ], "TestAuth"))
                }
            }
        };

        var offeringRes = await controller.JoinClass(new JoinClassRequest("OFFEROFF"), classDisabledOffering.Id);
        offeringRes.Should().BeAssignableTo<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status403Forbidden);

        var courseRes = await controller.JoinClass(new JoinClassRequest("COURSEOFF"), classInactiveCourse.Id);
        courseRes.Should().BeAssignableTo<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status403Forbidden);

        var joinDisabledRes = await controller.JoinClass(new JoinClassRequest("JOINOFF1"), classJoinDisabled.Id);
        joinDisabledRes.Should().BeAssignableTo<ObjectResult>().Which.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
    }

    [Fact(DisplayName = "M1-F4-07: ResetClassPassword từ chối CONFLICT khi lớp học phần đã bị vô hiệu hóa (IsActive = false)")]
    public async Task ResetClassPassword_WhenClassIsInactive_ReturnsConflictAndLeavesCredentialsUnchanged()
    {
        await using var context = CreateDbContext();
        var (semester, course, _, lecturer, _) = SeedBaseData(context);

        var initialHash = _passwordHasher.Hash("InitialSecret#1");
        var inactiveClass = new Class
        {
            Id = Guid.NewGuid(),
            Code = "SE1895-OFF",
            Name = "Lớp Đã Xóa Mềm",
            JoinCode = "OLDINACT",
            JoinPasswordHash = initialHash,
            CourseId = course.Id,
            SemesterId = semester.Id,
            LecturerId = lecturer.Id,
            IsJoinEnabled = false,
            IsActive = false
        };
        context.Classes.Add(inactiveClass);
        await context.SaveChangesAsync();

        var handler = new ResetClassPasswordCommandHandler(context, _passwordHasher);
        var result = await handler.Handle(
            new ResetClassPasswordCommand(
                inactiveClass.Id,
                lecturer.Id,
                NewPassword: "RotatedSecret#2",
                NewJoinCode: "NEWCODE9",
                IsJoinEnabled: true,
                ActorRole: UserRole.Lecturer),
            CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("CONFLICT:");

        var persisted = await context.Classes.AsNoTracking().SingleAsync(c => c.Id == inactiveClass.Id);
        persisted.JoinCode.Should().Be("OLDINACT");
        persisted.JoinPasswordHash.Should().Be(initialHash);
        persisted.IsJoinEnabled.Should().BeFalse();
    }

    [Fact(DisplayName = "M1-F4-08: Chặn học kỳ inactive trên CreateClass/JoinClass/SearchAvailableClasses và môn học inactive ở nhánh legacy CreateClass")]
    public async Task InactiveSemesterAndLegacyInactiveCourse_AreBlockedAcrossCreateJoinAndSearch()
    {
        await using var context = CreateDbContext();
        var (activeSemester, activeCourse, deptHead, lecturer, student) = SeedBaseData(context);

        var inactiveSemester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA24",
            Name = "Fall 2024 Inactive",
            StartDate = new DateOnly(2024, 9, 1),
            EndDate = new DateOnly(2024, 12, 31),
            IsActive = false
        };
        var inactiveCourse = new Course
        {
            Id = Guid.NewGuid(),
            Code = "OLD101",
            Name = "Inactive Legacy Course",
            SemesterId = activeSemester.Id,
            DepartmentHeadUserId = deptHead.Id,
            IsActive = false
        };
        var offeringInInactiveSemester = new CourseOffering
        {
            Id = Guid.NewGuid(),
            CourseId = activeCourse.Id,
            SemesterId = inactiveSemester.Id,
            IsEnabled = true
        };
        var classInInactiveSemester = new Class
        {
            Id = Guid.NewGuid(),
            Code = "OLD-SEM-01",
            Name = "Lớp Thuộc Học Kỳ Đã Đóng",
            JoinCode = "OLDSEM01",
            CourseId = activeCourse.Id,
            SemesterId = inactiveSemester.Id,
            LecturerId = lecturer.Id,
            MaxStudents = 30,
            IsActive = true,
            IsJoinEnabled = true,
            AllowSelfEnrollment = true
        };

        context.Semesters.Add(inactiveSemester);
        context.Courses.Add(inactiveCourse);
        context.CourseOfferings.Add(offeringInInactiveSemester);
        context.CourseLecturers.Add(new CourseLecturer
        {
            CourseId = activeCourse.Id,
            CourseOfferingId = offeringInInactiveSemester.Id,
            SemesterId = inactiveSemester.Id,
            LecturerUserId = lecturer.Id,
            AssignedByUserId = deptHead.Id,
            IsActive = true
        });
        context.Classes.Add(classInInactiveSemester);
        await context.SaveChangesAsync();

        var createHandler = new CreateClassCommandHandler(context, _passwordHasher, new CreateClassCommandValidator());

        var offeringInactiveSem = await createHandler.Handle(
            new CreateClassCommand(
                "SE-INACT-OFF",
                "Lớp Offering Học Kỳ Đóng",
                activeCourse.Id,
                inactiveSemester.Id,
                lecturer.Id,
                Password: "FixedPass#123",
                ActorRole: UserRole.Lecturer,
                CourseOfferingId: offeringInInactiveSemester.Id,
                ActorUserId: lecturer.Id),
            CancellationToken.None);
        offeringInactiveSem.IsSuccess.Should().BeFalse();
        offeringInactiveSem.Error.Should().StartWith("VALIDATION:");

        var legacyInactiveCourse = await createHandler.Handle(
            new CreateClassCommand(
                "SE-INACT-CRS",
                "Lớp Legacy Môn Tắt",
                inactiveCourse.Id,
                activeSemester.Id,
                lecturer.Id,
                ActorRole: UserRole.Lecturer,
                ActorUserId: lecturer.Id),
            CancellationToken.None);
        legacyInactiveCourse.IsSuccess.Should().BeFalse();
        legacyInactiveCourse.Error.Should().StartWith("VALIDATION:");

        var legacyInactiveSemester = await createHandler.Handle(
            new CreateClassCommand(
                "SE-INACT-SEM",
                "Lớp Legacy Học Kỳ Đóng",
                activeCourse.Id,
                inactiveSemester.Id,
                lecturer.Id,
                ActorRole: UserRole.Lecturer,
                ActorUserId: lecturer.Id),
            CancellationToken.None);
        legacyInactiveSemester.IsSuccess.Should().BeFalse();
        legacyInactiveSemester.Error.Should().StartWith("VALIDATION:");

        var joinHandler = new JoinClassCommandHandler(context, _passwordHasher, new JoinClassCommandValidator());
        var joinInactiveSem = await joinHandler.Handle(
            new JoinClassCommand(student.Id, "OLDSEM01", null, classInInactiveSemester.Id),
            CancellationToken.None);
        joinInactiveSem.IsSuccess.Should().BeFalse();
        joinInactiveSem.Error.Should().StartWith("JOIN_DISABLED:");
        joinInactiveSem.Error.Should().Contain("đang bị vô hiệu hóa");

        var searchHandler = new SearchAvailableClassesQueryHandler(context);
        var searchResult = await searchHandler.Handle(
            new SearchAvailableClassesQuery(CurrentStudentId: student.Id),
            CancellationToken.None);
        searchResult.IsSuccess.Should().BeTrue();
        searchResult.Value.Should().NotContain(c => c.ClassId == classInInactiveSemester.Id);
    }

    #endregion
}
