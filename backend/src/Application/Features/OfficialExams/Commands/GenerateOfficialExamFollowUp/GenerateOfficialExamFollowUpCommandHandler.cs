using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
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
    ILogger<GenerateOfficialExamFollowUpCommandHandler>? logger = null)
    : IRequestHandler<GenerateOfficialExamFollowUpCommand, Result<OfficialExamNextFollowUpResponse>>
{
    public async Task<Result<OfficialExamNextFollowUpResponse>> Handle(
        GenerateOfficialExamFollowUpCommand request,
        CancellationToken cancellationToken)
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
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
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

        var nowUtc = DateTime.UtcNow;
        var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc);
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
        var preEffectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            : null;
        var sectionAllowsFollowUp = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
            ticket.SectionStates,
            slotConfig.SectionId,
            nowUtc,
            effectiveExamDeadlineUtc: preEffectiveExamDeadline);
        var slotAllowsFollowUp = TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
            ticket.SlotStates,
            slotConfig.StructureSlotId,
            nowUtc);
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
                FollowUpPrompt: submission.GeneratedFollowUpPrompt.Trim(),
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.Generated));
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

                var nowLockUtc = DateTime.UtcNow;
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
                FollowUpPrompt: preClaim.ExistingPrompt,
                QuestionItemId: submission.QuestionItemId,

                Outcome: OfficialExamFollowUpOutcome.Generated));
        }

        var attemptClaim = await ClaimFollowUpAttemptAsync(
            context,
            request.TicketId,
            submission.Id,
            slotConfig.SectionId,
            slotConfig.StructureSlotId,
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
        followUpTimeout.CancelAfter(TimeSpan.FromSeconds(OfficialExamRules.FollowUpCutoffSeconds));
        cancellationToken = followUpTimeout.Token;

        var hasExistingEval = preClaim.HasExistingEval;
        var existingEvalPrompt = preClaim.ExistingEvalPrompt;
        var existingEvalSuspicious = preClaim.ExistingEvalSuspicious;
        var transcript = (preClaim.Transcript ?? submission.TranscriptWhisper)?.Trim() ?? string.Empty;

        try
        {

        if (preClaim.JobInFlight && !hasExistingEval)
        {
            // Worker đang xử lý submission này: chờ ngắn có giới hạn để tái sử dụng kết quả worker, tuyệt đối không gọi STT/LLM song song.
            var deadlineUtc = DateTime.UtcNow.AddSeconds(10);
            while (DateTime.UtcNow < deadlineUtc)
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
                    var pollNowUtc = DateTime.UtcNow;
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
                        : null;
                    var pollClockAllowsFollowUp = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                            pollSectionStates,
                            slotConfig.SectionId,
                            pollNowUtc,
                            effectiveExamDeadlineUtc: pollEffectiveDeadline)
                        && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                            pollSlotStates,
                            slotConfig.StructureSlotId,
                            pollNowUtc);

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
                        FollowUpPrompt: subSnap.GeneratedFollowUpPrompt.Trim(),
                        QuestionItemId: submission.QuestionItemId,

                        Outcome: OfficialExamFollowUpOutcome.Generated));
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
                    || (jobSnap.LockedUntil.HasValue && jobSnap.LockedUntil.Value <= DateTime.UtcNow))
                {
                    break;
                }
            }

            if (!hasExistingEval)
            {
                var stillProcessing = await context.GradingJobs
                    .AsNoTracking()
                    .AnyAsync(
                        j => j.SubmissionId == submission.Id
                            && j.Status == "processing"
                            && (j.LockedUntil == null || j.LockedUntil > DateTime.UtcNow),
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
                try
                {
                    var canTranscribeAudio = true;
                    if (!string.IsNullOrWhiteSpace(expectedHash))
                    {
                        audioShaVerified = await storageService.VerifySha256Async(audioKey, expectedHash, cancellationToken);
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
                        await using var stream = await storageService.OpenReadStreamAsync(audioKey, cancellationToken);
                        var stt = await speechToTextService.TranscribeDetailedAsync(
                            stream,
                            Path.GetFileName(audioKey),
                            SpeechCourseLanguage.UsesEnglishStt(question?.Course?.AcademicProgram?.Code)
                                ? SpeechCourseLanguage.EnglishHint
                                : question?.Course?.Code,
                            cancellationToken);
                        transcript = (stt.Text ?? string.Empty).Trim();
                        sttTimestampsJson = stt.TimestampsJson;
                        sttRanFromR2 = true;
                        transcriptionUnavailable = false;
                    }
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

        if (FollowUpPromptBuilder.IsStudentRefusalOrBlank(transcript))
        {
            var releaseError = await ReleaseDeferredGradingJobAsync(
                context,
                request,
                submission.Id,
                transcript,
                sttTimestampsJson,
                markTranscribed: sttRanFromR2 && audioShaVerified && isVoiceOnly && !string.IsNullOrWhiteSpace(transcript),
                releaseOnRevalidationFailure: preClaim.ExtendedJobLease,
                cancellationToken);
            if (releaseError is not null)
            {
                return Result<OfficialExamNextFollowUpResponse>.Failure(releaseError);
            }

            await CompleteFollowUpAttemptAsync(
                context,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                transcriptionUnavailable
                    ? OfficialExamRules.FollowUpStatusSkippedSystemError
                    : OfficialExamRules.FollowUpStatusSkippedNoFollowUp,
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

        var effectiveQuestionContent = question?.Content ?? string.Empty;
        if (examSetQuestion?.StructureSlot?.QuestionType?.ArchetypeCode == QuestionArchetype.AiRoleplay)
        {
            effectiveQuestionContent += KioskQuestionPresentation.RoleplayContext(question?.AuthoringConfigJson);
            effectiveQuestionContent += "\nContinue in character as the other participant in this scenario. " +
                "Ask one short, natural question responding to the student's last turn. Stay in the language of the scenario. " +
                "Do not give feedback, reveal the sample answer or repeat previous questions.";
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
        if (hasExistingEval)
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
                    previousFollowUpPrompts);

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
                    ThrowOnTransientFailure = false
                };

                var gradingResult = await aiGradingService.GradeAnswerAsync(aiRequest, cancellationToken);
                noFollowUpRequired = gradingResult.IsSuspicious || string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt);
                if (!gradingResult.IsSuspicious && !string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt))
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
                        previousFollowUpPrompts);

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
                cancellationToken);
            if (releaseError is not null)
            {
                return Result<OfficialExamNextFollowUpResponse>.Failure(releaseError);
            }

            await CompleteFollowUpAttemptAsync(
                context,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                noFollowUpRequired
                    ? OfficialExamRules.FollowUpStatusSkippedNoFollowUp
                    : OfficialExamRules.FollowUpStatusSkippedSystemError,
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
                var nowUtc = DateTime.UtcNow;
                var (revalidationError, lockedEffectiveExamDeadline) = await ValidateTrackedTicketForFollowUpAsync(context, request, nowUtc, ct);
                if (revalidationError is not null)
                {
                    if (preClaim.ExtendedJobLease)
                    {
                        await ReleaseOwnPendingJobInCurrentLockAsync(context, request.SubmissionId, nowUtc, ct);
                    }

                    return Result<OfficialExamNextFollowUpResponse>.Failure(revalidationError);
                }

                var tracked = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(s => s.Id == request.SubmissionId && s.TicketId == request.TicketId, ct);

                if (tracked is null)
                {
                    return Result<OfficialExamNextFollowUpResponse>.Failure("NOT_FOUND: Không tìm thấy bài nộp câu hỏi cho vé thi này.");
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
                        effectiveExamDeadlineUtc: lockedEffectiveExamDeadline)
                    && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                        latestSlotStates,
                        slotConfig.StructureSlotId,
                        nowUtc);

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
                    FollowUpPrompt: tracked.GeneratedFollowUpPrompt!.Trim(),
                    QuestionItemId: tracked.QuestionItemId,

                    Outcome: OfficialExamFollowUpOutcome.Generated));
            },
            cancellationToken);
        }
        catch (OperationCanceledException) when (!requestCancellationToken.IsCancellationRequested)
        {
            if (preClaim.ExtendedJobLease)
            {
                await TryReleaseOwnJobLeaseOnCancelAsync(context, request.TicketId, submission.Id, logger);
            }

            logger?.LogWarning(
                "Follow-up generation exceeded the {TimeoutSeconds}s budget for submission {SubmissionId}; continuing without a follow-up.",
                OfficialExamRules.FollowUpCutoffSeconds,
                submission.Id);

            await CompleteFollowUpAttemptAsync(
                context,
                request.TicketId,
                submission.Id,
                slotConfig.SectionId,
                slotConfig.StructureSlotId,
                OfficialExamRules.FollowUpStatusSkippedSystemError,
                CancellationToken.None);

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
        catch (OperationCanceledException)
        {
            if (preClaim.ExtendedJobLease)
            {
                await TryReleaseOwnJobLeaseOnCancelAsync(context, request.TicketId, submission.Id, logger);
            }

            throw;
        }
    }

    private static async Task<(bool IsOwner, bool TerminalSkipped, string Outcome)> ClaimFollowUpAttemptAsync(
        IApplicationDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid? sectionId,
        Guid? slotId,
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

                if (string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusGenerated, StringComparison.Ordinal)
                    || string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusSkippedSystemError, StringComparison.Ordinal)
                    || string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusSkippedNoFollowUp, StringComparison.Ordinal))
                {
                    return (false, true, string.Equals(tracked.FollowUpGenerationStatus,
                        OfficialExamRules.FollowUpStatusSkippedNoFollowUp, StringComparison.Ordinal)
                        ? OfficialExamFollowUpOutcome.NotRequired
                        : OfficialExamFollowUpOutcome.SystemError);
                }

                var nowUtc = DateTime.UtcNow;
                if (string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusProcessing, StringComparison.Ordinal))
                {
                    var elapsedSeconds = tracked.FollowUpGenerationStartedAt.HasValue
                        ? (nowUtc - tracked.FollowUpGenerationStartedAt.Value).TotalSeconds
                        : OfficialExamRules.FollowUpCutoffSeconds;
                    if (elapsedSeconds >= OfficialExamRules.FollowUpCutoffSeconds)
                    {
                        await CompleteFollowUpAttemptInCurrentLockAsync(
                            context,
                            ticketId,
                            tracked,
                            sectionId,
                            slotId,
                            OfficialExamRules.FollowUpStatusSkippedSystemError,
                            nowUtc,
                            ct);
                        return (false, true, OfficialExamFollowUpOutcome.SystemError);
                    }

                    return (false, false, OfficialExamFollowUpOutcome.Processing);
                }

                tracked.FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusProcessing;
                tracked.FollowUpCorrelationId = Guid.NewGuid();
                tracked.FollowUpGenerationStartedAt = nowUtc;
                tracked.FollowUpGenerationCompletedAt = null;
                tracked.FollowUpCompensatedSeconds = 0;
                await context.SaveChangesAsync(ct);
                return (true, false, OfficialExamFollowUpOutcome.Processing);
            },
            cancellationToken);
    }

    private static async Task CompleteFollowUpAttemptAsync(
        IApplicationDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid? sectionId,
        Guid? slotId,
        string terminalStatus,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                var tracked = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(s => s.Id == submissionId && s.TicketId == ticketId, ct);
                if (tracked is not null)
                {
                    await CompleteFollowUpAttemptInCurrentLockAsync(
                        context, ticketId, tracked, sectionId, slotId, terminalStatus, DateTime.UtcNow, ct);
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
        CancellationToken cancellationToken)
    {
        if (!string.Equals(tracked.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusProcessing, StringComparison.Ordinal))
        {
            return;
        }

        var startedAt = tracked.FollowUpGenerationStartedAt ?? nowUtc;
        var compensatedSeconds = Math.Clamp(
            (int)Math.Ceiling(Math.Max(0, (nowUtc - startedAt).TotalSeconds)),
            0,
            OfficialExamRules.FollowUpCutoffSeconds);

        tracked.FollowUpGenerationStatus = terminalStatus;
        tracked.FollowUpGenerationCompletedAt = nowUtc;
        tracked.FollowUpCompensatedSeconds = compensatedSeconds;

        if (compensatedSeconds > 0)
        {
            var ticket = await context.StudentExamTickets
                .Include(t => t.Shift)
                .FirstOrDefaultAsync(t => t.Id == ticketId, cancellationToken);
            if (ticket is not null && ticket.ExamDeadlineUtc.HasValue)
            {
                var shiftEndUtc = TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);
                ticket.ExamDeadlineUtc = TicketSectionClockHelper.MinUtc(
                    TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value).AddSeconds(compensatedSeconds),
                    shiftEndUtc);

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
        ILogger<GenerateOfficialExamFollowUpCommandHandler>? logger)
    {
        try
        {
            await context.ExecuteTicketDecisionAsync(
                ticketId,
                async ct =>
                {
                    await ReleaseOwnPendingJobInCurrentLockAsync(context, submissionId, DateTime.UtcNow, ct);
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
        CancellationToken cancellationToken)
    {
        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var nowUtc = DateTime.UtcNow;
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
            trackedTicket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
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

        var shiftError = ExamShiftWindow.ValidateActiveSubmissionWindow(trackedTicket.Shift, nowUtc);
        var effectiveExamDeadline = trackedTicket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(trackedTicket, trackedTicket.Shift)
            : null;
        return (shiftError, effectiveExamDeadline);
    }

    private static bool IsBlockingSuspicion(bool isSuspicious, string? suspiciousReason)
    {
        if (!isSuspicious)
        {
            return false;
        }

        var trimmed = suspiciousReason?.Trim();
        return !(trimmed is not null
            && trimmed.StartsWith("[QA_RANDOM_SAMPLE]", StringComparison.Ordinal)
            && !trimmed.Contains('|'));
    }
}
