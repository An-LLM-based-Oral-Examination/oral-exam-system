using System;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts;

namespace OralExamination.Application.Features.InClassShifts.Commands.CloseDueInClassShifts;

public sealed class CloseDueInClassShiftsCommandHandler(
    IApplicationDbContext context,
    IGradingQueueChannel gradingQueue,
    IInClassShiftSecurityMonitor? securityMonitor = null)
    : IRequestHandler<CloseDueInClassShiftsCommand, int>
{
    public async Task<int> Handle(CloseDueInClassShiftsCommand request, CancellationToken cancellationToken)
    {
        var closedShifts = await InClassShiftLifecycle.CloseDueWithDetailsAsync(context, DateTime.UtcNow, cancellationToken);
        if (closedShifts.Count > 0)
        {
            foreach (var closedShift in closedShifts)
            {
                securityMonitor?.ClearShiftHolds(closedShift.Id);
            }

            if (request.ClosedShiftsSink is not null)
            {
                request.ClosedShiftsSink.AddRange(closedShifts);
            }
        }

        await InClassShiftAutoSubmit.SubmitMissingAsync(
            context,
            gradingQueue,
            cancellationToken,
            respectClosedGrace: true);
        return closedShifts.Count;
    }
}
