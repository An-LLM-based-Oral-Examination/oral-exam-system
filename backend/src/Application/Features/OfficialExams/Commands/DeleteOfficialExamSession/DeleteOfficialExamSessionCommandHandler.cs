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
        // và Import/Allocate (official-session-candidates + official_exam_sessions FOR UPDATE) trong cùng 1 transaction.
        return await context.ExecuteCourseSemesterHandoverLockAsync(
            sessionMeta.CourseId,
            sessionMeta.SemesterId,
            handoverCt => context.ExecuteOfficialSessionCandidatesAsync(
                request.SessionId,
                ct => HandleLockedAsync(request, ct),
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

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: Chỉ có thể xóa đợt thi đang ở trạng thái Đã lên lịch.");
        }

        var sessionShifts = await context.RealExamSessionShifts
            .Where(sh => sh.SessionId == session.Id)
            .ToListAsync(cancellationToken);

        if (sessionShifts.Any(sh =>
                sh.IsExamPublished
                || (!string.Equals(sh.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(sh.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có ca thi đã xuất bản đề hoặc đã mở thi, không thể xóa.");
        }

        var sessionShiftIds = sessionShifts.Select(sh => sh.Id).ToList();

        if (sessionShiftIds.Count > 0
            && await context.StudentExamTickets.AsNoTracking().AnyAsync(t => sessionShiftIds.Contains(t.ShiftId), cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có vé thi được cấp, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                sub => context.StudentExamTickets.Any(t => t.Id == sub.TicketId && sessionShiftIds.Contains(t.ShiftId)),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có dữ liệu bài nộp, không thể xóa.");
        }

        if (sessionShiftIds.Count > 0
            && await context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(
                log => sessionShiftIds.Contains(log.ShiftId)
                    || context.StudentExamTickets.Any(t => t.Id == log.TicketId && sessionShiftIds.Contains(t.ShiftId)),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có nhật ký giám sát an ninh, không thể xóa.");
        }

        if (await context.AppealRequests.AsNoTracking().AnyAsync(
                a => a.SessionId == session.Id
                    || (sessionShiftIds.Count > 0
                        && context.StudentExamTickets.Any(t => t.Id == a.TicketId && sessionShiftIds.Contains(t.ShiftId))),
                cancellationToken))
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có đơn phúc khảo liên quan, không thể xóa.");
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

        var unallocatedCandidates = await context.OfficialExamCandidates
            .Where(c => c.SessionId == session.Id)
            .ToListAsync(cancellationToken);

        if (unallocatedCandidates.Count > 0 && !request.ClearUnallocatedCandidates)
        {
            return Result.Failure("CONFLICT: Kỳ thi đã có danh sách thí sinh dự thi, không thể xóa.");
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
            clearedCandidateCount,
            deletedCancelledShiftCount,
            deletedDraftShiftCount
        });

        var revokedSessionSets = await context.OfficialExamSessionSets
            .Where(ss => ss.SessionId == session.Id && ss.RevokedAt != null)
            .ToListAsync(cancellationToken);
        if (revokedSessionSets.Count > 0)
        {
            context.OfficialExamSessionSets.RemoveRange(revokedSessionSets);
        }

        context.OfficialExamSessions.Remove(session);
        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_SESSION_DELETED",
            EntityName = nameof(OfficialExamSession),
            EntityId = session.Id,
            OldValues = oldValues,
            CreatedAt = DateTime.UtcNow
        });

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
