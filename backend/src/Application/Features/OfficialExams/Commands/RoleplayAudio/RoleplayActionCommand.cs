using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;

public enum RoleplayAction { Invalid, Audio, Playing, Completed, Finish }
public sealed record RoleplayActionCommand(Guid ActorId, Guid TicketId, Guid TargetId,
    RoleplayAction Action, string? DeviceId, string? SessionToken) : IRequest<Result<RoleplayActionResponse>>;
public sealed record RoleplayActionResponse(string PlaybackState, string? AudioBase64 = null, string? ContentType = null);

public sealed class RoleplayActionHandler(IApplicationDbContext db, IStorageService storage,
    ITextToSpeechService? tts = null, TimeProvider? clock = null)
    : IRequestHandler<RoleplayActionCommand, Result<RoleplayActionResponse>>
{
    private const string Unavailable = "CONFLICT: ROLEPLAY_AUDIO_UNAVAILABLE";
    private const string Closed = "CONFLICT: ROLEPLAY_CLOSED";

    public async Task<Result<RoleplayActionResponse>> Handle(RoleplayActionCommand request, CancellationToken ct)
    {
        // Reserve TTS under the ticket lock. Provider and storage I/O always run outside the transaction.
        ResolvedSlotRuntimeConfig? reservedSlot = null;
        var claim = await DecideAsync(request, null, false, ct, slot => reservedSlot = slot);
        if (!claim.IsSuccess || request.Action != RoleplayAction.Audio) return claim;
        var row = await db.ExamQuestionSubmissions.AsNoTracking()
            .SingleOrDefaultAsync(x => x.TicketId == request.TicketId && x.Id == request.TargetId, ct);
        if (row is null) return Result<RoleplayActionResponse>.Failure(Unavailable);
        var key = row.GeneratedFollowUpAudioObjectKey;
        if (key is null)
        {
            if (reservedSlot is null || tts is null || row.RoleplayResponseMode != "AUDIO_AND_TEXT" ||
                string.IsNullOrWhiteSpace(row.GeneratedFollowUpPrompt))
                return Result<RoleplayActionResponse>.Failure(Unavailable);
            var timer = clock ?? TimeProvider.System;
            var startedAt = timer.GetUtcNow().UtcDateTime;
            DateTime? failedUntil = null;
            try
            {
                key = await RoleplaySpeech.SynthesizeAsync(tts, storage, request.TicketId, row.Id,
                    row.GeneratedFollowUpPrompt, row.RoleplaySpeakSlowly, ct,
                    () => failedUntil = timer.GetUtcNow().UtcDateTime);
            }
            catch (Exception ex) when (!ct.IsCancellationRequested && MediaFailure(ex))
            {
                await ExamSystemFault.RecordDualSpeechFaultAsync(db, request.TicketId, row.Id, reservedSlot,
                    startedAt, timer.GetUtcNow().UtcDateTime, fallback: true, CancellationToken.None);
                return Result<RoleplayActionResponse>.Failure(Unavailable);
            }
            if (failedUntil.HasValue && !ct.IsCancellationRequested)
                await ExamSystemFault.RecordDualSpeechFaultAsync(db, request.TicketId, row.Id, reservedSlot,
                    startedAt, failedUntil.Value, fallback: false, CancellationToken.None);

            // Retain the synthesized object even if the first download fails. Subsequent requests
            // read the same key without a second reservation or another call to the provider.
            var publish = await DecideAsync(request, key, true, ct);
            if (!publish.IsSuccess)
            {
                await RoleplaySpeech.QueueUnusedAsync(db, request.TicketId, row.Id, key, timer.GetUtcNow().UtcDateTime, ct);
                return publish;
            }
        }
        try
        {
            var audio = await RoleplaySpeech.ReadAsync(storage, request.TicketId, row.Id, key, ct);
            var release = await DecideAsync(request, key, true, ct);
            return release.IsSuccess
                ? Result<RoleplayActionResponse>.Success(new("NOT_PLAYED", audio.AudioBase64, audio.ContentType))
                : release;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested && MediaFailure(ex))
        {
            return Result<RoleplayActionResponse>.Failure(Unavailable);
        }
    }

    private static bool MediaFailure(Exception ex) => ex is IOException or InvalidDataException
        or OperationCanceledException or HttpRequestException or TimeoutException or InvalidOperationException;

    private Task<Result<RoleplayActionResponse>> DecideAsync(RoleplayActionCommand request, string? key,
        bool releasing, CancellationToken token, Action<ResolvedSlotRuntimeConfig>? reserved = null) =>
        db.ExecuteTicketDecisionAsync(request.TicketId, async ct =>
        {
            static Result<RoleplayActionResponse> Fail(string error) => Result<RoleplayActionResponse>.Failure(error);
            static Result<RoleplayActionResponse> Ok(string state) => Result<RoleplayActionResponse>.Success(new(state));
            var ticket = await db.StudentExamTickets.Include(x => x.Student).Include(x => x.Shift)
                .Include(x => x.SessionSet).Include(x => x.SectionStates).Include(x => x.SlotStates)
                .AsSplitQuery().SingleOrDefaultAsync(x => x.Id == request.TicketId, ct);
            if (ticket is null) return Fail(OfficialExamErrors.TicketNotFound);
            if (ticket.StudentId != request.ActorId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
                return Fail(OfficialExamErrors.Forbidden);
            var error = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, request.DeviceId,
                request.SessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true);
            if (error is not null) return Fail(error);
            if (ticket.IsLocked || ticket.Status != ExamTicketStatus.InProgress ||
                ticket.SessionSet is null || ticket.Shift is null) return Fail(Closed);

            var finish = request.Action == RoleplayAction.Finish;
            var row = finish ? null : await db.ExamQuestionSubmissions
                .SingleOrDefaultAsync(x => x.TicketId == ticket.Id && x.Id == request.TargetId, ct);
            if (!finish && row is null) return Fail(OfficialExamErrors.Forbidden);
            var questionId = row?.ExamQuestionId ?? request.TargetId;
            if (ticket.FinishedRoleplayQuestionIds.Contains(questionId)) return finish ? Ok("FINISHED") : Fail(Closed);
            var question = await db.ExamSetQuestions.AsNoTracking()
                .Include(x => x.StructureSlot).ThenInclude(x => x!.Section)
                .Include(x => x.StructureSlot).ThenInclude(x => x!.QuestionType)
                .FirstOrDefaultAsync(x => x.ExamSetId == ticket.SessionSet.ExamSetId && x.ExamQuestionId == questionId, ct);
            var slot = OfficialExamHandedOverSetResolver.ResolveSlotConfig(question);
            if (slot.RoleplayResponseMode is null) return Fail(OfficialExamErrors.FollowUpNotEnabled);

            if (finish)
            {
                // A sealed offline close may arrive after section timeout. It grants no new exam access.
                // A lost COMPLETED acknowledgement must not prevent a sealed close.
                // The finish marker takes precedence over any late playback callback.
                var closedAt = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
                if (!await RoleplayGrading.FinishAsync(db, ticket, questionId, closedAt, ct))
                    return Fail("CONFLICT: ROLEPLAY_RECEIPTS_PENDING");
                await db.SaveChangesAsync(ct);
                return Ok("FINISHED");
            }

            var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
            if (ticket.ResumeState is not (null or "ACTIVE") ||
                RecoveryGate.AnswerDeadlineError(ticket, ticket.SectionStates.FirstOrDefault(s => s.SectionId == slot.SectionId),
                    ticket.SlotStates.FirstOrDefault(s => s.SlotId == slot.StructureSlotId), now) != null ||
                ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, now, ticket) is not null ||
                !TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(ticket.SectionStates, slot.SectionId, now,
                    effectiveExamDeadlineUtc: TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift),
                    timeBasedRoleplay: true) ||
                !TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(ticket.SlotStates, slot.StructureSlotId,
                    now, timeBasedRoleplay: true)) return Fail(Closed);
            if (row is null || row.RoleplayResponseMode != slot.RoleplayResponseMode ||
                row.RoleplayResponseMode == "TEXT_ONLY" || string.IsNullOrWhiteSpace(row.GeneratedFollowUpPrompt) ||
                await db.ExamQuestionSubmissions.AsNoTracking().AnyAsync(x => x.TicketId == ticket.Id &&
                    x.ExamQuestionId == questionId && x.FollowUpIndex > row.FollowUpIndex, ct)) return Fail(Unavailable);

            switch (request.Action)
            {
                case RoleplayAction.Audio when row.RoleplayPlaybackState == "NOT_PLAYED":
                    if (releasing) row.GeneratedFollowUpAudioObjectKey ??= key;
                    else if (row.GeneratedFollowUpAudioObjectKey is null)
                    {
                        if (row.RoleplayResponseMode != "AUDIO_AND_TEXT" || tts is null ||
                            row.RoleplayAudioAttemptedAt.HasValue) return Fail(Unavailable);
                        row.RoleplayAudioAttemptedAt = now;
                        reserved?.Invoke(slot);
                    }
                    break;
                case RoleplayAction.Playing when row.RoleplayPlaybackState is "NOT_PLAYED" or "PLAYING"
                    && row.GeneratedFollowUpAudioObjectKey != null:
                    row.RoleplayPlaybackState = "PLAYING";
                    break;
                case RoleplayAction.Completed when row.RoleplayPlaybackState is "PLAYING" or "COMPLETED"
                    && row.GeneratedFollowUpAudioObjectKey != null:
                    row.RoleplayPlaybackState = "COMPLETED";
                    break;
                default:
                    return Fail(Unavailable);
            }
            await db.SaveChangesAsync(ct);
            return Ok(row.RoleplayPlaybackState);
        }, token);
}
