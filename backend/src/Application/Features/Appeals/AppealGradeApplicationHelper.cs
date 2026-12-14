using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Appeals;

/// <summary>
/// Trợ giúp dùng chung cập nhật điểm bài nộp, tổng điểm hậu kiểm (LecturerAudit)
/// và tính lại chữ ký toàn vẹn ca thi (RealExamSessionShift.CertificateHash) khi đơn phúc khảo được phê duyệt.
/// </summary>
internal static class AppealGradeApplicationHelper
{
    internal static async Task ApplyApprovedAppealGradeAndRehashAsync(
        IApplicationDbContext context,
        AppealRequest appeal,
        decimal approvedScore,
        Guid fallbackLecturerId,
        string normalizedNotes,
        IPdfDigitalSigner? pdfSigner,
        CancellationToken cancellationToken)
    {
        var ticketSubmissions = await context.ExamQuestionSubmissions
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
                submission.FinalScore = approvedScore;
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
                        auditedFollowUp.FinalScore = approvedScore;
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

        var ticketSetQuestions = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == appeal.TicketId && t.SessionSetId.HasValue)
            .SelectMany(t => t.SessionSet!.ExamSet.ExamSetQuestions)
            .AsSplitQuery()
            .Include(esq => esq.StructureSlot)
            .Include(esq => esq.ExamQuestion)
                .ThenInclude(q => q.Items)
            .ToListAsync(cancellationToken);

        var audit = await context.LecturerAudits
            .FirstOrDefaultAsync(a => a.TicketId == appeal.TicketId, cancellationToken);
        if (audit != null)
        {
            if (!string.IsNullOrWhiteSpace(normalizedNotes))
            {
                audit.OverrideReason = normalizedNotes;
            }

            if (appeal.SubmissionId.HasValue && appeal.SubmissionId.Value != Guid.Empty)
            {
                audit.AuditedScore = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                        ticketSubmissions,
                        ticketSetQuestions,
                        treatEmptyAsZero: true)
                    ?? approvedScore;
            }
            else
            {
                audit.AuditedScore = approvedScore;
            }
        }
        else if (!appeal.SubmissionId.HasValue)
        {
            audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = appeal.TicketId,
                LecturerId = appeal.AssignedTo ?? fallbackLecturerId,
                OriginalAiScore = appeal.OriginalScore
                    ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(ticketSubmissions, ticketSetQuestions)
                    ?? 0m,
                AuditedScore = approvedScore,
                OverrideReason = string.IsNullOrWhiteSpace(normalizedNotes)
                    ? "Điều chỉnh điểm toàn vé theo kết quả chấm lại phúc khảo."
                    : normalizedNotes,
                IsLocked = true,
                AuditedAt = DateTime.UtcNow
            };
            context.LecturerAudits.Add(audit);
        }

        if (appeal.Ticket?.Shift is not null)
        {
            var shift = appeal.Ticket.Shift;
            var shiftTickets = await context.StudentExamTickets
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

            var tempShift = new RealExamSessionShift
            {
                Id = shift.Id,
                SessionId = shift.SessionId,
                ShiftName = shift.ShiftName,
                RoomLab = shift.RoomLab,
                StudentExamTickets = shiftTickets
            };
            var updatedRows = ExamShiftCertificateHashGenerator.BuildGradeRows(tempShift);
            shift.CertificateHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(tempShift, updatedRows);
            shift.CertificateThumbprint = pdfSigner?.GetActiveCertificateThumbprint() ?? shift.CertificateThumbprint;
            shift.CertificateSignedAt = DateTime.UtcNow;
        }
    }
}
