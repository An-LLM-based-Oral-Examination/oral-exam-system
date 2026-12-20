using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.DeadLetterQueue.Commands.ResolveDlqTask;

public class ResolveDlqTaskCommandHandler : IRequestHandler<ResolveDlqTaskCommand, Result<Unit>>
{
    private const int MinResolutionNotesLength = 5;
    private readonly IApplicationDbContext _context;

    public ResolveDlqTaskCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<Unit>> Handle(ResolveDlqTaskCommand request, CancellationToken cancellationToken)
    {
        var actor = await DlqAuthorization.ActorAsync(_context, request.ResolvedByUserId, request.ActorRole, true, cancellationToken);
        if (actor is null) return Result<Unit>.Failure(DlqAuthorization.Forbidden);

        var dlqItem = await _context.DeadLetterQueues
            .FirstOrDefaultAsync(q => q.Id == request.Id, cancellationToken);

        if (dlqItem == null)
        {
            return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy tác vụ xử lý lại tương ứng.");
        }

        if (!await DlqAuthorization.CanAccessAsync(_context, actor, dlqItem, cancellationToken))
            return Result<Unit>.Failure(DlqAuthorization.Forbidden);

        if (string.Equals(dlqItem.Status, "resolved", StringComparison.OrdinalIgnoreCase))
        {
            return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại này đã được giải quyết trước đó.");
        }

        var trimmedNotes = request.ResolutionNotes?.Trim() ?? string.Empty;
        if (trimmedNotes.Length < MinResolutionNotesLength)
        {
            return Result<Unit>.Failure($"VALIDATION: Ghi chú xử lý bắt buộc có tối thiểu {MinResolutionNotesLength} ký tự.");
        }

        var now = DateTime.UtcNow;
        var previousStatus = dlqItem.Status;
        dlqItem.Status = "resolved";
        dlqItem.ResolvedAt = now;
        dlqItem.NextRetryAt = null;
        dlqItem.LastAttemptAt = now;
        dlqItem.ResolutionNotes = trimmedNotes;
        if (request.ResolvedByUserId.HasValue)
        {
            dlqItem.ResolvedByUserId = request.ResolvedByUserId.Value;
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor.Id,
            Action = "DLQ_TASK_RESOLVED",
            EntityName = "dead_letter_queues",
            EntityId = dlqItem.Id,
            OldValues = $"status={previousStatus}",
            NewValues = JsonSerializer.Serialize(new
            {
                dlqId = dlqItem.Id,
                taskType = dlqItem.TaskType,
                flowType = dlqItem.FlowType,
                status = dlqItem.Status,
                resolutionNotes = trimmedNotes
            }),
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);
        return Result<Unit>.Success(Unit.Value);
    }
}
