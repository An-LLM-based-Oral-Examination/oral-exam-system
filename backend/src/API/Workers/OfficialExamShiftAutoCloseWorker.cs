using MediatR;
using OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;

namespace OralExamination.API.Workers;

/// <summary>
/// Tự động đóng các ca thi chính thức (MF-04) đang ở trạng thái in_progress sau khi qua EndTime + ân hạn nộp bài,
/// đồng thời tự động chốt nộp toàn bộ vé đã tương tác Kiosk và hạ về SCHEDULED các vé chỉ điểm danh vật lý.
/// </summary>
public sealed class OfficialExamShiftAutoCloseWorker : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(15);
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<OfficialExamShiftAutoCloseWorker> _logger;

    public OfficialExamShiftAutoCloseWorker(
        IServiceScopeFactory scopeFactory,
        ILogger<OfficialExamShiftAutoCloseWorker> logger)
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
            var closed = await sender.Send(new CloseDueOfficialShiftsCommand(), cancellationToken);
            if (closed > 0)
            {
                _logger.LogInformation("Đã tự động đóng {Count} ca thi chính thức hết giờ.", closed);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            _logger.LogError(exception, "Không thể tự động đóng các ca thi chính thức hết giờ.");
        }
    }
}
