using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Commands.CreateAppeal;

public sealed class CreateAppealCommandHandler : IRequestHandler<CreateAppealCommand, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly AppealWindowOptions _window;
    private readonly TimeProvider _clock;

    public CreateAppealCommandHandler(IApplicationDbContext context, AppealWindowOptions? window = null, TimeProvider? clock = null)
    {
        _context = context;
        _window = window ?? new AppealWindowOptions();
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<AppealResponseDto>> Handle(CreateAppealCommand request, CancellationToken cancellationToken)
        => await _context.ExecuteTicketDecisionAsync(request.TicketId, ct => HandleLocked(request, ct), cancellationToken);

    private async Task<Result<AppealResponseDto>> HandleLocked(CreateAppealCommand request, CancellationToken cancellationToken)
    {
        var ticket = await _context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.Shift)
                .ThenInclude(s => s.Session)
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .Include(t => t.Submissions).ThenInclude(s => s.GradingJob)
            .Include(t => t.LecturerAudit)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket == null)
        {
            return Result<AppealResponseDto>.Failure("NOT_FOUND: Vé thi không tồn tại trong hệ thống.");
        }

        if (ticket.StudentId != request.StudentId)
        {
            return Result<AppealResponseDto>.Failure("FORBIDDEN: Sinh viên không sở hữu vé thi này.");
        }

        // Bắt buộc kiểm tra trạng thái công bố điểm & điều kiện phúc khảo (bao gồm [ABSENT]/[SUSPENDED],
        // xác nhận điểm và hạn 72 giờ) TRƯỚC khi kiểm tra SubmissionId để không làm lộ dữ liệu trước khi công bố.
        if (!AppealWindowPolicy.IsPublished(ticket))
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Chỉ được phép nộp đơn phúc khảo sau khi điểm thi đã được công bố chính thức.");
        }

        var restriction = AppealWindowPolicy.Restriction(ticket, _clock.GetUtcNow().UtcDateTime, _window.Hours);
        if (restriction != null)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: " + restriction);
        }

        var scoped = request.SubmissionId.HasValue || request.TargetQuestionId.HasValue;
        if ((request.TargetItemId.HasValue && !request.TargetQuestionId.HasValue)
            || (request.TargetQuestionId.HasValue && request.SubmissionId.HasValue))
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Phạm vi phúc khảo không hợp lệ.");
        }

        if (scoped && AppealWindowPolicy.WholeTicketOnly(ticket))
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Vé thi này chỉ được phúc khảo toàn bài.");
        }

        if (request.TargetQuestionId is Guid questionId)
        {
            var question = ticket.SessionSet?.ExamSet?.ExamSetQuestions
                .FirstOrDefault(q => q.ExamQuestionId == questionId)?.ExamQuestion;
            if (question is null || (request.TargetItemId is Guid itemId
                    ? !question.Items.Any(i => i.Id == itemId)
                    : question.Items.Count > 0))
            {
                return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Câu hoặc ý không thuộc đề đã giao.");
            }

            if (ticket.Submissions.Any(s => s.ExamQuestionId == questionId && s.QuestionItemId == request.TargetItemId
                && !s.IsFollowUp && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
            {
                return Result<AppealResponseDto>.Failure("CONFLICT: Câu này đã có bản nộp. Vui lòng tải lại kết quả.");
            }
        }

        ExamQuestionSubmission? targetSubmission = null;
        if (request.SubmissionId.HasValue)
        {
            targetSubmission = ticket.Submissions.FirstOrDefault(s =>
                s.Id == request.SubmissionId.Value
                && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase));
            if (targetSubmission is null)
            {
                return Result<AppealResponseDto>.Failure("NOT_FOUND: Bản nộp câu hỏi không tồn tại hoặc không thuộc vé thi này.");
            }

            if (targetSubmission.IsFollowUp)
            {
                return Result<AppealResponseDto>.Failure(
                    "UNPROCESSABLE: Không thể gửi đơn phúc khảo trực tiếp cho lượt câu hỏi phụ (follow-up); vui lòng chọn bài nộp câu hỏi chính tương ứng.");
            }
        }

        var existingTicketAppeals = await _context.AppealRequests
            .AsNoTracking()
            .Where(a => a.TicketId == request.TicketId)
            .Select(a => new { a.SubmissionId, a.TargetQuestionId, a.TargetItemId, a.Status })
            .ToListAsync(cancellationToken);

        // 1. Chặn mở đơn mới nếu đã có BẤT KỲ đơn nào đang chờ / đang xử lý trên cùng TicketId
        // (nhất quán 100% với GetOfficialExamGrade & AcknowledgeOfficialGrade).
        var hasPendingAppeal = existingTicketAppeals.Any(a =>
            a.Status == AppealStatus.SubmittedToExamOffice ||
            a.Status == AppealStatus.AssignedToLecturer ||
            a.Status == AppealStatus.RegradedByLecturer);

        if (hasPendingAppeal)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo cho bài thi này đã tồn tại và đang chờ xử lý.");
        }

        // 2. Chặn nộp lặp lại cùng phạm vi (toàn vé hoặc cùng SubmissionId/TargetQuestionId) sau khi đã có quyết định cuối (APPROVED / REJECTED).
        var hasResolvedSameScopeAppeal = existingTicketAppeals.Any(a =>
            a.SubmissionId == request.SubmissionId &&
            a.TargetQuestionId == request.TargetQuestionId &&
            a.TargetItemId == request.TargetItemId &&
            (a.Status == AppealStatus.Approved || a.Status == AppealStatus.Rejected));

        if (hasResolvedSameScopeAppeal)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Đơn phúc khảo cho phạm vi bài thi này đã có quyết định xử lý trước đó nên không thể nộp lại.");
        }

        // 3. Chặn xung đột chéo giữa đơn toàn vé và đơn theo câu hoặc ý đã có quyết định cuối (APPROVED / REJECTED)
        // để tránh phúc khảo lặp lại sau khi toàn bài đã xử lý hoặc tạo đơn toàn bài đè lên đơn theo câu đã có quyết định.
        var hasConflictingResolvedScope = existingTicketAppeals.Any(a =>
            (a.Status == AppealStatus.Approved || a.Status == AppealStatus.Rejected) &&
            scoped != (a.SubmissionId.HasValue || a.TargetQuestionId.HasValue));

        if (hasConflictingResolvedScope)
        {
            return Result<AppealResponseDto>.Failure(
                "CONFLICT: Vé thi đã có đơn phúc khảo khác phạm vi (toàn vé / từng câu) đã có quyết định xử lý trước đó nên không thể tạo thêm đơn gây xung đột điểm.");
        }

        // Xác định OriginalScore đồng bộ 100% với Student Portal (kèm follow-up của câu/ý tương ứng)
        decimal? originalScore = null;
        if (targetSubmission is not null)
        {
            var relatedFollowUps = ticket.Submissions
                .Where(s =>
                    s.Id != targetSubmission.Id
                    && s.IsFollowUp
                    && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                    && s.ExamQuestionId == targetSubmission.ExamQuestionId
                    && s.QuestionItemId == targetSubmission.QuestionItemId)
                .OrderBy(s => s.FollowUpIndex)
                .ThenBy(s => s.SubmittedAt)
                .ToList();

            var hasAnyScore = targetSubmission.FinalScore.HasValue
                || targetSubmission.AiScore.HasValue
                || (targetSubmission.AiEvaluations is { Count: > 0 })
                || relatedFollowUps.Any(fu => fu.FinalScore.HasValue || fu.AiScore.HasValue || (fu.AiEvaluations is { Count: > 0 }));

            if (hasAnyScore)
            {
                var rawScore = targetSubmission.QuestionItemId.HasValue
                    ? OfficialExamScoreAggregator.ComputeSubItemEffectiveScore(targetSubmission, relatedFollowUps, useFinalScore: true)
                    : OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(targetSubmission, relatedFollowUps, useFinalScore: true);
                originalScore = Math.Clamp(Math.Round(rawScore, 2, MidpointRounding.AwayFromZero), 0m, 10m);
            }
        }
        else if (request.TargetQuestionId.HasValue)
        {
            // Published scorecards count missing answers as zero.
            originalScore = 0m;
        }
        else
        {
            originalScore = ticket.LecturerAudit?.AuditedScore
                ?? OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                    ticket.Submissions,
                    ticket.SessionSet?.ExamSet?.ExamSetQuestions?.ToList(),
                    treatEmptyAsZero: true);
        }

        var sessionId = ticket.Shift?.SessionId ?? Guid.Empty;
        if (sessionId == Guid.Empty)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Không xác định được kỳ thi chính thức của vé thi này.");
        }

        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = ticket.Id,
            StudentId = request.StudentId,
            SessionId = sessionId,
            SubmissionId = request.SubmissionId,
            TargetQuestionId = request.TargetQuestionId,
            TargetItemId = request.TargetItemId,
            Reason = request.Reason.Trim(),
            Status = AppealStatus.SubmittedToExamOffice,
            AssignedTo = null,
            OriginalScore = originalScore,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        _context.AppealRequests.Add(appeal);

        // Tạo thông báo in-app cho Cán bộ Khảo thí và Trưởng Bộ Môn (Yêu cầu R2)
        var studentCode = ticket.Student?.StudentCode ?? "N/A";
        var studentName = ticket.Student?.FullName ?? "N/A";
        var sessionTitle = ticket.Shift?.Session?.Title ?? "Kỳ thi";

        var examOfficers = await _context.Users.AsNoTracking()
            .Where(u => u.Role == UserRole.ExaminationOfficer && u.IsActive)
            .ToListAsync(cancellationToken);

        foreach (var officer in examOfficers)
        {
            _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                officer.Id,
                appeal,
                "APPEAL_SUBMITTED",
                "Đơn phúc khảo mới",
                $"Sinh viên {studentName} ({studentCode}) đã nộp đơn phúc khảo cho kỳ thi \"{sessionTitle}\". Lý do: {appeal.Reason}"));
        }

        Course? course = null;
        if (ticket.Shift?.Session != null)
        {
            course = await _context.Courses.AsNoTracking()
                .Include(c => c.AcademicProgram)
                .FirstOrDefaultAsync(c => c.Id == ticket.Shift.Session.CourseId, cancellationToken);
        }

        var deptHeadTargetId = (course != null
            ? OralExamination.Application.Common.Authorization.AcademicCourseOwnership.EffectiveDepartmentHead(course)
            : null) ?? await _context.Users.AsNoTracking()
                .Where(u => u.Role == UserRole.DepartmentHead && u.IsActive)
                .Select(u => (Guid?)u.Id)
                .FirstOrDefaultAsync(cancellationToken);
        if (deptHeadTargetId.HasValue && examOfficers.All(officer => officer.Id != deptHeadTargetId.Value))
        {
            _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                deptHeadTargetId.Value,
                appeal,
                "APPEAL_SUBMITTED",
                "Đơn phúc khảo mới",
                $"Sinh viên {studentName} ({studentCode}) đã nộp đơn phúc khảo cho môn \"{course?.Name ?? sessionTitle}\". Lý do: {appeal.Reason}"));
        }

        AppealWorkflowEffects.AddTransitionAudit(_context, request.StudentId, appeal, null, appeal.Status);
        await _context.SaveChangesAsync(cancellationToken);

        Semester? semester = null;
        var resolvedSemesterId = AppealWorkflowEffects.ResolveEffectiveSemesterId(ticket.Shift?.Session, course);
        if (resolvedSemesterId.HasValue)
        {
            semester = await _context.Semesters.AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == resolvedSemesterId.Value, cancellationToken);
        }

        var dto = AppealWorkflowEffects.ToAppealResponseDto(
            appeal,
            sessionOverride: ticket.Shift?.Session,
            courseOverride: course,
            semesterOverride: semester);
        dto.StudentCode = ticket.Student?.StudentCode ?? string.Empty;
        dto.StudentName = ticket.Student?.FullName ?? string.Empty;

        return Result<AppealResponseDto>.Success(dto);
    }
}
