using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;

/// <summary>
/// Hoàn thành Vị trí câu hỏi (Slot) hiện tại trên Kiosk MF-04 v4.1.
/// Idempotent 100% nếu Slot đã COMPLETED hoặc TIMED_OUT.
/// Chỉ chuyển giây dư (carry-over) sang Slot kế tiếp trong CÙNG Section khi reason == MANUAL_NEXT (chưa quá hạn)
/// VÀ section.HasStrictSlotTimers &amp;&amp; section.AllowSlotCarryOver, đồng thời chặn trần tại section.DeadlineUtc.
/// </summary>
public sealed class CompleteTicketSlotCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<CompleteTicketSlotCommand, Result<CompleteTicketSlotResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<CompleteTicketSlotResponse>> Handle(
        CompleteTicketSlotCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var normalizedReason = string.IsNullOrWhiteSpace(request.Reason)
            ? SlotCompletionReason.ManualNext
            : request.Reason.Trim().ToUpperInvariant();

        if (normalizedReason is not (SlotCompletionReason.ManualNext or SlotCompletionReason.SlotTimeout))
        {
            return Result<CompleteTicketSlotResponse>.Failure(
                "BAD_REQUEST: Lý do hoàn thành Vị trí câu hỏi (reason) chỉ chấp nhận MANUAL_NEXT hoặc SLOT_TIMEOUT.");
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            ct => HandleLockedAsync(request, normalizedReason, ct),
            cancellationToken);
    }

    private async Task<Result<CompleteTicketSlotResponse>> HandleLockedAsync(
        CompleteTicketSlotCommand request,
        string normalizedReason,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId
            || ticket.Student.Role != UserRole.Student
            || !ticket.Student.IsActive)
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true,
            requiresExamAccess: true);
        if (deviceError is not null)
        {
            return Result<CompleteTicketSlotResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var orderedSections = ticket.SectionStates
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();
        var allSlotStates = ticket.SlotStates.ToList();

        var targetSlotState = allSlotStates.FirstOrDefault(s => s.SlotId == request.SlotId);
        TicketSectionState? parentSectionState;
        if (targetSlotState is null)
        {
            if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
            }

            if (ticket.Shift is null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.ShiftNotFound);
            }

            var preShiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
            if (preShiftWindowError is not null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(preShiftWindowError);
            }

            if (ticket.SessionSet is null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotFound);
            }

            var blueprintSlot = await context.ExamStructureSlots
                .AsNoTracking()
                .Include(sl => sl.Section)
                .FirstOrDefaultAsync(
                    sl => sl.Id == request.SlotId && sl.StructureId == ticket.SessionSet.StructureId,
                    cancellationToken);
            if (blueprintSlot is null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotFound);
            }

            parentSectionState = orderedSections.FirstOrDefault(s => s.SectionId == blueprintSlot.SectionId);
            if (parentSectionState is null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SectionNotFound);
            }

            if (string.Equals(parentSectionState.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal))
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotStarted);
            }

            var preSectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
                parentSectionState,
                nowUtc,
                OfficialExamRules.SectionSubmissionGraceSeconds);
            if (preSectionError is not null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(preSectionError);
            }

            if (blueprintSlot.Section is { HasStrictSlotTimers: true })
            {
                var blueprintSections = await context.ExamStructureSections
                    .AsNoTracking()
                    .Include(sec => sec.Slots)
                    .Where(sec => sec.StructureId == ticket.SessionSet.StructureId)
                    .OrderBy(sec => sec.OrderIndex)
                    .ToListAsync(cancellationToken);

                if (orderedSections.Count > 0
                    && blueprintSections.Count > 0
                    && TicketSlotClockHelper.EnsureSlotStatesForSections(
                        ticket.Id,
                        orderedSections,
                        blueprintSections,
                        allSlotStates,
                        nowUtc,
                        added => context.TicketSlotStates.Add(added)))
                {
                    await context.SaveChangesAsync(cancellationToken);
                }

                targetSlotState = allSlotStates.FirstOrDefault(s => s.SlotId == request.SlotId);
                if (targetSlotState is null)
                {
                    return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotFound);
                }
            }
            else
            {
                if (string.Equals(normalizedReason, SlotCompletionReason.SlotTimeout, StringComparison.Ordinal))
                {
                    return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotTimedOut);
                }

                // Chế độ đồng hồ theo Phần (HasStrictSlotTimers == false): trả thành công idempotent,
                // KHÔNG chuyển TicketSlotState sang COMPLETED để thí sinh có thể tự do quay lại câu hỏi trong cùng Phần.
                var ephemeralSlotState = new TicketSlotState
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    SectionStateId = parentSectionState.Id,
                    SlotId = blueprintSlot.Id,
                    SlotOrderInSection = blueprintSlot.SlotOrderInSection,
                    Status = TicketSlotStatus.InProgress,
                    AllocatedSeconds = null,
                    CarryOverSeconds = 0,
                    StartedAt = parentSectionState.StartedAt ?? nowUtc,
                    DeadlineUtc = null,
                    UnusedSecondsCarriedOut = 0,
                    AudioPlayCount = 0,
                    MaxAudioPlays = blueprintSlot.MaxAudioPlays,
                    LastAudioPlayedAt = null
                };
                allSlotStates.Add(ephemeralSlotState);

                return Result<CompleteTicketSlotResponse>.Success(
                    BuildResponse(ticket.Id, ephemeralSlotState, parentSectionState, orderedSections, allSlotStates, nowUtc));
            }
        }
        else
        {
            parentSectionState = orderedSections.FirstOrDefault(s => s.Id == targetSlotState.SectionStateId);
            if (parentSectionState is null)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SectionNotFound);
            }
        }

        // Idempotent replay 100%: nếu Slot đã COMPLETED hoặc TIMED_OUT trước đó -> trả 200 OK nguyên trạng.
        if (string.Equals(targetSlotState.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
            || string.Equals(targetSlotState.Status, TicketSlotStatus.TimedOut, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSlotResponse>.Success(
                BuildResponse(ticket.Id, targetSlotState, parentSectionState, orderedSections, allSlotStates, nowUtc));
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
        if (shiftWindowError is not null)
        {
            return Result<CompleteTicketSlotResponse>.Failure(shiftWindowError);
        }

        // Kiểm tra Section cha vẫn đang mở (trong cửa sổ grace 5s)
        var sectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
            parentSectionState,
            nowUtc,
            OfficialExamRules.SectionSubmissionGraceSeconds);
        if (sectionError is not null)
        {
            return Result<CompleteTicketSlotResponse>.Failure(sectionError);
        }

        if (string.Equals(targetSlotState.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotStarted);
        }

        var blueprintSection = await context.ExamStructureSections
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == parentSectionState.SectionId, cancellationToken);

        var isStrictTimedSlot = targetSlotState.AllocatedSeconds.HasValue
            && blueprintSection is not { HasStrictSlotTimers: false };
        bool isTimedOut;

        if (!isStrictTimedSlot)
        {
            if (string.Equals(normalizedReason, SlotCompletionReason.SlotTimeout, StringComparison.Ordinal))
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotTimedOut);
            }

            // Chế độ đồng hồ theo Phần (HasStrictSlotTimers == false): giữ nguyên trạng thái IN_PROGRESS
            // để client cũ gọi CompleteTicketSlot không vô tình khóa 409 SLOT_LOCKED khi thí sinh quay lại câu trong cùng Phần.
            return Result<CompleteTicketSlotResponse>.Success(
                BuildResponse(ticket.Id, targetSlotState, parentSectionState, orderedSections, allSlotStates, nowUtc));
        }
        else
        {
            var serverTimedOut = targetSlotState.DeadlineUtc.HasValue
                && nowUtc >= TicketSectionClockHelper.AsUtc(targetSlotState.DeadlineUtc.Value);

            if (string.Equals(normalizedReason, SlotCompletionReason.SlotTimeout, StringComparison.Ordinal) && !serverTimedOut)
            {
                return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.SlotNotTimedOut);
            }

            isTimedOut = serverTimedOut;
        }

        if (!isTimedOut && ticket.SessionSet is not null &&
            await RecoveryGate.HasUnfinishedDialogueAsync(context, ticket, ticket.SessionSet.ExamSetId, nowUtc, cancellationToken, slotId: request.SlotId))
            return Result<CompleteTicketSlotResponse>.Failure("CONFLICT: ROLEPLAY_IN_PROGRESS");

        if (!isTimedOut && !request.ConfirmUnanswered && ticket.SessionSet is not null)
        {
            var slotQuestion = await context.ExamSetQuestions
                .AsNoTracking()
                .Include(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Items)
                .Include(esq => esq.StructureSlot)
                .AsSplitQuery()
                .FirstOrDefaultAsync(
                    esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.StructureSlotId == request.SlotId,
                    cancellationToken);

            if (slotQuestion is not null)
            {
                var items = slotQuestion.ExamQuestion?.Items?.ToList() ?? [];
                var mainSubmissions = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(s => s.TicketId == ticket.Id
                        && s.ExamQuestionId == slotQuestion.ExamQuestionId
                        && !s.IsFollowUp)
                    .Select(s => new { s.QuestionItemId, s.GradingStatus, s.WrittenAnswerText })
                    .ToListAsync(cancellationToken);

                var resolvedTypeId = slotQuestion.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                    ? slotTypeId
                    : (slotQuestion.ExamQuestion?.QuestionTypeId ?? Guid.Empty);
                var resolvedArchetype = resolvedTypeId != Guid.Empty
                    ? await context.CourseQuestionTypes
                        .AsNoTracking()
                        .Where(qt => qt.Id == resolvedTypeId)
                        .Select(qt => qt.ArchetypeCode)
                        .FirstOrDefaultAsync(cancellationToken)
                    : null;

                var isTextSlot = string.Equals(
                        slotQuestion.StructureSlot?.GradingMode,
                        SlotGradingMode.TextRubric,
                        StringComparison.OrdinalIgnoreCase)
                    || string.Equals(
                        resolvedArchetype,
                        QuestionArchetype.TextWriting,
                        StringComparison.OrdinalIgnoreCase);

                bool hasUnanswered;
                if (items.Count > 0)
                {
                    var answeredItemIds = mainSubmissions
                        .Where(s => s.QuestionItemId.HasValue
                            && (isTextSlot
                                ? !string.IsNullOrWhiteSpace(s.WrittenAnswerText)
                                : !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                        .Select(s => s.QuestionItemId!.Value)
                        .ToHashSet();
                    hasUnanswered = answeredItemIds.Count < items.Count;
                }
                else
                {
                    hasUnanswered = !mainSubmissions.Any(s =>
                        isTextSlot
                            ? !string.IsNullOrWhiteSpace(s.WrittenAnswerText)
                            : !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase));
                }

                if (hasUnanswered)
                {
                    return Result<CompleteTicketSlotResponse>.Failure(OfficialExamErrors.UnansweredQuestionsInSlot);
                }
            }
        }

        var sameSectionSlots = allSlotStates
            .Where(s => s.SectionStateId == parentSectionState.Id)
            .OrderBy(s => s.SlotOrderInSection)
            .ToList();

        var nextSlotState = sameSectionSlots.FirstOrDefault(s =>
            s.SlotOrderInSection > targetSlotState.SlotOrderInSection
            && string.Equals(s.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal));

        var sectionDeadlineUtc = parentSectionState.DeadlineUtc.HasValue
            ? TicketSectionClockHelper.AsUtc(parentSectionState.DeadlineUtc.Value)
            : nowUtc;

        var allowCarryOver = !isTimedOut
            && string.Equals(normalizedReason, SlotCompletionReason.ManualNext, StringComparison.Ordinal)
            && isStrictTimedSlot
            && blueprintSection is { HasStrictSlotTimers: true, AllowSlotCarryOver: true }
            && nextSlotState is not null
            && nextSlotState.AllocatedSeconds.HasValue
            && nowUtc < sectionDeadlineUtc;

        var unusedSeconds = 0;
        if (allowCarryOver && nextSlotState is not null)
        {
            var rawUnused = TicketSectionClockHelper.ComputeRemainingSeconds(targetSlotState.DeadlineUtc, nowUtc);
            var maxHeadroomInSection = Math.Max(
                0,
                TicketSectionClockHelper.ComputeRemainingSeconds(sectionDeadlineUtc, nowUtc) - nextSlotState.AllocatedSeconds!.Value);
            unusedSeconds = Math.Min(rawUnused, maxHeadroomInSection);
        }

        var timeoutCursorUtc = isTimedOut && targetSlotState.DeadlineUtc.HasValue
            ? TicketSectionClockHelper.AsUtc(targetSlotState.DeadlineUtc.Value)
            : nowUtc;

        targetSlotState.Status = isTimedOut ? TicketSlotStatus.TimedOut : TicketSlotStatus.Completed;
        targetSlotState.CompletedAt = isTimedOut ? timeoutCursorUtc : nowUtc;
        targetSlotState.CompletionReason = isTimedOut ? SlotCompletionReason.SlotTimeout : SlotCompletionReason.ManualNext;
        targetSlotState.UnusedSecondsCarriedOut = unusedSeconds;

        if (nextSlotState is not null && nextSlotState.AllocatedSeconds.HasValue)
        {
            // Pha 1 SaveChanges: hạ targetSlotState khỏi IN_PROGRESS trước khi mở nextSlotState (uq_ticket_slot_states_active_cover).
            await context.SaveChangesAsync(cancellationToken);

            if (isTimedOut)
            {
                TicketSlotClockHelper.ActivateOrFastForwardFollowingSlotsInSection(
                    allSlotStates,
                    parentSectionState.Id,
                    targetSlotState.SlotOrderInSection,
                    timeoutCursorUtc,
                    sectionDeadlineUtc,
                    nowUtc);
            }
            else if (nowUtc < sectionDeadlineUtc)
            {
                var nextDeadline = TicketSectionClockHelper.MinUtc(
                    nowUtc.AddSeconds(nextSlotState.AllocatedSeconds.Value + unusedSeconds),
                    sectionDeadlineUtc);

                nextSlotState.Status = TicketSlotStatus.InProgress;
                nextSlotState.CarryOverSeconds = unusedSeconds;
                nextSlotState.StartedAt = nowUtc;
                nextSlotState.DeadlineUtc = nextDeadline;
                nextSlotState.CompletedAt = null;
                nextSlotState.CompletionReason = null;
                nextSlotState.UnusedSecondsCarriedOut = 0;
            }
            else
            {
                TicketSlotClockHelper.CloseOpenSlotsForSection(
                    allSlotStates,
                    parentSectionState.Id,
                    sectionDeadlineUtc,
                    isSectionTimeout: true);
            }
        }

        var closedSlotIds = allSlotStates
            .Where(s => s.SectionStateId == parentSectionState.Id
                && s.Status is TicketSlotStatus.Completed or TicketSlotStatus.TimedOut)
            .Select(s => s.SlotId)
            .ToList();
        await TicketSectionClockHelper.PromoteWritingDraftsForClosedScopeAsync(
            context,
            ticket.Id,
            ticket.SessionSet?.ExamSetId,
            closedSectionIds: null,
            closedSlotIds: closedSlotIds,
            nowUtc,
            cancellationToken,
            deferWriting: ticket.LastSyncAt.HasValue && targetSlotState.Status == TicketSlotStatus.TimedOut,
            explicitSlot: ticket.LastSyncAt.HasValue ? targetSlotState.SlotId : null);

        await context.SaveChangesAsync(cancellationToken);

        return Result<CompleteTicketSlotResponse>.Success(
            BuildResponse(ticket.Id, targetSlotState, parentSectionState, orderedSections, allSlotStates, nowUtc));
    }

    private static CompleteTicketSlotResponse BuildResponse(
        Guid ticketId,
        TicketSlotState completedState,
        TicketSectionState parentSectionState,
        List<TicketSectionState> orderedSections,
        List<TicketSlotState> allSlotStates,
        DateTime nowUtc)
    {
        var sectionDtos = TicketSectionClockHelper.ToDtos(orderedSections, nowUtc);
        var slotDtos = TicketSlotClockHelper.ToDtos(allSlotStates, orderedSections, nowUtc);
        var completedDto = slotDtos.First(d => d.SlotId == completedState.SlotId);
        var activeSection = TicketSectionClockHelper.GetActiveSection(orderedSections);
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(allSlotStates);

        var sameSectionSlotDtos = slotDtos
            .Where(d => d.SectionStateId == parentSectionState.Id)
            .OrderBy(d => d.SlotOrderInSection)
            .ToList();

        var nextDto = sameSectionSlotDtos.FirstOrDefault(d =>
            d.SlotOrderInSection > completedState.SlotOrderInSection
            && string.Equals(d.Status, TicketSlotStatus.InProgress, StringComparison.Ordinal))
            ?? sameSectionSlotDtos.FirstOrDefault(d => d.SlotOrderInSection > completedState.SlotOrderInSection);

        var allFinishedInSection = sameSectionSlotDtos.All(d =>
            string.Equals(d.Status, TicketSlotStatus.Completed, StringComparison.Ordinal)
            || string.Equals(d.Status, TicketSlotStatus.TimedOut, StringComparison.Ordinal));

        return new CompleteTicketSlotResponse(
            TicketId: ticketId,
            CompletedSlot: completedDto,
            NextSlot: nextDto,
            UnusedSecondsCarriedOver: completedState.UnusedSecondsCarriedOut,
            ActiveSlotId: activeSlot?.SlotId,
            ActiveSectionId: activeSection?.SectionId,
            AllSlotsInSectionFinished: allFinishedInSection,
            ServerUtcNow: nowUtc,
            SectionStates: sectionDtos,
            SlotStates: slotDtos);
    }
}
