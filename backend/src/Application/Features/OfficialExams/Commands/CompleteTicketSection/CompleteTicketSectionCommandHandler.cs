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
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;

/// <summary>
/// Hoàn thành Phần thi hiện tại trên Kiosk MF-04 v4.1.
/// Tầng Section là ĐỒNG HỒ CỨNG TUYỆT ĐỐI (carry-over = 0 giữa các Section): đóng toàn bộ TicketSlotStates còn mở thuộc Phần cũ
/// và tự động kích hoạt Slot 1 nếu Phần kế tiếp bật HasStrictSlotTimers.
/// Idempotent 100% nếu Phần thi đã ở trạng thái COMPLETED hoặc TIMED_OUT.
/// </summary>
public sealed class CompleteTicketSectionCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<CompleteTicketSectionCommand, Result<CompleteTicketSectionResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<CompleteTicketSectionResponse>> Handle(
        CompleteTicketSectionCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var normalizedReason = string.IsNullOrWhiteSpace(request.Reason)
            ? SectionCompletionReason.ManualNext
            : request.Reason.Trim().ToUpperInvariant();

        if (normalizedReason is not (SectionCompletionReason.ManualNext or SectionCompletionReason.SectionTimeout))
        {
            return Result<CompleteTicketSectionResponse>.Failure(
                "BAD_REQUEST: Lý do hoàn thành Phần thi (reason) chỉ chấp nhận MANUAL_NEXT hoặc SECTION_TIMEOUT.");
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            ct => HandleLockedAsync(request, normalizedReason, ct),
            cancellationToken);
    }

    private async Task<Result<CompleteTicketSectionResponse>> HandleLockedAsync(
        CompleteTicketSectionCommand request,
        string normalizedReason,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId
            || ticket.Student.Role != UserRole.Student
            || !ticket.Student.IsActive)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var isSyncOnlyOrSealed = ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY");
        var isOfflineManualReplay = isSyncOnlyOrSealed
            && string.Equals(normalizedReason, SectionCompletionReason.ManualNext, StringComparison.Ordinal)
            && request.OfflineCompletedAtUtc.HasValue;
        var isOfflineTimeoutReplay = isSyncOnlyOrSealed
            && string.Equals(normalizedReason, SectionCompletionReason.SectionTimeout, StringComparison.Ordinal)
            && !request.OfflineCompletedAtUtc.HasValue;
        var isSealedOfflineReplay = isOfflineManualReplay || isOfflineTimeoutReplay;
        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true,
            requiresExamAccess: !isSealedOfflineReplay,
            allowSealedDelivery: isSealedOfflineReplay);
        if (deviceError is not null)
        {
            return Result<CompleteTicketSectionResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var orderedStates = ticket.SectionStates
            .OrderBy(s => s.SectionOrderIndex)
            .ToList();
        var allSlotStates = ticket.SlotStates.ToList();

        var targetState = orderedStates.FirstOrDefault(s => s.SectionId == request.SectionId);
        if (targetState is null)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.SectionNotFound);
        }

        // Idempotent replay: nếu Phần đã COMPLETED hoặc TIMED_OUT trước đó -> trả 200 OK nguyên trạng.
        if (string.Equals(targetState.Status, TicketSectionStatus.Completed, StringComparison.Ordinal)
            || string.Equals(targetState.Status, TicketSectionStatus.TimedOut, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSectionResponse>.Success(
                BuildResponse(ticket.Id, targetState, orderedStates, allSlotStates, nowUtc));
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        if (isSealedOfflineReplay)
        {
            if (!ticket.Shift.IsExamPublished)
            {
                return Result<CompleteTicketSectionResponse>.Failure("CONFLICT: Ca thi chưa được mở phát đề.");
            }

            if (!string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
            {
                return Result<CompleteTicketSectionResponse>.Failure(
                    "CONFLICT: Ca thi đã kết thúc hoặc bị hủy, không thể tiếp tục nộp bài.");
            }

            var effectiveEndUtc = ExamShiftWindow.EndFor(ticket, ticket.Shift);
            if (effectiveEndUtc != default
                && nowUtc > TicketSectionClockHelper.AsUtc(effectiveEndUtc).Add(ExamShiftWindow.SubmissionGracePeriod))
            {
                var hasLateApproval = await context.OperationalIncidents()
                    .AsNoTracking()
                    .AnyAsync(
                        i => i.TicketId == ticket.Id
                            && (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING")
                            && (i.Status == "LATE_ALLOWED" || i.ConsumedAt != null),
                        cancellationToken);
                if (!hasLateApproval)
                {
                    return Result<CompleteTicketSectionResponse>.Failure(
                        "CONFLICT: Đã hết thời gian làm bài của ca thi (bao gồm 2 phút ân hạn).");
                }
            }
        }
        else
        {
            var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
            if (shiftWindowError is not null)
            {
                return Result<CompleteTicketSectionResponse>.Failure(shiftWindowError);
            }
        }

        if (string.Equals(targetState.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal))
        {
            return Result<CompleteTicketSectionResponse>.Failure(OfficialExamErrors.SectionNotStarted);
        }

        var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            ?? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime);

        var serverTimedOut = targetState.DeadlineUtc.HasValue
            && nowUtc >= TicketSectionClockHelper.AsUtc(targetState.DeadlineUtc.Value);

        if (string.Equals(normalizedReason, SectionCompletionReason.SectionTimeout, StringComparison.Ordinal) && !serverTimedOut)
        {
            return Result<CompleteTicketSectionResponse>.Failure(
                "CONFLICT: SECTION_NOT_TIMED_OUT: Phần thi hiện tại chưa hết giờ theo đồng hồ máy chủ, không thể đóng với lý do SECTION_TIMEOUT.");
        }

        var isTimedOut = serverTimedOut;

        OfficialExamSessionSet? sessionSet = null;
        if (ticket.SessionSetId.HasValue)
        {
            sessionSet = await context.OfficialExamSessionSets
                .AsNoTracking()
                .Include(ss => ss.Structure)
                    .ThenInclude(st => st.Sections)
                        .ThenInclude(sec => sec.Slots)
                .AsSplitQuery()
                .FirstOrDefaultAsync(ss => ss.Id == ticket.SessionSetId.Value, cancellationToken);
        }

        if (!isTimedOut && !request.ConfirmUnanswered && sessionSet is not null)
        {
            var sectionSetQuestions = await context.ExamSetQuestions
                .AsNoTracking()
                .Include(esq => esq.ExamQuestion)
                    .ThenInclude(q => q.Items)
                .Include(esq => esq.StructureSlot)
                .AsSplitQuery()
                .Where(esq => esq.ExamSetId == sessionSet.ExamSetId
                    && esq.StructureSlot != null
                    && esq.StructureSlot.SectionId == targetState.SectionId)
                .ToListAsync(cancellationToken);

            if (sectionSetQuestions.Count > 0)
            {
                var sectionQuestionIds = sectionSetQuestions.Select(esq => esq.ExamQuestionId).ToList();
                var mainSubmissions = await context.ExamQuestionSubmissions.AsNoTracking()
                    .Where(s => s.TicketId == ticket.Id && !s.IsFollowUp && sectionQuestionIds.Contains(s.ExamQuestionId))
                    .Select(s => new { s.ExamQuestionId, s.QuestionItemId, s.GradingStatus, s.WrittenAnswerText })
                    .ToListAsync(cancellationToken);

                var typeIds = sectionSetQuestions
                    .Select(esq => esq.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                        ? slotTypeId
                        : (esq.ExamQuestion?.QuestionTypeId ?? Guid.Empty))
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                var archetypeByTypeId = typeIds.Count > 0
                    ? await context.CourseQuestionTypes
                        .AsNoTracking()
                        .Where(qt => typeIds.Contains(qt.Id))
                        .ToDictionaryAsync(qt => qt.Id, qt => qt.ArchetypeCode, cancellationToken)
                    : new System.Collections.Generic.Dictionary<Guid, string>();

                var hasUnanswered = false;
                foreach (var esq in sectionSetQuestions)
                {
                    var items = esq.ExamQuestion?.Items?.ToList() ?? [];
                    var resolvedTypeId = esq.StructureSlot?.QuestionTypeId is { } slotTypeId && slotTypeId != Guid.Empty
                        ? slotTypeId
                        : (esq.ExamQuestion?.QuestionTypeId ?? Guid.Empty);
                    var resolvedArchetype = resolvedTypeId != Guid.Empty
                        && archetypeByTypeId.TryGetValue(resolvedTypeId, out var archetypeCode)
                        ? archetypeCode
                        : null;
                    var isTextSlot = string.Equals(esq.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(resolvedArchetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase);
                    var qSubs = mainSubmissions.Where(s => s.ExamQuestionId == esq.ExamQuestionId).ToList();

                    if (items.Count > 0)
                    {
                        var answeredItemIds = qSubs
                            .Where(s => s.QuestionItemId.HasValue
                                && (isTextSlot
                                    ? !string.IsNullOrWhiteSpace(s.WrittenAnswerText)
                                    : !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                            .Select(s => s.QuestionItemId!.Value)
                            .ToHashSet();
                        if (answeredItemIds.Count < items.Count)
                        {
                            hasUnanswered = true;
                            break;
                        }
                    }
                    else if (!qSubs.Any(s => isTextSlot
                        ? !string.IsNullOrWhiteSpace(s.WrittenAnswerText)
                        : !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                    {
                        hasUnanswered = true;
                        break;
                    }
                }

                if (hasUnanswered)
                {
                    return Result<CompleteTicketSectionResponse>.Failure(
                        "CONFLICT: UNANSWERED_QUESTIONS_IN_SECTION: Phần thi vẫn còn câu hỏi chưa trả lời. Vui lòng xác nhận (confirmUnanswered = true) để chuyển Phần.");
                }
            }
        }

        var blueprintSections = sessionSet?.Structure?.Sections?.OrderBy(s => s.OrderIndex).ToList() ?? [];
        var completedAt = isTimedOut && targetState.DeadlineUtc.HasValue
            ? TicketSectionClockHelper.AsUtc(targetState.DeadlineUtc.Value)
            : nowUtc;
        if (request.OfflineCompletedAtUtc is { } offline)
        {
            // Only the immediate successor may be opened. A client timestamp can shorten,
            // but never extend, the time the server would allocate upon receipt.
            var next = orderedStates.ElementAtOrDefault(orderedStates.IndexOf(targetState) + 1);
            var claimed = offline.UtcDateTime;
            if (normalizedReason != SectionCompletionReason.ManualNext || !request.ConfirmUnanswered ||
                targetState.Status != TicketSectionStatus.InProgress || next?.Status != TicketSectionStatus.NotStarted ||
                next.AllocatedSeconds <= 0 ||
                !blueprintSections.Any(s => s.Id == targetState.SectionId) ||
                !blueprintSections.Any(s => s.Id == next.SectionId) ||
                allSlotStates.Any(s => s.AllocatedSeconds.HasValue &&
                    (s.SectionStateId == targetState.Id || s.SectionStateId == next.Id)) ||
                orderedStates.Any(s => s.SectionOrderIndex < targetState.SectionOrderIndex &&
                    s.Status is not (TicketSectionStatus.Completed or TicketSectionStatus.TimedOut)))
                return Result<CompleteTicketSectionResponse>.Failure("CONFLICT: OFFLINE_SECTION_NOT_ALLOWED");

            if (ticket.ExamStartedAt is not { } examStart || targetState.StartedAt is not { } start ||
                targetState.DeadlineUtc is not { } deadline || claimed < TicketSectionClockHelper.AsUtc(examStart) ||
                claimed < TicketSectionClockHelper.AsUtc(start) || claimed >= TicketSectionClockHelper.AsUtc(deadline) ||
                claimed >= effectiveExamDeadline || claimed > nowUtc.AddSeconds(2))
                return Result<CompleteTicketSectionResponse>.Failure("CONFLICT: OFFLINE_SECTION_TIME_INVALID");

            completedAt = TicketSectionClockHelper.MinUtc(claimed, nowUtc);
            isTimedOut = false;
        }

        if (blueprintSections.Count > 0)
        {
            TicketSlotClockHelper.EnsureSlotStatesForSections(
                ticket.Id,
                orderedStates,
                blueprintSections,
                allSlotStates,
                nowUtc,
                slotState => context.TicketSlotStates.Add(slotState));
        }

        var nextState = orderedStates.FirstOrDefault(s =>
            s.SectionOrderIndex > targetState.SectionOrderIndex
            && string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal));

        // MF-04 v4.1 Luật Đồng hồ 2 tầng: Tầng Section CỨNG TUYỆT ĐỐI — carry-over = 0 giữa các Section!
        const int unusedSeconds = 0;

        targetState.Status = isTimedOut ? TicketSectionStatus.TimedOut : TicketSectionStatus.Completed;
        targetState.CompletedAt = completedAt;
        targetState.CompletionReason = isTimedOut ? SectionCompletionReason.SectionTimeout : SectionCompletionReason.ManualNext;
        targetState.UnusedSecondsCarriedOut = unusedSeconds;

        TicketSlotClockHelper.CloseOpenSlotsForSection(
            allSlotStates,
            targetState.Id,
            completedAt,
            isSectionTimeout: isTimedOut);

        if (nextState is not null)
        {
            // Pha 1 SaveChanges trong cùng transaction: hạ targetState và toàn bộ strict slots của Phần cũ khỏi IN_PROGRESS
            // trước khi mở Phần kế tiếp & Slot 1 để không bao giờ kích hoạt 23505 trên partial unique indexes.
            await context.SaveChangesAsync(cancellationToken);

            if (isTimedOut || request.OfflineCompletedAtUtc.HasValue)
            {
                var resumed = request.OfflineCompletedAtUtc.HasValue && ticket.CompensatedSeconds > 0
                    ? await context.ExamRecoveryIncidents.AsNoTracking()
                        .Where(i => i.TicketId == ticket.Id && i.Kind == "SESSION_INTERRUPTED" &&
                            i.Status == "RESUMED" && i.ConsumedAt != null && i.CompensationSeconds > 0 &&
                            i.DetectedAt >= completedAt)
                        .OrderBy(i => i.DetectedAt).ToListAsync(cancellationToken)
                    : null;
                TicketSectionClockHelper.FastForwardFollowingSections(
                    orderedStates,
                    targetState.SectionOrderIndex,
                    completedAt,
                    effectiveExamDeadline,
                    nowUtc,
                    allSlotStates,
                    resumed);
            }
            else if (nowUtc < effectiveExamDeadline)
            {
                var nextDeadline = TicketSectionClockHelper.MinUtc(
                    nowUtc.AddSeconds(nextState.AllocatedSeconds),
                    effectiveExamDeadline);

                nextState.Status = TicketSectionStatus.InProgress;
                nextState.CarryOverSeconds = 0;
                nextState.StartedAt = nowUtc;
                nextState.DeadlineUtc = nextDeadline;
                nextState.CompletedAt = null;
                nextState.CompletionReason = null;
                nextState.UnusedSecondsCarriedOut = 0;

                TicketSlotClockHelper.ActivateOrFastForwardFollowingSlotsInSection(
                    allSlotStates,
                    nextState.Id,
                    afterSlotOrderInSection: 0,
                    cursorUtc: nowUtc,
                    sectionDeadlineUtc: nextDeadline,
                    nowUtc: nowUtc);
            }
            else
            {
                // Đã chạm hạn tổng đề/ca thi -> đóng luôn các Phần và Slot còn lại sang TIMED_OUT.
                foreach (var remainingState in orderedStates.Where(s =>
                    string.Equals(s.Status, TicketSectionStatus.NotStarted, StringComparison.Ordinal)))
                {
                    remainingState.Status = TicketSectionStatus.TimedOut;
                    remainingState.StartedAt = null;
                    remainingState.DeadlineUtc = null;
                    remainingState.CompletedAt = effectiveExamDeadline;
                    remainingState.CompletionReason = SectionCompletionReason.SectionTimeout;
                    remainingState.UnusedSecondsCarriedOut = 0;
                    TicketSlotClockHelper.CloseOpenSlotsForSection(
                        allSlotStates,
                        remainingState.Id,
                        effectiveExamDeadline,
                        isSectionTimeout: true);
                }
            }
        }

        var closedSectionIds = orderedStates
            .Where(s => s.Status is TicketSectionStatus.Completed or TicketSectionStatus.TimedOut)
            .Select(s => s.SectionId)
            .ToList();
        var closedSlotIds = allSlotStates
            .Where(s => s.Status is TicketSlotStatus.Completed or TicketSlotStatus.TimedOut)
            .Select(s => s.SlotId)
            .ToList();
        await TicketSectionClockHelper.PromoteWritingDraftsForClosedScopeAsync(
            context,
            ticket.Id,
            sessionSet?.ExamSetId,
            closedSectionIds,
            closedSlotIds,
            nowUtc,
            cancellationToken);

        await context.SaveChangesAsync(cancellationToken);

        return Result<CompleteTicketSectionResponse>.Success(
            BuildResponse(ticket.Id, targetState, orderedStates, allSlotStates, nowUtc));
    }

    private static CompleteTicketSectionResponse BuildResponse(
        Guid ticketId,
        TicketSectionState completedState,
        System.Collections.Generic.List<TicketSectionState> orderedStates,
        System.Collections.Generic.List<TicketSlotState> allSlotStates,
        DateTime nowUtc)
    {
        var dtos = TicketSectionClockHelper.ToDtos(orderedStates, nowUtc);
        var slotDtos = TicketSlotClockHelper.ToDtos(allSlotStates, orderedStates, nowUtc);
        var completedDto = dtos.First(d => d.SectionId == completedState.SectionId);
        var activeDto = dtos.FirstOrDefault(d => string.Equals(d.Status, TicketSectionStatus.InProgress, StringComparison.Ordinal));
        var nextDto = activeDto ?? dtos.FirstOrDefault(d => d.SectionOrderIndex > completedState.SectionOrderIndex);
        var allFinished = dtos.All(d =>
            string.Equals(d.Status, TicketSectionStatus.Completed, StringComparison.Ordinal)
            || string.Equals(d.Status, TicketSectionStatus.TimedOut, StringComparison.Ordinal));
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(allSlotStates);
        var activeSlotRemaining = TicketSectionClockHelper.ComputeRemainingSeconds(activeSlot?.DeadlineUtc, nowUtc);

        return new CompleteTicketSectionResponse(
            TicketId: ticketId,
            CompletedSection: completedDto,
            NextSection: nextDto,
            UnusedSecondsCarriedOver: completedState.UnusedSecondsCarriedOut,
            ActiveSectionId: activeDto?.SectionId,
            AllSectionsFinished: allFinished,
            ServerUtcNow: nowUtc,
            SectionStates: dtos,
            ActiveSlotId: activeSlot?.SlotId,
            ActiveSlotDeadlineUtc: activeSlot?.DeadlineUtc,
            ActiveSlotRemainingSeconds: activeSlotRemaining,
            SlotStates: slotDtos);
    }
}
