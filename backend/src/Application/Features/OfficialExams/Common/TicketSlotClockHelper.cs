using System;
using System.Collections.Generic;
using System.Linq;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Đồng hồ Server-Authoritative tầng 2 (Slot) và theo dõi lượt nghe Audio cho Kiosk MF-04 v4.1.
/// Mọi chuyển trạng thái tuân thủ tuyệt đối CHECK constraint ck_ticket_slot_states_machine
/// và partial unique index uq_ticket_slot_states_active_cover.
/// </summary>
public static class TicketSlotClockHelper
{
    public static bool NeedsSlotState(ExamStructureSection section, ExamStructureSlot slot) =>
        section.HasStrictSlotTimers || slot.MaxAudioPlays.HasValue;

    public static TicketSlotState? GetActiveTimedSlot(IEnumerable<TicketSlotState>? slotStates) =>
        slotStates?.FirstOrDefault(s =>
            s.AllocatedSeconds.HasValue
            && string.Equals(s.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal));

    public static KioskSlotStateDto ToDto(
        TicketSlotState state,
        Guid sectionId,
        DateTime nowUtc)
    {
        var remainingSeconds = state.AllocatedSeconds.HasValue
            && string.Equals(state.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal)
                ? TicketSectionClockHelper.ComputeRemainingSeconds(state.DeadlineUtc, nowUtc)
                : 0;

        int? remainingAudioPlays = state.MaxAudioPlays.HasValue
            ? Math.Max(0, state.MaxAudioPlays.Value - state.AudioPlayCount)
            : null;

        return new KioskSlotStateDto(
            SlotStateId: state.Id,
            SectionStateId: state.SectionStateId,
            SlotId: state.SlotId,
            SectionId: sectionId,
            SlotOrderInSection: state.SlotOrderInSection,
            Status: state.Status,
            AllocatedSeconds: state.AllocatedSeconds,
            CarryOverSeconds: state.CarryOverSeconds,
            StartedAt: state.StartedAt,
            DeadlineUtc: state.DeadlineUtc,
            CompletedAt: state.CompletedAt,
            CompletionReason: state.CompletionReason,
            UnusedSecondsCarriedOut: state.UnusedSecondsCarriedOut,
            RemainingSeconds: remainingSeconds,
            AudioPlayCount: state.AudioPlayCount,
            MaxAudioPlays: state.MaxAudioPlays,
            RemainingAudioPlays: remainingAudioPlays,
            LastAudioPlayedAt: state.LastAudioPlayedAt);
    }

    public static IReadOnlyList<KioskSlotStateDto> ToDtos(
        IEnumerable<TicketSlotState>? slotStates,
        IEnumerable<TicketSectionState>? sectionStates,
        DateTime nowUtc)
    {
        if (slotStates is null)
        {
            return [];
        }

        var sectionMetaByStateId = (sectionStates ?? [])
            .GroupBy(s => s.Id)
            .ToDictionary(g => g.Key, g => (g.First().SectionId, g.First().SectionOrderIndex));

        return slotStates
            .Select(s =>
            {
                var hasMeta = sectionMetaByStateId.TryGetValue(s.SectionStateId, out var meta);
                var resolvedSectionId = hasMeta
                    ? meta.SectionId
                    : (s.SectionState?.SectionId ?? s.Slot?.SectionId ?? Guid.Empty);
                var resolvedSectionOrder = hasMeta
                    ? meta.SectionOrderIndex
                    : (s.SectionState?.SectionOrderIndex ?? int.MaxValue);
                return (State: s, SectionId: resolvedSectionId, SectionOrder: resolvedSectionOrder);
            })
            .OrderBy(x => x.SectionOrder)
            .ThenBy(x => x.State.SlotOrderInSection)
            .Select(x => ToDto(x.State, x.SectionId, nowUtc))
            .ToList();
    }

