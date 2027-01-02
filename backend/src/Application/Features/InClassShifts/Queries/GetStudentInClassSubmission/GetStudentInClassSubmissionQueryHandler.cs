using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;

public sealed class GetStudentInClassSubmissionQueryHandler(
    IApplicationDbContext context)
    : IRequestHandler<GetStudentInClassSubmissionQuery, Result<InClassExamSubmissionResponse>>
{
    public async Task<Result<InClassExamSubmissionResponse>> Handle(
        GetStudentInClassSubmissionQuery request,
        CancellationToken cancellationToken)
    {
        var query = context.InClassExamSubmissions
            .AsNoTracking()
            .Include(s => s.Shift)
            .Include(s => s.Student)
            .Include(s => s.QuestionItem)
            .Where(s => s.ShiftId == request.ShiftId && s.StudentId == request.StudentId);

        if (request.QuestionId.HasValue && request.QuestionId.Value != Guid.Empty)
        {
            query = query.Where(s => s.QuestionId == request.QuestionId.Value);
        }

        if (request.FollowUpIndex.HasValue)
        {
            query = query.Where(s => s.FollowUpIndex == request.FollowUpIndex.Value);
        }

        if (request.QuestionItemId.HasValue && request.QuestionItemId.Value != Guid.Empty)
        {
            query = query.Where(s => s.QuestionItemId == request.QuestionItemId.Value);
        }

        var submission = await query
            .OrderByDescending(s => s.SubmittedAt)
            .FirstOrDefaultAsync(cancellationToken);

        if (submission is null)
        {
            return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
        }

        if (submission.Shift is not null)
        {
            var isEnrolledInClass = await context.ClassEnrollments
                .AsNoTracking()
                .AnyAsync(
                    e => e.ClassId == submission.Shift.ClassId
                         && e.StudentId == request.StudentId
                         && e.Status == "enrolled",
                    cancellationToken);

            var hasParticipantRecord = !isEnrolledInClass && await context.InClassShiftParticipants
                .AsNoTracking()
                .AnyAsync(
                    p => p.ShiftId == submission.ShiftId && p.StudentId == request.StudentId,
                    cancellationToken);

            if (!isEnrolledInClass && !hasParticipantRecord)
            {
                return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.StudentNotEnrolled);
            }
        }

        var qInfo = await context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Where(q => q.Id == submission.QuestionId)
            .Select(q => new
            {
                q.Title,
                q.Content,
                q.QuestionTypeId,
                QuestionTypeCode = q.QuestionType != null ? q.QuestionType.Code : null,
                QuestionTypeName = q.QuestionType != null ? q.QuestionType.Name : null,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
            })
            .FirstOrDefaultAsync(cancellationToken);

        bool canViewScores = submission.Shift is not null
            && (submission.Shift.IsLocked
                || string.Equals(submission.Shift.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase));
        bool canViewLecturerNotes = canViewScores;

        var criteria = canViewScores
            ? await InClassCriterionScores.LoadAsync(context, submission.StudentId, [submission.Id], cancellationToken)
            : null;

        ResultSection? section = null;
        if (submission.Shift?.ResultSectionsJson is { } layout)
        {
            var assigned = await context.InClassShiftParticipants.AsNoTracking()
                .Where(p => p.ShiftId == submission.ShiftId && p.StudentId == submission.StudentId)
                .Select(p => p.AssignedQuestionIdsJson).FirstOrDefaultAsync(cancellationToken);
            section = ResultSection.Map(ResultSection.Read(layout), EnterInClassShiftCommandHandler.ParseGuidList(assigned))
                .GetValueOrDefault(submission.QuestionId);
        }

        var response = new InClassExamSubmissionResponse(
            submission.Id,
            submission.ShiftId,
            submission.StudentId,
            submission.Student?.FullName,
            submission.Student?.Email,
            submission.QuestionId,
            submission.Transcript,
            canViewScores ? submission.AiScore : null,
            canViewScores ? submission.AiFeedback : null,
            canViewScores ? submission.FinalScore : null,
            canViewLecturerNotes ? submission.LecturerNotes : null,
            submission.Status,
            submission.SubmittedAt,
            submission.GradedAt,
            qInfo?.Title,
            qInfo?.Content,
            submission.IsFollowUp,
            submission.ParentSubmissionId,
            submission.FollowUpIndex,
            submission.FollowUpPrompt,
            canViewScores ? submission.AiConfidenceScore : null,
            submission.Student?.StudentCode,
            submission.QuestionItemId,
            submission.QuestionItem?.OrderIndex,
            submission.ClozeAudio != null ? null : submission.QuestionItem?.PromptText,
            submission.InputModality,
            qInfo?.QuestionTypeId,
            qInfo?.QuestionTypeCode,
            qInfo?.QuestionTypeName,
            qInfo?.ArchetypeCode,
            submission.ClozeAudio != null
        )
        {
            Section = section,
            CriteriaScores = criteria?.GetValueOrDefault(submission.Id) ?? []
        };

        return Result<InClassExamSubmissionResponse>.Success(response);
    }
}
