using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;

public sealed class PublishExamShiftCommandHandler(IApplicationDbContext context)
    : IRequestHandler<PublishExamShiftCommand, Result>
{
    public Task<Result> Handle(PublishExamShiftCommand request, CancellationToken cancellationToken) =>
        context.ExecuteShiftMutationAsync(request.ShiftId, true,
            ct => HandleLockedAsync(request, ct), cancellationToken);

    private async Task<Result> HandleLockedAsync(PublishExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context, request.ActorUserId, request.ActorRole, UserRole.ExaminationOfficer, cancellationToken))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var shift = await context.RealExamSessionShifts
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result.Failure(OfficialExamErrors.ShiftNotFound);
        }

        if (shift.IsExamPublished)
        {
            return Result.Failure(OfficialExamErrors.ShiftAlreadyPublished);
        }

        if (!string.Equals(shift.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure(OfficialExamErrors.ShiftNotScheduledForPublish);
        }

        var ticketStats = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id)
            .GroupBy(_ => 1)
            .Select(g => new { Total = g.Count(), Unassigned = g.Count(t => t.ExamSetId == null) })
            .FirstOrDefaultAsync(cancellationToken);

        if (ticketStats is null || ticketStats.Total == 0)
        {
            return Result.Failure("CONFLICT: Không thể công bố đề thi khi ca thi chưa có thí sinh nào được phân bổ vé.");
        }

        if (ticketStats.Unassigned > 0)
        {
            return Result.Failure("CONFLICT: Không thể công bố đề thi khi vẫn còn vé thi trong ca chưa được gán bộ đề.");
        }

        shift.IsExamPublished = true;
        shift.PublishedAt = DateTime.UtcNow;

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
