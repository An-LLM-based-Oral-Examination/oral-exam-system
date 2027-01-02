using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Queries.GetAppeals;

public sealed class GetAppealsQueryHandler : IRequestHandler<GetAppealsQuery, Result<List<AppealResponseDto>>>
{
    private readonly IApplicationDbContext _context;

    public GetAppealsQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<AppealResponseDto>>> Handle(GetAppealsQuery request, CancellationToken cancellationToken)
    {
        var actor = await AppealAuthorization.ActiveClaimedActorAsync(
            _context, request.RequesterId, request.RequesterRole, cancellationToken);
        if (actor is null || !AppealAuthorization.IsReadRole(actor.Role))
        {
            return Result<List<AppealResponseDto>>.Failure(AppealAuthorization.Forbidden);
        }

        var query = _context.AppealRequests
            .AsNoTracking()
            .Include(a => a.Session)
                .ThenInclude(s => s!.Course)
                    .ThenInclude(c => c.AcademicProgram)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
                        .ThenInclude(sess => sess!.Course)
                            .ThenInclude(c => c.AcademicProgram)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.LecturerAudit)
            .Include(a => a.Student)
            .Include(a => a.AssignedToUser)
            .Include(a => a.ReviewedByUser)
            .AsQueryable();

        var ownedCourseIds = _context.Courses.AsNoTracking()
            .Where(course =>
                (course.AcademicProgram != null && course.AcademicProgram.DepartmentHeadUserId == actor.Id)
                || ((course.AcademicProgram == null
                        || course.AcademicProgram.DepartmentHeadUserId == null
                        || course.AcademicProgram.DepartmentHeadUserId == Guid.Empty)
                    && course.DepartmentHeadUserId == actor.Id))
            .Select(course => course.Id);

        query = actor.Role switch
        {
            UserRole.Student => query.Where(appeal => appeal.StudentId == actor.Id),
            UserRole.Lecturer => query.Where(appeal => appeal.AssignedTo == actor.Id),
            UserRole.DepartmentHead => query.Where(appeal =>
                (appeal.Ticket != null && appeal.Ticket.Shift != null && appeal.Ticket.Shift.Session != null
                    && ownedCourseIds.Contains(appeal.Ticket.Shift.Session.CourseId))
                || (appeal.Session != null && ownedCourseIds.Contains(appeal.Session.CourseId))
                || appeal.AssignedTo == actor.Id),
            UserRole.ExaminationOfficer => query,
            _ => query.Where(_ => false)
        };

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            query = query.Where(a => a.Status == request.Status.Trim());
        }

        if (request.SessionId.HasValue)
        {
            query = query.Where(a => a.SessionId == request.SessionId.Value);
        }

        if (request.CourseId.HasValue && request.CourseId.Value != Guid.Empty)
        {
            var cid = request.CourseId.Value;
            query = query.Where(a =>
                (a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null && a.Ticket.Shift.Session.CourseId == cid)
                || (a.Session != null && a.Session.CourseId == cid));
        }

        if (request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty)
        {
            var semId = request.SemesterId.Value;
            query = query.Where(a =>
                (a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null &&
                    (a.Ticket.Shift.Session.SemesterId == semId
                     || (a.Ticket.Shift.Session.SemesterId == Guid.Empty
                         && a.Ticket.Shift.Session.Course != null
                         && a.Ticket.Shift.Session.Course.SemesterId == semId)))
                || (a.Session != null &&
                    (a.Session.SemesterId == semId
                     || (a.Session.SemesterId == Guid.Empty
                         && a.Session.Course != null
                         && a.Session.Course.SemesterId == semId))));
        }

        if (request.StudentId.HasValue)
        {
            query = query.Where(a => a.StudentId == request.StudentId.Value);
        }

        if (request.AssignedTo.HasValue)
        {
            query = query.Where(a => a.AssignedTo == request.AssignedTo.Value);
        }

        if (actor.Role is UserRole.Lecturer or UserRole.DepartmentHead)
        {
            query = query.AsSplitQuery()
                .Include(a => a.Ticket).ThenInclude(t => t.Submissions).ThenInclude(s => s.GradingJob);
        }

        var appeals = await query
            .OrderByDescending(a => a.CreatedAt)
            .ToListAsync(cancellationToken);

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context,
            appeals.Select(a => a.Ticket?.Shift?.Session ?? a.Session),
            cancellationToken);

        var includeInitialExaminerIds = actor.Role == UserRole.ExaminationOfficer;
        var dtos = appeals.Select(a => AppealWorkflowEffects.ToAppealResponseDto(
            a,
            coursesById: coursesById,
            semestersById: semestersById,
            includeInitialExaminerIds: includeInitialExaminerIds,
            includePaperStatus: actor.Role is UserRole.Lecturer or UserRole.DepartmentHead)).ToList();

        return Result<List<AppealResponseDto>>.Success(dtos);
    }
}
