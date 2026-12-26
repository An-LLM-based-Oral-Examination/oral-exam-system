using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;

public sealed record GetOfficialExamBusySchedulesQuery(
    Guid ActorUserId,
    string? ActorRole = null,
    Guid? SemesterId = null,
    Guid? ExcludeSessionId = null) : IRequest<Result<List<BusyScheduleShiftDto>>>;

public sealed class GetOfficialExamBusySchedulesQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetOfficialExamBusySchedulesQuery, Result<List<BusyScheduleShiftDto>>>
{
    public async Task<Result<List<BusyScheduleShiftDto>>> Handle(
        GetOfficialExamBusySchedulesQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorRole is not null
            && !string.Equals(request.ActorRole, UserRole.ExaminationOfficer, StringComparison.Ordinal))
        {
            return Result<List<BusyScheduleShiftDto>>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<List<BusyScheduleShiftDto>>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var semesterFilter = request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty
            ? request.SemesterId.Value
            : (Guid?)null;
        var excludeSessionFilter = request.ExcludeSessionId.HasValue && request.ExcludeSessionId.Value != Guid.Empty
            ? request.ExcludeSessionId.Value
            : (Guid?)null;

        var shiftsQuery =
            from shift in context.RealExamSessionShifts.AsNoTracking()
            join session in context.OfficialExamSessions.AsNoTracking() on shift.SessionId equals session.Id
            join course in context.Courses.AsNoTracking() on session.CourseId equals course.Id
            where shift.Status.ToLower() != ExamShiftWindow.Cancelled
            select new
            {
                shift.Id,
                shift.SessionId,
                session.SemesterId,
                CourseSemesterId = course.SemesterId,
                session.CourseId,
                CourseCode = course.Code,
                shift.ShiftName,
                shift.RoomLab,
                shift.StartTime,
                shift.EndTime,
                shift.Status,
                shift.ProctorUserId,
                shift.ExaminerUserId
            };

        if (semesterFilter.HasValue)
        {
            var targetSemesterId = semesterFilter.Value;
            shiftsQuery = shiftsQuery.Where(item =>
                item.SemesterId == targetSemesterId
                || (item.SemesterId == Guid.Empty && item.CourseSemesterId == targetSemesterId));
        }

        if (excludeSessionFilter.HasValue)
        {
            var excludedId = excludeSessionFilter.Value;
            shiftsQuery = shiftsQuery.Where(item => item.SessionId != excludedId);
        }

        var rawItems = await shiftsQuery
            .OrderBy(item => item.StartTime)
            .ThenBy(item => item.EndTime)
            .ThenBy(item => item.RoomLab)
            .ThenBy(item => item.Id)
            .ToListAsync(cancellationToken);

        var nonCompletedIds = rawItems
            .Where(item => !string.Equals(item.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase))
            .Select(item => item.Id)
            .ToArray();

        var maxCompensatedByShiftId = nonCompletedIds.Length == 0
            ? new Dictionary<Guid, DateTime>()
            : (await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => nonCompletedIds.Contains(t.ShiftId) && t.CompensatedSeconds > 0 && t.ExamDeadlineUtc != null)
                .GroupBy(t => t.ShiftId)
                .Select(g => new { ShiftId = g.Key, MaxDeadline = g.Max(x => x.ExamDeadlineUtc!.Value) })
                .ToListAsync(cancellationToken))
                .ToDictionary(x => x.ShiftId, x => OfficialExamSchedulingHelper.NormalizeUtc(x.MaxDeadline));

        var items = rawItems
            .Select(item =>
            {
                var effectiveEndTime = OfficialExamSchedulingHelper.NormalizeUtc(item.EndTime);
                if (maxCompensatedByShiftId.TryGetValue(item.Id, out var maxDeadline) && maxDeadline > effectiveEndTime)
                {
                    var occupiedWithGrace = maxDeadline + ExamShiftWindow.SubmissionGracePeriod;
                    if (occupiedWithGrace > effectiveEndTime)
                    {
                        effectiveEndTime = occupiedWithGrace;
                    }
                }

                return new BusyScheduleShiftDto(
                    item.Id,
                    item.SessionId,
                    item.CourseId,
                    item.CourseCode,
                    item.ShiftName,
                    item.RoomLab,
                    item.StartTime,
                    effectiveEndTime,
                    item.ProctorUserId,
                    item.ExaminerUserId);
            })
            .ToList();

        return Result<List<BusyScheduleShiftDto>>.Success(items);
    }
}
