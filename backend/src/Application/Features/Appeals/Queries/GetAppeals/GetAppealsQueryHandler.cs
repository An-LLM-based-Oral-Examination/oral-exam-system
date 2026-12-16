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
using OralExamination.Application.Features.OfficialExams.Common;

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
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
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
                ownedCourseIds.Contains(appeal.Ticket.Shift.Session.CourseId)),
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

        if (request.StudentId.HasValue)
        {
            query = query.Where(a => a.StudentId == request.StudentId.Value);
        }

        if (request.AssignedTo.HasValue)
        {
            query = query.Where(a => a.AssignedTo == request.AssignedTo.Value);
        }

        if (actor.Role == UserRole.Lecturer)
        {
            query = query.AsSplitQuery()
                .Include(a => a.Ticket).ThenInclude(t => t.LecturerAudit)
                .Include(a => a.Ticket).ThenInclude(t => t.Submissions).ThenInclude(s => s.GradingJob);
        }

        var appeals = await query
            .OrderByDescending(a => a.CreatedAt)
            .ToListAsync(cancellationToken);

        var dtos = appeals.Select(a => new AppealResponseDto
        {
            Id = a.Id,
            TicketId = a.TicketId,
            StudentId = a.StudentId,
            StudentCode = a.Student?.StudentCode ?? string.Empty,
            StudentName = a.Student?.FullName ?? string.Empty,
            SessionId = a.SessionId,
            SessionTitle = a.Ticket?.Shift?.Session?.Title ?? string.Empty,
            SubmissionId = a.SubmissionId,
            TargetQuestionId = a.TargetQuestionId,
            TargetItemId = a.TargetItemId,
            PaperStatus = actor.Role != UserRole.Lecturer || a.Ticket == null ? null
                : OfficialExamTicketScoreHelper.IsAbsent(a.Ticket) ? "ABSENT"
                : OfficialExamTicketScoreHelper.HasNoAnswers(a.Ticket) ? "NO_ANSWERS" : null,
            Reason = a.Reason,
            Status = a.Status,
            AssignedTo = a.AssignedTo,
            AssignedToName = a.AssignedToUser?.FullName,
            ReviewedBy = a.ReviewedBy,
            ReviewedByName = a.ReviewedByUser?.FullName,
            Decision = a.Decision,
            OriginalScore = a.OriginalScore,
            ProposedScore = a.ProposedScore,
            ReviewNotes = a.ReviewNotes,
            DecisionNotes = a.DecisionNotes,
            CreatedAt = a.CreatedAt,
            UpdatedAt = a.UpdatedAt,
            ResolvedAt = a.ResolvedAt
        }).ToList();

        return Result<List<AppealResponseDto>>.Success(dtos);
    }
}
