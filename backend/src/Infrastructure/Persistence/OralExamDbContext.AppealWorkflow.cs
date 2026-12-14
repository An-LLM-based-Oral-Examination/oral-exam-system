using System.Data;
using Microsoft.EntityFrameworkCore;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public Task<T> ExecuteAppealTransitionAsync<T>(Guid appealId, Func<CancellationToken, Task<T>> transition,
        CancellationToken cancellationToken = default) =>
        ExecuteAppealLocksAsync([$"appeal:{appealId:N}"], transition, cancellationToken);

    public Task<T> ExecuteAppealDecisionAsync<T>(Guid appealId, Guid ticketId, Func<CancellationToken, Task<T>> decision,
        CancellationToken cancellationToken = default) =>
        ExecuteAppealLocksAsync([$"appeal:{appealId:N}", $"ticket:{ticketId:N}"], decision, cancellationToken);

    public async Task<T> ExecuteAppealShiftDecisionAsync<T>(
        Guid appealId,
        Guid? shiftId,
        Guid? ticketId,
        Func<CancellationToken, Task<T>> decision,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            try
            {
                return await decision(cancellationToken);
            }
            catch
            {
                ChangeTracker.Clear();
                throw;
            }
        }

        // Thứ tự khóa 3 tầng cố định (DAG chống deadlock 40P01):
        // Level 1: Advisory lock trên đơn phúc khảo (`oes:appeal:appeal:{id}`) — đồng bộ với Assign/Reassign.
        // Level 2 & 3: Khóa hàng ca thi chính thức -> vé thi ORDER BY id (`LockShiftRowAsync`) để đồng bộ điểm & CertificateHash.
        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0) ChangeTracker.Clear();
            try
            {
                await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
                var appealLockKey = $"oes:appeal:appeal:{appealId:N}";
                await Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT pg_advisory_xact_lock(hashtextextended({appealLockKey}, 0))", cancellationToken);

                if (shiftId.HasValue && shiftId.Value != Guid.Empty)
                {
                    await LockShiftRowAsync(shiftId.Value, isOfficial: true, cancellationToken);
                }
                else if (ticketId.HasValue && ticketId.Value != Guid.Empty)
                {
                    var ticketLockKey = $"oes:appeal:ticket:{ticketId.Value:N}";
                    await Database.ExecuteSqlInterpolatedAsync(
                        $"SELECT pg_advisory_xact_lock(hashtextextended({ticketLockKey}, 0))", cancellationToken);
                }

                var result = await decision(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return result;
            }
            catch
            {
                ChangeTracker.Clear();
                throw;
            }
        });
    }

    public Task<T> ExecuteAppealAssignmentAsync<T>(IReadOnlyCollection<Guid> appealIds,
        IReadOnlyCollection<Guid> lecturerIds, Func<CancellationToken, Task<T>> assignment,
        CancellationToken cancellationToken = default)
    {
        var keys = appealIds.Select(id => $"appeal:{id:N}")
            .Concat(lecturerIds.Select(id => $"lecturer:{id:N}"))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(key => key, StringComparer.Ordinal)
            .ToArray();
        return ExecuteAppealLocksAsync(keys, assignment, cancellationToken);
    }

    private async Task<T> ExecuteAppealLocksAsync<T>(IReadOnlyCollection<string> keys,
        Func<CancellationToken, Task<T>> mutation, CancellationToken cancellationToken)
    {
        if (!Database.IsRelational()) return await mutation(cancellationToken);

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0) ChangeTracker.Clear();
            try
            {
                await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
                foreach (var key in keys)
                {
                    var lockKey = $"oes:appeal:{key}";
                    await Database.ExecuteSqlInterpolatedAsync(
                        $"SELECT pg_advisory_xact_lock(hashtextextended({lockKey}, 0))", cancellationToken);
                }

                var result = await mutation(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return result;
            }
            catch
            {
                ChangeTracker.Clear();
                throw;
            }
        });
    }
}
