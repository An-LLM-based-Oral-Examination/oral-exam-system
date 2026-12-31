using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;

public sealed class GenerateOfficialExamFollowUpCommandHandler(
    IApplicationDbContext context,
    IAiGradingService? aiGradingService = null,
    IStorageService? storageService = null,
    ISpeechToTextService? speechToTextService = null,
    ILogger<GenerateOfficialExamFollowUpCommandHandler>? logger = null,
    TimeProvider? clock = null,
    IRoleplayDialogueService? dialogue = null,
    ITextToSpeechService? tts = null)
    : IRequestHandler<GenerateOfficialExamFollowUpCommand, Result<OfficialExamNextFollowUpResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private DateTime UtcNow() => _clock.GetUtcNow().UtcDateTime;
    /// <summary>Ngân sách riêng cho bước tải R2 + Whisper STT khi VoiceOnly chưa có transcript.</summary>
    public const int VoiceOnlySttBudgetSeconds = 12;
    /// <summary>Ngân sách riêng cho bước gọi LLM sinh câu hỏi follow-up.</summary>
    public const int LlmGenerationBudgetSeconds = OfficialExamRules.FollowUpCutoffSeconds;
    /// <summary>Tổng ngân sách cho VoiceOnly (R2+STT + LLM) tách khỏi hạn mức 15s đơn bước.</summary>
    public const int VoiceOnlyTotalBudgetSeconds = VoiceOnlySttBudgetSeconds + LlmGenerationBudgetSeconds;

    public async Task<Result<OfficialExamNextFollowUpResponse>> Handle(
        GenerateOfficialExamFollowUpCommand request,
        CancellationToken cancellationToken)
    {
        if (request.RetryAttempt is < 0 or > 2)
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        var result = await GenerateAsync(request, cancellationToken);
        if (!result.IsSuccess) return result;
        var attempts = await context.ExamQuestionSubmissions.AsNoTracking()
            .Where(s => s.Id == request.SubmissionId && s.TicketId == request.TicketId)
            .Select(s => s.RoleplayRetryAttempts).SingleAsync(cancellationToken);
        return Result<OfficialExamNextFollowUpResponse>.Success(result.Value with { RetryAttempts = attempts });
    }

    private async Task<Result<OfficialExamNextFollowUpResponse>> GenerateAsync(
        GenerateOfficialExamFollowUpCommand request, CancellationToken cancellationToken)
    {
        var requestCancellationToken = cancellationToken;

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true);
        if (deviceError is not null)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure("CONFLICT: Ca thi không tồn tại hoặc chưa mở phát đề.");
        }

        var nowUtc = UtcNow();
        var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
        if (shiftWindowError is not null)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(shiftWindowError);
        }

        var submission = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .FirstOrDefaultAsync(
                s => s.Id == request.SubmissionId && s.TicketId == request.TicketId,
                cancellationToken);

        if (submission is null)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure("NOT_FOUND: Không tìm thấy bài nộp câu hỏi cho vé thi này.");
        }

        if (submission.SelectedTakeNumber.HasValue && !submission.RecordingFinalized)
            return Result<OfficialExamNextFollowUpResponse>.Failure("CONFLICT: Chưa chốt bản ghi.");

        ExamSetQuestion? examSetQuestion = null;
        if (ticket.SessionSet is not null)
        {
            examSetQuestion = await context.ExamSetQuestions
                .AsNoTracking()
                .Include(esq => esq.StructureSlot)
                    .ThenInclude(sl => sl!.Section)
                .Include(esq => esq.StructureSlot)
                    .ThenInclude(sl => sl!.QuestionType)
                .FirstOrDefaultAsync(
                    esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.ExamQuestionId == submission.ExamQuestionId,
                    cancellationToken);
        }

        var slotConfig = OfficialExamHandedOverSetResolver.ResolveSlotConfig(examSetQuestion);
        var conversation = slotConfig.RoleplayResponseMode is not null;
        if (ticket.FinishedRoleplayQuestionIds.Contains(submission.ExamQuestionId) ||
            submission.RoleplayResponseMode != slotConfig.RoleplayResponseMode)
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        if (conversation && await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(later =>
            later.TicketId == ticket.Id && later.ExamQuestionId == submission.ExamQuestionId &&
            later.FollowUpIndex > submission.FollowUpIndex, cancellationToken))
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        if (request.RetryAttempt > 0 && (!conversation || request.RetryAttempt > submission.RoleplayRetryAttempts + 1 ||
            (request.RetryAttempt > submission.RoleplayRetryAttempts &&
             submission.FollowUpGenerationStatus != OfficialExamRules.FollowUpStatusSkippedSystemError)))
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        var audioOnly = slotConfig.RoleplayResponseMode == "AUDIO_ONLY";
        var hasFollowUp = slotConfig.HasFollowUp;
        var maxFollowUp = slotConfig.MaxFollowUpQuestions;

        if (!hasFollowUp || maxFollowUp <= 0 || submission.FollowUpIndex >= maxFollowUp)
        {
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.NotRequired));
        }

        var nextFollowUpIndex = submission.FollowUpIndex + 1;

        // Cắt follow-up cuối Phần / cuối Slot TRƯỚC nhánh idempotent replay: nếu Phần hoặc Slot đồng hồ cứng không còn IN_PROGRESS hoặc còn < 15s
        // -> giải phóng GradingJob đang hoãn và trả hasMoreFollowUp = false (không gọi STT/LLM và không rò rỉ prompt khi Phần/Slot đã đóng).
        var preEffectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        var sectionAllowsFollowUp = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
            ticket.SectionStates,
            slotConfig.SectionId,
            nowUtc,
            effectiveExamDeadlineUtc: preEffectiveExamDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);
        var slotAllowsFollowUp = TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
            ticket.SlotStates,
            slotConfig.StructureSlotId,
            nowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);
        if (!sectionAllowsFollowUp || !slotAllowsFollowUp)
        {
            var releaseError = await ReleaseDeferredGradingJobAsync(
                context,
                request,
                submission.Id,
                transcript: null,
                sttTimestampsJson: null,
                markTranscribed: false,
                releaseOnRevalidationFailure: false,
                _clock,
                cancellationToken);
            if (releaseError is not null)
            {
                return Result<OfficialExamNextFollowUpResponse>.Failure(releaseError);
            }

            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.TimeExpired));
        }

        // Idempotent replay: return previously generated prompt stored in GeneratedFollowUpPrompt
        if (!string.IsNullOrWhiteSpace(submission.GeneratedFollowUpPrompt))
        {
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: true,
                FollowUpIndex: nextFollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: audioOnly ? null : submission.GeneratedFollowUpPrompt.Trim(),
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.Generated, RoleplayPlaybackState: submission.RoleplayPlaybackState));
        }

        var isVoiceOnly = string.Equals(slotConfig.InputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase);

        // Pha phối hợp chống race condition với OfficialExamGradingWorker (ZERO external I/O trong lock):
        // - Nếu bài đã có AiEvaluation (worker đã chấm xong trước), tái sử dụng FollowUpPrompt có sẵn không gọi lại STT/LLM.
        // - Nếu GradingJob đang pending, gia hạn NextAttemptAt để Dispatcher không claim song song khi đang sinh follow-up.
        // - Nếu GradingJob đã đang processing bởi worker, chờ ngắn để dùng kết quả worker thay vì chạy STT/LLM song song.
        var preClaim = await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var currentTicket = await context.StudentExamTickets
                    .AsNoTracking()
                    .Where(t => t.Id == request.TicketId)
                    .Select(t => new { t.Status, t.IsLocked })
                    .FirstOrDefaultAsync(ct);
                if (currentTicket is null)
                {
                    return (
                        Found: false,
                        TicketNotFound: true,
                        TicketLocked: false,
                        ExistingPrompt: (string?)null,
                        ExistingEvalPrompt: (string?)null,
                        ExistingEvalSuspicious: false,
                        HasExistingEval: false,
                        Transcript: (string?)null,
                        JobInFlight: false,
                        ExtendedJobLease: false);
                }

                if (currentTicket.Status == ExamTicketStatus.Locked || currentTicket.IsLocked)
                {
                    return (
                        Found: true,
                        TicketNotFound: false,
                        TicketLocked: true,
                        ExistingPrompt: (string?)null,
                        ExistingEvalPrompt: (string?)null,
                        ExistingEvalSuspicious: false,
                        HasExistingEval: false,
                        Transcript: (string?)null,
                        JobInFlight: false,
                        ExtendedJobLease: false);
                }

                var currentSub = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Id == request.SubmissionId && s.TicketId == request.TicketId, ct);
                if (currentSub is null)
                {
                    return (
                        Found: false,
                        TicketNotFound: false,
                        TicketLocked: false,
                        ExistingPrompt: (string?)null,
                        ExistingEvalPrompt: (string?)null,
                        ExistingEvalSuspicious: false,
                        HasExistingEval: false,
                        Transcript: (string?)null,
                        JobInFlight: false,
                        ExtendedJobLease: false);
                }

                if (!string.IsNullOrWhiteSpace(currentSub.GeneratedFollowUpPrompt))
                {
                    return (true, false, false, currentSub.GeneratedFollowUpPrompt.Trim(), null, false, false, currentSub.TranscriptWhisper, false, false);
                }

                var existingEval = await context.AiEvaluations
                    .AsNoTracking()
                    .Where(e => e.ExamSubmissionId == currentSub.Id)
                    .Select(e => new { e.FollowUpPrompt })
                    .FirstOrDefaultAsync(ct);
                if (existingEval is not null)
                {
                    return (
                        true,
                        false,
                        false,
                        null,
                        existingEval.FollowUpPrompt,
                        IsBlockingSuspicion(currentSub.IsSuspicious, currentSub.SuspiciousReason),
                        true,
                        currentSub.TranscriptWhisper,
                        false,
                        false);
                }

                var nowLockUtc = UtcNow();
                var job = await context.GradingJobs
                    .FirstOrDefaultAsync(j => j.SubmissionId == currentSub.Id, ct);

                var jobInFlight = false;
                var extendedJobLease = false;
                if (job is not null)
                {
                    if (string.Equals(job.Status, "pending", StringComparison.OrdinalIgnoreCase))
                    {
                        var extendedUntil = nowLockUtc.AddSeconds(OfficialExamRules.FollowUpInFlightLeaseExtensionSeconds);
                        if (!job.NextAttemptAt.HasValue || job.NextAttemptAt.Value < extendedUntil)
                        {
                            job.NextAttemptAt = extendedUntil;
                            job.UpdatedAt = nowLockUtc;
                            await context.SaveChangesAsync(ct);
                            extendedJobLease = true;
                        }
                    }
                    else if (string.Equals(job.Status, "processing", StringComparison.OrdinalIgnoreCase)
                        && (!job.LockedUntil.HasValue || job.LockedUntil.Value > nowLockUtc))
                    {
                        jobInFlight = true;
                    }
                }

                return (true, false, false, null, null, currentSub.IsSuspicious, false, currentSub.TranscriptWhisper, jobInFlight, extendedJobLease);
            },
            cancellationToken);

        if (preClaim.TicketNotFound)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (preClaim.TicketLocked)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!preClaim.Found)
        {
            return Result<OfficialExamNextFollowUpResponse>.Failure("NOT_FOUND: Không tìm thấy bài nộp câu hỏi cho vé thi này.");
        }

        if (!string.IsNullOrWhiteSpace(preClaim.ExistingPrompt))
        {
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: true,
                FollowUpIndex: nextFollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: audioOnly ? null : preClaim.ExistingPrompt,
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.Generated, RoleplayPlaybackState: submission.RoleplayPlaybackState));
        }

        var initialTranscript = (preClaim.Transcript ?? submission.TranscriptWhisper)?.Trim() ?? string.Empty;
        var needsVoiceSttFromR2 = !preClaim.HasExistingEval
            && string.IsNullOrWhiteSpace(initialTranscript)
            && storageService is not null
            && speechToTextService is not null;
        var effectiveTotalBudgetSeconds = needsVoiceSttFromR2
            ? VoiceOnlyTotalBudgetSeconds
            : LlmGenerationBudgetSeconds;
        if (audioOnly) effectiveTotalBudgetSeconds += 12;

        var correlation = Guid.NewGuid();
        var attemptClaim = await ClaimFollowUpAttemptAsync(
            request, correlation,
            context,
            request.TicketId,
            submission.Id,
            slotConfig.SectionId,
            slotConfig.StructureSlotId,
            effectiveTotalBudgetSeconds,
            _clock,
            cancellationToken);
        if (attemptClaim.TerminalSkipped)
        {
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: attemptClaim.Outcome));
        }

        if (!attemptClaim.IsOwner)
        {
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,
                IsProcessing: true,

                Outcome: OfficialExamFollowUpOutcome.Processing));
        }

        using var followUpTimeout = CancellationTokenSource.CreateLinkedTokenSource(requestCancellationToken);
        followUpTimeout.CancelAfter(TimeSpan.FromSeconds(effectiveTotalBudgetSeconds));
        cancellationToken = followUpTimeout.Token;

        var roleplay = string.Equals(slotConfig.ArchetypeCode, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase);
        // Only a failed server operation qualifies. Do not count ordinary processing, the
        // interval before upload or a request cancelled by the kiosk as a service outage.
        var retry = conversation
            ? new FollowUpRetry(2, _clock, (start, end) => requestCancellationToken.IsCancellationRequested
                ? Task.CompletedTask
                : ExamSystemFault.RecordRoleplayFaultAsync(context, ticket.Id, submission.Id, slotConfig.SectionId,
                    slotConfig.StructureSlotId, start, end, correlation, CancellationToken.None))
            : new FollowUpRetry(roleplay ? 2 : 0);
        var hasExistingEval = preClaim.HasExistingEval;
        var existingEvalPrompt = preClaim.ExistingEvalPrompt;
        var existingEvalSuspicious = preClaim.ExistingEvalSuspicious;
        var transcript = initialTranscript;

        try
        {

        if (preClaim.JobInFlight && !hasExistingEval)
        {
            // Worker đang xử lý submission này: chờ ngắn có giới hạn để tái sử dụng kết quả worker, tuyệt đối không gọi STT/LLM song song.
            var deadlineUtc = UtcNow().AddSeconds(10);
            while (UtcNow() < deadlineUtc)
            {
                await Task.Delay(250, cancellationToken);

                var ticketSnap = await context.StudentExamTickets
                    .AsNoTracking()
                    .Where(t => t.Id == request.TicketId)
                    .Select(t => new
                    {
                        t.Status,
                        t.IsLocked,
                        t.ExamDeadlineUtc,
                        t.CompensatedSeconds,
                        ShiftEndTime = t.Shift != null ? (DateTime?)t.Shift.EndTime : null
                    })
                    .FirstOrDefaultAsync(cancellationToken);

                if (ticketSnap is null)
                {
                    return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotFound);
                }

                if (ticketSnap.Status == ExamTicketStatus.Locked || ticketSnap.IsLocked)
                {
                    return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketLocked);
                }

                if (!string.Equals(ticketSnap.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
                }

                var evalSnap = await context.AiEvaluations
                    .AsNoTracking()
                    .Where(e => e.ExamSubmissionId == submission.Id)
                    .Select(e => new { e.FollowUpPrompt })
                    .FirstOrDefaultAsync(cancellationToken);

                var subSnap = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(s => s.Id == submission.Id)
                    .Select(s => new { s.TranscriptWhisper, s.IsSuspicious, s.SuspiciousReason, s.GeneratedFollowUpPrompt })
                    .FirstOrDefaultAsync(cancellationToken);

                if (!string.IsNullOrWhiteSpace(subSnap?.GeneratedFollowUpPrompt))
                {
                    var pollNowUtc = UtcNow();
                    var pollSectionStates = await context.TicketSectionStates
                        .AsNoTracking()
                        .Where(s => s.TicketId == request.TicketId)
                        .ToListAsync(cancellationToken);
                    var pollSlotStates = await context.TicketSlotStates
                        .AsNoTracking()
                        .Where(s => s.TicketId == request.TicketId)
                        .ToListAsync(cancellationToken);
                    DateTime? pollEffectiveDeadline = ticketSnap.ExamDeadlineUtc.HasValue
                        ? (ticketSnap.ShiftEndTime.HasValue && ticketSnap.ShiftEndTime.Value != default
                            ? TicketSectionClockHelper.MinUtc(ticketSnap.ExamDeadlineUtc.Value, ticketSnap.ShiftEndTime.Value)
                            : TicketSectionClockHelper.AsUtc(ticketSnap.ExamDeadlineUtc.Value))
                        : ticketSnap.ShiftEndTime;
                    var pollClockAllowsFollowUp = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                            pollSectionStates,
                            slotConfig.SectionId,
                            pollNowUtc,
                            effectiveExamDeadlineUtc: pollEffectiveDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null)
                        && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                            pollSlotStates,
                            slotConfig.StructureSlotId,
                            pollNowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);

                    if (!pollClockAllowsFollowUp)
                    {
                        return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                            HasMoreFollowUp: false,
                            FollowUpIndex: submission.FollowUpIndex,
                            MaxFollowUpQuestions: maxFollowUp,
                            ParentSubmissionId: submission.Id,
                            QuestionId: submission.ExamQuestionId,
                            FollowUpPrompt: null,
                            QuestionItemId: submission.QuestionItemId,

                            Outcome: OfficialExamFollowUpOutcome.TimeExpired));
                    }

                    return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                        HasMoreFollowUp: true,
                        FollowUpIndex: nextFollowUpIndex,
                        MaxFollowUpQuestions: maxFollowUp,
                        ParentSubmissionId: submission.Id,
                        QuestionId: submission.ExamQuestionId,
                        FollowUpPrompt: audioOnly ? null : subSnap.GeneratedFollowUpPrompt.Trim(),
                        QuestionItemId: submission.QuestionItemId,

                        Outcome: OfficialExamFollowUpOutcome.Generated, RoleplayPlaybackState: submission.RoleplayPlaybackState));
                }

                if (!string.IsNullOrWhiteSpace(subSnap?.TranscriptWhisper))
                {
                    transcript = subSnap.TranscriptWhisper.Trim();
                }

                if (evalSnap is not null)
                {
                    hasExistingEval = true;
                    existingEvalPrompt = evalSnap.FollowUpPrompt;
                    existingEvalSuspicious = IsBlockingSuspicion(subSnap?.IsSuspicious ?? false, subSnap?.SuspiciousReason);
                    break;
                }

                var jobSnap = await context.GradingJobs
                    .AsNoTracking()
                    .Where(j => j.SubmissionId == submission.Id)
                    .Select(j => new { j.Status, j.LockedUntil })
                    .FirstOrDefaultAsync(cancellationToken);

                if (jobSnap is null
                    || !string.Equals(jobSnap.Status, "processing", StringComparison.OrdinalIgnoreCase)
                    || (jobSnap.LockedUntil.HasValue && jobSnap.LockedUntil.Value <= UtcNow()))
                {
                    break;
                }
            }

            if (!hasExistingEval)
            {
                var checkNowUtc = UtcNow();
                var stillProcessing = await context.GradingJobs
                    .AsNoTracking()
                    .AnyAsync(
                        j => j.SubmissionId == submission.Id
                            && j.Status == "processing"
                            && (j.LockedUntil == null || j.LockedUntil > checkNowUtc),
                        cancellationToken);
                if (stillProcessing)
                {
                    var postPollTicket = await context.StudentExamTickets
                        .AsNoTracking()
                        .Where(t => t.Id == request.TicketId)
                        .Select(t => new { t.Status, t.IsLocked })
                        .FirstOrDefaultAsync(cancellationToken);

                    if (postPollTicket is null)
                    {
                        return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotFound);
                    }

                    if (postPollTicket.Status == ExamTicketStatus.Locked || postPollTicket.IsLocked)
                    {
                        return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketLocked);
                    }

                    if (!string.Equals(postPollTicket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                    {
                        return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
                    }

                    logger?.LogInformation(
                        "Skipping parallel follow-up STT/LLM because OfficialExamGradingWorker is actively grading submission {SubmissionId}.",
                        submission.Id);
                    return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                        HasMoreFollowUp: false,
                        FollowUpIndex: submission.FollowUpIndex,
                        MaxFollowUpQuestions: maxFollowUp,
                        ParentSubmissionId: submission.Id,
                        QuestionId: submission.ExamQuestionId,
                        FollowUpPrompt: null,
                        QuestionItemId: submission.QuestionItemId,
                        IsProcessing: true,

                        Outcome: OfficialExamFollowUpOutcome.Processing));
                }
            }
        }

        var question = await context.ExamQuestions
            .AsNoTracking()
            .Include(q => q.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(q => q.Id == submission.ExamQuestionId, cancellationToken);

        var transcriptionUnavailable = !hasExistingEval && string.IsNullOrWhiteSpace(transcript);
        var sttRanFromR2 = false;
        var audioShaVerified = false;
        string? sttTimestampsJson = null;

        // VoiceOnly / empty transcript fallback: run Whisper STT from R2 audio stream (chỉ khi worker chưa chấm xong)
        if (!hasExistingEval && string.IsNullOrWhiteSpace(transcript) && storageService is not null && speechToTextService is not null)
        {
            var audioKey = !string.IsNullOrWhiteSpace(submission.AudioObjectKey)
                ? submission.AudioObjectKey
                : !string.IsNullOrWhiteSpace(submission.AudioR2Url)
                    ? submission.AudioR2Url
                    : ticket.AudioObjectKey;
            var expectedHash = !string.IsNullOrWhiteSpace(submission.AudioHashSha256)
                ? submission.AudioHashSha256
                : ticket.AudioHashSha256;

            if (!string.IsNullOrWhiteSpace(audioKey) && !Uri.TryCreate(audioKey, UriKind.Absolute, out _))
            {
                using var sttBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                sttBudgetCts.CancelAfter(TimeSpan.FromSeconds(VoiceOnlySttBudgetSeconds));
                var sttToken = sttBudgetCts.Token;

                try
                {
                    var canTranscribeAudio = true;
                    if (!string.IsNullOrWhiteSpace(expectedHash))
                    {
                        audioShaVerified = await storageService.VerifySha256Async(audioKey, expectedHash, sttToken);
                        if (!audioShaVerified)
                        {
                            canTranscribeAudio = false;
                            logger?.LogWarning(
                                "Audio SHA-256 verification failed during follow-up STT fallback for submission {SubmissionId}; releasing job for worker integrity handling.",
                                submission.Id);
                        }
                    }

                    if (canTranscribeAudio)
                    {
                        var stt = await retry.RunAsync(async token =>
                        {
                            await using var stream = await storageService.OpenReadStreamAsync(audioKey, token);
                            return await speechToTextService.TranscribeDetailedAsync(
                                stream, Path.GetFileName(audioKey),
                                SpeechCourseLanguage.UsesEnglishStt(question?.Course?.AcademicProgram?.Code, question?.Course?.Code)
                                    ? SpeechCourseLanguage.EnglishHint
                                    : question?.Course?.Code, token);
                        }, sttToken);
                        transcript = (stt.Text ?? string.Empty).Trim();
                        sttTimestampsJson = stt.TimestampsJson;
                        sttRanFromR2 = true;
                        transcriptionUnavailable = false;
                    }
                }
                catch (OperationCanceledException) when (sttBudgetCts.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
                {
                    logger?.LogWarning(
                        "Whisper STT fallback exceeded {SttBudgetSeconds}s budget while generating follow-up for submission {SubmissionId}.",
                        VoiceOnlySttBudgetSeconds,
                        submission.Id);
                    transcript = string.Empty;
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger?.LogWarning(
                        ex,
                        "Whisper STT fallback failed while generating follow-up for submission {SubmissionId}.",
                        submission.Id);
                    transcript = string.Empty;
                }
            }
        }

        if (conversation ? string.IsNullOrWhiteSpace(transcript) : FollowUpPromptBuilder.IsStudentRefusalOrBlank(transcript))
        {
            var releaseError = await ReleaseDeferredGradingJobAsync(
                context,
                request,
                submission.Id,
                transcript,
                sttTimestampsJson,
                markTranscribed: sttRanFromR2 && audioShaVerified && isVoiceOnly && !string.IsNullOrWhiteSpace(transcript),
                releaseOnRevalidationFailure: preClaim.ExtendedJobLease,
                _clock,
                cancellationToken);
            if (releaseError is not null)
            {
                return Result<OfficialExamNextFollowUpResponse>.Failure(releaseError);
            }

            await CompleteFollowUpAttemptAsync(
                context, correlation,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                transcriptionUnavailable
                    ? OfficialExamRules.FollowUpStatusSkippedSystemError
                    : OfficialExamRules.FollowUpStatusSkippedNoFollowUp,
                effectiveTotalBudgetSeconds,
                _clock,
                CancellationToken.None);

            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: transcriptionUnavailable ? OfficialExamFollowUpOutcome.SystemError : OfficialExamFollowUpOutcome.NotRequired));
        }

        var priorSubmissions = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s => s.TicketId == request.TicketId
                && s.ExamQuestionId == submission.ExamQuestionId
                && s.QuestionItemId == submission.QuestionItemId)
            .OrderBy(s => s.FollowUpIndex)
            .ToListAsync(cancellationToken);

        ExamQuestionItem? questionItem = null;
        if (submission.QuestionItemId.HasValue)
        {
            questionItem = await context.ExamQuestionItems
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    i => i.Id == submission.QuestionItemId.Value && i.ExamQuestionId == submission.ExamQuestionId,
                    cancellationToken);
        }

        var effectiveQuestionContent = KioskQuestionPresentation.WithRoleplayContext(
            question?.Content ?? string.Empty, slotConfig.ArchetypeCode, question?.AuthoringConfigJson);
        if (!conversation && string.Equals(slotConfig.ArchetypeCode, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase)
            && !string.IsNullOrWhiteSpace(examSetQuestion?.StructureSlot?.RoleplayRulesJson))
        {
            effectiveQuestionContent = AppendRoleplayRulesContext(
                effectiveQuestionContent,
                examSetQuestion.StructureSlot.RoleplayRulesJson,
                nextFollowUpIndex,
                maxFollowUp);
        }
        var effectiveSampleAnswer = question?.SampleAnswer ?? string.Empty;
        if (questionItem is not null)
        {
            effectiveQuestionContent =
                $"{effectiveQuestionContent}\n\n[Câu hỏi con #{questionItem.OrderIndex}]\n{questionItem.PromptText}".Trim();

            var sampleParts = new List<string>();
            if (!string.IsNullOrWhiteSpace(effectiveSampleAnswer))
            {
                sampleParts.Add(effectiveSampleAnswer.Trim());
            }
            if (!string.IsNullOrWhiteSpace(questionItem.ExpectedAnswer))
            {
                sampleParts.Add($"[Đáp án mong đợi câu hỏi con #{questionItem.OrderIndex}]\n{questionItem.ExpectedAnswer.Trim()}");
            }
            if (!string.IsNullOrWhiteSpace(questionItem.ScoringNotes))
            {
                sampleParts.Add($"[Ghi chú chấm điểm câu hỏi con #{questionItem.OrderIndex}]\n{questionItem.ScoringNotes.Trim()}");
            }

            effectiveSampleAnswer = string.Join("\n\n", sampleParts);
        }

        var previousFollowUpPrompts = priorSubmissions
            .SelectMany(s => new[] { s.FollowUpPrompt, s.GeneratedFollowUpPrompt })
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p!.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var orderedCriteria = question?.Rubric?.Criteria?
            .OrderBy(c => c.OrderIndex)
            .ToList() ?? new List<RubricCriterion>();

        var originalTranscript = priorSubmissions
            .FirstOrDefault(s => !s.IsFollowUp)?.TranscriptWhisper ?? transcript;

        string? aiFollowUpPrompt = null;
        var noFollowUpRequired = hasExistingEval && (existingEvalSuspicious || string.IsNullOrWhiteSpace(existingEvalPrompt));
        string? replyKey = null;
        var slow = false;
        if (conversation)
        {
            // Keep the reply independent from grading and never pass answer keys or rubric to the actor.
            noFollowUpRequired = false;
            if (dialogue is not null && question is not null)
            {
                var history = priorSubmissions.Where(x => x.FollowUpIndex < submission.FollowUpIndex)
                    .SelectMany(x => new[] { "Student: " + x.TranscriptWhisper, "AI: " + x.GeneratedFollowUpPrompt })
                    .ToArray();
                var scenario = question.Content + "\nRoles: " + KioskQuestionPresentation.RoleplayGradingRoles(question.AuthoringConfigJson);
                try
                {
                    using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    budget.CancelAfter(TimeSpan.FromSeconds(LlmGenerationBudgetSeconds));
                    var reply = audioOnly && submission.PendingRoleplayPrompt is { Length: > 0 } saved
                        ? new RoleplayReply(saved, submission.RoleplaySpeakSlowly)
                        : await retry.RunAsync(token => dialogue.ReplyAsync(scenario, history, transcript!, token), budget.Token);
                    slow = reply.SpeakSlowly;
                    if (audioOnly)
                    {
                        // An audio failure must not re-roll the dialogue or disclose the pending text.
                        if (submission.PendingRoleplayPrompt is null && !await SavePendingReplyAsync(
                                request, correlation, reply, transcript!, cancellationToken))
                            return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
                        if (tts is null || storageService is null) throw new InvalidOperationException("Missing speech service");
                        replyKey = await retry.RunAsync(token => RoleplaySpeech.SynthesizeAsync(tts, storageService,
                            ticket.Id, submission.Id, reply.Text, slow, token, retryAttempt: request.RetryAttempt),
                            cancellationToken, allowRetry: false);
                    }
                    aiFollowUpPrompt = reply.Text;
                }
                catch (Exception error) when (!cancellationToken.IsCancellationRequested)
                {
                    logger?.LogWarning("Dialogue unavailable for {Id} ({Error})", submission.Id, error.GetType().Name);
                }
            }
        }
        else if (hasExistingEval)
        {
            // Worker đã chấm xong trước: tái sử dụng FollowUpPrompt từ AiEvaluation, không gọi LLM trùng.
            if (!existingEvalSuspicious
                && !string.IsNullOrWhiteSpace(existingEvalPrompt)
                && question is not null
                && orderedCriteria.Count > 0)
            {
                var targetCriterion = orderedCriteria[(nextFollowUpIndex - 1) % orderedCriteria.Count];
                var validated = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                    question.Course?.Code,
                    null,
                    existingEvalPrompt,
                    nextFollowUpIndex,
                    targetCriterion.CriterionName,
                    targetCriterion.Description,
                    orderedCriteria.Select(c => c.CriterionName),
                    effectiveQuestionContent,
                    effectiveSampleAnswer,
                    transcript,
                    originalTranscript,
                    previousFollowUpPrompts,
                    academicProgramCode: question.Course?.AcademicProgram?.Code);

                if (!string.IsNullOrWhiteSpace(validated))
                {
                    aiFollowUpPrompt = validated.Trim();
                }
            }
        }
        else if (aiGradingService is not null && question is not null && orderedCriteria.Count > 0)
        {
            try
            {
                var criteriaContext = orderedCriteria.Select(c => new AiGradingCriterion
                {
                    Id = c.Id.ToString(),
                    Name = c.CriterionName,
                    Description = c.Description ?? string.Empty,
                    MaxScore = c.MaxScore,
                    Weight = c.Weight
                }).ToList();

                var aiRequest = new AiGradingRequest
                {
                    QuestionContent = effectiveQuestionContent,
                    SampleAnswer = effectiveSampleAnswer,
                    CourseCode = question.Course?.Code,
                    AcademicProgramCode = question.Course?.AcademicProgram?.Code,
                    Transcript = transcript,
                    Criteria = criteriaContext,
                    QuestionImageUrl = question.ImageUrl,
                    QuestionImageDescription = question.ImageDescription,
                    IsFollowUp = submission.IsFollowUp,
                    FollowUpPrompt = submission.FollowUpPrompt,
                    FollowUpIndex = submission.FollowUpIndex,
                    OriginalAnswerTranscript = originalTranscript,
                    PreviousFollowUpPrompts = previousFollowUpPrompts,
                    GradingMode = slotConfig.GradingMode,
                    QuestionArchetype = slotConfig.ArchetypeCode,
                    ThrowOnTransientFailure = roleplay
                };

                using var llmBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                llmBudgetCts.CancelAfter(TimeSpan.FromSeconds(LlmGenerationBudgetSeconds));
                var gradingResult = await retry.RunAsync(token => aiGradingService.GradeAnswerAsync(aiRequest, token), llmBudgetCts.Token);
                var gradingBlockingSuspicious = IsBlockingSuspicion(gradingResult.IsSuspicious, gradingResult.SuspiciousReason);
                noFollowUpRequired = gradingBlockingSuspicious || string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt);
                if (!gradingBlockingSuspicious && !string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt))
                {
                    var targetCriterion = orderedCriteria[(nextFollowUpIndex - 1) % orderedCriteria.Count];
                    var validated = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                        question.Course?.Code,
                        null,
                        gradingResult.FollowUpPrompt,
                        nextFollowUpIndex,
                        targetCriterion.CriterionName,
                        targetCriterion.Description,
                        orderedCriteria.Select(c => c.CriterionName),
                        effectiveQuestionContent,
                        effectiveSampleAnswer,
                        transcript,
                        originalTranscript,
                        previousFollowUpPrompts,
                        academicProgramCode: question.Course?.AcademicProgram?.Code);

                    if (!string.IsNullOrWhiteSpace(validated))
                    {
                        aiFollowUpPrompt = validated.Trim();
                    }
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger?.LogWarning(
                    ex,
                    "AI follow-up generation degraded gracefully for submission {SubmissionId}.",
                    submission.Id);
            }
        }

        if (string.IsNullOrWhiteSpace(aiFollowUpPrompt))
        {
            var releaseError = await ReleaseDeferredGradingJobAsync(
                context,
                request,
                submission.Id,
                transcript,
                sttTimestampsJson,
                markTranscribed: sttRanFromR2 && audioShaVerified && isVoiceOnly && !string.IsNullOrWhiteSpace(transcript),
                releaseOnRevalidationFailure: preClaim.ExtendedJobLease,
                _clock,
                cancellationToken);
            if (releaseError is not null)
            {
                return Result<OfficialExamNextFollowUpResponse>.Failure(releaseError);
            }

            await CompleteFollowUpAttemptAsync(
                context, correlation,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                noFollowUpRequired
                    ? OfficialExamRules.FollowUpStatusSkippedNoFollowUp
                    : OfficialExamRules.FollowUpStatusSkippedSystemError,
                effectiveTotalBudgetSeconds,
                _clock,
                CancellationToken.None);

            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: noFollowUpRequired ? OfficialExamFollowUpOutcome.NotRequired : OfficialExamFollowUpOutcome.SystemError));
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var nowUtc = UtcNow();
                Task DiscardReplyAsync() => RoleplaySpeech.QueueUnusedAsync(context, request.TicketId,
                    request.SubmissionId, replyKey, nowUtc, ct);
                if (conversation && await context.StudentExamTickets.AsNoTracking().AnyAsync(t =>
                    t.Id == request.TicketId && t.FinishedRoleplayQuestionIds.Contains(submission.ExamQuestionId), ct))
                {
                    await DiscardReplyAsync();
                    if (preClaim.ExtendedJobLease)
                        await ReleaseOwnPendingJobInCurrentLockAsync(context, request.SubmissionId, nowUtc, ct);
                    return Result<OfficialExamNextFollowUpResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
                }

                var (revalidationError, lockedEffectiveExamDeadline) = await ValidateTrackedTicketForFollowUpAsync(context, request, nowUtc, ct);
                if (revalidationError is not null)
                {
                    await DiscardReplyAsync();
                    if (preClaim.ExtendedJobLease)
                    {
                        await ReleaseOwnPendingJobInCurrentLockAsync(context, request.SubmissionId, nowUtc, ct);
                    }

                    return Result<OfficialExamNextFollowUpResponse>.Failure(revalidationError);
                }

                var tracked = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(s => s.Id == request.SubmissionId && s.TicketId == request.TicketId &&
                        (!conversation || (s.FollowUpCorrelationId == correlation &&
                            s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing)), ct);

                if (tracked is null)
                {
                    await DiscardReplyAsync();
                    return Result<OfficialExamNextFollowUpResponse>.Failure(conversation
                        ? OfficialExamErrors.FollowUpNotEnabled
                        : "NOT_FOUND: Không tìm thấy bài nộp câu hỏi cho vé thi này.");
                }

                // Tái kiểm tra đồng hồ 2 tầng Section -> Slot sau lời gọi STT/LLM ngoài lock: nếu Phần hoặc Slot đồng hồ cứng đã đóng hoặc còn < 15s -> hủy phát follow-up, giải phóng job chấm.
                var latestSectionStates = await context.TicketSectionStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == request.TicketId)
                    .ToListAsync(ct);
                var latestSlotStates = await context.TicketSlotStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == request.TicketId)
                    .ToListAsync(ct);
                var sectionStillAllowsFollowUp = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                        latestSectionStates,
                        slotConfig.SectionId,
                        nowUtc,
                        effectiveExamDeadlineUtc: lockedEffectiveExamDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null)
                    && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                        latestSlotStates,
                        slotConfig.StructureSlotId,
                        nowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);

                var dirty = false;
                if (string.Equals(tracked.GradingStatus, "pending", StringComparison.OrdinalIgnoreCase)
                    && string.IsNullOrWhiteSpace(tracked.TranscriptWhisper)
                    && !string.IsNullOrWhiteSpace(transcript))
                {
                    tracked.TranscriptWhisper = transcript;
                    tracked.InitialVoiceTranscript ??= transcript;
                    if (!string.IsNullOrWhiteSpace(sttTimestampsJson) && string.IsNullOrWhiteSpace(tracked.TimestampsWhisper))
                    {
                        tracked.TimestampsWhisper = sttTimestampsJson;
                    }

                    if (sttRanFromR2 && audioShaVerified && isVoiceOnly)
                    {
                        tracked.TranscriptEditRatio = 0m;
                        tracked.AudioVerifiedAt ??= nowUtc;
                        tracked.GradingStatus = "transcribed";
                    }

                    dirty = true;
                }

                // Store strictly in GeneratedFollowUpPrompt (NEVER FollowUpPrompt -> preserves CHECK 23514 on main rows)
                if (sectionStillAllowsFollowUp && string.IsNullOrWhiteSpace(tracked.GeneratedFollowUpPrompt))
                {
                    tracked.PendingRoleplayPrompt = null;
                    tracked.GeneratedFollowUpAudioObjectKey = replyKey;
                    tracked.RoleplaySpeakSlowly = slow;
                    tracked.GeneratedFollowUpPrompt = aiFollowUpPrompt;
                    dirty = true;
                }

                var pendingJob = await context.GradingJobs
                    .FirstOrDefaultAsync(j => j.SubmissionId == tracked.Id, ct);
                if (pendingJob is not null
                    && string.Equals(pendingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                    && pendingJob.NextAttemptAt.HasValue
                    && pendingJob.NextAttemptAt.Value > nowUtc)
                {
                    pendingJob.NextAttemptAt = nowUtc;
                    pendingJob.UpdatedAt = nowUtc;
                    dirty = true;
                }

                if (dirty)
                {
                    await context.SaveChangesAsync(ct);
                }

                // The accepted reply is now persisted. Only discard a late or losing TTS result.
                if (replyKey != tracked.GeneratedFollowUpAudioObjectKey) await DiscardReplyAsync();

                await CompleteFollowUpAttemptInCurrentLockAsync(
                    context,
                    request.TicketId,
                    tracked,
                    slotConfig.SectionId,
                    slotConfig.StructureSlotId,
                    sectionStillAllowsFollowUp
                        ? OfficialExamRules.FollowUpStatusGenerated
                        : OfficialExamRules.FollowUpStatusSkippedSystemError,
                    nowUtc,
                    sectionStillAllowsFollowUp ? effectiveTotalBudgetSeconds : 0,
                    ct);

                if (!sectionStillAllowsFollowUp)
                {
                    return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                        HasMoreFollowUp: false,
                        FollowUpIndex: tracked.FollowUpIndex,
                        MaxFollowUpQuestions: maxFollowUp,
                        ParentSubmissionId: tracked.Id,
                        QuestionId: tracked.ExamQuestionId,
                        FollowUpPrompt: null,
                        QuestionItemId: tracked.QuestionItemId,

                        Outcome: OfficialExamFollowUpOutcome.TimeExpired));
                }

                return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                    HasMoreFollowUp: true,
                    FollowUpIndex: nextFollowUpIndex,
                    MaxFollowUpQuestions: maxFollowUp,
                    ParentSubmissionId: tracked.Id,
                    QuestionId: tracked.ExamQuestionId,
                    FollowUpPrompt: audioOnly ? null : tracked.GeneratedFollowUpPrompt!.Trim(),
                    QuestionItemId: tracked.QuestionItemId,

                    Outcome: OfficialExamFollowUpOutcome.Generated, RoleplayPlaybackState: submission.RoleplayPlaybackState));
            },
            cancellationToken);
        }
        catch (OperationCanceledException)
        {
            if (preClaim.ExtendedJobLease)
            {
                await TryReleaseOwnJobLeaseOnCancelAsync(context, request.TicketId, submission.Id, _clock, logger);
            }

            await CompleteFollowUpAttemptAsync(
                context, correlation,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                OfficialExamRules.FollowUpStatusSkippedSystemError,
                requestCancellationToken.IsCancellationRequested ? 0 : effectiveTotalBudgetSeconds,
                _clock,
                CancellationToken.None);

            // A disconnected kiosk must not leave this turn in PROCESSING forever.
            if (requestCancellationToken.IsCancellationRequested) throw;

            logger?.LogWarning("Follow-up interrupted for submission {SubmissionId}.", submission.Id);
            return Result<OfficialExamNextFollowUpResponse>.Success(new OfficialExamNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: maxFollowUp,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.ExamQuestionId,
                FollowUpPrompt: null,
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.SystemError));
        }
    }

    private Task<bool> SavePendingReplyAsync(GenerateOfficialExamFollowUpCommand request, Guid correlation,
        RoleplayReply reply, string transcript, CancellationToken token) =>
        context.ExecuteTicketDecisionAsync(request.TicketId, async ct =>
        {
            var row = await context.ExamQuestionSubmissions.SingleOrDefaultAsync(s =>
                s.TicketId == request.TicketId && s.Id == request.SubmissionId &&
                s.FollowUpCorrelationId == correlation && s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing, ct);
            if (row is null || await context.StudentExamTickets.AsNoTracking().AnyAsync(t => t.Id == request.TicketId &&
                t.FinishedRoleplayQuestionIds.Contains(row.ExamQuestionId), ct)) return false;
            row.PendingRoleplayPrompt = reply.Text;
            row.RoleplaySpeakSlowly = reply.SpeakSlowly;
            if (string.IsNullOrWhiteSpace(row.TranscriptWhisper)) row.TranscriptWhisper = transcript;
            await context.SaveChangesAsync(ct);
            return true;
        }, token);

    private static async Task<(bool IsOwner, bool TerminalSkipped, string Outcome)> ClaimFollowUpAttemptAsync(
        GenerateOfficialExamFollowUpCommand request, Guid correlation,
        IApplicationDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid? sectionId,
        Guid? slotId,
        int cutoffSeconds,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        return await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                var tracked = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(s => s.Id == submissionId && s.TicketId == ticketId, ct);
                if (tracked is null)
                {
                    return (false, true, OfficialExamFollowUpOutcome.SystemError);
                }

                var canRetry = tracked.RoleplayResponseMode is not null &&
                    tracked.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusSkippedSystemError &&
                    request.RetryAttempt == tracked.RoleplayRetryAttempts + 1 && request.RetryAttempt <= 2;
                if (canRetry)
                {
                    var (error, _) = await ValidateTrackedTicketForFollowUpAsync(context, request, clock.GetUtcNow().UtcDateTime, ct);
                    if (error != null || await context.StudentExamTickets.AsNoTracking().AnyAsync(t => t.Id == ticketId &&
                        t.FinishedRoleplayQuestionIds.Contains(tracked.ExamQuestionId), ct))
                        return (false, true, OfficialExamFollowUpOutcome.TimeExpired);
                    tracked.RoleplayRetryAttempts = request.RetryAttempt;
                }
                else if (string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusGenerated, StringComparison.Ordinal)
                    || string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusSkippedSystemError, StringComparison.Ordinal)
                    || string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusSkippedNoFollowUp, StringComparison.Ordinal))
                {
                    return (false, true, string.Equals(tracked.FollowUpGenerationStatus,
                        OfficialExamRules.FollowUpStatusSkippedNoFollowUp, StringComparison.Ordinal)
                        ? OfficialExamFollowUpOutcome.NotRequired
                        : OfficialExamFollowUpOutcome.SystemError);
                }

                var nowUtc = clock.GetUtcNow().UtcDateTime;
                if (string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusProcessing, StringComparison.Ordinal))
                {
                    var elapsedSeconds = tracked.FollowUpGenerationStartedAt.HasValue
                        ? (nowUtc - tracked.FollowUpGenerationStartedAt.Value).TotalSeconds
                        : cutoffSeconds;
                    if (elapsedSeconds >= cutoffSeconds)
                    {
                        await CompleteFollowUpAttemptInCurrentLockAsync(
                            context,
                            ticketId,
                            tracked,
                            sectionId,
                            slotId,
                            OfficialExamRules.FollowUpStatusSkippedSystemError,
                            nowUtc,
                            cutoffSeconds,
                            ct);
                        return (false, true, OfficialExamFollowUpOutcome.SystemError);
                    }

                    return (false, false, OfficialExamFollowUpOutcome.Processing);
                }

                tracked.FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusProcessing;
                tracked.FollowUpCorrelationId = correlation;
                tracked.FollowUpGenerationStartedAt = nowUtc;
                tracked.FollowUpGenerationCompletedAt = null;
                if (tracked.RoleplayResponseMode == null) tracked.FollowUpCompensatedSeconds = 0;
                await context.SaveChangesAsync(ct);
                return (true, false, OfficialExamFollowUpOutcome.Processing);
            },
            cancellationToken);
    }

    private static async Task CompleteFollowUpAttemptAsync(
        IApplicationDbContext context, Guid correlation,
        Guid ticketId,
        Guid submissionId,
        Guid? sectionId,
        Guid? slotId,
        string terminalStatus,
        int maxCompensatedSeconds,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                var tracked = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(s => s.Id == submissionId && s.TicketId == ticketId &&
                        s.FollowUpCorrelationId == correlation && s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing, ct);
                if (tracked is not null)
                {
                    await CompleteFollowUpAttemptInCurrentLockAsync(
                        context, ticketId, tracked, sectionId, slotId, terminalStatus, clock.GetUtcNow().UtcDateTime, maxCompensatedSeconds, ct);
                }

                return true;
            },
            cancellationToken);
    }

    private static async Task CompleteFollowUpAttemptInCurrentLockAsync(
        IApplicationDbContext context,
        Guid ticketId,
        ExamQuestionSubmission tracked,
        Guid? sectionId,
        Guid? slotId,
        string terminalStatus,
        DateTime nowUtc,
        int maxCompensatedSeconds,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusProcessing, StringComparison.Ordinal))
        {
            return;
        }

        var startedAt = tracked.FollowUpGenerationStartedAt ?? nowUtc;
        var persistedCompensatedCap = Math.Max(0, Math.Min(maxCompensatedSeconds, VoiceOnlyTotalBudgetSeconds));
        var compensatedSeconds = Math.Clamp(
            (int)Math.Ceiling(Math.Max(0, (nowUtc - startedAt).TotalSeconds)),
            0,
            persistedCompensatedCap);

        // Conversation faults were already reconciled in the retry hook. A terminal status by
        // itself (e.g. a stale claim, a failed integrity check or an expired Part) is not proof.
        if (tracked.RoleplayResponseMode is not null)
            compensatedSeconds = 0;
        tracked.FollowUpGenerationStatus = terminalStatus;
        tracked.FollowUpGenerationCompletedAt = nowUtc;
        if (tracked.RoleplayResponseMode is null) tracked.FollowUpCompensatedSeconds = 0;

        if (terminalStatus == OfficialExamRules.FollowUpStatusSkippedSystemError)
        {
            // Keep the grading job pending (preserving WaitForSectionStateId) so OfficialExamGradingWorker
            // still runs STT + AI grading on any spoken turns and flags 0-turn / partial AI Roleplay outages.
            var pendingJob = await context.GradingJobs
                .FirstOrDefaultAsync(j => j.SubmissionId == tracked.Id, cancellationToken);
            if (pendingJob is not null
                && string.Equals(pendingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                && pendingJob.NextAttemptAt.HasValue
                && pendingJob.NextAttemptAt.Value > nowUtc)
            {
                pendingJob.NextAttemptAt = nowUtc;
                pendingJob.UpdatedAt = nowUtc;
            }
        }

        if (tracked.RoleplayResponseMode is null &&
            terminalStatus == OfficialExamRules.FollowUpStatusSkippedSystemError && maxCompensatedSeconds > 0)
        {
            // Valid system-fault evidence in the CT-6 incident window; in-shift wait is bounded strictly by Shift.EndTime.
            var student = await context.StudentExamTickets.Where(t => t.Id == ticketId)
                .Select(t => t.StudentId).SingleAsync(cancellationToken);
            context.AuditLogs.Add(new AuditLog
            {
                EntityName = "ExamSystemFault", EntityId = ticketId, UserId = student,
                Action = "AI_UNAVAILABLE", CreatedAt = nowUtc
            });
        }

        if (compensatedSeconds > 0)
        {
            var ticket = await context.StudentExamTickets
                .Include(t => t.Shift)
                .FirstOrDefaultAsync(t => t.Id == ticketId, cancellationToken);
            if (ticket is not null && ticket.ExamDeadlineUtc.HasValue)
            {
                var shiftEndCeiling = ticket.Shift is not null && ticket.Shift.EndTime != default
                    ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
                    : (DateTime?)null;
                var deadline = shiftEndCeiling.HasValue
                    ? TicketSectionClockHelper.MinUtc(TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value), shiftEndCeiling.Value)
                    : TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value);
                var availableInShift = shiftEndCeiling.HasValue
                    ? Math.Max(0, (int)Math.Floor((shiftEndCeiling.Value - deadline).TotalSeconds))
                    : int.MaxValue;
                compensatedSeconds = Math.Min(compensatedSeconds, availableInShift);
                tracked.FollowUpCompensatedSeconds = compensatedSeconds;
                ticket.CompensatedSeconds += compensatedSeconds;
                var updatedDeadline = deadline.AddSeconds(compensatedSeconds);
                ticket.ExamDeadlineUtc = shiftEndCeiling.HasValue
                    ? TicketSectionClockHelper.MinUtc(updatedDeadline, shiftEndCeiling.Value)
                    : updatedDeadline;

                TicketSectionState? sectionState = null;
                if (sectionId.HasValue)
                {
                    sectionState = await context.TicketSectionStates.FirstOrDefaultAsync(
                        s => s.TicketId == ticketId
                            && s.SectionId == sectionId.Value
                            && s.Status == TicketSectionStatus.InProgress,
                        cancellationToken);
                    if (sectionState?.DeadlineUtc is not null)
                    {
                        sectionState.DeadlineUtc = TicketSectionClockHelper.MinUtc(
                            TicketSectionClockHelper.AsUtc(sectionState.DeadlineUtc.Value).AddSeconds(compensatedSeconds),
                            ticket.ExamDeadlineUtc.Value);
                    }
                }

                if (slotId.HasValue)
                {
                    var slotState = await context.TicketSlotStates.FirstOrDefaultAsync(
                        s => s.TicketId == ticketId
                            && s.SlotId == slotId.Value
                            && s.Status == TicketSlotStatus.InProgress,
                        cancellationToken);
                    if (slotState?.DeadlineUtc is not null)
                    {
                        var capUtc = sectionState?.DeadlineUtc ?? ticket.ExamDeadlineUtc;
                        slotState.DeadlineUtc = TicketSectionClockHelper.MinUtc(
                            TicketSectionClockHelper.AsUtc(slotState.DeadlineUtc.Value).AddSeconds(compensatedSeconds),
                            capUtc!.Value);
                    }
                }
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static async Task TryReleaseOwnJobLeaseOnCancelAsync(
        IApplicationDbContext context,
        Guid ticketId,
        Guid submissionId,
        TimeProvider clock,
        ILogger<GenerateOfficialExamFollowUpCommandHandler>? logger)
    {
        try
        {
            await context.ExecuteTicketDecisionAsync(
                ticketId,
                async ct =>
                {
                    await ReleaseOwnPendingJobInCurrentLockAsync(context, submissionId, clock.GetUtcNow().UtcDateTime, ct);
                    return true;
                },
                CancellationToken.None);
        }
        catch (Exception ex)
        {
            logger?.LogWarning(
                ex,
                "Failed to release deferred grading job lease after cancellation for submission {SubmissionId}.",
                submissionId);
        }
    }

    private static async Task ReleaseOwnPendingJobInCurrentLockAsync(
        IApplicationDbContext context,
        Guid submissionId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var job = await context.GradingJobs
            .FirstOrDefaultAsync(j => j.SubmissionId == submissionId, ct);
        if (job is not null
            && string.Equals(job.Status, "pending", StringComparison.OrdinalIgnoreCase)
            && job.NextAttemptAt.HasValue
            && job.NextAttemptAt.Value > nowUtc)
        {
            job.NextAttemptAt = nowUtc;
            job.UpdatedAt = nowUtc;
            await context.SaveChangesAsync(ct);
        }
    }

    private static async Task<string?> ReleaseDeferredGradingJobAsync(
        IApplicationDbContext context,
        GenerateOfficialExamFollowUpCommand request,
        Guid submissionId,
        string? transcript,
        string? sttTimestampsJson,
        bool markTranscribed,
        bool releaseOnRevalidationFailure,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var nowUtc = clock.GetUtcNow().UtcDateTime;
                var (revalidationError, _) = await ValidateTrackedTicketForFollowUpAsync(context, request, nowUtc, ct);
                if (revalidationError is not null)
                {
                    if (releaseOnRevalidationFailure)
                    {
                        await ReleaseOwnPendingJobInCurrentLockAsync(context, submissionId, nowUtc, ct);
                    }

                    return revalidationError;
                }

                var dirty = false;

                if (!string.IsNullOrWhiteSpace(transcript))
                {
                    var tracked = await context.ExamQuestionSubmissions
                        .FirstOrDefaultAsync(s => s.Id == submissionId && s.TicketId == request.TicketId, ct);
                    if (tracked is not null
                        && string.Equals(tracked.GradingStatus, "pending", StringComparison.OrdinalIgnoreCase)
                        && string.IsNullOrWhiteSpace(tracked.TranscriptWhisper))
                    {
                        tracked.TranscriptWhisper = transcript;
                        tracked.InitialVoiceTranscript ??= transcript;
                        if (!string.IsNullOrWhiteSpace(sttTimestampsJson) && string.IsNullOrWhiteSpace(tracked.TimestampsWhisper))
                        {
                            tracked.TimestampsWhisper = sttTimestampsJson;
                        }

                        if (markTranscribed)
                        {
                            tracked.TranscriptEditRatio = 0m;
                            tracked.AudioVerifiedAt ??= nowUtc;
                            tracked.GradingStatus = "transcribed";
                        }

                        dirty = true;
                    }
                }

                var job = await context.GradingJobs
                    .FirstOrDefaultAsync(j => j.SubmissionId == submissionId, ct);
                if (job is not null
                    && string.Equals(job.Status, "pending", StringComparison.OrdinalIgnoreCase)
                    && job.NextAttemptAt.HasValue
                    && job.NextAttemptAt.Value > nowUtc)
                {
                    job.NextAttemptAt = nowUtc;
                    job.UpdatedAt = nowUtc;
                    dirty = true;
                }

                if (dirty)
                {
                    await context.SaveChangesAsync(ct);
                }

                return (string?)null;
            },
            cancellationToken);
    }

    private static async Task<(string? Error, DateTime? EffectiveExamDeadline)> ValidateTrackedTicketForFollowUpAsync(
        IApplicationDbContext context,
        GenerateOfficialExamFollowUpCommand request,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var trackedTicket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

        if (trackedTicket is null)
        {
            return (OfficialExamErrors.TicketNotFound, null);
        }

        if (trackedTicket.StudentId != request.ActorUserId
            || trackedTicket.Student.Role != UserRole.Student
            || !trackedTicket.Student.IsActive)
        {
            return (OfficialExamErrors.Forbidden, null);
        }

        var revalidatedDeviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            trackedTicket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true);
        if (revalidatedDeviceError is not null)
        {
            return (revalidatedDeviceError, null);
        }

        if (trackedTicket.Status == ExamTicketStatus.Locked || trackedTicket.IsLocked)
        {
            return (OfficialExamErrors.TicketLocked, null);
        }

        if (!string.Equals(trackedTicket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return (OfficialExamErrors.TicketNotInProgress, null);
        }

        if (trackedTicket.Shift is null)
        {
            return ("CONFLICT: Ca thi không tồn tại hoặc chưa mở phát đề.", null);
        }

        var shiftError = ExamShiftWindow.ValidateActiveSubmissionWindow(trackedTicket.Shift, nowUtc, trackedTicket);
        var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(trackedTicket, trackedTicket.Shift);
        return (shiftError, effectiveExamDeadline);
    }

    private static string AppendRoleplayRulesContext(
        string questionContent,
        string roleplayRulesJson,
        int nextFollowUpIndex,
        int maxFollowUp)
    {
        var trimmed = roleplayRulesJson.Trim();
        if (trimmed.Length > 1000)
        {
            trimmed = trimmed[..1000];
        }

        return $"{questionContent}\nRoleplay slot rules (follow-up turn {nextFollowUpIndex}/{maxFollowUp}): {trimmed}";
    }

    private static bool IsBlockingSuspicion(bool isSuspicious, string? suspiciousReason)
    {
        if (!isSuspicious)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(suspiciousReason))
        {
            return true;
        }

        var segments = suspiciousReason.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (segments.Length == 0)
        {
            return true;
        }

        return !segments.All(segment =>
            segment.StartsWith("[QA_RANDOM_SAMPLE]", StringComparison.Ordinal)
            || segment.StartsWith("[AZURE_PRONUNCIATION_DELTA]", StringComparison.Ordinal)
            || segment.StartsWith("[DUAL_MODEL_DEGRADED", StringComparison.Ordinal));
    }
}
