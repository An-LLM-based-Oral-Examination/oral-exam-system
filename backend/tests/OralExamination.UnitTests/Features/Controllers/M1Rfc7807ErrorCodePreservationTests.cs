using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using API.Controllers.v1;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using OralExamination.API.Configuration;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy.Commands.JoinClass;
using OralExamination.Application.Features.AcademicHierarchy.DTOs;
using OralExamination.Application.Features.Admin.Commands.UpdateSystemConfig;
using OralExamination.Application.Features.Admin.DTOs;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Application.Features.Courses.Queries.GetCourseConfiguration;
using OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;
using OralExamination.Application.Features.Notifications.Commands.MarkNotificationRead;
using Xunit;

namespace OralExamination.UnitTests.Features.Controllers;

public sealed class M1Rfc7807ErrorCodePreservationTests
{
    [Theory]
    [InlineData(
        "CONFLICT: SYSTEM_CONFIG_LOCKED: Không thể thay đổi tham số.",
        "SYSTEM_CONFIG_LOCKED",
        "Không thể thay đổi tham số.")]
    [InlineData(
        "TICKET_ALREADY_LOCKED: Vé thi đã khóa.",
        "TICKET_ALREADY_LOCKED",
        "Vé thi đã khóa.")]
    [InlineData(
        "INVALID_PASSWORD: Mật khẩu lớp không chính xác.",
        "INVALID_PASSWORD",
        "Mật khẩu lớp không chính xác.")]
    [InlineData(
        "JOIN_DISABLED: Lớp học phần đang khóa tự tham gia.",
        "JOIN_DISABLED",
        "Lớp học phần đang khóa tự tham gia.")]
    [InlineData(
        "ALREADY_ENROLLED: Bạn đã tham gia lớp này.",
        "ALREADY_ENROLLED",
        "Bạn đã tham gia lớp này.")]
    [InlineData(
        "FORBIDDEN: Bạn không có quyền thực hiện thao tác này.",
        null,
        "Bạn không có quyền thực hiện thao tác này.")]
    [InlineData(
        "CONFLICT: Dữ liệu trùng lặp.",
        null,
        "Dữ liệu trùng lặp.")]
    public void ExtractCodeAndCleanDetail_PreservesSpecificDomainCode_AndCleansDetail(
        string rawError,
        string? expectedCode,
        string expectedCleanDetail)
    {
        var (errorCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(rawError);

        errorCode.Should().Be(expectedCode);
        cleanDetail.Should().Be(expectedCleanDetail);
        ApiErrorMessageSanitizer.CleanDetail(rawError).Should().Be(expectedCleanDetail);
    }

    [Fact]
    public void ApiProblemsEnrich_ExtractsLeadingMachineCode_BeforeSanitizingDetail()
    {
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Path = "/api/v1/official-exams/tickets/lock";

        var problem = new ProblemDetails
        {
            Title = "Conflict",
            Detail = "CONFLICT: TICKET_ALREADY_LOCKED: Vé thi đã bị khóa trước đó."
        };

        ApiProblems.Enrich(httpContext, problem, StatusCodes.Status409Conflict);

        problem.Detail.Should().Be("Vé thi đã bị khóa trước đó.");
        problem.Extensions.Should().ContainKey("errorCode");
        problem.Extensions["errorCode"].Should().Be("TICKET_ALREADY_LOCKED");
    }

    [Fact]
    public void ApiProblemsEnrich_FallsBackToDefaultStatusCode_WhenOnlyGenericTransportPrefixExists()
    {
        var httpContext = new DefaultHttpContext();
        httpContext.Request.Path = "/api/v1/admin/users";

        var problem = new ProblemDetails
        {
            Title = "Conflict",
            Detail = "CONFLICT: Email đã tồn tại."
        };

        ApiProblems.Enrich(httpContext, problem, StatusCodes.Status409Conflict);

        problem.Detail.Should().Be("Email đã tồn tại.");
        problem.Extensions["errorCode"].Should().Be("CONFLICT");
    }

    [Theory]
    [InlineData("INVALID_PASSWORD: Mật khẩu lớp không chính xác.", StatusCodes.Status400BadRequest, "INVALID_PASSWORD", "Mật khẩu lớp không chính xác.")]
    [InlineData("JOIN_DISABLED: Lớp này hiện đang khóa tự tham gia.", StatusCodes.Status400BadRequest, "JOIN_DISABLED", "Lớp này hiện đang khóa tự tham gia.")]
    [InlineData("JOIN_DISABLED: Lớp học phần này đang bị vô hiệu hóa.", StatusCodes.Status403Forbidden, "JOIN_DISABLED", "Lớp học phần này đang bị vô hiệu hóa.")]
    [InlineData("ALREADY_ENROLLED: Bạn đã tham gia lớp này.", StatusCodes.Status409Conflict, "ALREADY_ENROLLED", "Bạn đã tham gia lớp này.")]
    public async Task ClassesController_JoinClass_PreservesMachineErrorCode_InProblemDetails(
        string rawError,
        int expectedStatus,
        string expectedErrorCode,
        string expectedDetail)
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<JoinClassCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<JoinClassResponseDto>.Failure(rawError));

