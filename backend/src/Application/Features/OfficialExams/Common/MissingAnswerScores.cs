using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

// Only for score calculation and display. Never persist these projections as student submissions.
internal static class MissingAnswerScores
{
    public static IQueryable<AppealRequest> Approved(IApplicationDbContext context) =>
        context.AppealRequests.AsNoTracking().Where(a => (a.TargetQuestionId != null || a.AnswerScoresJson != null)
            && a.Status == AppealStatus.Approved && a.ProposedScore != null);

    public static IEnumerable<AppealRequest> Expand(IEnumerable<AppealRequest> decisions)
    {
        foreach (var decision in decisions)
        {
            if (decision.TargetQuestionId.HasValue) yield return decision;
            foreach (var row in decision.ReadAnswerScores().Where(r => r.SubmissionIds.Length == 0))
                yield return new AppealRequest
                {
                    TicketId = decision.TicketId, TargetQuestionId = row.ExamQuestionId,
                    TargetItemId = row.QuestionItemId, ProposedScore = row.Score
                };
        }
    }

    public static IEnumerable<ExamQuestionSubmission> Project(IEnumerable<AppealRequest> decisions) =>
        Expand(decisions).Select(a => new ExamQuestionSubmission
        {
            Id = Guid.Empty,
            TicketId = a.TicketId,
            ExamQuestionId = a.TargetQuestionId!.Value,
            QuestionItemId = a.TargetItemId,
            FinalScore = a.ProposedScore,
            GradingStatus = "audited"
        });
}
