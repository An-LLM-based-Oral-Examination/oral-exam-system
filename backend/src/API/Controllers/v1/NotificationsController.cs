using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.Notifications.Commands.MarkAllNotificationsRead;
using OralExamination.Application.Features.Notifications.Commands.MarkNotificationRead;
using OralExamination.Application.Features.Notifications.Queries.GetNotifications;

namespace API.Controllers.v1;

/// <summary>
/// Controller quản lý thông báo trong ứng dụng (In-App Notifications — BE-V07 / FE-11).
/// </summary>
[ApiController]
[Route("api/v1/notifications")]
[Authorize]
public class NotificationsController(ISender sender) : ControllerBase
{
    private readonly ISender _sender = sender;

    private Guid GetCurrentUserId()
    {
        var claim = User?.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User?.FindFirst("sub")?.Value;

        if (Guid.TryParse(claim, out var id) && id != Guid.Empty)
        {
            return id;
        }

        return Guid.Empty;
    }

    [HttpGet]
    public async Task<IActionResult> GetNotifications(
        [FromQuery] bool? unreadOnly = null,
        [FromQuery] int limit = 50,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 0,
        CancellationToken cancellationToken = default)
    {
        var userId = GetCurrentUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetNotificationsQuery(userId, unreadOnly, limit, page, pageSize), cancellationToken);
        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            if (result.Error?.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) == true)
            {
                var forbiddenProblem = new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://oralexam.fpt.edu.vn/errors/notifications-403"
                };
                forbiddenProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status403Forbidden);
                return StatusCode(StatusCodes.Status403Forbidden, forbiddenProblem);
            }

            var notFoundProblem = new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy người dùng.",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/notifications-404"
            };
            notFoundProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status404NotFound);
            return NotFound(notFoundProblem);
        }

        return Ok(result.Value);
    }

    [HttpPut("{id:guid}/read")]
    [HttpPost("{id:guid}/read")]
    [HttpPatch("{id:guid}/read")]
    public async Task<IActionResult> MarkRead(
        [FromRoute] Guid id,
        CancellationToken cancellationToken = default)
    {
        var userId = GetCurrentUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new MarkNotificationReadCommand(userId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapNotificationError(result.Error, "Không thể đánh dấu đã đọc.");
        }

        return Ok(new { id, notificationId = id, isRead = true, readAt = DateTime.UtcNow });
    }

    [HttpPut("read-all")]
    [HttpPost("read-all")]
    public async Task<IActionResult> MarkAllRead(CancellationToken cancellationToken = default)
    {
        var userId = GetCurrentUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new MarkAllNotificationsReadCommand(userId), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapNotificationError(result.Error, "Không thể đánh dấu tất cả thông báo.");
        }

        return Ok(new { isReadAll = true, updatedCount = result.Value, message = "Đã đánh dấu tất cả thông báo là đã đọc." });
    }

    private IActionResult MapNotificationError(string? error, string badRequestTitle)
    {
        var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(error);
        if (error?.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) == true)
        {
            var forbiddenProblem = new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Forbidden",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/notifications-403"
            };
            forbiddenProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status403Forbidden);
            return StatusCode(StatusCodes.Status403Forbidden, forbiddenProblem);
        }

        if (error?.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) == true)
        {
            var notFoundProblem = new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Not Found",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/notifications-404"
            };
            notFoundProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status404NotFound);
            return NotFound(notFoundProblem);
        }

        var badRequestProblem = new ProblemDetails
        {
            Status = StatusCodes.Status400BadRequest,
            Title = badRequestTitle,
            Detail = cleanDetail,
            Type = "https://oralexam.fpt.edu.vn/errors/notifications-400"
        };
        badRequestProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status400BadRequest);
        return BadRequest(badRequestProblem);
    }
}
