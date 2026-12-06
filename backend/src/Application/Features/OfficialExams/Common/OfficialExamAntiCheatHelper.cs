using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Chuẩn hóa mốc tính số lần WINDOW_BLUR hiệu lực cho vé thi sau khi Khảo thí mở khóa thiết bị/vé (MF-04).
/// Toàn bộ timestamp đều được căn về độ phân giải 1µs (10 ticks) của PostgreSQL timestamptz
/// để tránh rơi sự kiện do cắt cụt sub-microsecond, đồng thời giữ nguyên toàn bộ log cũ để kiểm toán.
/// </summary>
public static class OfficialExamAntiCheatHelper
{
    private static readonly TimeSpan PostgresTimestampEpsilon = TimeSpan.FromMicroseconds(1);

    public static DateTime TruncateToPostgresMicrosecond(DateTime value)
    {
        var utc = NormalizeUtc(value);
        var remainder = utc.Ticks % TimeSpan.TicksPerMicrosecond;
        return remainder == 0
            ? utc
            : new DateTime(utc.Ticks - remainder, DateTimeKind.Utc);
    }

    public static DateTime CeilingToPostgresMicrosecond(DateTime value)
    {
        var utc = NormalizeUtc(value);
        var remainder = utc.Ticks % TimeSpan.TicksPerMicrosecond;
        return remainder == 0
            ? utc
            : new DateTime(utc.Ticks + (TimeSpan.TicksPerMicrosecond - remainder), DateTimeKind.Utc);
    }

    public static Task<int> CountActiveWindowBlursAsync(
        IApplicationDbContext context,
        Guid ticketId,
        DateTime? lastDeviceUnlockedAtUtc,
        CancellationToken cancellationToken)
    {
        var query = context.ExamAntiCheatLogs
            .AsNoTracking()
            .Where(l => l.TicketId == ticketId && l.EventType == AntiCheatEventType.WindowBlur);

        if (lastDeviceUnlockedAtUtc.HasValue)
        {
            var cutoffUtc = TruncateToPostgresMicrosecond(lastDeviceUnlockedAtUtc.Value);
            query = query.Where(l => l.OccurredAt > cutoffUtc);
        }

        return query.CountAsync(cancellationToken);
    }

    public static async Task<Dictionary<Guid, int>> CountActiveWindowBlursByTicketsAsync(
        IApplicationDbContext context,
        IReadOnlyCollection<Guid> ticketIds,
        IReadOnlyDictionary<Guid, DateTime?> unlockCutoffByTicket,
        CancellationToken cancellationToken)
    {
        if (ticketIds.Count == 0)
        {
            return new Dictionary<Guid, int>();
        }

        var blurLogs = await context.ExamAntiCheatLogs
            .AsNoTracking()
            .Where(l => ticketIds.Contains(l.TicketId) && l.EventType == AntiCheatEventType.WindowBlur)
            .Select(l => new { l.TicketId, l.OccurredAt })
            .ToListAsync(cancellationToken);

        var counts = new Dictionary<Guid, int>(ticketIds.Count);
        foreach (var entry in blurLogs)
        {
            if (unlockCutoffByTicket.TryGetValue(entry.TicketId, out var cutoff) && cutoff.HasValue)
            {
                var normalizedCutoff = TruncateToPostgresMicrosecond(cutoff.Value);
                if (TruncateToPostgresMicrosecond(entry.OccurredAt) <= normalizedCutoff)
                {
                    continue;
                }
            }

            counts[entry.TicketId] = counts.TryGetValue(entry.TicketId, out var current) ? current + 1 : 1;
        }

        return counts;
    }

    public static DateTime NormalizePostUnlockOccurredAtUtc(DateTime utcNow, DateTime? lastDeviceUnlockedAtUtc)
    {
        var normalizedNow = TruncateToPostgresMicrosecond(utcNow);
        if (!lastDeviceUnlockedAtUtc.HasValue)
        {
            return normalizedNow;
        }

        var normalizedCutoff = CeilingToPostgresMicrosecond(lastDeviceUnlockedAtUtc.Value);
        if (normalizedNow <= normalizedCutoff)
        {
            return normalizedCutoff.Add(PostgresTimestampEpsilon);
        }

        return normalizedNow;
    }

    public static DateTime ResolveUnlockTimestampUtc(DateTime utcNow, DateTime? latestAntiCheatLogOccurredAtUtc)
    {
        var normalizedNow = TruncateToPostgresMicrosecond(utcNow);
        if (!latestAntiCheatLogOccurredAtUtc.HasValue)
        {
            return normalizedNow;
        }

        var normalizedLatest = CeilingToPostgresMicrosecond(latestAntiCheatLogOccurredAtUtc.Value);
        return normalizedLatest > normalizedNow ? normalizedLatest : normalizedNow;
    }

    private static DateTime NormalizeUtc(DateTime value) =>
        value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };
}
