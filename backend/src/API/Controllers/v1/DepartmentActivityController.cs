using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using OralExamination.Application.Features.OfficialExams.Queries;

namespace OralExamination.API.Controllers.v1;

[ApiController]
[Route("api/v1/department-head/recent-activity")]
[Authorize(Roles = "department_head")]
public sealed class DepartmentActivityController(ISender sender) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub"),
            out var id) || id == Guid.Empty) return Unauthorized();
        return Ok(await sender.Send(new GetDepartmentActivity(id), ct));
    }
}
