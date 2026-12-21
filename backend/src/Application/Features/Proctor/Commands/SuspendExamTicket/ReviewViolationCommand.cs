using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;

public static class DisciplineReview
{
    public const string Entity = "exam_anti_cheat_logs";
    public const string Requested = "SUSPENSION_REQUESTED";
    public const string Dismissed = "SUSPENSION_DISMISSED";
    public const string Granted = "SUSPENSION_GRANTED";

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

    internal static void Record(IApplicationDbContext db, Guid logId, Guid actor, string action, string? reason, DateTime at) =>
        db.AuditLogs.Add(new AuditLog
        {
            UserId = actor, EntityName = Entity, EntityId = logId, Action = action, NewValues = reason, CreatedAt = at
        });
}

public sealed record ReviewViolationCommand(Guid ActorId, Guid LogId, bool Suspend, string Reason) : IRequest<Result<object>>;

public sealed class ReviewViolationCommandHandler(IApplicationDbContext db, ISender sender)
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
            var result = await sender.Send(new SuspendExamTicketCommand(request.ActorId, ticketId, reason,
                ReviewLogId: request.LogId), ct);
            return result.IsSuccess ? Result<object>.Success(request.LogId) : Result<object>.Failure(result.Error);
        }

        return await db.ExecuteTicketDecisionAsync(ticketId, async token =>
        {
            if (!await DisciplineReview.Pending(db).AnyAsync(l => l.Id == request.LogId && l.TicketId == ticketId, token))
                return Result<object>.Failure("INCIDENT_NOT_OPEN");

            DisciplineReview.Record(db, request.LogId, request.ActorId, DisciplineReview.Dismissed, reason, DateTime.UtcNow);
            await db.SaveChangesAsync(token);
            return Result<object>.Success(request.LogId);
        }, ct);
    }
}
