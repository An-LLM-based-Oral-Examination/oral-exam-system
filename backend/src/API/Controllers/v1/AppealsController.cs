using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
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

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status422UnprocessableEntity,
                "Unprocessable Entity",
                "https://oralexam.fpt.edu.vn/errors/appeal-failed",
                useUnprocessableResult: true);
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
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? semesterId = null,
        CancellationToken cancellationToken = default)
    {
        var requesterId = GetAuthenticatedUserId();
        if (requesterId == Guid.Empty)
        {
            return Unauthorized();
        }
        var requesterRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var query = new GetAppealsQuery(status, sessionId, studentId, assignedTo, requesterId, requesterRole, courseId, semesterId);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "appeal-query") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status400BadRequest,
                "Bad Request",
                "https://oralexam.fpt.edu.vn/errors/query-failed",
                useBadRequestResult: true);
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

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status404NotFound,
                "Not Found",
                "https://oralexam.fpt.edu.vn/errors/not-found",
                useNotFoundResult: true);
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
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? semesterId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }
        var actorRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
        var query = new GetAppealAllocationProposalQuery(sessionId, actorId, actorRole, courseId, semesterId);
        var result = await _sender.Send(query, cancellationToken);
        if (!result.IsSuccess)
        {
            if (TryMapPrefixedProblem(result.Error, "allocation-proposal") is { } prefixedResult)
            {
                return prefixedResult;
            }

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status422UnprocessableEntity,
                "Unprocessable Entity",
                "https://oralexam.fpt.edu.vn/errors/allocation-proposal-failed",
                useUnprocessableResult: true);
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

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status422UnprocessableEntity,
                "Unprocessable Entity",
                "https://oralexam.fpt.edu.vn/errors/batch-assign-failed",
                useUnprocessableResult: true);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Truy xuất bằng chứng chấm lại đơn lẻ của đúng 1 vé thi phúc khảo (BOLA-locked, không lộ sinh viên khác trong ca).
    /// </summary>
    [HttpGet("{appealId:guid}/evidence")]
    [HttpGet("/api/v1/lecturer/appeals/{appealId:guid}/evidence")]
    [HttpGet("/api/v1/examination-officer/appeals/{appealId:guid}/evidence")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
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

            return CreateAppealProblemDetails(
                result.Error,
                StatusCodes.Status404NotFound,
                "Không tìm thấy.",
                "https://oralexam.fpt.edu.vn/errors/appeal-evidence-404",
                useNotFoundResult: true);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên được phân công gửi điểm chấm lại và giải trình; One-Way Lock chỉ mở cho transaction này.
    /// </summary>
    [HttpPut("{id:guid}/regrade")]
    [HttpPut("/api/v1/lecturer/appeals/{id:guid}/regrade")]
    [Authorize(Roles = "lecturer,department_head")]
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

        if (request.HasScalarScore == (request.AnswerScores != null))
        {
            return CreateAppealProblemDetails(
                "VALIDATION: INVALID_APPEAL_SCORE_SCOPE: Chỉ gửi điểm theo phạm vi câu hoặc ý phúc khảo.",
                StatusCodes.Status400BadRequest,
                "Dữ liệu đầu vào không hợp lệ.",
                "https://oralexam.fpt.edu.vn/errors/regrade-validation",
                fallbackErrorCode: "INVALID_APPEAL_SCORE_SCOPE",
                useBadRequestResult: true);
        }

        var result = await _sender.Send(
            new RegradeAppealCommand(id, lecturerId, request.NewScore, request.ReviewNotes, request.AnswerScores),
            cancellationToken);
        return AppealMutationResult(result, "regrade");
    }

    private static readonly (string Prefix, int StatusCode, string DefaultErrorCode)[] KnownStatusPrefixes =
    [
        ("FORBIDDEN:", StatusCodes.Status403Forbidden, "FORBIDDEN"),
        ("LOCKED:", StatusCodes.Status403Forbidden, "LOCKED"),
        ("NOT_FOUND:", StatusCodes.Status404NotFound, "NOT_FOUND"),
        ("UNPROCESSABLE:", StatusCodes.Status422UnprocessableEntity, "UNPROCESSABLE_ENTITY"),
        ("CONFLICT:", StatusCodes.Status409Conflict, "CONFLICT"),
        ("VALIDATION:", StatusCodes.Status400BadRequest, "VALIDATION_FAILED"),
        ("BAD_REQUEST:", StatusCodes.Status400BadRequest, "BAD_REQUEST")
    ];

    private IActionResult CreateAppealProblemDetails(
        string? rawError,
        int statusCode,
        string title,
        string fallbackTypeUri,
        string? fallbackErrorCode = null,
        bool useNotFoundResult = false,
        bool useConflictResult = false,
        bool useUnprocessableResult = false,
        bool useBadRequestResult = false)
    {
        var trimmed = (rawError ?? string.Empty).Trim();
        var afterStatusPrefix = trimmed;
        string? matchedFallbackCode = fallbackErrorCode;

        foreach (var (prefix, _, defaultCode) in KnownStatusPrefixes)
        {
            if (trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                var rest = trimmed[prefix.Length..].Trim();
                afterStatusPrefix = string.IsNullOrWhiteSpace(rest) ? trimmed : rest;
                matchedFallbackCode ??= defaultCode;
                break;
            }
        }

        var (machineCode, currentDraftVersion, parsedDetail) =
            OfficialExamProblemHelper.ParseMachineCodeAndMetadata(afterStatusPrefix);
        var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(parsedDetail);
        if (string.IsNullOrWhiteSpace(cleanDetail))
        {
            cleanDetail = ApiErrorMessageSanitizer.CleanDetail(trimmed);
        }

        var effectiveErrorCode = machineCode ?? matchedFallbackCode ?? statusCode switch
        {
            StatusCodes.Status403Forbidden => "FORBIDDEN",
            StatusCodes.Status404NotFound => "NOT_FOUND",
            StatusCodes.Status422UnprocessableEntity => "UNPROCESSABLE_ENTITY",
            StatusCodes.Status409Conflict => "CONFLICT",
            _ => "BAD_REQUEST"
        };

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = cleanDetail,
            Type = OfficialExamProblemHelper.BuildErrorTypeUri(machineCode, fallbackTypeUri)
        };

        OfficialExamProblemHelper.ApplyExtensions(problem, effectiveErrorCode, currentDraftVersion);

        if (useNotFoundResult)
        {
            return NotFound(problem);
        }

        if (useConflictResult)
        {
            return Conflict(problem);
        }

        if (useUnprocessableResult)
        {
            return UnprocessableEntity(problem);
        }

        if (useBadRequestResult)
        {
            return BadRequest(problem);
        }

        return StatusCode(statusCode, problem);
    }

    private IActionResult? TryMapPrefixedProblem(string? error, string operation)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return null;
        }

        var trimmed = error.TrimStart();
        if (trimmed.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase))
        {
            var isLocked = trimmed.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase);
            return CreateAppealProblemDetails(
                error,
                StatusCodes.Status403Forbidden,
                "Không được phép.",
                $"https://oralexam.fpt.edu.vn/errors/{operation}-403",
                fallbackErrorCode: isLocked ? "LOCKED" : "FORBIDDEN");
        }

        if (trimmed.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase))
        {
            return CreateAppealProblemDetails(
                error,
                StatusCodes.Status404NotFound,
                "Không tìm thấy.",
                $"https://oralexam.fpt.edu.vn/errors/{operation}-404",
                fallbackErrorCode: "NOT_FOUND",
                useNotFoundResult: true);
        }

        if (trimmed.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase))
        {
            return CreateAppealProblemDetails(
                error,
                StatusCodes.Status422UnprocessableEntity,
                "Không thể xử lý yêu cầu.",
                $"https://oralexam.fpt.edu.vn/errors/{operation}-422",
                fallbackErrorCode: "UNPROCESSABLE_ENTITY",
                useUnprocessableResult: true);
        }

        if (trimmed.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase))
        {
            return CreateAppealProblemDetails(
                error,
                StatusCodes.Status409Conflict,
                "Xung đột trạng thái tài nguyên.",
                $"https://oralexam.fpt.edu.vn/errors/{operation}-409",
                fallbackErrorCode: "CONFLICT",
                useConflictResult: true);
        }

        if (trimmed.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("BAD_REQUEST:", StringComparison.OrdinalIgnoreCase))
        {
            var isValidation = trimmed.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase);
            return CreateAppealProblemDetails(
                error,
                StatusCodes.Status400BadRequest,
                "Dữ liệu đầu vào không hợp lệ.",
                $"https://oralexam.fpt.edu.vn/errors/{operation}-400",
                fallbackErrorCode: isValidation ? "VALIDATION_FAILED" : "BAD_REQUEST",
                useBadRequestResult: true);
        }

        return null;
    }

    private IActionResult AppealMutationResult(Result<AppealResponseDto> result, string operation)
    {
        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        var rawError = result.Error ?? string.Empty;
        var trimmed = rawError.TrimStart();
        var statusCode = trimmed.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status403Forbidden
            : trimmed.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status404NotFound
            : trimmed.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status422UnprocessableEntity
            : trimmed.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status409Conflict
            : trimmed.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase)
              || trimmed.StartsWith("BAD_REQUEST:", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status400BadRequest
            : trimmed.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)
            ? StatusCodes.Status404NotFound
            : trimmed.Contains("không phải người được phân công", StringComparison.OrdinalIgnoreCase)
                ? StatusCodes.Status403Forbidden
                : StatusCodes.Status409Conflict;

        var title = statusCode switch
        {
            StatusCodes.Status404NotFound => "Không tìm thấy.",
            StatusCodes.Status403Forbidden => "Không được phép.",
            StatusCodes.Status422UnprocessableEntity => "Không thể xử lý yêu cầu.",
            StatusCodes.Status400BadRequest => "Dữ liệu đầu vào không hợp lệ.",
            _ => "Xung đột trạng thái tài nguyên."
        };

        return CreateAppealProblemDetails(
            rawError,
            statusCode,
            title,
            $"https://oralexam.fpt.edu.vn/errors/appeal-{operation}-{statusCode}");
    }
}