    /// <summary>
    /// Kiểm tra Slot có còn nhận thao tác (nộp bài / lưu nháp / nghe audio) trong cửa sổ grace 5 giây không.
    /// Trả về null nếu hợp lệ, hoặc OfficialExamErrors.SlotLocked nếu đã quá hạn hoặc đã đóng.
    /// </summary>
    public static string? ValidateSlotAcceptsAnswer(
        IEnumerable<TicketSlotState>? slotStates,
        Guid? slotId,
        DateTime nowUtc,
        int graceSeconds = OfficialExamRules.SlotSubmissionGraceSeconds)
    {
        if (!slotId.HasValue || slotStates is null)
        {
            return null;
        }

        var state = slotStates.FirstOrDefault(s => s.SlotId == slotId.Value);
        if (state is null)
        {
            return null;
        }

        return ValidateSlotAcceptsAnswer(state, nowUtc, graceSeconds);
    }

    public static string? ValidateSlotAcceptsAnswer(
        TicketSlotState? state,
        DateTime nowUtc,
        int graceSeconds = OfficialExamRules.SlotSubmissionGraceSeconds)
    {
        if (state is null)
        {
            return null;
        }

        if (!state.AllocatedSeconds.HasValue)
        {
            return state.Status is TicketSlotStatus.Completed or TicketSlotStatus.TimedOut
                ? OfficialExamErrors.SlotLocked
                : null;
        }

        if (!string.Equals(state.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal))
        {
            return OfficialExamErrors.SlotLocked;
        }

        if (!state.DeadlineUtc.HasValue)
        {
            return OfficialExamErrors.SlotLocked;
        }

        if (TicketSectionClockHelper.AsUtc(nowUtc)
            > TicketSectionClockHelper.AsUtc(state.DeadlineUtc.Value).AddSeconds(graceSeconds))
        {
            return OfficialExamErrors.SlotLocked;
        }

        return null;
    }

    public static bool IsFollowUpAllowedBySlotClock(
        IEnumerable<TicketSlotState>? slotStates,
        Guid? slotId,
        DateTime nowUtc,
        bool timeBasedRoleplay = false)
    {
        if (!slotId.HasValue || slotStates is null)
        {
            return true;
        }

        var state = slotStates.FirstOrDefault(s => s.SlotId == slotId.Value);
        if (state is null)
        {
            return true;
        }

        if (!state.AllocatedSeconds.HasValue)
        {
            return state.Status is not (TicketSlotStatus.Completed or TicketSlotStatus.TimedOut);
        }

        if (!string.Equals(state.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal)
            || !state.DeadlineUtc.HasValue)
        {
            return false;
        }

        return (TicketSectionClockHelper.AsUtc(state.DeadlineUtc.Value) - TicketSectionClockHelper.AsUtc(nowUtc)).TotalSeconds
            >= (timeBasedRoleplay ? double.Epsilon : OfficialExamRules.FollowUpCutoffSeconds);
    }

    /// <summary>
    /// Đóng toàn bộ TicketSlotStates đang mở thuộc một Section khi Section đó kết thúc do MANUAL_NEXT hoặc SECTION_TIMEOUT.
    /// Bảo toàn nguyên vẹn AudioPlayCount &amp; LastAudioPlayedAt, tuân thủ tuyệt đối ck_ticket_slot_states_machine.
    /// </summary>
    public static void CloseOpenSlotsForSection(
        IEnumerable<TicketSlotState> slotStates,
        Guid sectionStateId,
        DateTime closedAtUtc,
        bool isSectionTimeout)
    {
        var utc = TicketSectionClockHelper.AsUtc(closedAtUtc);
        foreach (var slotState in slotStates)
        {
            if (slotState.SectionStateId != sectionStateId)
            {
                continue;
            }

            if (!string.Equals(slotState.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal)
                && !string.Equals(slotState.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal))
            {
                continue;
            }

            if (isSectionTimeout)
            {
                slotState.Status = TicketSlotStatus.TimedOut;
                slotState.CompletedAt = utc;
                slotState.CompletionReason = SlotCompletionReason.SectionTimeout;
                slotState.UnusedSecondsCarriedOut = 0;
            }
            else
            {
                // ck_ticket_slot_states_machine: strict timer + COMPLETED/MANUAL_NEXT yêu cầu started_at & deadline_utc NOT NULL
                if (slotState.AllocatedSeconds.HasValue && (!slotState.StartedAt.HasValue || !slotState.DeadlineUtc.HasValue))
                {
                    slotState.StartedAt = utc;
                    slotState.DeadlineUtc = utc;
                }

                slotState.Status = TicketSlotStatus.Completed;
                slotState.CompletedAt = utc;
                slotState.CompletionReason = SlotCompletionReason.ManualNext;
                slotState.UnusedSecondsCarriedOut = 0;
            }
        }
    }

