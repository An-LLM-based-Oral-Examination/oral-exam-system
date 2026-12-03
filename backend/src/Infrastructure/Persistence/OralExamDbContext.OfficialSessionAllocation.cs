using System;
using System.Data;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public async Task<T> ExecuteOfficialSemesterBatchAsync<T>(
        Guid semesterId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await action(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var key = $"oes:official-semester-sessions:{semesterId:N}";
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))",
                cancellationToken);
            var result = await action(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    public async Task<T> ExecuteOfficialShiftScheduleBatchAsync<T>(
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await action(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            const string key = "oes:official-shift-schedule-batch";
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))",
                cancellationToken);
            var result = await action(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    public async Task<T> ExecuteOfficialSessionCandidatesAsync<T>(
        Guid sessionId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await action(cancellationToken);
        }

        // Nếu đang nằm trong giao dịch đã mở (vd. ExecuteCourseSemesterHandoverLockAsync từ DeleteOfficialExamSession),
        // tái sử dụng giao dịch hiện hành và dùng FOR UPDATE để chặn child FK insert trước khi xóa session.
        if (Database.CurrentTransaction is not null)
        {
            await LockOfficialSessionCandidatesAsync(sessionId, lockForDelete: true, cancellationToken);
            return await action(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            await LockOfficialSessionCandidatesAsync(sessionId, lockForDelete: false, cancellationToken);

            var result = await action(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    private async Task LockOfficialSessionCandidatesAsync(
        Guid sessionId,
        bool lockForDelete,
        CancellationToken cancellationToken)
    {
        var key = $"oes:official-session-candidates:{sessionId:N}";
        await Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))",
            cancellationToken);

        // Dùng FOR NO KEY UPDATE cho các luồng không xóa session (allocation/candidate import/update):
        // vẫn tuần tự hóa row lock giữa các luồng session-level và với DeleteOfficialExamSession (FOR UPDATE),
        // nhưng tương thích FOR KEY SHARE của FK INSERT (vd. CreateAppeal) để triệt tiêu deadlock 40P01 trên PG16.
        if (lockForDelete)
        {
            await OfficialExamSessions.FromSqlInterpolated(
                    $"SELECT * FROM official_exam_sessions WHERE id = {sessionId} FOR UPDATE")
                .AsNoTracking()
                .ToListAsync(cancellationToken);
        }
        else
        {
            await OfficialExamSessions.FromSqlInterpolated(
                    $"SELECT * FROM official_exam_sessions WHERE id = {sessionId} FOR NO KEY UPDATE")
                .AsNoTracking()
                .ToListAsync(cancellationToken);
        }
    }

    public async Task<T> ExecuteOfficialSessionAllocationAsync<T>(
        Guid sessionId,
        Func<CancellationToken, Task<T>> allocation,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await allocation(cancellationToken);
        }

        // Hỗ trợ tái sử dụng giao dịch hiện hành (vd. RevokeHandedOverSessionSet đang giữ ExecuteCourseSemesterHandoverLockAsync)
        // theo thứ tự khóa 1 chiều: course-blueprint -> course-semester-handover -> session-candidates -> official_exam_sessions (FOR NO KEY UPDATE) -> session-alloc -> shifts (ORDER BY id).
        if (Database.CurrentTransaction is not null)
        {
            await LockOfficialSessionAllocationAsync(sessionId, cancellationToken);
            return await allocation(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            await LockOfficialSessionAllocationAsync(sessionId, cancellationToken);

            var result = await allocation(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    private async Task LockOfficialSessionAllocationAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        // Canonical Lock Order: Session Candidates -> Official Session Row (FOR NO KEY UPDATE) -> Session Alloc -> Shift Rows (ORDER BY id)
        await LockOfficialSessionCandidatesAsync(sessionId, lockForDelete: false, cancellationToken);

        var allocKey = $"oes:official-session-alloc:{sessionId:N}";
        await Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({allocKey}, 0))",
            cancellationToken);

        // Khóa thêm các phòng thi thuộc session theo thứ tự id để đồng bộ với ShiftMutation / BulkTicketImport / Revoke.
        await RealExamSessionShifts.FromSqlInterpolated(
                $"SELECT * FROM real_exam_session_shifts WHERE session_id = {sessionId} ORDER BY id FOR UPDATE")
            .AsNoTracking()
            .ToListAsync(cancellationToken);
    }
}
