using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.SignalR;

namespace OralExamination.API.Hubs;

// Signal only that the queue changed. The authorized query remains the source of truth.
public sealed class IncidentQueueNotification(RequestDelegate next, ILogger<IncidentQueueNotification> logger)
{
    public async Task InvokeAsync(HttpContext context, IHubContext<AntiCheatHub, IAntiCheatClient> hub)
    {
        await next(context);
        if (!HttpMethods.IsPost(context.Request.Method) || context.Response.StatusCode is < 200 or >= 300) return;
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if (!context.Items.ContainsKey("IncidentReported") && (action?.ControllerName, action?.ActionName) is not
            (("Proctor", "RecordViolation" or "SuspendTicket") or
             ("ExamRecovery", "Forward" or "Decide" or "Resume") or
             ("IncidentCenter", "Report" or "Approve" or "Decide"))) return;
        try
        {
            await hub.Clients.Group(AntiCheatHub.OfficerInbox).IncidentQueueChanged();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Incident notification failed. Clients will refresh on next poll.");
        }
    }
}
