using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Commands;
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
                .Include(c => c.AcademicProgram)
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
        bool includePaperStatus = false,
        DateTime? nowUtcOverride = null)
    {
        var session = sessionOverride ?? appeal.Ticket?.Shift?.Session ?? appeal.Session;
        var resolvedCourseId = courseOverride?.Id
            ?? (session is not null && session.CourseId != Guid.Empty ? session.CourseId : (Guid?)null);

        var course = courseOverride
            ?? (resolvedCourseId.HasValue && coursesById is not null && coursesById.TryGetValue(resolvedCourseId.Value, out var lookedUpCourse)
                ? lookedUpCourse
                : session?.Course);

        var resolvedSemesterId = semesterOverride?.Id
            ?? ResolveEffectiveSemesterId(session, course);

        var semester = semesterOverride
            ?? session?.Semester
            ?? (resolvedSemesterId.HasValue && semestersById is not null
                ? semestersById.GetValueOrDefault(resolvedSemesterId.Value)
                : null);

        var (pendingHours, isOverdueSla) = OfficialExamOperationalStageHelper.ComputeAppealPendingSla(
            appeal.Status,
            appeal.CreatedAt,
            appeal.UpdatedAt,
            appeal.ResolvedAt,
            nowUtcOverride ?? DateTime.UtcNow);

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
            AcademicProgramId = course?.AcademicProgramId,
            AcademicProgramCode = course?.AcademicProgram?.Code,
            AcademicProgramName = course?.AcademicProgram?.Name,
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
            ResolvedAt = appeal.ResolvedAt,
            PendingHours = pendingHours,
            IsOverdueSla = isOverdueSla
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

    internal static async Task<bool> HasIndependentInSemesterLecturerAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid? semesterId,
        Guid? initialExaminerId,
        Guid? initialAuditorId,
        CancellationToken cancellationToken)
    {
        if (courseId == Guid.Empty)
        {
            return false;
        }

        var hasSemesterScope = semesterId.HasValue && semesterId.Value != Guid.Empty;
        var scopedSemesterId = semesterId.GetValueOrDefault();

        var courseLecturerIds = await context.CourseLecturers
            .AsNoTracking()
            .Where(cl =>
                cl.CourseId == courseId
                && cl.IsActive
                && cl.Course != null
                && cl.Course.IsActive
                && (cl.CourseOffering == null || cl.CourseOffering.IsEnabled)
                && (!hasSemesterScope
                    || (cl.CourseOffering != null && cl.CourseOffering.SemesterId == scopedSemesterId)
                    || (cl.CourseOffering == null && cl.SemesterId.HasValue && cl.SemesterId.Value == scopedSemesterId)
                    || (cl.CourseOffering == null && cl.CourseOfferingId == null && !cl.SemesterId.HasValue)))
            .Select(cl => cl.LecturerUserId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var classLecturerIds = await context.Classes
            .AsNoTracking()
            .Where(c =>
                c.CourseId == courseId
                && c.LecturerId.HasValue
                && c.LecturerId.Value != Guid.Empty
                && c.IsActive
                && c.Course != null
                && c.Course.IsActive
                && (c.CourseOffering == null || c.CourseOffering.IsEnabled)
                && (!hasSemesterScope || c.SemesterId == scopedSemesterId || c.SemesterId == Guid.Empty))
            .Select(c => c.LecturerId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

        var candidateIds = courseLecturerIds
            .Concat(classLecturerIds)
            .Where(id =>
                id != Guid.Empty
                && (!initialExaminerId.HasValue || id != initialExaminerId.Value)
                && (!initialAuditorId.HasValue || id != initialAuditorId.Value))
            .Distinct()
            .ToList();

        return candidateIds.Count > 0
            && await context.Users
                .AsNoTracking()
                .AnyAsync(u => candidateIds.Contains(u.Id) && u.IsActive && u.Role == UserRole.Lecturer, cancellationToken);
    }

    internal static async Task<List<User>> ResolveFallbackAppealReviewersAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid? initialExaminerId,
        Guid? initialAuditorId,
        CancellationToken cancellationToken)
    {
        if (courseId == Guid.Empty)
        {
            return [];
        }

        var course = await context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == courseId && c.IsActive, cancellationToken);
        if (course is null)
        {
            return [];
        }

        var fallbackIds = new HashSet<Guid>();
        var deptHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(course);
        if (deptHeadId.HasValue && deptHeadId.Value != Guid.Empty)
        {
            fallbackIds.Add(deptHeadId.Value);
        }

        var historicalCourseLecturerIds = await context.CourseLecturers
            .AsNoTracking()
            .Where(cl => cl.CourseId == courseId && cl.IsActive)
            .Select(cl => cl.LecturerUserId)
            .Distinct()
            .ToListAsync(cancellationToken);
        foreach (var id in historicalCourseLecturerIds)
        {
            if (id != Guid.Empty) fallbackIds.Add(id);
        }

        var historicalClassLecturerIds = await context.Classes
            .AsNoTracking()
            .Where(c => c.CourseId == courseId && c.IsActive && c.LecturerId.HasValue && c.LecturerId.Value != Guid.Empty)
            .Select(c => c.LecturerId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);
        foreach (var id in historicalClassLecturerIds)
        {
            fallbackIds.Add(id);
        }

        if (initialExaminerId.HasValue) fallbackIds.Remove(initialExaminerId.Value);
        if (initialAuditorId.HasValue) fallbackIds.Remove(initialAuditorId.Value);

        if (fallbackIds.Count == 0)
        {
            return [];
        }

        var users = await context.Users
            .AsNoTracking()
            .Where(u => fallbackIds.Contains(u.Id)
                && u.IsActive
                && (u.Role == UserRole.Lecturer || u.Role == UserRole.DepartmentHead))
            .OrderBy(u => u.FullName)
            .ToListAsync(cancellationToken);

        return users
            .Where(u => u.Role == UserRole.Lecturer || AcademicCourseOwnership.IsOwnedBy(course, u.Id))
            .ToList();
    }

    internal static async Task<bool> CanAssignAppealReviewerAsync(
        IApplicationDbContext context,
        User assignee,
        Guid courseId,
        Guid? semesterId,
        Guid? initialExaminerId,
        Guid? initialAuditorId,
        CancellationToken cancellationToken)
    {
        if (courseId == Guid.Empty
            || !assignee.IsActive
            || assignee.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return false;
        }

        if ((initialExaminerId.HasValue && assignee.Id == initialExaminerId.Value)
            || (initialAuditorId.HasValue && assignee.Id == initialAuditorId.Value))
        {
            return false;
        }

        if (assignee.Role == UserRole.Lecturer
            && await OfficialExamAuthorization.CanLecturerAccessCourseAsync(
                context, courseId, assignee.Id, semesterId, cancellationToken))
        {
            return true;
        }

        if (await HasIndependentInSemesterLecturerAsync(
                context, courseId, semesterId, initialExaminerId, initialAuditorId, cancellationToken))
        {
            return false;
        }

        var fallbackReviewers = await ResolveFallbackAppealReviewersAsync(
            context, courseId, initialExaminerId, initialAuditorId, cancellationToken);
        return fallbackReviewers.Any(u => u.Id == assignee.Id);
    }
}
