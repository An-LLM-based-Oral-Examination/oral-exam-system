using MediatR;
using OralExamination.Application.Features.OfficialExams.Commands.StartDueOfficialShifts;

namespace OralExamination.API.Workers;

/// <summary>
/// Tự động bắt đầu các ca thi chính thức (MF-04) đang ở trạng thái scheduled đã Mở đề thi
/// khi đến giờ StartTime (và chưa quá EndTime).
/// </summary>
public sealed class OfficialExamShiftAutoStartWorker : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(15);
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<OfficialExamShiftAutoStartWorker> _logger;

    public OfficialExamShiftAutoStartWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<OfficialExamShiftAutoStartWorker> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await TickAsync(stoppingToken);

        try
        {
            using var timer = new PeriodicTimer(PollInterval);
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await TickAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task TickAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var sender = scope.ServiceProvider.GetRequiredService<ISender>();
            var started = await sender.Send(new StartDueOfficialShiftsCommand(), cancellationToken);
            if (started > 0)
            {
                _logger.LogInformation("Đã tự động bắt đầu {Count} ca thi chính thức đến giờ.", started);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            _logger.LogError(exception, "Không thể tự động bắt đầu các ca thi chính thức đến giờ.");
        }
    }
}
