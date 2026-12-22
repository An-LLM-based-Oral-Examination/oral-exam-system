namespace OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;

// One shared retry allowance per claimed turn, inside the existing STT and AI deadlines.
internal sealed class FollowUpRetry(int remaining)
{
    public async Task<T> RunAsync<T>(Func<CancellationToken, Task<T>> operation, CancellationToken token)
    {
        while (true)
        {
            token.ThrowIfCancellationRequested();
            try
            {
                return await operation(token);
            }
            catch (Exception error) when (remaining > 0 && !token.IsCancellationRequested && Retryable(error))
            {
                remaining--;
                await Task.Delay(remaining == 0 ? 500 : 250, token);
            }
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
