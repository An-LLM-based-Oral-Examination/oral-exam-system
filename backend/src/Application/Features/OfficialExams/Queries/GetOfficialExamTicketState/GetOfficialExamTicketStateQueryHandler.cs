using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;

public sealed class GetOfficialExamTicketStateQueryHandler(
    IApplicationDbContext context,
    KioskSecurityOptions? kioskSecurityOptions = null,
    TimeProvider? clock = null)
    : IRequestHandler<GetOfficialExamTicketStateQuery, Result<OfficialExamTicketStateResponse>>
{
    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<OfficialExamTicketStateResponse>> Handle(
        GetOfficialExamTicketStateQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<OfficialExamTicketStateResponse>.Failure(
                "FORBIDDEN: Không xác định được danh tính thí sinh.");
        }

        if (_kioskSecurityOptions.EnforceMinimumVersion
            && !KioskVersionPolicy.IsSupported(request.KioskVersion, _kioskSecurityOptions.MinimumSupportedVersion))
        {
            return Result<OfficialExamTicketStateResponse>.Failure(
                KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion));
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role != UserRole.Student)
        {
            return Result<OfficialExamTicketStateResponse>.Failure(
                "FORBIDDEN: Chỉ thí sinh sở hữu vé thi mới được truy xuất trạng thái khôi phục Kiosk.");
        }

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Shift)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamTicketStateResponse>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticket.StudentId != actor.Id)
        {
            return Result<OfficialExamTicketStateResponse>.Failure(
                "FORBIDDEN: Bạn không có quyền truy cập vé thi của thí sinh khác.");
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: false,
            allowUnlockedPendingRebind: true,
            allowRecovery: true);
        if (deviceError is not null)
        {
            return Result<OfficialExamTicketStateResponse>.Failure(deviceError);
        }

        if (string.IsNullOrWhiteSpace(ticket.DeviceId)
            && OfficialExamDeviceGuard.TryNormalizeDeviceId(request.DeviceId, out var normalizedDeviceId)
            && await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
                context, ticket, normalizedDeviceId, isSealedRetry: false, cancellationToken))
        {
            return Result<OfficialExamTicketStateResponse>.Failure(OfficialExamErrors.DeviceMismatch);
        }

        var isExamPublished = ticket.Shift?.IsExamPublished ?? false;

        var violationCount = await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
            context,
            ticket.Id,
            ticket.LastDeviceUnlockedAt,
            cancellationToken);

        var hasBoundDevice = !string.IsNullOrWhiteSpace(ticket.DeviceId)
            && !string.IsNullOrWhiteSpace(ticket.DeviceSessionTokenHash);
        var sessionTokenSatisfied = hasBoundDevice
            && OfficialExamDeviceGuard.VerifySessionToken(request.KioskSessionToken, ticket.DeviceSessionTokenHash);

        var isKioskLocked = ticket.IsLocked || ticket.Status is
            ExamTicketStatus.Submitted or
            ExamTicketStatus.AiGraded or
            ExamTicketStatus.Audited or
            ExamTicketStatus.Published or
            ExamTicketStatus.Locked;

        var isShiftInProgress = string.Equals(ticket.Shift?.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase);
        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var hasReachedShiftStart = ticket.Shift is null
            || ticket.Shift.StartTime == default
            || nowUtc >= TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime);

        var canExposeFollowUps = sessionTokenSatisfied
            && ticket.ResumeState is not ("HOLD" or "RESUME_READY" or "BLOCKED" or "SYNC_ONLY" or "SEALED_SYNC")
            && !isKioskLocked
            && isExamPublished
            && isShiftInProgress
            && hasReachedShiftStart
            && ticket.ExamStartedAt.HasValue
            && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal);

        // During sealed recovery only acknowledge verified turns. Never return prompts, audio paths or transcripts.
        var receiptsOnly = sessionTokenSatisfied && !isKioskLocked && isExamPublished && isShiftInProgress &&
            hasReachedShiftStart && ticket.ExamStartedAt.HasValue && ticket.Status == ExamTicketStatus.InProgress &&
            ticket.ResumeState is "SEALED_SYNC" or "SYNC_ONLY";
        var followUps = canExposeFollowUps || receiptsOnly
            ? await context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.TicketId == ticket.Id && (!receiptsOnly || (s.RoleplayResponseMode != null && s.AudioVerifiedAt != null && s.AudioHashSha256 != null)) && (s.IsFollowUp || s.GeneratedFollowUpPrompt != null || (s.AudioVerifiedAt != null && (s.RecordingFinalized || s.SelectedTakeNumber == null))))
                .OrderBy(s => s.SubmittedAt)
                .ThenBy(s => s.FollowUpIndex)
                .Select(s => new WorkstationFollowUpItemDto(
                    s.Id,
                    s.ParentSubmissionId,
                    s.ExamQuestionId,
                    s.FollowUpIndex,
                    s.RoleplayResponseMode == null ? s.FollowUpPrompt : null,
                    receiptsOnly ? null : s.RoleplayResponseMode == null ? s.GeneratedFollowUpPrompt :
                        s.RoleplayResponseMode == "AUDIO_ONLY" || ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId) ||
                        context.ExamQuestionSubmissions.Any(later => later.TicketId == s.TicketId &&
                            later.ExamQuestionId == s.ExamQuestionId && later.FollowUpIndex > s.FollowUpIndex)
                            ? null : s.GeneratedFollowUpPrompt,
                    s.RoleplayResponseMode == null ? s.TranscriptWhisper : null,
                    receiptsOnly ? null : s.AudioObjectKey ?? s.AudioR2Url,
                    s.AudioHashSha256,
                    s.QuestionItemId, s.RoleplayResponseMode, s.FollowUpGenerationStatus, s.RoleplayPlaybackState,
                    s.RoleplayResponseMode == null ? null : s.SubmittedAt,
                    ticket.FinishedRoleplayQuestionIds.Contains(s.ExamQuestionId), s.RoleplayRetryAttempts))
                .ToListAsync(cancellationToken)
            : [];

        var submittedQuestionItemIds = canExposeFollowUps
            ? await context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.TicketId == ticket.Id
                    && s.QuestionItemId != null
                    && s.FollowUpIndex == 0
                    && s.GradingStatus != "draft"
                    && (s.RecordingFinalized || s.SelectedTakeNumber == null || !string.IsNullOrWhiteSpace(s.WrittenAnswerText)))
                .Select(s => s.QuestionItemId!.Value)
                .Distinct()
                .ToListAsync(cancellationToken)
            : new System.Collections.Generic.List<Guid>();

        var remainingStrikes = Math.Max(0, OfficialExamRules.WindowBlurLockThreshold - violationCount);
        var examDeadlineUtc = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        var remainingExamSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(examDeadlineUtc, nowUtc);
        var activeSection = TicketSectionClockHelper.GetActiveSection(ticket.SectionStates);
        var activeSectionRemainingSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(activeSection?.DeadlineUtc, nowUtc);
        var sectionStateDtos = TicketSectionClockHelper.ToDtos(ticket.SectionStates, nowUtc);
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(ticket.SlotStates);
        var activeSlotRemainingSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(activeSlot?.DeadlineUtc, nowUtc);
        var slotStateDtos = TicketSlotClockHelper.ToDtos(ticket.SlotStates, ticket.SectionStates, nowUtc);
        var shiftEndTimeUtc = ticket.Shift is not null && ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        var shiftCeilingUtc = ticket.Shift is not null && ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ExamShiftWindow.EndFor(ticket, ticket.Shift))
            : (DateTime?)null;
        var latestSessionIncident = await context.OperationalIncidents()
            .AsNoTracking()
            .Where(i => i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED")
            .OrderByDescending(i => i.ConsumedAt ?? i.ReportedAt)
            .Select(i => new { i.Id, i.DetectedAt })
            .FirstOrDefaultAsync(cancellationToken);
        string? ticketStateRecoveryMode = null;
        int? ticketStateFrozenRemainingSeconds = null;
        int? ticketStateFrozenRemainingSlotSeconds = null;
        if (latestSessionIncident is not null)
        {
            var incidentCause = await context.AuditLogs
                .AsNoTracking()
                .Where(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == latestSessionIncident.Id)
                .OrderByDescending(a => a.CreatedAt)
                .Select(a => a.Action)
                .FirstOrDefaultAsync(cancellationToken);
            ticketStateRecoveryMode = RecoveryHandler.ResolveRecoveryMode(incidentCause);
            var referenceUtc = ticket.ResumeState is "HOLD" or "RESUME_READY" && ticketStateRecoveryMode == "FREEZE"
                ? TicketSectionClockHelper.AsUtc(latestSessionIncident.DetectedAt)
                : nowUtc;
            ticketStateFrozenRemainingSeconds = RecoveryHandler.ComputeClampedFrozenRemainingSeconds(
                activeSection?.DeadlineUtc ?? examDeadlineUtc,
                referenceUtc,
                shiftCeilingUtc,
                nowUtc);
            if (activeSlot?.DeadlineUtc is not null)
            {
                ticketStateFrozenRemainingSlotSeconds = RecoveryHandler.ComputeClampedFrozenRemainingSeconds(
                    activeSlot.DeadlineUtc,
                    referenceUtc,
                    shiftCeilingUtc,
                    nowUtc);
            }
        }

        return Result<OfficialExamTicketStateResponse>.Success(new OfficialExamTicketStateResponse(
            ticket.Id,
            ticket.ShiftId,
            ticket.Status,
            isExamPublished,
            isKioskLocked,
            violationCount,
            OfficialExamRules.MaxAllowedWindowBlurs,
            OfficialExamRules.WindowBlurLockThreshold,
            remainingStrikes,
            nowUtc,
            ticket.DeviceId,
            ticket.DeviceLockedAt,
            ticket.DeviceUnlockCount,
            followUps,
            examDeadlineUtc,
            remainingExamSeconds,
            activeSection?.SectionId,
            activeSection?.DeadlineUtc,
            activeSectionRemainingSeconds,
            sectionStateDtos,
            ActiveSlotId: activeSlot?.SlotId,
            ActiveSlotDeadlineUtc: activeSlot?.DeadlineUtc,
            ActiveSlotRemainingSeconds: activeSlotRemainingSeconds,
            SlotStates: slotStateDtos,
            SubmittedQuestionItemIds: submittedQuestionItemIds,
            ExamCode: ticket.ExamCode,
            HasCheckInPhoto: !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
            CheckInPhotoCapturedAtUtc: ticket.CheckInPhotoCapturedAt,
            RequireCheckInPhoto: !string.Equals(ticket.Shift!.CheckInPhotoPolicy, CheckInPhotoPolicy.Disabled, StringComparison.Ordinal),
            CheckInPhotoPolicy: ticket.Shift.CheckInPhotoPolicy,
            DirectCheckInVerificationStatus: ticket.DirectCheckInVerificationStatus,
            DirectCheckInVerificationRequestedAtUtc: ticket.DirectCheckInVerificationRequestedAt,
            DirectCheckInVerificationConfirmedAtUtc: ticket.DirectCheckInVerificationConfirmedAt,
            ResumeState: ticket.ResumeState,
            CompensatedSeconds: ticket.CompensatedSeconds,
            RecoveryMode: ticketStateRecoveryMode,
            FrozenRemainingSeconds: ticketStateFrozenRemainingSeconds,
            FrozenRemainingSlotSeconds: ticketStateFrozenRemainingSlotSeconds,
            ShiftEndTimeUtc: shiftEndTimeUtc,
            StorageNamespace: TicketConfiguration.StorageNamespace(ticket),
            CheckedInAt: TicketConfiguration.AttendanceTime(ticket)));
    }
}
