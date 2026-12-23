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
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using OralExamination.API.Hubs;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;
using OralExamination.Application.Features.QuestionBank.Commands.BatchSubmitQuestionsForReview;
using OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank.Queries.GetQuestions;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features;

public sealed class Wave4ApiPolishTests
{
    private static QuestionsController CreateQuestionsController(ISender sender, string role)
    {
        return new QuestionsController(sender)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                        new Claim(ClaimTypes.Role, role)
                    ], "TestAuth"))
                }
            }
        };
    }

    private static CreateDraftQuestionRequestDto BuildCreateDraftRequest(string usageScope) =>
        new(
            CourseId: Guid.NewGuid(),
            Title: "Question Title",
            Content: "Question content body",
            SampleAnswer: new string('A', 60),
            KeyPoints: ["Point 1"],
            Difficulty: QuestionDifficulty.Medium,
            BloomLevel: BloomLevel.Understand,
            Source: QuestionSource.Manual,
            UsageScope: usageScope,
            HasFollowUp: false,
            FollowUpPrompt: null);

    private static void AssertProblemResult(IActionResult actionResult, int expectedStatus, string expectedDetailFragment)
    {
        if (expectedStatus == StatusCodes.Status404NotFound)
        {
            var notFound = actionResult.Should().BeOfType<NotFoundObjectResult>().Subject;
            notFound.StatusCode.Should().Be(StatusCodes.Status404NotFound);
            var problem = notFound.Value.Should().BeOfType<ProblemDetails>().Subject;
            problem.Status.Should().Be(StatusCodes.Status404NotFound);
            problem.Detail.Should().Contain(expectedDetailFragment);
            return;
        }

        var objectResult = actionResult.Should().BeAssignableTo<ObjectResult>().Subject;
        objectResult.StatusCode.Should().Be(expectedStatus);
        var details = objectResult.Value.Should().BeOfType<ProblemDetails>().Subject;
        details.Status.Should().Be(expectedStatus);
        details.Detail.Should().Contain(expectedDetailFragment);
    }

    [Theory(DisplayName = "W4-Q-01: QuestionsController ánh xạ nhất quán NOT_FOUND -> 404 và CONFLICT -> 409 RFC 7807 trên tất cả action")]
    [InlineData("NOT_FOUND: Không tìm thấy tài nguyên câu hỏi.", StatusCodes.Status404NotFound, "Không tìm thấy tài nguyên câu hỏi.")]
    [InlineData("CONFLICT: Câu hỏi đang xung đột trạng thái.", StatusCodes.Status409Conflict, "Câu hỏi đang xung đột trạng thái.")]
    public async Task QuestionsController_MapsNotFoundAndConflictConsistentlyAcrossAllActions(
        string errorMessage,
        int expectedStatus,
        string expectedDetailFragment)
    {
        var senderMock = new Mock<ISender>();
        senderMock
            .Setup(s => s.Send(It.IsAny<CreateDraftQuestionCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Failure(errorMessage));
        senderMock
            .Setup(s => s.Send(It.IsAny<BatchApproveQuestionsCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<BatchApproveQuestionsResponseDto>.Failure(errorMessage));
        senderMock
            .Setup(s => s.Send(It.IsAny<BatchSubmitQuestionsForReviewCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<BatchSubmitQuestionsForReviewResponseDto>.Failure(errorMessage));
        senderMock
            .Setup(s => s.Send(It.IsAny<GenerateQuestionsFromCloCommand>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<GenerateQuestionsFromCloResponseDto>.Failure(errorMessage));
        senderMock
            .Setup(s => s.Send(It.IsAny<GetQuestionsQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<PagedResult<QuestionSummaryDto>>.Failure(errorMessage));

        var lecturerCtrl = CreateQuestionsController(senderMock.Object, UserRole.Lecturer);
        var headCtrl = CreateQuestionsController(senderMock.Object, UserRole.DepartmentHead);

        AssertProblemResult(
            await lecturerCtrl.CreateDraftQuestion(BuildCreateDraftRequest("exam")),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await lecturerCtrl.CreatePracticeQuestion(BuildCreateDraftRequest("practice")),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await lecturerCtrl.CreateOfficialExamQuestion(BuildCreateDraftRequest("exam")),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await headCtrl.BatchApprove(new BatchApproveQuestionsRequestDto(Guid.NewGuid(), [])),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await lecturerCtrl.BatchSubmitReview(new BatchSubmitQuestionsForReviewRequestDto(Guid.NewGuid(), [Guid.NewGuid()], null)),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await lecturerCtrl.GenerateFromClo(new GenerateQuestionsFromCloRequestDto(
                Guid.NewGuid(),
                ["CLO1"],
                ["Topic"],
                1,
                "practice",
                [BloomLevel.Understand],
                new DifficultyDistributionDto(1, 0, 0))),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await lecturerCtrl.GetQuestions(new GetQuestionsQuery()),
            expectedStatus,
            expectedDetailFragment);

        AssertProblemResult(
            await headCtrl.GetMyApprovedQuestions(new GetQuestionsQuery()),
            expectedStatus,
            expectedDetailFragment);
    }

    private static OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new OralExamDbContext(options);
    }

    private static AntiCheatHub CreateAntiCheatHub(
        OralExamDbContext context,
        Mock<IGroupManager> groupManagerMock,
        Guid? userId,
        string? role,
        string? authVersionClaim = null,
        string connectionId = "conn-inbox")
    {
        var claims = new List<Claim>();
        if (userId.HasValue)
        {
            claims.Add(new Claim(ClaimTypes.NameIdentifier, userId.Value.ToString()));
        }

        if (role is not null)
        {
            claims.Add(new Claim(ClaimTypes.Role, role));
        }

        if (authVersionClaim is not null)
        {
            claims.Add(new Claim("auth_version", authVersionClaim));
        }

        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuthScheme"));
        var callerContextMock = new Mock<HubCallerContext>();
        callerContextMock.Setup(c => c.ConnectionId).Returns(connectionId);
        callerContextMock.Setup(c => c.User).Returns(principal);
        callerContextMock.Setup(c => c.ConnectionAborted).Returns(CancellationToken.None);

        return new AntiCheatHub(context)
        {
            Context = callerContextMock.Object,
            Groups = groupManagerMock.Object
        };
    }

    [Fact(DisplayName = "W4-HUB-01: AntiCheatHub.JoinIncidentInbox cho phép EO hợp lệ khớp auth_version và MustChangePassword=false")]
    public async Task AntiCheatHub_JoinIncidentInbox_AllowsValidActiveOfficerWithMatchingAuthVersion()
    {
        await using var db = CreateDbContext();
        var officer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.valid@hub.test",
            FullName = "Valid EO",
            Role = UserRole.ExaminationOfficer,
            IsActive = true,
            MustChangePassword = false,
            AuthVersion = 4
        };
        db.Users.Add(officer);
        await db.SaveChangesAsync();

        var groupsMock = new Mock<IGroupManager>();
        groupsMock
            .Setup(g => g.AddToGroupAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()))
            .Returns(Task.CompletedTask);

        var hub = CreateAntiCheatHub(db, groupsMock, officer.Id, UserRole.ExaminationOfficer, authVersionClaim: "4", connectionId: "conn-eo-valid");

        await hub.JoinIncidentInbox();

        groupsMock.Verify(
            g => g.AddToGroupAsync("conn-eo-valid", AntiCheatHub.OfficerInbox, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact(DisplayName = "W4-HUB-02: AntiCheatHub.JoinIncidentInbox chặn auth_version cũ/lỗi, MustChangePassword, tài khoản khóa và non-EO")]
    public async Task AntiCheatHub_JoinIncidentInbox_RejectsStaleMalformedAuthVersionMustChangePasswordInactiveAndNonOfficer()
    {
        await using var db = CreateDbContext();
        var activeOfficer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.stale@hub.test",
            FullName = "Active EO",
            Role = UserRole.ExaminationOfficer,
            IsActive = true,
            MustChangePassword = false,
            AuthVersion = 3
        };
        var mustChangeOfficer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.mustchange@hub.test",
            FullName = "Must Change EO",
            Role = UserRole.ExaminationOfficer,
            IsActive = true,
            MustChangePassword = true,
            AuthVersion = 1
        };
        var inactiveOfficer = new User
        {
            Id = Guid.NewGuid(),
            Email = "eo.inactive@hub.test",
            FullName = "Inactive EO",
            Role = UserRole.ExaminationOfficer,
            IsActive = false,
            MustChangePassword = false,
            AuthVersion = 1
        };
        var proctor = new User
        {
            Id = Guid.NewGuid(),
            Email = "proctor@hub.test",
            FullName = "Proctor",
            Role = UserRole.Proctor,
            IsActive = true,
            MustChangePassword = false,
            AuthVersion = 1
        };
        db.Users.AddRange(activeOfficer, mustChangeOfficer, inactiveOfficer, proctor);
        await db.SaveChangesAsync();

        var groupsMock = new Mock<IGroupManager>();

        // 1. Stale auth_version
        var staleHub = CreateAntiCheatHub(db, groupsMock, activeOfficer.Id, UserRole.ExaminationOfficer, authVersionClaim: "2");
        (await FluentActions.Awaiting(() => staleHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*");

        // 2. Malformed auth_version (non-integer & blank)
        var malformedHub = CreateAntiCheatHub(db, groupsMock, activeOfficer.Id, UserRole.ExaminationOfficer, authVersionClaim: "not-a-number");
        (await FluentActions.Awaiting(() => malformedHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*auth_version*");

        var blankAuthVerHub = CreateAntiCheatHub(db, groupsMock, activeOfficer.Id, UserRole.ExaminationOfficer, authVersionClaim: "   ");
        (await FluentActions.Awaiting(() => blankAuthVerHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*auth_version*");

        // 3. MustChangePassword == true
        var mustChangeHub = CreateAntiCheatHub(db, groupsMock, mustChangeOfficer.Id, UserRole.ExaminationOfficer, authVersionClaim: "1");
        (await FluentActions.Awaiting(() => mustChangeHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*");

        // 4. Inactive EO
        var inactiveHub = CreateAntiCheatHub(db, groupsMock, inactiveOfficer.Id, UserRole.ExaminationOfficer, authVersionClaim: "1");
        (await FluentActions.Awaiting(() => inactiveHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*");

        // 5. Non-EO role claim
        var nonEoClaimHub = CreateAntiCheatHub(db, groupsMock, proctor.Id, UserRole.Proctor, authVersionClaim: "1");
        (await FluentActions.Awaiting(() => nonEoClaimHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*");

        // 6. Non-EO DB role even if caller token claims EO
        var staleRoleHub = CreateAntiCheatHub(db, groupsMock, proctor.Id, UserRole.ExaminationOfficer, authVersionClaim: "1");
        (await FluentActions.Awaiting(() => staleRoleHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*FORBIDDEN*");

        // 7. Missing identity claim -> UNAUTHORIZED
        var anonymousHub = CreateAntiCheatHub(db, groupsMock, userId: null, role: UserRole.ExaminationOfficer, authVersionClaim: "1");
        (await FluentActions.Awaiting(() => anonymousHub.JoinIncidentInbox())
            .Should().ThrowAsync<HubException>())
            .WithMessage("*UNAUTHORIZED*");

        groupsMock.Verify(
            g => g.AddToGroupAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    private static IncidentCenterController CreateIncidentCenterController()
    {
        var senderMock = new Mock<ISender>();
        var scopeFactoryMock = new Mock<IServiceScopeFactory>();
        var loggerMock = new Mock<ILogger<IncidentCenterController>>();

        return new IncidentCenterController(senderMock.Object, scopeFactoryMock.Object, loggerMock.Object)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()),
                        new Claim(ClaimTypes.Role, UserRole.Proctor)
                    ], "TestAuth"))
                }
            }
        };
    }

    [Fact(DisplayName = "W4-INC-01: IncidentCenterController.Report trả HTTP 400 RFC 7807 khi dưới 2 thí sinh phân biệt hoặc lý do không hợp lệ")]
    public async Task IncidentCenterController_Report_ReturnsRfc7807BadRequest_ForUnderTwoDistinctTicketsOrInvalidReason()
    {
        var controller = CreateIncidentCenterController();
        var shiftId = Guid.NewGuid();
        var ticketId = Guid.NewGuid();
        var ticketId2 = Guid.NewGuid();

        // 1. Single ticket (< 2 distinct)
        var singleResult = await controller.Report(
            shiftId,
            new IncidentCenterController.Batch([ticketId], "Mất điện cả phòng lab"),
            CancellationToken.None);
        var singleObj = singleResult.Should().BeAssignableTo<ObjectResult>().Subject;
        singleObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var singleProblem = singleObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        singleProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        singleProblem.Title.Should().Be("Yêu cầu không hợp lệ");
        singleProblem.Detail.Should().Be("Báo cáo sự cố theo nhóm phòng thi cần chọn ít nhất 2 thí sinh. Với sự cố đơn lẻ 1 thí sinh, vui lòng báo cáo trực tiếp tại thẻ ghế thí sinh.");

        // 2. Duplicate single ticket ([t1, t1] -> 1 distinct < 2)
        var duplicateResult = await controller.Report(
            shiftId,
            new IncidentCenterController.Batch([ticketId, ticketId], "Mất mạng cục bộ"),
            CancellationToken.None);
        var duplicateObj = duplicateResult.Should().BeAssignableTo<ObjectResult>().Subject;
        duplicateObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var duplicateProblem = duplicateObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        duplicateProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        duplicateProblem.Title.Should().Be("Yêu cầu không hợp lệ");
        duplicateProblem.Detail.Should().Contain("ít nhất 2 thí sinh");

        // 3. Blank reason
        var blankReasonResult = await controller.Report(
            shiftId,
            new IncidentCenterController.Batch([ticketId, ticketId2], "   "),
            CancellationToken.None);
        var blankObj = blankReasonResult.Should().BeAssignableTo<ObjectResult>().Subject;
        blankObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var blankProblem = blankObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        blankProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        blankProblem.Title.Should().Be("Yêu cầu không hợp lệ");
        blankProblem.Detail.Should().Be("Danh sách sự cố (1–500 mục hợp lệ) và lý do (1–500 ký tự) không hợp lệ.");

        // 4. Reason > 500 characters
        var longReasonResult = await controller.Report(
            shiftId,
            new IncidentCenterController.Batch([ticketId, ticketId2], new string('x', 501)),
            CancellationToken.None);
        var longObj = longReasonResult.Should().BeAssignableTo<ObjectResult>().Subject;
        longObj.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        var longProblem = longObj.Value.Should().BeOfType<ProblemDetails>().Subject;
        longProblem.Status.Should().Be(StatusCodes.Status400BadRequest);
        longProblem.Title.Should().Be("Yêu cầu không hợp lệ");
        longProblem.Detail.Should().Be("Danh sách sự cố (1–500 mục hợp lệ) và lý do (1–500 ký tự) không hợp lệ.");
    }
}
