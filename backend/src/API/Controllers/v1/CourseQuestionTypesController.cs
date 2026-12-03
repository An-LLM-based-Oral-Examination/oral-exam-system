using System;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.CourseQuestionTypes;

namespace API.Controllers.v1;

[ApiController]
[Route("api/v1/courses/{courseId:guid}/question-types")]
[Authorize(Roles = "admin,department_head,lecturer,examination_officer")]
public sealed class CourseQuestionTypesController(ISender sender) : ControllerBase
{
    private Guid ActorId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub"), out var id) ? id : Guid.Empty;
    private string? ActorRole => new[] { "admin", "department_head", "lecturer", "examination_officer" }.FirstOrDefault(User.IsInRole);

    [HttpGet]
    public async Task<IActionResult> List(
        Guid courseId,
        [FromQuery] bool includeInactive = false,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new GetCourseQuestionTypesQuery(courseId, includeInactive, ActorId, ActorRole), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpPost]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> Create(
        Guid courseId,
        [FromBody] CreateCourseQuestionTypeRequest request,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new CreateCourseQuestionTypeCommand(
            courseId,
            request.Code,
            request.Name,
            request.Description,
            request.DisplayOrder,
            ActorId,
            ActorRole,
            request.ArchetypeCode), ct);
        return result.IsSuccess
            ? StatusCode(StatusCodes.Status201Created, result.Value)
            : ToProblem(result.Error);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> Update(
        Guid courseId,
        Guid id,
        [FromBody] UpdateCourseQuestionTypeRequest request,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new UpdateCourseQuestionTypeCommand(
            courseId,
            id,
            request.Code,
            request.Name,
            request.Description,
            request.DisplayOrder,
            request.IsActive,
            ActorId,
            ActorRole,
            request.ArchetypeCode), ct);
        return result.IsSuccess ? Ok(result.Value) : ToProblem(result.Error);
    }

    [HttpDelete("{id:guid}")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> Delete(
        Guid courseId,
        Guid id,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new DeleteCourseQuestionTypeCommand(courseId, id, ActorId, ActorRole), ct);
        return result.IsSuccess ? NoContent() : ToProblem(result.Error);
    }

    private IActionResult ToProblem(string error)
    {
        var status = error == OfficialExamErrors.Forbidden || error.StartsWith("FORBIDDEN", StringComparison.OrdinalIgnoreCase) ? 403
            : error.StartsWith("NOT_FOUND", StringComparison.OrdinalIgnoreCase) ? 404
            : error.StartsWith("CONFLICT", StringComparison.OrdinalIgnoreCase) ? 409
            : 422;
        var (cleanDetail, parsedCode) = Mf03ProblemHelper.ParseError(error);
        var effectiveDetail = string.IsNullOrWhiteSpace(cleanDetail)
            ? (string.IsNullOrWhiteSpace(error) ? "Không thể xử lý danh mục loại câu hỏi" : error.Trim())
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
            "Không thể xử lý danh mục loại câu hỏi",
            errorType);
        return new ObjectResult(problem) { StatusCode = status };
    }
}
