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

        if (string.Equals(dlqItem.TaskType, "OfficialExamGrading", StringComparison.OrdinalIgnoreCase))
        {
            var submissionId = TryExtractGuidField(dlqItem.PayloadJson, "submissionId", "SubmissionId");
            if (!submissionId.HasValue || submissionId.Value == Guid.Empty)
            {
                var jobId = TryExtractGuidField(dlqItem.PayloadJson, "jobId", "JobId")
                    ?? dlqItem.CorrelationId;
                if (jobId.HasValue && jobId.Value != Guid.Empty)
                {
                    submissionId = await _context.GradingJobs
                        .AsNoTracking()
                        .Where(j => j.Id == jobId.Value)
                        .Select(j => (Guid?)j.SubmissionId)
                        .FirstOrDefaultAsync(cancellationToken);
                }
            }

            if (submissionId.HasValue && submissionId.Value != Guid.Empty)
            {
                var ticketId = await _context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(s => s.Id == submissionId.Value)
                    .Select(s => (Guid?)s.TicketId)
                    .FirstOrDefaultAsync(cancellationToken);

                if (ticketId.HasValue && ticketId.Value != Guid.Empty)
                {
                    return await _context.ExecuteTicketDecisionAsync(
                        ticketId.Value,
                        ct => ResolveOfficialExamTaskLockedAsync(request, actor.Id, submissionId.Value, trimmedNotes, ct),
                        cancellationToken);
                }
            }
        }

        return await FinalizeDlqResolutionAsync(dlqItem, actor.Id, request.ResolvedByUserId, trimmedNotes, now, cancellationToken);
    }

    private async Task<Result<Unit>> ResolveOfficialExamTaskLockedAsync(
        ResolveDlqTaskCommand request,
        Guid actorUserId,
        Guid submissionId,
        string trimmedNotes,
        CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var trackedDlq = await _context.DeadLetterQueues
            .FirstOrDefaultAsync(q => q.Id == request.Id, ct);
        if (trackedDlq == null)
        {
            return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy tác vụ xử lý lại tương ứng.");
        }

        if (string.Equals(trackedDlq.Status, "resolved", StringComparison.OrdinalIgnoreCase))
        {
            return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại này đã được giải quyết trước đó.");
        }

        var submission = await _context.ExamQuestionSubmissions
            .Include(s => s.Ticket)
                .ThenInclude(t => t!.LecturerAudit)
            .Include(s => s.GradingJob)
            .FirstOrDefaultAsync(s => s.Id == submissionId, ct);

        var isTicketSealed = submission?.Ticket?.IsLocked == true
            || submission?.Ticket?.LecturerAudit?.IsLocked == true
            || submission?.Ticket?.GradesPublishedAt.HasValue == true
            || string.Equals(submission?.Ticket?.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase);

        if (!isTicketSealed
            && submission is not null
            && string.Equals(submission.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase))
        {
            var hasSubmissionScore = submission.FinalScore.HasValue || submission.AiScore.HasValue;
            if (!hasSubmissionScore)
            {
                return Result<Unit>.Failure(
                    "CONFLICT: Bài nộp thi thật này vẫn đang ở trạng thái lỗi chấm và chưa có điểm. Vui lòng bấm \"Chấm lại\" hoặc đề nghị Giám khảo chấm điểm thủ công trên màn Hậu kiểm trước khi đóng tác vụ.");
            }

            submission.GradingStatus = submission.FinalScore.HasValue ? "audited" : "ai_graded";
            if (submission.GradingJob is not null
                && !string.Equals(submission.GradingJob.Status, "completed", StringComparison.OrdinalIgnoreCase))
            {
                submission.GradingJob.Status = "completed";
                submission.GradingJob.CompletedAt = now;
                submission.GradingJob.LockedUntil = null;
                submission.GradingJob.UpdatedAt = now;
            }

            if (submission.Ticket is not null
                && string.Equals(submission.Ticket.Status, ExamTicketStatus.Submitted, StringComparison.OrdinalIgnoreCase))
            {
                var hasUnfinishedSiblings = await _context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(s => s.TicketId == submission.TicketId && s.Id != submission.Id)
                    .AnyAsync(s => s.GradingStatus != "ai_graded" && s.GradingStatus != "audited", ct);

                var hasActiveSiblingJobs = await _context.GradingJobs
                    .AsNoTracking()
                    .Where(j => j.Submission != null
                        && j.Submission.TicketId == submission.TicketId
                        && j.SubmissionId != submission.Id)
                    .AnyAsync(j => j.Status == "pending" || j.Status == "processing" || j.Status == "failed", ct);

                if (!hasUnfinishedSiblings && !hasActiveSiblingJobs)
                {
                    submission.Ticket.Status = submission.Ticket.LecturerAudit is not null
                        ? ExamTicketStatus.Audited
                        : ExamTicketStatus.AiGraded;
                }
            }
        }

        return await FinalizeDlqResolutionAsync(trackedDlq, actorUserId, request.ResolvedByUserId, trimmedNotes, now, ct);
    }

    private async Task<Result<Unit>> FinalizeDlqResolutionAsync(
        Domain.Entities.DeadLetterQueue dlqItem,
        Guid actorUserId,
        Guid? resolvedByUserId,
        string trimmedNotes,
        DateTime now,
        CancellationToken cancellationToken)
    {
        var previousStatus = dlqItem.Status;
        dlqItem.Status = "resolved";
        dlqItem.ResolvedAt = now;
        dlqItem.NextRetryAt = null;
        dlqItem.LastAttemptAt = now;
        dlqItem.ResolutionNotes = trimmedNotes;
        if (resolvedByUserId.HasValue)
        {
            dlqItem.ResolvedByUserId = resolvedByUserId.Value;
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actorUserId,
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

    private static Guid? TryExtractGuidField(string? payloadJson, params string[] fieldNames)
    {
        if (string.IsNullOrWhiteSpace(payloadJson))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(payloadJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                foreach (var fieldName in fieldNames)
                {
                    if (string.Equals(prop.Name, fieldName, StringComparison.OrdinalIgnoreCase)
                        && prop.Value.ValueKind == JsonValueKind.String
                        && Guid.TryParse(prop.Value.GetString(), out var parsed))
                    {
                        return parsed;
                    }
                }
            }
        }
        catch (JsonException)
        {
            // Bỏ qua payload JSON không chuẩn.
        }

        return null;
    }
}
