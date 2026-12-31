using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;

namespace API.Controllers.v1;

[ApiController]
[Authorize(Roles = "lecturer,department_head")]
[Route("api/v1/official-exams/tickets/{ticketId:guid}/submissions/{submissionId:guid}/audit-roleplay-audio")]
public sealed class RoleplayReviewAudioController(ISender sender) : ControllerBase
{
    [HttpPost]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Play(Guid ticketId, Guid submissionId, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value,
                out var actorId) || actorId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new GetRoleplayReviewAudio(actorId, ticketId, submissionId), cancellationToken);
        if (result.IsSuccess) return File(result.Value.Bytes, result.Value.ContentType);
        if (result.Error == OfficialExamErrors.Forbidden) return Forbid();
        if (result.Error.StartsWith("NOT_FOUND:", StringComparison.Ordinal)) return NotFound();
        return Problem(statusCode: StatusCodes.Status503ServiceUnavailable, detail: result.Error);
    }
}
