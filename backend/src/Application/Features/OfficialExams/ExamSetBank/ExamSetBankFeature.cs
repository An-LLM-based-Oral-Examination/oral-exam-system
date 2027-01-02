using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.ExamSetBank;

public sealed record ExamSetBankItemDto(
    Guid Id,
    Guid CourseId,
    Guid StructureId,
    int StructureVersion,
    Guid? AssignmentId,
    string SetCode,
    string Status,
    bool IsSampleSet,
    bool IsActive,
    Guid? CreatedBy,
    string? CreatedByName,
    Guid? ApprovedBy,
    DateTime? ApprovedAt,
    int QuestionCount,
    int ExpectedQuestionCount,
    bool UsedInCurrentSemester,
    string? CurrentSemesterSessionTitle,
    int PastUsageCount,
    List<string> PastSemesterCodes,
    bool HandedOverToCurrentSession,
    Guid? SessionSetId,
    bool CanRevokeFromCurrentSession,
    DateTime? SubmittedAt = null,
    Guid? SubmissionBatchId = null,
    string? StructureName = null,
    bool IsSessionAssignment = false);

public sealed class CreateCourseAuthoringAssignmentsRequest
{
    public Guid StructureId { get; set; }
    public Guid? SessionId { get; set; }
    public List<ExamAuthorAllocation> Lecturers { get; set; } = [];
    public DateTime Deadline { get; set; }
    public string? Notes { get; set; }
}

public sealed record CourseAuthoringAssignmentDto(
    Guid Id,
    Guid CourseId,
    Guid? SessionId,
    string? SessionTitle,
    bool IsBankAssignment,
    Guid StructureId,
    string StructureName,
    int StructureVersion,
    Guid LecturerId,
    string? LecturerName,
    Guid AssignedBy,
    int SetCount,
    DateTime Deadline,
    string? Notes,
    DateTime AssignedAt,
    int Draft,
    int Pending,
    int NeedsRevision,
    int Rejected,
    int Approved,
    string? CourseCode = null,
    string? CourseName = null,
    int? ReadyDraftCount = null,
    bool HasReturnedPapers = false);