    /// <summary>
    /// Đóng toàn bộ TicketSlotStates còn mở khi chốt nộp bài (EXAM_SUBMITTED) hoặc khóa niêm phong vé (TICKET_LOCKED).
    /// </summary>
    public static void CloseOpenSlotsOnFinalize(
        IEnumerable<TicketSlotState> slotStates,
        DateTime nowUtc,
        string completionReason)
    {
        var utc = TicketSectionClockHelper.AsUtc(nowUtc);
        var normalizedReason = completionReason is SlotCompletionReason.ExamSubmitted or SlotCompletionReason.TicketLocked
            ? completionReason
            : SlotCompletionReason.ExamSubmitted;

        foreach (var slotState in slotStates)
        {
            if (string.Equals(slotState.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal)
                || string.Equals(slotState.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal))
            {
                slotState.Status = TicketSlotStatus.Completed;
                slotState.CompletedAt = utc;
                slotState.CompletionReason = normalizedReason;
                slotState.UnusedSecondsCarriedOut = 0;
            }
        }
    }

    /// <summary>
    /// Kích hoạt hoặc tua nhanh (Fast-Forward) các Slot NOT_STARTED bên trong một Section đang IN_PROGRESS
    /// từ mốc cursorUtc và bị chặn trần tuyệt đối tại sectionDeadlineUtc.
    /// </summary>
    public static void ActivateOrFastForwardFollowingSlotsInSection(
        IEnumerable<TicketSlotState> slotStates,
        Guid sectionStateId,
        int afterSlotOrderInSection,
        DateTime cursorUtc,
        DateTime sectionDeadlineUtc,
        DateTime nowUtc,
        IReadOnlyList<ExamRecoveryIncident>? resumed = null)
    {
        var cursor = TicketSectionClockHelper.AsUtc(cursorUtc);
        var secDeadline = TicketSectionClockHelper.AsUtc(sectionDeadlineUtc);
        var utc = TicketSectionClockHelper.AsUtc(nowUtc);

        var pending = slotStates
            .Where(s => s.SectionStateId == sectionStateId
                && s.SlotOrderInSection > afterSlotOrderInSection
                && string.Equals(s.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal))
            .OrderBy(s => s.SlotOrderInSection)
            .ToList();

        if (pending.Count == 0)
        {
            return;
        }

        // Nhánh Untimed Audio-Tracked (allocated_seconds IS NULL): mở đồng thời toàn bộ slot cần đếm audio trong Section
        if (pending.All(s => !s.AllocatedSeconds.HasValue))
        {
            foreach (var untimed in pending)
            {
                untimed.Status = TicketSlotStatus.InProgress;
                untimed.StartedAt = cursor;
                untimed.DeadlineUtc = null;
                untimed.CarryOverSeconds = 0;
                untimed.CompletedAt = null;
                untimed.CompletionReason = null;
                untimed.UnusedSecondsCarriedOut = 0;
            }

            return;
        }

        // Nhánh Strict Slot Timers (allocated_seconds IS NOT NULL): chỉ tối đa 1 Slot IN_PROGRESS tại một thời điểm
        foreach (var next in pending)
        {
            if (!next.AllocatedSeconds.HasValue)
            {
                next.Status = TicketSlotStatus.InProgress;
                next.StartedAt = cursor;
                next.DeadlineUtc = null;
                next.CarryOverSeconds = 0;
                next.CompletedAt = null;
                next.CompletionReason = null;
                next.UnusedSecondsCarriedOut = 0;
                continue;
            }

            if (cursor >= secDeadline)
            {
                next.Status = TicketSlotStatus.TimedOut;
                next.StartedAt = null;
                next.DeadlineUtc = null;
                next.CompletedAt = secDeadline;
                next.CompletionReason = SlotCompletionReason.SectionTimeout;
                next.UnusedSecondsCarriedOut = 0;
                continue;
            }

            var nextDeadline = TicketSectionClockHelper.MinUtc(cursor.AddSeconds(next.AllocatedSeconds.Value), secDeadline);
            if (resumed is { Count: > 0 })
            {
                foreach (var gap in resumed)
                {
                    var detected = TicketSectionClockHelper.AsUtc(gap.DetectedAt);
                    if (detected >= cursor && detected < nextDeadline)
                    {
                        nextDeadline = TicketSectionClockHelper.MinUtc(
                            nextDeadline.AddSeconds(gap.CompensationSeconds),
                            secDeadline);
                    }
                }
            }

            if (nextDeadline <= utc)
            {
                next.Status = TicketSlotStatus.TimedOut;
                next.StartedAt = null;
                next.DeadlineUtc = null;
                next.CompletedAt = nextDeadline;
                next.CompletionReason = SlotCompletionReason.SlotTimeout;
                next.UnusedSecondsCarriedOut = 0;
                cursor = nextDeadline;
            }
            else
            {
                next.Status = TicketSlotStatus.InProgress;
                next.StartedAt = cursor;
                next.DeadlineUtc = nextDeadline;
                next.CarryOverSeconds = 0;
                next.CompletedAt = null;
                next.CompletionReason = null;
                next.UnusedSecondsCarriedOut = 0;
                break;
            }
        }
    }

