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

public sealed class RegradeAppealCommandHandler(
    IApplicationDbContext context,
    IPdfDigitalSigner? pdfSigner = null)
    : IRequestHandler<RegradeAppealCommand, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context = context;
    private readonly IPdfDigitalSigner? _pdfSigner = pdfSigner;

    public async Task<Result<AppealResponseDto>> Handle(
        RegradeAppealCommand request,
        CancellationToken cancellationToken)
    {
        var lockTarget = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.Id == request.AppealId)
            .Select(a => new
            {
                a.TicketId,
                ShiftId = (Guid?)a.Ticket.ShiftId
            })
            .FirstOrDefaultAsync(cancellationToken);

        return await _context.ExecuteAppealShiftDecisionAsync(
            request.AppealId,
            lockTarget?.ShiftId,
            lockTarget?.TicketId,
            ct => HandleSerialized(request, ct),
            cancellationToken);
    }

    private async Task<Result<AppealResponseDto>> HandleSerialized(
        RegradeAppealCommand request,
        CancellationToken cancellationToken)
    {
        var lecturer = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.LecturerId, cancellationToken);
        if (lecturer is null || !lecturer.IsActive || lecturer.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<AppealResponseDto>.Failure("FORBIDDEN: Chỉ giảng viên đang hoạt động mới được gửi kết quả chấm lại.");
        }

        if (request.NewScore < 0m || request.NewScore > 10m)
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Điểm chấm lại phải nằm trong khoảng từ 0 đến 10.");
        }

        if (string.IsNullOrWhiteSpace(request.ReviewNotes) || request.ReviewNotes.Trim().Length < 10)
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Vui lòng nhập nhận xét chuyên môn khi chấm lại phúc khảo (tối thiểu 10 ký tự).");
        }

        var appeal = await _context.AppealRequests
            .Include(a => a.Session)
            .Include(a => a.Ticket).ThenInclude(t => t.Shift).ThenInclude(s => s.Session)
            .Include(a => a.Ticket).ThenInclude(t => t.LecturerAudit)
            .Include(a => a.Student)
            .Include(a => a.AssignedToUser)
            .FirstOrDefaultAsync(a => a.Id == request.AppealId, cancellationToken);
        if (appeal is null)
        {
            return Result<AppealResponseDto>.Failure("NOT_FOUND: Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        if (appeal.Status != AppealStatus.AssignedToLecturer)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo chưa được phân công hoặc đã xử lý xong.");
        }

        if (appeal.AssignedTo != request.LecturerId)
        {
            return Result<AppealResponseDto>.Failure("FORBIDDEN: Giảng viên hiện tại không phải người được phân công chấm lại đơn này.");
        }

        // Phòng thủ chiều sâu chống xung đột lợi ích (Conflict-of-Interest):
        // Giảng viên chấm lại phúc khảo tuyệt đối không được trùng Giám khảo ca thi hoặc Giảng viên hậu kiểm ban đầu.
        if ((appeal.Ticket?.Shift?.ExaminerUserId.HasValue == true &&
             appeal.Ticket.Shift.ExaminerUserId.Value == lecturer.Id) ||
            (appeal.Ticket?.LecturerAudit != null &&
             appeal.Ticket.LecturerAudit.LecturerId == lecturer.Id))
        {
            return Result<AppealResponseDto>.Failure(
                "FORBIDDEN: Giảng viên chấm lại phúc khảo không được trùng với Giám khảo hoặc Giảng viên hậu kiểm ban đầu của bài thi này.");
        }

        // Luồng 3 bước chốt điểm trực tiếp bởi Giảng viên độc lập:
        // ASSIGNED_TO_LECTURER -> APPROVED, cập nhật điểm bài nộp + LecturerAudit + CertificateHash
        // dưới kiểm soát chặt của OneWayLockInterceptor.
        var scoped = appeal.SubmissionId.HasValue || appeal.TargetQuestionId.HasValue;
        var hasAssignedPaperQuestions = !scoped
            && appeal.Ticket?.SessionSetId != null
            && await _context.StudentExamTickets
                .AsNoTracking()
                .Where(t => t.Id == appeal.TicketId && t.SessionSetId.HasValue)
                .SelectMany(t => t.SessionSet!.ExamSet.ExamSetQuestions)
                .AnyAsync(cancellationToken);

        if (scoped)
        {
            if (request.AnswerScores != null)
            {
                return Result<AppealResponseDto>.Failure("VALIDATION: Hãy nhập điểm từng câu hoặc ý đúng phạm vi phúc khảo.");
            }
        }
        else if (hasAssignedPaperQuestions)
        {
            if (request.AnswerScores == null || request.NewScore != 0m)
            {
                return Result<AppealResponseDto>.Failure("VALIDATION: Hãy nhập điểm từng câu hoặc ý đúng phạm vi phúc khảo.");
            }
        }
        else if (request.AnswerScores != null)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Chưa có đề thi để xác định từng câu hoặc ý.");
        }

        var previousStatus = appeal.Status;
        var normalizedScore = Math.Round(request.NewScore, 2, MidpointRounding.AwayFromZero);
        var normalizedNotes = request.ReviewNotes.Trim();
        var nowUtc = DateTime.UtcNow;

        if (scoped || request.AnswerScores == null) appeal.ProposedScore = normalizedScore;

        var applied = await AppealGradeApplicationHelper.ApplyApprovedAppealGradeAndRehashAsync(
            _context,
            appeal,
            normalizedScore,
            lecturer.Id,
            normalizedNotes,
            _pdfSigner,
            cancellationToken, request.AnswerScores);
        if (!applied.IsSuccess)
        {
            return Result<AppealResponseDto>.Failure(applied.Error);
        }

        appeal.ReviewNotes = normalizedNotes;
        appeal.Decision = AppealStatus.Approved;
        appeal.ReviewedBy = lecturer.Id;
        appeal.Status = AppealStatus.Approved;
        appeal.ResolvedAt = nowUtc;
        appeal.UpdatedAt = nowUtc;

        AppealWorkflowEffects.AddTransitionAudit(_context, lecturer.Id, appeal, previousStatus, appeal.Status, normalizedNotes);

        normalizedScore = appeal.ProposedScore!.Value;
        var isScoreUnchanged = appeal.OriginalScore.HasValue
            && Math.Abs(normalizedScore - appeal.OriginalScore.Value) < 0.005m;
        var studentNotificationMessage = isScoreUnchanged
            ? $"Giảng viên độc lập đã hoàn tất chấm lại phúc khảo: Giữ nguyên điểm ({normalizedScore:0.##}/10)."
            : $"Giảng viên độc lập đã hoàn tất chấm lại và cập nhật điểm phúc khảo ({normalizedScore:0.##}/10).";
        var officerNotificationMessage = isScoreUnchanged
            ? $"Giảng viên {lecturer.FullName} đã hoàn tất chấm lại phúc khảo: Giữ nguyên điểm ({normalizedScore:0.##}/10)."
            : $"Giảng viên {lecturer.FullName} đã chấm lại và chốt điểm phúc khảo ({normalizedScore:0.##}/10).";

        await AppealWorkflowEffects.AddNotificationIfMissingAsync(_context, appeal.StudentId, appeal,
            "APPEAL_DECIDED", "Đơn phúc khảo đã có kết quả",
            studentNotificationMessage,
            cancellationToken);

        var officerIds = await _context.Users.AsNoTracking()
            .Where(u => u.IsActive && u.Role == UserRole.ExaminationOfficer)
            .Select(u => u.Id)
            .ToListAsync(cancellationToken);
        if (officerIds.Count > 0)
        {
            var existingOfficerNotifUserIds = await _context.Notifications.AsNoTracking()
                .Where(n => officerIds.Contains(n.UserId)
                    && n.Type == "APPEAL_REGRADED"
                    && (n.RelatedEntityName == AppealWorkflowEffects.AppealRelatedEntityName || n.RelatedEntityName == nameof(Domain.Entities.AppealRequest))
                    && n.RelatedEntityId == appeal.Id)
                .Select(n => n.UserId)
                .ToListAsync(cancellationToken);
            var alreadyNotifiedOfficers = existingOfficerNotifUserIds.ToHashSet();

            foreach (var officerId in officerIds)
            {
                if (alreadyNotifiedOfficers.Add(officerId))
                {
                    _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                        officerId,
                        appeal,
                        "APPEAL_REGRADED",
                        "Đơn phúc khảo đã hoàn tất chấm lại",
                        officerNotificationMessage));
                }
            }
        }

        await _context.SaveChangesAsync(cancellationToken);

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context, [appeal.Ticket?.Shift?.Session ?? appeal.Session], cancellationToken);

        return Result<AppealResponseDto>.Success(AppealWorkflowEffects.ToAppealResponseDto(
            appeal,
            assignedToName: lecturer.FullName,
            reviewedByName: lecturer.FullName,
            coursesById: coursesById,
            semestersById: semestersById));
    }
}
