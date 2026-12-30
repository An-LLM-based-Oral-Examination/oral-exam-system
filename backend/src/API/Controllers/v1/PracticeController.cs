using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.Practice.Commands.AbortLivePracticeSession;
using OralExamination.Application.Features.Practice.Commands.CompleteLivePracticeSession;
using OralExamination.Application.Features.Practice.Commands.CreateLivePracticeToken;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.Commands.StartPracticeSession;
using OralExamination.Application.Features.Practice.Commands.SubmitPracticeAnswer;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Application.Features.Practice.Queries.GetPracticeRuntimeConfig;
using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;

namespace API.Controllers.v1;

[ApiController]
[Route("api/v1/[controller]")]
[Authorize(Roles = "student")]
public class PracticeController : ControllerBase
{
    private readonly ISender _sender;

    public PracticeController(ISender sender)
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

    private IActionResult UnauthorizedProblem() =>
        StatusCode(StatusCodes.Status401Unauthorized, new ProblemDetails
        {
            Status = StatusCodes.Status401Unauthorized,
            Title = "Unauthorized",
            Detail = "Chưa xác thực danh tính sinh viên.",
            Type = "https://tools.ietf.org/html/rfc7807"
        });

    /// <summary>
    /// Lấy cấu hình runtime động của phân hệ Luyện tập (MF-01) cho Sinh viên (số câu Progressive, giới hạn follow-up, timeout, buffer).
    /// </summary>
    [HttpGet("config")]
    public async Task<IActionResult> GetRuntimeConfig(
        [FromQuery] Guid? courseId = null,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetCurrentUserId();
        if (studentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var result = await _sender.Send(new GetPracticeRuntimeConfigQuery(courseId, studentId), cancellationToken);
        return Ok(result.Value);
    }

    /// <summary>
    /// Phát hành Ephemeral Token (Gemini 3.8 Live) và tạo phiên trò chuyện học tập theo môn học (Trợ giảng AI Live).
    /// </summary>
    [HttpPost("live-sessions/token")]
    public async Task<IActionResult> CreateLiveSessionToken(
        [FromBody] CreateLivePracticeTokenRequest request,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetCurrentUserId();
        if (studentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var result = await _sender.Send(
            new CreateLivePracticeTokenCommand(studentId, request.CourseId, request.Difficulty, request.Persona),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapLivePracticeProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Hoàn tất phiên Trợ giảng AI Live, lưu hội thoại (Zero-R2) và tạo bản tổng kết học tập 4 ý (không chấm điểm 0–10).
    /// </summary>
    [HttpPost("live-sessions/{sessionId:guid}/complete")]
    public async Task<IActionResult> CompleteLiveSession(
        Guid sessionId,
        [FromBody] CompleteLivePracticeSessionRequest request,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetCurrentUserId();
        if (studentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var result = await _sender.Send(
            new CompleteLivePracticeSessionCommand(
                sessionId,
                studentId,
                request.Turns ?? new System.Collections.Generic.List<LivePracticeTurnDto>(),
                request.DurationSeconds,
                request.OffTopicStrikes,
                request.TerminationReason ?? string.Empty),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapLivePracticeProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Hủy phiên Trợ giảng AI Live (chỉ hoàn quota ngày khi <= 15s và chưa có lượt nói sinh viên).
    /// </summary>
    [HttpPost("live-sessions/{sessionId:guid}/abort")]
    public async Task<IActionResult> AbortLiveSession(
        Guid sessionId,
        [FromBody] AbortLivePracticeSessionRequest? request,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetCurrentUserId();
        if (studentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var result = await _sender.Send(
            new AbortLivePracticeSessionCommand(
                sessionId,
                studentId,
                request?.Reason,
                request?.HadAnyUserTurn ?? false),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapLivePracticeProblem(result.Error);
        }

        return Ok(result.Value);
    }

    private IActionResult MapLivePracticeProblem(string error)
    {
        var (statusCode, title, detail) = error switch
        {
            var err when err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status403Forbidden, "Forbidden", err["FORBIDDEN:".Length..].Trim()),
            var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status404NotFound, "Not Found", err["NOT_FOUND:".Length..].Trim()),
            var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status409Conflict, "Conflict", err["CONFLICT:".Length..].Trim()),
            var err when err.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status422UnprocessableEntity, "Unprocessable Entity", err["UNPROCESSABLE:".Length..].Trim()),
            var err when err.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status422UnprocessableEntity, "Unprocessable Entity", err["VALIDATION:".Length..].Trim()),
            var err when err.StartsWith("QUOTA_EXCEEDED:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status429TooManyRequests, "Too Many Requests", err["QUOTA_EXCEEDED:".Length..].Trim()),
            var err when err.StartsWith("SERVICE_UNAVAILABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status503ServiceUnavailable, "Service Unavailable", err["SERVICE_UNAVAILABLE:".Length..].Trim()),
            _ => (StatusCodes.Status400BadRequest, "Bad Request", error)
        };

        var sanitizedDetail = ApiErrorMessageSanitizer.CleanDetail(error);
        var problem = Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = string.IsNullOrWhiteSpace(sanitizedDetail) ? detail : sanitizedDetail,
            Type = "https://tools.ietf.org/html/rfc7807"
        }, error);

        return StatusCode(statusCode, problem);
    }

    [HttpPost("sessions")]
    public async Task<IActionResult> StartSession([FromBody] StartPracticeSessionRequest request, CancellationToken cancellationToken = default)
    {
        var studentId = GetCurrentUserId();
        if (studentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var resolvedDifficulties = request.Difficulties is { Count: > 0 }
            ? request.Difficulties
            : request.SelectedDifficulties;

        var resolvedQuestionCount = request.QuestionCount ?? request.TotalQuestions;

        var resolvedDifficulty = !string.IsNullOrWhiteSpace(request.Difficulty)
            ? request.Difficulty
            : (resolvedDifficulties is { Count: > 0 } ? resolvedDifficulties[0] : null);

        var isProgressiveDifficulty = string.Equals(resolvedDifficulty?.Trim(), "progressive", StringComparison.OrdinalIgnoreCase);
        var isExplicitPerQuestion = string.Equals(request.PracticeMode?.Trim(), "per_question", StringComparison.OrdinalIgnoreCase);

        var isFullSession = request.IsFullSession
            || string.Equals(request.PracticeMode, "full_session", StringComparison.OrdinalIgnoreCase)
            || string.Equals(request.PracticeMode, "progressive", StringComparison.OrdinalIgnoreCase)
            || (isProgressiveDifficulty && !isExplicitPerQuestion);

        var resolvedPracticeMode = isProgressiveDifficulty && !isExplicitPerQuestion
            ? "full_session"
            : request.PracticeMode;

        var command = new StartPracticeSessionCommand(
            studentId,
            request.CourseId,
            resolvedDifficulty,
            resolvedQuestionCount,
            isFullSession,
            request.Topic,
            resolvedDifficulties,
            resolvedPracticeMode,
            request.QuestionTypeIds
        );

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase) &&
                !result.Error.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase) &&
                !result.Error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase))
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Không tìm thấy tài nguyên.",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (IsUnprocessablePracticeError(result.Error, allowGenericValidation: false))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status422UnprocessableEntity,
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7231#section-6.5.1"
            }, result.Error));
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy chi tiết phiên luyện tập và danh sách câu trả lời đã nộp (kèm điểm số nếu đã chấm).
    /// </summary>
    [HttpGet("sessions/{sessionId:guid}")]
    public async Task<IActionResult> GetSession(Guid sessionId, CancellationToken cancellationToken = default)
    {
        var currentUserId = GetCurrentUserId();
        if (currentUserId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var query = new OralExamination.Application.Features.Practice.Queries.GetPracticeSession.GetPracticeSessionQuery(
            sessionId,
            currentUserId,
            false
        );
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có quyền", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Session Not Found",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy câu hỏi tiếp theo cho chế độ [Per-Question] theo yêu cầu (On-Demand).
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/next-question")]
    public async Task<IActionResult> GetNextQuestion(Guid sessionId, CancellationToken cancellationToken = default)
    {
        var targetStudentId = GetCurrentUserId();
        if (targetStudentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var command = new NextQuestionCommand(sessionId, targetStudentId);
        var result = await _sender.Send(command, cancellationToken);

        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
        if (result.Error.StartsWith("SESSION_TIMEOUT_410:", StringComparison.OrdinalIgnoreCase) ||
            result.Error.StartsWith("GONE:", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("không có tương tác trong hơn", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("timed out", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status410Gone, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status410Gone,
                Title = "Session Timed Out",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("không có quyền", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Forbidden",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        if (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("not found", StringComparison.OrdinalIgnoreCase))
        {
            return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Session Not Found",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        if (result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("đã kết thúc", StringComparison.OrdinalIgnoreCase) ||
            result.Error.Contains("đã được nộp", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status409Conflict, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status409Conflict,
                Title = "Conflict",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
        {
            Status = StatusCodes.Status400BadRequest,
            Title = "Yêu cầu không hợp lệ",
            Detail = cleanDetail,
            Type = "https://tools.ietf.org/html/rfc7807"
        }, result.Error));
    }

    [HttpPost("sessions/{sessionId}/answers")]
    public async Task<IActionResult> SubmitAnswer(Guid sessionId, [FromBody] SubmitPracticeAnswerRequest request, CancellationToken cancellationToken = default)
    {
        var targetStudentId = GetCurrentUserId();
        if (targetStudentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var command = new SubmitPracticeAnswerCommand(
            sessionId,
            request.QuestionId,
            targetStudentId,
            request.AnswerText,
            request.IsFollowUp,
            request.ParentAnswerId,
            request.QuestionItemId,
            request.InputModality
        );

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error.StartsWith("VOICE_ONLY_MODE:", StringComparison.OrdinalIgnoreCase))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status422UnprocessableEntity,
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Type = "https://oralexam.fpt.edu.vn/errors/voice-only-mode"
                }, result.Error));
            }

            if (IsUnprocessablePracticeError(result.Error))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status422UnprocessableEntity,
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("SESSION_TIMEOUT_410:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("GONE:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có tương tác trong hơn", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("timed out", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status410Gone, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status410Gone,
                    Title = "Session Timed Out",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có quyền", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase))
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Not Found",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã kết thúc", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã được nộp", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status409Conflict, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status409Conflict,
                    Title = "Conflict",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Bad Request",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }
        return Accepted(new { answerId = result.Value }); // HTTP 202
    }

    [HttpPost("sessions/{sessionId}/batch-submit")]
    [HttpPost("sessions/{sessionId}/batch-answers")]
    public async Task<IActionResult> SubmitBatch(Guid sessionId, [FromBody] SubmitPracticeBatchRequest request, CancellationToken cancellationToken = default)
    {
        var targetStudentId = GetCurrentUserId();
        if (targetStudentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var command = new OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch.SubmitPracticeBatchCommand(
            sessionId,
            targetStudentId,
            request.Answers
        );

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error.StartsWith("VOICE_ONLY_MODE:", StringComparison.OrdinalIgnoreCase))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status422UnprocessableEntity,
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Type = "https://oralexam.fpt.edu.vn/errors/voice-only-mode"
                }, result.Error));
            }

            if (IsUnprocessablePracticeError(result.Error))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status422UnprocessableEntity,
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("SESSION_TIMEOUT_410:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("GONE:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có tương tác trong hơn", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("timed out", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status410Gone, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status410Gone,
                    Title = "Session Timed Out",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có quyền", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase))
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Not Found",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã kết thúc", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã được nộp", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status409Conflict, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status409Conflict,
                    Title = "Conflict",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Bad Request",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }
        return Accepted(); // HTTP 202
    }

    [HttpPost("sessions/{sessionId:guid}/complete")]
    public async Task<IActionResult> CompleteSession(Guid sessionId, CancellationToken cancellationToken = default)
    {
        var targetStudentId = GetCurrentUserId();
        if (targetStudentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var command = new OralExamination.Application.Features.Practice.Commands.CompletePracticeSession.CompletePracticeSessionCommand(
            sessionId,
            targetStudentId
        );

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có quyền", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase))
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Not Found",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("SESSION_TIMEOUT_410:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("GONE:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("không có tương tác trong hơn", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("timed out", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status410Gone, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status410Gone,
                    Title = "Gone",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            if (result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã kết thúc", StringComparison.OrdinalIgnoreCase) ||
                result.Error.Contains("đã bị hủy", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status409Conflict, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Status = StatusCodes.Status409Conflict,
                    Title = "Conflict",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Bad Request",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            }, result.Error));
        }

        return Ok(new { message = "Phiên luyện tập đã kết thúc thành công." });
    }

    private static bool IsUnprocessablePracticeError(string? error, bool allowGenericValidation = true)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return false;
        }

        if (error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase)
            || error.StartsWith("VOICE_ONLY_MODE:", StringComparison.OrdinalIgnoreCase)
            || error.Contains("PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK", StringComparison.OrdinalIgnoreCase)
            || error.Contains("INVALID_QUESTION_ITEM", StringComparison.OrdinalIgnoreCase)
            || error.Contains("INVALID_QUESTION_TYPE", StringComparison.OrdinalIgnoreCase)
            || error.Contains("INVALID_INPUT_MODALITY", StringComparison.OrdinalIgnoreCase)
            || error.Contains("ARCHETYPE_FOLLOW_UP_FORBIDDEN", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return allowGenericValidation && error.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase);
    }

    [HttpGet("student/history")]
    public async Task<IActionResult> GetStudentHistory(CancellationToken cancellationToken = default)
    {
        var targetStudentId = GetCurrentUserId();
        if (targetStudentId == Guid.Empty)
        {
            return UnauthorizedProblem();
        }

        var query = new OralExamination.Application.Features.Practice.Queries.GetStudentPracticeHistory.GetStudentPracticeHistoryQuery(targetStudentId);
        var result = await _sender.Send(query, cancellationToken);

        return Ok(result.Value);
    }
}

public record SubmitPracticeBatchRequest(
    Guid StudentId,
    System.Collections.Generic.List<OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch.BatchAnswerDto> Answers
);

public record SubmitPracticeAnswerRequest(
    Guid QuestionId,
    Guid StudentId,
    string AnswerText,
    bool IsFollowUp,
    Guid? ParentAnswerId,
    Guid? QuestionItemId = null,
    string? InputModality = null
);

public sealed record CreateLivePracticeTokenRequest(
    Guid CourseId,
    string? Difficulty = null,
    string? Persona = null);

public sealed record CompleteLivePracticeSessionRequest(
    System.Collections.Generic.List<LivePracticeTurnDto>? Turns,
    int DurationSeconds,
    int OffTopicStrikes,
    string? TerminationReason);

public sealed record AbortLivePracticeSessionRequest(
    string? Reason = null,
    bool HadAnyUserTurn = false);
