using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;
using OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace API.Controllers.v1;

/// <summary>
/// Controller phục vụ Giám thị Coi thi Phòng Lab Kiosk 40 máy trạm (BE-V10 / FE-P01):
/// - Giám sát sơ đồ 40 ghế ca thi thời gian thực
/// - Điểm danh xác nhận thẻ SV/CCCD mở vé thi
/// - Ghi nhận biên bản vi phạm quy chế Kiosk Lockdown vào exam_anti_cheat_logs
/// </summary>
[ApiController]
[Route("api/v1/proctor")]
[Authorize(Roles = "proctor,lecturer,examination_officer")]
public class ProctorController(ISender sender) : ControllerBase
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

    [HttpGet("shifts/{shiftId:guid}/attendance")]
    [HttpGet("shifts/{shiftId:guid}/seats")]
    public async Task<IActionResult> GetShiftAttendance(
        [FromRoute] Guid shiftId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty) return Unauthorized();
        var result = await _sender.Send(new GetShiftAttendanceQuery(shiftId, actorId), cancellationToken);
        if (!result.IsSuccess)
        {
            return ProctorProblem(result.Error);
        }

        return Ok(result.Value);
    }

    [HttpPost("shifts/{shiftId:guid}/attendance")]
    [HttpPost("shifts/{shiftId:guid}/check-in")]
    [Authorize(Roles = "proctor,lecturer")]
    public async Task<IActionResult> UpdateShiftAttendance(
        [FromRoute] Guid shiftId,
        [FromBody] UpdateTicketAttendanceRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var ticketId = request?.TicketId ?? Guid.Empty;
        return await UpdateAttendanceCore(ticketId, request, cancellationToken, shiftId);
    }

    [HttpPost("check-in")]
    [Authorize(Roles = "proctor,lecturer")]
    public async Task<IActionResult> CheckInByTicketBody(
        [FromBody] UpdateTicketAttendanceRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var ticketId = request?.TicketId ?? Guid.Empty;
        return await UpdateAttendance(ticketId, request, cancellationToken);
    }

    [HttpPut("tickets/{ticketId:guid}/attendance")]
    [HttpPost("tickets/{ticketId:guid}/check-in")]
    [Authorize(Roles = "proctor,lecturer")]
    public async Task<IActionResult> UpdateAttendance(
        [FromRoute] Guid ticketId,
        [FromBody] UpdateTicketAttendanceRequest? request = null,
        CancellationToken cancellationToken = default)
        => await UpdateAttendanceCore(ticketId, request, cancellationToken);

    private async Task<IActionResult> UpdateAttendanceCore(Guid ticketId, UpdateTicketAttendanceRequest? request,
        CancellationToken cancellationToken, Guid? expectedShiftId = null)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new UpdateTicketAttendanceCommand(
                actorId,
                ticketId,
                request?.IsPresent ?? true,
                request?.IpAddress,
                request?.Note,
                request?.SeatNumber,
                expectedShiftId),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return ProctorProblem(result.Error);
        }

        return Ok(result.Value);
    }

    [HttpPost("tickets/{ticketId:guid}/suspend")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> SuspendTicket(
        [FromRoute] Guid ticketId,
        [FromBody] SuspendExamTicketRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new SuspendExamTicketCommand(actorId, ticketId, request.Reason, request.BlurViolationCount),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return ProctorProblem(result.Error);
        }

        return Ok(result.Value);
    }

    [HttpPost("tickets/{ticketId:guid}/direct-check-in-verification/confirm")]
    [Authorize(Roles = "proctor,lecturer")]
    [ProducesResponseType(typeof(DirectCheckInVerificationResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> ConfirmDirectCheckInVerification(
        [FromRoute] Guid ticketId,
        [FromBody] ConfirmDirectCheckInVerificationRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty) return Unauthorized();
        var result = await _sender.Send(
            new ConfirmDirectCheckInVerificationCommand(actorId, ticketId, request?.Note),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : ProctorProblem(result.Error);
    }

    [HttpPost("shifts/{shiftId:guid}/violations")]
    [Authorize(Roles = "proctor,lecturer")]
    public async Task<IActionResult> RecordViolation(
        [FromRoute] Guid shiftId,
        [FromBody] RecordProctorViolationRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new RecordProctorViolationCommand(
                actorId,
                shiftId,
                request.TicketId,
                request.StudentId,
                request.EventType,
                request.Severity,
                request.Details,
                request.ClientEventId,
                request.RequestSuspension),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return ProctorProblem(result.Error);
        }

        if (request.RequestSuspension && HttpContext is not null)
        {
            HttpContext.Items["IncidentReported"] = true;
        }

        return StatusCode(StatusCodes.Status201Created, result.Value);
    }

    private IActionResult ProctorProblem(string error)
    {
        var isForbidden = error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
            || string.Equals(error, OfficialExamErrors.Forbidden, StringComparison.Ordinal);
        var isLocked = error.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase);

        var statusCode = error switch
        {
            _ when isForbidden => StatusCodes.Status403Forbidden,
            var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase)
                || string.Equals(err, OfficialExamErrors.TicketNotFound, StringComparison.Ordinal)
                || string.Equals(err, OfficialExamErrors.ShiftNotFound, StringComparison.Ordinal) => StatusCodes.Status404NotFound,
            _ when isLocked => StatusCodes.Status403Forbidden,
            var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase)
                || string.Equals(err, OfficialExamErrors.AttendanceWindowNotOpen, StringComparison.Ordinal)
                || string.Equals(err, OfficialExamErrors.AttendanceWindowClosed, StringComparison.Ordinal)
                || string.Equals(err, OfficialExamErrors.CannotRevokeAttendanceAfterExamStart, StringComparison.Ordinal)
                || string.Equals(err, OfficialExamErrors.ShiftClosed, StringComparison.Ordinal)
                || string.Equals(err, OfficialExamErrors.ShiftNotOpen, StringComparison.Ordinal) => StatusCodes.Status409Conflict,
            var err when err.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status422UnprocessableEntity,
            _ => StatusCodes.Status400BadRequest
        };

        var title = isForbidden
            ? "Không có quyền truy cập."
            : isLocked
                ? "Thao tác bị khóa một chiều."
                : statusCode switch
                {
                    StatusCodes.Status404NotFound => "Không tìm thấy dữ liệu ca thi hoặc vé thi.",
                    StatusCodes.Status409Conflict => "Xung đột trạng thái vé thi.",
                    StatusCodes.Status422UnprocessableEntity => "Dữ liệu coi thi không thể xử lý.",
                    _ => "Dữ liệu coi thi không hợp lệ."
                };

        var stripped = StripInternalErrorPrefix(error);
        var (machineCode, currentDraftVersion, cleanDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(stripped);
        var sanitizedDetail = ApiErrorMessageSanitizer.CleanDetail(cleanDetail);
        var fallbackTypeUri = $"https://oralexam.fpt.edu.vn/errors/proctor-{statusCode}";

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = string.IsNullOrWhiteSpace(sanitizedDetail) ? stripped : sanitizedDetail,
            Type = OfficialExamProblemHelper.BuildErrorTypeUri(machineCode, fallbackTypeUri)
        };
        OfficialExamProblemHelper.ApplyExtensions(problem, machineCode, currentDraftVersion);

        return StatusCode(statusCode, problem);
    }

    private static string StripInternalErrorPrefix(string error)
    {
        if (string.IsNullOrWhiteSpace(error))
        {
            return string.Empty;
        }

        string[] prefixes = ["FORBIDDEN:", "LOCKED:", "CONFLICT:", "NOT_FOUND:", "BAD_REQUEST:", "UNPROCESSABLE:", "VALIDATION:"];
        foreach (var prefix in prefixes)
        {
            if (error.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return error[prefix.Length..].Trim();
            }
        }

        return error.Trim();
    }
}

public sealed record UpdateTicketAttendanceRequest
{
    public Guid? TicketId { get; init; }
    public bool IsPresent { get; init; } = true;
    public string? IpAddress { get; init; }
    public string? Note { get; init; }
    public int? SeatNumber { get; init; }
}

public sealed record SuspendExamTicketRequest
{
    public string Reason { get; init; } = string.Empty;
    public int? BlurViolationCount { get; init; }
}

public sealed record RecordProctorViolationRequest
{
    public Guid? TicketId { get; init; }
    public Guid? StudentId { get; init; }
    public string EventType { get; init; } = string.Empty;
    public string Severity { get; init; } = string.Empty;
    public string Details { get; init; } = string.Empty;
    public string? ClientEventId { get; init; }
    public bool RequestSuspension { get; init; }
}
