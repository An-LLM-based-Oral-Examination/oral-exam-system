using System;
using System.Linq;
using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;

public sealed class DeleteExamShiftCommandHandler(IApplicationDbContext context) : IRequestHandler<DeleteExamShiftCommand, Result>
{
    public async Task<Result> Handle(DeleteExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(context, request.ActorUserId, request.ActorRole,
                UserRole.ExaminationOfficer, cancellationToken)) return Result.Failure(OfficialExamErrors.Forbidden);
        if (request.ShiftId == Guid.Empty) return Result.Failure("Mã ca thi không được để trống.");
        return await context.ExecuteShiftMutationAsync(request.ShiftId, true, async ct =>
        {
            var shift = await context.RealExamSessionShifts.FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);
            if (shift is null) return Result.Failure(OfficialExamErrors.ShiftNotFound);
            var conflict = await ShiftMutationGuard.Conflict(
                context,
                shift,
                deleting: true,
                ct,
                allowRevokeUnusedTickets: request.RevokeUnusedTickets,
                allowPastStartWhenUnopened: request.AllowPastStartIfUnopened);
            if (conflict is not null) return Result.Failure(conflict);

            var revokedTicketCount = 0;
            if (request.RevokeUnusedTickets)
            {
                var unusedTickets = await context.StudentExamTickets
                    .Where(t => t.ShiftId == shift.Id)
                    .ToListAsync(ct);
                revokedTicketCount = unusedTickets.Count;
                if (unusedTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(unusedTickets);
                }
            }

            if (revokedTicketCount > 0 || request.AllowPastStartIfUnopened)
            {
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId,
                    Action = revokedTicketCount > 0
                        ? "OFFICIAL_SHIFT_DELETED_WITH_UNUSED_TICKETS"
                        : "OFFICIAL_SHIFT_DELETED",
                    EntityName = "real_exam_session_shifts",
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(new
                    {
                        shift.SessionId,
                        shift.ShiftName,
                        shift.RoomLab,
                        shift.StartTime,
                        shift.EndTime,
                        RevokedTicketCount = revokedTicketCount
                    }),
                    CreatedAt = DateTime.UtcNow
                });
            }

            context.RealExamSessionShifts.Remove(shift);
            await context.SaveChangesAsync(ct);
            return Result.Success();
        }, cancellationToken);
    }
}
