using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.OfficialExams.Common;

namespace API.Controllers.v1;

[ApiController]
[Authorize]
[Route("api/v1/official-exams")]
public sealed class ExamRecoveryController(ISender sender) : ControllerBase
{
    [DesktopExam]
    [Authorize(Roles = "student")]
    [HttpPost("tickets/{ticketId:guid}/recovery")]
    public Task<IActionResult> Report(Guid ticketId, [FromBody] SyncReport report, CancellationToken ct) =>
        Execute(ticketId, report, null, ct);

    [Authorize(Roles = "proctor,examination_officer")]
    [HttpGet("shifts/{shiftId:guid}/recovery")]
    public Task<IActionResult> Monitor(Guid shiftId, CancellationToken ct) => Execute(shiftId, null, null, ct);

    [Authorize(Roles = "proctor,examination_officer")]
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
        return result.IsSuccess ? Ok(result.Value) : Problem(detail: result.Error,
            statusCode: result.Error switch { "FORBIDDEN" => 403, "NOT_FOUND" => 404, _ => 409 });
    }

    public sealed record ForwardRequest(Guid TicketId, string Reason);
    public sealed record ResumeRequest(Guid IncidentId);

    [Authorize(Roles = "proctor")]
    [HttpPost("shifts/{shiftId:guid}/recovery/report")]
    public Task<IActionResult> Forward(Guid shiftId, [FromBody] ForwardRequest body, CancellationToken ct) =>
        Execute(body.TicketId, null, new RecoveryDecision("FORWARD", body.Reason), ct, shiftId);

    [DesktopExam]
    [Authorize(Roles = "student")]
    [HttpPost("tickets/{ticketId:guid}/resume")]
    public Task<IActionResult> Resume(Guid ticketId, [FromBody] ResumeRequest body, CancellationToken ct) =>
        Execute(ticketId, new SyncReport(0), null, ct, resumeId: body.IncidentId);

    private async Task<IActionResult> Execute(Guid target, SyncReport? report, RecoveryDecision? decision, CancellationToken ct,
        Guid? shiftId = null, Guid? resumeId = null)
    {
        if (!Guid.TryParse(User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var actor))
            return Unauthorized();
        var result = await sender.Send(new RecoveryRequest(actor, target, report, decision,
            Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName].ToString(),
            Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName].ToString(), shiftId, resumeId), ct);
        if (!result.IsSuccess)
            return Problem(detail: result.Error, statusCode: result.Error switch {
                "FORBIDDEN" => 403, "NOT_FOUND" => 404, _ => 409
            });
        return decision == null ? Ok(result.Value) : NoContent();
    }
}
