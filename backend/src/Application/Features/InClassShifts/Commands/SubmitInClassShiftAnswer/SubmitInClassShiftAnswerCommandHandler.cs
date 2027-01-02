using System.IO;
using OralExamination.Application.Common;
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
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;

public sealed class SubmitInClassShiftAnswerCommandHandler(
    IApplicationDbContext context,
    IGradingQueueChannel gradingQueueChannel,
    IValidator<SubmitInClassShiftAnswerCommand> validator,
    IInClassShiftSecurityMonitor? securityMonitor = null,
    ISpeechToTextService? speech = null)
    : IRequestHandler<SubmitInClassShiftAnswerCommand, Result<SubmitInClassAnswerResponse>>
{
    public async Task<Result<SubmitInClassAnswerResponse>> Handle(
        SubmitInClassShiftAnswerCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<SubmitInClassAnswerResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        if (securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, request.ShiftId, cancellationToken);
        }

        var outcome = await context.ExecuteInClassSubmissionWithSnapshotAsync(
            request.ShiftId,
            request.StudentId,
            request.QuestionId,
            request.IsFollowUp ? request.FollowUpIndex : 0,
            request.QuestionItemId,
            (snapshot, ct) => HandleSerialized(request, snapshot, ct),
            cancellationToken);

        // External queue writes must not run inside the retryable database transaction.
        if (outcome.ExpiredParticipant is not null)
        {
            await InClassShiftAutoSubmit.FinalizeParticipantAsync(
                context,
                gradingQueueChannel,
                outcome.ExpiredParticipant,
                cancellationToken);
            return outcome.Result;
        }

        if (outcome.SubmitMissingForClosedShift)
        {
            await InClassShiftAutoSubmit.SubmitMissingAsync(
                context,
                gradingQueueChannel,
                cancellationToken,
                request.ShiftId,
                respectClosedGrace: true);
        }

        if (outcome.GradingTask is not null)
        {
            await gradingQueueChannel.EnqueueAsync(outcome.GradingTask, cancellationToken);
        }

        return outcome.Result;
    }

    private async Task<SubmissionMutationOutcome> HandleSerialized(
        SubmitInClassShiftAnswerCommand request,
        InClassSubmissionSnapshot? snapshot,
        CancellationToken cancellationToken)
    {
        var effectiveFollowUpIndex = request.IsFollowUp ? request.FollowUpIndex : 0;

        if (snapshot is null)
        {
            return Failure(InClassShiftErrors.ShiftNotFound);
        }

        if (!snapshot.ClassIsOperational)
        {
            return Failure(InClassShiftErrors.ClassNotFound);
        }

        var utcNow = DateTime.UtcNow;
        var shiftStatus = snapshot.Status;
        var shiftUpdatedAt = snapshot.UpdatedAt;
        if (!snapshot.IsLocked && InClassShiftLifecycle.IsClosable(shiftStatus) && utcNow >= snapshot.EndTime)
        {
            var trackedShift = await context.InClassExamShifts
                .FirstOrDefaultAsync(s => s.Id == snapshot.ShiftId, cancellationToken);
            if (trackedShift is not null && InClassShiftLifecycle.TryCloseIfDue(trackedShift, utcNow))
            {
                await context.SaveChangesAsync(cancellationToken);
                shiftStatus = trackedShift.Status;
                shiftUpdatedAt = trackedShift.UpdatedAt;
            }
        }

        var closed = shiftStatus is "CLOSED" or "ENDED";
        if (closed)
        {
            securityMonitor?.ClearShiftHolds(snapshot.ShiftId);
        }

        if (snapshot.IsLocked || shiftStatus == "FINALIZED")
        {
            return Failure(InClassShiftErrors.ShiftLocked);
        }

        var canAcceptLateAnswer = closed && (utcNow - (shiftUpdatedAt ?? snapshot.EndTime) <= InClassShiftLifecycle.ClosedAnswerGrace);
        if (closed && !canAcceptLateAnswer)
        {
            return Failure(InClassShiftErrors.ShiftClosed);
        }

        if (!closed && shiftStatus != "IN_PROGRESS")
        {
            return Failure(InClassShiftErrors.ShiftNotOpen);
        }

        var participant = snapshot.Participant;
        if (participant is null)
        {
            return Failure(InClassShiftErrors.ParticipantNotFound);
        }

        if (!closed &&
            securityMonitor is not null &&
            securityMonitor.IsParticipantOnHold(snapshot.ShiftId, request.StudentId, out var holdReason))
        {
            return Failure(InClassShiftErrors.BuildParticipantOnHoldError(holdReason));
        }

        // Khóa vĩnh viễn sau POST /finish hoặc khi participant đã ở trạng thái kết thúc/vắng mặt.
        if (participant.FinishedAt.HasValue ||
            string.Equals(participant.Status, "GRADED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(participant.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(participant.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
            (participant.Status == "SUSPENDED" || string.Equals(participant.Status, "ABSENT", StringComparison.OrdinalIgnoreCase)))
        {
            return Failure($"CONFLICT: {InClassShiftErrors.AlreadyParticipated}");
        }

        // Kẹp hạn chót cá nhân theo Min(JoinedAt + ExamDurationMinutes, shift.EndTime) + ClosedAnswerGrace (2 phút).
        var personalEndsAt = InClassShiftLifecycle.GetPersonalExamEndsAt(
            participant.PartClockStart ?? participant.JoinedAt,
            snapshot.ExamDurationMinutes,
            snapshot.EndTime);
        if (utcNow > personalEndsAt.Add(InClassShiftLifecycle.ClosedAnswerGrace))
        {
            return new SubmissionMutationOutcome(
                Result<SubmitInClassAnswerResponse>.Failure(InClassShiftErrors.ExamTimeExpired),
                ExpiredParticipant: participant);
        }

        if (!request.IsFollowUp && (request.ParentSubmissionId.HasValue || request.FollowUpIndex != 0))
        {
            return Failure(InClassShiftErrors.InvalidFollowUpRequest);
        }

        if (request.IsFollowUp && (!snapshot.HasFollowUp || snapshot.MaxFollowUpQuestions <= 0))
        {
            return Failure(InClassShiftErrors.FollowUpDisabled);
        }

        if (request.IsFollowUp &&
            (request.FollowUpIndex < 1 || request.FollowUpIndex > snapshot.MaxFollowUpQuestions))
        {
            return Failure(InClassShiftErrors.InvalidFollowUpIndex);
        }

        if (request.IsFollowUp)
        {
            if (!request.ParentSubmissionId.HasValue)
            {
                return Failure(InClassShiftErrors.InvalidFollowUpParent);
            }

            var followUpParent = await context.InClassExamSubmissions
                .AsNoTracking()
                .FirstOrDefaultAsync(s =>
                    s.Id == request.ParentSubmissionId.Value &&
                    s.ShiftId == snapshot.ShiftId &&
                    s.StudentId == request.StudentId &&
                    s.QuestionId == request.QuestionId,
                    cancellationToken);

            if (followUpParent is null ||
                followUpParent.FollowUpIndex != request.FollowUpIndex - 1 ||
                string.IsNullOrWhiteSpace(followUpParent.FollowUpPrompt))
            {
                return Failure(InClassShiftErrors.InvalidFollowUpParent);
            }
        }

        // 1. Chặn nộp trùng lặp cùng 1 câu hỏi / lượt follow-up trong cùng 1 ca thi
        var existingSubmission = snapshot.ExistingSubmission;
        var normalizedTranscript = request.TranscriptText.Trim();
        if (request.SaveWritingDraft && existingSubmission is not null)
            return Failure(InClassShiftErrors.DuplicateSubmission);

        if (existingSubmission is not null)
        {
            // Tuyệt đối không cho phép ghi đè bài nộp trống (Transcript == "") sinh ra từ POST /finish hoặc auto-submit.
            if (string.IsNullOrWhiteSpace(existingSubmission.Transcript))
            {
                return Failure($"CONFLICT: {InClassShiftErrors.AlreadyParticipated}");
            }

            var original = existingSubmission.QuestionItemId.HasValue
                ? await context.InClassExamSubmissions.Where(s => s.Id == existingSubmission.Id)
                    .Select(s => s.ClozeAudio).FirstOrDefaultAsync(cancellationToken)
                : null;
            if (original != null
                ? request.ClozeAudio != null && original.SequenceEqual(request.ClozeAudio)
                : request.ClozeAudio == null && string.Equals(existingSubmission.Transcript, normalizedTranscript, StringComparison.Ordinal))
            {
                return Success(new SubmitInClassAnswerResponse(
                    existingSubmission.Id,
                    existingSubmission.ShiftId,
                    existingSubmission.StudentId,
                    existingSubmission.QuestionId,
                    existingSubmission.Status,
                    existingSubmission.SubmittedAt,
                    existingSubmission.IsFollowUp,
                    existingSubmission.ParentSubmissionId,
                    existingSubmission.FollowUpIndex,
                    existingSubmission.QuestionItemId,
                    existingSubmission.InputModality));
            }

            return Failure(InClassShiftErrors.DuplicateSubmission);
        }

        if (string.Equals(participant.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) && !request.IsFollowUp)
        {
            return Failure($"CONFLICT: {InClassShiftErrors.AlreadyParticipated}");
        }

        // 2. Nếu hệ thống đã phân bổ câu hỏi cho sinh viên khi vào ca thi, bắt buộc phải nộp đúng trong tập câu hỏi được giao
        var assignedQuestionIds = EnterInClassShiftCommandHandler.ParseGuidList(participant.AssignedQuestionIdsJson);
        if (assignedQuestionIds.Count == 0 && participant.AssignedQuestionId.HasValue)
        {
            assignedQuestionIds.Add(participant.AssignedQuestionId.Value);
        }

        if (assignedQuestionIds.Count > 0 && !assignedQuestionIds.Contains(request.QuestionId))
        {
            return Failure(InClassShiftErrors.QuestionMismatch);
        }

        // 3. Kiểm tra câu hỏi nộp lên bắt buộc phải tồn tại, đã được duyệt (APPROVED) trong PracticeQuestions của môn học (cô lập R8)
        var slots = InClassBlueprint.Read(snapshot.ResultSectionsJson);
        var position = assignedQuestionIds.IndexOf(request.QuestionId);
        if (!InClassBlueprint.Allows(slots, position,
            (utcNow - (participant.PartClockStart ?? participant.JoinedAt)).TotalSeconds)
            || (slots.Length > 0 && slots[position].Order <= (participant.ClosedPartCount ?? 0)))
            return Failure("Câu hỏi nằm ngoài thời gian làm bài của phần thi.");

        if (!snapshot.IsValidQuestion)
        {
            return Failure(InClassShiftErrors.InvalidCourseQuestion);
        }

        // The locked snapshot already verified the question and course. Only typed
        // questions and questions with items need the full modality metadata.
        var targetQuestion = snapshot.StandardOralInputMode != null
            ? new PracticeQuestion { Id = request.QuestionId }
            : await context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Include(q => q.Course)
                .AsSplitQuery()
                .FirstOrDefaultAsync(q => q.Id == request.QuestionId, cancellationToken);

        if (targetQuestion is null)
        {
            return Failure(InClassShiftErrors.InvalidCourseQuestion);
        }

        if (request.SaveWritingDraft)
        {
            if (targetQuestion.QuestionType?.ArchetypeCode != QuestionArchetype.TextWriting ||
                request.IsFollowUp || request.QuestionItemId.HasValue || closed || utcNow >= personalEndsAt)
                return Failure("VALIDATION: Không thể lưu nháp cho câu hỏi này.");

            var owner = await context.InClassShiftParticipants.SingleAsync(
                x => x.ShiftId == request.ShiftId && x.StudentId == request.StudentId, cancellationToken);
            var drafts = owner.ReadWritingDrafts();
            if (normalizedTranscript.Length == 0) drafts.Remove(request.QuestionId);
            else drafts[request.QuestionId] = normalizedTranscript;
            owner.WritingDraftsJson = drafts.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(drafts);
            await context.SaveChangesAsync(cancellationToken);
            return Success(new SubmitInClassAnswerResponse(Guid.Empty, request.ShiftId, request.StudentId,
                request.QuestionId, "DRAFT", utcNow, InputModality: "TEXT"));
        }

        var isWord = targetQuestion.QuestionType?.ArchetypeCode == QuestionArchetype.OralClozeReadAloud && targetQuestion.Items.Count > 0;
        if (isWord && (request.InputModality == "TEXT" || !request.QuestionItemId.HasValue || !WebCloze.Valid(request.ClozeAudio)))
            return Failure("UNPROCESSABLE: INVALID_QUESTION_ITEM: Cần bản ghi âm riêng cho từng từ.");
        var (resolvedModality, modalityError) = PracticeQuestionDtoHelper.ResolveAndValidateSubmissionModalityAndItem(
            targetQuestion,
            request.QuestionItemId,
            request.InputModality,
            isWord ? null : normalizedTranscript,
            request.StudentId,
            snapshot.StandardOralInputMode ?? targetQuestion.Course?.ExamInputMode, allowClozePerItem: true);

        if (modalityError is not null)
        {
            return Failure(modalityError);
        }

        var questionArchetype = targetQuestion.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;
        if (isWord)
        {
            if (resolvedModality != "VOICE" || !request.QuestionItemId.HasValue ||
                !WebCloze.Valid(request.ClozeAudio) || speech is null || request.IsFollowUp)
                return Failure("VALIDATION: Cần bản ghi âm riêng cho từng từ.");
            using var input = new MemoryStream(request.ClozeAudio!);
            var result = await speech.TranscribeDetailedAsync(input, WebCloze.FileName(request.ClozeAudio!), null, cancellationToken);
            normalizedTranscript = (string.IsNullOrWhiteSpace(result.RawText) ? result.Text : result.RawText).Trim();
            if (normalizedTranscript.Length == 0) return Failure(InClassShiftErrors.EmptyTranscript);
        }
        if (request.IsFollowUp &&
            (request.QuestionItemId.HasValue || InClassScoreAggregator.DoesArchetypeForbidFollowUp(questionArchetype)))
        {
            return Failure("VALIDATION: ARCHETYPE_FOLLOW_UP_FORBIDDEN: Dạng bài này không hỗ trợ câu hỏi phụ (Follow-up).");
        }

        // Cam kết Zero-R2 Invariant: Tuyệt đối KHÔNG lưu file ghi âm R2, chỉ lưu TranscriptText (Persist-First < 100ms)
        var submission = new InClassExamSubmission
        {
            Id = Guid.NewGuid(),
            ShiftId = snapshot.ShiftId,
            StudentId = request.StudentId,
            QuestionId = request.QuestionId,
            QuestionItemId = request.QuestionItemId,
            InputModality = resolvedModality,
            IsFollowUp = request.IsFollowUp,
            ParentSubmissionId = request.ParentSubmissionId,
            FollowUpIndex = effectiveFollowUpIndex,
            ClozeAudio = isWord ? request.ClozeAudio : null,
            Transcript = normalizedTranscript,
            Status = "SUBMITTED",
            SubmittedAt = utcNow
        };

        var followUpEnabled = snapshot.HasFollowUp
            && snapshot.MaxFollowUpQuestions > 0
            && !request.QuestionItemId.HasValue
            && !InClassScoreAggregator.DoesArchetypeForbidFollowUp(questionArchetype);
        var currentTurnRequiresFollowUp = followUpEnabled && effectiveFollowUpIndex < snapshot.MaxFollowUpQuestions;
        string nextParticipantStatus;

        var isSingleMultiItemUnassigned = assignedQuestionIds.Count == 0
            && string.Equals(questionArchetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase)
            && targetQuestion.Items is { Count: > 1 };

        if ((assignedQuestionIds.Count == 0 && !isSingleMultiItemUnassigned) ||
            (assignedQuestionIds.Count == 1 && snapshot.StandardOralInputMode != null && !request.IsFollowUp))
        {
            nextParticipantStatus = currentTurnRequiresFollowUp ? "IN_PROGRESS" : "SUBMITTED";
        }
        else
        {
            var effectiveQuestionIds = assignedQuestionIds.Count > 0
                ? assignedQuestionIds
                : [request.QuestionId];

            var multiItemIdsByQuestion = await InClassScoreAggregator.LoadMultiItemIdsByQuestionAsync(
                context,
                effectiveQuestionIds,
                cancellationToken);

            var requiredMainSlots = InClassScoreAggregator.BuildRequiredMainSlots(
                effectiveQuestionIds,
                multiItemIdsByQuestion);

            var existingStudentSubs = await context.InClassExamSubmissions
                .AsNoTracking()
                .Where(s => s.ShiftId == snapshot.ShiftId && s.StudentId == request.StudentId)
                .Select(s => new
                {
                    s.QuestionId,
                    s.QuestionItemId,
                    s.IsFollowUp,
                    s.FollowUpIndex,
                    s.Status,
                    s.FollowUpPrompt
                })
                .ToListAsync(cancellationToken);

            var allTurns = existingStudentSubs
                .Append(new
                {
                    submission.QuestionId,
                    submission.QuestionItemId,
                    submission.IsFollowUp,
                    submission.FollowUpIndex,
                    submission.Status,
                    submission.FollowUpPrompt
                })
                .ToList();

            var submittedMainSlotKeys = allTurns
                .Where(s => !s.IsFollowUp)
                .Select(s => new InClassRequiredSlot(s.QuestionId, s.QuestionItemId))
                .ToHashSet();

            var allMainSubmitted = requiredMainSlots.All(submittedMainSlotKeys.Contains);

            var anyQuestionHasPendingFollowUpWork = false;
            if (snapshot.HasFollowUp && snapshot.MaxFollowUpQuestions > 0 && allMainSubmitted)
            {
                var archetypesByQuestionId = await context.PracticeQuestions
                    .AsNoTracking()
                    .Include(q => q.QuestionType)
                    .Where(q => effectiveQuestionIds.Contains(q.Id))
                    .ToDictionaryAsync(
                        q => q.Id,
                        q => q.QuestionType != null ? q.QuestionType.ArchetypeCode : QuestionArchetype.OralStandard,
                        cancellationToken);

                var turnsByQuestion = allTurns.GroupBy(s => s.QuestionId).ToDictionary(g => g.Key, g => g.ToList());
                foreach (var qid in effectiveQuestionIds)
                {
                    var qArch = archetypesByQuestionId.GetValueOrDefault(qid, QuestionArchetype.OralStandard);
                    if (InClassScoreAggregator.DoesArchetypeForbidFollowUp(qArch) || multiItemIdsByQuestion.ContainsKey(qid))
                    {
                        continue;
                    }

                    if (!turnsByQuestion.TryGetValue(qid, out var qTurns) || qTurns.Count == 0)
                    {
                        anyQuestionHasPendingFollowUpWork = true;
                        break;
                    }

                    var latestTurn = qTurns.OrderByDescending(t => t.FollowUpIndex).First();
                    if (latestTurn.FollowUpIndex >= snapshot.MaxFollowUpQuestions)
                    {
                        continue;
                    }

                    var isFinishedWithNoFollowUp =
                        !string.Equals(latestTurn.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) &&
                        string.IsNullOrWhiteSpace(latestTurn.FollowUpPrompt);
                    if (!isFinishedWithNoFollowUp)
                    {
                        anyQuestionHasPendingFollowUpWork = true;
                        break;
                    }
                }
            }

            nextParticipantStatus = (allMainSubmitted && !currentTurnRequiresFollowUp && !anyQuestionHasPendingFollowUpWork)
                ? "SUBMITTED"
                : "IN_PROGRESS";
        }

        var updatedParticipantStatus = string.Equals(participant.Status, nextParticipantStatus, StringComparison.Ordinal)
            ? null
            : nextParticipantStatus;

        await context.PersistInClassSubmissionAtomicAsync(
            submission,
            participant,
            updatedParticipantStatus,
            cancellationToken);


        // Đẩy vào hàng đợi BoundedChannel (1,000 slots RAM) để GradingQueueWorker chấm ngầm bất đồng bộ
        var gradingTask = new GradingTask
        {
            AnswerId = submission.Id,
            SessionId = snapshot.ShiftId,
            StudentId = request.StudentId,
            QuestionId = request.QuestionId,
            AnswerText = submission.Transcript,
            IsFollowUp = request.IsFollowUp,
            ParentAnswerId = request.ParentSubmissionId,
            TaskType = "InClass",
            InClassSubmissionId = submission.Id,
            QuestionItemId = submission.QuestionItemId,
            InputModality = submission.InputModality
        };

        var response = new SubmitInClassAnswerResponse(
            submission.Id,
            snapshot.ShiftId,
            request.StudentId,
            request.QuestionId,
            submission.Status,
            submission.SubmittedAt,
            submission.IsFollowUp,
            submission.ParentSubmissionId,
            submission.FollowUpIndex,
            submission.QuestionItemId,
            submission.InputModality
        );

        return new SubmissionMutationOutcome(
            Result<SubmitInClassAnswerResponse>.Success(response),
            GradingTask: gradingTask,
            SubmitMissingForClosedShift: closed);
    }

    private static SubmissionMutationOutcome Failure(string error) =>
        new(Result<SubmitInClassAnswerResponse>.Failure(error));

    private static SubmissionMutationOutcome Success(SubmitInClassAnswerResponse response) =>
        new(Result<SubmitInClassAnswerResponse>.Success(response));

    private sealed record SubmissionMutationOutcome(
        Result<SubmitInClassAnswerResponse> Result,
        GradingTask? GradingTask = null,
        bool SubmitMissingForClosedShift = false,
        InClassShiftParticipant? ExpiredParticipant = null);
}
