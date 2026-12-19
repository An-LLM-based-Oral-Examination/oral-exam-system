using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.API.Workers;

/// <summary>Delete superseded objects after commit, and abandoned uploads after the lease expires.</summary>
public sealed class RecordingCleanupWorker(
    IServiceScopeFactory scopes,
    ILogger<RecordingCleanupWorker> logger) : BackgroundService
{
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

    internal async Task CollectAsync(OralExamDbContext db, IStorageService storage, DateTime now, CancellationToken ct)
    {
        var due = await db.PendingRecordingDeletions.Where(x => x.DeleteAfterUtc <= now)
            .OrderBy(x => x.DeleteAfterUtc).Take(100).ToListAsync(ct);
        if (due.Count == 0) return;
        var keys = due.Select(x => x.ObjectKey).ToArray();
        var active = await db.ExamQuestionSubmissions.AsNoTracking()
            .Where(s => keys.Contains(s.AudioObjectKey!))
            .Select(s => s.AudioObjectKey).ToListAsync(ct);
        active.AddRange(await db.Set<OralExamination.Domain.Entities.RecordingTake>().AsNoTracking()
            .Where(t => keys.Contains(t.ObjectKey)).Select(t => t.ObjectKey).ToListAsync(ct));
        foreach (var item in due)
        {
            try
            {
                if (!active.Contains(item.ObjectKey))
                    await storage.DeleteObjectAsync(item.ObjectKey, ct);
                db.PendingRecordingDeletions.Remove(item);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                item.DeleteAfterUtc = now.AddMinutes(1);
                logger.LogWarning(ex, "Will retry recording cleanup {DeletionId}", item.Id);
            }
        }
        await db.SaveChangesAsync(ct);
    }
}