public sealed record GetCourseAuthoringAssignmentsQuery(
    Guid CourseId,
    Guid? StructureId,
    Guid? SessionId,
    bool? BankOnly,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<List<CourseAuthoringAssignmentDto>>>;

public sealed record GetExamSetBankAssignmentsQuery(
    Guid? CourseId,
    Guid? StructureId,
    Guid? SessionId,
    bool? BankOnly,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<List<CourseAuthoringAssignmentDto>>>;

public sealed record GetExamSetBankQuery(
    Guid CourseId,
    Guid? StructureId,
    string? Status,
    Guid? SessionId,
    string? Search,
    int PageNumber,
    int PageSize,
    Guid ActorUserId,
    string? ActorRole,
    Guid? SemesterId = null) : IRequest<Result<PagedResult<ExamSetBankItemDto>>>;

public sealed record CreateCourseAuthoringAssignmentsCommand(
    Guid CourseId,
    CreateCourseAuthoringAssignmentsRequest Request,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<object>>;

public sealed record RevokeHandedOverSessionSetCommand(
    Guid SessionId,
    Guid ExamSetId,
    string? Reason,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<object>>;

public sealed class GetCourseAuthoringAssignmentsQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetCourseAuthoringAssignmentsQuery, Result<List<CourseAuthoringAssignmentDto>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.DepartmentHead,
        UserRole.Lecturer
    ];

    public async Task<Result<List<CourseAuthoringAssignmentDto>>> Handle(
        GetCourseAuthoringAssignmentsQuery request,
        CancellationToken ct)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole)
            || !AllowedRoles.Contains(request.ActorRole.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await db.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(ct);
        if (actor is null || !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);

        var canAccess = isDeptHead
            ? AcademicCourseOwnership.IsOwnedBy(course, actor.Id)
            : await OfficialExamAuthorization.CanLecturerAccessCourseAsync(db, course.Id, actor.Id, ct);
        if (!canAccess)
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var query = db.ExamAuthoringAssignments.AsNoTracking()
            .Where(a => a.CourseId == course.Id);

        if (isLecturer)
        {
            query = query.Where(a => a.LecturerId == actor.Id);
        }

        if (request.StructureId.HasValue && request.StructureId.Value != Guid.Empty)
        {
            query = query.Where(a => a.StructureId == request.StructureId.Value);
        }

        if (request.SessionId.HasValue && request.SessionId.Value != Guid.Empty)
        {
            query = query.Where(a => a.SessionId == request.SessionId.Value);
        }
        else if (request.BankOnly == true)
        {
            query = query.Where(a => a.SessionId == null);
        }
        else if (request.BankOnly == false)
        {
            query = query.Where(a => a.SessionId != null);
        }

        var assignments = await query
            .OrderByDescending(a => a.AssignedAt)
            .ThenBy(a => a.Deadline)
            .Select(a => new
            {
                a.Id,
                a.CourseId,
                a.SessionId,
                SessionTitle = a.Session != null ? a.Session.Title : null,
                a.StructureId,
                StructureName = a.Structure.Name,
                StructureVersion = a.Structure.Version,
                a.LecturerId,
                LecturerName = a.Lecturer != null ? a.Lecturer.FullName : null,
                a.AssignedBy,
                a.SetCount,
                a.Deadline,
                a.Notes,
                ReadyDraftCount = db.ExamSets.Count(e => e.AssignmentId == a.Id && e.IsActive
                    && e.Status == ExamSetStatus.Draft && e.Structure.TotalQuestions > 0
                    && e.ExamSetQuestions.Count() == e.Structure.TotalQuestions),
                a.AssignedAt
            })
            .ToListAsync(ct);

        var assignmentIds = assignments.Select(a => a.Id).ToList();
        var returnedAssignments = await ExamPaperRules.ReturnedAssignmentsAsync(db, assignmentIds, ct);
        var setStatsByAssignment = assignmentIds.Count == 0
            ? new Dictionary<Guid, List<string>>()
            : (await db.ExamSets.AsNoTracking()
                .Where(e => e.AssignmentId.HasValue && assignmentIds.Contains(e.AssignmentId.Value) && e.IsActive)
                .Select(e => new { AssignmentId = e.AssignmentId!.Value, e.Status })
                .ToListAsync(ct))
                .GroupBy(x => x.AssignmentId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.Status).ToList());

        var items = assignments.Select(a =>
        {
            var statuses = setStatsByAssignment.GetValueOrDefault(a.Id) ?? [];
            return new CourseAuthoringAssignmentDto(
                a.Id,
                a.CourseId,
                a.SessionId,
                a.SessionTitle,
                IsBankAssignment: !a.SessionId.HasValue,
                a.StructureId,
                a.StructureName,
                a.StructureVersion,
                a.LecturerId,
                a.LecturerName,
                a.AssignedBy,
                a.SetCount,
                a.Deadline,
                a.Notes,
                a.AssignedAt,
                Draft: statuses.Count(s => s == ExamSetStatus.Draft),
                Pending: statuses.Count(s => s == ExamSetStatus.SubmittedForReview),
                NeedsRevision: statuses.Count(s => s == ExamSetStatus.NeedsRevision),
                Rejected: statuses.Count(s => s == ExamSetStatus.Rejected),
                Approved: statuses.Count(s => s is ExamSetStatus.Official or ExamSetStatus.HandedOver),
                HasReturnedPapers: returnedAssignments.Contains(a.Id),
                CourseCode: course.Code,
                CourseName: course.Name,
                ReadyDraftCount: a.ReadyDraftCount);
        }).ToList();

        return Result<List<CourseAuthoringAssignmentDto>>.Success(items);
    }
}

public sealed class GetExamSetBankAssignmentsQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetExamSetBankAssignmentsQuery, Result<List<CourseAuthoringAssignmentDto>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Admin,
        UserRole.DepartmentHead,
        UserRole.Lecturer
    ];

    public async Task<Result<List<CourseAuthoringAssignmentDto>>> Handle(
        GetExamSetBankAssignmentsQuery request,
        CancellationToken ct)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole)
            || !AllowedRoles.Contains(request.ActorRole.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await db.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(ct);
        if (actor is null || !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var isAdmin = string.Equals(actor.Role, UserRole.Admin, StringComparison.OrdinalIgnoreCase);
        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var hasCourseFilter = request.CourseId.HasValue && request.CourseId.Value != Guid.Empty;

        var query = db.ExamAuthoringAssignments.AsNoTracking()
            .Where(a => a.Course != null && a.Course.IsActive);

        if (isLecturer)
        {
            query = query.Where(a => a.LecturerId == actor.Id);
            if (hasCourseFilter)
            {
                query = query.Where(a => a.CourseId == request.CourseId!.Value);
            }
        }
        else if (isDeptHead)
        {
            if (hasCourseFilter)
            {
                var course = await db.Courses.AsNoTracking()
                    .Include(c => c.AcademicProgram)
                    .FirstOrDefaultAsync(c => c.Id == request.CourseId!.Value && c.IsActive, ct);
                if (course is null)
                {
                    return Result<List<CourseAuthoringAssignmentDto>>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
                }

                if (!AcademicCourseOwnership.IsOwnedBy(course, actor.Id))
                {
                    return Result<List<CourseAuthoringAssignmentDto>>.Failure(OfficialExamErrors.Forbidden);
                }

                query = query.Where(a => a.CourseId == course.Id);
            }
            else
            {
                var activeCourses = await db.Courses.AsNoTracking()
                    .Include(c => c.AcademicProgram)
                    .Where(c => c.IsActive)
                    .ToListAsync(ct);
                var ownedCourseIds = activeCourses
                    .Where(c => AcademicCourseOwnership.IsOwnedBy(c, actor.Id))
                    .Select(c => c.Id)
                    .ToList();
                if (ownedCourseIds.Count == 0)
                {
                    return Result<List<CourseAuthoringAssignmentDto>>.Success([]);
                }

                query = query.Where(a => ownedCourseIds.Contains(a.CourseId));
            }
        }
        else if (isAdmin && hasCourseFilter)
        {
            query = query.Where(a => a.CourseId == request.CourseId!.Value);
        }

        if (request.StructureId.HasValue && request.StructureId.Value != Guid.Empty)
        {
            query = query.Where(a => a.StructureId == request.StructureId.Value);
        }

        if (request.SessionId.HasValue && request.SessionId.Value != Guid.Empty)
        {
            query = query.Where(a => a.SessionId == request.SessionId.Value);
        }
        else if (request.BankOnly == true)
        {
            query = query.Where(a => a.SessionId == null);
        }
        else if (request.BankOnly == false)
        {
            query = query.Where(a => a.SessionId != null);
        }

        var assignments = await query
            .OrderByDescending(a => a.AssignedAt)
            .ThenBy(a => a.Deadline)
            .Select(a => new
            {
                a.Id,
                a.CourseId,
                CourseCode = a.Course != null ? a.Course.Code : null,
                CourseName = a.Course != null ? a.Course.Name : null,
                a.SessionId,
                SessionTitle = a.Session != null ? a.Session.Title : null,
                a.StructureId,
                StructureName = a.Structure.Name,
                StructureVersion = a.Structure.Version,
                a.LecturerId,
                LecturerName = a.Lecturer != null ? a.Lecturer.FullName : null,
                a.AssignedBy,
                a.SetCount,
                a.Deadline,
                a.Notes,
                a.AssignedAt
            })
            .ToListAsync(ct);

        var assignmentIds = assignments.Select(a => a.Id).ToList();
        var returnedAssignments = await ExamPaperRules.ReturnedAssignmentsAsync(db, assignmentIds, ct);
        var setStatsByAssignment = assignmentIds.Count == 0
            ? new Dictionary<Guid, List<string>>()
            : (await db.ExamSets.AsNoTracking()
                .Where(e => e.AssignmentId.HasValue && assignmentIds.Contains(e.AssignmentId.Value) && e.IsActive)
                .Select(e => new { AssignmentId = e.AssignmentId!.Value, e.Status })
                .ToListAsync(ct))
                .GroupBy(x => x.AssignmentId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.Status).ToList());

        var items = assignments.Select(a =>
        {
            var statuses = setStatsByAssignment.GetValueOrDefault(a.Id) ?? [];
            return new CourseAuthoringAssignmentDto(
                a.Id,
                a.CourseId,
                a.SessionId,
                a.SessionTitle,
                IsBankAssignment: !a.SessionId.HasValue,
                a.StructureId,
                a.StructureName,
                a.StructureVersion,
                a.LecturerId,
                a.LecturerName,
                a.AssignedBy,
                a.SetCount,
                a.Deadline,
                a.Notes,
                a.AssignedAt,
                Draft: statuses.Count(s => s == ExamSetStatus.Draft),
                Pending: statuses.Count(s => s == ExamSetStatus.SubmittedForReview),
                NeedsRevision: statuses.Count(s => s == ExamSetStatus.NeedsRevision),
                Rejected: statuses.Count(s => s == ExamSetStatus.Rejected),
                Approved: statuses.Count(s => s is ExamSetStatus.Official or ExamSetStatus.HandedOver),
                HasReturnedPapers: returnedAssignments.Contains(a.Id),
                CourseCode: a.CourseCode,
                CourseName: a.CourseName);
        }).ToList();

        return Result<List<CourseAuthoringAssignmentDto>>.Success(items);
    }
}

