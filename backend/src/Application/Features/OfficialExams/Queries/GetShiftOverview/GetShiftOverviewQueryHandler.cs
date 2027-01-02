using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;

public sealed class GetShiftOverviewQueryHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<GetShiftOverviewQuery, Result<ShiftOverviewDto>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.ExaminationOfficer,
        UserRole.Lecturer,
        UserRole.DepartmentHead,
        UserRole.Proctor
    ];

    private static readonly HashSet<string> ProctorVisibleAuditActions = new(StringComparer.OrdinalIgnoreCase)
    {
        "OFFICIAL_SHIFT_STAFF_REASSIGNED",
        "KIOSK_TICKET_SUSPENDED",
        "KIOSK_TICKET_UNSUSPENDED",
        "OFFICIAL_SHIFT_ABSENT_MARKED",
        "OFFICIAL_TICKET_DEVICE_UNLOCKED",
        "UNLOCK_TICKET_DEVICE",
        "PROCTOR_ATTENDANCE_UPDATED",
        "EMERGENCY_EXIT_CHALLENGE_ISSUED",
        "EMERGENCY_EXIT_CHALLENGE_CONSUMED",
        "KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED",
        "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED"
    };

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ShiftOverviewDto>> Handle(
        GetShiftOverviewQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ShiftOverviewDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<ShiftOverviewDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null
            || !AllowedRoles.Contains(actor.Role, StringComparer.OrdinalIgnoreCase)
            || (!string.IsNullOrWhiteSpace(request.ActorRole)
                && !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase)))
        {
            return Result<ShiftOverviewDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var shift = await context.RealExamSessionShifts
            .AsNoTracking()
            .AsSplitQuery()
            .Include(s => s.Session)
                .ThenInclude(ses => ses.Course)
            .Include(s => s.Session)
                .ThenInclude(ses => ses.Semester)
            .Include(s => s.ProctorUser)
            .Include(s => s.ExaminerUser)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<ShiftOverviewDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var canAccess = actor.Role switch
        {
            UserRole.ExaminationOfficer => true,
            UserRole.Lecturer => (shift.ExaminerUserId.HasValue && shift.ExaminerUserId.Value == actor.Id)
                || (shift.ProctorUserId.HasValue && shift.ProctorUserId.Value == actor.Id),
            UserRole.DepartmentHead => await OfficialExamAuthorization.OwnsShiftCourseAsync(context, shift, actor.Id, cancellationToken),
            UserRole.Proctor => shift.ProctorUserId.HasValue && shift.ProctorUserId.Value == actor.Id,
            _ => false
        };

        if (!canAccess)
        {
            return Result<ShiftOverviewDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var tickets = await context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.LecturerAudit)
                .ThenInclude(a => a!.Lecturer)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.RecordingTakes)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
            .Where(t => t.ShiftId == shift.Id)
            .OrderBy(t => t.SeatNumber)
            .ThenBy(t => t.Id)
            .ToListAsync(cancellationToken);

        var questionIds = tickets
            .SelectMany(t => t.Submissions)
            .Select(s => s.ExamQuestionId)
            .Concat(tickets
                .SelectMany(t => t.SessionSet?.ExamSet?.ExamSetQuestions ?? Array.Empty<ExamSetQuestion>())
                .Select(esq => esq.ExamQuestionId))
            .Distinct()
            .ToList();

        var questionMap = questionIds.Count > 0
            ? await context.ExamQuestions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(q => q.Items)
                .Where(q => questionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, cancellationToken)
            : new Dictionary<Guid, ExamQuestion>();

        var ticketIds = tickets.Select(t => t.Id).ToList();

        var violationCountByTicket = ticketIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await context.ExamAntiCheatLogs
                .AsNoTracking()
                .Where(l =>
                    ticketIds.Contains(l.TicketId)
                    && l.EventType != AntiCheatEventType.CameraUnavailableAtCheckIn)
                .GroupBy(l => l.TicketId)
                .Select(g => new { TicketId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.TicketId, x => x.Count, cancellationToken);

        var pending05AByTicket = await OfficialExamReconciliation05AHelper
            .GetPendingRequiredAuditIdsAsync(context, ticketIds, cancellationToken);

        var isAssignedExaminer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase)
            && shift.ExaminerUserId.HasValue
            && shift.ExaminerUserId.Value == actor.Id;
        var canViewReconciliationDetails = actor.Role is UserRole.ExaminationOfficer or UserRole.DepartmentHead
            || isAssignedExaminer;
        var pendingIds = canViewReconciliationDetails
            ? pending05AByTicket.Keys.ToArray() : Array.Empty<Guid>();
        var auditIds = pendingIds.SelectMany(id => pending05AByTicket[id]).ToArray();
        var pendingIncidents = pendingIds.Length == 0 ? [] : await context.OperationalIncidents()
            .AsNoTracking().Where(i => pendingIds.Contains(i.TicketId)).ToListAsync(cancellationToken);
        var verifiedIds = await PostShiftDelivery.VerifiedIds(context, pendingIncidents, cancellationToken);
        var forwardedIds = pendingIncidents.Select(i => i.Id).ToArray();
        var evidence = pendingIds.Length == 0 ? [] : await context.AuditLogs.AsNoTracking()
            .Where(l => auditIds.Contains(l.Id) || (l.EntityName == "exam_recovery_incidents"
                && l.Action == "FORWARD" && l.EntityId.HasValue && forwardedIds.Contains(l.EntityId.Value)))
            .OrderByDescending(l => l.CreatedAt)
            .Select(l => new { l.Id, l.EntityId, l.CreatedAt, l.NewValues }).ToListAsync(cancellationToken);
        var losses = pendingIds.Length == 0 ? [] : await OfficialExamReconciliation05AHelper
            .GetTicketsWithDeadDevicePendingLossAsync(context, pendingIds, cancellationToken);
        var recentAuditLogsRaw = await context.AuditLogs
            .AsNoTracking()
            .Include(a => a.User)
            .Where(a =>
                (a.EntityName == "real_exam_session_shifts" && a.EntityId == shift.Id)
                || (a.EntityName == "student_exam_tickets" && a.EntityId.HasValue && ticketIds.Contains(a.EntityId.Value)))
            .OrderByDescending(a => a.CreatedAt)
            .Take(15)
            .Select(a => new
            {
                a.Id,
                a.Action,
                a.EntityName,
                a.EntityId,
                ActorName = a.User != null ? a.User.FullName : null,
                ActorRole = a.User != null ? a.User.Role : null,
                a.OldValues,
                a.NewValues,
                a.CreatedAt
            })
            .ToListAsync(cancellationToken);

        var examOfficerName = await context.AuditLogs
            .AsNoTracking()
            .Include(a => a.User)
            .Where(a =>
                a.User != null
                && a.User.Role == UserRole.ExaminationOfficer
                && (a.EntityId == shift.Id
                    || a.EntityId == shift.SessionId
                    || (a.EntityId.HasValue && ticketIds.Contains(a.EntityId.Value))))
            .OrderByDescending(a => a.CreatedAt)
            .Select(a => a.User!.FullName)
            .FirstOrDefaultAsync(cancellationToken);

        var isProctor = string.Equals(actor.Role, UserRole.Proctor, StringComparison.OrdinalIgnoreCase)
            || (string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase)
                && shift.ProctorUserId.HasValue
                && shift.ProctorUserId.Value == actor.Id
                && (!shift.ExaminerUserId.HasValue || shift.ExaminerUserId.Value != actor.Id));

        var studentDtos = new List<ShiftOverviewStudentDto>(tickets.Count);
        foreach (var ticket in tickets)
        {
            var orderedSubmissions = ticket.Submissions
                .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                .OrderBy(s => s.SubmittedAt)
                .ThenBy(s => s.QuestionItem?.OrderIndex ?? 0)
                .ThenBy(s => s.FollowUpIndex)
                .ToList();

            var mainSubmissions = orderedSubmissions.Where(s => !s.IsFollowUp).ToList();
            var latestSubmission = mainSubmissions.LastOrDefault() ?? orderedSubmissions.LastOrDefault();
            var latestEval = orderedSubmissions
                .Select(s => s.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).FirstOrDefault())
                .Where(e => e is not null)
                .OrderByDescending(e => e!.EvaluatedAt)
                .FirstOrDefault();

            var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?
                .OrderBy(q => q.OrderIndex)
                .ToList();

            decimal? aiScore = null;
            decimal? finalScore = null;
            string? auditedByName = null;
            DateTime? auditedAt = null;
            string? overrideReason = null;

            if (!isProctor)
            {
                aiScore = ticket.LecturerAudit?.OriginalAiScore
                    ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(orderedSubmissions, examSetQuestions, questionMap)
                    ?? latestSubmission?.AiScore
                    ?? latestEval?.TotalScore;

                finalScore = ticket.LecturerAudit?.AuditedScore
                    ?? OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(orderedSubmissions, examSetQuestions, questionMap)
                    ?? latestSubmission?.FinalScore
                    ?? aiScore;

                auditedByName = ticket.LecturerAudit?.Lecturer?.FullName;
                auditedAt = ticket.LecturerAudit?.AuditedAt;
                overrideReason = ticket.LecturerAudit?.OverrideReason;
            }

            var isSuspended = OfficialExamTicketScoreHelper.IsSuspended(ticket);
            var isAbsent = OfficialExamTicketScoreHelper.IsAbsent(ticket);
            var isViolationLocked = OfficialExamTicketScoreHelper.IsViolationLocked(ticket);
            var hasNoAnswers = !isProctor && OfficialExamTicketScoreHelper.HasNoAnswers(ticket);
            var answeredSubmissionCount = isProctor ? 0 : OfficialExamTicketScoreHelper.CountSubstantiveAnswers(ticket);

            OfficerReconciliationDto? reconciliation = null;
            if (canViewReconciliationDetails && pending05AByTicket.TryGetValue(ticket.Id, out var ids))
            {
                var reasons = evidence.Where(l => ids.Contains(l.Id)).ToList();
                var incidents = pendingIncidents.Where(i => i.TicketId == ticket.Id).ToList();
                var verification = evidence.FirstOrDefault(l => incidents.Any(i => i.Id == l.EntityId))?.NewValues;
                var roots = examSetQuestions?.SelectMany(q => q.ExamQuestion.Items.OrderBy(i => i.OrderIndex)
                    .Select(i => (Guid?)i.Id).DefaultIfEmpty().Select(item => (q.ExamQuestionId, item)));
                var receipts = roots == null ? null : OfficialExamReconciliation05AHelper.BuildManifest(
                    roots, ticket.Submissions, incidents, losses.Contains(ticket.Id), ticket.PendingAnswerCount);
                var delivery = incidents.Where(i => verifiedIds.Contains(i.Id) && PostShiftDelivery.Waiting(i))
                    .OrderBy(i => i.Status == "LATE_ALLOWED").FirstOrDefault();
                var suggestedDecision = delivery == null && actor.Role == UserRole.ExaminationOfficer
                    ? OfficialExamReconciliation05AHelper.OfficerDecision(ticket)
                    : null;
                reconciliation = new OfficerReconciliationDto(
                    suggestedDecision,
                    receipts?.Count(r => r.State == OfficialExamReconciliation05AHelper.StateReceived),
                    receipts?.Count(r => r.State == OfficialExamReconciliation05AHelper.StateMissingEvidence),
                    OfficialExamReconciliation05AHelper.CauseLabel(reasons.FirstOrDefault()?.NewValues),
                    RecoveryHandler.SafeReadReason(verification), reasons.Select(l => l.CreatedAt).ToArray(),
                    delivery == null ? null : delivery.Status == "LATE_ALLOWED" ? "APPROVED" : "PENDING", delivery?.Id);
            }
            studentDtos.Add(new ShiftOverviewStudentDto(
                TicketId: ticket.Id,
                StudentId: ticket.StudentId,
                StudentCode: ticket.Student?.StudentCode ?? string.Empty,
                FullName: ticket.Student?.FullName ?? string.Empty,
                Email: ticket.Student?.Email,
                SeatNumber: ticket.SeatNumber,
                ExamCode: ticket.ExamCode,
                ExamSetCode: ticket.SessionSet?.ExamSet?.SetCode,
                Status: ticket.Status,
                IsLocked: ticket.IsLocked,
                IsSuspended: isSuspended,
                IsAbsent: isAbsent,
                IsViolationLocked: isViolationLocked,
                HasDeviceLocked: !string.IsNullOrWhiteSpace(ticket.DeviceId),
                DeviceId: ticket.DeviceId,
                DeviceUnlockCount: ticket.DeviceUnlockCount,
                CheckedInAt: isAbsent
                    || string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                    || ticket.CheckedInAt == default
                    ? null
                    : ticket.CheckedInAt,
                SubmittedAt: ticket.SubmittedAt,
                GradesPublishedAt: ticket.GradesPublishedAt,
                ViolationCount: violationCountByTicket.GetValueOrDefault(ticket.Id, 0),
                AiScore: aiScore,
                FinalScore: finalScore,
                AuditedByName: auditedByName,
                AuditedAt: auditedAt,
                OverrideReason: overrideReason,
                HasCheckInPhoto: !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
                CheckInPhotoCapturedAtUtc: ticket.CheckInPhotoCapturedAt,
                HasNoAnswers: hasNoAnswers,
                AnsweredSubmissionCount: answeredSubmissionCount,
                HasPending05AReconciliation: pending05AByTicket.ContainsKey(ticket.Id),
                Reconciliation: reconciliation));
        }

        var now = _clock.GetUtcNow().UtcDateTime;
        var isCancelled = string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase);
        var isGradesPublished = tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue);
        var gradesPublishedAt = tickets
            .Where(t => t.GradesPublishedAt.HasValue)
            .Select(t => t.GradesPublishedAt)
            .Max();
        var maxEnd = ExamShiftWindow.MaxEndForShift(shift, tickets);
        var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
            || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                && shift.EndTime != default
                && now >= maxEnd.Add(ExamShiftWindow.SubmissionGracePeriod));

        var allTicketsHaveCompleteScore = tickets.Count > 0 && tickets.All(OfficialExamTicketScoreHelper.HasCompleteScore);
        var allTicketsReadyToFinalize = tickets.Count > 0 && tickets.All(t =>
            (OfficialExamTicketScoreHelper.HasCompleteScore(t) || OfficialExamTicketScoreHelper.IsEligibleForAbsentMarking(t))
            && !OfficialExamTicketScoreHelper.HasPendingAiRoleplayOutageReview(t));

        var hasUnlockedExistingAbsent = tickets.Any(t => !t.IsLocked && OfficialExamTicketScoreHelper.IsAbsent(t));
        var allNonAbsentTicketsLocked = tickets
            .Where(t => !OfficialExamTicketScoreHelper.IsEligibleForAbsentMarking(t)
                && !(!t.IsLocked && OfficialExamTicketScoreHelper.IsAbsent(t)))
            .All(t => t.IsLocked);
        var shouldSealAbsentTicketsNow = string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase)
            || shift.GradingFinalizedAt.HasValue
            || allNonAbsentTicketsLocked;
        var canSealExistingUnlockedAbsent = hasUnlockedExistingAbsent && shouldSealAbsentTicketsNow;

        decimal? highestScore = null;
        decimal? lowestScore = null;
        decimal? averageScore = null;
        var zeroScoreCount = 0;
        var overriddenCount = 0;

        if (!isProctor)
        {
            var validFinalScores = studentDtos
                .Where(s => s.FinalScore is >= 0m and <= 10m)
                .Select(s => s.FinalScore!.Value)
                .ToList();

            if (validFinalScores.Count > 0)
            {
                highestScore = validFinalScores.Max();
                lowestScore = validFinalScores.Min();
                averageScore = Math.Round(validFinalScores.Average(), 2, MidpointRounding.AwayFromZero);
                zeroScoreCount = validFinalScores.Count(score => score == 0m);
            }

            overriddenCount = tickets.Count(t =>
                t.LecturerAudit is not null
                && !OfficialExamTicketScoreHelper.IsAbsent(t)
                && !OfficialExamTicketScoreHelper.IsSuspended(t)
                && !(t.LecturerAudit.OverrideReason?.StartsWith("[KIOSK_LOCKED]", StringComparison.OrdinalIgnoreCase) ?? false)
                && Math.Abs(t.LecturerAudit.AuditedScore - t.LecturerAudit.OriginalAiScore) > 0.005m);
        }

        var examinerTeachingOverlapCount = 0;
        if (!isProctor
            && shift.ExaminerUserId.HasValue
            && shift.ExaminerUserId.Value != Guid.Empty
            && tickets.Count > 0)
        {
            var shiftCourseId = shift.Session?.CourseId ?? Guid.Empty;
            if (shiftCourseId != Guid.Empty)
            {
                Guid? effectiveShiftSemesterId = shift.Session is not null && shift.Session.SemesterId != Guid.Empty
                    ? shift.Session.SemesterId
                    : (shift.Session?.Course is not null && shift.Session.Course.SemesterId != Guid.Empty
                        ? shift.Session.Course.SemesterId
                        : null);
                var shiftStudentIds = tickets.Select(t => t.StudentId).Distinct().ToList();

                examinerTeachingOverlapCount = await (
                    from enrollment in context.ClassEnrollments.AsNoTracking()
                    join cls in context.Classes.AsNoTracking() on enrollment.ClassId equals cls.Id
                    where shiftStudentIds.Contains(enrollment.StudentId)
                        && enrollment.Status == "enrolled"
                        && cls.IsActive
                        && cls.CourseId == shiftCourseId
                        && cls.LecturerId == shift.ExaminerUserId.Value
                        && (!effectiveShiftSemesterId.HasValue
                            || cls.SemesterId == Guid.Empty
                            || cls.SemesterId == effectiveShiftSemesterId.Value)
                    select enrollment.StudentId)
                    .Distinct()
                    .CountAsync(cancellationToken);
            }
        }

        var (pendingHours, isOverdueSla) = isProctor
            ? ((double?)null, false)
            : OfficialExamOperationalStageHelper.ComputeShiftPendingSla(
                shift.Status,
                isGradesPublished,
                shift.EndTime,
                maxEnd,
                now);

        var summary = new ShiftOverviewSummaryDto(
            TotalTickets: tickets.Count,
            ScheduledCount: tickets.Count(t => t.Status == ExamTicketStatus.Scheduled),
            InProgressCount: tickets.Count(t => t.Status == ExamTicketStatus.InProgress),
            SubmittedCount: tickets.Count(t => t.Status == ExamTicketStatus.Submitted),
            AiGradedCount: tickets.Count(t => t.Status == ExamTicketStatus.AiGraded),
            AuditedCount: tickets.Count(t => t.Status == ExamTicketStatus.Audited),
            ViolationLockedCount: tickets.Count(OfficialExamTicketScoreHelper.IsViolationLocked),
            FinalizedCount: tickets.Count(t => t.IsLocked),
            PublishedCount: tickets.Count(t => t.Status == ExamTicketStatus.Published),
            AbsentCount: studentDtos.Count(s => s.IsAbsent),
            SuspendedCount: studentDtos.Count(s => s.IsSuspended),
            CanReassignStaff: !isCancelled && !isGradesPublished,
            CanMarkAbsent: isEnded && !isCancelled && !isGradesPublished && (tickets.Any(OfficialExamTicketScoreHelper.IsEligibleForAbsentMarking) || canSealExistingUnlockedAbsent),
            CanFinalizeGrading: isEnded && !isCancelled && !isGradesPublished && pending05AByTicket.Count == 0 && allTicketsReadyToFinalize && !shift.GradingFinalizedAt.HasValue,
            CanPublishGrades: isEnded && !isCancelled && !isGradesPublished && pending05AByTicket.Count == 0 && shift.GradingFinalizedAt.HasValue && allTicketsHaveCompleteScore && tickets.All(t => t.IsLocked),
            NoAnswerCount: isProctor ? 0 : studentDtos.Count(s => s.HasNoAnswers),
            HighestScore: highestScore,
            LowestScore: lowestScore,
            AverageScore: averageScore,
            ZeroScoreCount: zeroScoreCount,
            OverriddenCount: overriddenCount,
            Pending05AReconciliationCount: pending05AByTicket.Count);

        var auditLogDtos = recentAuditLogsRaw
            .Select(a =>
            {
                var redactPayload = isProctor && !ProctorVisibleAuditActions.Contains(a.Action);
                var safeDetail = redactPayload
                    ? null
                    : FormatAuditLogDetail(a.NewValues, a.OldValues);
                return new ShiftAuditLogItemDto(
                    a.Id,
                    a.Action,
                    a.EntityName,
                    a.EntityId,
                    a.ActorName,
                    a.ActorRole,
                    safeDetail,
                    redactPayload ? null : a.OldValues,
                    redactPayload ? null : a.NewValues,
                    a.CreatedAt);
            })
            .ToList();

        var attemptType = string.IsNullOrWhiteSpace(shift.Session?.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : shift.Session.ExamAttemptType;

        return Result<ShiftOverviewDto>.Success(new ShiftOverviewDto(
            ShiftId: shift.Id,
            SessionId: shift.SessionId,
            SessionTitle: shift.Session?.Title ?? string.Empty,
            CourseId: shift.Session?.CourseId ?? Guid.Empty,
            CourseCode: shift.Session?.Course?.Code ?? string.Empty,
            CourseName: shift.Session?.Course?.Name ?? string.Empty,
            SemesterId: shift.Session?.SemesterId,
            SemesterCode: shift.Session?.Semester?.Code,
            SemesterName: shift.Session?.Semester?.Name,
            ExamAttemptType: attemptType,
            ShiftName: shift.ShiftName,
            RoomLab: shift.RoomLab,
            MaxSeats: shift.MaxSeats,
            StartTime: shift.StartTime,
            EndTime: shift.EndTime,
            Status: shift.Status,
            IsExamPublished: shift.IsExamPublished,
            PublishedAt: shift.PublishedAt,
            IsGradesPublished: isGradesPublished,
            GradesPublishedAt: gradesPublishedAt,
            CertificateHash: isProctor ? null : shift.CertificateHash,
            ProctorUserId: shift.ProctorUserId,
            ProctorName: shift.ProctorUser?.FullName,
            ProctorEmail: shift.ProctorUser?.Email,
            ExaminerUserId: shift.ExaminerUserId,
            ExaminerName: shift.ExaminerUser?.FullName,
            ExaminerEmail: shift.ExaminerUser?.Email,
            ExamOfficerName: examOfficerName,
            Summary: summary,
            Students: studentDtos,
            RecentAuditLogs: auditLogDtos,
            GradingFinalizedAt: shift.GradingFinalizedAt,
            ExaminerTeachingOverlapCount: examinerTeachingOverlapCount,
            PendingHours: pendingHours,
            IsOverdueSla: isOverdueSla));
    }

    private static string? FormatAuditLogDetail(string? newValues, string? oldValues)
    {
        var raw = !string.IsNullOrWhiteSpace(newValues) ? newValues.Trim() : oldValues?.Trim();
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        if (string.Equals(raw, "status=SCHEDULED", StringComparison.OrdinalIgnoreCase))
        {
            return "Hạ vé chưa vào Kiosk về trạng thái Chưa vào thi";
        }

        if (!raw.StartsWith('{'))
        {
            return raw;
        }

        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(raw);
            var root = doc.RootElement;
            if (root.ValueKind != System.Text.Json.JsonValueKind.Object)
            {
                return raw;
            }

            var parts = new List<string>();
            if (root.TryGetProperty("studentCode", out var codeEl) && codeEl.ValueKind == System.Text.Json.JsonValueKind.String && !string.IsNullOrWhiteSpace(codeEl.GetString()))
            {
                parts.Add($"SV {codeEl.GetString()}");
            }
            if (root.TryGetProperty("proctorName", out var proctorEl) && proctorEl.ValueKind == System.Text.Json.JsonValueKind.String && !string.IsNullOrWhiteSpace(proctorEl.GetString()))
            {
                parts.Add($"Giám thị: {proctorEl.GetString()}");
            }
            if (root.TryGetProperty("examinerName", out var examinerEl) && examinerEl.ValueKind == System.Text.Json.JsonValueKind.String && !string.IsNullOrWhiteSpace(examinerEl.GetString()))
            {
                parts.Add($"Giám khảo: {examinerEl.GetString()}");
            }
            if (root.TryGetProperty("markedCount", out var markedEl) && markedEl.TryGetInt32(out var markedCount))
            {
                parts.Add($"Chốt vắng {markedCount} thí sinh");
            }
            if (root.TryGetProperty("finalizedCount", out var finalizedEl) && finalizedEl.TryGetInt32(out var finalizedCount))
            {
                parts.Add($"Chốt điểm {finalizedCount} bài");
            }
            if (root.TryGetProperty("autoSubmittedCount", out var autoSubEl) && autoSubEl.TryGetInt32(out var autoSubmittedCount))
            {
                parts.Add($"Tự nộp {autoSubmittedCount} bài");
            }
            if (root.TryGetProperty("demotedToScheduledCount", out var demotedEl) && demotedEl.TryGetInt32(out var demotedCount) && demotedCount > 0)
            {
                parts.Add($"Hạ chưa vào thi {demotedCount} vé");
            }
            if (root.TryGetProperty("newStatus", out var statusEl) && statusEl.ValueKind == System.Text.Json.JsonValueKind.String && !string.IsNullOrWhiteSpace(statusEl.GetString()))
            {
                parts.Add($"Trạng thái mới: {statusEl.GetString()}");
            }
            if (root.TryGetProperty("reason", out var reasonEl) && reasonEl.ValueKind == System.Text.Json.JsonValueKind.String && !string.IsNullOrWhiteSpace(reasonEl.GetString()))
            {
                parts.Add($"Lý do: {reasonEl.GetString()}");
            }

            return parts.Count > 0 ? string.Join(" · ", parts) : raw;
        }
        catch (System.Text.Json.JsonException)
        {
            return raw;
        }
    }
}
