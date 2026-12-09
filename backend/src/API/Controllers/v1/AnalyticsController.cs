using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.Analytics.AiCalibration;

namespace API.Controllers.v1;

[ApiController]
[Route("api/v1/analytics")]
[Authorize(Roles = "admin,department_head,examination_officer")]
public sealed class AnalyticsController(ISender sender) : ControllerBase
{
    [HttpGet("ai-calibration")]
    [ProducesResponseType(typeof(AiCalibrationResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> GetAiCalibration(
        [FromQuery] Guid? semesterId = null,
        [FromQuery] Guid? courseId = null,
        [FromQuery] string? scope = null,
        CancellationToken cancellationToken = default)
    {
        var result = await sender.Send(
            new GetAiCalibrationQuery(
                ActorUserId: GetActorId() ?? Guid.Empty,
                ActorRole: GetActorRole(),
                SemesterId: semesterId,
                CourseId: courseId,
                Scope: scope),
            cancellationToken);

        return Ok(result);
    }

    [HttpGet("ai-calibration/golden-export")]
    [ProducesResponseType(typeof(GoldenCalibrationExportDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> ExportGoldenCalibrationSet(
        [FromQuery] Guid? semesterId = null,
        [FromQuery] Guid? courseId = null,
        [FromQuery] string? scope = null,
        [FromQuery] int maxItems = 200,
        CancellationToken cancellationToken = default)
    {
        var result = await sender.Send(
            new ExportGoldenCalibrationSetQuery(
                ActorUserId: GetActorId() ?? Guid.Empty,
                ActorRole: GetActorRole(),
                SemesterId: semesterId,
                CourseId: courseId,
                Scope: scope,
                MaxItems: maxItems),
            cancellationToken);

        return Ok(result);
    }

    private Guid? GetActorId()
    {
        var claim = User?.FindFirst("sub")?.Value
            ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return Guid.TryParse(claim, out var id) && id != Guid.Empty ? id : null;
    }

    private string? GetActorRole()
    {
        return User?.FindFirst("role")?.Value
            ?? User?.FindFirst(ClaimTypes.Role)?.Value;
    }
}
