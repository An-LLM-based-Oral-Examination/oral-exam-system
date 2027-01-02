using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;

public static class DisciplineReview
{
    public const string Entity = "exam_anti_cheat_logs";
    public const string Requested = "SUSPENSION_REQUESTED";
    public const string Dismissed = "SUSPENSION_DISMISSED";
    public const string Granted = "SUSPENSION_GRANTED";

    // EO-02: use the same cutoff for the inbox, proposal and final decision.
    // LOCKED without the one-way grade lock is a temporary kiosk lock.
    internal static IQueryable<StudentExamTicket> EligibleTickets(IApplicationDbContext db, DateTime now) =>
        db.StudentExamTickets.AsNoTracking().Where(t =>
            t.Shift.Status == ExamShiftWindow.InProgress && t.Shift.IsExamPublished
            && t.Shift.StartTime <= now && now < t.Shift.EndTime && t.Shift.GradingFinalizedAt == null
            && (t.Status == ExamTicketStatus.InProgress || t.Status == ExamTicketStatus.Locked)
            && t.CheckedInAt != default && t.SubmittedAt == null && !t.IsLocked && t.GradesPublishedAt == null
            && (t.LecturerAudit == null || (!t.LecturerAudit.IsLocked &&
                (t.LecturerAudit.OverrideReason == null ||
                    (!t.LecturerAudit.OverrideReason.ToUpper().StartsWith("[SUSPENDED") &&
                     !t.LecturerAudit.OverrideReason.ToUpper().StartsWith("[ABSENT]"))))));

    public static IQueryable<AuditLog> Requests(IApplicationDbContext db) =>
        db.AuditLogs.AsNoTracking().Where(a => a.EntityName == Entity && a.Action == Requested);

    public static IQueryable<ExamAntiCheatLog> Pending(IApplicationDbContext db)
    {
        var requests = Requests(db);
        return db.ExamAntiCheatLogs.AsNoTracking().Where(l =>
            requests.Any(a => a.EntityId == l.Id) &&
            !db.AuditLogs.Any(a => a.EntityName == Entity && a.EntityId == l.Id &&
                (a.Action == Granted || a.Action == Dismissed)));
    }

    internal static IQueryable<ExamAntiCheatLog> Actionable(IApplicationDbContext db, DateTime now) =>
        from log in Pending(db)
        join ticket in EligibleTickets(db, now) on log.TicketId equals ticket.Id
        select log;

    internal static void Record(IApplicationDbContext db, Guid logId, Guid actor, string action, string? reason, DateTime at) =>
        db.AuditLogs.Add(new AuditLog
        {
            UserId = actor, EntityName = Entity, EntityId = logId, Action = action, NewValues = reason, CreatedAt = at
        });
}

public sealed record ReviewViolationCommand(Guid ActorId, Guid LogId, bool Suspend, string Reason) : IRequest<Result<object>>;

public sealed class ReviewViolationCommandHandler(IApplicationDbContext db, ISender sender, TimeProvider? clock = null)
    : IRequestHandler<ReviewViolationCommand, Result<object>>
{
    public async Task<Result<object>> Handle(ReviewViolationCommand request, CancellationToken ct)
    {
        if (!await ProctorAuthorization.CanSuspendAsync(db, request.ActorId, ct))
            return Result<object>.Failure("FORBIDDEN");

        var ticketId = await DisciplineReview.Pending(db).Where(l => l.Id == request.LogId)
            .Select(l => l.TicketId).SingleOrDefaultAsync(ct);
        if (ticketId == Guid.Empty) return Result<object>.Failure("INCIDENT_NOT_OPEN");

        var reason = request.Reason?.Trim() ?? string.Empty;
        if (request.Suspend)
        {
            if (reason.Length > 500)
                return Result<object>.Failure("VALIDATION: Ghi chú bổ sung không được vượt quá 500 ký tự.");
            var result = await sender.Send(new SuspendExamTicketCommand(request.ActorId, ticketId, reason,
                ReviewLogId: request.LogId), ct);
            return result.IsSuccess ? Result<object>.Success(request.LogId) : Result<object>.Failure(result.Error);
        }

        if (reason.Length is < 10 or > 500)
            return Result<object>.Failure("VALIDATION: Lý do không đình chỉ phải từ 10 đến 500 ký tự.");

        return await db.ExecuteTicketDecisionAsync(ticketId, async token =>
        {
            var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
            if (!await DisciplineReview.EligibleTickets(db, now).AnyAsync(t => t.Id == ticketId, token)
                || !await DisciplineReview.Pending(db).AnyAsync(l => l.Id == request.LogId && l.TicketId == ticketId, token))
                return Result<object>.Failure("INCIDENT_NOT_OPEN");

            DisciplineReview.Record(db, request.LogId, request.ActorId, DisciplineReview.Dismissed, reason, now);
            await db.SaveChangesAsync(token);
            return Result<object>.Success(request.LogId);
        }, ct);
    }
}
