using System;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.OfficialBlueprints;

namespace API.Controllers.v1;

[ApiController]
[Route("api/v1/courses/{courseId:guid}/official-blueprint")]
[Authorize(Roles = "admin,department_head,lecturer,examination_officer")]
public sealed class OfficialBlueprintsController(ISender sender) : ControllerBase
{
    private Guid ActorId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub"), out var id) ? id : Guid.Empty;
    private string? ActorRole => new[] { "admin", "department_head", "lecturer", "examination_officer" }.FirstOrDefault(User.IsInRole);

    [HttpGet]
    public async Task<IActionResult> GetActive(Guid courseId, CancellationToken ct = default)
    {
        var result = await sender.Send(new GetActiveOfficialBlueprintQuery(courseId, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpPut]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> Save(
        Guid courseId,
        [FromBody] SaveOfficialBlueprintRequest request,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new SaveOfficialBlueprintCommand(courseId, request, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpGet("versions")]
    public async Task<IActionResult> GetVersions(Guid courseId, CancellationToken ct = default)
    {
        var result = await sender.Send(new GetOfficialBlueprintVersionsQuery(courseId, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpGet("versions/{structureId:guid}")]
    public async Task<IActionResult> GetVersionById(Guid courseId, Guid structureId, CancellationToken ct = default)
    {
        var result = await sender.Send(new GetOfficialBlueprintVersionByIdQuery(courseId, structureId, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpPost("versions/{structureId:guid}/activate")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> ActivateVersion(Guid courseId, Guid structureId, CancellationToken ct = default)
    {
        var result = await sender.Send(new ActivateOfficialBlueprintVersionCommand(courseId, structureId, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpPost("versions/{structureId:guid}/deactivate")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> DeactivateVersion(Guid courseId, Guid structureId, CancellationToken ct = default)
    {
        var result = await sender.Send(new ActivateOfficialBlueprintVersionCommand(courseId, structureId, ActorId, ActorRole, Disable: true), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    private IActionResult ToProblem(string error)
    {
        var status = error == OfficialExamErrors.Forbidden || error.StartsWith("FORBIDDEN", StringComparison.OrdinalIgnoreCase) ? 403
            : error.StartsWith("NOT_FOUND", StringComparison.OrdinalIgnoreCase) ? 404
            : error.StartsWith("CONFLICT", StringComparison.OrdinalIgnoreCase) ? 409
            : 422;
        var (cleanDetail, parsedCode) = Mf03ProblemHelper.ParseError(error);
        var effectiveDetail = string.IsNullOrWhiteSpace(cleanDetail)
            ? (string.IsNullOrWhiteSpace(error) ? "Không thể xử lý Khung đề thi thật" : error.Trim())
            : cleanDetail;
        var effectiveCode = parsedCode ?? ApiProblems.DefaultCode(status);
        var errorType = parsedCode is not null
            && parsedCode is not ("FORBIDDEN" or "NOT_FOUND" or "CONFLICT" or "VALIDATION" or "UNPROCESSABLE")
            ? $"https://oralexam.fpt.edu.vn/errors/{parsedCode.ToLowerInvariant().Replace('_', '-')}"
            : null;
        var problem = ApiProblems.CreateForController(
            HttpContext,
            status,
            effectiveDetail,
            effectiveCode,
            "Không thể xử lý Khung đề thi thật",
            errorType);
        return new ObjectResult(problem) { StatusCode = status };
    }
}
