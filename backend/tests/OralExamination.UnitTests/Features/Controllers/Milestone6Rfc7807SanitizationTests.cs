using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy.Commands.AddClassStudent;
using OralExamination.Application.Features.AcademicHierarchy.DTOs;
using OralExamination.Application.Features.Admin.Commands.UpdateSystemConfig;
using OralExamination.Application.Features.Admin.DTOs;
using OralExamination.Application.Features.Auth.Commands.RefreshToken;
using OralExamination.Application.Features.Auth.DTOs;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftPoolStats;
using OralExamination.Application.Features.MockExams.Commands.StartMockExam;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Enums;
using Xunit;

namespace OralExamination.UnitTests.Features.Controllers;

public sealed class Milestone6Rfc7807SanitizationTests
{
    private static readonly string[] ForbiddenLeaks =
    [
        "CONFLICT:",
        "FORBIDDEN:",
        "NOT_FOUND:",
        "UNPROCESSABLE:",
        "VALIDATION:",
        "SESSION_TIMEOUT_410:",
        "SKIPPED:",
        "DEFERRED_GRADING:",
        "tác vụ DLQ",
        "System.InvalidOperationException"
    ];

    private static ControllerContext BuildContext(Guid userId, string role) => new()
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Role, role)
            ], "TestAuth"))
        }
    };

    private static void AssertCleanDetail(IActionResult actionResult, int expectedStatus, string expectedSubstring)
    {
        var obj = actionResult.Should().BeAssignableTo<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(expectedStatus);
        var problem = obj.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Status.Should().Be(expectedStatus);
        problem.Detail.Should().NotBeNullOrWhiteSpace();
        problem.Detail.Should().Contain(expectedSubstring);
        foreach (var forbidden in ForbiddenLeaks)
        {
            problem.Detail.Should().NotContain(forbidden);
        }
    }

    [Fact(DisplayName = "M6-RFC7807-01: All 9 core v1 controllers strip raw prefixes, machine codes, and DLQ jargon from ProblemDetails.Detail")]
    public async Task CoreV1Controllers_SanitizeProblemDetailsDetail_AcrossAllNineControllers()
    {
        var actorId = Guid.NewGuid();

        // 1. AdminController
        var adminSender = new Mock<ISender>();
        adminSender.Setup(s => s.Send(It.IsAny<UpdateSystemConfigCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SystemConfigItemDto>.Failure("CONFLICT: SYSTEM_CONFIG_LOCKED — Không thể cập nhật cấu hình khi có ca thi đang diễn ra."));
        var adminCtrl = new AdminController(adminSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Admin) };
        AssertCleanDetail(
            await adminCtrl.UpdateSystemConfig("SessionInactivityTimeoutMinutes", new UpdateSystemConfigRequest { Value = "5" }, default),
            StatusCodes.Status409Conflict,
            "Không thể cập nhật cấu hình khi có ca thi đang diễn ra.");

        // 2. AuthController
        var authSender = new Mock<ISender>();
        authSender.Setup(s => s.Send(It.IsAny<RefreshTokenCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<RefreshTokenResponse>.Failure("CONFLICT: Phiên làm mới token đang được xử lý đồng thời."));
        var authCtrl = new AuthController(authSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Student) };
        AssertCleanDetail(
            await authCtrl.RefreshToken(new RefreshTokenRequest("refresh-token-value"), default),
            StatusCodes.Status409Conflict,
            "Phiên làm mới token đang được xử lý đồng thời.");

        // 3. ClassesController
        var classesSender = new Mock<ISender>();
        classesSender.Setup(s => s.Send(It.IsAny<AddClassStudentCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<AddClassStudentResponseDto>.Failure("FORBIDDEN: Giảng viên không phụ trách lớp học phần này."));
        var classesCtrl = new ClassesController(classesSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Lecturer) };
        AssertCleanDetail(
            await classesCtrl.AddStudentToClass(Guid.NewGuid(), new AddClassStudentRequest(StudentCode: "SE180001")),
            StatusCodes.Status403Forbidden,
            "Giảng viên không phụ trách lớp học phần này.");

        // 4. CoursesController
        var coursesSender = new Mock<ISender>();
        coursesSender.Setup(s => s.Send(It.IsAny<UpdateCourseConfigurationCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CourseConfigurationDto>.Failure("NOT_FOUND: Không tìm thấy môn học yêu cầu."));
        var coursesCtrl = new CoursesController(coursesSender.Object) { ControllerContext = BuildContext(actorId, UserRole.DepartmentHead) };
        AssertCleanDetail(
            await coursesCtrl.UpdateConfiguration(Guid.NewGuid(), new UpdateCourseConfigRequestDto(), default),
            StatusCodes.Status404NotFound,
            "Không tìm thấy môn học yêu cầu.");

        // 5. InClassShiftsController
        var inClassSender = new Mock<ISender>();
        inClassSender.Setup(s => s.Send(It.IsAny<GetInClassShiftPoolStatsQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<InClassShiftPoolStatsResponse>.Failure("VALIDATION: Mã lớp học phần không hợp lệ."));
        var inClassCtrl = new InClassShiftsController(inClassSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Lecturer) };
        AssertCleanDetail(
            await inClassCtrl.GetPoolStats(Guid.NewGuid(), default),
            StatusCodes.Status400BadRequest,
            "Mã lớp học phần không hợp lệ.");

        // 6. MockExamsController
        var mockSender = new Mock<ISender>();
        mockSender.Setup(s => s.Send(It.IsAny<StartMockExamCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<StartMockExamResponse>.Failure("FORBIDDEN: Sinh viên chưa ghi danh vào lớp học phần đang hoạt động."));
        var mockCtrl = new MockExamsController(mockSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Student) };
        AssertCleanDetail(
            await mockCtrl.StartSession(new StartMockExamRequest(Guid.NewGuid(), false), default),
            StatusCodes.Status403Forbidden,
            "Sinh viên chưa ghi danh vào lớp học phần đang hoạt động.");

        // 7. OfficialExamsController
        var officialSender = new Mock<ISender>();
        officialSender.Setup(s => s.Send(It.IsAny<LockExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<LockExamTicketResponseDto>.Failure("CONFLICT: TICKET_ALREADY_LOCKED — Vé thi đã được khóa trước đó."));
        var officialCtrl = new OfficialExamsController(officialSender.Object) { ControllerContext = BuildContext(actorId, UserRole.ExaminationOfficer) };
        AssertCleanDetail(
            await officialCtrl.LockTicketGrade(Guid.NewGuid(), null, default),
            StatusCodes.Status409Conflict,
            "Vé thi đã được khóa trước đó.");

        // 8. PracticeController
        var practiceSender = new Mock<ISender>();
        practiceSender.Setup(s => s.Send(It.IsAny<NextQuestionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<NextQuestionResponse>.Failure("SESSION_TIMEOUT_410: Phiên luyện tập đã hết hạn do không tương tác."));
        var practiceCtrl = new PracticeController(practiceSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Student) };
        AssertCleanDetail(
            await practiceCtrl.GetNextQuestion(Guid.NewGuid(), default),
            StatusCodes.Status410Gone,
            "Phiên luyện tập đã hết hạn do không tương tác.");

        // 9. DeadLetterQueueController
        var dlqSender = new Mock<ISender>();
        dlqSender.Setup(s => s.Send(It.IsAny<ReplayDlqTaskCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Unit>.Failure("NOT_FOUND: Không tìm thấy tác vụ xử lý lại tương ứng."));
        var dlqCtrl = new DeadLetterQueueController(dlqSender.Object) { ControllerContext = BuildContext(actorId, UserRole.Admin) };
        AssertCleanDetail(
            await dlqCtrl.ReplayAdminDlqTask(Guid.NewGuid()),
            StatusCodes.Status404NotFound,
            "Không tìm thấy tác vụ xử lý lại tương ứng.");
    }

    [Fact(DisplayName = "M6-RFC7807-02: OfficialExamsController, StudentController and VerificationController preserve machine errorCode in Extensions after Detail sanitization")]
    public async Task OfficialStudentAndVerificationControllers_PreserveErrorCodeInExtensions()
    {
        var actorId = Guid.NewGuid();

        var officialSender = new Mock<ISender>();
        officialSender.Setup(s => s.Send(It.IsAny<LockExamTicketCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<LockExamTicketResponseDto>.Failure("CONFLICT: TICKET_ALREADY_LOCKED — Vé thi đã được khóa trước đó."));
        var officialCtrl = new OfficialExamsController(officialSender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.ExaminationOfficer)
        };
        var lockResult = await officialCtrl.LockTicketGrade(Guid.NewGuid(), null, default);
        var lockObj = lockResult.Should().BeAssignableTo<ObjectResult>().Subject;
        var lockProblem = lockObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        lockProblem.Detail.Should().Be("Vé thi đã được khóa trước đó.");
        lockProblem.Extensions["errorCode"].Should().Be("TICKET_ALREADY_LOCKED");

        var studentSender = new Mock<ISender>();
        studentSender.Setup(s => s.Send(It.IsAny<OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade.GetOfficialExamGradeQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(OralExamination.Application.Common.Models.Result<OralExamination.Application.Features.Student.DTOs.StudentOfficialExamGradeDto>.Failure("GRADE_NOT_PUBLISHED: Điểm thi chưa được công bố."));
        var studentCtrl = new StudentController(studentSender.Object)
        {
            ControllerContext = BuildContext(actorId, UserRole.Student)
        };
        var gradeResult = await studentCtrl.GetOfficialExamGrade(Guid.NewGuid(), null, default);
        var gradeObj = gradeResult.Should().BeAssignableTo<ObjectResult>().Subject;
        gradeObj.StatusCode.Should().Be(StatusCodes.Status422UnprocessableEntity);
        var gradeProblem = gradeObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        gradeProblem.Detail.Should().Be("Điểm thi chưa được công bố.");
        gradeProblem.Extensions["errorCode"].Should().Be("GRADE_NOT_PUBLISHED");

        var verifySender = new Mock<ISender>();
        verifySender.Setup(s => s.Send(It.IsAny<OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate.VerifyGradeCertificateQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(OralExamination.Application.Common.Models.Result<OralExamination.Application.Features.OfficialExams.DTOs.GradeCertificateVerificationDto>.Failure("VALIDATION: INVALID_CERTIFICATE_HASH: Mã chứng thư số phải là 64 ký tự hex."));
        var verifyCtrl = new VerificationController(verifySender.Object);
        var verifyResult = await verifyCtrl.VerifyGradeCertificate("bad-hash", default);
        var verifyObj = verifyResult.Should().BeAssignableTo<ObjectResult>().Subject;
        verifyObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var verifyProblem = verifyObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        verifyProblem.Detail.Should().Be("Mã chứng thư số phải là 64 ký tự hex.");
        verifyProblem.Extensions["errorCode"].Should().Be("INVALID_CERTIFICATE_HASH");
    }
}
