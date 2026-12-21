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
using OralExamination.Application.Features.DeadLetterQueue.DTOs;

namespace OralExamination.Application.Features.DeadLetterQueue.Queries.GetDlqTasks;

public class GetDlqTasksQueryHandler : IRequestHandler<GetDlqTasksQuery, Result<List<DeadLetterQueueDto>>>
{
    private readonly IApplicationDbContext _context;

    public GetDlqTasksQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<List<DeadLetterQueueDto>>> Handle(GetDlqTasksQuery request, CancellationToken cancellationToken)
    {
        var actor = await DlqAuthorization.ActorAsync(_context, request.ActorUserId, null, false, cancellationToken);
        if (actor is null) return Result<List<DeadLetterQueueDto>>.Failure(DlqAuthorization.Forbidden);
        if ((!string.IsNullOrWhiteSpace(request.FlowType) && !DlqAuthorization.CanManageFlow(actor.Role, request.FlowType))
            || (request.FlowTypes is not null && request.FlowTypes.Any(f => !DlqAuthorization.CanManageFlow(actor.Role, f))))
            return Result<List<DeadLetterQueueDto>>.Failure(DlqAuthorization.Forbidden);

        var query = _context.DeadLetterQueues
            .AsNoTracking()
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var normalizedStatus = request.Status.Trim().ToLowerInvariant();
            query = query.Where(q => q.Status.ToLower() == normalizedStatus);
        }

        if (!string.IsNullOrWhiteSpace(request.FlowType))
        {
            var normalizedFlowType = request.FlowType.Trim().ToUpperInvariant();
            query = query.Where(q =>
                (q.TaskType == "PracticeGrading" ? "PRACTICE" :
                 q.TaskType == "MockExamGrading" ? "MOCK_EXAM" :
                 q.TaskType == "OfficialExamGrading" ? "OFFICIAL_EXAM" :
                 q.TaskType == "InClassGrading" ? "IN_CLASS_EXAM" :
                 q.FlowType) == normalizedFlowType);
        }

        if (request.FlowTypes != null && request.FlowTypes.Count > 0)
        {
            query = query.Where(q => request.FlowTypes.Contains(
                q.TaskType == "PracticeGrading" ? "PRACTICE" :
                q.TaskType == "MockExamGrading" ? "MOCK_EXAM" :
                q.TaskType == "OfficialExamGrading" ? "OFFICIAL_EXAM" :
                q.TaskType == "InClassGrading" ? "IN_CLASS_EXAM" :
                q.FlowType));
        }

        if (!string.IsNullOrWhiteSpace(request.ManagedByRole))
        {
            if (request.ManagedByRole == "admin")
            {
                query = query.Where(q =>
                    q.TaskType == "PracticeGrading" ||
                    q.TaskType == "MockExamGrading" ||
                    q.TaskType == "InClassGrading" ||
                    (q.TaskType != "OfficialExamGrading" &&
                     (q.ManagedByRole == "admin" || q.FlowType == "IN_CLASS_EXAM")));
            }
            else if (request.ManagedByRole == "examination_officer")
            {
                query = query.Where(q =>
                    q.TaskType == "OfficialExamGrading" ||
                    (q.TaskType != "PracticeGrading" &&
                     q.TaskType != "MockExamGrading" &&
                     q.TaskType != "InClassGrading" &&
                     q.ManagedByRole == "examination_officer"));
            }
            else
            {
                query = query.Where(q => q.ManagedByRole == request.ManagedByRole);
            }
        }

        var candidates = await query.OrderByDescending(q => q.CreatedAt).ToListAsync(cancellationToken);
        var accessible = new List<Domain.Entities.DeadLetterQueue>();
        foreach (var q in candidates)
        {
            if (await DlqAuthorization.CanAccessAsync(_context, actor, q, cancellationToken))
            {
                accessible.Add(q);
            }
        }

