using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;

public sealed class GetOfficialExamSubmissionStatusQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetOfficialExamSubmissionStatusQuery, Result<OfficialExamSubmissionStatusResponse>>
{
    public async Task<Result<OfficialExamSubmissionStatusResponse>> Handle(
        GetOfficialExamSubmissionStatusQuery request,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(x => x.Submissions)
            .Include(x => x.SessionSet).ThenInclude(x => x!.Structure)
            .FirstOrDefaultAsync(x => x.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamSubmissionStatusResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId)
        {
            return Result<OfficialExamSubmissionStatusResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var submittedSubmissions = ticket.Submissions
            .Where(x => !string.Equals(x.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        // V3 verifies one receipt per persisted submission, even though a conversation
        // produces only one grading job. Keep the delivery count independent of grading.
        var gradedItems = submittedSubmissions.Where(x => !x.IsFollowUp || x.RoleplayResponseMode == null).ToList();

        // Do not expose paper identifiers before the exam has been submitted.
        string? version = null;
        IReadOnlyList<RequiredAnswerReceipt>? manifest = null;
        if (ticket.SessionSet != null && ticket.SubmittedAt.HasValue &&
            ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Locked or ExamTicketStatus.Published)
        {
            version = TicketConfiguration.Version(ticket);
            var paper = await context.ExamSetQuestions.AsNoTracking()
                .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId)
                .OrderBy(q => q.OrderIndex)
                .Select(q => new { q.ExamQuestionId, Items = q.ExamQuestion.Items.OrderBy(i => i.OrderIndex)
                    .Select(i => (Guid?)i.Id).ToList() })
                .ToListAsync(cancellationToken);
            var roots = paper.SelectMany(q => q.Items.DefaultIfEmpty()
                .Select(item => (q.ExamQuestionId, item)));
            if (paper.Count > 0 && !await context.ExamRecoveryIncidents.AsNoTracking().AnyAsync(i =>
                    i.TicketId == ticket.Id && (i.Status == "OPEN" || i.Status == "FORWARDED" ||
                    i.Status == "UPLOAD_REJECTED" || i.Status == "LATE_ALLOWED" && i.QuestionId != null),
                    cancellationToken))
                manifest = BuildManifest(roots, ticket.Submissions);
        }

        return Result<OfficialExamSubmissionStatusResponse>.Success(new(
            ticket.Id,
            ticket.Status,
            ticket.SubmittedAt,
            submittedSubmissions.Count,
            gradedItems.Count(x => x.GradingStatus is "pending" or "transcribing" or "transcribed"),
            gradedItems.Count(x => x.GradingStatus is "ai_graded" or "audited"),
            gradedItems.Count(x => x.GradingStatus == "failed"),
            version, manifest));
    }

    internal static IReadOnlyList<RequiredAnswerReceipt>? BuildManifest(
        IEnumerable<(Guid Question, Guid? Item)> roots, IEnumerable<ExamQuestionSubmission> answers)
    {
        var rows = answers.ToList();
        var result = new List<RequiredAnswerReceipt>();
        var consumed = new HashSet<Guid>();
        foreach (var (question, item) in roots)
        {
            var turns = rows.Where(a => a.ExamQuestionId == question && a.QuestionItemId == item)
                .OrderBy(a => a.FollowUpIndex).ToList();
            // Finalization creates explicit empty main submissions. A missing row is not a blank.
            if (turns.Count == 0) return null;
            for (int index = 0; index < turns.Count; index++)
            {
                var row = turns[index];
                if (!consumed.Add(row.Id) || row.FollowUpIndex != index || row.GradingStatus == "draft" ||
                    row.IsFollowUp != (index > 0) || index > 0 && row.ParentSubmissionId != turns[index - 1].Id)
                    return null;
                if (row.RecordingCount == 0 && !row.HasAnswerEvidence() && row.AudioHashSha256 == null)
                    result.Add(new(question, item, index, "NOT_ATTEMPTED", row.Id));
                else if (row.WrittenAnswerText is string text)
                    result.Add(new(question, item, index, "RECEIVED", row.Id, RecoveryGate.WritingHash(text), "WRITING"));
                else if (row.AudioVerifiedAt.HasValue && row.AudioHashSha256 is { Length: 64 } hash)
                    result.Add(new(question, item, index, "RECEIVED", row.Id, hash, "AUDIO"));
                else return null;
            }
            // Only generated, unanswered prompts count as skipped. Never expand to a configured maximum.
            if (turns[^1].RoleplayResponseMode is null && !string.IsNullOrWhiteSpace(turns[^1].GeneratedFollowUpPrompt))
                result.Add(new(question, item, turns.Count, "NOT_ATTEMPTED"));
        }
        return consumed.Count == rows.Count ? result : null;
    }
}
