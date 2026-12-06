using MediatR;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.QuestionBank.ReviewRequests;

namespace OralExamination.API.Controllers.v1;

[ApiController]
[Route("api/v1/department-head/question-review-requests")]
[Authorize(Roles = "department_head")]
public sealed class QuestionReviewRequestsController(ISender sender) : ControllerBase
{
    private Guid ActorId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier) ??
        User.FindFirstValue("sub"), out var id) ? id : Guid.Empty;

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] Guid? courseId, [FromQuery] string? status,
        [FromQuery] string? keyword, [FromQuery] int page = 1, CancellationToken cancellationToken = default)
    {
        if (ActorId == Guid.Empty) return Unauthorized();
        return Ok(await sender.Send(new ListQuestionReviewRequests(ActorId, courseId, status, keyword, page), cancellationToken));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Detail(Guid id, CancellationToken cancellationToken)
    {
        if (ActorId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new GetQuestionReviewRequest(ActorId, id), cancellationToken);
        if (result.IsSuccess) return Ok(result.Value);
        var status = result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ? 403 : 404;
        return Mf03ProblemHelper.CreateProblemResult(HttpContext, status, "Không thể tải yêu cầu duyệt câu hỏi", result.Error);
    }

    [HttpPost("{id:guid}/decisions")]
    public async Task<IActionResult> Decide(Guid id, [FromBody] ReviewRequestDecision input, CancellationToken cancellationToken)
    {
        if (ActorId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new DecideQuestionReviewRequest(ActorId, id, input), cancellationToken);
        if (result.IsSuccess) return Ok(new { message = "Đã lưu quyết định thẩm định." });
        var status = result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ? 403
            : result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ? 409
            : result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ? 404
            : result.Error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) ? 422
            : 400;
        return Mf03ProblemHelper.CreateProblemResult(HttpContext, status, "Không thể xử lý quyết định thẩm định câu hỏi", result.Error);
    }
}
