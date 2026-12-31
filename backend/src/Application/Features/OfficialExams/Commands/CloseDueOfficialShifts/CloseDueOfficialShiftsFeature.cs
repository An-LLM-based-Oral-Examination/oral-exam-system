using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Commands.CloseDueOfficialShifts;

public sealed record CloseDueOfficialShiftsCommand : IRequest<int>;

public sealed class CloseDueOfficialShiftsCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null,
    ILogger<CloseDueOfficialShiftsCommandHandler>? logger = null)
    : IRequestHandler<CloseDueOfficialShiftsCommand, int>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<int> Handle(
        CloseDueOfficialShiftsCommand request,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var graceCutoffUtc = nowUtc - ExamShiftWindow.SubmissionGracePeriod;

        var candidateShiftIds = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Status == ExamShiftWindow.InProgress
                && s.EndTime != default
                && s.EndTime <= graceCutoffUtc)
            .OrderBy(s => s.EndTime)
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);

        if (candidateShiftIds.Count == 0)
        {
            return 0;
        }

        var closedCount = 0;
        foreach (var shiftId in candidateShiftIds)
        {
            try
            {
                var closed = await context.ExecuteShiftMutationAsync(shiftId, true, async ct =>
                {
                    var shift = await context.RealExamSessionShifts
                        .FirstOrDefaultAsync(s => s.Id == shiftId, ct);

                    if (shift is null
                        || !string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                        || shift.EndTime == default)
                    {
                        return false;
                    }

                    var lockNowUtc = _clock.GetUtcNow().UtcDateTime;
                    var effectiveDeadlineUtc = (await ExamShiftWindow.MaxEndForShiftAsync(context, shift, ct))
                        .Add(ExamShiftWindow.SubmissionGracePeriod);
                    if (lockNowUtc < effectiveDeadlineUtc)
                    {
                        return false;
                    }

                    if (await RecoveryGate.BlocksClose(context, shift.Id, ct, lockNowUtc)) return false;
                    var oldStatus = shift.Status;
                    var finalization = await OfficialExamShiftCloseHelper.FinalizeInProgressTicketsAsync(
                        context,
                        shift.Id,
                        actorUserId: null,
                        closedAtUtc: lockNowUtc,
                        ct);

                    shift.Status = ExamShiftWindow.Completed;
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = null,
                        Action = "OFFICIAL_EXAM_SHIFT_AUTO_CLOSED",
                        EntityName = "real_exam_session_shifts",
                        EntityId = shift.Id,
                        OldValues = JsonSerializer.Serialize(new
                        {
                            status = oldStatus,
                            endTime = shift.EndTime
                        }),
                        NewValues = JsonSerializer.Serialize(new
                        {
                            status = shift.Status,
                            autoSubmittedCount = finalization.AutoSubmittedCount,
                            demotedToScheduledCount = finalization.DemotedToScheduledCount,
                            forcedZeroUnstartedCount = finalization.ForcedZeroUnstartedCount
                        }),
                        CreatedAt = lockNowUtc
                    });

                    await context.SaveChangesAsync(ct);
                    return true;
                }, cancellationToken);

                if (closed)
                {
                    closedCount++;
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger?.LogError(
                    ex,
                    "Không thể tự động đóng ca thi chính thức quá giờ {ShiftId}. Tiếp tục xử lý các ca còn lại.",
                    shiftId);
            }
        }

        return closedCount;
    }
}
