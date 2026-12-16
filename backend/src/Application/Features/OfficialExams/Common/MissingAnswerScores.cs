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
        context.AppealRequests.AsNoTracking().Where(a => a.TargetQuestionId != null
            && a.Status == AppealStatus.Approved && a.ProposedScore != null);

    public static IEnumerable<ExamQuestionSubmission> Project(IEnumerable<AppealRequest> decisions) =>
        decisions.Select(a => new ExamQuestionSubmission
        {
            Id = Guid.Empty,
            TicketId = a.TicketId,
            ExamQuestionId = a.TargetQuestionId!.Value,
            QuestionItemId = a.TargetItemId,
            FinalScore = a.ProposedScore,
            GradingStatus = "audited"
        });
}