public sealed class GetExamSetBankQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetExamSetBankQuery, Result<PagedResult<ExamSetBankItemDto>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.DepartmentHead,
        UserRole.Lecturer,
        UserRole.ExaminationOfficer
    ];

    public async Task<Result<PagedResult<ExamSetBankItemDto>>> Handle(GetExamSetBankQuery request, CancellationToken ct)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole)
            || !AllowedRoles.Contains(request.ActorRole.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            return Result<PagedResult<ExamSetBankItemDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await db.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(ct);
        if (actor is null || !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return Result<PagedResult<ExamSetBankItemDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var canAccess = await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(
            db, request.CourseId, actor.Id, actor.Role, allowExaminationOfficer: true, ct);
        if (!canAccess)
        {
            return Result<PagedResult<ExamSetBankItemDto>>.Failure(OfficialExamErrors.Forbidden);
        }

        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);
        var isExamOfficer = string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase);

        Guid? targetSemesterId = null;
        var sessionIsRevocable = false;
        var hasSessionId = request.SessionId.HasValue && request.SessionId.Value != Guid.Empty;
        if (hasSessionId)
        {
            var session = await db.OfficialExamSessions.AsNoTracking()
                .Where(s => s.Id == request.SessionId!.Value && s.CourseId == request.CourseId)
                .Select(s => new { s.Id, s.SemesterId, s.Status })
                .FirstOrDefaultAsync(ct);
            if (session is null)
            {
                return Result<PagedResult<ExamSetBankItemDto>>.Failure("NOT_FOUND: Không tìm thấy kỳ thi thuộc môn học này.");
            }
            targetSemesterId = session.SemesterId;
            if (string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
            {
                var hasPublishedShift = await db.RealExamSessionShifts.AsNoTracking()
                    .AnyAsync(sh => sh.SessionId == session.Id && sh.Status != "cancelled" && sh.IsExamPublished, ct);
                sessionIsRevocable = !hasPublishedShift;
            }
        }
        else if (request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty)
        {
            targetSemesterId = request.SemesterId.Value;
        }
        else
        {
            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
            var activeSemesters = await db.Semesters.AsNoTracking()
                .Where(s => s.IsActive)
                .Select(s => new { s.Id, s.StartDate, s.EndDate })
                .ToListAsync(ct);

            var currentActiveSemester = activeSemesters
                .Where(s => s.StartDate <= today && today <= s.EndDate)
                .OrderByDescending(s => s.StartDate)
                .ThenByDescending(s => s.EndDate)
                .FirstOrDefault()
                ?? activeSemesters
                    .OrderByDescending(s => s.StartDate)
                    .ThenByDescending(s => s.EndDate)
                    .FirstOrDefault();

            targetSemesterId = currentActiveSemester?.Id;
        }

        var query = db.ExamSets.AsNoTracking()
            .Where(es => es.CourseId == request.CourseId && es.IsActive);

        if (request.StructureId.HasValue && request.StructureId.Value != Guid.Empty)
        {
            query = query.Where(es => es.StructureId == request.StructureId.Value);
        }

        if (isExamOfficer)
        {
            query = query.Where(es => es.Status == ExamSetStatus.Official
                && es.SessionSets.Any(ss => ss.RevokedAt == null));
        }
        else if (isLecturer)
        {
            // GV xem được mọi bộ đề do mình tạo (cả chủ động assignmentId == null lẫn phân công); đề mẫu đã loại ở bộ lọc gốc
            query = query.Where(es => es.CreatedBy == actor.Id);
        }
        else if (isDeptHead)
        {
            query = query.Where(es => es.Status != ExamSetStatus.Draft || es.CreatedBy == actor.Id);
        }

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var normalizedStatus = request.Status.Trim().ToUpperInvariant();
            if (normalizedStatus == ExamSetStatus.HandedOver)
            {
                query = hasSessionId
                    ? query.Where(es => es.SessionSets.Any(ss => ss.SessionId == request.SessionId!.Value && ss.RevokedAt == null))
                    : query.Where(es => es.SessionSets.Any(ss => ss.RevokedAt == null));
            }
            else
            {
                query = query.Where(es => es.Status == normalizedStatus);
            }
        }

        if (!string.IsNullOrWhiteSpace(request.Search))
        {
            var term = request.Search.Trim().ToLowerInvariant();
            query = query.Where(es => es.SetCode.ToLower().Contains(term));
        }

        var pageNumber = Math.Clamp(request.PageNumber, 1, 10_000);
        var pageSize = Math.Clamp(request.PageSize, 1, 100);
        var totalCount = await query.CountAsync(ct);

        var pageRows = await query
            .OrderByDescending(es => es.GeneratedAt)
            .ThenBy(es => es.SetCode)
            .Skip((pageNumber - 1) * pageSize)
            .Take(pageSize)
            .Select(es => new
            {
                es.Id,
                es.CourseId,
                es.StructureId,
                StructureVersion = es.Structure.Version,
                StructureName = es.Structure.Name,
                es.SubmittedAt,
                IsSessionAssignment = es.Assignment != null && es.Assignment.SessionId != null,
                es.AssignmentId,
                es.SetCode,
                es.Status,
                es.IsActive,
                es.CreatedBy,
                es.ApprovedBy,
                es.ApprovedAt,
                QuestionCount = es.ExamSetQuestions.Count(),
                ExpectedQuestionCount = es.Structure.TotalQuestions
            })
            .ToListAsync(ct);

        // Keep revisions under the original independent submission, even across pages.
        var independent = pageRows.Where(r => !r.AssignmentId.HasValue).Select(r => r.Id).ToList();
        var batches = new Dictionary<Guid, Guid>();
        if (isDeptHead && independent.Count > 0)
        {
            var logs = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == "ExamSet" && a.Action == "EXAM_SET_SUBMITTED_FOR_REVIEW"
                    && a.EntityId.HasValue && independent.Contains(a.EntityId.Value) && a.NewValues != null)
                .OrderBy(a => a.CreatedAt).ThenBy(a => a.Id)
                .Select(a => new { Id = a.EntityId!.Value, a.NewValues }).ToListAsync(ct);
            foreach (var log in logs.DistinctBy(a => a.Id))
            {
                try
                {
                    using var snapshot = JsonDocument.Parse(log.NewValues!);
                    if (snapshot.RootElement.ValueKind == JsonValueKind.Object
                        && snapshot.RootElement.TryGetProperty("SubmissionBatchId", out var key)
                        && key.ValueKind == JsonValueKind.String && key.TryGetGuid(out var batch) && batch != Guid.Empty)
                        batches[log.Id] = batch;
                }
                catch (JsonException) { /* Legacy snapshots remain individual submissions. */ }
            }
        }

        var creatorIds = pageRows
            .Where(r => r.CreatedBy.HasValue)
            .Select(r => r.CreatedBy!.Value)
            .Distinct()
            .ToList();
        var creatorNames = creatorIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await db.Users.AsNoTracking()
                .Where(u => creatorIds.Contains(u.Id))
                .ToDictionaryAsync(u => u.Id, u => u.FullName, ct);

        var pageSetIds = pageRows.Select(r => r.Id).ToList();
        var usages = pageSetIds.Count == 0
            ? []
            : await db.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => pageSetIds.Contains(ss.ExamSetId) && ss.RevokedAt == null)
                .Select(ss => new
                {
                    ss.Id,
                    ss.ExamSetId,
                    ss.SessionId,
                    ss.SemesterId,
                    SemesterCode = ss.Semester != null ? ss.Semester.Code : string.Empty,
                    SessionTitle = ss.Session != null ? ss.Session.Title : string.Empty,
                    TicketCount = ss.StudentExamTickets.Count()
                })
                .ToListAsync(ct);

        var usagesBySet = usages.GroupBy(u => u.ExamSetId).ToDictionary(g => g.Key, g => g.ToList());

        var items = pageRows.Select(row =>
        {
            var setUsages = usagesBySet.GetValueOrDefault(row.Id) ?? [];

            var currentSemesterUsage = targetSemesterId.HasValue
                ? setUsages.FirstOrDefault(u => u.SemesterId == targetSemesterId.Value)
                : null;
            var currentSessionUsage = hasSessionId
                ? setUsages.FirstOrDefault(u => u.SessionId == request.SessionId!.Value)
                : null;
            var pastUsages = targetSemesterId.HasValue
                ? setUsages.Where(u => u.SemesterId != targetSemesterId.Value).ToList()
                : setUsages;
            var pastSemesterCodes = pastUsages
                .Select(u => u.SemesterCode)
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderBy(c => c, StringComparer.OrdinalIgnoreCase)
                .ToList();

            return new ExamSetBankItemDto(
                row.Id,
                row.CourseId,
                row.StructureId,
                row.StructureVersion,
                row.AssignmentId,
                row.SetCode,
                row.Status,
                IsSampleSet: false,
                row.IsActive,
                row.CreatedBy,
                row.CreatedBy.HasValue ? creatorNames.GetValueOrDefault(row.CreatedBy.Value) : null,
                row.ApprovedBy,
                row.ApprovedAt,
                row.QuestionCount,
                row.ExpectedQuestionCount,
                UsedInCurrentSemester: currentSemesterUsage is not null,
                CurrentSemesterSessionTitle: currentSemesterUsage?.SessionTitle,
                PastUsageCount: pastSemesterCodes.Count,
                PastSemesterCodes: pastSemesterCodes,
                HandedOverToCurrentSession: currentSessionUsage is not null,
                SessionSetId: currentSessionUsage?.Id,
                CanRevokeFromCurrentSession: sessionIsRevocable && currentSessionUsage is not null && currentSessionUsage.TicketCount == 0,
                SubmittedAt: row.SubmittedAt,
                SubmissionBatchId: batches.TryGetValue(row.Id, out var batch) ? batch : null,
                StructureName: row.StructureName,
                IsSessionAssignment: row.IsSessionAssignment);
        }).ToList();

        var totalPages = (int)Math.Ceiling(totalCount / (double)pageSize);
        return Result<PagedResult<ExamSetBankItemDto>>.Success(
            new PagedResult<ExamSetBankItemDto>(items, totalCount, pageNumber, pageSize, totalPages));
    }
}

