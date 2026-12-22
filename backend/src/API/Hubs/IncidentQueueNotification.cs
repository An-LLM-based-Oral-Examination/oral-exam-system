using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.API.Hubs;

// Signal only that the queue changed. The authorized query remains the source of truth.
public sealed class IncidentQueueNotification(RequestDelegate next, ILogger<IncidentQueueNotification> logger)
{
    public async Task InvokeAsync(
        HttpContext context,
        IHubContext<AntiCheatHub, IAntiCheatClient> hub,
        IApplicationDbContext? db = null)
    {
        await next(context);
        if (!HttpMethods.IsPost(context.Request.Method) || context.Response.StatusCode is < 200 or >= 300) return;
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if (!context.Items.ContainsKey("IncidentReported") && (action?.ControllerName, action?.ActionName) is not
            (("Proctor", "SuspendTicket") or
             ("ExamRecovery", "Forward" or "Decide" or "Resume") or
             ("IncidentCenter", "Report" or "Approve" or "Decide"))) return;
        try
        {
            await hub.Clients.Group(AntiCheatHub.OfficerInbox).IncidentQueueChanged();
            var shiftIds = await ResolveShiftIdsAsync(context, db, context.RequestAborted);
            foreach (var shiftId in shiftIds)
            {
                await hub.Clients.Group(AntiCheatHub.ShiftGroup(shiftId)).IncidentQueueChanged();
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Incident notification failed. Clients will refresh on next poll.");
        }
    }

    private static async Task<IReadOnlyCollection<Guid>> ResolveShiftIdsAsync(
        HttpContext context,
        IApplicationDbContext? db,
        CancellationToken ct)
    {
        if (context.Items.TryGetValue("IncidentShiftIds", out var itemShifts)
            && itemShifts is IEnumerable<Guid> shiftList)
        {
            var distinct = shiftList.Where(id => id != Guid.Empty).Distinct().ToArray();
            if (distinct.Length > 0)
            {
                return distinct;
            }
        }

        if (context.Items.TryGetValue("IncidentShiftId", out var itemShift)
            && itemShift is Guid explicitShiftId
            && explicitShiftId != Guid.Empty)
        {
            return [explicitShiftId];
        }

        if (TryGetRouteGuid(context, "shiftId", out var routeShiftId))
        {
            return [routeShiftId];
        }

        if (db is null) return [];

        if (TryGetRouteGuid(context, "ticketId", out var ticketId))
        {
            var sid = await db.StudentExamTickets.AsNoTracking()
                .Where(t => t.Id == ticketId)
                .Select(t => (Guid?)t.ShiftId)
                .FirstOrDefaultAsync(ct);
            return sid.HasValue ? [sid.Value] : [];
        }

        if (TryGetRouteGuid(context, "incidentId", out var incidentId))
        {
            var sid = await db.ExamRecoveryIncidents.AsNoTracking()
                .Where(i => i.Id == incidentId)
                .Join(
                    db.StudentExamTickets.AsNoTracking(),
                    i => i.TicketId,
                    t => t.Id,
                    (_, t) => (Guid?)t.ShiftId)
                .FirstOrDefaultAsync(ct);
            return sid.HasValue ? [sid.Value] : [];
        }

        if (TryGetRouteGuid(context, "id", out var logId))
        {
            var sid = await db.ExamAntiCheatLogs.AsNoTracking()
                .Where(l => l.Id == logId)
                .Select(l => (Guid?)l.ShiftId)
                .FirstOrDefaultAsync(ct);
            return sid.HasValue ? [sid.Value] : [];
        }

        return [];
    }

    private static bool TryGetRouteGuid(HttpContext context, string key, out Guid value)
    {
        value = Guid.Empty;
        return context.Request.RouteValues.TryGetValue(key, out var raw)
            && Guid.TryParse(raw?.ToString(), out value)
            && value != Guid.Empty;
    }
}
