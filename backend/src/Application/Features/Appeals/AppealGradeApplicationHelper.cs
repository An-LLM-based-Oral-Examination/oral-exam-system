using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Appeals;

/// <summary>
/// Trợ giúp dùng chung cập nhật điểm bài nộp, tổng điểm hậu kiểm (LecturerAudit)
/// và tính lại chữ ký toàn vẹn ca thi (RealExamSessionShift.CertificateHash) khi đơn phúc khảo được phê duyệt.
/// </summary>
internal static class AppealGradeApplicationHelper
{
    internal static async Task<Result> ApplyApprovedAppealGradeAndRehashAsync(
        IApplicationDbContext context,
        AppealRequest appeal,
        decimal approvedScore,
        Guid fallbackLecturerId,
        string normalizedNotes,
        IPdfDigitalSigner? pdfSigner,
        CancellationToken cancellationToken, IReadOnlyList<DTOs.AppealAnswerScore>? answerScores = null)
    {
        var ticketSubmissions = await context.ExamQuestionSubmissions
            .AsSplitQuery()
            .Include(s => s.QuestionItem)
            .Include(s => s.AiEvaluations)
                .ThenInclude(e => e.Details)
                    .ThenInclude(d => d.Criterion)
            .Where(s => s.TicketId == appeal.TicketId && (!s.IsFollowUp || s.RoleplayResponseMode == null))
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

        var regradeLecturerId = appeal.AssignedTo ?? fallbackLecturerId;
        var regradeLecturerName = appeal.AssignedToUser?.FullName;
        if (string.IsNullOrWhiteSpace(regradeLecturerName) && regradeLecturerId != Guid.Empty)
        {
            regradeLecturerName = await context.Users.AsNoTracking()
                .Where(u => u.Id == regradeLecturerId)
                .Select(u => u.FullName)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var regraderLabel = string.IsNullOrWhiteSpace(regradeLecturerName)
            ? "Giảng viên phúc khảo độc lập"
            : regradeLecturerName.Trim();
        var isPerQuestionAppeal = (appeal.SubmissionId.HasValue && appeal.SubmissionId.Value != Guid.Empty)
            || appeal.TargetQuestionId.HasValue;
        var appealScopeLabel = isPerQuestionAppeal ? "Phúc khảo câu hỏi" : "Phúc khảo toàn bài";
        var appealDetailNote = string.IsNullOrWhiteSpace(normalizedNotes)
            ? (isPerQuestionAppeal
                ? $"Cập nhật điểm câu hỏi thành {approvedScore:0.##}/10."
                : $"Điều chỉnh điểm toàn vé thành {approvedScore:0.##}/10.")
            : normalizedNotes;
        var appealReasonEntry = $"[{appealScopeLabel} - GV chấm lại: {regraderLabel}] {appealDetailNote}";

        var auditedScore = approvedScore;
        if (answerScores != null)
        {
            var expected = ticketSetQuestions.SelectMany(q => q.ExamQuestion.Items
                .Select(i => (Guid?)i.Id).DefaultIfEmpty()
                .Select(item => (q.ExamQuestionId, item))).ToHashSet();
            if (expected.Count == 0)
                return Result.Failure("CONFLICT: Chưa có đề thi để xác định từng câu hoặc ý.");
            if (expected.Count != answerScores.Count ||
                answerScores.Any(row => row is null || row.Score is not (>= 0 and <= 10)
                    || !expected.Remove((row.ExamQuestionId, row.QuestionItemId))))
                return Result.Failure("VALIDATION: Cần điểm hợp lệ cho từng câu hoặc ý trong đề, không trùng lặp.");

            var reviewed = new List<ReviewedAnswer>();
            foreach (var row in answerScores)
            {
                var value = Math.Round(row.Score!.Value, 2, MidpointRounding.AwayFromZero);
                var targets = ticketSubmissions.Where(s => s.ExamQuestionId == row.ExamQuestionId
                    && s.QuestionItemId == row.QuestionItemId
                    && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                    && (!s.IsFollowUp || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase)
                        || (s.FinalScore.HasValue && s.FinalScore != s.AiScore))).ToArray();
                if (!targets.Any(s => !s.IsFollowUp)) targets = [];
                foreach (var target in targets)
                {
                    target.FinalScore = value;
                    target.GradingStatus = "audited";
                }
                reviewed.Add(new(row.ExamQuestionId, row.QuestionItemId, value, targets.Select(s => s.Id).ToArray()));
            }
            appeal.AnswerScoresJson = JsonSerializer.Serialize(reviewed);
        }

        if (isPerQuestionAppeal || answerScores != null)
        {
            var decisions = await MissingAnswerScores.Approved(context)
                .Where(a => a.TicketId == appeal.TicketId && a.Id != appeal.Id)
                .ToListAsync(cancellationToken);
            if (appeal.TargetQuestionId.HasValue)
            {
                var assigned = ticketSetQuestions.FirstOrDefault(q => q.ExamQuestionId == appeal.TargetQuestionId);
                if (assigned is null || (appeal.TargetItemId.HasValue
                    ? !assigned.ExamQuestion.Items.Any(i => i.Id == appeal.TargetItemId)
                    : assigned.ExamQuestion.Items.Count > 0))
                {
                    return Result.Failure("CONFLICT: Không xác định được câu hoặc ý đã giao.");
                }

                decisions.Add(appeal);
            }

            if (answerScores != null) decisions.Add(appeal);
            var total = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                ticketSubmissions.Concat(MissingAnswerScores.Project(decisions)),
                ticketSetQuestions,
                treatEmptyAsZero: true);
            if (!total.HasValue)
            {
                return Result.Failure("CONFLICT: Không tính được tổng điểm sau phúc khảo.");
            }

            auditedScore = total.Value;
            if (answerScores != null) appeal.ProposedScore = auditedScore;
        }