public sealed class CreateCourseAuthoringAssignmentsCommandHandler(IApplicationDbContext db)
    : IRequestHandler<CreateCourseAuthoringAssignmentsCommand, Result<object>>
{
    public Task<Result<object>> Handle(CreateCourseAuthoringAssignmentsCommand command, CancellationToken ct) =>
        command.CourseId == Guid.Empty
            ? ExecuteAsync(command, ct)
            : db.ExecuteCourseBlueprintLockAsync(command.CourseId, token => ExecuteAsync(command, token), ct);

    private async Task<Result<object>> ExecuteAsync(CreateCourseAuthoringAssignmentsCommand command, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, command.ActorUserId, command.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<object>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == command.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<object>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, command.ActorUserId))
        {
            return Result<object>.Failure(OfficialExamErrors.Forbidden);
        }

        const int maxAssignmentSetCount = 30;
        var req = command.Request;
        if (req is null || req.Lecturers is null || req.Lecturers.Count == 0 || req.Lecturers.Any(l => l is null || l.SetCount is < 1 or > maxAssignmentSetCount)
            || req.Lecturers.Select(l => l.LecturerId).Distinct().Count() != req.Lecturers.Count
            || req.Deadline.Kind == DateTimeKind.Unspecified || req.Deadline.ToUniversalTime() <= DateTime.UtcNow
            || req.Notes?.Length > 2000)
        {
            return Result<object>.Failure($"VALIDATION: Chọn các giảng viên khác nhau, số đề từ 1 đến {maxAssignmentSetCount}, hạn nộp ở tương lai có múi giờ và ghi chú tối đa 2000 ký tự.");
        }

        OfficialExamSession? session = null;
        var lecturerIds = req.Lecturers.Select(l => l.LecturerId).ToList();
        if (req.SessionId.HasValue && req.SessionId.Value != Guid.Empty)
        {
            session = await db.OfficialExamSessions
                .FirstOrDefaultAsync(s => s.Id == req.SessionId.Value && s.CourseId == course.Id, ct);
            if (session is null)
            {
                return Result<object>.Failure("NOT_FOUND: Không tìm thấy kỳ thi thuộc môn học này.");
            }
            if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                return Result<object>.Failure(
                    "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể phân công soạn đề.");
            }
            if (session.Status != "scheduled")
            {
                return Result<object>.Failure("CONFLICT: Kỳ thi đã qua giai đoạn chuẩn bị đề.");
            }
            var semesterOpenError = await Common.OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                db,
                session.SemesterId,
                session.CourseId,
                ct);
            if (semesterOpenError is not null)
            {
                return Result<object>.Failure(semesterOpenError);
            }
            var deliveredCount = await db.OfficialExamSessionSets.AsNoTracking()
                .CountAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct);
            if (deliveredCount > 0 ? (!session.RequiredSetCount.HasValue || deliveredCount >= session.RequiredSetCount.Value) : session.HandedOverAt.HasValue)
            {
                return Result<object>.Failure(
                    "CONFLICT: Kỳ thi đã bàn giao đủ bộ đề cho Khảo thí theo yêu cầu hiện tại.");
            }
            if (session.ExamStructureId.HasValue && session.ExamStructureId.Value != req.StructureId)
            {
                return Result<object>.Failure(
                    "CONFLICT: Kỳ thi đã khóa một phiên bản Khung đề khác. Chỉ được phân công soạn đề theo đúng phiên bản Khung đề của kỳ thi.");
            }
            if (session.PreparationDeadline.HasValue && req.Deadline.ToUniversalTime() > session.PreparationDeadline.Value)
            {
                return Result<object>.Failure("VALIDATION: Hạn nộp không được sau hạn bàn giao của kỳ thi.");
            }
        }

        var structure = await db.ExamStructures.AsNoTracking()
            .FirstOrDefaultAsync(
                s => s.Id == req.StructureId
                    && s.CourseId == course.Id
                    && s.StructureKind == ExamStructureKind.Official
                    && (s.IsActive || (session != null && session.ExamStructureId == s.Id)),
                ct);
        if (structure is null)
        {
            return Result<object>.Failure("VALIDATION: Chọn phiên bản Khung đề thi thật (OFFICIAL) đang hoạt động của môn học.");
        }

        if (session is not null)
        {
            if (await db.ExamAuthoringAssignments.AsNoTracking()
                .AnyAsync(a => a.SessionId == session.Id && a.StructureId == structure.Id && lecturerIds.Contains(a.LecturerId), ct))
            {
                return Result<object>.Failure("CONFLICT: Có giảng viên đã được giao phiên bản Khung đề này cho kỳ thi.");
            }
        }
        else if (await db.ExamAuthoringAssignments.AsNoTracking()
            .AnyAsync(a => a.SessionId == null && a.CourseId == course.Id && a.StructureId == structure.Id && lecturerIds.Contains(a.LecturerId), ct))
        {
            return Result<object>.Failure("CONFLICT: Có giảng viên đã được phân công soạn đề cho phiên bản Khung đề này trong Ngân hàng Bộ đề.");
        }

        foreach (var row in req.Lecturers)
        {
            if (!await OfficialExamAuthorization.IsActiveActorAsync(db, row.LecturerId, UserRole.Lecturer, ct))
            {
                return Result<object>.Failure("VALIDATION: Giảng viên phải đang hoạt động và được phân công phụ trách môn học này.");
            }

            if (session is not null)
            {
                var assignedInSemester = await db.CourseLecturers.AsNoTracking()
                    .AnyAsync(x => x.CourseId == course.Id && x.LecturerUserId == row.LecturerId && x.IsActive &&
                        (x.SemesterId == session.SemesterId
                            || (x.CourseOffering != null && x.CourseOffering.SemesterId == session.SemesterId && x.CourseOffering.IsEnabled)), ct);
                if (!assignedInSemester)
                {
                    return Result<object>.Failure("VALIDATION: Giảng viên phải được phân công môn học trong học kỳ của kỳ thi.");
                }
            }
            else if (!await OfficialExamAuthorization.CanLecturerAccessCourseAsync(db, course.Id, row.LecturerId, ct))
            {
                return Result<object>.Failure("VALIDATION: Giảng viên phải đang hoạt động và được phân công phụ trách môn học này.");
            }
        }

        if (session is not null)
        {
            session.ExamStructureId ??= structure.Id;
        }

        var deadlineUtc = req.Deadline.ToUniversalTime();
        var notes = string.IsNullOrWhiteSpace(req.Notes) ? null : req.Notes.Trim();
        var assignments = new List<ExamAuthoringAssignment>(req.Lecturers.Count);

        foreach (var row in req.Lecturers)
        {
            var assignment = new ExamAuthoringAssignment
            {
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                SessionId = session?.Id,
                StructureId = structure.Id,
                LecturerId = row.LecturerId,
                AssignedBy = command.ActorUserId,
                SetCount = row.SetCount,
                Deadline = deadlineUtc,
                Notes = notes,
                AssignedAt = DateTime.UtcNow
            };
            db.ExamAuthoringAssignments.Add(assignment);
            assignments.Add(assignment);

            if (assignment.LecturerId != command.ActorUserId)
            {
                var dueVn = assignment.Deadline.AddHours(7).ToString("dd/MM/yyyy HH:mm");
                var targetLabel = session is not null ? $"đợt thi \"{session.Title}\"" : $"Ngân hàng Bộ đề môn {course.Code}";
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    assignment.LecturerId,
                    WorkflowNotificationTypes.ExamAuthoringAssigned,
                    $"Phân công soạn đề thi {course.Code}",
                    $"Trưởng Bộ môn giao bạn soạn {assignment.SetCount} bộ đề cho {targetLabel} (hạn nộp: {dueVn}).",
                    "exam_authoring_assignment",
                    assignment.Id,
                    new Dictionary<string, string?>
                    {
                        ["sessionId"] = session?.Id.ToString(),
                        ["assignmentId"] = assignment.Id.ToString(),
                        ["courseCode"] = course.Code
                    }));
            }
        }

        await db.SaveChangesAsync(ct);
        return Result<object>.Success(new { Count = assignments.Count, Ids = assignments.Select(a => a.Id).ToList() });
    }
}

