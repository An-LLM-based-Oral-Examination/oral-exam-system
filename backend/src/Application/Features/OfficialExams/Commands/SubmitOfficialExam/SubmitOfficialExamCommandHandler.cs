using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;

public sealed class SubmitOfficialExamCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<SubmitOfficialExamCommand, Result<SubmitOfficialExamResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<SubmitOfficialExamResponse>> Handle(
        SubmitOfficialExamCommand request,
        CancellationToken cancellationToken)
    {
        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<SubmitOfficialExamResponse>> HandleLockedAsync(
        SubmitOfficialExamCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(x => x.Submissions)
                .ThenInclude(s => s.RecordingTakes)
            .Include(x => x.SessionSet)
            .Include(x => x.SectionStates)
            .Include(x => x.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(x => x.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        var student = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == ticket.StudentId, cancellationToken);

        if (ticket.StudentId != request.ActorUserId ||
            (student is not null && (student.Role != UserRole.Student || !student.IsActive)))
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
        if (deviceError is not null)
        {
            return Result<SubmitOfficialExamResponse>.Failure(deviceError);
        }

        if (ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY") && !request.FinalizePerTurn)
            return Result<SubmitOfficialExamResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");

        if (ticket.IsLocked)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (ticket.Status is ExamTicketStatus.Audited or ExamTicketStatus.Published)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
        }

        if (ticket.SubmittedAt.HasValue && ticket.Submissions.Count > 0)
        {
            var replayRequiredAnswers = await OfficialExamReconciliation05AHelper.BuildManifestForTicketAsync(
                context,
                ticket,
                preloadedIncidents: null,
                cancellationToken);
            return Result<SubmitOfficialExamResponse>.Success(new SubmitOfficialExamResponse(
                ticket.Id,
                ticket.Status,
                ticket.SubmittedAt.Value,
                ticket.Submissions.Count,
                IsKioskLocked: true,
                RequiredAnswers: replayRequiredAnswers));
        }

        if (ticket.Status == ExamTicketStatus.Locked)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        var recoveries = await context.OperationalIncidents().Where(i => i.TicketId == ticket.Id).ToListAsync(cancellationToken);
        if (ticket.PendingAnswerCount > 0)
            return Result<SubmitOfficialExamResponse>.Failure("CONFLICT: PENDING_ANSWER_SYNC");
        if (recoveries.Any(i => i.Status is "OPEN" or "FORWARDED" or "UPLOAD_REJECTED" || (i.Status == "LATE_ALLOWED" && i.QuestionId != null)))
            return Result<SubmitOfficialExamResponse>.Failure("CONFLICT: UNRESOLVED_EXAM_INCIDENT");

        var now = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);

        var shift = await context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, cancellationToken);
        if (shift is not null)
        {
            var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(shift, now, ticket);
            if (shiftWindowError is not null)
            {
                return Result<SubmitOfficialExamResponse>.Failure(shiftWindowError);
            }
        }

        if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
        }

        if (shift?.EndTime > now &&
            await RecoveryGate.HasUnfinishedDialogueAsync(context, ticket, ticket.SessionSet.ExamSetId, now, cancellationToken))
            return Result<SubmitOfficialExamResponse>.Failure("CONFLICT: ROLEPLAY_IN_PROGRESS");

        var examSetQuestions = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(x => x.StructureSlot)
            .Where(x => x.ExamSetId == ticket.SessionSet.ExamSetId)
            .OrderBy(x => x.OrderIndex)
            .ToListAsync(cancellationToken);

        var expectedQuestionIds = examSetQuestions
            .Select(x => x.ExamQuestionId)
            .ToList();

        if (request.FinalizePerTurn && request.Answers is { Count: > 0 })
        {
            return Result<SubmitOfficialExamResponse>.Failure(
                "BAD_REQUEST: Chế độ chốt bài theo từng lượt (finalizePerTurn = true) không chấp nhận danh sách answers nộp gộp.");
        }

        // Per-turn finalize mode: student already submitted main/follow-up turns via PUT .../questions/{id}/answers
        // hoặc Desktop Kiosk chốt bài tường minh theo chế độ per-turn (kể cả ca biên 0 câu khi hết giờ/nộp trắng bài).
        var hasPerTurnSubmissions = ticket.Submissions.Any(s => !s.IsFollowUp);
        if (hasPerTurnSubmissions && !request.FinalizePerTurn && request.Answers is { Count: > 0 })
        {
            return Result<SubmitOfficialExamResponse>.Failure(
                "BAD_REQUEST: Vé thi đã có bài nộp theo từng lượt; vui lòng chốt bài với finalizePerTurn = true và không gửi kèm danh sách answers nộp gộp.");
        }

        var hasEmptyAnswers = request.Answers is null || request.Answers.Count == 0;
        var isPerTurnFinalize = hasEmptyAnswers
            && (request.FinalizePerTurn || ticket.SectionStates.Count > 0);
        if (hasPerTurnSubmissions || isPerTurnFinalize)
        {
            if (expectedQuestionIds.Count == 0)
            {
                return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.ExamSetNoQuestions);
            }

            // Chốt toàn bộ bản nháp writing-draft (grading_status = 'draft' -> 'pending') và đưa vào hàng đợi chấm điểm
            var draftSubmissions = ticket.Submissions
                .Where(s => string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (draftSubmissions.Count > 0)
            {
                var draftIds = draftSubmissions.Select(d => d.Id).ToList();
                var existingDraftJobIds = (await context.GradingJobs
                    .AsNoTracking()
                    .Where(j => draftIds.Contains(j.SubmissionId))
                    .Select(j => j.SubmissionId)
                    .ToListAsync(cancellationToken))
                    .ToHashSet();

                foreach (var draft in draftSubmissions)
                {
                    draft.GradingStatus = "pending";
                    draft.SubmittedAt = now;
                    if (!existingDraftJobIds.Contains(draft.Id))
                    {
                        context.GradingJobs.Add(new GradingJob
                        {
                            Id = Guid.NewGuid(),
                            SubmissionId = draft.Id,
                            Status = "pending",
                            AttemptCount = 0,
                            NextAttemptAt = now,
                            CreatedAt = now,
                            UpdatedAt = now
                        });
                    }
                }
            }

            var answeredMainPairs = ticket.Submissions
                .Where(s => !s.IsFollowUp)
                .Select(s => (s.ExamQuestionId, s.QuestionItemId))
                .ToHashSet();

            var itemsByQuestionId = (await context.ExamQuestionItems
                .AsNoTracking()
                .Where(i => expectedQuestionIds.Contains(i.ExamQuestionId))
                .OrderBy(i => i.OrderIndex)
                .ToListAsync(cancellationToken))
                .GroupBy(i => i.ExamQuestionId)
                .ToDictionary(g => g.Key, g => g.ToList());

            var questionTypeByQuestionId = await context.ExamQuestions
                .AsNoTracking()
                .Where(q => expectedQuestionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, q => q.QuestionTypeId, cancellationToken);
            var distinctTypeIds = examSetQuestions
                .Select(esq => esq.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                    ? slotTypeId
                    : (questionTypeByQuestionId.TryGetValue(esq.ExamQuestionId, out var qTypeId) ? qTypeId : Guid.Empty))
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            var archetypeByTypeId = distinctTypeIds.Count > 0
                ? await context.CourseQuestionTypes
                    .AsNoTracking()
                    .Where(qt => distinctTypeIds.Contains(qt.Id))
                    .ToDictionaryAsync(qt => qt.Id, qt => qt.ArchetypeCode, cancellationToken)
                : new Dictionary<Guid, string>();

            var existingSubmissionCount = ticket.Submissions.Count;
            var addedMissingCount = 0;
            var addedSubmissions = new List<ExamQuestionSubmission>();

            foreach (var esq in examSetQuestions)
            {
                var resolvedTypeId = esq.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                    ? slotTypeId
                    : (questionTypeByQuestionId.TryGetValue(esq.ExamQuestionId, out var qTypeId) ? qTypeId : Guid.Empty);
                var resolvedArchetype = resolvedTypeId != Guid.Empty
                    && archetypeByTypeId.TryGetValue(resolvedTypeId, out var archetypeCode)
                    ? archetypeCode
                    : null;
                var isTextSlot = string.Equals(esq.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(resolvedArchetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase);

                var items = itemsByQuestionId.TryGetValue(esq.ExamQuestionId, out var qItems)
                    ? qItems
                    : [];
                if (items.Count > 0)
                {
                    foreach (var item in items)
                    {
                        if (answeredMainPairs.Contains((esq.ExamQuestionId, item.Id)))
                        {
                            continue;
                        }

                        var emptyItemSubmission = new ExamQuestionSubmission
                        {
                            Id = Guid.NewGuid(),
                            TicketId = ticket.Id,
                            ExamQuestionId = esq.ExamQuestionId,
                            QuestionItemId = item.Id,
                            IsFollowUp = false,
                            FollowUpIndex = 0,
                            RecordingCount = 0,
                            TranscriptWhisper = string.Empty,
                            WrittenAnswerText = isTextSlot ? string.Empty : null,
                            TimeSpentSeconds = 0,
                            GradingStatus = "pending",
                            SubmittedAt = now
                        };

                        context.ExamQuestionSubmissions.Add(emptyItemSubmission);
                        addedSubmissions.Add(emptyItemSubmission);
                        context.GradingJobs.Add(new GradingJob
                        {
                            Id = Guid.NewGuid(),
                            SubmissionId = emptyItemSubmission.Id,
                            Status = "pending",
                            AttemptCount = 0,
                            NextAttemptAt = now,
                            CreatedAt = now,
                            UpdatedAt = now
                        });
                        addedMissingCount++;
                    }
                }
                else
                {
                    if (answeredMainPairs.Contains((esq.ExamQuestionId, null)))
                    {
                        continue;
                    }

                    var emptySubmission = new ExamQuestionSubmission
                    {
                        Id = Guid.NewGuid(),
                        TicketId = ticket.Id,
                        ExamQuestionId = esq.ExamQuestionId,
                        QuestionItemId = null,
                        IsFollowUp = false,
                        FollowUpIndex = 0,
                        RecordingCount = 0,
                        TranscriptWhisper = string.Empty,
                        WrittenAnswerText = isTextSlot ? string.Empty : null,
                        TimeSpentSeconds = 0,
                        GradingStatus = "pending",
                        SubmittedAt = now
                    };

                    context.ExamQuestionSubmissions.Add(emptySubmission);
                    addedSubmissions.Add(emptySubmission);
                    context.GradingJobs.Add(new GradingJob
                    {
                        Id = Guid.NewGuid(),
                        SubmissionId = emptySubmission.Id,
                        Status = "pending",
                        AttemptCount = 0,
                        NextAttemptAt = now,
                        CreatedAt = now,
                        UpdatedAt = now
                    });
                    addedMissingCount++;
                }
            }

            // Mở khóa ngay các GradingJob từng lượt đang tạm hoãn chờ follow-up vì thí sinh đã chốt nộp toàn bộ bài thi.
            var existingSubmissionIds = ticket.Submissions.Select(s => s.Id).ToList();
            if (existingSubmissionIds.Count > 0)
            {
                var deferredJobs = await context.GradingJobs
                    .Where(j => existingSubmissionIds.Contains(j.SubmissionId)
                        && j.Status == "pending"
                        && j.NextAttemptAt != null
                        && j.NextAttemptAt > now)
                    .ToListAsync(cancellationToken);

                foreach (var deferredJob in deferredJobs)
                {
                    deferredJob.NextAttemptAt = now;
                    deferredJob.UpdatedAt = now;
                }
            }

            var allAlreadyGraded = addedMissingCount == 0
                && draftSubmissions.Count == 0
                && existingSubmissionCount > 0
                && ticket.Submissions.All(s =>
                    string.Equals(s.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase));

            // Chỉ chuyển từ IN_PROGRESS sang AI_GRADED/SUBMITTED bên trong khóa ExecuteTicketDecisionAsync,
            // tuyệt đối không hạ ngược trạng thái nếu worker đã thăng hạng vé sang AI_GRADED/AUDITED.
            if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase))
            {
                ticket.PendingAnswerCount = 0;
                foreach (var approval in recoveries.Where(i => i.Status == "LATE_ALLOWED"))
                    RecoveryGate.Consume(approval, now);
                ticket.Status = allAlreadyGraded ? ExamTicketStatus.AiGraded : ExamTicketStatus.Submitted;
            }
            ticket.SubmittedAt ??= now;
            // Chốt các lượt ghi âm đã chọn trước khi vé bị khóa Kiosk để bản thừa vào hàng đợi xóa R2.
            await RecordingPolicy.SealPendingAsync(context, ticket.Id, null, now, cancellationToken);
            TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                ticket.SectionStates,
                now,
                SectionCompletionReason.ExamSubmitted);
            TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                ticket.SlotStates,
                now,
                SlotCompletionReason.ExamSubmitted);

            await RoleplayGrading.OnSubmissionAsync(context, ticket.Submissions, now, cancellationToken);
            var perTurnRequiredAnswers = await OfficialExamReconciliation05AHelper.BuildManifestForTicketAsync(
                context,
                ticket,
                recoveries,
                cancellationToken,
                addedSubmissions);
            var perTurnHasMissingEvidence = perTurnRequiredAnswers?.Any(r =>
                string.Equals(r.State, OfficialExamReconciliation05AHelper.StateMissingEvidence, StringComparison.Ordinal)) == true;
            var perTurnHasTimeTruncated = (await OfficialExamReconciliation05AHelper
                .GetTicketsWithTimeTruncationAsync(context, [ticket.Id], cancellationToken))
                .Contains(ticket.Id);
            if (perTurnHasMissingEvidence || perTurnHasTimeTruncated)
            {
                await OfficialExamReconciliation05AHelper.EnsureRequiredAuditAsync(
                    context,
                    ticket.Id,
                    ticket.StudentId,
                    perTurnHasMissingEvidence ? "MISSING_EVIDENCE_ON_SUBMIT" : "TIME_TRUNCATED_BY_SHIFT_END",
                    new
                    {
                        missingCount = perTurnRequiredAnswers?.Count(r => r.State == OfficialExamReconciliation05AHelper.StateMissingEvidence) ?? 0,
                        hasTimeTruncated = perTurnHasTimeTruncated
                    },
                    now,
                    cancellationToken);
            }

            await context.SaveChangesAsync(cancellationToken);

            return Result<SubmitOfficialExamResponse>.Success(new SubmitOfficialExamResponse(
                ticket.Id,
                ticket.Status,
                ticket.SubmittedAt.Value,
                existingSubmissionCount + addedMissingCount,
                IsKioskLocked: true,
                RequiredAnswers: perTurnRequiredAnswers));
        }

        // Legacy / non-follow-up batch submission mode (master audio STT_MSSV.webm)
        var isPreDeadlineVerifiedBatchAudio = shift is not null
            && shift.EndTime != default
            && ticket.AudioVerifiedAt.HasValue
            && TicketSectionClockHelper.AsUtc(ticket.AudioVerifiedAt.Value) <= TicketSectionClockHelper.AsUtc(shift.EndTime)
            && now <= TicketSectionClockHelper.AsUtc(shift.EndTime).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        if (shift is not null
            && shift.EndTime != default
            && now > TicketSectionClockHelper.AsUtc(shift.EndTime)
            && !isPreDeadlineVerifiedBatchAudio)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SectionLocked);
        }

        if (ticket.SectionStates.Count > 1)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.BatchSubmissionNotSupported);
        }

        var strictSlotStates = ticket.SlotStates.Where(s => s.AllocatedSeconds.HasValue).ToList();
        if (strictSlotStates.Count > 1)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.BatchSubmissionNotSupported);
        }

        if (!isPreDeadlineVerifiedBatchAudio)
        {
            if (strictSlotStates.Count == 1)
            {
                var singleSlotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(strictSlotStates[0], now);
                if (singleSlotError is not null)
                {
                    return Result<SubmitOfficialExamResponse>.Failure(singleSlotError);
                }
            }

            if (ticket.SectionStates.Count == 1)
            {
                var singleSectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
                    ticket.SectionStates.First(),
                    now);
                if (singleSectionError is not null)
                {
                    return Result<SubmitOfficialExamResponse>.Failure(singleSectionError);
                }
            }

            if (ticket.ExamDeadlineUtc.HasValue)
            {
                var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, shift)
                    ?? TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value);
                if (now > effectiveExamDeadline.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds))
                {
                    return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SectionLocked);
                }
            }
        }

        if (!ticket.AudioVerifiedAt.HasValue ||
            string.IsNullOrWhiteSpace(ticket.AudioObjectKey) ||
            string.IsNullOrWhiteSpace(ticket.AudioHashSha256))
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.AudioNotSealed);
        }

        var answers = request.Answers;
        if (answers is null || answers.Count == 0)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        var duplicateQuestionIds = answers
            .GroupBy(x => x.ExamQuestionId)
            .Any(group => group.Count() > 1);
        if (duplicateQuestionIds)
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        var submittedQuestionIds = answers.Select(x => x.ExamQuestionId).ToHashSet();
        if (expectedQuestionIds.Count == 0 ||
            expectedQuestionIds.Count != submittedQuestionIds.Count ||
            expectedQuestionIds.Any(id => !submittedQuestionIds.Contains(id)))
        {
            return Result<SubmitOfficialExamResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        var questionConfigById = examSetQuestions.ToDictionary(
            x => x.ExamQuestionId,
            x => OfficialExamHandedOverSetResolver.ResolveSlotConfig(x, examSetQuestions.Count));

        var computedRatios = new List<decimal?>(answers.Count);
        foreach (var answer in answers)
        {
            var slotInputMode = questionConfigById.TryGetValue(answer.ExamQuestionId, out var slotCfg)
                ? slotCfg.InputMode
                : ExamInputMode.VoiceWithTranscriptEdit;

            var editCheck = TranscriptEditRatioCalculator.ValidateAndCompute(
                slotInputMode,
                answer.InitialVoiceTranscript,
                answer.TranscriptWhisper,
                answer.IsManuallyEdited);
            if (!editCheck.IsSuccess)
            {
                return Result<SubmitOfficialExamResponse>.Failure(editCheck.Error);
            }

            computedRatios.Add(editCheck.Value);
        }

        var batchAddedSubmissions = new List<ExamQuestionSubmission>(answers.Count);
        for (var i = 0; i < answers.Count; i++)
        {
            var answer = answers[i];
            var slotInputMode = questionConfigById.TryGetValue(answer.ExamQuestionId, out var slotCfg)
                ? slotCfg.InputMode
                : ExamInputMode.VoiceWithTranscriptEdit;
            var isVoiceOnly = string.Equals(slotInputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase);

            var effectiveTranscript = isVoiceOnly
                ? (answer.InitialVoiceTranscript ?? answer.TranscriptWhisper ?? string.Empty).Trim()
                : (answer.TranscriptWhisper ?? string.Empty).Trim();

            var submission = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = answer.ExamQuestionId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                AudioObjectKey = ticket.AudioObjectKey,
                AudioR2Url = ticket.AudioObjectKey,
                AudioHashSha256 = ticket.AudioHashSha256,
                AudioVerifiedAt = ticket.AudioVerifiedAt,
                InitialVoiceTranscript = answer.InitialVoiceTranscript is null ? null : answer.InitialVoiceTranscript.Trim(),
                TranscriptWhisper = effectiveTranscript,
                TranscriptEditRatio = computedRatios[i],
                TimestampsWhisper = string.IsNullOrWhiteSpace(answer.TimestampsWhisper)
                    ? null
                    : answer.TimestampsWhisper,
                TimeSpentSeconds = answer.TimeSpentSeconds,
                GradingStatus = "pending",
                SubmittedAt = now
            };

            context.ExamQuestionSubmissions.Add(submission);
            batchAddedSubmissions.Add(submission);
            context.GradingJobs.Add(new GradingJob
            {
                Id = Guid.NewGuid(),
                SubmissionId = submission.Id,
                Status = "pending",
                AttemptCount = 0,
                NextAttemptAt = now,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        await RecordingPolicy.SealPendingAsync(context, ticket.Id, null, now, cancellationToken);
        ticket.Status = ExamTicketStatus.Submitted;
        ticket.SubmittedAt = now;
        TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
            ticket.SectionStates,
            now,
            SectionCompletionReason.ExamSubmitted);
        TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
            ticket.SlotStates,
            now,
            SlotCompletionReason.ExamSubmitted);

        var batchRequiredAnswers = await OfficialExamReconciliation05AHelper.BuildManifestForTicketAsync(
            context,
            ticket,
            recoveries,
            cancellationToken,
            batchAddedSubmissions);
        var batchHasMissingEvidence = batchRequiredAnswers?.Any(r =>
            string.Equals(r.State, OfficialExamReconciliation05AHelper.StateMissingEvidence, StringComparison.Ordinal)) == true;
        var batchHasTimeTruncated = (await OfficialExamReconciliation05AHelper
            .GetTicketsWithTimeTruncationAsync(context, [ticket.Id], cancellationToken))
            .Contains(ticket.Id);
        if (batchHasMissingEvidence || batchHasTimeTruncated)
        {
            await OfficialExamReconciliation05AHelper.EnsureRequiredAuditAsync(
                context,
                ticket.Id,
                ticket.StudentId,
                batchHasMissingEvidence ? "MISSING_EVIDENCE_ON_SUBMIT" : "TIME_TRUNCATED_BY_SHIFT_END",
                new
                {
                    missingCount = batchRequiredAnswers?.Count(r => r.State == OfficialExamReconciliation05AHelper.StateMissingEvidence) ?? 0,
                    hasTimeTruncated = batchHasTimeTruncated
                },
                now,
                cancellationToken);
        }

        // EF Core wraps this SaveChanges in one database transaction: submissions,
        // durable grading jobs and ticket state either all commit or all roll back.
        await context.SaveChangesAsync(cancellationToken);

        return Result<SubmitOfficialExamResponse>.Success(new SubmitOfficialExamResponse(
            ticket.Id,
            ticket.Status,
            now,
            answers.Count,
            IsKioskLocked: true,
            RequiredAnswers: batchRequiredAnswers));
    }
}
