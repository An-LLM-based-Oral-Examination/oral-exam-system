using System.Data;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.API.Workers;

/// <summary>
/// Claims durable jobs in small batches and feeds the bounded in-memory channel.
/// On PostgreSQL uses atomic FOR UPDATE SKIP LOCKED CTE to prevent cross-pod contention (FPT-Scale).
/// Expired leases are claimable again, so a process restart cannot lose submissions.
/// </summary>
public sealed class OfficialExamGradingDispatcher : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1);
    internal static readonly TimeSpan LeaseDuration = TimeSpan.FromMinutes(5);
    private const int BatchSize = 50;

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOfficialExamGradingQueue _queue;
    private readonly ILogger<OfficialExamGradingDispatcher> _logger;
    private readonly int _maxInMemoryBuffer;

    private sealed class ClaimedGradingJobRow
    {
        public Guid JobId { get; set; }
        public Guid SubmissionId { get; set; }
        public int AttemptCount { get; set; }
    }

    public OfficialExamGradingDispatcher(
        IServiceScopeFactory scopeFactory,
        IOfficialExamGradingQueue queue,
        ILogger<OfficialExamGradingDispatcher> logger,
        IConfiguration? configuration = null)
    {
        _scopeFactory = scopeFactory;
        _queue = queue;
        _logger = logger;

        var configuredConcurrency = configuration?["OfficialExamGradingQueue:MaxDegreeOfParallelism"]
            ?? configuration?["GradingQueue:MaxDegreeOfParallelism"]
            ?? Environment.GetEnvironmentVariable("OFFICIAL_EXAM_GRADING_MAX_DEGREE_OF_PARALLELISM")
            ?? Environment.GetEnvironmentVariable("GRADING_QUEUE_MAX_DEGREE_OF_PARALLELISM")
            ?? Environment.GetEnvironmentVariable("GRADING_MAX_PARALLELISM");
        _maxInMemoryBuffer = int.TryParse(configuredConcurrency, out var parsedConcurrency)
            ? Math.Min(BatchSize, Math.Max(1, Math.Clamp(parsedConcurrency, 1, 32) * 2))
            : BatchSize;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var timer = new PeriodicTimer(PollInterval);
            do
            {
                try
                {
                    await DispatchBatchAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    _logger.LogError(exception, "Failed to dispatch official-exam grading jobs.");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Graceful shutdown khi Host dừng
        }
    }

    internal async Task DispatchBatchAsync(CancellationToken cancellationToken)
    {
        var claimLimit = Math.Max(0, _maxInMemoryBuffer - _queue.Count);
        if (claimLimit == 0)
        {
            return;
        }

        using var scope = _scopeFactory.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var now = DateTime.UtcNow;

        if (context.Database.IsNpgsql())
        {
            var claimedBatch = await ClaimBatchPostgresAsync(context, now, now.Add(LeaseDuration), claimLimit, cancellationToken);
            foreach (var task in claimedBatch)
            {
                await _queue.EnqueueAsync(task, cancellationToken);
            }
            return;
        }

        var candidates = await context.GradingJobs
            .AsNoTracking()
            .Where(job => !context.ExamQuestionSubmissions.Any(s => s.Id == job.SubmissionId &&
                s.RoleplayResponseMode != null && s.Ticket.SubmittedAt == null &&
                !s.Ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId)))
            .Where(job => job.WaitForSectionStateId == null || context.TicketSectionStates.Any(part =>
                part.Id == job.WaitForSectionStateId && (part.Status == "COMPLETED" || part.Status == "TIMED_OUT")))
            .Where(job =>
                (job.Status == "pending" || job.Status == "processing") &&
                (job.NextAttemptAt == null || job.NextAttemptAt <= now) &&
                (job.LockedUntil == null || job.LockedUntil <= now))
            .OrderBy(job => job.CreatedAt)
            .Select(job => new { job.Id, job.SubmissionId, job.AttemptCount })
            .Take(claimLimit)
            .ToListAsync(cancellationToken);

        foreach (var candidate in candidates)
        {
            var claimNow = DateTime.UtcNow;
            var lockedUntil = claimNow.Add(LeaseDuration);
            var claimedAttemptCount = candidate.AttemptCount + 1;
            int claimed;
            if (context.Database.IsRelational())
            {
                claimed = await context.GradingJobs
                    .Where(job => job.Id == candidate.Id &&
                        job.AttemptCount == candidate.AttemptCount &&
                        (job.Status == "pending" || job.Status == "processing") &&
                        (job.NextAttemptAt == null || job.NextAttemptAt <= claimNow) &&
                        (job.LockedUntil == null || job.LockedUntil <= claimNow))
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(job => job.Status, "processing")
                        .SetProperty(job => job.LockedUntil, lockedUntil)
                        .SetProperty(job => job.UpdatedAt, claimNow)
                        .SetProperty(job => job.AttemptCount, job => job.AttemptCount + 1), cancellationToken);
            }
            else
            {
                var job = await context.GradingJobs.FindAsync([candidate.Id], cancellationToken);
                if (job is not null &&
                    job.AttemptCount == candidate.AttemptCount &&
                    (job.Status == "pending" || job.Status == "processing") &&
                    (job.NextAttemptAt == null || job.NextAttemptAt <= claimNow) &&
                    (job.LockedUntil == null || job.LockedUntil <= claimNow))
                {
                    job.Status = "processing";
                    job.LockedUntil = lockedUntil;
                    job.UpdatedAt = claimNow;
                    job.AttemptCount++;
                    claimedAttemptCount = job.AttemptCount;
                    await context.SaveChangesAsync(cancellationToken);
                    claimed = 1;
                }
                else
                {
                    claimed = 0;
                }
            }

            if (claimed == 1)
            {
                await _queue.EnqueueAsync(
                    new OfficialExamGradingTask(candidate.Id, candidate.SubmissionId, claimedAttemptCount),
                    cancellationToken);
            }
        }
    }

    private static async Task<List<OfficialExamGradingTask>> ClaimBatchPostgresAsync(
        OralExamDbContext context,
        DateTime nowUtc,
        DateTime lockedUntilUtc,
        int claimLimit,
        CancellationToken cancellationToken)
    {
        var rows = await context.Database
            .SqlQuery<ClaimedGradingJobRow>($"""
                WITH claimed AS (
                    SELECT id
                    FROM grading_jobs
                    WHERE status IN ('pending', 'processing')
                      AND (next_attempt_at IS NULL OR next_attempt_at <= {nowUtc})
                      AND (locked_until IS NULL OR locked_until <= {nowUtc})
                      AND NOT EXISTS (
                            SELECT 1 FROM exam_question_submissions s
                            JOIN student_exam_tickets t ON t.id = s.ticket_id
                            WHERE s.id = grading_jobs.submission_id AND s.roleplay_response_mode IS NOT NULL
                              AND t.submitted_at IS NULL AND NOT (s.exam_question_id = ANY(t.finished_roleplay_question_ids)))
                      AND (wait_for_section_state_id IS NULL OR EXISTS (
                            SELECT 1 FROM ticket_section_states part
                            WHERE part.id = grading_jobs.wait_for_section_state_id
                              AND part.status IN ('COMPLETED', 'TIMED_OUT')))
                    ORDER BY created_at
                    LIMIT {claimLimit}
                    FOR UPDATE SKIP LOCKED
                )
                UPDATE grading_jobs AS g
                SET status = 'processing',
                    locked_until = {lockedUntilUtc},
                    updated_at = {nowUtc},
                    attempt_count = g.attempt_count + 1
                FROM claimed
                WHERE g.id = claimed.id
                RETURNING g.id AS "JobId", g.submission_id AS "SubmissionId", g.attempt_count AS "AttemptCount"
                """)
            .ToListAsync(cancellationToken);

        return rows
            .Select(r => new OfficialExamGradingTask(r.JobId, r.SubmissionId, r.AttemptCount))
            .ToList();
    }
}
