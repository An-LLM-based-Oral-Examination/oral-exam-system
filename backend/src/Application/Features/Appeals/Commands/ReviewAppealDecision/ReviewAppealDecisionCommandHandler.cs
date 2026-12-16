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
        var ticketId = await _context.AppealRequests.AsNoTracking()
            .Where(appeal => appeal.Id == request.AppealId)
            .Select(appeal => (Guid?)appeal.TicketId)
            .FirstOrDefaultAsync(cancellationToken);

        // Preserve the handler's standard not-found result without manufacturing a cross-ticket lock.
        if (!ticketId.HasValue)
        {
            return await _context.ExecuteAppealTransitionAsync(request.AppealId,
                ct => HandleSerialized(request, ct), cancellationToken);
        }

        // Acquire the shift-level row lock (real_exam_session_shifts -> student_exam_tickets ORDER BY id)
        // in consistent order so concurrent appeal approvals in the same shift never race on shift.CertificateHash
        // or LecturerAudit/Submission grades, without opening nested transactions on PostgreSQL.
        var shiftId = await _context.StudentExamTickets.AsNoTracking()
            .Where(ticket => ticket.Id == ticketId.Value)
            .Select(ticket => (Guid?)ticket.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (shiftId.HasValue)
        {
            return await _context.ExecuteShiftMutationAsync(shiftId.Value, isOfficial: true,
                ct => HandleSerialized(request, ct), cancellationToken);
        }

        return await _context.ExecuteAppealDecisionAsync(request.AppealId, ticketId.Value,
            ct => HandleSerialized(request, ct), cancellationToken);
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
            var ticketSubmissions = await _context.ExamQuestionSubmissions
                .AsSplitQuery()
                .Include(s => s.QuestionItem)
                .Include(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
                .Where(s => s.TicketId == appeal.TicketId)
                .ToListAsync(cancellationToken);

            if (appeal.SubmissionId.HasValue)
            {
                var submission = ticketSubmissions.FirstOrDefault(s => s.Id == appeal.SubmissionId.Value);
                if (submission != null)
                {
                    submission.FinalScore = effectiveProposedScore.Value;
                    submission.GradingStatus = "audited";

                    if (!submission.IsFollowUp)
                    {
                        foreach (var auditedFollowUp in ticketSubmissions.Where(s =>
                                     s.Id != submission.Id
                                     && s.IsFollowUp
                                     && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                                     && s.ExamQuestionId == submission.ExamQuestionId
                                     && s.QuestionItemId == submission.QuestionItemId
                                     && (string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase)
                                         || (s.FinalScore.HasValue && (!s.AiScore.HasValue || s.FinalScore.Value != s.AiScore.Value)))))
                        {
                            auditedFollowUp.FinalScore = effectiveProposedScore.Value;
                            auditedFollowUp.GradingStatus = "audited";
                        }
                    }

                    foreach (var sibling in ticketSubmissions.Where(s =>
                                 s.Id != submission.Id
                                 && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                    {
                        sibling.FinalScore ??= sibling.AiScore;
                    }
                }
            }

            var ticketSetQuestions = await _context.StudentExamTickets
                .AsNoTracking()
                .Where(t => t.Id == appeal.TicketId && t.SessionSetId.HasValue)
                .SelectMany(t => t.SessionSet!.ExamSet.ExamSetQuestions)
                .AsSplitQuery()
                .Include(esq => esq.StructureSlot)
                .Include(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Items)
                .ToListAsync(cancellationToken);

            var scoped = appeal.SubmissionId.HasValue || appeal.TargetQuestionId.HasValue;
            decimal? recalculated = null;
            if (scoped)
            {
                var prior = await MissingAnswerScores.Approved(_context)
                    .Where(a => a.TicketId == appeal.TicketId).ToListAsync(cancellationToken);
                if (appeal.TargetQuestionId.HasValue)
                {
                    var assigned = ticketSetQuestions.FirstOrDefault(q => q.ExamQuestionId == appeal.TargetQuestionId);
                    if (assigned is null || (appeal.TargetItemId.HasValue
                        ? !assigned.ExamQuestion.Items.Any(i => i.Id == appeal.TargetItemId)
                        : assigned.ExamQuestion.Items.Count > 0))
                        return Result<AppealResponseDto>.Failure("CONFLICT: Không xác định được câu hoặc ý đã giao.");
                    prior.Add(appeal);
                }
                recalculated = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                    ticketSubmissions.Concat(MissingAnswerScores.Project(prior)), ticketSetQuestions,
                    treatEmptyAsZero: true);
            }

            var audit = await _context.LecturerAudits
                .FirstOrDefaultAsync(a => a.TicketId == appeal.TicketId, cancellationToken);
            if (audit != null)
            {
                if (!string.IsNullOrWhiteSpace(normalizedNotes) && audit.OverrideReason?.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase) != true)
                {
                    audit.OverrideReason = normalizedNotes;
                }
                audit.AuditedScore = recalculated ?? effectiveProposedScore.Value;
            }
            else if (!appeal.SubmissionId.HasValue || ticketSetQuestions.Count > 0)
            {
                var resolvedAuditedScore = recalculated ?? effectiveProposedScore.Value;
                audit = new Domain.Entities.LecturerAudit
                {
                    Id = Guid.NewGuid(),
                    TicketId = appeal.TicketId,
                    LecturerId = appeal.AssignedTo ?? reviewer.Id,
                    OriginalAiScore = (scoped ? null : appeal.OriginalScore)
                        ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(ticketSubmissions, ticketSetQuestions)
                        ?? 0m,
                    AuditedScore = resolvedAuditedScore,
                    OverrideReason = string.IsNullOrWhiteSpace(normalizedNotes)
                        ? "Điều chỉnh điểm toàn vé theo quyết định phúc khảo đã được phê duyệt."
                        : normalizedNotes,
                    IsLocked = true,
                    AuditedAt = DateTime.UtcNow
                };
                _context.LecturerAudits.Add(audit);
            }

            // Recompute shift CertificateHash atomically inside the same transaction when an approved appeal changes grades
            if (appeal.Ticket?.Shift is not null)
            {
                var shift = appeal.Ticket.Shift;
                var shiftTickets = await _context.StudentExamTickets
                    .AsNoTracking()
                    .AsSplitQuery()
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
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.QuestionItem)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.AiEvaluations)
                            .ThenInclude(e => e.Details)
                                .ThenInclude(d => d.Criterion)
                    .Where(t => t.ShiftId == shift.Id)
                    .ToListAsync(cancellationToken);

                // Overlay the newly modified submissions & audit of the appealed ticket onto the snapshot for accurate re-hashing
                foreach (var st in shiftTickets)
                {
                    if (st.Id == appeal.TicketId)
                    {
                        st.Submissions = ticketSubmissions;
                        if (audit != null)
                        {
                            st.LecturerAudit = audit;
                        }
                    }
                }

                var tempShift = new Domain.Entities.RealExamSessionShift
                {
                    Id = shift.Id,
                    SessionId = shift.SessionId,
                    ShiftName = shift.ShiftName,
                    RoomLab = shift.RoomLab,
                    StudentExamTickets = shiftTickets
                };
                var updatedRows = ExamShiftCertificateHashGenerator.BuildGradeRows(tempShift);
                shift.CertificateHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(tempShift, updatedRows);
                shift.CertificateThumbprint = _pdfSigner?.GetActiveCertificateThumbprint() ?? shift.CertificateThumbprint;
                shift.CertificateSignedAt = DateTime.UtcNow;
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
            ReviewedByName = reviewer.FullName,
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
