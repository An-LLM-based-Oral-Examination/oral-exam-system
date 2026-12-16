using System;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts;

namespace OralExamination.Application.Features.InClassShifts.Commands.CloseDueInClassShifts;

public sealed class CloseDueInClassShiftsCommandHandler(
    IApplicationDbContext context,
    IGradingQueueChannel gradingQueue)
    : IRequestHandler<CloseDueInClassShiftsCommand, int>
{
    public async Task<int> Handle(CloseDueInClassShiftsCommand request, CancellationToken cancellationToken)
    {
        var closedShifts = await InClassShiftLifecycle.CloseDueWithDetailsAsync(context, DateTime.UtcNow, cancellationToken);
        if (request.ClosedShiftsSink is not null && closedShifts.Count > 0)
        {
            request.ClosedShiftsSink.AddRange(closedShifts);
        }

        await InClassShiftAutoSubmit.SubmitMissingAsync(
            context,
            gradingQueue,
            cancellationToken,
            respectClosedGrace: true);
        return closedShifts.Count;
    }
}
