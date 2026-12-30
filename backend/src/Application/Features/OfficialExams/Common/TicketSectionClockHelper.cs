using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record TicketSectionClockOutcome(
    IReadOnlyList<TicketSectionState> States,
    Guid? ActiveSectionId,
    bool AutoSubmittedOnTimeout,
    IReadOnlyList<TicketSlotState>? SlotStates = null,
    Guid? ActiveSlotId = null);

/// <summary>
/// Đồng hồ Server-Authoritative 2 tầng (Section → Slot) cho Kiosk MF-04 v4.1:
/// - Tầng Section: CỨNG TUYỆT ĐỐI (carry-over = 0 giữa các Section).
/// - Tầng Slot: khởi tạo &amp; tua nhanh nối tiếp theo server UTC, bảo toàn AudioPlayCount và WrittenAnswerText/DraftVersion.
/// - Tự nộp khi quá hạn tổng (đồng thời promote toàn bộ writing drafts 'draft' -&gt; 'pending'), khóa 5s grace &amp; cắt follow-up &lt; 15s.
/// </summary>
public static class TicketSectionClockHelper
{
    public static DateTime AsUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };

    public static DateTime MinUtc(DateTime a, DateTime b) => AsUtc(a) <= AsUtc(b) ? AsUtc(a) : AsUtc(b);

    public static DateTime MaxUtc(DateTime a, DateTime b) => AsUtc(a) >= AsUtc(b) ? AsUtc(a) : AsUtc(b);

    public static int ComputeRemainingSeconds(DateTime? deadlineUtc, DateTime nowUtc)
    {
        if (!deadlineUtc.HasValue)
        {
            return 0;
        }

        var raw = Math.Floor((AsUtc(deadlineUtc.Value) - AsUtc(nowUtc)).TotalSeconds);
        if (raw <= 0)
        {
            return 0;
        }

        return raw >= int.MaxValue ? int.MaxValue : (int)raw;
    }

    public static DateTime? ResolveEffectiveExamDeadline(StudentExamTicket ticket, RealExamSessionShift? shift)
    {
        if (ticket.ExamDeadlineUtc.HasValue)
        {
            if (shift is not null && shift.EndTime != default)
            {
                return MinUtc(ticket.ExamDeadlineUtc.Value, shift.EndTime);
            }

            return AsUtc(ticket.ExamDeadlineUtc.Value);
        }

        if (shift is not null && shift.EndTime != default)
        {
            return AsUtc(shift.EndTime);
        }

        return null;
    }

    public static KioskSectionStateDto ToDto(TicketSectionState state, DateTime nowUtc)
    {
        var remaining = string.Equals(state.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal)
            ? ComputeRemainingSeconds(state.DeadlineUtc, nowUtc)
            : 0;

        return new KioskSectionStateDto(
            SectionStateId: state.Id,
            SectionId: state.SectionId,
            SectionOrderIndex: state.SectionOrderIndex,
            Status: state.Status,
            AllocatedSeconds: state.AllocatedSeconds,
            CarryOverSeconds: state.CarryOverSeconds,
            StartedAt: state.StartedAt,
            DeadlineUtc: state.DeadlineUtc,
            CompletedAt: state.CompletedAt,
            CompletionReason: state.CompletionReason,
            UnusedSecondsCarriedOut: state.UnusedSecondsCarriedOut,
            RemainingSeconds: remaining);
    }

    public static IReadOnlyList<KioskSectionStateDto> ToDtos(
        IEnumerable<TicketSectionState> states,
        DateTime nowUtc) =>
        states
            .OrderBy(s => s.SectionOrderIndex)
            .Select(s => ToDto(s, nowUtc))
            .ToList();

    public static TicketSectionState? GetActiveSection(IEnumerable<TicketSectionState>? states) =>
        states?.FirstOrDefault(s => string.Equals(s.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal));

    /// <summary>
    /// Kiểm tra câu hỏi thuộc Phần thi có còn nằm trong cửa sổ nhận bài (IN_PROGRESS và &lt;= deadlineUtc + graceSeconds).
    /// Fail-closed nếu vé có danh sách TicketSectionStates nhưng không khớp sectionId; kiểm tra effectiveExamDeadlineUtc + graceSeconds nếu chưa có SectionStates.
    /// Trả về null nếu hợp lệ, hoặc OfficialExamErrors.SectionLocked nếu vi phạm.
    /// </summary>
    public static string? ValidateSectionAcceptsAnswer(
        IEnumerable<TicketSectionState>? states,
        Guid? sectionId,
        DateTime nowUtc,
        int graceSeconds = OfficialExamRules.SectionSubmissionGraceSeconds,
        DateTime? effectiveExamDeadlineUtc = null)
    {
        var stateList = states as ICollection<TicketSectionState> ?? states?.ToList();
        if (stateList is null || stateList.Count == 0)
        {
            if (effectiveExamDeadlineUtc.HasValue
                && AsUtc(nowUtc) > AsUtc(effectiveExamDeadlineUtc.Value).AddSeconds(graceSeconds))
            {
                return OfficialExamErrors.SectionLocked;
            }

            return null;
        }

        if (!sectionId.HasValue)
        {
            return OfficialExamErrors.SectionLocked;
        }

        var state = stateList.FirstOrDefault(s => s.SectionId == sectionId.Value);
        if (state is null)
        {
            return OfficialExamErrors.SectionLocked;
        }

        return ValidateSectionAcceptsAnswer(state, nowUtc, graceSeconds);
    }

    public static string? ValidateSectionAcceptsAnswer(
        TicketSectionState? state,
        DateTime nowUtc,
        int graceSeconds = OfficialExamRules.SectionSubmissionGraceSeconds)
    {
        if (state is null)
        {
            return null;
        }

        if (!string.Equals(state.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal))
        {
            return OfficialExamErrors.SectionLocked;
        }

        if (!state.DeadlineUtc.HasValue)
        {
            return OfficialExamErrors.SectionLocked;
        }

        if (AsUtc(nowUtc) > AsUtc(state.DeadlineUtc.Value).AddSeconds(graceSeconds))
        {
            return OfficialExamErrors.SectionLocked;
        }

        return null;
    }

    /// <summary>
    /// Kiểm tra còn đủ &gt;= 15 giây trong Phần thi hiện tại để sinh câu hỏi phụ (Follow-up) hay không.
    /// Fail-closed nếu vé có TicketSectionStates nhưng không tìm thấy sectionId khớp.
    /// </summary>
    public static bool IsFollowUpAllowedBySectionClock(
        IEnumerable<TicketSectionState>? states,
        Guid? sectionId,
        DateTime nowUtc,
        DateTime? effectiveExamDeadlineUtc = null,
        bool timeBasedRoleplay = false)
    {
        // A section may retain a later deadline after a shift is shortened. The upload
        // grace window never allows generating or replaying a new question.
        var cutoff = timeBasedRoleplay ? double.Epsilon : OfficialExamRules.FollowUpCutoffSeconds;
        if (effectiveExamDeadlineUtc.HasValue &&
            (AsUtc(effectiveExamDeadlineUtc.Value) - AsUtc(nowUtc)).TotalSeconds < cutoff)
            return false;
        var stateList = states as ICollection<TicketSectionState> ?? states?.ToList();
        if (stateList is null || stateList.Count == 0)
            return true;

        if (!sectionId.HasValue)
        {
            return false;
        }

        var state = stateList.FirstOrDefault(s => s.SectionId == sectionId.Value);
        if (state is null)
        {
            return false;
        }

        if (!string.Equals(state.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal)
            || !state.DeadlineUtc.HasValue)
        {
            return false;
        }

        return (AsUtc(state.DeadlineUtc.Value) - AsUtc(nowUtc)).TotalSeconds >= cutoff;
    }

    internal static void FastForwardFollowingSections(
        IEnumerable<TicketSectionState> states,
        int afterOrderIndex,
        DateTime cursorUtc,
        DateTime effectiveExamDeadline,
        DateTime nowUtc,
        IEnumerable<TicketSlotState>? slotStates = null,
        IReadOnlyList<ExamRecoveryIncident>? resumed = null)
    {
        var cursor = AsUtc(cursorUtc);
        var examDeadline = AsUtc(effectiveExamDeadline);
        var utc = AsUtc(nowUtc);
        var slotList = slotStates as ICollection<TicketSlotState> ?? slotStates?.ToList();

        var pendingNext = states
            .Where(s => s.SectionOrderIndex > afterOrderIndex
                && string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal))
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();

        foreach (var next in pendingNext)
        {
            if (cursor >= examDeadline)
            {
                next.Status = TicketSectionStatus.TimedOut;
                next.StartedAt = null;
                next.DeadlineUtc = null;
                next.CompletedAt = examDeadline;
                next.CompletionReason = SectionCompletionReason.SectionTimeout;
                next.UnusedSecondsCarriedOut = 0;
                if (slotList is not null)
                {
                    TicketSlotClockHelper.CloseOpenSlotsForSection(slotList, next.Id, examDeadline, isSectionTimeout: true);
                }
                continue;
            }

            var nextDeadline = MinUtc(cursor.AddSeconds(next.AllocatedSeconds), examDeadline);
            // The server may have compensated the previous part before receiving the offline handoff.
            // Replay only approved gaps in this part, without increasing the exam deadline again.
            if (resumed != null)
            {
                foreach (var gap in resumed)
                {
                    var detected = AsUtc(gap.DetectedAt);
                    if (detected >= cursor && detected < nextDeadline)
                        nextDeadline = MinUtc(nextDeadline.AddSeconds(gap.CompensationSeconds), examDeadline);
                }
            }
            if (nextDeadline <= utc)
            {
                next.Status = TicketSectionStatus.TimedOut;
                // A kiosk may already have answered this entire part offline.
                // Preserve its authoritative window for sealed delivery without reopening it.
                next.StartedAt = cursor;
                next.DeadlineUtc = nextDeadline;
                next.CompletedAt = nextDeadline;
                next.CompletionReason = SectionCompletionReason.SectionTimeout;
                next.UnusedSecondsCarriedOut = 0;
                if (slotList is not null)
                {
                    TicketSlotClockHelper.CloseOpenSlotsForSection(slotList, next.Id, nextDeadline, isSectionTimeout: true);
                }
                cursor = nextDeadline;
            }
            else
            {
                next.Status = TicketSectionStatus.InProgress;
                next.StartedAt = cursor;
                next.DeadlineUtc = nextDeadline;
                next.CarryOverSeconds = 0;
                next.CompletedAt = null;
                next.CompletionReason = null;
                next.UnusedSecondsCarriedOut = 0;
                if (slotList is not null)
                {
                    TicketSlotClockHelper.ActivateOrFastForwardFollowingSlotsInSection(
                        slotList,
                        next.Id,
                        afterSlotOrderInSection: 0,
                        cursorUtc: cursor,
                        sectionDeadlineUtc: nextDeadline,
                        nowUtc: utc,
                        resumed: resumed);
                }
                break;
            }
        }
    }

    /// <summary>
    /// Đóng mọi Phần thi chưa kết thúc (và các TicketSlotStates đã nạp của Phần đó) khi thí sinh nộp bài (EXAM_SUBMITTED)
    /// hoặc vé bị khóa vi phạm (TICKET_LOCKED). Tuân thủ tuyệt đối CHECK constraint ck_ticket_section_states_machine.
    /// </summary>
    public static void CloseOpenSectionsOnFinalize(
        IEnumerable<TicketSectionState> states,
        DateTime nowUtc,
        string completionReason)
    {
        var utc = AsUtc(nowUtc);
        var slotReason = string.Equals(completionReason, SectionCompletionReason.TicketLocked, StringComparison.Ordinal)
            ? SlotCompletionReason.TicketLocked
            : SlotCompletionReason.ExamSubmitted;

        foreach (var state in states)
        {
            if (string.Equals(state.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal)
                || string.Equals(state.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal))
            {
                state.Status = TicketSectionStatus.Completed;
                state.CompletedAt = utc;
                state.CompletionReason = completionReason;
                state.UnusedSecondsCarriedOut = 0;
            }

            if (state.SlotStates is { Count: > 0 })
            {
                TicketSlotClockHelper.CloseOpenSlotsOnFinalize(state.SlotStates, utc, slotReason);
            }
        }
    }

    /// <summary>
    /// Khởi tạo đồng hồ 2 tầng Section → Slot (khi Check-in lần đầu) hoặc chạy fast-forward 2 tầng các Section &amp; Slot quá hạn
    /// (khi Resume/Rebind/Heartbeat), bảo toàn nguyên vẹn AudioPlayCount và WrittenAnswerText/DraftVersion.
    /// BẮT BUỘC gọi bên trong khóa giao dịch (ExecuteShiftMutationAsync / ExecuteTicketDecisionAsync).
    /// Sử dụng SaveChangesAsync 2 pha khi đóng Section/Slot cũ &amp; mở Section/Slot mới để không vi phạm partial unique indexes.
    /// </summary>
    public static async Task<TicketSectionClockOutcome> InitializeOrFastForwardSectionsAsync(
        IApplicationDbContext db,
        StudentExamTicket ticket,
        RealExamSessionShift shift,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var utc = AsUtc(nowUtc);
        var shiftEndUtc = shift.EndTime != default ? AsUtc(ExamShiftWindow.EndFor(ticket, shift)) : utc.AddMinutes(60);

        OfficialExamSessionSet? sessionSet = null;
        if (ticket.SessionSetId.HasValue)
        {
            sessionSet = await db.OfficialExamSessionSets
                .AsNoTracking()
                .Include(ss => ss.Structure)
                    .ThenInclude(st => st.Sections)
                        .ThenInclude(sec => sec.Slots)
                .AsSplitQuery()
                .FirstOrDefaultAsync(ss => ss.Id == ticket.SessionSetId.Value, ct);
        }

        var orderedSections = sessionSet?.Structure?.Sections
            ?.OrderBy(s => s.OrderIndex)
            .ToList() ?? [];

        var totalDurationMinutes = orderedSections.Count > 0
            ? orderedSections.Sum(s => s.DurationMinutes)
            : (sessionSet?.Structure?.DurationMinutes > 0 ? sessionSet.Structure.DurationMinutes : 0);

        var dirty = false;
        if (!ticket.ExamStartedAt.HasValue)
        {
            ticket.ExamStartedAt = utc;
            dirty = true;
        }
        if (!ticket.ExamDeadlineUtc.HasValue)
        {
            ticket.ExamDeadlineUtc = totalDurationMinutes > 0
                ? MinUtc(AsUtc(ticket.ExamStartedAt.Value).AddMinutes(totalDurationMinutes), shiftEndUtc)
                : shiftEndUtc;
            dirty = true;
        }

        var effectiveExamDeadline = MinUtc(ticket.ExamDeadlineUtc.Value, shiftEndUtc);
        var effectiveExamDeadlineWithGrace = effectiveExamDeadline.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds);
        var isFrozenInGrace = ticket.ResumeState is "HOLD" or "RESUME_READY"
            && (shift.EndTime == default
                || utc <= AsUtc(shift.EndTime).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds));

        var states = await db.TicketSectionStates
            .Where(s => s.TicketId == ticket.Id)
            .OrderBy(s => s.SectionOrderIndex)
            .ToListAsync(ct);

        var slotStates = await db.TicketSlotStates
            .Where(s => s.TicketId == ticket.Id)
            .OrderBy(s => s.SlotOrderInSection)
            .ToListAsync(ct);

        var isNewlyInitialized = false;
        if (states.Count == 0 && orderedSections.Count > 0)
        {
            isNewlyInitialized = true;
            dirty = true;
            var alreadyExpiredPastGrace = !isFrozenInGrace
                && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal)
                && utc > effectiveExamDeadlineWithGrace;

            for (var i = 0; i < orderedSections.Count; i++)
            {
                var section = orderedSections[i];
                var allocatedSeconds = Math.Max(60, section.DurationMinutes * 60);
                var state = new TicketSectionState
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    SectionId = section.Id,
                    SectionOrderIndex = section.OrderIndex,
                    AllocatedSeconds = allocatedSeconds,
                    CarryOverSeconds = 0,
                    UnusedSecondsCarriedOut = 0
                };

                if (alreadyExpiredPastGrace)
                {
                    state.Status = TicketSectionStatus.TimedOut;
                    state.StartedAt = null;
                    state.DeadlineUtc = null;
                    state.CompletedAt = effectiveExamDeadline;
                    state.CompletionReason = SectionCompletionReason.SectionTimeout;
                    state.UnusedSecondsCarriedOut = 0;
                }
                else if (i == 0)
                {
                    var sectionDeadline = MinUtc(utc.AddSeconds(allocatedSeconds), effectiveExamDeadline);
                    if (sectionDeadline < utc)
                    {
                        sectionDeadline = utc;
                    }
                    state.Status = TicketSectionStatus.InProgress;
                    state.StartedAt = utc;
                    state.DeadlineUtc = sectionDeadline;
                }
                else
                {
                    state.Status = TicketSectionStatus.NotStarted;
                }

                db.TicketSectionStates.Add(state);
                states.Add(state);
            }

            if (TicketSlotClockHelper.EnsureSlotStatesForSections(
                ticket.Id,
                states,
                orderedSections,
                slotStates,
                utc,
                slotState => db.TicketSlotStates.Add(slotState),
                initializingTicket: true))
            {
                dirty = true;
            }

            if (alreadyExpiredPastGrace)
            {
                // Recovery-aware clients finalize explicitly after delivery, never extend the answering window.
                if (ticket.LastSyncAt.HasValue) {
                    await db.SaveChangesAsync(ct);
                    return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: false, slotStates, null);
                }
                await AutoSubmitExpiredTicketAsync(db, ticket, sessionSet?.ExamSetId, slotStates, utc, ct);
                await db.SaveChangesAsync(ct);
                return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: true, slotStates, null);
            }
        }
        else if (states.Count > 0 && orderedSections.Count > 0)
        {
            if (TicketSlotClockHelper.EnsureSlotStatesForSections(
                ticket.Id,
                states,
                orderedSections,
                slotStates,
                utc,
                slotState => db.TicketSlotStates.Add(slotState)))
            {
                dirty = true;
            }
        }

        if (states.Count == 0)
        {
            if (!isFrozenInGrace
                && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal)
                && utc > effectiveExamDeadlineWithGrace)
            {
                // Recovery-aware clients finalize explicitly after delivery, never extend the answering window.
                if (ticket.LastSyncAt.HasValue) {
                    await db.SaveChangesAsync(ct);
                    return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: false, slotStates, null);
                }
                await AutoSubmitExpiredTicketAsync(db, ticket, sessionSet?.ExamSetId, slotStates, utc, ct);
                await db.SaveChangesAsync(ct);
                return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: true, slotStates, null);
            }

            if (dirty)
            {
                await db.SaveChangesAsync(ct);
            }

            return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: false, slotStates, null);
        }

        // Fast-forward 2 tầng (Section → Slot) các Phần/Slot đã quá hạn (sau cửa sổ ân hạn 5s) nếu vé đang IN_PROGRESS (trừ vé đang đóng băng HOLD/RESUME_READY trong hạn +120s)
        var fastForwardedAny = false;
        if (!isNewlyInitialized && !isFrozenInGrace && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            var active = GetActiveSection(states);
            if (active is not null
                && active.DeadlineUtc.HasValue
                && utc > AsUtc(active.DeadlineUtc.Value).AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds))
            {
                dirty = true;
                fastForwardedAny = true;
                var cursorUtc = AsUtc(active.DeadlineUtc.Value);
                active.Status = TicketSectionStatus.TimedOut;
                active.CompletedAt = cursorUtc;
                active.CompletionReason = SectionCompletionReason.SectionTimeout;
                active.UnusedSecondsCarriedOut = 0;

                TicketSlotClockHelper.CloseOpenSlotsForSection(slotStates, active.Id, cursorUtc, isSectionTimeout: true);

                // Pha 1 SaveChanges: đảm bảo DB còn 0 bản ghi IN_PROGRESS cho cả Section và Strict Slot trước khi mở kế tiếp.
                await db.SaveChangesAsync(ct);

                var resumedGaps = await db.ExamRecoveryIncidents
                    .AsNoTracking()
                    .Where(i => i.TicketId == ticket.Id
                        && i.Kind == "SESSION_INTERRUPTED"
                        && i.Status == "RESUMED"
                        && i.CompensationSeconds > 0)
                    .OrderBy(i => i.DetectedAt)
                    .ToListAsync(ct);

                FastForwardFollowingSections(states, active.SectionOrderIndex, cursorUtc, effectiveExamDeadline, utc, slotStates, resumedGaps);
            }
            else if (active is not null && active.DeadlineUtc.HasValue)
            {
                var activeStrictSlot = slotStates.FirstOrDefault(s =>
                    s.SectionStateId == active.Id
                    && s.AllocatedSeconds.HasValue
                    && string.Equals(s.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal));

                if (activeStrictSlot is not null
                    && activeStrictSlot.DeadlineUtc.HasValue
                    && utc > AsUtc(activeStrictSlot.DeadlineUtc.Value).AddSeconds(OfficialExamRules.SlotSubmissionGraceSeconds))
                {
                    dirty = true;
                    fastForwardedAny = true;
                    var slotCursorUtc = AsUtc(activeStrictSlot.DeadlineUtc.Value);
                    activeStrictSlot.Status = TicketSlotStatus.TimedOut;
                    activeStrictSlot.CompletedAt = slotCursorUtc;
                    activeStrictSlot.CompletionReason = SlotCompletionReason.SlotTimeout;
                    activeStrictSlot.UnusedSecondsCarriedOut = 0;

                    // Pha 1 SaveChanges: hạ activeStrictSlot khỏi IN_PROGRESS trước khi kích hoạt Slot kế tiếp.
                    await db.SaveChangesAsync(ct);

                    TicketSlotClockHelper.ActivateOrFastForwardFollowingSlotsInSection(
                        slotStates,
                        active.Id,
                        afterSlotOrderInSection: activeStrictSlot.SlotOrderInSection,
                        cursorUtc: slotCursorUtc,
                        sectionDeadlineUtc: AsUtc(active.DeadlineUtc.Value),
                        nowUtc: utc);
                }
            }

            // Chỉ tự động chốt bài khi đã vượt tổng hạn bài thi/ca thi (+5s grace) HOẶC Phần cuối cùng kết thúc do SECTION_TIMEOUT.
            var currentActive = GetActiveSection(states);
            var hasNotStarted = states.Any(s => string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal));
            var lastSection = states.OrderBy(s => s.SectionOrderIndex).LastOrDefault();
            var allFinishedByTimeout = currentActive is null
                && !hasNotStarted
                && lastSection is not null
                && string.Equals(lastSection.Status, TicketSectionStatus.TimedOut, StringComparison.Ordinal);
            if (utc > effectiveExamDeadlineWithGrace || allFinishedByTimeout)
            {
                foreach (var openState in states.Where(s =>
                    string.Equals(s.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal)
                    || string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal)))
                {
                    openState.Status = TicketSectionStatus.TimedOut;
                    openState.CompletedAt = effectiveExamDeadline;
                    openState.CompletionReason = SectionCompletionReason.SectionTimeout;
                    openState.UnusedSecondsCarriedOut = 0;
                    TicketSlotClockHelper.CloseOpenSlotsForSection(slotStates, openState.Id, effectiveExamDeadline, isSectionTimeout: true);
                }

                // Recovery-aware clients finalize explicitly after delivery, never extend the answering window.
                if (ticket.LastSyncAt.HasValue) {
                    await db.SaveChangesAsync(ct);
                    return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: false, slotStates, null);
                }
                await AutoSubmitExpiredTicketAsync(db, ticket, sessionSet?.ExamSetId, slotStates, utc, ct);
                await db.SaveChangesAsync(ct);
                return new TicketSectionClockOutcome(states, null, AutoSubmittedOnTimeout: true, slotStates, null);
            }

            if (fastForwardedAny)
            {
                var closedSectionIds = states
                    .Where(s => s.Status is TicketSectionStatus.Completed or TicketSectionStatus.TimedOut)
                    .Select(s => s.SectionId)
                    .ToList();
                var closedSlotIds = slotStates
                    .Where(s => s.Status is TicketSlotStatus.Completed or TicketSlotStatus.TimedOut)
                    .Select(s => s.SlotId)
                    .ToList();
                await PromoteWritingDraftsForClosedScopeAsync(
                    db,
                    ticket.Id,
                    sessionSet?.ExamSetId,
                    closedSectionIds,
                    closedSlotIds,
                    utc,
                    ct,
                    deferWriting: ticket.LastSyncAt.HasValue);
            }
        }

        if (dirty)
        {
            await db.SaveChangesAsync(ct);
        }

        var finalActive = GetActiveSection(states);
        var finalActiveSlot = TicketSlotClockHelper.GetActiveTimedSlot(slotStates);
        return new TicketSectionClockOutcome(states, finalActive?.SectionId, AutoSubmittedOnTimeout: false, slotStates, finalActiveSlot?.SlotId);
    }

    internal sealed class ShiftClosePreloadCache(
        HashSet<Guid> existingJobSubmissionIds,
        Dictionary<Guid, List<GradingJob>> deferredPendingJobsBySubmissionId,
        Dictionary<Guid, List<ExamSetQuestion>> expectedQuestionsByExamSetId,
        Dictionary<Guid, Guid> questionTypeByQuestionId,
        Dictionary<Guid, string> archetypeByTypeId,
        Dictionary<Guid, List<ExamQuestionItem>> itemsByQuestionId)
    {
        public HashSet<Guid> ExistingJobSubmissionIds { get; } = existingJobSubmissionIds;
        public Dictionary<Guid, List<GradingJob>> DeferredPendingJobsBySubmissionId { get; } = deferredPendingJobsBySubmissionId;
        public Dictionary<Guid, List<ExamSetQuestion>> ExpectedQuestionsByExamSetId { get; } = expectedQuestionsByExamSetId;
        public Dictionary<Guid, Guid> QuestionTypeByQuestionId { get; } = questionTypeByQuestionId;
        public Dictionary<Guid, string> ArchetypeByTypeId { get; } = archetypeByTypeId;
        public Dictionary<Guid, List<ExamQuestionItem>> ItemsByQuestionId { get; } = itemsByQuestionId;
    }

    public static async Task FinalizeOnShiftCloseAsync(
        IApplicationDbContext db,
        StudentExamTicket ticket,
        Guid? examSetId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        await FinalizeOnShiftCloseAsync(db, ticket, examSetId, nowUtc, preload: null, ct);
    }

    internal static async Task FinalizeOnShiftCloseAsync(
        IApplicationDbContext db,
        StudentExamTicket ticket,
        Guid? examSetId,
        DateTime nowUtc,
        ShiftClosePreloadCache? preload,
        CancellationToken ct)
    {
        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return;
        }

        CloseOpenSectionsOnFinalize(ticket.SectionStates, nowUtc, SectionCompletionReason.ExamSubmitted);
        var slotStates = ticket.SlotStates.ToList();
        TicketSlotClockHelper.CloseOpenSlotsOnFinalize(slotStates, nowUtc, SlotCompletionReason.ExamSubmitted);
        await AutoSubmitExpiredTicketAsync(db, ticket, examSetId, slotStates, nowUtc, ct, preload);
    }

    private static async Task AutoSubmitExpiredTicketAsync(
        IApplicationDbContext db,
        StudentExamTicket ticket,
        Guid? examSetId,
        List<TicketSlotState> slotStates,
        DateTime nowUtc,
        CancellationToken ct,
        ShiftClosePreloadCache? preload = null)
    {
        await RecordingPolicy.SealPendingAsync(db, ticket.Id, null, nowUtc, ct);
        foreach (var openSlot in slotStates.Where(s =>
            string.Equals(s.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal)
            || string.Equals(s.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal)))
        {
            openSlot.Status = TicketSlotStatus.TimedOut;
            openSlot.CompletedAt = nowUtc;
            openSlot.CompletionReason = SlotCompletionReason.SectionTimeout;
            openSlot.UnusedSecondsCarriedOut = 0;
        }

        var existingSubmissions = preload is not null
            ? ticket.Submissions.ToList()
            : await db.ExamQuestionSubmissions
                .Where(s => s.TicketId == ticket.Id)
                .ToListAsync(ct);

        await RoleplayGrading.OnSubmissionAsync(db, existingSubmissions, nowUtc, ct);
        var existingSubIds = existingSubmissions.Select(s => s.Id).ToList();
        HashSet<Guid> existingJobSubIds;
        if (preload is not null)
        {
            existingJobSubIds = preload.ExistingJobSubmissionIds;
        }
        else
        {
            existingJobSubIds = existingSubIds.Count > 0
                ? (await db.GradingJobs.AsNoTracking()
                    .Where(j => existingSubIds.Contains(j.SubmissionId))
                    .Select(j => j.SubmissionId)
                    .ToListAsync(ct))
                    .ToHashSet()
                : new HashSet<Guid>();
        }

        foreach (var draft in existingSubmissions.Where(s =>
            string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
        {
            draft.GradingStatus = "pending";
            draft.SubmittedAt = nowUtc;

            if (!existingJobSubIds.Contains(draft.Id))
            {
                db.GradingJobs.Add(new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = draft.Id,
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = nowUtc,
                    CreatedAt = nowUtc,
                    UpdatedAt = nowUtc
                });
                existingJobSubIds.Add(draft.Id);
            }
        }

        var answeredMainKeys = existingSubmissions
            .Where(s => !s.IsFollowUp)
            .Select(s => (s.ExamQuestionId, s.QuestionItemId))
            .ToHashSet();

        var addedMissingCount = 0;
        if (examSetId.HasValue)
        {
            List<ExamSetQuestion> expectedQuestions;
            Dictionary<Guid, Guid> questionTypeByQuestionId;
            Dictionary<Guid, string> archetypeByTypeId;
            Dictionary<Guid, List<ExamQuestionItem>> itemsByQuestionId;

            if (preload is not null)
            {
                expectedQuestions = preload.ExpectedQuestionsByExamSetId.TryGetValue(examSetId.Value, out var cachedQuestions)
                    ? cachedQuestions
                    : [];
                questionTypeByQuestionId = preload.QuestionTypeByQuestionId;
                archetypeByTypeId = preload.ArchetypeByTypeId;
                itemsByQuestionId = preload.ItemsByQuestionId;
            }
            else
            {
                expectedQuestions = await db.ExamSetQuestions
                    .AsNoTracking()
                    .Include(esq => esq.StructureSlot)
                    .Where(esq => esq.ExamSetId == examSetId.Value)
                    .OrderBy(esq => esq.OrderIndex)
                    .ToListAsync(ct);

                var expectedQuestionIds = expectedQuestions.Select(esq => esq.ExamQuestionId).ToList();
                questionTypeByQuestionId = expectedQuestionIds.Count > 0
                    ? await db.ExamQuestions
                        .AsNoTracking()
                        .Where(q => expectedQuestionIds.Contains(q.Id))
                        .ToDictionaryAsync(q => q.Id, q => q.QuestionTypeId, ct)
                    : new Dictionary<Guid, Guid>();
                var distinctTypeIds = expectedQuestions
                    .Select(esq => esq.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                        ? slotTypeId
                        : (questionTypeByQuestionId.TryGetValue(esq.ExamQuestionId, out var qTypeId) ? qTypeId : Guid.Empty))
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                archetypeByTypeId = distinctTypeIds.Count > 0
                    ? await db.CourseQuestionTypes
                        .AsNoTracking()
                        .Where(qt => distinctTypeIds.Contains(qt.Id))
                        .ToDictionaryAsync(qt => qt.Id, qt => qt.ArchetypeCode, ct)
                    : new Dictionary<Guid, string>();

                itemsByQuestionId = expectedQuestionIds.Count > 0
                    ? (await db.ExamQuestionItems
                        .AsNoTracking()
                        .Where(i => expectedQuestionIds.Contains(i.ExamQuestionId))
                        .OrderBy(i => i.OrderIndex)
                        .ToListAsync(ct))
                        .GroupBy(i => i.ExamQuestionId)
                        .ToDictionary(g => g.Key, g => g.ToList())
                    : new Dictionary<Guid, List<ExamQuestionItem>>();
            }

            foreach (var esq in expectedQuestions)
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
                    : null;

                if (items is { Count: > 0 })
                {
                    foreach (var item in items)
                    {
                        if (answeredMainKeys.Contains((esq.ExamQuestionId, item.Id)))
                        {
                            continue;
                        }

                        var emptyItemSub = new ExamQuestionSubmission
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
                            SubmittedAt = nowUtc
                        };

                        db.ExamQuestionSubmissions.Add(emptyItemSub);
                        db.GradingJobs.Add(new GradingJob
                        {
                            Id = Guid.NewGuid(),
                            SubmissionId = emptyItemSub.Id,
                            Status = "pending",
                            AttemptCount = 0,
                            NextAttemptAt = nowUtc,
                            CreatedAt = nowUtc,
                            UpdatedAt = nowUtc
                        });
                        addedMissingCount++;
                    }
                }
                else
                {
                    if (answeredMainKeys.Contains((esq.ExamQuestionId, null)))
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
                        SubmittedAt = nowUtc
                    };

                    db.ExamQuestionSubmissions.Add(emptySubmission);
                    db.GradingJobs.Add(new GradingJob
                    {
                        Id = Guid.NewGuid(),
                        SubmissionId = emptySubmission.Id,
                        Status = "pending",
                        AttemptCount = 0,
                        NextAttemptAt = nowUtc,
                        CreatedAt = nowUtc,
                        UpdatedAt = nowUtc
                    });
                    addedMissingCount++;
                }
            }
        }

        if (existingSubIds.Count > 0)
        {
            if (preload is not null)
            {
                foreach (var subId in existingSubIds)
                {
                    if (!preload.DeferredPendingJobsBySubmissionId.TryGetValue(subId, out var jobs))
                    {
                        continue;
                    }

                    foreach (var job in jobs)
                    {
                        job.NextAttemptAt = nowUtc;
                        job.UpdatedAt = nowUtc;
                    }
                }
            }
            else
            {
                var deferredJobs = await db.GradingJobs
                    .Where(j => existingSubIds.Contains(j.SubmissionId)
                        && j.Status == "pending"
                        && j.NextAttemptAt != null
                        && j.NextAttemptAt > nowUtc)
                    .ToListAsync(ct);

                foreach (var job in deferredJobs)
                {
                    job.NextAttemptAt = nowUtc;
                    job.UpdatedAt = nowUtc;
                }
            }
        }

        var allAlreadyGraded = addedMissingCount == 0
            && existingSubmissions.Count > 0
            && existingSubmissions.All(s =>
                string.Equals(s.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase));

        if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            ticket.Status = allAlreadyGraded ? ExamTicketStatus.AiGraded : ExamTicketStatus.Submitted;
        }

        ticket.SubmittedAt ??= nowUtc;
    }

    /// <summary>
    /// Chốt toàn bộ bản nháp bài viết (grading_status = 'draft' -> 'pending') thuộc các Phần/Slot vừa bị khóa
    /// (MANUAL_NEXT, SLOT_TIMEOUT, SECTION_TIMEOUT hoặc Fast-Forward) và tạo GradingJob chống trùng.
    /// </summary>
    internal static async Task PromoteWritingDraftsForClosedScopeAsync(
        IApplicationDbContext db,
        Guid ticketId,
        Guid? examSetId,
        IReadOnlyCollection<Guid>? closedSectionIds,
        IReadOnlyCollection<Guid>? closedSlotIds,
        DateTime nowUtc,
        CancellationToken ct,
        bool deferWriting = false, Guid? explicitSection = null, Guid? explicitSlot = null)
    {
        if (!examSetId.HasValue)
        {
            return;
        }

        if (closedSectionIds is { Count: > 0 })
            await RecordingPolicy.SealPendingAsync(db, ticketId, closedSectionIds, nowUtc, ct);

        // V3 may still hold a newer sealed essay. Only explicit submission or final closure
        // may promote the server draft after an automatic timeout.
        if (deferWriting) return;

        var sectionIdList = closedSectionIds is { Count: > 0 }
            ? closedSectionIds.Distinct().ToList()
            : new List<Guid>();
        var slotIdList = closedSlotIds is { Count: > 0 }
            ? closedSlotIds.Distinct().ToList()
            : new List<Guid>();

        if (sectionIdList.Count == 0 && slotIdList.Count == 0)
        {
            return;
        }

        // A later manual advance must not finalize a previous timed-out scope.
        if (explicitSection.HasValue || explicitSlot.HasValue)
        {
            sectionIdList.RemoveAll(id => id != explicitSection);
            slotIdList.RemoveAll(id => id != explicitSlot);
        }

        var affectedQuestionIds = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(esq => esq.ExamSetId == examSetId.Value
                && esq.StructureSlotId.HasValue
                && ((slotIdList.Count > 0 && slotIdList.Contains(esq.StructureSlotId.Value))
                    || (sectionIdList.Count > 0 && esq.StructureSlot != null && sectionIdList.Contains(esq.StructureSlot.SectionId))))
            .Select(esq => esq.ExamQuestionId)
            .Distinct()
            .ToListAsync(ct);

        await PromoteWritingDraftsForQuestionsAsync(db, ticketId, affectedQuestionIds, nowUtc, ct);
    }

    internal static async Task PromoteWritingDraftsForQuestionsAsync(
        IApplicationDbContext db,
        Guid ticketId,
        IReadOnlyCollection<Guid> questionIds,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (questionIds.Count == 0)
        {
            return;
        }

        var distinctQuestionIds = questionIds.Distinct().ToList();
        var draftSubmissions = await db.ExamQuestionSubmissions
            .Where(s => s.TicketId == ticketId
                && !s.IsFollowUp
                && distinctQuestionIds.Contains(s.ExamQuestionId)
                && s.GradingStatus == "draft")
            .ToListAsync(ct);

        if (draftSubmissions.Count == 0)
        {
            return;
        }

        var draftIds = draftSubmissions.Select(d => d.Id).ToList();
        var existingJobSubIds = (await db.GradingJobs
            .AsNoTracking()
            .Where(j => draftIds.Contains(j.SubmissionId))
            .Select(j => j.SubmissionId)
            .ToListAsync(ct))
            .ToHashSet();

        var utc = AsUtc(nowUtc);
        foreach (var draft in draftSubmissions)
        {
            draft.GradingStatus = "pending";
            draft.SubmittedAt = utc;

            if (!existingJobSubIds.Contains(draft.Id))
            {
                db.GradingJobs.Add(new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = draft.Id,
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = utc,
                    CreatedAt = utc,
                    UpdatedAt = utc
                });
                existingJobSubIds.Add(draft.Id);
            }
        }
    }
}
