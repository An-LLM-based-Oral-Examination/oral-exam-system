using System;
using System.Collections.Generic;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals;

internal static class AppealWorkflowEffects
{
    internal const int MaxActiveAppealsPerLecturer = 24;
    internal const int MaxDistinctStudentsPerLecturerPerCourseSemester = 12;
    internal const string AppealRelatedEntityName = "appeal_requests";

    internal static readonly string[] CourseSemesterStudentQuotaStatuses =
    [
        AppealStatus.AssignedToLecturer,
        AppealStatus.RegradedByLecturer,
        AppealStatus.Approved,
        AppealStatus.Rejected
    ];

    internal static void AddTransitionAudit(IApplicationDbContext context, Guid actorId, AppealRequest appeal,
        string? fromStatus, string toStatus, string? reason = null)
    {
        context.AuditLogs.Add(new AuditLog
        {
            UserId = actorId,
            Action = "APPEAL_STATUS_CHANGED",
            EntityName = nameof(AppealRequest),
            EntityId = appeal.Id,
            OldValues = JsonSerializer.Serialize(new { status = fromStatus }),
            NewValues = JsonSerializer.Serialize(new
            {
                status = toStatus,
                appeal.AssignedTo,
                appeal.ProposedScore,
                appeal.Decision,
                reason
            })
        });
    }

    internal static void AddReassignmentAudit(IApplicationDbContext context, Guid actorId, AppealRequest appeal,
        Guid? previousAssignedTo, Guid newAssignedTo)
    {
        context.AuditLogs.Add(new AuditLog
        {
            UserId = actorId,
            Action = "APPEAL_REASSIGNED",
            EntityName = nameof(AppealRequest),
            EntityId = appeal.Id,
            OldValues = JsonSerializer.Serialize(new { status = appeal.Status, assignedTo = previousAssignedTo }),
            NewValues = JsonSerializer.Serialize(new { status = appeal.Status, assignedTo = newAssignedTo })
        });
    }

    internal static Guid? ResolveEffectiveSemesterId(OfficialExamSession? session, Course? courseOverride = null)
    {
        if (session is not null && session.SemesterId != Guid.Empty)
        {
            return session.SemesterId;
        }

        var course = courseOverride ?? session?.Course;
        if (course is not null && course.SemesterId != Guid.Empty)
        {
            return course.SemesterId;
        }

        return null;
    }

    internal static async Task<(Dictionary<Guid, Course> Courses, Dictionary<Guid, Semester> Semesters)>
        LoadCourseAndSemesterLookupsAsync(
            IApplicationDbContext context,
            IEnumerable<OfficialExamSession?> sessions,
            CancellationToken cancellationToken)
    {
        var sessionList = sessions.Where(s => s is not null).ToList();
        var courseIds = new HashSet<Guid>();
        var semesterIds = new HashSet<Guid>();

        foreach (var session in sessionList)
        {
            if (session!.CourseId != Guid.Empty) courseIds.Add(session.CourseId);
            if (session.SemesterId != Guid.Empty) semesterIds.Add(session.SemesterId);
        }

        var courses = courseIds.Count == 0
            ? new Dictionary<Guid, Course>()
            : await context.Courses.AsNoTracking()
                .Where(c => courseIds.Contains(c.Id))
                .ToDictionaryAsync(c => c.Id, cancellationToken);

        foreach (var session in sessionList)
        {
            if (session!.SemesterId == Guid.Empty && session.CourseId != Guid.Empty
                && courses.TryGetValue(session.CourseId, out var fallbackCourse)
                && fallbackCourse.SemesterId != Guid.Empty)
            {
                semesterIds.Add(fallbackCourse.SemesterId);
            }
        }

        var semesters = semesterIds.Count == 0
            ? new Dictionary<Guid, Semester>()
            : await context.Semesters.AsNoTracking()
                .Where(s => semesterIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, cancellationToken);

        return (courses, semesters);
    }

