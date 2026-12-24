using System.Security.Claims;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.OfficialExams.Common;

namespace API.Controllers.v1;

[ApiController]
[Authorize]
[Route("api/v1/official-exams")]
public sealed class ExamRecoveryController(
    ISender sender,
    KioskSecurityOptions? kioskSecurityOptions = null) : ControllerBase
{
    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();

    [DesktopExam]
    [Authorize(Roles = "student")]
    [HttpPost("tickets/{ticketId:guid}/recovery")]
    public Task<IActionResult> Report(Guid ticketId, [FromBody] SyncReport report, CancellationToken ct)
    {
        if (CheckMinimumKioskVersion() is IActionResult versionError)
            return Task.FromResult(versionError);
        if (report.Incident is { Kind: not "SESSION_INTERRUPTED" } && HttpContext != null)
            HttpContext.Items["IncidentReported"] = true;
        return Execute(ticketId, report, null, ct);
    }

    [Authorize(Roles = "proctor,lecturer,examination_officer")]
    [HttpGet("shifts/{shiftId:guid}/recovery")]
    public Task<IActionResult> Monitor(Guid shiftId, CancellationToken ct) => Execute(shiftId, null, null, ct);

    [Authorize(Roles = "proctor,lecturer,examination_officer")]
    [HttpPost("recovery/{incidentId:guid}/decision")]
    public Task<IActionResult> Decide(Guid incidentId, [FromBody] RecoveryDecision decision, CancellationToken ct) =>
        Execute(incidentId, null, decision, ct);

    [Authorize(Roles = "examination_officer")]
    [HttpGet("shifts/{shiftId:guid}/tickets/{ticketId:guid}/recording-history")]
    public async Task<IActionResult> RecordingHistory(Guid shiftId, Guid ticketId, CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var actor))
            return Unauthorized();
        var result = await sender.Send(new RecordingHistoryQuery(actor, shiftId, ticketId), ct);
        if (result.IsSuccess)
        {
            return Ok(result.Value);
        }

        var historyStatus = result.Error switch
        {
            "FORBIDDEN" => StatusCodes.Status403Forbidden,
            "NOT_FOUND" => StatusCodes.Status404NotFound,
            _ when result.Error?.StartsWith("FORBIDDEN:", StringComparison.Ordinal) == true => StatusCodes.Status403Forbidden,
            _ when result.Error?.StartsWith("NOT_FOUND:", StringComparison.Ordinal) == true => StatusCodes.Status404NotFound,
            _ => StatusCodes.Status409Conflict
        };
        return StatusCode(historyStatus, OfficialExamProblemHelper.CreateRecoveryProblemDetails(result.Error, historyStatus, Request?.Path.Value));
    }

    public sealed record ForwardRequest(Guid TicketId, string Reason);
    public sealed record ResumeRequest(Guid IncidentId);

    [Authorize(Roles = "proctor,lecturer")]
    [HttpPost("shifts/{shiftId:guid}/recovery/report")]
    public Task<IActionResult> Forward(Guid shiftId, [FromBody] ForwardRequest body, CancellationToken ct) =>
        Execute(body.TicketId, null, new RecoveryDecision("FORWARD", body.Reason), ct, shiftId);

    [DesktopExam]
    [Authorize(Roles = "student")]
    [HttpPost("tickets/{ticketId:guid}/resume")]
    public Task<IActionResult> Resume(Guid ticketId, [FromBody] ResumeRequest body, CancellationToken ct)
    {
        if (CheckMinimumKioskVersion() is IActionResult versionError)
            return Task.FromResult(versionError);
        return Execute(ticketId, new SyncReport(0), null, ct, resumeId: body.IncidentId);
    }

    private IActionResult? CheckMinimumKioskVersion()
    {
        if (!_kioskSecurityOptions.EnforceMinimumVersion)
            return null;

        string? version = null;
        if (Request?.Headers != null
            && Request.Headers.TryGetValue(OfficialExamDeviceGuard.KioskVersionHeaderName, out var headerValue)
            && !string.IsNullOrWhiteSpace(headerValue))
        {
            version = headerValue.ToString().Trim();
        }

        if (KioskVersionPolicy.IsSupported(version, _kioskSecurityOptions.MinimumSupportedVersion))
            return null;

        var rawDetail = KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion);
        var cleanDetail = rawDetail.StartsWith("UPGRADE_REQUIRED:", StringComparison.OrdinalIgnoreCase)
            ? rawDetail["UPGRADE_REQUIRED:".Length..].Trim()
            : rawDetail;
        var problem = new ProblemDetails
        {
            Status = StatusCodes.Status426UpgradeRequired,
            Title = "Yêu cầu cập nhật ứng dụng Kiosk",
            Detail = cleanDetail,
            Instance = Request?.Path.Value
        };
        problem.Extensions["errorCode"] = "KIOSK_UPGRADE_REQUIRED";
        problem.Extensions["minimumSupportedVersion"] = _kioskSecurityOptions.MinimumSupportedVersion;
        return StatusCode(StatusCodes.Status426UpgradeRequired, problem);
    }

    private async Task<IActionResult> Execute(Guid target, SyncReport? report, RecoveryDecision? decision, CancellationToken ct,
        Guid? shiftId = null, Guid? resumeId = null)
    {
        if (!Guid.TryParse(User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var actor))
            return Unauthorized();
        var result = await sender.Send(new RecoveryRequest(actor, target, report, decision,
            Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName].ToString(),
            Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName].ToString(), shiftId, resumeId), ct);
        if (!result.IsSuccess)
        {
            var error = result.Error ?? string.Empty;
            var statusCode = error switch
            {
                "FORBIDDEN" => StatusCodes.Status403Forbidden,
                "NOT_FOUND" => StatusCodes.Status404NotFound,
                "INVALID_REQUEST" or "INVALID_COUNT" or "INVALID_INCIDENT" or "INVALID_HASH"
                    or "INVALID_QUESTION" or "INVALID_ITEM" or "INVALID_DECISION" or "REASON_REQUIRED" => StatusCodes.Status400BadRequest,
                _ when error.StartsWith("UNPROCESSABLE:", StringComparison.Ordinal) => StatusCodes.Status422UnprocessableEntity,
                _ when error.StartsWith("VALIDATION:", StringComparison.Ordinal) => StatusCodes.Status400BadRequest,
                _ when error.StartsWith("FORBIDDEN:", StringComparison.Ordinal) => StatusCodes.Status403Forbidden,
                _ when error.StartsWith("NOT_FOUND:", StringComparison.Ordinal) => StatusCodes.Status404NotFound,
                _ => StatusCodes.Status409Conflict
            };
            var problem = OfficialExamProblemHelper.CreateRecoveryProblemDetails(error, statusCode, Request?.Path.Value);
            return StatusCode(statusCode, problem);
        }
        return decision == null ? Ok(result.Value) : NoContent();
    }
}
