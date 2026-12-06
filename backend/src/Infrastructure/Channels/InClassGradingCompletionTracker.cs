using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Infrastructure.Channels;

/// <summary>
/// Đếm tham chiếu theo bài nộp MF-05: mỗi lần xếp hàng tăng 1, mỗi lần worker xử lý xong (hoặc bỏ qua bản trùng) giảm 1.
/// Khi về 0, đánh thức mọi luồng đang chờ. Không chạm DB nên tuyệt đối không giữ khóa PostgreSQL khi chờ.
/// </summary>
public sealed class InClassGradingCompletionTracker : IInClassGradingCompletionTracker
{
    private readonly object _gate = new();
    private readonly Dictionary<Guid, PendingEntry> _pending = new();

    private sealed class PendingEntry
    {
        public int OutstandingCount { get; set; }

        public TaskCompletionSource Completion { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    public void MarkQueued(Guid inClassSubmissionId)
    {
        if (inClassSubmissionId == Guid.Empty)
        {
            return;
        }

        lock (_gate)
        {
            if (!_pending.TryGetValue(inClassSubmissionId, out var entry))
            {
                entry = new PendingEntry();
                _pending[inClassSubmissionId] = entry;
            }

            entry.OutstandingCount++;
        }
    }

    public void MarkSettled(Guid inClassSubmissionId)
    {
        if (inClassSubmissionId == Guid.Empty)
        {
            return;
        }

        TaskCompletionSource? completionToSignal = null;
        lock (_gate)
        {
            if (!_pending.TryGetValue(inClassSubmissionId, out var entry))
            {
                return;
            }

            entry.OutstandingCount--;
            if (entry.OutstandingCount <= 0)
            {
                _pending.Remove(inClassSubmissionId);
                completionToSignal = entry.Completion;
            }
        }

        completionToSignal?.TrySetResult();
    }

    public bool IsPending(Guid inClassSubmissionId)
    {
        lock (_gate)
        {
            return _pending.ContainsKey(inClassSubmissionId);
        }
    }

    public async Task<InClassGradingWaitOutcome> WaitForSettledAsync(
        Guid inClassSubmissionId,
        TimeSpan timeout,
        CancellationToken cancellationToken = default)
    {
        Task completion;
        lock (_gate)
        {
            if (!_pending.TryGetValue(inClassSubmissionId, out var entry))
            {
                return InClassGradingWaitOutcome.NotTracked;
            }

            completion = entry.Completion.Task;
        }

        if (timeout <= TimeSpan.Zero)
        {
            return InClassGradingWaitOutcome.TimedOut;
        }

        try
        {
            await completion.WaitAsync(timeout, cancellationToken);
            return InClassGradingWaitOutcome.Settled;
        }
        catch (TimeoutException)
        {
            return InClassGradingWaitOutcome.TimedOut;
        }
    }
}
