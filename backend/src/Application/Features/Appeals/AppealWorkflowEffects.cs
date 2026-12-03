using System;
using System.Collections.Generic;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Notifications;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Appeals;

internal static class AppealWorkflowEffects
{
    internal const int MaxActiveAppealsPerLecturer = 24;
    internal const string AppealRelatedEntityName = "appeal_requests";

    internal static void AddTransitionAudit(IApplicationDbContext context, Guid actorId, AppealRequest appeal,
        string? fromStatus, string toStatus, string? reason = null)
    {
        context.AuditLogs.Add(new AuditLog
        {
            UserId = actorId,
            Action = "APPEAL_STATUS_CHANGED",
            EntityName = nameof(AppealRequest),
            EntityId = appeal.Id,
            OldValues = JsonSerializer.Serialize(new { status = fromStatus }),
            NewValues = JsonSerializer.Serialize(new
            {
                status = toStatus,
                appeal.AssignedTo,
                appeal.ProposedScore,
                appeal.Decision,
                reason
            })
        });
    }

    internal static Notification CreateNotification(
        Guid userId,
        AppealRequest appeal,
        string type,
        string title,
        string message)
    {
        var metadata = new Dictionary<string, string?>
        {
            ["appealId"] = appeal.Id.ToString("D"),
            ["ticketId"] = appeal.TicketId.ToString("D")
        };

        if (appeal.SessionId != Guid.Empty)
        {
            metadata["sessionId"] = appeal.SessionId.ToString("D");
        }

        return WorkflowNotificationFactory.Create(
            userId,
            type,
            title,
            message,
            relatedEntityName: AppealRelatedEntityName,
            relatedEntityId: appeal.Id,
            metadata: metadata);
    }

    internal static async Task AddNotificationIfMissingAsync(IApplicationDbContext context, Guid userId,
        AppealRequest appeal, string type, string title, string message, CancellationToken cancellationToken)
    {
        var exists = await context.Notifications.AnyAsync(n => n.UserId == userId && n.Type == type &&
            (n.RelatedEntityName == AppealRelatedEntityName || n.RelatedEntityName == nameof(AppealRequest)) &&
            n.RelatedEntityId == appeal.Id, cancellationToken);
        if (exists) return;

        context.Notifications.Add(CreateNotification(userId, appeal, type, title, message));
    }
}
