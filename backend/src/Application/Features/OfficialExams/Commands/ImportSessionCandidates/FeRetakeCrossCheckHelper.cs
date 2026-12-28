using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;

internal static class FeRetakeCrossCheckHelper
{
    public static async Task<IReadOnlyList<string>> GetPassedInFeStudentCodesAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid effectiveSemesterId,
        IReadOnlyCollection<Guid> studentIds,
        CancellationToken cancellationToken)
    {
        if (courseId == Guid.Empty || effectiveSemesterId == Guid.Empty || studentIds.Count == 0)
        {
            return Array.Empty<string>();
        }

        var feSessionIds = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s =>
                s.CourseId == courseId
                && s.ExamAttemptType == OfficialExamAttemptType.FinalExam
                && s.Status.ToLower() != "cancelled"
                && (s.SemesterId == effectiveSemesterId
                    || (s.SemesterId == Guid.Empty && s.Course.SemesterId == effectiveSemesterId)))
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);

        if (feSessionIds.Count == 0)
        {
            return Array.Empty<string>();
        }

        var feTickets = await context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.LecturerAudit)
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
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .Where(t =>
                studentIds.Contains(t.StudentId)
                && feSessionIds.Contains(t.Shift.SessionId)
                && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled)
            .ToListAsync(cancellationToken);

        var passedCodes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var ticket in feTickets)
        {
            var isEvaluated = OfficialExamTicketScoreHelper.HasCompleteScore(ticket)
                || ticket.Status == ExamTicketStatus.Published
                || ticket.IsLocked;
            if (!isEvaluated
                || OfficialExamTicketScoreHelper.IsAbsent(ticket)
                || OfficialExamTicketScoreHelper.IsSuspended(ticket))
            {
                continue;
            }

            var finalScore = ResolveTicketFinalScore(ticket);
            if (finalScore.HasValue && finalScore.Value >= 5.00m)
            {
                var code = ticket.Student?.StudentCode?.Trim();
                if (!string.IsNullOrWhiteSpace(code))
                {
                    passedCodes.Add(code.ToUpperInvariant());
                }
            }
        }

        return passedCodes.OrderBy(c => c, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public static decimal? ResolveTicketFinalScore(StudentExamTicket ticket)
    {
        if (ticket.LecturerAudit is not null)
        {
            return Math.Round(ticket.LecturerAudit.AuditedScore, 2, MidpointRounding.AwayFromZero);
        }

        var nonDraftSubs = (ticket.Submissions ?? Array.Empty<ExamQuestionSubmission>())
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?.ToList();

        var weighted = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
            nonDraftSubs,
            examSetQuestions,
            treatEmptyAsZero: true);
        if (weighted.HasValue)
        {
            return Math.Round(weighted.Value, 2, MidpointRounding.AwayFromZero);
        }

        if (OfficialExamTicketScoreHelper.HasNoAnswers(ticket))
        {
            return 0.00m;
        }

        return null;
    }
}
