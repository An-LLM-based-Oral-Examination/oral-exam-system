using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;
using OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;
using OralExamination.Application.Features.Appeals.Commands.CreateAppeal;
using OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;
using OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;
using OralExamination.Application.Features.Appeals.Queries.GetAppealById;
using OralExamination.Application.Features.Appeals.Queries.GetAppealEvidence;
using OralExamination.Application.Features.Appeals.Queries.GetAppeals;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace API.Controllers.v1;

/// <summary>
/// Controller xử lý quy trình Phúc khảo Nội bộ (Internal Appeals) — MF-04.
/// Chuẩn RESTful RFC 7807 Problem Details.
/// </summary>
[ApiController]
[Route("api/v1/[controller]")]
[Authorize]
public class AppealsController : ControllerBase
{
    private readonly ISender _sender;

    public AppealsController(ISender sender)
    {
        _sender = sender;
    }

    private Guid GetCurrentUserId()
    {
        var claim = User?.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User?.FindFirst("sub")?.Value;

        if (Guid.TryParse(claim, out var id))
        {
            return id;
        }

        return Guid.Empty;
    }

    private Guid GetAuthenticatedUserId()
    {
        var claim = User?.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User?.FindFirst("sub")?.Value;
        return Guid.TryParse(claim, out var id) ? id : Guid.Empty;
    }

