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

namespace OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;

public sealed class RegradeAppealCommandHandler(IApplicationDbContext context)
    : IRequestHandler<RegradeAppealCommand, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context = context;

    public async Task<Result<AppealResponseDto>> Handle(
        RegradeAppealCommand request,
        CancellationToken cancellationToken) =>
        await _context.ExecuteAppealTransitionAsync(request.AppealId,
            ct => HandleSerialized(request, ct), cancellationToken);

    private async Task<Result<AppealResponseDto>> HandleSerialized(
        RegradeAppealCommand request,
        CancellationToken cancellationToken)
    {
        var lecturer = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.LecturerId, cancellationToken);
        if (lecturer is null || !lecturer.IsActive || lecturer.Role != UserRole.Lecturer)
        {
            return Result<AppealResponseDto>.Failure("FORBIDDEN: Chỉ giảng viên đang hoạt động mới được gửi kết quả chấm lại.");
        }

        var appeal = await _context.AppealRequests
            .Include(a => a.Ticket).ThenInclude(t => t.Shift).ThenInclude(s => s.Session)
            .Include(a => a.Student)
            .FirstOrDefaultAsync(a => a.Id == request.AppealId, cancellationToken);
        if (appeal is null)
        {
            return Result<AppealResponseDto>.Failure("Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        if (appeal.Status != AppealStatus.AssignedToLecturer)
        {
            return Result<AppealResponseDto>.Failure("Đơn phúc khảo chưa được phân công hoặc đã xử lý xong.");
        }

        if (appeal.AssignedTo != request.LecturerId)
        {
            return Result<AppealResponseDto>.Failure("Giảng viên hiện tại không phải người được phân công chấm lại đơn này.");
        }

        // Quy định R2: Giảng viên chấm lại chỉ nhập ProposedScore và ReviewNotes.
        // TUYỆT ĐỐI KHÔNG tự ý set Approved và KHÔNG tự ý ghi đè LecturerAudit.AuditedScore.
        var previousStatus = appeal.Status;
        appeal.ProposedScore = Math.Round(request.NewScore, 2, MidpointRounding.AwayFromZero);
        appeal.ReviewNotes = request.ReviewNotes.Trim();
        appeal.Status = AppealStatus.RegradedByLecturer;
        appeal.UpdatedAt = DateTime.UtcNow;

        AppealWorkflowEffects.AddTransitionAudit(_context, lecturer.Id, appeal, previousStatus, appeal.Status);
        var officerIds = await _context.Users.AsNoTracking()
            .Where(u => u.IsActive && u.Role == UserRole.ExaminationOfficer)
            .Select(u => u.Id)
            .ToListAsync(cancellationToken);
        foreach (var officerId in officerIds)
        {
            await AppealWorkflowEffects.AddNotificationIfMissingAsync(_context, officerId, appeal,
                "APPEAL_REGRADED", "Đơn phúc khảo đã chấm lại",
                "Giảng viên độc lập đã gửi điểm chấm lại; đơn đang chờ quyết định cuối.", cancellationToken);
        }

        await _context.SaveChangesAsync(cancellationToken);

        return Result<AppealResponseDto>.Success(new AppealResponseDto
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
            AssignedTo = lecturer.Id,
            AssignedToName = lecturer.FullName,
            ReviewedBy = appeal.ReviewedBy,
            Decision = appeal.Decision,
            OriginalScore = appeal.OriginalScore,
            ProposedScore = appeal.ProposedScore,
            ReviewNotes = appeal.ReviewNotes,
            DecisionNotes = appeal.DecisionNotes,
            CreatedAt = appeal.CreatedAt,
            UpdatedAt = appeal.UpdatedAt,
            ResolvedAt = appeal.ResolvedAt
        });
    }
}