        var officialSubmissionIds = new HashSet<Guid>();
        var parsedSubmissionByDlqId = new Dictionary<Guid, Guid>();
        var fallbackJobIds = new HashSet<Guid>();
        var fallbackJobByDlqId = new Dictionary<Guid, Guid>();
        foreach (var q in accessible)
        {
            if (!string.Equals(q.TaskType, "OfficialExamGrading", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var subId = TryExtractGuidField(q.PayloadJson, "submissionId", "SubmissionId");
            if (subId.HasValue && subId.Value != Guid.Empty)
            {
                officialSubmissionIds.Add(subId.Value);
                parsedSubmissionByDlqId[q.Id] = subId.Value;
            }
            else
            {
                var jobId = TryExtractGuidField(q.PayloadJson, "jobId", "JobId") ?? q.CorrelationId;
                if (jobId.HasValue && jobId.Value != Guid.Empty)
                {
                    fallbackJobIds.Add(jobId.Value);
                    fallbackJobByDlqId[q.Id] = jobId.Value;
                }
            }
        }

        if (fallbackJobIds.Count > 0)
        {
            var submissionByJobId = await _context.GradingJobs
                .AsNoTracking()
                .Where(j => fallbackJobIds.Contains(j.Id))
                .Select(j => new { j.Id, j.SubmissionId })
                .ToDictionaryAsync(x => x.Id, x => x.SubmissionId, cancellationToken);

            foreach (var (dlqId, jobId) in fallbackJobByDlqId)
            {
                if (submissionByJobId.TryGetValue(jobId, out var resolvedSubId) && resolvedSubId != Guid.Empty)
                {
                    officialSubmissionIds.Add(resolvedSubId);
                    parsedSubmissionByDlqId[dlqId] = resolvedSubId;
                }
            }
        }

        var officialContextBySubmissionId = officialSubmissionIds.Count > 0
            ? await _context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => officialSubmissionIds.Contains(s.Id))
                .Select(s => new
                {
                    s.Id,
                    s.TicketId,
                    StudentCode = s.Ticket != null && s.Ticket.Student != null ? s.Ticket.Student.StudentCode : null,
                    ShiftId = s.Ticket != null ? (Guid?)s.Ticket.ShiftId : null,
                    ShiftName = s.Ticket != null && s.Ticket.Shift != null ? s.Ticket.Shift.ShiftName : null,
                    RoomLab = s.Ticket != null && s.Ticket.Shift != null ? s.Ticket.Shift.RoomLab : null
                })
                .ToDictionaryAsync(x => x.Id, cancellationToken)
            : null;

        var tasks = new List<DeadLetterQueueDto>(accessible.Count);
        foreach (var q in accessible)
        {
            Guid? submissionId = parsedSubmissionByDlqId.TryGetValue(q.Id, out var parsedSubId) ? parsedSubId : null;
            var officialCtx = submissionId.HasValue
                && officialContextBySubmissionId is not null
                && officialContextBySubmissionId.TryGetValue(submissionId.Value, out var ctx)
                ? ctx
                : null;

            tasks.Add(new DeadLetterQueueDto
            {
                Id = q.Id,
                TaskType = q.TaskType,
                PayloadJson = q.PayloadJson,
                ErrorMessage = q.ErrorMessage,
                RetryCount = q.RetryCount,
                Status = q.Status,
                FlowType = DlqAuthorization.Flow(q) ?? q.FlowType,
                ManagedByRole = q.ManagedByRole,
                ResolvedByUserId = q.ResolvedByUserId,
                ResolutionNotes = q.ResolutionNotes,
                CreatedAt = q.CreatedAt,
                ResolvedAt = q.ResolvedAt,
                StudentCode = officialCtx?.StudentCode,
                TicketId = officialCtx?.TicketId,
                SubmissionId = officialCtx?.Id ?? submissionId,
                ShiftId = officialCtx?.ShiftId,
                ShiftName = officialCtx?.ShiftName,
                RoomLab = officialCtx?.RoomLab
            });
        }

        return Result<List<DeadLetterQueueDto>>.Success(tasks);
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
            // Ignore malformed payloads.
        }

        return null;
    }
}