        var audit = await context.LecturerAudits
            .FirstOrDefaultAsync(a => a.TicketId == appeal.TicketId, cancellationToken);
        if (audit != null)
        {
            var existingReason = audit.OverrideReason?.Trim();
            if (!string.IsNullOrWhiteSpace(existingReason)
                && existingReason.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase)
                && auditedScore > 0m)
            {
                var archivedAbsentReason = "[ĐÃ ĐIỀU CHỈNH VẮNG THI]" + existingReason["[ABSENT]".Length..];
                audit.OverrideReason = $"{archivedAbsentReason}\n{appealReasonEntry}";
            }
            else
            {
                audit.OverrideReason = string.IsNullOrWhiteSpace(existingReason)
                    ? appealReasonEntry
                    : $"{existingReason}\n{appealReasonEntry}";
            }

            audit.AuditedScore = auditedScore;
        }
        else if (!appeal.SubmissionId.HasValue || ticketSetQuestions.Count > 0)
        {
            audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = appeal.TicketId,
                LecturerId = regradeLecturerId,
                OriginalAiScore = (isPerQuestionAppeal ? null : appeal.OriginalScore)
                    ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(ticketSubmissions, ticketSetQuestions)
                    ?? 0m,
                AuditedScore = auditedScore,
                OverrideReason = appealReasonEntry,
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
            var previousHash = shift.CertificateHash;
            var previousSignedAt = shift.CertificateSignedAt;
            var updatedRows = ExamShiftCertificateHashGenerator.BuildGradeRows(tempShift);
            shift.CertificateHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(tempShift, updatedRows);
            shift.CertificateThumbprint = pdfSigner?.GetActiveCertificateThumbprint() ?? shift.CertificateThumbprint;
            shift.CertificateSignedAt = DateTime.UtcNow;

            if (!string.IsNullOrWhiteSpace(previousHash)
                && !string.Equals(previousHash.Trim(), shift.CertificateHash, StringComparison.OrdinalIgnoreCase))
            {
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = regradeLecturerId == Guid.Empty ? null : regradeLecturerId,
                    Action = "OFFICIAL_SHIFT_CERTIFICATE_SUPERSEDED",
                    EntityName = nameof(RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = previousHash.Trim().ToLowerInvariant(),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        previousCertificateHash = previousHash,
                        newCertificateHash = shift.CertificateHash,
                        appealId = appeal.Id,
                        previousSignedAt,
                        supersededAtUtc = shift.CertificateSignedAt
                    }),
                    CreatedAt = shift.CertificateSignedAt.Value
                });
            }
        }

        return Result.Success();
    }
}
