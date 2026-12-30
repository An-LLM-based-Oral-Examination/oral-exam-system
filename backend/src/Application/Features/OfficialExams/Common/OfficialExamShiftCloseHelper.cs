using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal readonly record struct ShiftCloseFinalizationResult(
    int AutoSubmittedCount,
    int DemotedToScheduledCount,
    int ForcedZeroUnstartedCount = 0);

internal static class OfficialExamShiftCloseHelper
{
    public static async Task<ShiftCloseFinalizationResult> FinalizeInProgressTicketsAsync(
        IApplicationDbContext context,
        Guid shiftId,
        Guid? actorUserId,
        DateTime closedAtUtc,
        CancellationToken ct)
    {
        var shift = await context.RealExamSessionShifts
            .AsNoTracking()
            .Include(s => s.Session)
            .FirstOrDefaultAsync(s => s.Id == shiftId, ct);

        var allShiftTickets = await context.StudentExamTickets
            .Include(ticket => ticket.SessionSet)
            .Include(ticket => ticket.LecturerAudit)
            .Include(ticket => ticket.Submissions)
                .ThenInclude(submission => submission.RecordingTakes)
            .Include(ticket => ticket.SectionStates)
                .ThenInclude(section => section.SlotStates)
            .Include(ticket => ticket.SlotStates)
            .AsSplitQuery()
            .Where(ticket => ticket.ShiftId == shiftId)
            .ToListAsync(ct);

        if (allShiftTickets.Count == 0)
        {
            return new ShiftCloseFinalizationResult(0, 0);
        }

        var ticketIds = allShiftTickets.Select(t => t.Id).ToList();
        var allIncidents = await context.OperationalIncidents()
            .Where(i => ticketIds.Contains(i.TicketId))
            .ToListAsync(ct);
        var incidentsByTicket = allIncidents.ToLookup(i => i.TicketId);

        var challengeTicketIds = (await context.KioskEmergencyExitChallenges
            .AsNoTracking()
            .Where(c => ticketIds.Contains(c.TicketId))
            .Select(c => c.TicketId)
            .Distinct()
            .ToListAsync(ct))
            .ToHashSet();

        var truncatedTicketIds = await OfficialExamReconciliation05AHelper
            .GetTicketsWithTimeTruncationAsync(context, ticketIds, ct);
        var deadDeviceLossTickets = await OfficialExamReconciliation05AHelper
            .GetTicketsWithDeadDevicePendingLossAsync(context, ticketIds, ct);
        var pending05ATicketIds = await OfficialExamReconciliation05AHelper
            .GetPendingTicketIdsAsync(context, ticketIds, ct);

        var inProgressTickets = allShiftTickets
            .Where(t => string.Equals(t.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
            .ToList();

        var startedOrFaultedTickets = new List<StudentExamTicket>(inProgressTickets.Count);
        var unstartedCleanTickets = new List<StudentExamTicket>();

        foreach (var ticket in inProgressTickets)
        {
            var ticketIncidents = incidentsByTicket[ticket.Id];
            var isUnstarted = !ticket.ExamStartedAt.HasValue && !ticket.SubmittedAt.HasValue;
            if (isUnstarted)
            {
                var hasFault = !string.IsNullOrWhiteSpace(ticket.DeviceId)
                    || ticket.DeviceUnlockCount > 0
                    || ticket.PendingAnswerCount > 0
                    || ticket.SectionStates.Count > 0
                    || ticket.Submissions.Count > 0
                    || ticketIncidents.Any()
                    || challengeTicketIds.Contains(ticket.Id);

                if (hasFault)
                {
                    startedOrFaultedTickets.Add(ticket);
                }
                else
                {
                    unstartedCleanTickets.Add(ticket);
                }
            }
            else
            {
                startedOrFaultedTickets.Add(ticket);
            }
        }

        // Batch-load toàn bộ metadata câu hỏi & GradingJob theo ca (chống N+1 bên trong khóa FOR UPDATE).
        var ticketsNeedingPreload = startedOrFaultedTickets
            .Concat(allShiftTickets.Where(t => !t.IsLocked && t.Status != ExamTicketStatus.Scheduled && t.Status != ExamTicketStatus.InProgress))
            .DistinctBy(t => t.Id)
            .ToList();

        TicketSectionClockHelper.ShiftClosePreloadCache? preload = null;
        if (ticketsNeedingPreload.Count > 0)
        {
            var allExistingSubIds = ticketsNeedingPreload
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

            var distinctExamSetIds = ticketsNeedingPreload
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

        // Case 2: Checked-in without start & NO fault -> preserve CheckedInAt, Audited 0đ, NO 05-A.
        var forcedZeroUnstartedCount = 0;
        var fallbackLecturerId = actorUserId
            ?? shift?.ExaminerUserId
            ?? shift?.ProctorUserId
            ?? shift?.Session?.CreatedBy;

        foreach (var ticket in unstartedCleanTickets)
        {
            if (ticket.IsLocked)
            {
                continue;
            }

            var resolvedLecturerId = fallbackLecturerId ?? ticket.StudentId;
            const string unstartedOverrideReason = "[UNSTARTED_AFTER_CHECKIN] Thí sinh đã điểm danh nhưng không bắt đầu làm bài khi ca thi kết thúc.";

            ticket.Status = ExamTicketStatus.Audited;
            ticket.SubmittedAt ??= closedAtUtc;
            ticket.IsLocked = false;

            if (ticket.LecturerAudit is null)
            {
                ticket.LecturerAudit = new LecturerAudit
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    LecturerId = resolvedLecturerId,
                    OriginalAiScore = 0m,
                    AuditedScore = 0m,
                    OverrideReason = unstartedOverrideReason,
                    IsLocked = false,
                    AuditedAt = closedAtUtc
                };
                context.LecturerAudits.Add(ticket.LecturerAudit);
            }
            else
            {
                ticket.LecturerAudit.LecturerId = resolvedLecturerId;
                ticket.LecturerAudit.OriginalAiScore = 0m;
                ticket.LecturerAudit.AuditedScore = 0m;
                ticket.LecturerAudit.OverrideReason = unstartedOverrideReason;
                ticket.LecturerAudit.IsLocked = false;
                ticket.LecturerAudit.AuditedAt = closedAtUtc;
            }

            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = actorUserId,
                Action = OfficialExamReconciliation05AHelper.ActionShiftCloseForcedZeroUnstarted,
                EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                EntityId = ticket.Id,
                OldValues = "status=IN_PROGRESS",
                NewValues = JsonSerializer.Serialize(new
                {
                    status = ticket.Status,
                    checkedInAt = ticket.CheckedInAt,
                    submittedAt = ticket.SubmittedAt,
                    auditedScore = 0m
                }),
                CreatedAt = closedAtUtc
            });

            forcedZeroUnstartedCount++;
        }

        // Case 3, Case 4, Case 5 on InProgress tickets
        foreach (var ticket in startedOrFaultedTickets)
        {
            var ticketIncidents = incidentsByTicket[ticket.Id].ToList();
            var isUnstartedWithFault = !ticket.ExamStartedAt.HasValue && !ticket.SubmittedAt.HasValue;
            var wasStuckHoldOrResumeReady = ticket.ResumeState is "HOLD" or "RESUME_READY";
            var hadPendingAnswers = ticket.PendingAnswerCount > 0;
            var hasDanglingIncident = ticketIncidents.Any(i =>
                i.Status is "OPEN" or "FORWARDED" or "APPROVED" or "UPLOAD_REJECTED" or "LATE_ALLOWED");

            await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(
                context,
                ticket,
                ticket.SessionSet?.ExamSetId,
                closedAtUtc,
                preload,
                ct);

            ArchiveDanglingIncidents(ticketIncidents, actorUserId, closedAtUtc);
            if (ticket.ResumeState is "HOLD" or "RESUME_READY")
            {
                ticket.ResumeState = "SEALED_SYNC";
            }

            if (isUnstartedWithFault)
            {
                if (pending05ATicketIds.Add(ticket.Id))
                {
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actorUserId,
                        Action = OfficialExamReconciliation05AHelper.ActionRequired,
                        EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                        EntityId = ticket.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            ticketId = ticket.Id,
                            shiftId,
                            trigger = "UNSTARTED_WITH_FAULT",
                            deviceUnlockCount = ticket.DeviceUnlockCount,
                            hasDeviceId = !string.IsNullOrWhiteSpace(ticket.DeviceId)
                        }),
                        CreatedAt = closedAtUtc
                    });
                }

                continue;
            }

            var hasMissingEvidence = HasMissingEvidenceFromPreload(
                context,
                ticket,
                ticketIncidents,
                deadDeviceLossTickets.Contains(ticket.Id),
                preload);
            var hasTimeTruncated = truncatedTicketIds.Contains(ticket.Id);
            var hasDeadDeviceLoss = deadDeviceLossTickets.Contains(ticket.Id);

            if ((wasStuckHoldOrResumeReady
                || hasDanglingIncident
                || hadPendingAnswers
                || hasTimeTruncated
                || hasMissingEvidence
                || hasDeadDeviceLoss)
                && pending05ATicketIds.Add(ticket.Id))
            {
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actorUserId,
                    Action = OfficialExamReconciliation05AHelper.ActionRequired,
                    EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                    EntityId = ticket.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        ticketId = ticket.Id,
                        shiftId,
                        trigger = wasStuckHoldOrResumeReady
                            ? "STUCK_HOLD_OR_RESUME_READY"
                            : (hasTimeTruncated
                                ? "TIME_TRUNCATED_BY_SHIFT_END"
                                : (hasMissingEvidence || hadPendingAnswers ? "MISSING_EVIDENCE" : "UNRESOLVED_INCIDENT")),
                        wasStuckHoldOrResumeReady,
                        hasDanglingIncident,
                        pendingAnswerCount = ticket.PendingAnswerCount,
                        hasTimeTruncated,
                        hasMissingEvidence
                    }),
                    CreatedAt = closedAtUtc
                });
            }
        }

        // Check already-submitted / violation-locked tickets for dangling 05-A faults (Case 5)
        foreach (var ticket in allShiftTickets.Where(t =>
            !t.IsLocked
            && t.Status != ExamTicketStatus.Scheduled
            && t.Status != ExamTicketStatus.InProgress))
        {
            var ticketIncidents = incidentsByTicket[ticket.Id].ToList();
            var hadDanglingIncident = ticketIncidents.Any(i =>
                i.Status is "OPEN" or "FORWARDED" or "APPROVED" or "UPLOAD_REJECTED" or "LATE_ALLOWED");
            var wasStuckHold = ticket.ResumeState is "HOLD" or "RESUME_READY";
            if (hadDanglingIncident)
            {
                ArchiveDanglingIncidents(ticketIncidents, actorUserId, closedAtUtc);
            }

            if (wasStuckHold)
            {
                ticket.ResumeState = "SEALED_SYNC";
            }

            if (ticket.Status == ExamTicketStatus.Locked && !ticket.IsLocked)
            {
                // Preserve Status = LOCKED, IsLocked = false for DENY_RESUME / anti-cheat audit;
                // only flag 05-A if there are explicit data-integrity / truncation / evidence faults.
                var hasMissingEvidence = HasMissingEvidenceFromPreload(
                    context,
                    ticket,
                    ticketIncidents,
                    deadDeviceLossTickets.Contains(ticket.Id),
                    preload);
                var hasTimeTruncated = truncatedTicketIds.Contains(ticket.Id);
                if ((hasTimeTruncated || hasMissingEvidence || ticket.PendingAnswerCount > 0 || deadDeviceLossTickets.Contains(ticket.Id))
                    && pending05ATicketIds.Add(ticket.Id))
                {
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actorUserId,
                        Action = OfficialExamReconciliation05AHelper.ActionRequired,
                        EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                        EntityId = ticket.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            ticketId = ticket.Id,
                            shiftId,
                            trigger = hasTimeTruncated ? "TIME_TRUNCATED_BY_SHIFT_END" : "MISSING_EVIDENCE",
                            hasTimeTruncated,
                            hasMissingEvidence,
                            pendingAnswerCount = ticket.PendingAnswerCount
                        }),
                        CreatedAt = closedAtUtc
                    });
                }

                continue;
            }

            var submittedHasMissing = ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited
                && HasMissingEvidenceFromPreload(
                    context,
                    ticket,
                    ticketIncidents,
                    deadDeviceLossTickets.Contains(ticket.Id),
                    preload);
            var submittedHasTruncated = truncatedTicketIds.Contains(ticket.Id);
            if ((wasStuckHold || hadDanglingIncident || ticket.PendingAnswerCount > 0 || submittedHasTruncated || submittedHasMissing || deadDeviceLossTickets.Contains(ticket.Id))
                && pending05ATicketIds.Add(ticket.Id))
            {
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actorUserId,
                    Action = OfficialExamReconciliation05AHelper.ActionRequired,
                    EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                    EntityId = ticket.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        ticketId = ticket.Id,
                        shiftId,
                        trigger = submittedHasTruncated
                            ? "TIME_TRUNCATED_BY_SHIFT_END"
                            : (submittedHasMissing || ticket.PendingAnswerCount > 0 ? "MISSING_EVIDENCE" : "UNRESOLVED_INCIDENT"),
                        wasStuckHold,
                        hadDanglingIncident,
                        pendingAnswerCount = ticket.PendingAnswerCount,
                        hasTimeTruncated = submittedHasTruncated,
                        hasMissingEvidence = submittedHasMissing
                    }),
                    CreatedAt = closedAtUtc
                });
            }
        }

        await PromoteDraftSubmissionsOnViolationLockedTicketsAsync(context, shiftId, closedAtUtc, ct);

        return new ShiftCloseFinalizationResult(
            startedOrFaultedTickets.Count + forcedZeroUnstartedCount,
            DemotedToScheduledCount: 0,
            ForcedZeroUnstartedCount: forcedZeroUnstartedCount);
    }

    private static void ArchiveDanglingIncidents(
        List<ExamRecoveryIncident> incidents,
        Guid? actorUserId,
        DateTime closedAtUtc)
    {
        foreach (var incident in incidents)
        {
            if (incident.Status is "OPEN" or "FORWARDED" or "APPROVED" or "UPLOAD_REJECTED" or "LATE_ALLOWED")
            {
                incident.Status = "RESOLVED";
                incident.ResolvedBy ??= actorUserId;
                incident.ResolvedAt ??= closedAtUtc;
                // Archiving a pending upload is not a receipt. Keep its content
                // identity outstanding until delivery or an explicit 05-A decision.
                if (incident.Kind is not ("SYNC_TIMEOUT" or "UPLOAD_PENDING"))
                {
                    incident.ConsumedAt ??= closedAtUtc;
                }
                if (string.IsNullOrWhiteSpace(incident.Reason))
                {
                    incident.Reason = "Đóng tự động khi kết thúc ca thi (chuyển hậu kiểm / đối soát 05-A).";
                }
            }
        }
    }

    private static bool HasMissingEvidenceFromPreload(
        IApplicationDbContext context,
        StudentExamTicket ticket,
        List<ExamRecoveryIncident> ticketIncidents,
        bool hasDeadDevicePendingLoss,
        TicketSectionClockHelper.ShiftClosePreloadCache? preload)
    {
        if (OfficialExamTicketScoreHelper.IsAbsentOrSuspended(ticket))
        {
            return false;
        }

        if (ticket.PendingAnswerCount > 0 || hasDeadDevicePendingLoss)
        {
            return true;
        }

        var submissions = ticket.Submissions
            .Concat(context.ExamQuestionSubmissions.Local.Where(s => s.TicketId == ticket.Id))
            .GroupBy(s => s.Id)
            .Select(g => g.First())
            .ToList();

        var hasBrokenSubmissionEvidence = submissions.Any(s =>
            !((string.Equals(s.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase))
                && OfficialExamTicketScoreHelper.IsValidScore(s.FinalScore ?? s.AiScore))
            && string.IsNullOrWhiteSpace(s.WrittenAnswerText)
            && !OfficialExamReconciliation05AHelper.HasVerifiedAudio(s)
            && (string.Equals(s.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
                || !string.IsNullOrWhiteSpace(s.AudioObjectKey) || !string.IsNullOrWhiteSpace(s.AudioR2Url) || !string.IsNullOrWhiteSpace(s.AudioHashSha256)));
        if (hasBrokenSubmissionEvidence)
        {
            return true;
        }

        if (ticket.SessionSet?.ExamSetId is Guid examSetId
            && preload is not null
            && preload.ExpectedQuestionsByExamSetId.TryGetValue(examSetId, out var expectedQuestions)
            && expectedQuestions.Count > 0)
        {
            var roots = expectedQuestions.SelectMany(esq =>
            {
                var items = preload.ItemsByQuestionId.TryGetValue(esq.ExamQuestionId, out var qItems) && qItems.Count > 0
                    ? qItems.Select(i => (Guid?)i.Id)
                    : [(Guid?)null];
                return items.Select(itemId => (esq.ExamQuestionId, itemId));
            }).ToList();

            var manifest = OfficialExamReconciliation05AHelper.BuildManifest(
                roots,
                submissions,
                ticketIncidents,
                hasDeadDevicePendingLoss,
                ticket.PendingAnswerCount);
            return manifest.Any(r => string.Equals(r.State, OfficialExamReconciliation05AHelper.StateMissingEvidence, StringComparison.Ordinal));
        }

        // Fallback when ticket has no assigned exam set or preload
        return submissions.Any(s =>
            !((string.Equals(s.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase))
                && OfficialExamTicketScoreHelper.IsValidScore(s.FinalScore ?? s.AiScore))
            && string.IsNullOrWhiteSpace(s.WrittenAnswerText)
            && (s.RecordingCount > 0 || !string.IsNullOrWhiteSpace(s.AudioObjectKey) || !string.IsNullOrWhiteSpace(s.AudioR2Url) || !string.IsNullOrWhiteSpace(s.AudioHashSha256))
            && !OfficialExamReconciliation05AHelper.HasVerifiedAudio(s))
            || ticketIncidents.Any(i => i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING" or "NO_VALID_RECORDING"
                && (i.Status is "OPEN" or "FORWARDED" or "UPLOAD_REJECTED" or "LATE_ALLOWED"
                    || (i.Status == "RESOLVED" && !i.ConsumedAt.HasValue)));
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
