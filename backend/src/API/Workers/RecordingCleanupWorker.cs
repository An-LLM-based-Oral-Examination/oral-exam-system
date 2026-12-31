using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.API.Workers;

/// <summary>Delete superseded objects after commit, and abandoned uploads after the lease expires.</summary>
public sealed class RecordingCleanupWorker(
    IServiceScopeFactory scopes,
    ILogger<RecordingCleanupWorker> logger) : BackgroundService
{
    /// <summary>Thời gian giữ chỗ (claim) cho một lô trong lúc đang xóa R2, tránh xử lý lặp khi tiến trình chết giữa chừng.</summary>
    internal static readonly TimeSpan ClaimLease = TimeSpan.FromMinutes(5);

    internal static readonly TimeSpan MinimumRetryDelay = TimeSpan.FromMinutes(1);

    /// <summary>Trần backoff: 1m → 2m → 4m → 8m → 16m → 32m → 64m → 128m → 256m → 360m (6h).</summary>
    internal static readonly TimeSpan MaximumRetryDelay = TimeSpan.FromHours(6);

    /// <summary>Trần số lần thử xóa thất bại liên tiếp trước khi chuyển sang chu kỳ dài (24h) để giữ dấu vết orphan.</summary>
    internal const int MaxRetryAttempts = 10;

    /// <summary>Chu kỳ thử lại dài sau khi vượt trần MaxRetryAttempts để không retry dồn dập và không mất dấu vết file orphan.</summary>
    internal static readonly TimeSpan ExhaustedRetryCooldown = TimeSpan.FromHours(24);

    /// <summary>
    /// Số lần lỗi trong vòng đời worker theo DeletionId (không cần thêm cột DB).
    /// Entry được dọn ngay khi xóa thành công hoặc chuyển sang ExhaustedRetryCooldown.
    /// </summary>
    private readonly ConcurrentDictionary<Guid, int> _failureAttempts = new();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
                var storage = scope.ServiceProvider.GetRequiredService<IStorageService>();
                await CollectAsync(db, storage, DateTime.UtcNow, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(ex, "Could not process recording cleanup batch");
            }
        }
    }

    internal static TimeSpan ComputeRetryDelay(int failureCount)
    {
        var exponent = Math.Clamp(failureCount - 1, 0, 12);
        var delay = TimeSpan.FromTicks(MinimumRetryDelay.Ticks << exponent);
        return delay > MaximumRetryDelay ? MaximumRetryDelay : delay;
    }

    internal async Task CollectAsync(OralExamDbContext db, IStorageService storage, DateTime now, CancellationToken ct)
    {
        var due = await db.PendingRecordingDeletions.AsNoTracking()
            .Where(x => x.DeleteAfterUtc <= now)
            .OrderBy(x => x.DeleteAfterUtc)
            .Take(100)
            .ToListAsync(ct);
        if (due.Count == 0) return;

        var isRelational = db.Database.IsRelational();
        var claimUntil = now.Add(ClaimLease);

        // Xử lý từng dòng độc lập: nếu 1 dòng vừa bị DequeueSubmittedRecordingKeyAsync gỡ đồng thời,
        // chỉ bỏ qua dòng đó mà không hủy cập nhật của 99 dòng còn lại.
        foreach (var item in due)
        {
            if (!await TryClaimDeletionRowAsync(db, item.Id, now, claimUntil, isRelational, ct))
            {
                _failureAttempts.TryRemove(item.Id, out _);
                continue;
            }

            try
            {
                // Kiểm tra tham chiếu NGAY trước khi xóa từng object (không dùng ảnh chụp cũ của cả lô).
                var isReferenced = await db.ExamQuestionSubmissions.AsNoTracking()
                        .AnyAsync(s => s.AudioObjectKey == item.ObjectKey ||
                            s.GeneratedFollowUpAudioObjectKey == item.ObjectKey, ct)
                    || await db.Set<RecordingTake>().AsNoTracking()
                        .AnyAsync(t => t.ObjectKey == item.ObjectKey, ct);
                if (!isReferenced)
                    await storage.DeleteObjectAsync(item.ObjectKey, ct);

                await DeleteRowSafeAsync(db, item.Id, isRelational, ct);
                _failureAttempts.TryRemove(item.Id, out _);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                var attempts = _failureAttempts.AddOrUpdate(item.Id, 1, static (_, prev) => prev + 1);
                if (attempts >= MaxRetryAttempts)
                {
                    _failureAttempts.TryRemove(item.Id, out _);
                    await UpdateDeleteAfterSafeAsync(db, item.Id, now.Add(ExhaustedRetryCooldown), isRelational, ct);
                    logger.LogError(
                        ex,
                        "Recording cleanup {DeletionId} for key {ObjectKey} reached {Attempts} consecutive failures; parked for {Cooldown} to preserve orphan trace",
                        item.Id,
                        item.ObjectKey,
                        attempts,
                        ExhaustedRetryCooldown);
                }
                else
                {
                    var retryDelay = ComputeRetryDelay(attempts);
                    await UpdateDeleteAfterSafeAsync(db, item.Id, now.Add(retryDelay), isRelational, ct);
                    logger.LogWarning(
                        ex,
                        "Will retry recording cleanup {DeletionId} (attempt {Attempts}/{MaxAttempts}) after {RetryDelay}",
                        item.Id,
                        attempts,
                        MaxRetryAttempts,
                        retryDelay);
                }
            }
        }
    }

    private static async Task<bool> TryClaimDeletionRowAsync(
        OralExamDbContext db,
        Guid deletionId,
        DateTime now,
        DateTime claimUntil,
        bool isRelational,
        CancellationToken ct)
    {
        if (isRelational)
        {
            var claimed = await db.PendingRecordingDeletions
                .Where(x => x.Id == deletionId && x.DeleteAfterUtc <= now)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.DeleteAfterUtc, claimUntil), ct);
            return claimed > 0;
        }

        var tracked = await db.PendingRecordingDeletions.FirstOrDefaultAsync(x => x.Id == deletionId && x.DeleteAfterUtc <= now, ct);
        if (tracked is null) return false;
        tracked.DeleteAfterUtc = claimUntil;
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            db.Entry(tracked).State = EntityState.Detached;
            return false;
        }
    }

    private static async Task DeleteRowSafeAsync(
        OralExamDbContext db,
        Guid deletionId,
        bool isRelational,
        CancellationToken ct)
    {
        if (isRelational)
        {
            await db.PendingRecordingDeletions
                .Where(x => x.Id == deletionId)
                .ExecuteDeleteAsync(ct);
            return;
        }

        var tracked = await db.PendingRecordingDeletions.FirstOrDefaultAsync(x => x.Id == deletionId, ct);
        if (tracked is null) return;
        db.PendingRecordingDeletions.Remove(tracked);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.Entry(tracked).State = EntityState.Detached;
        }
    }

    private static async Task UpdateDeleteAfterSafeAsync(
        OralExamDbContext db,
        Guid deletionId,
        DateTime nextDeleteAfterUtc,
        bool isRelational,
        CancellationToken ct)
    {
        if (isRelational)
        {
            await db.PendingRecordingDeletions
                .Where(x => x.Id == deletionId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.DeleteAfterUtc, nextDeleteAfterUtc), ct);
            return;
        }

        var tracked = await db.PendingRecordingDeletions.FirstOrDefaultAsync(x => x.Id == deletionId, ct);
        if (tracked is null) return;
        tracked.DeleteAfterUtc = nextDeleteAfterUtc;
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.Entry(tracked).State = EntityState.Detached;
        }
    }
}
