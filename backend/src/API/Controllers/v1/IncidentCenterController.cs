using System.Security.Claims;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Enums;

namespace API.Controllers.v1;

[ApiController]
[Authorize]
[Route("api/v1/official-exams/recovery/incidents")]
public sealed class IncidentCenterController(ISender sender, IServiceScopeFactory scopes, ILogger<IncidentCenterController> logger) : ControllerBase
{
    private Guid Actor => Guid.TryParse(User.FindFirstValue("sub") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
        ? id : Guid.Empty;
    public sealed record Review([property: System.Text.Json.Serialization.JsonRequired] bool Suspend, string? Reason);
    public sealed record Batch(Guid[] Ids, string Reason);

    [Authorize(Roles = UserRole.ExaminationOfficer)]
    [HttpGet]
    public Task<IActionResult> List(bool history, CancellationToken ct) =>
        Run(new IncidentInbox(Actor, History: history), ct);

    [Authorize(Roles = UserRole.ExaminationOfficer)]
    [HttpGet("summary")]
    public Task<IActionResult> Summary(CancellationToken ct) =>
        Run(new IncidentInbox(Actor, Summary: true), ct);

    [Authorize(Roles = $"{UserRole.Proctor},{UserRole.Lecturer}")]
    [HttpGet("room/{shiftId:guid}")]
    public Task<IActionResult> Room(Guid shiftId, CancellationToken ct) =>
        Run(new IncidentInbox(Actor, Room: shiftId), ct);

    [Authorize(Roles = UserRole.ExaminationOfficer)]
    [HttpPost("{id:guid}/seen")]
    public Task<IActionResult> Seen(Guid id, CancellationToken ct) =>
        Run(new IncidentInbox(Actor, Seen: id), ct);

    [Authorize(Roles = UserRole.ExaminationOfficer)]
    [HttpPost("{id:guid}/discipline")]
    public Task<IActionResult> Decide(Guid id, Review request, CancellationToken ct) =>
        Run(new ReviewViolationCommand(Actor, id, request.Suspend, request.Reason?.Trim() ?? ""), ct);

    [Authorize(Roles = $"{UserRole.Proctor},{UserRole.Lecturer}")]
    [HttpPost("room/{shiftId:guid}/report")]
    [Microsoft.AspNetCore.Http.Timeouts.RequestTimeout("expensive")]
    public Task<IActionResult> Report(Guid shiftId, Batch request, CancellationToken ct) =>
        Process(request, shiftId, ct);

    [Authorize(Roles = UserRole.ExaminationOfficer)]
    [HttpPost("approve")]
    [Microsoft.AspNetCore.Http.Timeouts.RequestTimeout("expensive")]
    public Task<IActionResult> Approve(Batch request, CancellationToken ct) =>
        Process(request, null, ct);

    private async Task<IActionResult> Run(IRequest<Result<object>> query, CancellationToken ct)
    {
        if (Actor == Guid.Empty) return Unauthorized();
        var result = await sender.Send(query, ct);
        if (result.IsSuccess) return Ok(result.Value);
        return Problem(statusCode: result.Error switch { "FORBIDDEN" => 403, "NOT_FOUND" => 404, _ => 409 }, detail: result.Error);
    }

    private async Task<IActionResult> Process(Batch request, Guid? shiftId, CancellationToken ct)
    {
        if (Actor == Guid.Empty) return Unauthorized();
        if (request is null || request.Ids is not { Length: >= 1 and <= 500 } || request.Ids.Contains(Guid.Empty) ||
            string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length > 500)
            return Problem(
                statusCode: StatusCodes.Status400BadRequest,
                title: "Yêu cầu không hợp lệ",
                detail: "Danh sách sự cố (1–500 mục hợp lệ) và lý do (1–500 ký tự) không hợp lệ.");
        var ids = request.Ids.Distinct().ToArray();
        if (shiftId.HasValue && ids.Length < 2)
            return Problem(
                statusCode: StatusCodes.Status400BadRequest,
                title: "Yêu cầu không hợp lệ",
                detail: "Báo cáo sự cố theo nhóm phòng thi cần chọn ít nhất 2 thí sinh. Với sự cố đơn lẻ 1 thí sinh, vui lòng báo cáo trực tiếp tại thẻ ghế thí sinh.");
        var action = new RecoveryDecision(shiftId.HasValue ? "FORWARD" : "APPROVE_RESUME", request.Reason.Trim())
            { BatchId = Guid.NewGuid() };
        var actor = Actor;
        var results = new object[ids.Length];
        // A separate transaction and tracker per ticket. Do not keep locks across rooms.
        await Parallel.ForEachAsync(Enumerable.Range(0, ids.Length), new ParallelOptions {
            MaxDegreeOfParallelism = 3, CancellationToken = ct
        }, async (index, token) => {
            await using var scope = scopes.CreateAsyncScope();
            var bus = scope.ServiceProvider.GetRequiredService<ISender>();
            var id = ids[index];
            try
            {
                var result = await bus.Send(new RecoveryRequest(actor, id, Decision: action, ShiftId: shiftId), token);
                results[index] = new { id, ok = result.IsSuccess, error = result.IsSuccess ? null : result.Error };
            }
            catch (Exception ex) when (!token.IsCancellationRequested)
            {
                logger.LogError(ex, "Incident batch {BatchId} failed for {Id}", action.BatchId, id);
                results[index] = new { id, ok = false, error = "PROCESSING_FAILED" };
            }
        });
        if (!shiftId.HasValue && HttpContext != null)
        {
            await using var lookupScope = scopes.CreateAsyncScope();
            var db = lookupScope.ServiceProvider.GetService<IApplicationDbContext>();
            if (db != null)
            {
                var affectedShiftIds = await db.ExamRecoveryIncidents.AsNoTracking()
                    .Where(i => ids.Contains(i.Id))
                    .Join(db.StudentExamTickets.AsNoTracking(), i => i.TicketId, t => t.Id, (_, t) => t.ShiftId)
                    .Distinct()
                    .ToListAsync(ct);
                if (affectedShiftIds.Count > 0)
                {
                    HttpContext.Items["IncidentShiftIds"] = affectedShiftIds;
                }
            }
        }
        return Ok(results);
    }
}
