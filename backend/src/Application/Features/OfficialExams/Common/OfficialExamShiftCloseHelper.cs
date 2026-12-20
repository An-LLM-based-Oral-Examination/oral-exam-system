using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal readonly record struct ShiftCloseFinalizationResult(
    int AutoSubmittedCount,
    int DemotedToScheduledCount);

internal static class OfficialExamShiftCloseHelper
{
    public static async Task<ShiftCloseFinalizationResult> FinalizeInProgressTicketsAsync(
        IApplicationDbContext context,
        Guid shiftId,
        Guid? actorUserId,
        DateTime closedAtUtc,
        CancellationToken ct)
    {
        var inProgressTickets = await context.StudentExamTickets
            .Include(ticket => ticket.SessionSet)
            .Include(ticket => ticket.LecturerAudit)
            .Include(ticket => ticket.Submissions)
            .Include(ticket => ticket.SectionStates)
                .ThenInclude(section => section.SlotStates)
            .Include(ticket => ticket.SlotStates)
            .AsSplitQuery()
            .Where(ticket => ticket.ShiftId == shiftId
                && ticket.Status == ExamTicketStatus.InProgress)
            .ToListAsync(ct);

        if (inProgressTickets.Count == 0)
        {
            await PromoteDraftSubmissionsOnViolationLockedTicketsAsync(context, shiftId, closedAtUtc, ct);
            return new ShiftCloseFinalizationResult(0, 0);
        }

        var interactedTickets = new List<StudentExamTicket>(inProgressTickets.Count);
        var untouchedTickets = new List<StudentExamTicket>();
        foreach (var ticket in inProgressTickets)
        {
            var hasExamInteraction = !string.IsNullOrWhiteSpace(ticket.DeviceId)
                || ticket.DeviceUnlockCount > 0
                || ticket.ExamStartedAt.HasValue
                || ticket.SectionStates.Count > 0
                || ticket.Submissions.Count > 0;

            if (hasExamInteraction)
            {
                interactedTickets.Add(ticket);
            }
            else if (!ticket.IsLocked && ticket.LecturerAudit is null && !ticket.SubmittedAt.HasValue)
            {
                untouchedTickets.Add(ticket);
            }
        }

        // Batch-load toàn bộ metadata câu hỏi & GradingJob theo ca (chống N+1 bên trong khóa FOR UPDATE).
        TicketSectionClockHelper.ShiftClosePreloadCache? preload = null;
        if (interactedTickets.Count > 0)
        {
            var allExistingSubIds = interactedTickets
                .SelectMany(t => t.Submissions)
                .Select(s => s.Id)
                .Distinct()
                .ToList();

            var existingJobSubIds = allExistingSubIds.Count > 0
                ? (await context.GradingJobs.AsNoTracking()
                    .Where(j => allExistingSubIds.Contains(j.SubmissionId))
                    .Select(j => j.SubmissionId)
                    .ToListAsync(ct))
                    .ToHashSet()
                : new HashSet<Guid>();

            var deferredPendingJobsBySubId = allExistingSubIds.Count > 0
                ? (await context.GradingJobs
                    .Where(j => allExistingSubIds.Contains(j.SubmissionId)
                        && j.Status == "pending"
                        && j.NextAttemptAt != null
                        && j.NextAttemptAt > closedAtUtc)
                    .ToListAsync(ct))
                    .GroupBy(j => j.SubmissionId)
                    .ToDictionary(g => g.Key, g => g.ToList())
                : new Dictionary<Guid, List<GradingJob>>();

            var distinctExamSetIds = interactedTickets
                .Select(t => t.SessionSet?.ExamSetId)
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .Distinct()
                .ToList();

            var expectedQuestions = distinctExamSetIds.Count > 0
                ? await context.ExamSetQuestions
                    .AsNoTracking()
                    .Include(esq => esq.StructureSlot)
                    .Where(esq => distinctExamSetIds.Contains(esq.ExamSetId))
                    .OrderBy(esq => esq.OrderIndex)
                    .ToListAsync(ct)
                : [];

            var expectedQuestionsBySetId = expectedQuestions
                .GroupBy(esq => esq.ExamSetId)
                .ToDictionary(g => g.Key, g => g.ToList());

            var expectedQuestionIds = expectedQuestions
                .Select(esq => esq.ExamQuestionId)
                .Distinct()
                .ToList();

            var questionTypeByQuestionId = expectedQuestionIds.Count > 0
                ? await context.ExamQuestions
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

            var archetypeByTypeId = distinctTypeIds.Count > 0
                ? await context.CourseQuestionTypes
                    .AsNoTracking()
                    .Where(qt => distinctTypeIds.Contains(qt.Id))
                    .ToDictionaryAsync(qt => qt.Id, qt => qt.ArchetypeCode, ct)
                : new Dictionary<Guid, string>();

            var itemsByQuestionId = expectedQuestionIds.Count > 0
                ? (await context.ExamQuestionItems
                    .AsNoTracking()
                    .Where(i => expectedQuestionIds.Contains(i.ExamQuestionId))
                    .OrderBy(i => i.OrderIndex)
                    .ToListAsync(ct))
                    .GroupBy(i => i.ExamQuestionId)
                    .ToDictionary(g => g.Key, g => g.ToList())
                : new Dictionary<Guid, List<ExamQuestionItem>>();

            preload = new TicketSectionClockHelper.ShiftClosePreloadCache(
                existingJobSubIds,
                deferredPendingJobsBySubId,
                expectedQuestionsBySetId,
                questionTypeByQuestionId,
                archetypeByTypeId,
                itemsByQuestionId);
        }

        foreach (var ticket in interactedTickets)
        {
            await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(
                context,
                ticket,
                ticket.SessionSet?.ExamSetId,
                closedAtUtc,
                preload,
                ct);
        }

        foreach (var ticket in untouchedTickets)
        {
            // Vé mới chỉ được Giám thị điểm danh vật lý (chưa từng check-in Kiosk, 0 tương tác thi):
            // hạ sạch về SCHEDULED khi đóng ca để không gây deadlock công bố điểm và đủ điều kiện chốt vắng thi.
            ticket.Status = ExamTicketStatus.Scheduled;
            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = actorUserId,
                Action = "SHIFT_CLOSE_DEMOTE_UNCHECKED_IN_TICKET",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                OldValues = "status=IN_PROGRESS",
                NewValues = "status=SCHEDULED",
                CreatedAt = closedAtUtc
            });
        }

        await PromoteDraftSubmissionsOnViolationLockedTicketsAsync(context, shiftId, closedAtUtc, ct);

        return new ShiftCloseFinalizationResult(interactedTickets.Count, untouchedTickets.Count);
    }

    private static async Task PromoteDraftSubmissionsOnViolationLockedTicketsAsync(
        IApplicationDbContext context,
        Guid shiftId,
        DateTime closedAtUtc,
        CancellationToken ct)
    {
        var violationLockedTickets = await context.StudentExamTickets
            .Include(t => t.SectionStates)
                .ThenInclude(section => section.SlotStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .Where(t => t.ShiftId == shiftId
                && t.Status == ExamTicketStatus.Locked
                && !t.IsLocked)
            .ToListAsync(ct);

        if (violationLockedTickets.Count == 0)
        {
            return;
        }

        // Vé bị Kiosk khóa do vi phạm vẫn có thể còn Phần/Slot đang mở: GradingJob.WaitForSectionStateId chỉ được
        // dispatcher nhận khi Phần COMPLETED/TIMED_OUT, nên phải đóng Phần/Slot và niêm phong lượt ghi âm đã chọn.
        foreach (var lockedTicket in violationLockedTickets)
        {
            TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                lockedTicket.SectionStates,
                closedAtUtc,
                SectionCompletionReason.TicketLocked);
            TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                lockedTicket.SlotStates,
                closedAtUtc,
                SlotCompletionReason.TicketLocked);
            await RecordingPolicy.SealPendingAsync(context, lockedTicket.Id, null, closedAtUtc, ct);
        }

        var violationLockedTicketIds = violationLockedTickets.Select(t => t.Id).ToList();

        var lockedDrafts = await context.ExamQuestionSubmissions
            .Where(s => violationLockedTicketIds.Contains(s.TicketId)
                && s.GradingStatus == "draft")
            .ToListAsync(ct);

        if (lockedDrafts.Count == 0)
        {
            return;
        }

        var draftSubmissionIds = lockedDrafts.Select(d => d.Id).ToList();
        var existingJobSubmissionIds = (await context.GradingJobs
            .AsNoTracking()
            .Where(j => draftSubmissionIds.Contains(j.SubmissionId))
            .Select(j => j.SubmissionId)
            .ToListAsync(ct))
            .ToHashSet();

        foreach (var draft in lockedDrafts)
        {
            draft.GradingStatus = "pending";
            draft.SubmittedAt = closedAtUtc;

            if (!existingJobSubmissionIds.Contains(draft.Id))
            {
                context.GradingJobs.Add(new GradingJob
                {
                    Id = Guid.NewGuid(),
                    SubmissionId = draft.Id,
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = closedAtUtc,
                    CreatedAt = closedAtUtc,
                    UpdatedAt = closedAtUtc
                });
                existingJobSubmissionIds.Add(draft.Id);
            }
        }
    }
}
