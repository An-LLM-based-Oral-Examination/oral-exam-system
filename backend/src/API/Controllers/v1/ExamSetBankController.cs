using System;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.ExamSetBank;

namespace API.Controllers.v1;

[ApiController]
[Authorize]
public sealed class ExamSetBankController(ISender sender) : ControllerBase
{
    private Guid ActorId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub"), out var id) ? id : Guid.Empty;
    private string? ActorRole => new[] { "admin", "department_head", "lecturer", "examination_officer" }.FirstOrDefault(User.IsInRole);

    [HttpGet("/api/v1/courses/{courseId:guid}/exam-set-bank")]
    [Authorize(Roles = "department_head,lecturer,examination_officer")]
    public async Task<IActionResult> GetCourseBank(
        Guid courseId,
        [FromQuery] Guid? structureId = null,
        [FromQuery] string? status = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] string? search = null,
        [FromQuery] int pageNumber = 1,
        [FromQuery] int pageSize = 20,
        [FromQuery] Guid? semesterId = null,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new GetExamSetBankQuery(
            courseId,
            structureId,
            status,
            sessionId,
            search,
            pageNumber,
            pageSize,
            ActorId,
            ActorRole,
            semesterId), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpGet("/api/v1/exam-set-bank/assignments")]
    [Authorize(Roles = "department_head,lecturer,admin")]
    public async Task<IActionResult> GetBankAssignments(
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? structureId = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] bool? bankOnly = null,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new GetExamSetBankAssignmentsQuery(
            courseId,
            structureId,
            sessionId,
            bankOnly,
            ActorId,
            ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpGet("/api/v1/courses/{courseId:guid}/authoring-assignments")]
    [Authorize(Roles = "department_head,lecturer")]
    public async Task<IActionResult> GetAuthoringAssignments(
        Guid courseId,
        [FromQuery] Guid? structureId = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] bool? bankOnly = null,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new GetCourseAuthoringAssignmentsQuery(
            courseId,
            structureId,
            sessionId,
            bankOnly,
            ActorId,
            ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpPost("/api/v1/courses/{courseId:guid}/authoring-assignments")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> CreateAuthoringAssignments(
        Guid courseId,
        [FromBody] CreateCourseAuthoringAssignmentsRequest request,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new CreateCourseAuthoringAssignmentsCommand(
            courseId,
            request,
            ActorId,
            ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpDelete("/api/v1/official-exams/sessions/{sessionId:guid}/handed-over-sets/{examSetId:guid}")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> RevokeHandedOverSet(
        Guid sessionId,
        Guid examSetId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] RevokeHandedOverSetRequest? body = null,
        [FromQuery] string? reason = null,
        CancellationToken ct = default)
    {
        var resolvedReason = !string.IsNullOrWhiteSpace(body?.Reason) ? body.Reason : reason;
        var result = await sender.Send(new RevokeHandedOverSessionSetCommand(
            sessionId,
            examSetId,
            resolvedReason,
            ActorId,
            ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    private IActionResult ToProblem(string error)
    {
        var status = error == OfficialExamErrors.Forbidden || error.StartsWith("FORBIDDEN", StringComparison.OrdinalIgnoreCase) ? 403
            : error.StartsWith("NOT_FOUND", StringComparison.OrdinalIgnoreCase) ? 404
            : error.StartsWith("CONFLICT", StringComparison.OrdinalIgnoreCase) ? 409
            : 422;
        return Mf03ProblemHelper.CreateProblemResult(HttpContext, status, "Không thể xử lý Ngân hàng Bộ đề", error);
    }
}
