namespace OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;

// One shared retry allowance per claimed turn, inside the existing STT and AI deadlines.
internal sealed class FollowUpRetry(int remaining, TimeProvider? clock = null,
    Func<DateTime, DateTime, Task>? recordServiceFailure = null)
{
    public async Task<T> RunAsync<T>(Func<CancellationToken, Task<T>> operation, CancellationToken token,
        bool allowRetry = true)
    {
        var start = clock?.GetUtcNow().UtcDateTime;
        var failed = false;
        while (true)
        {
            token.ThrowIfCancellationRequested();
            T value;
            try
            {
                value = await operation(token);
            }
            catch (Exception error) when (Retryable(error) || error is OperationCanceledException or InvalidDataException)
            {
                if (start.HasValue && recordServiceFailure is not null)
                    await recordServiceFailure(start.Value, clock!.GetUtcNow().UtcDateTime);
                if (!allowRetry || remaining == 0 || token.IsCancellationRequested || !Retryable(error))
                    throw;
                failed = true;
                remaining--;
                await Task.Delay(remaining == 0 ? 500 : 250, token);
                continue;
            }
            // Ordinary success costs no credit. End an evidenced outage at successful retry.
            if (failed && start.HasValue && recordServiceFailure is not null)
                await recordServiceFailure(start.Value, clock!.GetUtcNow().UtcDateTime);
            return value;
        }
    }

    private static bool Retryable(Exception error) => error switch
    {
        HttpRequestException { StatusCode: { } status } => (int)status is 408 or 429 or >= 500,
        HttpRequestException or TimeoutException or TaskCanceledException or IOException => true,
        InvalidOperationException { InnerException: { } cause } => Retryable(cause),
        _ => false
    };
}
