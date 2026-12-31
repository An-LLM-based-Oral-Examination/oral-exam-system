using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;

public sealed class FinalizeInClassShiftGradesCommandHandler(
    IApplicationDbContext context,
    IGradingQueueChannel? gradingQueue = null)
    : IRequestHandler<FinalizeInClassShiftGradesCommand, Result<FinalizeInClassGradesResponse>>
{
    public async Task<Result<FinalizeInClassGradesResponse>> Handle(
        FinalizeInClassShiftGradesCommand request,
        CancellationToken cancellationToken)
    {
        var outcome = await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: false,
            async ct =>
            {
                var actor = await context.Users
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, ct);

                if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized),
                        ShouldAutoSubmit: false);
                }

                var shift = await context.InClassExamShifts
                    .Include(s => s.Class)
                        .ThenInclude(c => c.Course)
                    .Include(s => s.Participants)
                    .Include(s => s.Submissions)
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift is null)
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.ShiftNotFound),
                        ShouldAutoSubmit: false);
                }

                bool isAssigned = shift.Class.LecturerId == actor.Id;

                if (!isAssigned)
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized),
                        ShouldAutoSubmit: false);
                }

                if (shift.IsLocked || shift.Status == "FINALIZED")
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.ShiftLocked),
                        ShouldAutoSubmit: false);
                }

                var nowUtc = DateTime.UtcNow;
                var transitionedToClosed = InClassShiftLifecycle.TryCloseIfDue(shift, nowUtc);
                if (transitionedToClosed)
                {
                    // Lưu trạng thái CLOSED ngay trước khi kiểm tra bài chờ chấm để ca hết giờ không bị bật ngược về IN_PROGRESS.
                    await context.SaveChangesAsync(ct);
                }

                if (shift.Status != "CLOSED")
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.ShiftMustBeClosedBeforeFinalizing),
                        ShouldAutoSubmit: false);
                }

                var allAssignedQuestionIds = shift.Participants
                    .Where(p => p.Status is not ("ABSENT" or "SUSPENDED"))
                    .SelectMany(p =>
                    {
                        var ids = EnterInClassShiftCommandHandler.ParseGuidList(p.AssignedQuestionIdsJson);
                        if (ids.Count == 0 && p.AssignedQuestionId.HasValue)
                        {
                            ids.Add(p.AssignedQuestionId.Value);
                        }
                        return ids;
                    })
                    .Distinct()
                    .ToList();

                var multiItemIdsByQuestion = await InClassScoreAggregator.LoadMultiItemIdsByQuestionAsync(
                    context,
                    allAssignedQuestionIds,
                    ct);

                var itemWeightsById = await InClassScoreAggregator.LoadItemWeightsByIdAsync(
                    context,
                    shift.Submissions.Select(s => s.QuestionItemId),
                    ct);

                var suspended = shift.Participants.Where(p => p.Status == "SUSPENDED").Select(p => p.StudentId).ToHashSet();
                var hasPendingSubmission = shift.Submissions.Any(submission =>
                    !suspended.Contains(submission.StudentId) && !submission.FinalScore.HasValue);
                var hasIncompleteParticipant = shift.Participants
                    .Where(participant => participant.Status is not ("ABSENT" or "SUSPENDED"))
                    .Any(participant =>
                    {
                        var assignedIds = EnterInClassShiftCommandHandler.ParseGuidList(participant.AssignedQuestionIdsJson);
                        if (assignedIds.Count == 0 && participant.AssignedQuestionId.HasValue)
                        {
                            assignedIds.Add(participant.AssignedQuestionId.Value);
                        }

                        if (assignedIds.Count == 0)
                        {
                            return !shift.Submissions.Any(submission =>
                                submission.StudentId == participant.StudentId && !submission.IsFollowUp);
                        }

                        var requiredSlots = InClassScoreAggregator.BuildRequiredMainSlots(
                            assignedIds,
                            multiItemIdsByQuestion);

                        var submittedMainSlots = shift.Submissions
                            .Where(submission => submission.StudentId == participant.StudentId && !submission.IsFollowUp)
                            .Select(submission => new InClassRequiredSlot(submission.QuestionId, submission.QuestionItemId))
                            .ToHashSet();

                        return requiredSlots.Any(slot => !submittedMainSlots.Contains(slot));
                    });

                if (hasPendingSubmission || hasIncompleteParticipant)
                {
                    return new FinalizeOutcome(
                        Result<FinalizeInClassGradesResponse>.Failure(InClassShiftErrors.PendingGradingBeforeFinalizing),
                        ShouldAutoSubmit: transitionedToClosed);
                }

                foreach (var participant in shift.Participants)
                {
                    if (participant.Status is "ABSENT" or "SUSPENDED")
                    {
                        continue;
                    }

                    var studentSubs = shift.Submissions
                        .Where(submission => submission.StudentId == participant.StudentId)
                        .ToList();

                    var (_, computedFinal) = InClassScoreAggregator.ComputeParticipantTotals(
                        studentSubs,
                        itemWeightsById);

                    participant.TotalFinalScore = computedFinal ?? 0m;
                    participant.Status = "FINALIZED";
                    participant.FinishedAt ??= nowUtc;
                }

                shift.Status = "FINALIZED";
                shift.IsLocked = true;
                shift.FinalizedAt = nowUtc;
                shift.UpdatedAt = nowUtc;

                await context.SaveChangesAsync(ct);

                var response = new FinalizeInClassGradesResponse(
                    shift.Id,
                    shift.ShiftName,
                    shift.Status,
                    shift.IsLocked,
                    shift.FinalizedAt
                );

                return new FinalizeOutcome(
                    Result<FinalizeInClassGradesResponse>.Success(response),
                    ShouldAutoSubmit: false);
            },
            cancellationToken);

        if (outcome.ShouldAutoSubmit)
        {
            await InClassShiftAutoSubmit.SubmitMissingAsync(
                context,
                gradingQueue,
                cancellationToken,
                request.ShiftId,
                respectClosedGrace: false);
        }

        return outcome.Result;
    }

    private sealed record FinalizeOutcome(
        Result<FinalizeInClassGradesResponse> Result,
        bool ShouldAutoSubmit);
}
