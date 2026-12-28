using System.Security.Claims;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.API.Middlewares;

// A disconnected workstation or a failed heartbeat alone does not prove lost work.
public sealed class ExamServiceFaultMiddleware(
    RequestDelegate next,
    ILogger<ExamServiceFaultMiddleware> logger,
    TimeProvider? clock = null)
{
    public const string SuppressRecoveryItemKey = "Oes.ExamSystemFault.SuppressServiceRecovered";
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task InvokeAsync(HttpContext context)
    {
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if ((action?.ControllerName, action?.ActionName) is not
            (("OfficialExamKiosk", "CompleteSection" or "CompleteSlot" or "ConsumeSlotAudioPlay" or "SaveWritingDraft" or "RefreshTicketMediaUrls")
            or ("OfficialExamSubmissions", "CreateAudioUploadAuthorization" or "SealAudio" or "CreateQuestionAudioUploadAuthorization" or "SubmitQuestionAnswer" or "SelectRecording" or "RequestNextFollowUp" or "Submit"))
            || context.User.Identity?.IsAuthenticated != true || !context.User.IsInRole("student")
            || !Guid.TryParse(context.User.FindFirstValue("sub") ?? context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var studentId)
            || !Guid.TryParse(context.Request.RouteValues["ticketId"]?.ToString(), out var ticketId))
        {
            await next(context);
            return;
        }
        var requestStartedAtUtc = _clock.GetUtcNow().UtcDateTime;
        var submissionId = Guid.TryParse(context.Request.RouteValues["submissionId"]?.ToString(), out var parsedSubId)
            ? parsedSubId
            : (Guid?)null;
        try
        {
            await next(context);
        }
        catch (Exception ex) when (!context.RequestAborted.IsCancellationRequested && IsDependencyFailure(ex))
        {
            await RecordAsync(context, ticketId, studentId, action.ActionName, submissionId, requestStartedAtUtc);
            throw;
        }
        if (context.Response.StatusCode == StatusCodes.Status503ServiceUnavailable && !context.RequestAborted.IsCancellationRequested)
            await RecordAsync(context, ticketId, studentId, action.ActionName, submissionId, requestStartedAtUtc);
        else if (context.Response.StatusCode is >= 200 and < 300 && !context.Items.ContainsKey(SuppressRecoveryItemKey))
            await RecordAsync(context, ticketId, studentId, action.ActionName, submissionId, requestStartedAtUtc, recovered: true);
    }

    internal static bool IsDependencyFailure(Exception ex) => ex switch
    {
        TimeoutException or TaskCanceledException { InnerException: TimeoutException } => true,
        HttpRequestException http => http.StatusCode is null || (int)http.StatusCode >= 500,
        Npgsql.NpgsqlException { IsTransient: true } => true,
        DbUpdateException { InnerException: Npgsql.NpgsqlException { IsTransient: true } } => true,
        _ => false
    };

    private async Task RecordAsync(
        HttpContext context,
        Guid ticketId,
        Guid studentId,
        string? actionName,
        Guid? submissionId,
        DateTime requestStartedAtUtc,
        bool recovered = false)
    {
        var at = _clock.GetUtcNow().UtcDateTime;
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
                        a.UserId == studentId &&
                        (a.Action == "SERVICE_FAILURE" || a.Action == "AI_UNAVAILABLE" || a.Action == "SERVICE_RECOVERED"))
                    .OrderByDescending(a => a.CreatedAt)
                    .Select(a => new { a.Action, a.CreatedAt })
                    .FirstOrDefaultAsync(timeout.Token);
                if (latest is null || latest.Action is not ("SERVICE_FAILURE" or "AI_UNAVAILABLE")) return;
                if (latest.Action == "AI_UNAVAILABLE"
                    && TicketSectionClockHelper.AsUtc(latest.CreatedAt) >= TicketSectionClockHelper.AsUtc(requestStartedAtUtc))
                {
                    return;
                }

                if (string.Equals(actionName, "RequestNextFollowUp", StringComparison.Ordinal)
                    && submissionId.HasValue
                    && await db.ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                        s => s.Id == submissionId.Value
                            && s.TicketId == ticketId
                            && s.FollowUpGenerationStatus == OralExamination.Application.Features.OfficialExams.OfficialExamRules.FollowUpStatusSkippedSystemError,
                        timeout.Token))
                {
                    return;
                }
            }
            var ticket = await db.StudentExamTickets
                .AsNoTracking()
                .SingleOrDefaultAsync(t =>
                    t.Id == ticketId && t.StudentId == studentId && !t.IsLocked &&
                    t.Status == ExamTicketStatus.InProgress && t.ExamStartedAt != null &&
                    (recovered ? t.ResumeState == "ACTIVE" : (t.ResumeState == "ACTIVE" || t.ResumeState == "HOLD")),
                    timeout.Token);
            if (ticket == null) return;

            var shiftEndTime = ticket.ShiftId != Guid.Empty
                ? await db.RealExamSessionShifts
                    .AsNoTracking()
                    .Where(s => s.Id == ticket.ShiftId)
                    .Select(s => (DateTime?)s.EndTime)
                    .FirstOrDefaultAsync(timeout.Token)
                : null;
            DateTime? windowCeiling = null;
            if (shiftEndTime.HasValue && shiftEndTime.Value != default)
            {
                var shiftEndUtc = TicketSectionClockHelper.AsUtc(shiftEndTime.Value);
                windowCeiling = ticket.CompensatedSeconds > 0
                    && ticket.ExamDeadlineUtc.HasValue
                    && TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value) > shiftEndUtc
                    ? TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value)
                    : shiftEndUtc;
            }
            else if (ticket.ExamDeadlineUtc.HasValue)
            {
                windowCeiling = TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value);
            }
            if (windowCeiling.HasValue && windowCeiling.Value <= at) return;

            if (OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket,
                context.Request.Headers[OfficialExamDeviceGuard.DeviceIdHeaderName].ToString(),
                context.Request.Headers[OfficialExamDeviceGuard.SessionTokenHeaderName].ToString(),
                requireSessionToken: true, requireBoundDevice: true,
                requiresExamAccess: recovered, allowRecovery: !recovered) != null) return;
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
