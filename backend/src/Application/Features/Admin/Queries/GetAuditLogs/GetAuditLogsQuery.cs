using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.DTOs;

namespace OralExamination.Application.Features.Admin.Queries.GetAuditLogs;

public sealed record GetAuditLogsQuery(
    string? EntityName = null,
    string? Action = null,
    Guid? UserId = null,
    int Page = 1,
    int PageSize = 20) : IRequest<Result<PagedAuditLogsResponseDto>>;

public sealed class GetAuditLogsQueryHandler
    : IRequestHandler<GetAuditLogsQuery, Result<PagedAuditLogsResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public GetAuditLogsQueryHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<PagedAuditLogsResponseDto>> Handle(
        GetAuditLogsQuery request,
        CancellationToken cancellationToken)
    {
        var page = Math.Max(1, request.Page);
        var pageSize = Math.Clamp(request.PageSize, 1, 100);

        var query = _context.AuditLogs
            .AsNoTracking()
            .Include(a => a.User)
            .AsQueryable();

        if (!string.IsNullOrWhiteSpace(request.EntityName))
        {
            var entity = request.EntityName.Trim().ToLowerInvariant();
            var aliases = ResolveEntityAliases(entity);
            query = entity is "course_offerings" or "courseoffering" or "course_offering"
                ? query.Where(a => aliases.Contains(a.EntityName.ToLower()) || a.Action == "SEMESTER_COURSE_OFFERINGS_SYNCED")
                : query.Where(a => aliases.Contains(a.EntityName.ToLower()));
        }

        if (!string.IsNullOrWhiteSpace(request.Action))
        {
            var action = request.Action.Trim().ToUpperInvariant();
            query = query.Where(a => a.Action.ToUpper() == action);
        }

        if (request.UserId.HasValue && request.UserId.Value != Guid.Empty)
        {
            query = query.Where(a => a.UserId == request.UserId.Value);
        }

        var totalCount = await query.CountAsync(cancellationToken);
        var items = await query
            .OrderByDescending(a => a.CreatedAt)
            .ThenByDescending(a => a.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(a => new AuditLogItemDto
            {
                Id = a.Id,
                UserId = a.UserId,
                UserEmail = a.User != null ? a.User.Email : null,
                UserFullName = a.User != null ? a.User.FullName : null,
                Action = a.Action,
                EntityName = a.EntityName,
                EntityId = a.EntityId,
                OldValues = a.OldValues,
                NewValues = a.NewValues,
                IpAddress = a.IpAddress,
                CreatedAt = a.CreatedAt
            })
            .ToListAsync(cancellationToken);

        return Result<PagedAuditLogsResponseDto>.Success(new PagedAuditLogsResponseDto
        {
            Items = items,
            TotalCount = totalCount,
            Page = page,
            PageSize = pageSize,
            TotalPages = totalCount == 0 ? 1 : (int)Math.Ceiling(totalCount / (double)pageSize)
        });
    }

    private static string[] ResolveEntityAliases(string entity) =>
        entity switch
        {
            "users" or "user" => ["users", "user"],
            "semesters" or "semester" => ["semesters", "semester"],
            "course_offerings" or "courseoffering" or "course_offering" => ["course_offerings", "courseoffering", "course_offering"],
            "academic_programs" or "academicprogram" or "academic_program" => ["academic_programs", "academicprogram", "academic_program"],
            "courses" or "course" => ["courses", "course"],
            "course_clos" or "courseclo" or "course_clo" => ["course_clos", "courseclo", "course_clo"],
            "classes" or "class" => ["classes", "class"],
            "class_enrollments" or "classenrollment" or "class_enrollment" => ["class_enrollments", "classenrollment", "class_enrollment"],
            "system_configs" or "systemconfig" or "system_config" => ["system_configs", "systemconfig", "system_config"],
            "notifications" or "notification" => ["notifications", "notification"],
            "dead_letter_queues" or "deadletterqueue" or "dead_letter_queue" => ["dead_letter_queues", "deadletterqueue", "dead_letter_queue"],
            "official_exam_sessions" or "officialexamsession" or "official_exam_session" => ["official_exam_sessions", "officialexamsession", "official_exam_session"],
            "real_exam_session_shifts" or "realexamsessionshift" or "real_exam_session_shift" => ["real_exam_session_shifts", "realexamsessionshift", "real_exam_session_shift"],
            "student_exam_tickets" or "studentexamticket" or "student_exam_ticket" => ["student_exam_tickets", "studentexamticket", "student_exam_ticket"],
            "appeal_requests" or "appealrequest" or "appeal_request" => ["appeal_requests", "appealrequest", "appeal_request"],
            "exam_sets" or "examset" or "exam_set" => ["exam_sets", "examset", "exam_set"],
            "exam_structures" or "examstructure" or "exam_structure" => ["exam_structures", "examstructure", "exam_structure"],
            "exam_questions" or "examquestion" or "exam_question" => ["exam_questions", "examquestion", "exam_question"],
            _ => [entity]
        };
}