    internal static AppealResponseDto ToAppealResponseDto(
        AppealRequest appeal,
        string? assignedToName = null,
        string? reviewedByName = null,
        OfficialExamSession? sessionOverride = null,
        Course? courseOverride = null,
        Semester? semesterOverride = null,
        IReadOnlyDictionary<Guid, Course>? coursesById = null,
        IReadOnlyDictionary<Guid, Semester>? semestersById = null,
        bool includeInitialExaminerIds = false,
        bool includePaperStatus = false)
    {
        var session = sessionOverride ?? appeal.Ticket?.Shift?.Session ?? appeal.Session;
        var resolvedCourseId = courseOverride?.Id
            ?? (session is not null && session.CourseId != Guid.Empty ? session.CourseId : (Guid?)null);

        var course = courseOverride
            ?? session?.Course
            ?? (resolvedCourseId.HasValue && coursesById is not null
                ? coursesById.GetValueOrDefault(resolvedCourseId.Value)
                : null);

        var resolvedSemesterId = semesterOverride?.Id
            ?? ResolveEffectiveSemesterId(session, course);

        var semester = semesterOverride
            ?? session?.Semester
            ?? (resolvedSemesterId.HasValue && semestersById is not null
                ? semestersById.GetValueOrDefault(resolvedSemesterId.Value)
                : null);

        return new AppealResponseDto
        {
            Id = appeal.Id,
            TicketId = appeal.TicketId,
            StudentId = appeal.StudentId,
            StudentCode = appeal.Student?.StudentCode ?? string.Empty,
            StudentName = appeal.Student?.FullName ?? string.Empty,
            SessionId = appeal.SessionId,
            SessionTitle = session?.Title ?? string.Empty,
            CourseId = resolvedCourseId,
            CourseCode = course?.Code,
            CourseName = course?.Name,
            SemesterId = resolvedSemesterId,
            SemesterCode = semester?.Code,
            SubmissionId = appeal.SubmissionId,
            TargetQuestionId = appeal.TargetQuestionId,
            TargetItemId = appeal.TargetItemId,
            PaperStatus = !includePaperStatus || appeal.Ticket is null ? null
                : OfficialExamTicketScoreHelper.IsAbsent(appeal.Ticket) ? "ABSENT"
                : OfficialExamTicketScoreHelper.HasNoAnswers(appeal.Ticket) ? "NO_ANSWERS" : null,
            Reason = appeal.Reason,
            Status = appeal.Status,
            AssignedTo = appeal.AssignedTo,
            AssignedToName = assignedToName ?? appeal.AssignedToUser?.FullName,
            InitialExaminerUserId = includeInitialExaminerIds ? appeal.Ticket?.Shift?.ExaminerUserId : null,
            InitialAuditorUserId = includeInitialExaminerIds ? appeal.Ticket?.LecturerAudit?.LecturerId : null,
            ReviewedBy = appeal.ReviewedBy,
            ReviewedByName = reviewedByName ?? appeal.ReviewedByUser?.FullName,
            Decision = appeal.Decision,
            OriginalScore = appeal.OriginalScore,
            ProposedScore = appeal.ProposedScore,
            ReviewNotes = appeal.ReviewNotes,
            DecisionNotes = appeal.DecisionNotes,
            CreatedAt = appeal.CreatedAt,
            UpdatedAt = appeal.UpdatedAt,
            ResolvedAt = appeal.ResolvedAt
        };
    }

    internal static Notification CreateNotification(
        Guid userId,
        AppealRequest appeal,
        string type,
        string title,
        string message)
    {
        var metadata = new Dictionary<string, string?>
        {
            ["appealId"] = appeal.Id.ToString("D"),
            ["ticketId"] = appeal.TicketId.ToString("D")
        };

        if (appeal.SessionId != Guid.Empty)
        {
            metadata["sessionId"] = appeal.SessionId.ToString("D");
        }

        return WorkflowNotificationFactory.Create(
            userId,
            type,
            title,
            message,
            relatedEntityName: AppealRelatedEntityName,
            relatedEntityId: appeal.Id,
            metadata: metadata);
    }

    internal static async Task AddNotificationIfMissingAsync(IApplicationDbContext context, Guid userId,
        AppealRequest appeal, string type, string title, string message, CancellationToken cancellationToken)
    {
        var exists = await context.Notifications.AnyAsync(n => n.UserId == userId && n.Type == type &&
            (n.RelatedEntityName == AppealRelatedEntityName || n.RelatedEntityName == nameof(AppealRequest)) &&
            n.RelatedEntityId == appeal.Id, cancellationToken);
        if (exists) return;

        context.Notifications.Add(CreateNotification(userId, appeal, type, title, message));
    }
}
