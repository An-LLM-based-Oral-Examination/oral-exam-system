using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;

public sealed class ResolveTicketReconciliationCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<ResolveTicketReconciliationCommand, Result<ResolveTicketReconciliationResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ResolveTicketReconciliationResponse>> Handle(
        ResolveTicketReconciliationCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                $"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var normalizedDecision = string.IsNullOrWhiteSpace(request.ResolutionDecision)
            ? string.Empty
            : request.ResolutionDecision.Trim().ToUpperInvariant();
        var noData = normalizedDecision == "CONFIRM_NO_DATA";
        if (!noData && normalizedDecision is not ("GRADE_AS_IS" or "FORCE_ZERO"))
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                "UNPROCESSABLE: INVALID_RESOLUTION_DECISION — Quyết định đối soát không hợp lệ.");
        }

        var trimmedReason = request.Reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length > 500 || (normalizedDecision != "GRADE_AS_IS" && trimmedReason.Length < 15))
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                "UNPROCESSABLE: INVALID_RECONCILIATION_REASON — Ghi chú tối đa 500 ký tự. Quyết định 0 điểm cần lý do ít nhất 15 ký tự.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null
            || actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead or UserRole.ExaminationOfficer)
            || (!string.IsNullOrWhiteSpace(request.ActorRole)
                && !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase)))
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi, Trưởng Bộ Môn hoặc Cán bộ Khảo thí mới có quyền xử lý đối soát bất thường 05-A.");
        }

        var shiftId = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue || shiftId.Value == Guid.Empty)
        {
            return Result<ResolveTicketReconciliationResponse>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        return await context.ExecuteShiftMutationAsync(
            shiftId.Value,
            isOfficial: true,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .AsSplitQuery()
                    .Include(t => t.Shift)
                    .Include(t => t.SessionSet)
                        .ThenInclude(ss => ss!.ExamSet)
                            .ThenInclude(es => es.ExamSetQuestions)
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.SectionStates)
                        .ThenInclude(s => s.SlotStates)
                    .Include(t => t.SlotStates)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.GradingJob)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.RecordingTakes)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.AiEvaluations)
                    .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<ResolveTicketReconciliationResponse>.Failure(
                        $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
                }

                if (string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase))
                {
                    if (ticket.Shift is null
                        || !ticket.Shift.ExaminerUserId.HasValue
                        || ticket.Shift.ExaminerUserId.Value != actor.Id)
                    {
                        return Result<ResolveTicketReconciliationResponse>.Failure(
                            "FORBIDDEN: Chỉ Giám khảo được phân công chấm ca thi này mới có quyền xử lý đối soát 05-A.");
                    }
                }
                else if (string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
                {
                    if (ticket.Shift is null
                        || !await OfficialExamAuthorization.OwnsShiftCourseAsync(context, ticket.Shift, actor.Id, ct))
                    {
                        return Result<ResolveTicketReconciliationResponse>.Failure(
                            "FORBIDDEN: Trưởng Bộ Môn chỉ được xử lý đối soát 05-A cho học phần mình phụ trách.");
                    }
                }

                if (ticket.IsLocked
                    || ticket.LecturerAudit?.IsLocked == true
                    || ticket.GradesPublishedAt.HasValue
                    || ticket.Shift?.GradingFinalizedAt.HasValue == true
                    || string.Equals(ticket.Status, ExamTicketStatus.Published, StringComparison.Ordinal))
                {
                    return Result<ResolveTicketReconciliationResponse>.Failure(
                        "LOCKED: TICKET_LOCKED — Vé thi hoặc ca thi đã khóa sổ điểm một chiều / công bố điểm, không thể đối soát 05-A.");
                }

                var officer = actor.Role == UserRole.ExaminationOfficer;
                if ((officer && normalizedDecision == "FORCE_ZERO") || (!officer && noData))
                    return Result<ResolveTicketReconciliationResponse>.Failure("FORBIDDEN: Không có quyền thực hiện quyết định này.");
                if (noData && !request.RecoveryChecked)
                    return Result<ResolveTicketReconciliationResponse>.Failure("UNPROCESSABLE: Cần xác nhận đã kiểm tra khả năng khôi phục.");

                var isSuspendedTicket = OfficialExamTicketScoreHelper.IsSuspended(ticket);
                var isAbsentTicket = OfficialExamTicketScoreHelper.IsAbsent(ticket);
                if ((isSuspendedTicket || isAbsentTicket) && normalizedDecision == "GRADE_AS_IS")
                {
                    return Result<ResolveTicketReconciliationResponse>.Failure(
                        "CONFLICT: DISCIPLINED_OR_ABSENT_TICKET_REQUIRES_ZERO — Vé thi đã bị đình chỉ hoặc ghi nhận vắng thi, chỉ được chốt đối soát 05-A ở mức 0.00 điểm (FORCE_ZERO).");
                }

                var pendingRequiredIds = await OfficialExamReconciliation05AHelper
                    .GetPendingRequiredAuditIdsForTicketAsync(context, ticket.Id, ct);

                if (pendingRequiredIds.Count == 0)
                {
                    return Result<ResolveTicketReconciliationResponse>.Failure(
                        OfficialExamErrors.NoPending05AReconciliation);
                }

                var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);

                if (ticket.Shift is not null)
                {
                    var isShiftEndedOrPastGrace = string.Equals(ticket.Shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                        || (string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                            && ticket.Shift.EndTime != default
                            && nowUtc > TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime).Add(ExamShiftWindow.SubmissionGracePeriod));
                    var isUnfinishedMidShiftTicket =
                        string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal)
                        || string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.Ordinal)
                        || (string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.Ordinal) && !ticket.IsLocked);
                    if (!isShiftEndedOrPastGrace && isUnfinishedMidShiftTicket)
                    {
                        return Result<ResolveTicketReconciliationResponse>.Failure(
                            "CONFLICT: SHIFT_STILL_ACTIVE_FOR_RECONCILIATION — Vé thi vẫn đang trong tiến trình làm bài hoặc đồng bộ của ca thi đang mở; chỉ được xử lý đối soát 05-A sau khi thí sinh đã nộp bài hoặc ca thi đã kết thúc thời gian ân hạn.");
                    }
                }

                if (officer)
                {
                    var decision = OfficialExamReconciliation05AHelper.OfficerDecision(ticket);
                    if (decision != normalizedDecision || ticket.Shift?.GradingFinalizedAt != null)
                        return Result<ResolveTicketReconciliationResponse>.Failure(
                            "CONFLICT: Dữ liệu bài thi không phù hợp với quyết định. Vui lòng kiểm tra lại hồ sơ.");
                }

                var pendingDelivery = await context.OperationalIncidents().Where(i => i.TicketId == ticket.Id).ToListAsync(ct);
                if ((await PostShiftDelivery.VerifiedIds(context, pendingDelivery.Where(PostShiftDelivery.Waiting), ct)).Count != 0)
                    return Result<ResolveTicketReconciliationResponse>.Failure("CONFLICT: POST_SHIFT_DELIVERY_PENDING");

                var danglingIncidents = await context.OperationalIncidents()
                    .Where(i => i.TicketId == ticket.Id
                        && (i.Status == "OPEN"
                            || i.Status == "FORWARDED"
                            || i.Status == "APPROVED"
                            || i.Status == "UPLOAD_REJECTED"
                            || i.Status == "LATE_ALLOWED"
                            || (i.Status == "RESOLVED" && i.ConsumedAt == null
                                && (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING"))))
                    .ToListAsync(ct);
                foreach (var incident in danglingIncidents)
                {
                    incident.Status = "RESOLVED";
                    incident.ResolvedBy ??= actor.Id;
                    incident.ResolvedAt ??= nowUtc;
                    incident.ConsumedAt ??= nowUtc;
                    if (string.IsNullOrWhiteSpace(incident.Reason))
                    {
                        incident.Reason = $"[{normalizedDecision}] {trimmedReason}";
                    }
                }

                ticket.PendingAnswerCount = 0;

                if (normalizedDecision == "GRADE_AS_IS" || (noData && ticket.Status == ExamTicketStatus.Locked))
                {
                    if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                    {
                        await TicketSectionClockHelper.FinalizeOnShiftCloseAsync(
                            context,
                            ticket,
                            ticket.SessionSet?.ExamSetId,
                            nowUtc,
                            ct);
                    }
                    else
                    {
                        TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                            ticket.SectionStates,
                            nowUtc,
                            SectionCompletionReason.ExamSubmitted);
                        TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                            ticket.SlotStates,
                            nowUtc,
                            SlotCompletionReason.ExamSubmitted);
                        await RecordingPolicy.SealPendingAsync(context, ticket.Id, null, nowUtc, ct);
                        if (ticket.Status == ExamTicketStatus.Submitted)
                            await RoleplayGrading.OnSubmissionAsync(context, ticket.Submissions, nowUtc, ct);
                        if (!string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.Ordinal))
                        {
                            ticket.SubmittedAt ??= nowUtc;
                        }
                    }

                    if (ticket.ResumeState is "HOLD" or "RESUME_READY")
                    {
                        ticket.ResumeState = "SEALED_SYNC";
                    }

                    var trackedSubmissions = ticket.Submissions
                        .Concat(context.ExamQuestionSubmissions.Local.Where(s => s.TicketId == ticket.Id))
                        .GroupBy(s => s.Id)
                        .Select(g => g.First())
                        .ToList();

                    foreach (var sub in trackedSubmissions)
                    {
                        if (string.Equals(sub.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                            && !string.IsNullOrWhiteSpace(sub.WrittenAnswerText))
                        {
                            sub.GradingStatus = "pending";
                            sub.SubmittedAt = nowUtc;
                            if (sub.GradingJob is null
                                && !context.GradingJobs.Local.Any(j => j.SubmissionId == sub.Id))
                            {
                                var draftJob = new GradingJob
                                {
                                    Id = Guid.NewGuid(),
                                    SubmissionId = sub.Id,
                                    Status = "pending",
                                    AttemptCount = 0,
                                    NextAttemptAt = nowUtc,
                                    CreatedAt = nowUtc,
                                    UpdatedAt = nowUtc
                                };
                                sub.GradingJob = draftJob;
                                context.GradingJobs.Add(draftJob);
                            }

                            continue;
                        }

                        var hasVerifiedAudio = OfficialExamReconciliation05AHelper.HasVerifiedAudio(sub);
                        var hasTextOrTranscript = !string.IsNullOrWhiteSpace(sub.WrittenAnswerText)
                            || !string.IsNullOrWhiteSpace(sub.TranscriptWhisper)
                            || !string.IsNullOrWhiteSpace(sub.InitialVoiceTranscript);
                        var hasValidScore = OfficialExamTicketScoreHelper.IsValidScore(sub.FinalScore ?? sub.AiScore);

                        if (!hasValidScore && (hasVerifiedAudio || hasTextOrTranscript)
                            && string.Equals(sub.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase))
                        {
                            sub.GradingStatus = "pending";
                            var job = sub.GradingJob ?? context.GradingJobs.Local.FirstOrDefault(j => j.SubmissionId == sub.Id);
                            if (job is null)
                            {
                                job = new GradingJob { SubmissionId = sub.Id, CreatedAt = nowUtc };
                                context.GradingJobs.Add(job);
                            }
                            job.Status = "pending";
                            job.AttemptCount = 0;
                            job.NextAttemptAt = nowUtc;
                            job.UpdatedAt = nowUtc;
                            job.LockedUntil = job.CompletedAt = null;
                            job.LastError = null;
                            continue;
                        }
                        var isUngradableMissingOrFailed =
                            (string.Equals(sub.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase) && !hasValidScore)
                            || (string.Equals(sub.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase) && !hasTextOrTranscript)
                            || (!hasVerifiedAudio && !hasTextOrTranscript && !hasValidScore
                                && (sub.RecordingCount > 0
                                    || !string.IsNullOrWhiteSpace(sub.AudioObjectKey)
                                    || !string.IsNullOrWhiteSpace(sub.AudioR2Url)
                                    || !string.IsNullOrWhiteSpace(sub.AudioHashSha256)
                                    || sub.RecordingTakes.Count > 0));

                        if (isUngradableMissingOrFailed)
                        {
                            sub.RequiresPronunciationReview = false;
                            sub.AiScore ??= 0.00m;
                            sub.FinalScore ??= 0.00m;
                            sub.GradingStatus = "audited";
                            sub.SubmittedAt = sub.SubmittedAt == default ? nowUtc : sub.SubmittedAt;

                            if (sub.GradingJob is not null
                                && !string.Equals(sub.GradingJob.Status, "completed", StringComparison.OrdinalIgnoreCase))
                            {
                                sub.GradingJob.Status = "completed";
                                sub.GradingJob.LockedUntil = null;
                                sub.GradingJob.CompletedAt ??= nowUtc;
                                sub.GradingJob.LastError = "RECONCILIATION_05A_GRADE_AS_IS_MISSING_SETTLED";
                                sub.GradingJob.UpdatedAt = nowUtc;
                            }
                        }
                    }

                    if (!string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.Ordinal))
                    {
                        var nonDraftAfterSettle = trackedSubmissions
                            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                            .ToList();
                        var scoreTargetsAfterSettle = nonDraftAfterSettle
                            .Where(OfficialExamTicketScoreHelper.IsScoreTarget)
                            .ToList();

                        if (nonDraftAfterSettle.Count == 0 && ticket.LecturerAudit is null)
                        {
                            var emptyAudit = new LecturerAudit
                            {
                                Id = Guid.NewGuid(),
                                TicketId = ticket.Id,
                                LecturerId = actor.Id,
                                OriginalAiScore = 0m,
                                AuditedScore = 0m,
                                OverrideReason = $"[05A_GRADE_AS_IS] {trimmedReason}",
                                IsLocked = false,
                                AuditedAt = nowUtc
                            };
                            ticket.LecturerAudit = emptyAudit;
                            context.LecturerAudits.Add(emptyAudit);
                            ticket.Status = ExamTicketStatus.Audited;
                        }
                        else if (string.Equals(ticket.Status, ExamTicketStatus.Submitted, StringComparison.Ordinal)
                            && scoreTargetsAfterSettle.Count > 0
                            && scoreTargetsAfterSettle.All(s =>
                                (string.Equals(s.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                                    || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase))
                                && (s.GradingJob is null || string.Equals(s.GradingJob.Status, "completed", StringComparison.OrdinalIgnoreCase))
                                && OfficialExamTicketScoreHelper.IsValidScore(s.FinalScore ?? s.AiScore)
                                && !s.RequiresPronunciationReview))
                        {
                            ticket.Status = ticket.LecturerAudit is not null
                                ? ExamTicketStatus.Audited
                                : ExamTicketStatus.AiGraded;
                        }
                    }
                }
                else
                {
                    TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                        ticket.SectionStates,
                        nowUtc,
                        SectionCompletionReason.ExamSubmitted);
                    TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                        ticket.SlotStates,
                        nowUtc,
                        SlotCompletionReason.ExamSubmitted);
                    await RecordingPolicy.SealPendingAsync(context, ticket.Id, null, nowUtc, ct);

                    if (ticket.ResumeState is "HOLD" or "RESUME_READY")
                    {
                        ticket.ResumeState = "SEALED_SYNC";
                    }

                    var nonDraftSubmissions = ticket.Submissions
                        .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                        .ToList();

                    var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?
                        .OrderBy(q => q.OrderIndex)
                        .ToList();
                    var questionIds = nonDraftSubmissions
                        .Select(s => s.ExamQuestionId)
                        .Concat(examSetQuestions?.Select(esq => esq.ExamQuestionId) ?? Array.Empty<Guid>())
                        .Distinct()
                        .ToList();
                    var questionMap = questionIds.Count > 0
                        ? await context.ExamQuestions
                            .AsNoTracking()
                            .Include(q => q.Items)
                            .Where(q => questionIds.Contains(q.Id))
                            .ToDictionaryAsync(q => q.Id, ct)
                        : new Dictionary<Guid, ExamQuestion>();

                    var originalAiScore = ticket.LecturerAudit?.OriginalAiScore
                        ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(
                            nonDraftSubmissions,
                            examSetQuestions,
                            questionMap)
                        ?? nonDraftSubmissions.LastOrDefault(s => s.AiScore.HasValue)?.AiScore
                        ?? 0m;

                    foreach (var submission in ticket.Submissions)
                    {
                        submission.RequiresPronunciationReview = false;
                        submission.FinalScore = 0.00m;
                        submission.GradingStatus = "audited";
                        submission.SubmittedAt = submission.SubmittedAt == default ? nowUtc : submission.SubmittedAt;

                        if (submission.GradingJob is not null
                            && (string.Equals(submission.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(submission.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)))
                        {
                            submission.GradingJob.Status = "completed";
                            submission.GradingJob.LockedUntil = null;
                            submission.GradingJob.CompletedAt ??= nowUtc;
                            submission.GradingJob.LastError = $"RECONCILIATION_05A_{normalizedDecision}";
                            submission.GradingJob.UpdatedAt = nowUtc;
                        }
                    }

                    ticket.Status = ExamTicketStatus.Audited;
                    ticket.SubmittedAt ??= nowUtc;

                    var baseTagReason = $"[05A_{normalizedDecision}] {trimmedReason}";
                    var existingAuditReason = ticket.LecturerAudit?.OverrideReason?.Trim();
                    var preserveDisciplinaryOrAbsentPrefix =
                        (isSuspendedTicket || isAbsentTicket) && !string.IsNullOrWhiteSpace(existingAuditReason);
                    var overrideReason = preserveDisciplinaryOrAbsentPrefix
                        ? $"{existingAuditReason} | {baseTagReason}"
                        : baseTagReason;
                    if (ticket.LecturerAudit is null)
                    {
                        var audit = new LecturerAudit
                        {
                            Id = Guid.NewGuid(),
                            TicketId = ticket.Id,
                            LecturerId = actor.Id,
                            OriginalAiScore = originalAiScore,
                            AuditedScore = 0m,
                            OverrideReason = overrideReason,
                            IsLocked = false,
                            AuditedAt = nowUtc
                        };
                        ticket.LecturerAudit = audit;
                        context.LecturerAudits.Add(audit);
                    }
                    else
                    {
                        ticket.LecturerAudit.LecturerId = actor.Id;
                        ticket.LecturerAudit.OriginalAiScore = originalAiScore;
                        ticket.LecturerAudit.AuditedScore = 0m;
                        ticket.LecturerAudit.OverrideReason = overrideReason;
                        ticket.LecturerAudit.IsLocked = false;
                        ticket.LecturerAudit.AuditedAt = nowUtc;
                    }
                }

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actor.Id,
                    Action = OfficialExamReconciliation05AHelper.ActionResolved,
                    EntityName = OfficialExamReconciliation05AHelper.EntityNameStudentExamTickets,
                    EntityId = ticket.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        ticketId = ticket.Id,
                        shiftId = ticket.ShiftId,
                        resolutionDecision = normalizedDecision,
                        recoveryChecked = noData && request.RecoveryChecked,
                        reason = trimmedReason,
                        resolvedRequiredAuditIds = pendingRequiredIds,
                        resolvedByUserId = actor.Id
                    }),
                    CreatedAt = nowUtc
                });

                await context.SaveChangesAsync(ct);

                return Result<ResolveTicketReconciliationResponse>.Success(
                    new ResolveTicketReconciliationResponse(
                        ticket.Id,
                        ticket.ShiftId,
                        normalizedDecision,
                        ticket.Status,
                        pendingRequiredIds.Count,
                        nowUtc,
                        trimmedReason));
            },
            cancellationToken);
    }
}
