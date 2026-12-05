using System;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Common.Interfaces;

public enum InClassGradingWaitOutcome
{
    /// <summary>Bài nộp không nằm trong hàng đợi chấm của tiến trình hiện tại (không có worker sở hữu).</summary>
    NotTracked,

    /// <summary>Worker đã xử lý xong mọi tác vụ chấm của bài nộp trong thời gian chờ.</summary>
    Settled,

    /// <summary>Hết ngân sách chờ mà worker vẫn đang sở hữu bài nộp.</summary>
    TimedOut
}

/// <summary>
/// Theo dõi trong bộ nhớ (cùng vòng đời đơn tiến trình với BoundedChannel 1,000 slots) các bài nộp MF-05
/// đang được GradingQueueWorker sở hữu từ lúc xếp hàng tới lúc xử lý xong, để luồng sinh câu hỏi phụ
/// tái sử dụng kết quả chấm của worker thay vì gọi LLM song song lần 2 cho cùng một bài nộp.
/// </summary>
public interface IInClassGradingCompletionTracker
{
    void MarkQueued(Guid inClassSubmissionId);

    void MarkSettled(Guid inClassSubmissionId);

    bool IsPending(Guid inClassSubmissionId);

    Task<InClassGradingWaitOutcome> WaitForSettledAsync(
        Guid inClassSubmissionId,
        TimeSpan timeout,
        CancellationToken cancellationToken = default);
}
