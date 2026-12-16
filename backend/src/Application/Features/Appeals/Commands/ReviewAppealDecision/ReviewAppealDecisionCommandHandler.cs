using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Commands.ReviewAppealDecision;

public sealed class ReviewAppealDecisionCommandHandler : IRequestHandler<ReviewAppealDecisionCommand, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IPdfDigitalSigner? _pdfSigner;

    public ReviewAppealDecisionCommandHandler(
        IApplicationDbContext context,
        IPdfDigitalSigner? pdfSigner = null)
    {
        _context = context;
        _pdfSigner = pdfSigner;
    }

    public async Task<Result<AppealResponseDto>> Handle(ReviewAppealDecisionCommand request, CancellationToken cancellationToken)
    {
        var lockTarget = await _context.AppealRequests.AsNoTracking()
            .Where(appeal => appeal.Id == request.AppealId)
            .Select(appeal => new
            {
                appeal.TicketId,
                ShiftId = (Guid?)appeal.Ticket.ShiftId
            })
            .FirstOrDefaultAsync(cancellationToken);

        return await _context.ExecuteAppealShiftDecisionAsync(
            request.AppealId,
            lockTarget?.ShiftId,
            lockTarget?.TicketId,
            ct => HandleSerialized(request, ct),
            cancellationToken);
    }

    private async Task<Result<AppealResponseDto>> HandleSerialized(ReviewAppealDecisionCommand request, CancellationToken cancellationToken)
    {
        var reviewer = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ReviewerId && u.IsActive, cancellationToken);
        if (reviewer is null || reviewer.Role != UserRole.ExaminationOfficer)
        {
            return Result<AppealResponseDto>.Failure(AppealAuthorization.Forbidden);
        }

        var appeal = await _context.AppealRequests
            .Include(a => a.Session)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
            .Include(a => a.Student)
            .Include(a => a.AssignedToUser)
            .Include(a => a.ReviewedByUser)
            .FirstOrDefaultAsync(a => a.Id == request.AppealId, cancellationToken);

        if (appeal == null)
        {
            return Result<AppealResponseDto>.Failure("Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        if (appeal.Status is AppealStatus.Approved or AppealStatus.Rejected)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo này đã có quyết định xử lý trước đó.");
        }

        if (appeal.Status != AppealStatus.RegradedByLecturer)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo chưa được giảng viên độc lập chấm lại nên chưa thể ra quyết định.");
        }

        if (!string.Equals(request.Decision, AppealStatus.Approved, StringComparison.Ordinal) &&
            !string.Equals(request.Decision, AppealStatus.Rejected, StringComparison.Ordinal))
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Quyết định phúc khảo chỉ chấp nhận APPROVED hoặc REJECTED.");
        }

        if (request.Decision == AppealStatus.Approved && !appeal.ProposedScore.HasValue)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo chưa có điểm chấm lại hợp lệ.");
        }
        if (request.ProposedScore.HasValue && request.ProposedScore != appeal.ProposedScore)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Điểm quyết định phải đúng với điểm do giảng viên độc lập đề xuất.");
        }

        var normalizedNotes = (request.ReviewNotes ?? string.Empty).Trim();
        var effectiveProposedScore = appeal.ProposedScore;
        var previousStatus = appeal.Status;

        appeal.ReviewedBy = request.ReviewerId;
        appeal.Decision = request.Decision;
        appeal.DecisionNotes = normalizedNotes;
        appeal.ProposedScore = effectiveProposedScore;
        appeal.Status = request.Decision;
        appeal.ResolvedAt = DateTime.UtcNow;
        appeal.UpdatedAt = DateTime.UtcNow;

        if (request.Decision == AppealStatus.Approved && effectiveProposedScore.HasValue)
        {
            var applied = await AppealGradeApplicationHelper.ApplyApprovedAppealGradeAndRehashAsync(
                _context,
                appeal,
                effectiveProposedScore.Value,
                reviewer.Id,
                normalizedNotes,
                _pdfSigner,
                cancellationToken);
            if (!applied.IsSuccess)
            {
                return Result<AppealResponseDto>.Failure(applied.Error);
            }
        }

        var decisionLabel = string.Equals(appeal.Status, AppealStatus.Approved, StringComparison.Ordinal)
            ? "được chấp nhận"
            : "bị từ chối";
        AppealWorkflowEffects.AddTransitionAudit(_context, reviewer.Id, appeal, previousStatus, appeal.Status,
            normalizedNotes);
        await AppealWorkflowEffects.AddNotificationIfMissingAsync(_context, appeal.StudentId, appeal,
            "APPEAL_DECIDED", "Đơn phúc khảo đã có quyết định",
            $"Đơn phúc khảo của bạn đã {decisionLabel}.", cancellationToken);

        await _context.SaveChangesAsync(cancellationToken);

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context, [appeal.Ticket?.Shift?.Session ?? appeal.Session], cancellationToken);

        return Result<AppealResponseDto>.Success(AppealWorkflowEffects.ToAppealResponseDto(
            appeal,
            reviewedByName: reviewer.FullName,
            coursesById: coursesById,
            semestersById: semestersById));
    }
}