public sealed class RevokeHandedOverSessionSetCommandHandler(IApplicationDbContext db)
    : IRequestHandler<RevokeHandedOverSessionSetCommand, Result<object>>
{
    public async Task<Result<object>> Handle(RevokeHandedOverSessionSetCommand command, CancellationToken ct)
    {
        var sessionMeta = await db.OfficialExamSessions.AsNoTracking()
            .Where(s => s.Id == command.SessionId)
            .Select(s => new { s.CourseId, s.SemesterId })
            .FirstOrDefaultAsync(ct);
        if (sessionMeta is null)
        {
            return await ExecuteAsync(command, ct);
        }

        // Khóa 1 chiều: course-blueprint -> course-semester-handover -> session-candidates -> official_exam_sessions -> session-alloc -> shifts (ORDER BY id)
        // Tuần tự hóa tuyệt đối Revoke với HandOver, AutoAllocate, PublishShiftExam, AssignExamTicket và DeleteOfficialExamSession (0 TOCTOU, 0 deadlock).
        return await db.ExecuteCourseSemesterHandoverLockAsync(
            sessionMeta.CourseId,
            sessionMeta.SemesterId,
            handoverCt => db.ExecuteOfficialSessionAllocationAsync(
                command.SessionId,
                token => ExecuteAsync(command, token),
                handoverCt),
            ct);
    }

    private async Task<Result<object>> ExecuteAsync(RevokeHandedOverSessionSetCommand command, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, command.ActorUserId, command.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<object>.Failure(OfficialExamErrors.Forbidden);
        }

        var reason = command.Reason?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(reason) || reason.Length > 500)
        {
            return Result<object>.Failure("UNPROCESSABLE: REVOKE_REASON_REQUIRED: Bắt buộc nhập lý do thu hồi bộ đề (1–500 ký tự).");
        }

        var session = await db.OfficialExamSessions
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .FirstOrDefaultAsync(s => s.Id == command.SessionId, ct);
        if (session is null)
        {
            return Result<object>.Failure("NOT_FOUND: Không tìm thấy kỳ thi.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(session.Course, command.ActorUserId))
        {
            return Result<object>.Failure(OfficialExamErrors.Forbidden);
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<object>.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể thu hồi bộ đề.");
        }

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<object>.Failure("CONFLICT: Kỳ thi đã bắt đầu hoặc kết thúc, không thể thu hồi bộ đề.");
        }

        var semesterOpenError = await Common.OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            db,
            session.SemesterId,
            session.CourseId,
            ct);
        if (semesterOpenError is not null)
        {
            return Result<object>.Failure(semesterOpenError);
        }

        var hasPublishedShift = await db.RealExamSessionShifts.AsNoTracking()
            .AnyAsync(sh => sh.SessionId == session.Id && sh.Status != "cancelled" && sh.IsExamPublished, ct);
        if (hasPublishedShift)
        {
            return Result<object>.Failure("CONFLICT: Kỳ thi đã có ca thi công bố phát đề, không thể thu hồi bộ đề.");
        }

        var sessionSet = await db.OfficialExamSessionSets
            .Include(ss => ss.ExamSet)
            .FirstOrDefaultAsync(ss => ss.SessionId == session.Id && ss.ExamSetId == command.ExamSetId && ss.RevokedAt == null, ct);
        if (sessionSet is null)
        {
            return Result<object>.Failure("NOT_FOUND: Không tìm thấy bộ đề đang bàn giao cho kỳ thi này.");
        }

        var inUseByTicket = await db.StudentExamTickets.AsNoTracking()
            .AnyAsync(t => t.SessionSetId == sessionSet.Id, ct);
        if (inUseByTicket)
        {
            return Result<object>.Failure("CONFLICT: EXAM_SET_IN_USE_BY_TICKET: Không thể thu hồi bộ đề vì đã được phát cho vé thi sinh viên.");
        }

        var now = DateTime.UtcNow;
        if (now < sessionSet.HandedOverAt)
        {
            now = sessionSet.HandedOverAt;
        }

        sessionSet.RevokedAt = now;
        sessionSet.RevokedBy = command.ActorUserId;
        sessionSet.RevokeReason = reason;

        var remainingActiveSessionSets = await db.OfficialExamSessionSets.AsNoTracking()
            .CountAsync(ss => ss.SessionId == session.Id && ss.Id != sessionSet.Id && ss.RevokedAt == null, ct);
        if (remainingActiveSessionSets == 0
            || (session.RequiredSetCount.HasValue && remainingActiveSessionSets < session.RequiredSetCount.Value))
        {
            session.HandedOverAt = null;
            session.HandedOverBy = null;
        }

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = command.ActorUserId,
            Action = "EXAM_SET_REVOKED",
            EntityName = "ExamSet",
            EntityId = sessionSet.ExamSetId,
            NewValues = JsonSerializer.Serialize(new
            {
                Action = "REVOKED",
                Notes = reason,
                SessionSetId = sessionSet.Id,
                sessionSet.SessionId,
                sessionSet.ExamSetId,
                SetCode = sessionSet.ExamSet?.SetCode,
                RevokedAt = now
            }),
            CreatedAt = now
        });

        await db.SaveChangesAsync(ct);

        return Result<object>.Success(new
        {
            SessionSetId = sessionSet.Id,
            sessionSet.ExamSetId,
            RevokedAt = now
        });
    }
}
