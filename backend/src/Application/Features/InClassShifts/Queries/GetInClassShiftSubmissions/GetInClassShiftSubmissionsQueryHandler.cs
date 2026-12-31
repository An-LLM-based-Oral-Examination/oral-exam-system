using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSubmissions;

public sealed class GetInClassShiftSubmissionsQueryHandler(
    IApplicationDbContext context)
    : IRequestHandler<GetInClassShiftSubmissionsQuery, Result<IReadOnlyList<InClassExamSubmissionResponse>>>
{
    public async Task<Result<IReadOnlyList<InClassExamSubmissionResponse>>> Handle(
        GetInClassShiftSubmissionsQuery request,
        CancellationToken cancellationToken)
    {
        var shift = await context.InClassExamShifts
            .AsNoTracking()
            .Include(s => s.Class)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<IReadOnlyList<InClassExamSubmissionResponse>>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
        {
            return Result<IReadOnlyList<InClassExamSubmissionResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        if (actor.Role == UserRole.Lecturer)
        {
            bool isAssigned = shift.Class.LecturerId == actor.Id;

            if (!isAssigned)
            {
                return Result<IReadOnlyList<InClassExamSubmissionResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }

        var rawSubmissions = await context.InClassExamSubmissions
            .AsNoTracking()
            .Include(s => s.Student)
            .Include(s => s.QuestionItem)
            .Where(s => s.ShiftId == request.ShiftId)
            .OrderByDescending(s => s.SubmittedAt)
            .ToListAsync(cancellationToken);

        var questionIds = rawSubmissions
            .Select(s => s.QuestionId)
            .Distinct()
            .ToList();

        var questionMap = new Dictionary<Guid, (string Title, string Content, Guid? QuestionTypeId, string? QuestionTypeCode, string? QuestionTypeName, string? ArchetypeCode)>();
        if (questionIds.Count > 0)
        {
            var practiceQs = await context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Where(q => questionIds.Contains(q.Id))
                .Select(q => new
                {
                    q.Id,
                    q.Title,
                    q.Content,
                    q.QuestionTypeId,
                    QuestionTypeCode = q.QuestionType != null ? q.QuestionType.Code : null,
                    QuestionTypeName = q.QuestionType != null ? q.QuestionType.Name : null,
                    ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
                })
                .ToListAsync(cancellationToken);

            foreach (var pq in practiceQs)
            {
                questionMap[pq.Id] = (pq.Title, pq.Content, pq.QuestionTypeId, pq.QuestionTypeCode, pq.QuestionTypeName, pq.ArchetypeCode);
            }
        }

        var submissions = rawSubmissions
            .Select(s =>
            {
                questionMap.TryGetValue(s.QuestionId, out var qInfo);
                return new InClassExamSubmissionResponse(
                    s.Id,
                    s.ShiftId,
                    s.StudentId,
                    s.Student != null ? s.Student.FullName : null,
                    s.Student != null ? s.Student.Email : null,
                    s.QuestionId,
                    s.Transcript,
                    s.AiScore,
                    s.AiFeedback,
                    s.FinalScore,
                    s.LecturerNotes,
                    s.Status,
                    s.SubmittedAt,
                    s.GradedAt,
                    qInfo.Title,
                    qInfo.Content,
                    s.IsFollowUp,
                    s.ParentSubmissionId,
                    s.FollowUpIndex,
                    s.FollowUpPrompt,
                    s.AiConfidenceScore,
                    s.Student?.StudentCode,
                    s.QuestionItemId,
                    s.QuestionItem?.OrderIndex,
                    s.QuestionItem?.PromptText,
                    s.InputModality,
                    qInfo.QuestionTypeId,
                    qInfo.QuestionTypeCode,
                    qInfo.QuestionTypeName,
                    qInfo.ArchetypeCode,
            s.ClozeAudio != null
                );
            })
            .ToList();

        return Result<IReadOnlyList<InClassExamSubmissionResponse>>.Success(submissions);
    }
}
