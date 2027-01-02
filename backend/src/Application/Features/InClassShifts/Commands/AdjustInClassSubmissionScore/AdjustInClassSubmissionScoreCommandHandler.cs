using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.AdjustInClassSubmissionScore;

public sealed class AdjustInClassSubmissionScoreCommandHandler(
    IApplicationDbContext context,
    IValidator<AdjustInClassSubmissionScoreCommand> validator)
    : IRequestHandler<AdjustInClassSubmissionScoreCommand, Result<InClassExamSubmissionResponse>>
{
    public async Task<Result<InClassExamSubmissionResponse>> Handle(
        AdjustInClassSubmissionScoreCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<InClassExamSubmissionResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
        {
            return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        var submissionLookup = await context.InClassExamSubmissions
            .AsNoTracking()
            .Where(s => s.Id == request.SubmissionId)
            .Select(s => new { s.ShiftId, s.StudentId })
            .FirstOrDefaultAsync(cancellationToken);

        if (submissionLookup is null)
        {
            return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
        }

        if (request.ShiftId.HasValue && submissionLookup.ShiftId != request.ShiftId.Value)
        {
            return Result<InClassExamSubmissionResponse>.Failure($"NOT_FOUND: {InClassShiftErrors.SubmissionNotFound}");
        }

        return await context.ExecuteInClassSubmissionAsync(
            submissionLookup.ShiftId,
            submissionLookup.StudentId,
            async ct =>
            {
                if (context is DbContext efContext)
                {
                    efContext.ChangeTracker.Clear();
                }

                var submission = await context.InClassExamSubmissions
                    .Include(s => s.Shift)
                        .ThenInclude(sh => sh.Class)
                    .Include(s => s.Student)
                    .FirstOrDefaultAsync(s => s.Id == request.SubmissionId, ct);

                if (submission is null)
                {
                    return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
                }

                if (request.ShiftId.HasValue && submission.ShiftId != request.ShiftId.Value)
                {
                    return Result<InClassExamSubmissionResponse>.Failure($"NOT_FOUND: {InClassShiftErrors.SubmissionNotFound}");
                }

                if (submission.Shift.IsLocked || submission.Shift.Status == "FINALIZED")
                {
                    return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.ShiftLocked);
                }

                bool isAssigned = submission.Shift.Class.LecturerId == actor.Id;

                if (!isAssigned)
                {
                    return Result<InClassExamSubmissionResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
                }

                var participant = await context.InClassShiftParticipants
                    .FirstOrDefaultAsync(p => p.ShiftId == submission.ShiftId && p.StudentId == submission.StudentId, ct);
                if (participant?.Status == "SUSPENDED")
                    return Result<InClassExamSubmissionResponse>.Failure("CONFLICT: Không thể sửa điểm bài bị đình chỉ.");

                submission.FinalScore = Math.Round(request.FinalScore, 2, MidpointRounding.AwayFromZero);
                submission.LecturerNotes = request.LecturerNotes?.Trim();
                submission.Status = "AUDITED";
                submission.GradedAt = DateTime.UtcNow;


                if (participant is not null)
                {
                    var studentSubmissions = await context.InClassExamSubmissions
                        .AsNoTracking()
                        .Where(s => s.ShiftId == submission.ShiftId && s.StudentId == submission.StudentId && s.Id != submission.Id)
                        .ToListAsync(ct);

                    var allSubmissions = studentSubmissions.Append(submission).ToList();
                    var itemWeightsById = await InClassScoreAggregator.LoadItemWeightsByIdAsync(
                        context,
                        allSubmissions.Select(s => s.QuestionItemId),
                        ct);

                    var (totalAi, totalFinal) = InClassScoreAggregator.ComputeParticipantTotals(
                        allSubmissions,
                        itemWeightsById);

                    if (totalAi.HasValue)
                    {
                        participant.TotalAiScore = totalAi.Value;
                    }

                    if (totalFinal.HasValue)
                    {
                        participant.TotalFinalScore = totalFinal.Value;
                    }

                    if (string.Equals(participant.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase))
                    {
                        var assignedIds = InClassShiftPoolConfig.ParseGuidList(participant.AssignedQuestionIdsJson);
                        if (assignedIds.Count == 0 && participant.AssignedQuestionId.HasValue)
                        {
                            assignedIds.Add(participant.AssignedQuestionId.Value);
                        }

                        var multiItemIdsByQuestion = await InClassScoreAggregator.LoadMultiItemIdsByQuestionAsync(
                            context,
                            assignedIds,
                            ct);
                        var requiredSlots = InClassScoreAggregator.BuildRequiredMainSlots(
                            assignedIds,
                            multiItemIdsByQuestion);

                        var submittedMainSlots = allSubmissions
                            .Where(s => !s.IsFollowUp)
                            .Select(s => new InClassRequiredSlot(s.QuestionId, s.QuestionItemId))
                            .ToHashSet();
                        var allMainAnswered = requiredSlots.Count == 0 || requiredSlots.All(submittedMainSlots.Contains);
                        var allScored = allSubmissions.Count > 0 && allSubmissions.All(s =>
                            !string.Equals(s.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) &&
                            (s.FinalScore.HasValue || s.AiScore.HasValue));
                        if (allMainAnswered && allScored)
                        {
                            participant.Status = "GRADED";
                        }
                    }
                }

                await context.SaveChangesAsync(ct);

                var questionInfo = await context.PracticeQuestions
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
                    .FirstOrDefaultAsync(ct);

                var itemInfo = submission.QuestionItemId.HasValue
                    ? await context.PracticeQuestionItems
                        .AsNoTracking()
                        .Where(i => i.Id == submission.QuestionItemId.Value)
                        .Select(i => new { i.OrderIndex, i.PromptText })
                        .FirstOrDefaultAsync(ct)
                    : null;

                var response = new InClassExamSubmissionResponse(
                    submission.Id,
                    submission.ShiftId,
                    submission.StudentId,
                    submission.Student?.FullName,
                    submission.Student?.Email,
                    submission.QuestionId,
                    submission.Transcript,
                    submission.AiScore,
                    submission.AiFeedback,
                    submission.FinalScore,
                    submission.LecturerNotes,
                    submission.Status,
                    submission.SubmittedAt,
                    submission.GradedAt,
                    QuestionTitle: questionInfo?.Title,
                    QuestionContent: questionInfo?.Content,
                    IsFollowUp: submission.IsFollowUp,
                    ParentSubmissionId: submission.ParentSubmissionId,
                    FollowUpIndex: submission.FollowUpIndex,
                    FollowUpPrompt: submission.FollowUpPrompt,
                    AiConfidenceScore: submission.AiConfidenceScore,
                    StudentCode: submission.Student?.StudentCode,
                    QuestionItemId: submission.QuestionItemId,
                    QuestionItemOrderIndex: itemInfo?.OrderIndex,
                    QuestionItemPromptText: itemInfo?.PromptText,
                    InputModality: submission.InputModality,
                    QuestionTypeId: questionInfo?.QuestionTypeId,
                    QuestionTypeCode: questionInfo?.QuestionTypeCode,
                    QuestionTypeName: questionInfo?.QuestionTypeName,
                    ArchetypeCode: questionInfo?.ArchetypeCode
                );

                return Result<InClassExamSubmissionResponse>.Success(response);
            },
            cancellationToken);
    }
}