        var controller = new ClassesController(sender.Object)
        {
            ControllerContext = ControllerContextFor(Guid.NewGuid(), "student")
        };

        var result = await controller.JoinClass(new JoinClassRequest("JOIN01", "pass123"), null, CancellationToken.None);

        var objectResult = result.Should().BeAssignableTo<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(expectedStatus);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Detail.Should().Be(expectedDetail);
        problem.Extensions["errorCode"].Should().Be(expectedErrorCode);
    }

    [Fact]
    public async Task CoursesController_UpdateConfiguration_And_GetConfiguration_ReturnProblemDetailsWithErrorCode()
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<UpdateCourseConfigurationCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CourseConfigurationDto>.Failure("CONFIG_OUT_OF_RANGE: Thời gian đệm không hợp lệ."));
        sender.Setup(s => s.Send(It.IsAny<GetCourseConfigurationQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<CourseConfigurationDto>.Failure("COURSE_NOT_FOUND: Không tìm thấy môn học."));

        var controller = new CoursesController(sender.Object)
        {
            ControllerContext = ControllerContextFor(Guid.NewGuid(), "department_head")
        };

        var updateResult = await controller.UpdateConfiguration(
            Guid.NewGuid(),
            new UpdateCourseConfigRequestDto { TranscriptBufferSeconds = 5, MaxFollowUpQuestions = 2, HasFollowUp = true },
            CancellationToken.None);

        var unprocessable = updateResult.Should().BeOfType<UnprocessableEntityObjectResult>().Subject;
        var updateProblem = unprocessable.Value.Should().BeOfType<ProblemDetails>().Subject;
        updateProblem.Detail.Should().Be("Thời gian đệm không hợp lệ.");
        updateProblem.Extensions["errorCode"].Should().Be("CONFIG_OUT_OF_RANGE");

        var getResult = await controller.GetConfiguration(Guid.NewGuid(), CancellationToken.None);

        var notFound = getResult.Should().BeOfType<NotFoundObjectResult>().Subject;
        var getProblem = notFound.Value.Should().BeOfType<ProblemDetails>().Subject;
        getProblem.Detail.Should().Be("Không tìm thấy môn học.");
        getProblem.Extensions["errorCode"].Should().Be("COURSE_NOT_FOUND");
    }

    [Fact]
    public async Task AdminController_UpdateSystemConfig_PreservesMachineErrorCode()
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<UpdateSystemConfigCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<SystemConfigItemDto>.Failure("CONFLICT: SYSTEM_CONFIG_LOCKED: Tham số đang bị khóa."));

        var controller = new AdminController(sender.Object)
        {
            ControllerContext = ControllerContextFor(Guid.NewGuid(), "admin")
        };

        var result = await controller.UpdateSystemConfig(
            "MaxPracticeFollowUpQuestions",
            new UpdateSystemConfigRequest { Value = "2" },
            CancellationToken.None);

        var objectResult = result.Should().BeOfType<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var problem = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        problem.Detail.Should().Be("Tham số đang bị khóa.");
        problem.Extensions["errorCode"].Should().Be("SYSTEM_CONFIG_LOCKED");
    }

    [Fact]
    public async Task DeadLetterQueueController_And_NotificationsController_PreserveMachineErrorCode()
    {
        var sender = new Mock<ISender>();
        sender.Setup(s => s.Send(It.IsAny<ReplayDlqTaskCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Unit>.Failure("CONFLICT: DLQ_ALREADY_RESOLVED: Tác vụ đã được xử lý."));
        sender.Setup(s => s.Send(It.IsAny<MarkNotificationReadCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<bool>.Failure("NOT_FOUND: NOTIFICATION_NOT_FOUND: Không tìm thấy thông báo."));

        var dlqController = new DeadLetterQueueController(sender.Object)
        {
            ControllerContext = ControllerContextFor(Guid.NewGuid(), "admin")
        };
        var dlqResult = await dlqController.ReplayAdminDlqTask(Guid.NewGuid());
        var dlqConflict = dlqResult.Should().BeOfType<ConflictObjectResult>().Subject;
        dlqConflict.StatusCode.Should().Be(StatusCodes.Status409Conflict);
        var dlqProblem = dlqConflict.Value.Should().BeOfType<ProblemDetails>().Subject;
        dlqProblem.Detail.Should().Be("Tác vụ đã được xử lý.");
        dlqProblem.Extensions["errorCode"].Should().Be("DLQ_ALREADY_RESOLVED");

        var notifController = new NotificationsController(sender.Object)
        {
            ControllerContext = ControllerContextFor(Guid.NewGuid(), "student")
        };
        var notifResult = await notifController.MarkRead(Guid.NewGuid(), CancellationToken.None);
        var notifNotFound = notifResult.Should().BeOfType<NotFoundObjectResult>().Subject;
        var notifProblem = notifNotFound.Value.Should().BeOfType<ProblemDetails>().Subject;
        notifProblem.Detail.Should().Be("Không tìm thấy thông báo.");
        notifProblem.Extensions["errorCode"].Should().Be("NOTIFICATION_NOT_FOUND");
    }

    private static ControllerContext ControllerContextFor(Guid userId, string role) => new()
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
}
