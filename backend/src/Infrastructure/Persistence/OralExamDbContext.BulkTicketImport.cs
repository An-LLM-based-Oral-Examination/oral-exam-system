using System;
using System.Data;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public async Task<T> ExecuteBulkExamTicketImportAsync<T>(Guid shiftId,
        Func<CancellationToken, Task<T>> import, CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational()) return await import(cancellationToken);

        // Tuân thủ thứ tự khóa phân cấp 1 chiều cấp Session (official_exam_sessions FOR NO KEY UPDATE -> shifts ORDER BY id FOR UPDATE)
        // để triệt tiêu deadlock 40P01 giữa BulkTicketImport và OfficialSessionAllocation / CandidateImport.
        var sessionId = shiftId != Guid.Empty
            ? await RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == shiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        if (sessionId.HasValue && sessionId.Value != Guid.Empty)
        {
            return await ExecuteOfficialSessionAllocationAsync(sessionId.Value, import, cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0) ChangeTracker.Clear();
            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var result = await import(cancellationToken);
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
}
