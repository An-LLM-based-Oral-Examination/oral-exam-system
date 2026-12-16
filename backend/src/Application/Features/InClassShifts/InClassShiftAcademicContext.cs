using System;
using System.Diagnostics.CodeAnalysis;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.InClassShifts;

internal static class InClassShiftAcademicContext
{
    public static bool IsOperational([NotNullWhen(true)] Class? classEntity) =>
        classEntity is { IsActive: true } &&
        classEntity.Course is { IsActive: true } &&
        (classEntity.Semester is null || classEntity.Semester.IsActive) &&
        (classEntity.CourseOffering is null || classEntity.CourseOffering.IsEnabled);

    public static async Task<bool> IsOperationalAsync(
        IApplicationDbContext context,
        [NotNullWhen(true)] Class? classEntity,
        CancellationToken cancellationToken)
    {
        if (classEntity is not { IsActive: true } ||
            classEntity.Course is not { IsActive: true } ||
            classEntity.CourseOffering is { IsEnabled: false })
        {
            return false;
        }

        if (classEntity.Semester is not null)
        {
            return classEntity.Semester.IsActive;
        }

        if (classEntity.SemesterId == Guid.Empty)
        {
            return true;
        }

        return !await context.Semesters
            .AsNoTracking()
            .AnyAsync(s => s.Id == classEntity.SemesterId && !s.IsActive, cancellationToken);
    }
}
