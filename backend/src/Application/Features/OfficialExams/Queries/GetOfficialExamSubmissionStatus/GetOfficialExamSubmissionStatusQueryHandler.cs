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
                .ThenInclude(s => s.RecordingTakes)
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

        // Evidence is per turn, but a timed conversation has a single score.
        var gradedItems = submittedSubmissions.Where(s => !s.IsFollowUp || s.RoleplayResponseMode == null).ToList();

        // Do not expose paper identifiers or requiredAnswers before the exam has been submitted.
        string? version = null;
        IReadOnlyList<RequiredAnswerReceipt>? manifest = null;
        if (ticket.SessionSet != null && ticket.SubmittedAt.HasValue &&
            ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Locked or ExamTicketStatus.Published)
        {
            version = TicketConfiguration.Version(ticket);
            manifest = await OfficialExamReconciliation05AHelper.BuildManifestForTicketAsync(
                context,
                ticket,
                preloadedIncidents: null,
                cancellationToken);
        }

        return Result<OfficialExamSubmissionStatusResponse>.Success(new(
            ticket.Id,
            ticket.Status,
            ticket.SubmittedAt,
            submittedSubmissions.Count,
            gradedItems.Count(x => x.GradingStatus is "pending" or "transcribing" or "transcribed"),
            gradedItems.Count(x => x.GradingStatus is "ai_graded" or "audited"),
            gradedItems.Count(x => x.GradingStatus == "failed"),
            version,
            manifest,
            TicketConfiguration.StorageNamespace(ticket)));
    }

    internal static IReadOnlyList<RequiredAnswerReceipt>? BuildManifest(
        IEnumerable<(Guid Question, Guid? Item)> roots, IEnumerable<ExamQuestionSubmission> answers) =>
        OfficialExamReconciliation05AHelper.BuildManifest(roots, answers);
}
