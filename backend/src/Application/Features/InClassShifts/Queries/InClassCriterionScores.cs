using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Queries;

internal static class InClassCriterionScores
{
    public static async Task<Dictionary<Guid, InClassCriterionScoreResponse[]>> LoadAsync(
        IApplicationDbContext context, Guid studentId, Guid[] submissionIds, CancellationToken cancellationToken)
    {
        if (submissionIds.Length == 0) return [];

        var rows = await context.AiEvaluationDetails.AsNoTracking()
            .Where(d => d.Evaluation.AnswerType == "in_class"
                && d.Evaluation.StudentId == studentId
                && d.Evaluation.InClassSubmissionId.HasValue
                && submissionIds.Contains(d.Evaluation.InClassSubmissionId.Value))
            .OrderBy(d => d.Criterion.OrderIndex)
            .ThenBy(d => d.CriterionId)
            .Select(d => new
            {
                SubmissionId = d.Evaluation.InClassSubmissionId!.Value,
                Criterion = new InClassCriterionScoreResponse(
                    d.CriterionId, d.Criterion.CriterionName, d.Score, d.Criterion.MaxScore, d.Comment)
            })
            .ToListAsync(cancellationToken);

        return rows.GroupBy(row => row.SubmissionId)
            .ToDictionary(group => group.Key, group => group.Select(row => row.Criterion).ToArray());
    }
}
