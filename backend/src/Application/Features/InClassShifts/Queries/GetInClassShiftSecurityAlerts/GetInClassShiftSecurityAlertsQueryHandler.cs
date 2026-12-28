using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSecurityAlerts;

public sealed class GetInClassShiftSecurityAlertsQueryHandler(
    IApplicationDbContext context,
    IInClassShiftSecurityMonitor? securityMonitor = null)
    : IRequestHandler<GetInClassShiftSecurityAlertsQuery, Result<IReadOnlyList<InClassSecurityAlertDto>>>
{
    public async Task<Result<IReadOnlyList<InClassSecurityAlertDto>>> Handle(
        GetInClassShiftSecurityAlertsQuery request,
        CancellationToken cancellationToken)
    {
        var shift = await context.InClassExamShifts
            .AsNoTracking()
            .Include(s => s.Class)
                .ThenInclude(c => c.Course)
                    .ThenInclude(c => c.AcademicProgram)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<IReadOnlyList<InClassSecurityAlertDto>>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive)
        {
            return Result<IReadOnlyList<InClassSecurityAlertDto>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        if (actor.Role == UserRole.Lecturer)
        {
            if (shift.Class.LecturerId != actor.Id)
            {
                return Result<IReadOnlyList<InClassSecurityAlertDto>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }
        else if (actor.Role == UserRole.DepartmentHead)
        {
            if (!AcademicCourseOwnership.IsOwnedBy(shift.Class.Course, actor.Id))
            {
                return Result<IReadOnlyList<InClassSecurityAlertDto>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }
        else
        {
            return Result<IReadOnlyList<InClassSecurityAlertDto>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        if (securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, shift.Id, cancellationToken);
        }

        var alerts = securityMonitor?.GetAlerts(shift.Id) ?? Array.Empty<InClassSecurityAlertDto>();
        return Result<IReadOnlyList<InClassSecurityAlertDto>>.Success(alerts);
    }
}