    /// <summary>
    /// Khởi tạo các TicketSlotState còn thiếu cho danh sách TicketSectionStates của một vé thi.
    /// Trả về true nếu có ít nhất 1 TicketSlotState mới được thêm.
    /// </summary>
    public static bool EnsureSlotStatesForSections(
        Guid ticketId,
        IReadOnlyList<TicketSectionState> sectionStates,
        IReadOnlyList<ExamStructureSection> blueprintSections,
        List<TicketSlotState> existingSlotStates,
        DateTime nowUtc,
        Action<TicketSlotState> addSlotState,
        bool initializingTicket = false)
    {
        if (sectionStates.Count == 0 || blueprintSections.Count == 0)
        {
            return false;
        }

        var blueprintById = blueprintSections
            .GroupBy(s => s.Id)
            .ToDictionary(g => g.Key, g => g.First());
        // New attempts share one section deadline. Keep timed slots for tickets already
        // started under the sequential policy. If a legacy ticket lost every slot row,
        // rebuild conservatively from its blueprint instead of unlocking future slots.
        var legacyTimers = existingSlotStates.Any(s => s.AllocatedSeconds.HasValue)
            || (!initializingTicket && existingSlotStates.Count == 0);
        var existingBySlotId = existingSlotStates
            .Select(s => s.SlotId)
            .ToHashSet();

        var utc = TicketSectionClockHelper.AsUtc(nowUtc);
        var addedAny = false;

        foreach (var sectionState in sectionStates.OrderBy(s => s.SectionOrderIndex))
        {
            if (!blueprintById.TryGetValue(sectionState.SectionId, out var blueprintSection))
            {
                continue;
            }

            var trackedSlots = (blueprintSection.Slots ?? [])
                .Where(sl => NeedsSlotState(blueprintSection, sl))
                .OrderBy(sl => sl.SlotOrderInSection)
                .ToList();

            if (trackedSlots.Count == 0)
            {
                continue;
            }

            var newForSection = new List<TicketSlotState>(trackedSlots.Count);
            foreach (var slot in trackedSlots)
            {
                if (existingBySlotId.Contains(slot.Id))
                {
                    continue;
                }

                int? allocatedSeconds = legacyTimers && blueprintSection.HasStrictSlotTimers
                    ? Math.Max(15, slot.DurationSeconds ?? 60)
                    : null;

                var slotState = new TicketSlotState
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticketId,
                    SectionStateId = sectionState.Id,
                    SlotId = slot.Id,
                    SlotOrderInSection = slot.SlotOrderInSection,
                    Status = TicketSlotStatus.NotStarted,
                    AllocatedSeconds = allocatedSeconds,
                    CarryOverSeconds = 0,
                    UnusedSecondsCarriedOut = 0,
                    AudioPlayCount = 0,
                    MaxAudioPlays = slot.MaxAudioPlays,
                    LastAudioPlayedAt = null
                };

                if (string.Equals(sectionState.Status, TicketSectionStatus.TimedOut, StringComparison.Ordinal))
                {
                    slotState.Status = TicketSlotStatus.TimedOut;
                    slotState.CompletedAt = sectionState.CompletedAt ?? utc;
                    slotState.CompletionReason = SlotCompletionReason.SectionTimeout;
                }
                else if (string.Equals(sectionState.Status, TicketSectionStatus.Completed, StringComparison.Ordinal))
                {
                    var closeUtc = sectionState.CompletedAt ?? utc;
                    var reason = sectionState.CompletionReason switch
                    {
                        SectionCompletionReason.ManualNext => SlotCompletionReason.ManualNext,
                        SectionCompletionReason.TicketLocked => SlotCompletionReason.TicketLocked,
                        _ => SlotCompletionReason.ExamSubmitted
                    };
                    if (allocatedSeconds.HasValue && reason == SlotCompletionReason.ManualNext)
                    {
                        slotState.StartedAt = closeUtc;
                        slotState.DeadlineUtc = closeUtc;
                    }
                    slotState.Status = TicketSlotStatus.Completed;
                    slotState.CompletedAt = closeUtc;
                    slotState.CompletionReason = reason;
                }

                addSlotState(slotState);
                existingSlotStates.Add(slotState);
                existingBySlotId.Add(slot.Id);
                newForSection.Add(slotState);
                addedAny = true;
            }

            // Nếu Section đang IN_PROGRESS và chưa có Slot strict nào đang chạy -> kích hoạt / fast-forward theo mốc sectionState.StartedAt
            if (newForSection.Count > 0
                && string.Equals(sectionState.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal)
                && sectionState.DeadlineUtc.HasValue)
            {
                var hasActiveStrict = existingSlotStates.Any(s =>
                    s.SectionStateId == sectionState.Id
                    && s.AllocatedSeconds.HasValue
                    && string.Equals(s.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal));

                if (!hasActiveStrict)
                {
                    var startCursor = sectionState.StartedAt ?? utc;
                    var secDeadline = TicketSectionClockHelper.AsUtc(sectionState.DeadlineUtc.Value);
                    if (secDeadline < startCursor)
                    {
                        secDeadline = startCursor;
                    }

                    // Nếu mới khởi tạo ngay tại startCursor == utc và Slot 1 là strict timer -> luôn mở Slot 1 (kể cả khi secDeadline == utc)
                    if (newForSection.All(s => s.AllocatedSeconds.HasValue) && startCursor >= utc)
                    {
                        var firstSlot = newForSection.OrderBy(s => s.SlotOrderInSection).First();
                        var firstDeadline = TicketSectionClockHelper.MinUtc(
                            utc.AddSeconds(firstSlot.AllocatedSeconds!.Value),
                            secDeadline);
                        if (firstDeadline < utc)
                        {
                            firstDeadline = utc;
                        }

                        firstSlot.Status = TicketSlotStatus.InProgress;
                        firstSlot.StartedAt = utc;
                        firstSlot.DeadlineUtc = firstDeadline;
                    }
                    else
                    {
                        ActivateOrFastForwardFollowingSlotsInSection(
                            existingSlotStates,
                            sectionState.Id,
                            afterSlotOrderInSection: 0,
                            cursorUtc: startCursor,
                            sectionDeadlineUtc: secDeadline,
                            nowUtc: utc);
                    }
                }
            }
        }

        return addedAny;
    }
}
