using Microsoft.EntityFrameworkCore;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    public async Task LockRecordingQuotaAsync(Guid sessionId, Guid studentId, CancellationToken ct)
    {
        if (!Database.IsRelational()) return;
        if (Database.CurrentTransaction is null) throw new InvalidOperationException("A ticket transaction is required.");
        var key = $"recording:{sessionId:N}:{studentId:N}";
        await Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))", ct);
    }

    public async Task<T> ExecuteTicketDecisionAsync<T>(Guid ticketId, Func<CancellationToken, Task<T>> decision, CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
            return await decision(cancellationToken);

        // Nếu đang ở trong giao dịch đã mở (vd. ExecuteShiftMutationAsync đã khóa shift + tickets),
        // tái sử dụng giao dịch hiện hành để tránh nested transaction nhưng vẫn khóa row vé và reload state mới nhất.
        if (Database.CurrentTransaction is not null)
        {
            await LockAndReloadTicketAsync(ticketId, cancellationToken);
            return await decision(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            // Failed transactions must not retain inserts/notifications on a retry.
            if (attempt++ > 0) ChangeTracker.Clear();
            await using var transaction = await Database.BeginTransactionAsync(cancellationToken);
            await LockAndReloadTicketAsync(ticketId, cancellationToken);
            var result = await decision(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    private async Task LockAndReloadTicketAsync(Guid ticketId, CancellationToken cancellationToken)
    {
        // Tuân thủ nghiêm ngặt thứ tự khóa 1 chiều (real_exam_session_shifts -> student_exam_tickets) khớp với ExecuteShiftMutationAsync:
        // Khóa FOR KEY SHARE trên hàng ca thi cho phép nhiều vé khác nhau trong cùng ca chạy song song 100% (FOR KEY SHARE tương thích FOR KEY SHARE),
        // nhưng triệt tiêu hoàn toàn chu trình deadlock 40P01 khi LogAntiCheatEvent ghi FK fk_anti_cheat_logs_shift cùng lúc CheckIn/ShiftMutation chạy.
        await Database.ExecuteSqlInterpolatedAsync(
            $"SELECT 1 FROM real_exam_session_shifts WHERE id = (SELECT shift_id FROM student_exam_tickets WHERE id = {ticketId}) FOR KEY SHARE",
            cancellationToken);
        // A common row lock on student_exam_tickets serializes Kiosk check-in, section transition,
        // submission, anti-cheat lock, acknowledgement, and appeal across API instances.
        await Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM student_exam_tickets WHERE id = {ticketId} FOR UPDATE", cancellationToken);
        // A context may have tracked the ticket before acquiring the lock. Re-read its state.
        foreach (var entry in ChangeTracker.Entries<Domain.Entities.StudentExamTicket>().Where(e => e.Entity.Id == ticketId).ToList())
            await entry.ReloadAsync(cancellationToken);
    }
}
