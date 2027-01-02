using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;

public sealed class KioskHeartbeatCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null,
    ILogger<KioskHeartbeatCommandHandler>? logger = null,
    KioskSecurityOptions? kioskSecurityOptions = null)
    : IRequestHandler<KioskHeartbeatCommand, Result<KioskHeartbeatResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();

    public async Task<Result<KioskHeartbeatResponse>> Handle(
        KioskHeartbeatCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (_kioskSecurityOptions.EnforceMinimumVersion
            && !KioskVersionPolicy.IsSupported(request.KioskVersion, _kioskSecurityOptions.MinimumSupportedVersion))
        {
            return Result<KioskHeartbeatResponse>.Failure(
                KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion));
        }

        if (request.AudioLevelDb is < 0 or > 150)
        {
            return Result<KioskHeartbeatResponse>.Failure(
                "BAD_REQUEST: Chỉ số mức âm thanh micro (AudioLevelDb) phải nằm trong khoảng 0 đến 150 dB.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || !string.Equals(actor.Role, UserRole.Student, StringComparison.Ordinal))
        {
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.TicketNotFound);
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
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != actor.Id)
        {
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (ticket.Shift is null)
        {
            return Result<KioskHeartbeatResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true);

        if (deviceError is not null)
        {
            return Result<KioskHeartbeatResponse>.Failure(deviceError);
        }

        logger?.LogDebug(
            "Kiosk heartbeat accepted for TicketId={TicketId}, ShiftId={ShiftId}, KioskVersion={KioskVersion}, RemoteIpAddress={RemoteIpAddress}, AudioLevelDb={AudioLevelDb}.",
            ticket.Id,
            ticket.ShiftId,
            request.KioskVersion ?? "unknown",
            request.RemoteIpAddress ?? "unknown",
            request.AudioLevelDb);

        var nowUtc = AsUtc(_clock.GetUtcNow().UtcDateTime);
        var currentStatus = ticket.Status;
        var currentShiftStatus = ticket.Shift.Status;
        var currentIsLocked = ticket.IsLocked;
        var currentExamDeadlineField = ticket.ExamDeadlineUtc;
        var currentLastSyncAt = ticket.LastSyncAt;
        var currentResumeState = ticket.ResumeState;
        IReadOnlyList<TicketSectionState> currentSectionStates = ticket.SectionStates.ToList();
        IReadOnlyList<TicketSlotState> currentSlotStates = ticket.SlotStates.ToList();

        // Khởi tạo đồng hồ 2 tầng (trường hợp SV check-in ở Lobby trước khi Khảo thí mở ca),
        // Fast-forward 2 tầng (Section → Slot) khi quá ân hạn 5s, hoặc tự nộp khi đã vượt tổng hạn bài thi/ca thi (+5s grace) kể cả lúc ActiveSectionId == null.
        var preActiveSection = TicketSectionClockHelper.GetActiveSection(currentSectionStates);
        var preActiveSlot = TicketSlotClockHelper.GetActiveTimedSlot(currentSlotStates);
        var preEffectiveDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
        var needsSectionFastForward = preActiveSection is not null
            && preActiveSection.DeadlineUtc.HasValue
            && nowUtc > TicketSectionClockHelper.AsUtc(preActiveSection.DeadlineUtc.Value).AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds);
        var needsSlotFastForward = preActiveSlot is not null
            && preActiveSlot.DeadlineUtc.HasValue
            && nowUtc > TicketSectionClockHelper.AsUtc(preActiveSlot.DeadlineUtc.Value).AddSeconds(OfficialExamRules.SlotSubmissionGraceSeconds);
        var needsExamDeadlineAutoSubmit = preEffectiveDeadline.HasValue
            && nowUtc > preEffectiveDeadline.Value.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds);

        var isWithinShiftGrace = ticket.Shift.EndTime == default
            || nowUtc <= AsUtc(ticket.Shift.EndTime).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        var isFrozenInGrace = currentResumeState is "HOLD" or "RESUME_READY" && isWithinShiftGrace;

        var isPublishedInProgressTicket = !currentIsLocked
            && currentResumeState != "SEALED_SYNC"
            && !isFrozenInGrace
            && string.Equals(currentStatus, ExamTicketStatus.InProgress, StringComparison.Ordinal)
            && ticket.ExamStartedAt.HasValue
            && ticket.Shift.IsExamPublished
            && string.Equals(currentShiftStatus, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase);

        var needsSectionInit = isPublishedInProgressTicket
            && currentSectionStates.Count == 0
            && ticket.SessionSetId.HasValue
            && await context.OfficialExamSessionSets
                    .AsNoTracking()
                    .AnyAsync(
                        ss => ss.Id == ticket.SessionSetId.Value && ss.Structure.Sections.Any(),
                        cancellationToken);

        if (isPublishedInProgressTicket
            && (needsSectionInit || needsSectionFastForward || needsSlotFastForward || needsExamDeadlineAutoSubmit))
        {
            var synced = await context.ExecuteTicketDecisionAsync(
                ticket.Id,
                async ct =>
                {
                    var tracked = await context.StudentExamTickets
                        .Include(t => t.Shift)
                        .FirstOrDefaultAsync(t => t.Id == ticket.Id, ct);

                    if (tracked is null || tracked.Shift is null)
                    {
                        return ((
                            string Status,
                            string ShiftStatus,
                            bool IsLocked,
                            DateTime? ExamDeadlineUtc,
                            DateTime? LastSyncAt,
                            string? ResumeState,
                            IReadOnlyList<TicketSectionState> SectionStates,
                            IReadOnlyList<TicketSlotState> SlotStates)?)null;
                    }

                    var trackedWithinShiftGrace = tracked.Shift.EndTime == default
                        || nowUtc <= AsUtc(tracked.Shift.EndTime).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
                    var trackedFrozenInGrace = tracked.ResumeState is "HOLD" or "RESUME_READY" && trackedWithinShiftGrace;

                    if (tracked.IsLocked
                        || tracked.ResumeState == "SEALED_SYNC"
                        || trackedFrozenInGrace
                        || !string.Equals(tracked.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal)
                        || !tracked.Shift.IsExamPublished
                        || !string.Equals(tracked.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                    {
                        var latestSections = await context.TicketSectionStates
                            .AsNoTracking()
                            .Where(s => s.TicketId == tracked.Id)
                            .OrderBy(s => s.SectionOrderIndex)
                            .ToListAsync(ct);
                        var latestSlots = await context.TicketSlotStates
                            .AsNoTracking()
                            .Where(s => s.TicketId == tracked.Id)
                            .OrderBy(s => s.SlotOrderInSection)
                            .ToListAsync(ct);

                        return (
                            tracked.Status,
                            tracked.Shift.Status,
                            tracked.IsLocked,
                            tracked.ExamDeadlineUtc,
                            tracked.LastSyncAt,
                            tracked.ResumeState,
                            (IReadOnlyList<TicketSectionState>)latestSections,
                            (IReadOnlyList<TicketSlotState>)latestSlots);
                    }

                    var outcome = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                        context,
                        tracked,
                        tracked.Shift,
                        nowUtc,
                        ct);

                    return (
                        tracked.Status,
                        tracked.Shift.Status,
                        tracked.IsLocked,
                        tracked.ExamDeadlineUtc,
                        tracked.LastSyncAt,
                        tracked.ResumeState,
                        outcome.States,
                        outcome.SlotStates ?? []);
                },
                cancellationToken);

            if (synced.HasValue)
            {
                currentStatus = synced.Value.Status;
                currentShiftStatus = synced.Value.ShiftStatus;
                currentIsLocked = synced.Value.IsLocked;
                currentExamDeadlineField = synced.Value.ExamDeadlineUtc;
                currentLastSyncAt = synced.Value.LastSyncAt;
                currentResumeState = synced.Value.ResumeState;
                currentSectionStates = synced.Value.SectionStates;
                currentSlotStates = synced.Value.SlotStates;
            }
        }

        var shiftEndUtc = AsUtc(ticket.Shift.EndTime);
        var rawRemainingSeconds = Math.Floor((shiftEndUtc - nowUtc).TotalSeconds);
        var remainingShiftSeconds = rawRemainingSeconds <= 0
            ? 0
            : (rawRemainingSeconds >= int.MaxValue ? int.MaxValue : (int)rawRemainingSeconds);

        var examDeadlineUtc = currentExamDeadlineField.HasValue && ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.MinUtc(currentExamDeadlineField.Value, shiftEndUtc)
            : (currentExamDeadlineField.HasValue ? AsUtc(currentExamDeadlineField.Value) : (ticket.Shift.EndTime != default ? shiftEndUtc : (DateTime?)null));
        var remainingExamSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(examDeadlineUtc, nowUtc);
        var sectionStateDtos = TicketSectionClockHelper.ToDtos(currentSectionStates, nowUtc);
        var activeSection = TicketSectionClockHelper.GetActiveSection(currentSectionStates);
        var activeSectionRemainingSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(activeSection?.DeadlineUtc, nowUtc);

        var slotStateDtos = TicketSlotClockHelper.ToDtos(currentSlotStates, currentSectionStates, nowUtc);
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(currentSlotStates);
        var activeSlotRemainingSeconds = TicketSectionClockHelper.ComputeRemainingSeconds(activeSlot?.DeadlineUtc, nowUtc);

        var isLocked = currentIsLocked
            || string.Equals(currentStatus, ExamTicketStatus.Locked, StringComparison.Ordinal);
        // ValidateBoundDeviceAndSession(requireBoundDevice: true) đã xác nhận thiết bị đang khớp nên không yêu cầu mở khóa tại nhánh thành công.
        const bool deviceUnlockRequired = false;
        var graceSeconds = OfficialExamRules.SectionSubmissionGraceSeconds;
        var shiftExpired = ticket.Shift.EndTime != default && nowUtc > shiftEndUtc.AddSeconds(graceSeconds);
        var examExpired = currentExamDeadlineField.HasValue && examDeadlineUtc.HasValue && nowUtc > examDeadlineUtc.Value.AddSeconds(graceSeconds);
        var currentFrozenInGrace = currentResumeState is "HOLD" or "RESUME_READY"
            && (ticket.Shift.EndTime == default
                || nowUtc <= shiftEndUtc.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds));
        var shouldTerminateExam = isLocked
            || currentStatus is ExamTicketStatus.Locked
                or ExamTicketStatus.Submitted
                or ExamTicketStatus.AiGraded
                or ExamTicketStatus.Audited
                or ExamTicketStatus.Published
            || (!currentFrozenInGrace && (shiftExpired || examExpired) && !currentLastSyncAt.HasValue)
            || !ExamShiftWindow.IsOpenStatus(currentShiftStatus);

        var allowMultipleDisplays = ticket.Shift.AllowMultipleDisplays;

        var isSuspended = currentStatus == ExamTicketStatus.Audited &&
            OfficialExamTicketScoreHelper.IsSuspended(await context.StudentExamTickets.AsNoTracking()
                .Include(t => t.LecturerAudit).SingleAsync(t => t.Id == ticket.Id, cancellationToken));
        var notice = isSuspended ? "Phiên thi đã bị đình chỉ. Vui lòng liên hệ Giám thị." : BuildNotice(
            isLocked,
            shouldTerminateExam,
            request.DisplayCount,
            ticket.Shift.EnableFocusMonitoring ? request.IsFullscreen : null,
            request.AudioLevelDb,
            allowMultipleDisplays);

        return Result<KioskHeartbeatResponse>.Success(new KioskHeartbeatResponse(
            TicketId: ticket.Id,
            ShiftId: ticket.ShiftId,
            TicketStatus: currentStatus,
            ShiftStatus: currentShiftStatus,
            ServerUtcNow: nowUtc,
            RemainingShiftSeconds: remainingShiftSeconds,
            IsLocked: isLocked,
            DeviceUnlockRequired: deviceUnlockRequired,
            ShouldTerminateExam: shouldTerminateExam,
            Notice: notice,
            ExamDeadlineUtc: examDeadlineUtc,
            RemainingExamSeconds: remainingExamSeconds,
            ActiveSectionId: activeSection?.SectionId,
            ActiveSectionDeadlineUtc: activeSection?.DeadlineUtc,
            ActiveSectionRemainingSeconds: activeSectionRemainingSeconds,
            SectionStates: sectionStateDtos,
            ActiveSlotId: activeSlot?.SlotId,
            ActiveSlotDeadlineUtc: activeSlot?.DeadlineUtc,
            ActiveSlotRemainingSeconds: activeSlotRemainingSeconds,
            SlotStates: slotStateDtos,
            AllowMultipleDisplays: allowMultipleDisplays, EnableFocusMonitoring: ticket.Shift.EnableFocusMonitoring,
            IsSuspended: isSuspended));
    }

    private static string? BuildNotice(
        bool isLocked,
        bool shouldTerminateExam,
        int? displayCount,
        bool? isFullscreen,
        int? audioLevelDb,
        bool allowMultipleDisplays)
    {
        var notices = new List<string>();

        if (isLocked)
        {
            notices.Add("Vé thi đã bị khóa. Vui lòng ngừng làm bài và liên hệ Giám thị hoặc Cán bộ Khảo thí.");
        }
        else if (shouldTerminateExam)
        {
            notices.Add("Ca thi đã kết thúc hoặc bài thi đã hoàn tất. Kiosk cần dừng phiên làm bài.");
        }

        if (!allowMultipleDisplays && displayCount is > 1)
        {
            notices.Add(
                $"Phát hiện {displayCount.Value} màn hình đang kết nối (MULTI_MONITOR). Vui lòng ngắt màn hình phụ và gửi sự kiện MULTI_MONITOR idempotent.");
        }

        if (isFullscreen == false)
        {
            notices.Add("Ứng dụng Kiosk không ở chế độ toàn màn hình (FULLSCREEN_EXIT).");
        }

        if (audioLevelDb is >= 0 and < 10)
        {
            notices.Add("Tín hiệu micro quá nhỏ hoặc đang bị tắt tiếng (MICROPHONE_LOW_SIGNAL). Vui lòng kiểm tra lại thiết bị thu âm.");
        }

        return notices.Count > 0 ? string.Join(" ", notices) : null;
    }

    private static DateTime AsUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };
}
