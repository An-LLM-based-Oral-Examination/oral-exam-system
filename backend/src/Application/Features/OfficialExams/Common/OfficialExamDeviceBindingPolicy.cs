using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class OfficialExamDeviceBindingPolicy
{
    public static Task<bool> HasConflictingBindingAsync(
        IApplicationDbContext context,
        StudentExamTicket ticket,
        string deviceId,
        CancellationToken cancellationToken)
    {
        var enforceUniqueDevice = ticket.Shift!.EnforceUniqueDevice;
        // LOCKED is temporary. Only terminal tickets release a device when reuse is enabled.
        return context.StudentExamTickets.AsNoTracking().AnyAsync(
            other => other.ShiftId == ticket.ShiftId
                && other.Id != ticket.Id
                && other.DeviceId == deviceId
                && (enforceUniqueDevice
                    || (other.Status != ExamTicketStatus.Submitted
                        && other.Status != ExamTicketStatus.AiGraded
                        && other.Status != ExamTicketStatus.Audited
                        && other.Status != ExamTicketStatus.Published)),
            cancellationToken);
    }

    public static async Task<bool> IsRevokedPreviousDevicePendingRebindAsync(
        IApplicationDbContext context,
        StudentExamTicket ticket,
        string normalizedDeviceId,
        bool isSealedRetry,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(ticket.DeviceId)
            || ticket.DeviceUnlockCount <= 0
            || string.IsNullOrWhiteSpace(normalizedDeviceId))
        {
            return false;
        }

        var unlockLogs = await context.AuditLogs
            .AsNoTracking()
            .Where(a => a.Action == "OFFICIAL_TICKET_DEVICE_UNLOCKED" && a.EntityId == ticket.Id)
            .Select(a => new { a.NewValues, a.CreatedAt })
            .ToListAsync(cancellationToken);

        if (unlockLogs.Count == 0)
        {
            return false;
        }

        var latest = unlockLogs
            .OrderByDescending(l => TryReadDeviceUnlockCount(l.NewValues))
            .ThenByDescending(l => l.CreatedAt)
            .First();

        if (string.IsNullOrWhiteSpace(latest.NewValues))
        {
            return false;
        }

        try
        {
            using var doc = JsonDocument.Parse(latest.NewValues);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            var previousDeviceId = root.TryGetProperty("previousDeviceId", out var prevDeviceProp)
                && prevDeviceProp.ValueKind == JsonValueKind.String
                ? prevDeviceProp.GetString()
                : null;

            if (!string.Equals(previousDeviceId, normalizedDeviceId, StringComparison.Ordinal))
            {
                return false;
            }

            if (isSealedRetry)
            {
                return true;
            }

            if (root.TryGetProperty("deviceChangeRequired", out var changeReqProp)
                && (changeReqProp.ValueKind == JsonValueKind.True || changeReqProp.ValueKind == JsonValueKind.False))
            {
                return changeReqProp.GetBoolean();
            }

            var previousStatus = root.TryGetProperty("previousStatus", out var prevStatusProp)
                && prevStatusProp.ValueKind == JsonValueKind.String
                ? prevStatusProp.GetString()
                : null;
            var previousResumeState = root.TryGetProperty("previousResumeState", out var prevResumeProp)
                && prevResumeProp.ValueKind == JsonValueKind.String
                ? prevResumeProp.GetString()
                : null;

            return !string.Equals(previousStatus, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase)
                || string.Equals(previousResumeState, "BLOCKED", StringComparison.Ordinal);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static int TryReadDeviceUnlockCount(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return -1;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object
                && doc.RootElement.TryGetProperty("deviceUnlockCount", out var prop)
                && prop.ValueKind == JsonValueKind.Number
                && prop.TryGetInt32(out var count))
            {
                return count;
            }
        }
        catch (JsonException)
        {
            return -1;
        }

        return -1;
    }
}
