using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Queries.GetAppealById;

public sealed class GetAppealByIdQueryHandler : IRequestHandler<GetAppealByIdQuery, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public GetAppealByIdQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<AppealResponseDto>> Handle(GetAppealByIdQuery request, CancellationToken cancellationToken)
    {
        var actor = await AppealAuthorization.ActiveClaimedActorAsync(
            _context, request.RequesterId, request.RequesterRole, cancellationToken);
        if (actor is null || !AppealAuthorization.IsReadRole(actor.Role))
        {
            return Result<AppealResponseDto>.Failure(AppealAuthorization.Forbidden);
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

        if (actor.Role is UserRole.Lecturer or UserRole.DepartmentHead)
        {
            query = query.AsSplitQuery()
                .Include(a => a.Ticket).ThenInclude(t => t.Submissions).ThenInclude(s => s.GradingJob);
        }

        var appeal = await query.FirstOrDefaultAsync(a => a.Id == request.Id, cancellationToken);

        if (appeal == null)
        {
            return Result<AppealResponseDto>.Failure("Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        var canView = actor.Role switch
        {
            UserRole.Student => appeal.StudentId == actor.Id,
            UserRole.Lecturer => appeal.AssignedTo == actor.Id,
            UserRole.DepartmentHead => await AppealAuthorization.OwnsSessionCourseAsync(
                    _context, appeal.SessionId, actor.Id, cancellationToken)
                || appeal.AssignedTo == actor.Id,
            UserRole.ExaminationOfficer => true,
            _ => false
        };
        if (!canView)
        {
            return Result<AppealResponseDto>.Failure(AppealAuthorization.Forbidden);
        }

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context, [appeal.Ticket?.Shift?.Session ?? appeal.Session], cancellationToken);

        return Result<AppealResponseDto>.Success(AppealWorkflowEffects.ToAppealResponseDto(
            appeal,
            coursesById: coursesById,
            semestersById: semestersById,
            includeInitialExaminerIds: actor.Role == UserRole.ExaminationOfficer,
            includePaperStatus: actor.Role is UserRole.Lecturer or UserRole.DepartmentHead));
    }
}