    /// <summary>
    /// Sinh viên nộp đơn phúc khảo bài thi chính thức (MF-04).
    /// </summary>
    [HttpPost]
    [HttpPost("/api/v1/student/appeals")]
    [Authorize(Roles = "student")]
    public async Task<IActionResult> CreateAppeal(
        [FromBody] CreateAppealRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new CreateAppealCommand(
            studentId,
            request.TicketId,
            request.SubmissionId,
            request.Reason,
            request.TargetQuestionId,
            request.TargetItemId
        );

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "appeal-create") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return UnprocessableEntity(new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/appeal-failed",
                Title = "Unprocessable Entity",
                Status = StatusCodes.Status422UnprocessableEntity,
                Detail = result.Error
            });
        }

        return CreatedAtAction(nameof(GetAppealById), new { id = result.Value.Id }, result.Value);
    }

    /// <summary>
    /// Tra cứu danh sách đơn phúc khảo có hỗ trợ lọc theo trạng thái, ca thi, sinh viên, người thụ lý.
    /// </summary>
    [HttpGet]
    [Authorize(Roles = "student,lecturer,department_head,examination_officer")]
    public async Task<IActionResult> GetAppeals(
        [FromQuery] string? status,
        [FromQuery] Guid? sessionId,
        [FromQuery] Guid? studentId,
        [FromQuery] Guid? assignedTo,
        CancellationToken cancellationToken = default)
    {
        var requesterId = GetAuthenticatedUserId();
        if (requesterId == Guid.Empty)
        {
            return Unauthorized();
        }
        var requesterRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var query = new GetAppealsQuery(status, sessionId, studentId, assignedTo, requesterId, requesterRole);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "appeal-query") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return BadRequest(new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/query-failed",
                Title = "Bad Request",
                Status = StatusCodes.Status400BadRequest,
                Detail = result.Error
            });
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Tra cứu chi tiết một đơn phúc khảo theo ID.
    /// </summary>
    [HttpGet("{id:guid}")]
    [Authorize(Roles = "student,lecturer,department_head,examination_officer")]
    public async Task<IActionResult> GetAppealById(
        Guid id,
        CancellationToken cancellationToken = default)
    {
        var requesterId = GetAuthenticatedUserId();
        if (requesterId == Guid.Empty)
        {
            return Unauthorized();
        }
        var requesterRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var query = new GetAppealByIdQuery(id, requesterId, requesterRole);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "appeal-detail") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return NotFound(new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/not-found",
                Title = "Not Found",
                Status = StatusCodes.Status404NotFound,
                Detail = result.Error
            });
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Cán bộ Khảo thí thẩm định và ra quyết định phúc khảo (APPROVED / REJECTED).
    /// </summary>
    [HttpPut("{id:guid}/review")]
    [HttpPut("{id:guid}/decision")]
    [HttpPut("/api/v1/examination-officer/appeals/{id:guid}/decision")]
    [HttpPost("/api/v1/examination-officer/appeals/{id:guid}/decision")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> ReviewAppeal(
        Guid id,
        [FromBody] ReviewAppealRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var reviewerId = GetAuthenticatedUserId();
        if (reviewerId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new ReviewAppealDecisionCommand(
            id,
            reviewerId,
            request.Decision,
            request.ProposedScore,
            request.ReviewNotes
        );

        var result = await _sender.Send(command, cancellationToken);
        return AppealMutationResult(result, "decision");
    }

    /// <summary>
    /// Cán bộ Khảo thí phân công một giảng viên đang hoạt động chấm lại đơn phúc khảo.
    /// </summary>
    [HttpPut("{id:guid}/assign-lecturer")]
    [HttpPost("{id:guid}/assign-lecturer")]
    [HttpPost("/api/v1/examination-officer/appeals/{id:guid}/assign-lecturer")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> AssignLecturer(
        Guid id,
        [FromBody] AssignAppealLecturerRequestDto request,
        CancellationToken cancellationToken)
    {
        var assignerId = GetAuthenticatedUserId();
        if (assignerId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new AssignAppealLecturerCommand(id, assignerId, request.LecturerId),
            cancellationToken);
        return AppealMutationResult(result, "assign-lecturer");
    }

    /// <summary>
    /// Thuật toán đề xuất phân bổ tự động chấm lại đơn phúc khảo định mức <= 24 bài/GV (MF-04).
    /// Cán bộ Khảo thí xem trước trước khi bấm phân công hàng loạt.
    /// </summary>
    [HttpGet("/api/v1/examination-officer/appeals/allocation-proposal")]
    [HttpGet("/api/v1/examination-officer/appeals/propose-allocation")]
    [HttpGet("allocation-proposal")]
    [HttpGet("propose-allocation")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> GetAllocationProposal(
        [FromQuery] Guid? sessionId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }
        var actorRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var query = new GetAppealAllocationProposalQuery(sessionId, actorId, actorRole);
        var result = await _sender.Send(query, cancellationToken);
        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "allocation-proposal") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return UnprocessableEntity(new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/allocation-proposal-failed",
                Title = "Unprocessable Entity",
                Status = StatusCodes.Status422UnprocessableEntity,
                Detail = result.Error
            });
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Cán bộ Khảo thí xác nhận lưu phân công chấm lại đồng loạt sau khi điều chỉnh thủ công.
    /// </summary>
    [HttpPost("/api/v1/examination-officer/appeals/batch-assign")]
    [HttpPost("batch-assign")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> BatchAssign(
        [FromBody] BatchAssignAppealsRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var officerId = GetAuthenticatedUserId();
        if (officerId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new BatchAssignAppealsCommand(officerId, request.Assignments);
        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "batch-assign") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return UnprocessableEntity(new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/batch-assign-failed",
                Title = "Unprocessable Entity",
                Status = StatusCodes.Status422UnprocessableEntity,
                Detail = result.Error
            });
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Truy xuất bằng chứng chấm lại đơn lẻ của đúng 1 vé thi phúc khảo (BOLA-locked, không lộ sinh viên khác trong ca).
    /// </summary>
    [HttpGet("{appealId:guid}/evidence")]
    [HttpGet("/api/v1/lecturer/appeals/{appealId:guid}/evidence")]
    [HttpGet("/api/v1/examination-officer/appeals/{appealId:guid}/evidence")]
    [Authorize(Roles = "lecturer,examination_officer")]
    [ProducesResponseType(typeof(AuditEvidenceItemDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAppealEvidence(
        Guid appealId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetAppealEvidenceQuery(appealId, actorId), cancellationToken);
        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "appeal-evidence") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return NotFound(new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy.",
                Detail = result.Error,
                Type = "https://oralexam.fpt.edu.vn/errors/appeal-evidence-404"
            });
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên được phân công gửi điểm chấm lại và giải trình; One-Way Lock chỉ mở cho transaction này.
    /// </summary>
    [HttpPut("{id:guid}/regrade")]
    [HttpPut("/api/v1/lecturer/appeals/{id:guid}/regrade")]
    [Authorize(Roles = "lecturer")]
    public async Task<IActionResult> Regrade(
        Guid id,
        [FromBody] RegradeAppealRequestDto request,
        CancellationToken cancellationToken)
    {
        var lecturerId = GetAuthenticatedUserId();
        if (lecturerId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new RegradeAppealCommand(id, lecturerId, request.NewScore, request.ReviewNotes),
            cancellationToken);
        return AppealMutationResult(result, "regrade");
    }

    private IActionResult? TryMapPrefixedProblem(string? error, string operation)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return null;
        }

        if (error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Không được phép.",
                Detail = error,
                Type = $"https://oralexam.fpt.edu.vn/errors/{operation}-403"
            });
        }

        if (error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy.",
                Detail = error,
                Type = $"https://oralexam.fpt.edu.vn/errors/{operation}-404"
            });
        }

        if (error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase))
        {
            return UnprocessableEntity(new ProblemDetails
            {
                Status = StatusCodes.Status422UnprocessableEntity,
                Title = "Không thể xử lý yêu cầu.",
                Detail = error,
                Type = $"https://oralexam.fpt.edu.vn/errors/{operation}-422"
            });
        }

        if (error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase))
        {
            return Conflict(new ProblemDetails
            {
                Status = StatusCodes.Status409Conflict,
                Title = "Xung đột trạng thái tài nguyên.",
                Detail = error,
                Type = $"https://oralexam.fpt.edu.vn/errors/{operation}-409"
            });
        }

        return null;
    }

    private IActionResult AppealMutationResult(Result<AppealResponseDto> result, string operation)
    {
        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        var statusCode = result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status403Forbidden
            : result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status404NotFound
            : result.Error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status422UnprocessableEntity
            : result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status409Conflict
            : result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status404NotFound
            : result.Error.Contains("không phải người được phân công", StringComparison.OrdinalIgnoreCase)
                ? StatusCodes.Status403Forbidden
                : StatusCodes.Status409Conflict;

        return StatusCode(statusCode, new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status404NotFound => "Không tìm thấy.",
                StatusCodes.Status403Forbidden => "Không được phép.",
                StatusCodes.Status422UnprocessableEntity => "Không thể xử lý yêu cầu.",
                _ => "Xung đột trạng thái tài nguyên."
            },
            Detail = result.Error,
            Type = $"https://oralexam.fpt.edu.vn/errors/appeal-{operation}-{statusCode}"
        });
    }
}
