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

        var appeal = await _context.AppealRequests
            .AsNoTracking()
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
            .Include(a => a.Student)
            .Include(a => a.AssignedToUser)
            .Include(a => a.ReviewedByUser)
            .FirstOrDefaultAsync(a => a.Id == request.Id, cancellationToken);

        if (appeal == null)
        {
            return Result<AppealResponseDto>.Failure("Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        var canView = actor.Role switch
        {
            UserRole.Student => appeal.StudentId == actor.Id,
            UserRole.Lecturer => appeal.AssignedTo == actor.Id,
            UserRole.DepartmentHead => await AppealAuthorization.OwnsSessionCourseAsync(
                _context, appeal.SessionId, actor.Id, cancellationToken),
            UserRole.ExaminationOfficer => true,
            _ => false
        };
        if (!canView)
        {
            return Result<AppealResponseDto>.Failure(AppealAuthorization.Forbidden);
        }

        var dto = new AppealResponseDto
        {
            Id = appeal.Id,
            TicketId = appeal.TicketId,
            StudentId = appeal.StudentId,
            StudentCode = appeal.Student?.StudentCode ?? string.Empty,
            StudentName = appeal.Student?.FullName ?? string.Empty,
            SessionId = appeal.SessionId,
            SessionTitle = appeal.Ticket?.Shift?.Session?.Title ?? string.Empty,
            SubmissionId = appeal.SubmissionId,
            TargetQuestionId = appeal.TargetQuestionId,
            TargetItemId = appeal.TargetItemId,
            Reason = appeal.Reason,
            Status = appeal.Status,
            AssignedTo = appeal.AssignedTo,
            AssignedToName = appeal.AssignedToUser?.FullName,
            ReviewedBy = appeal.ReviewedBy,
            ReviewedByName = appeal.ReviewedByUser?.FullName,
            Decision = appeal.Decision,
            OriginalScore = appeal.OriginalScore,
            ProposedScore = appeal.ProposedScore,
            ReviewNotes = appeal.ReviewNotes,
            DecisionNotes = appeal.DecisionNotes,
            CreatedAt = appeal.CreatedAt,
            UpdatedAt = appeal.UpdatedAt,
            ResolvedAt = appeal.ResolvedAt
        };

        return Result<AppealResponseDto>.Success(dto);
    }
}
