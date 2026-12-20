using System;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.ActivateInClassShift;

public sealed class ActivateInClassShiftCommandHandler(
    IApplicationDbContext context)
    : IRequestHandler<ActivateInClassShiftCommand, Result<ActivateInClassShiftResponse>>
{
    public Task<Result<ActivateInClassShiftResponse>> Handle(
        ActivateInClassShiftCommand request, CancellationToken cancellationToken) =>
        context.ExecuteShiftMutationAsync(request.ShiftId, false,
            ct => HandleLockedAsync(request, ct), cancellationToken);

    private async Task<Result<ActivateInClassShiftResponse>> HandleLockedAsync(
        ActivateInClassShiftCommand request,
        CancellationToken cancellationToken)
    {
        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
        {
            return Result<ActivateInClassShiftResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        var shift = await context.InClassExamShifts
            .Include(s => s.Class)
                .ThenInclude(c => c.Course)
            .Include(s => s.Class)
                .ThenInclude(c => c.CourseOffering)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<ActivateInClassShiftResponse>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        if (!await InClassShiftAcademicContext.IsOperationalAsync(context, shift.Class, cancellationToken))
        {
            return Result<ActivateInClassShiftResponse>.Failure(InClassShiftErrors.ClassNotFound);
        }

        if (actor.Role == UserRole.Lecturer)
        {
            bool isAssigned = shift.Class.LecturerId == actor.Id;

            if (!isAssigned)
            {
                return Result<ActivateInClassShiftResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }

        if (shift.Status == "IN_PROGRESS")
        {
            return Result<ActivateInClassShiftResponse>.Success(
                new ActivateInClassShiftResponse(shift.Id, shift.ShiftName, shift.Status));
        }

        var utcNow = DateTime.UtcNow;
        if (shift.IsLocked || shift.Status is "FINALIZED" or "CLOSED" or "ENDED" || shift.EndTime <= utcNow)
        {
            return Result<ActivateInClassShiftResponse>.Failure(InClassShiftErrors.ShiftNotActivatable);
        }

        shift.Status = "IN_PROGRESS";
        shift.UpdatedAt = utcNow;
        await context.SaveChangesAsync(cancellationToken);

        return Result<ActivateInClassShiftResponse>.Success(
            new ActivateInClassShiftResponse(shift.Id, shift.ShiftName, shift.Status));
    }
}
