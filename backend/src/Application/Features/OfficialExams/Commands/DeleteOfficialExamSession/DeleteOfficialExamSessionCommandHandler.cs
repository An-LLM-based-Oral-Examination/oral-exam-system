using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;

public sealed class DeleteOfficialExamSessionCommandHandler(IApplicationDbContext context)
    : IRequestHandler<DeleteOfficialExamSessionCommand, Result>
{
    public async Task<Result> Handle(DeleteOfficialExamSessionCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var sessionMeta = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == request.SessionId)
            .Select(s => new { s.CourseId, s.SemesterId })
            .FirstOrDefaultAsync(cancellationToken);
        if (sessionMeta is null)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        // Tuần tự hóa tuyệt đối với HandOver/Revoke (course-semester-handover) + Assign (course-blueprint)
        // và Import/Allocate (official-session-candidates + official_exam_sessions FOR UPDATE + session-alloc) trong cùng 1 transaction.
        return await context.ExecuteCourseSemesterHandoverLockAsync(
            sessionMeta.CourseId,
            sessionMeta.SemesterId,
            handoverCt => context.ExecuteOfficialSessionCandidatesAsync(
                request.SessionId,
                candCt => request.ForceCleanDraftSession
                    ? context.ExecuteOfficialSessionAllocationAsync(
                        request.SessionId,
                        allocCt => HandleLockedAsync(request, allocCt),
                        candCt)
                    : HandleLockedAsync(request, candCt),
                handoverCt),
            cancellationToken);
    }

    private async Task<Result> HandleLockedAsync(
        DeleteOfficialExamSessionCommand request,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Chỉ có thể xóa đợt thi đang ở trạng thái Đã lên lịch.");
        }

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: Chỉ có thể xóa đợt thi đang ở trạng thái Đã lên lịch.");
        }

        var semesterOpenError = await Common.OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            session.SemesterId,
            session.CourseId,
            cancellationToken);
        if (semesterOpenError is not null)
        {
            return Result.Failure(semesterOpenError);
        }

        var sessionShifts = await context.RealExamSessionShifts
            .Where(sh => sh.SessionId == session.Id)
            .OrderBy(sh => sh.Id)
            .ToListAsync(cancellationToken);

        if (sessionShifts.Any(sh =>
                sh.IsExamPublished
                || sh.PublishedAt.HasValue
                || (!string.Equals(sh.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(sh.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có ca thi đã xuất bản đề hoặc đã mở thi, không thể xóa.");
        }

        var sessionShiftIds = sessionShifts.Select(sh => sh.Id).ToList();
        var sessionTicketsQuery = context.StudentExamTickets.Where(t => sessionShiftIds.Contains(t.ShiftId));

        if (sessionShiftIds.Count > 0
            && await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                sub => sessionTicketsQuery.Any(t => t.Id == sub.TicketId),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có dữ liệu bài nộp, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(
                log => sessionShiftIds.Contains(log.ShiftId)
                    || sessionTicketsQuery.Any(t => t.Id == log.TicketId),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có nhật ký giám sát an ninh, không thể xóa.");
        }

        if (await context.AppealRequests.AsNoTracking().AnyAsync(
                a => a.SessionId == session.Id
                    || (sessionShiftIds.Count > 0
                        && sessionTicketsQuery.Any(t => t.Id == a.TicketId)),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có đơn phúc khảo liên quan, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await context.ExamRecoveryIncidents.AsNoTracking().AnyAsync(
                incident => sessionTicketsQuery.Any(t => t.Id == incident.TicketId),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có sự cố phục hồi phòng thi, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await ShiftMutationGuard.HasProtectedTicketActivityAsync(context, sessionTicketsQuery, cancellationToken))
        {
            return Result.Failure(
                "CONFLICT: Kỳ thi đã có thí sinh điểm danh, gắn thiết bị hoặc phát sinh bằng chứng thi trên vé, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await ShiftMutationGuard.HasMakeupAuditHistoryAsync(context, sessionTicketsQuery, cancellationToken))
        {
            return Result.Failure(ShiftMutationGuard.MakeupAuditDeleteBlockedError);
        }

        if (!request.ForceCleanDraftSession)
        {
            if (sessionShiftIds.Count > 0
                && await sessionTicketsQuery.AsNoTracking().AnyAsync(cancellationToken))
            {
                return Result.Failure("CONFLICT: Kỳ thi đã có vé thi được cấp, không thể xóa.");
            }

            if (await context.ExamAuthoringAssignments.AsNoTracking().AnyAsync(a => a.SessionId == session.Id, cancellationToken))
            {
                return Result.Failure("CONFLICT: Kỳ thi đã có phân công soạn đề, không thể xóa.");
            }

            if (await context.OfficialExamSessionSets.AsNoTracking().AnyAsync(
                    ss => ss.SessionId == session.Id && ss.RevokedAt == null,
                    cancellationToken))
            {
                return Result.Failure("CONFLICT: Kỳ thi đang có bộ đề đã bàn giao, không thể xóa.");
            }
        }

        var unallocatedCandidates = await context.OfficialExamCandidates
            .Where(c => c.SessionId == session.Id)
            .ToListAsync(cancellationToken);

        if (unallocatedCandidates.Count > 0 && !request.ClearUnallocatedCandidates && !request.ForceCleanDraftSession)
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có danh sách thí sinh dự thi, không thể xóa.");
        }

        var nowUtc = DateTime.UtcNow;
        var deletedTicketCount = 0;
        var revokedActiveSessionSetCount = 0;
        var deletedAssignmentCount = 0;

        if (request.ForceCleanDraftSession)
        {
            var draftTickets = sessionShiftIds.Count == 0
                ? []
                : await sessionTicketsQuery.ToListAsync(cancellationToken);
            deletedTicketCount = draftTickets.Count;
            if (draftTickets.Count > 0)
            {
                context.StudentExamTickets.RemoveRange(draftTickets);
            }

            var allSessionSets = await context.OfficialExamSessionSets
                .Include(ss => ss.ExamSet)
                .Where(ss => ss.SessionId == session.Id)
                .ToListAsync(cancellationToken);

            var activeSessionSets = allSessionSets.Where(ss => ss.RevokedAt == null).ToList();
            revokedActiveSessionSetCount = activeSessionSets.Count;

            if (activeSessionSets.Count > 0)
            {
                var activeExamSetIds = activeSessionSets.Select(ss => ss.ExamSetId).Distinct().ToList();
                var heldByOtherActiveSessions = (await context.OfficialExamSessionSets
                    .AsNoTracking()
                    .Where(ss => ss.SessionId != session.Id
                        && ss.RevokedAt == null
                        && activeExamSetIds.Contains(ss.ExamSetId))
                    .Select(ss => ss.ExamSetId)
                    .Distinct()
                    .ToListAsync(cancellationToken))
                    .ToHashSet();

                foreach (var activeSet in activeSessionSets)
                {
                    var revokeTimestamp = nowUtc < activeSet.HandedOverAt ? activeSet.HandedOverAt : nowUtc;
                    activeSet.RevokedAt = revokeTimestamp;
                    activeSet.RevokedBy = request.ActorUserId;
                    activeSet.RevokeReason = "Thu hồi tự động khi xóa đợt thi nháp chưa mở (forceCleanDraftSession).";

                    if (activeSet.ExamSet is not null
                        && !heldByOtherActiveSessions.Contains(activeSet.ExamSetId)
                        && string.Equals(activeSet.ExamSet.Status, ExamSetStatus.HandedOver, StringComparison.OrdinalIgnoreCase))
                    {
                        activeSet.ExamSet.Status = ExamSetStatus.Official;
                    }

                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = request.ActorUserId,
                        Action = "EXAM_SET_REVOKED",
                        EntityName = "ExamSet",
                        EntityId = activeSet.ExamSetId,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            Action = "REVOKED",
                            Notes = activeSet.RevokeReason,
                            SessionSetId = activeSet.Id,
                            activeSet.SessionId,
                            activeSet.ExamSetId,
                            SetCode = activeSet.ExamSet?.SetCode,
                            RevokedAt = revokeTimestamp
                        }),
                        CreatedAt = revokeTimestamp
                    });
                }
            }

            if (allSessionSets.Count > 0)
            {
                context.OfficialExamSessionSets.RemoveRange(allSessionSets);
            }

            session.HandedOverAt = null;
            session.HandedOverBy = null;

            var draftAssignments = await context.ExamAuthoringAssignments
                .Where(a => a.SessionId == session.Id)
                .ToListAsync(cancellationToken);
            deletedAssignmentCount = draftAssignments.Count;

            if (draftAssignments.Count > 0)
            {
                var assignmentIds = draftAssignments.Select(a => a.Id).ToList();
                var linkedSets = await context.ExamSets
                    .Where(e => e.AssignmentId.HasValue && assignmentIds.Contains(e.AssignmentId.Value))
                    .ToListAsync(cancellationToken);
                foreach (var linkedSet in linkedSets)
                {
                    linkedSet.AssignmentId = null;
                }

                context.ExamAuthoringAssignments.RemoveRange(draftAssignments);
            }
        }
        else
        {
            var revokedSessionSets = await context.OfficialExamSessionSets
                .Where(ss => ss.SessionId == session.Id && ss.RevokedAt != null)
                .ToListAsync(cancellationToken);
            if (revokedSessionSets.Count > 0)
            {
                context.OfficialExamSessionSets.RemoveRange(revokedSessionSets);
            }
        }

        var clearedCandidateCount = unallocatedCandidates.Count;
        if (clearedCandidateCount > 0)
        {
            context.OfficialExamCandidates.RemoveRange(unallocatedCandidates);
        }

        var deletedCancelledShiftCount = sessionShifts.Count(sh =>
            string.Equals(sh.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase));
        var deletedDraftShiftCount = sessionShifts.Count - deletedCancelledShiftCount;
        if (sessionShifts.Count > 0)
        {
            context.RealExamSessionShifts.RemoveRange(sessionShifts);
        }

        var oldValues = JsonSerializer.Serialize(new
        {
            session.Id,
            session.CourseId,
            session.SemesterId,
            session.ExamAttemptType,
            session.Title,
            session.ExamDate,
            session.Status,
            session.RequiredSetCount,
            session.PreparationRequestedAt,
            forceCleanDraftSession = request.ForceCleanDraftSession,
            deletedTicketCount,
            revokedActiveSessionSetCount,
            deletedAssignmentCount,
            clearedCandidateCount,
            deletedCancelledShiftCount,
            deletedDraftShiftCount
        });

        context.OfficialExamSessions.Remove(session);
        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_SESSION_DELETED",
            EntityName = nameof(OfficialExamSession),
            EntityId = session.Id,
            OldValues = oldValues,
            CreatedAt = nowUtc
        });

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
