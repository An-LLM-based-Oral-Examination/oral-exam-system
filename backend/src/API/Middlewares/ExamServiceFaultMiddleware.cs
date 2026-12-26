using System.Security.Claims;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.API.Middlewares;

// A disconnected workstation or a failed heartbeat alone does not prove lost work.
public sealed class ExamServiceFaultMiddleware(RequestDelegate next, ILogger<ExamServiceFaultMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if ((action?.ControllerName, action?.ActionName) is not
            (("OfficialExamKiosk", "CompleteSection" or "CompleteSlot" or "ConsumeSlotAudioPlay" or "RefreshTicketMediaUrls")
            or ("OfficialExamSubmissions", "CreateQuestionAudioUploadAuthorization" or "SubmitQuestionAnswer" or "SelectRecording"))
            || context.User.Identity?.IsAuthenticated != true || !context.User.IsInRole("student")
            || !Guid.TryParse(context.User.FindFirstValue("sub") ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var studentId)
            || !Guid.TryParse(context.Request.RouteValues["ticketId"]?.ToString(), out var ticketId))
        {
            await next(context);
            return;
        }
        try
        {
            await next(context);
        }
        catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested && IsDependencyFailure(ex))
        {
            await RecordAsync(context, ticketId, studentId);
            throw;
        }
        if (context.Response.StatusCode == StatusCodes.Status503ServiceUnavailable && !context.RequestAborted.IsCancellationRequested)
            await RecordAsync(context, ticketId, studentId);
        else if (context.Response.StatusCode is >= 200 and < 300)
            await RecordAsync(context, ticketId, studentId, recovered: true);
    }

    internal static bool IsDependencyFailure(Exception ex) => ex switch
    {
        TimeoutException or TaskCanceledException { InnerException: TimeoutException } => true,
        HttpRequestException http => http.StatusCode is null || (int)http.StatusCode >= 500,
        Npgsql.NpgsqlException { IsTransient: true } => true,
        DbUpdateException { InnerException: Npgsql.NpgsqlException { IsTransient: true } } => true,
        _ => false
    };

    private async Task RecordAsync(HttpContext context, Guid ticketId, Guid studentId, bool recovered = false)
    {
        var at = DateTime.UtcNow;
        try
        {
            // Do not commit changes from the failed request or depend on its transaction.
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            await using var scope = context.RequestServices.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            if (recovered)
            {
                var latest = await db.AuditLogs.AsNoTracking()
                    .Where(a => a.EntityName == "ExamSystemFault" && a.EntityId == ticketId &&
                        a.UserId == studentId && (a.Action == "SERVICE_FAILURE" || a.Action == "SERVICE_RECOVERED"))
                    .OrderByDescending(a => a.CreatedAt).Select(a => a.Action).FirstOrDefaultAsync(timeout.Token);
                if (latest != "SERVICE_FAILURE") return;
            }
            var ticket = await db.StudentExamTickets.AsNoTracking().SingleOrDefaultAsync(t =>
                t.Id == ticketId && t.StudentId == studentId && !t.IsLocked &&
                t.Status == ExamTicketStatus.InProgress && t.ExamStartedAt != null &&
                t.ExamDeadlineUtc > at && t.ResumeState == "ACTIVE", timeout.Token);
            if (ticket == null || OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket,
                context.Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName].ToString(),
                context.Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName].ToString(),
                requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true) != null) return;
            db.AuditLogs.Add(new AuditLog
            {
                EntityName = "ExamSystemFault", EntityId = ticketId, Action = recovered ? "SERVICE_RECOVERED" : "SERVICE_FAILURE",
                UserId = studentId, CreatedAt = at
            });
            await db.SaveChangesAsync(timeout.Token);
        }
        catch (Exception ex)
        {
            // Evidence is best effort if the database itself is unavailable.
            logger.LogWarning("Exam dependency evidence unavailable for ticket {TicketId} ({ErrorType})", ticketId, ex.GetType().Name);
        }
    }
}
