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
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerCourses;
using OralExamination.Application.Features.Lecturer.Queries.GetLecturerDashboard;

namespace API.Controllers.v1;

/// <summary>
/// Controller phục vụ Bảng điều khiển Giảng viên & Trưởng bộ môn (Lecturer Dashboard — BE-V11 / FE-10).
/// </summary>
[ApiController]
[Route("api/v1/lecturer")]
[Authorize(Roles = "lecturer,department_head")]
public class LecturerController(ISender sender) : ControllerBase
{
    private readonly ISender _sender = sender;

    private Guid GetCurrentUserId()
    {
        var claim = User?.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User?.FindFirstValue("sub");

        if (Guid.TryParse(claim, out var id) && id != Guid.Empty)
        {
            return id;
        }

        return Guid.Empty;
    }

    [HttpGet("dashboard")]
    [HttpGet("/api/v1/dashboard/lecturer")]
    public async Task<IActionResult> GetDashboard(
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? lecturerId = null,
        CancellationToken cancellationToken = default)
    {
        _ = lecturerId;
        var resolvedUserId = GetCurrentUserId();
        if (resolvedUserId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetLecturerDashboardQuery(resolvedUserId, courseId), cancellationToken);
        if (!result.IsSuccess)
        {
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                    Type = "https://oralexam.fpt.edu.vn/errors/lecturer-403"
                }, result.Error));
            }

            return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy thông tin giảng viên.",
                Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                Type = "https://oralexam.fpt.edu.vn/errors/lecturer-404"
            }, result.Error));
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Danh sách môn học giảng viên được phân công (course_lecturers).
    /// Trưởng BM nhận toàn bộ môn đang active thuộc phạm vi quản lý.
    /// </summary>
    [HttpGet("courses")]
    public async Task<IActionResult> GetMyCourses(CancellationToken cancellationToken = default)
    {
        var resolvedUserId = GetCurrentUserId();
        if (resolvedUserId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetLecturerCoursesQuery(resolvedUserId), cancellationToken);
        if (!result.IsSuccess)
        {
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                    Type = "https://oralexam.fpt.edu.vn/errors/lecturer-403"
                }, result.Error));
            }

            if (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase))
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Không tìm thấy giảng viên.",
                    Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                    Type = "https://oralexam.fpt.edu.vn/errors/lecturer-404"
                }, result.Error));
            }

            return StatusCode(StatusCodes.Status401Unauthorized, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status401Unauthorized,
                Title = "Unauthorized",
                Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                Type = "https://oralexam.fpt.edu.vn/errors/lecturer-401"
            }, result.Error));
        }

        return Ok(result.Value);
    }
}
