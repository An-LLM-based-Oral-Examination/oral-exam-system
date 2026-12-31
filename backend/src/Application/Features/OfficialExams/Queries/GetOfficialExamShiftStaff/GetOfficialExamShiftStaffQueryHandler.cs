using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamShiftStaff;

public sealed class GetOfficialExamShiftStaffQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetOfficialExamShiftStaffQuery, Result<OfficialExamShiftStaffResponse>>
{
    public async Task<Result<OfficialExamShiftStaffResponse>> Handle(
        GetOfficialExamShiftStaffQuery request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<OfficialExamShiftStaffResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var proctors = await context.Users
            .AsNoTracking()
            .Where(user => user.IsActive && (user.Role == UserRole.Proctor || user.Role == UserRole.Lecturer))
            .OrderBy(user => user.FullName)
            .ThenBy(user => user.Email)
            .Select(user => new OfficialExamShiftStaffMemberDto(
                user.Id,
                user.FullName,
                user.Email,
                user.Username,
                user.Role,
                string.IsNullOrWhiteSpace(user.Email)
                    ? (user.Role == UserRole.Lecturer ? "Giảng viên coi thi" : "Giám thị coi thi")
                    : user.Email,
                false,
                0,
                false))
            .ToListAsync(cancellationToken);

        Guid? courseId = request.CourseId.HasValue && request.CourseId.Value != Guid.Empty
            ? request.CourseId.Value
            : null;
        Guid? semesterId = request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty
            ? request.SemesterId.Value
            : null;
        Guid? sessionId = request.SessionId.HasValue && request.SessionId.Value != Guid.Empty
            ? request.SessionId.Value
            : null;
        Guid? shiftId = request.ShiftId.HasValue && request.ShiftId.Value != Guid.Empty
            ? request.ShiftId.Value
            : null;

        if (shiftId.HasValue)
        {
            var shiftMeta = await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == shiftId.Value)
                .Select(s => new
                {
                    s.Id,
                    s.SessionId,
                    CourseId = s.Session != null ? (Guid?)s.Session.CourseId : null,
                    SessionSemesterId = s.Session != null ? (Guid?)s.Session.SemesterId : null,
                    CourseSemesterId = s.Session != null && s.Session.Course != null ? (Guid?)s.Session.Course.SemesterId : null
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (shiftMeta is null)
            {
                return Result<OfficialExamShiftStaffResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
            }

            if (!sessionId.HasValue && shiftMeta.SessionId != Guid.Empty)
            {
                sessionId = shiftMeta.SessionId;
            }

            if (!courseId.HasValue && shiftMeta.CourseId.HasValue && shiftMeta.CourseId.Value != Guid.Empty)
            {
                courseId = shiftMeta.CourseId.Value;
            }

            if (!semesterId.HasValue)
            {
                if (shiftMeta.SessionSemesterId.HasValue && shiftMeta.SessionSemesterId.Value != Guid.Empty)
                {
                    semesterId = shiftMeta.SessionSemesterId.Value;
                }
                else if (shiftMeta.CourseSemesterId.HasValue && shiftMeta.CourseSemesterId.Value != Guid.Empty)
                {
                    semesterId = shiftMeta.CourseSemesterId.Value;
                }
            }
        }

        if (sessionId.HasValue && (!courseId.HasValue || !semesterId.HasValue || !shiftId.HasValue))
        {
            var sessionMeta = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == sessionId.Value)
                .Select(s => new
                {
                    s.Id,
                    s.CourseId,
                    s.SemesterId,
                    CourseSemesterId = s.Course != null ? (Guid?)s.Course.SemesterId : null
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (sessionMeta is null)
            {
                return Result<OfficialExamShiftStaffResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
            }

            if (!courseId.HasValue && sessionMeta.CourseId != Guid.Empty)
            {
                courseId = sessionMeta.CourseId;
            }

            if (!semesterId.HasValue)
            {
                if (sessionMeta.SemesterId != Guid.Empty)
                {
                    semesterId = sessionMeta.SemesterId;
                }
                else if (sessionMeta.CourseSemesterId.HasValue && sessionMeta.CourseSemesterId.Value != Guid.Empty)
                {
                    semesterId = sessionMeta.CourseSemesterId.Value;
                }
            }
        }

        var examiners = await ResolveExaminersAsync(courseId, semesterId, sessionId, shiftId, cancellationToken);
        if (!examiners.IsSuccess)
        {
            return Result<OfficialExamShiftStaffResponse>.Failure(examiners.Error);
        }

        return Result<OfficialExamShiftStaffResponse>.Success(
            new OfficialExamShiftStaffResponse(proctors, examiners.Value));
    }

    private async Task<Result<IReadOnlyList<OfficialExamShiftStaffMemberDto>>> ResolveExaminersAsync(
        Guid? courseId,
        Guid? semesterId,
        Guid? sessionId,
        Guid? shiftId,
        CancellationToken cancellationToken)
    {
        if (!courseId.HasValue)
        {
            var allLecturers = await context.Users
                .AsNoTracking()
                .Where(user => user.IsActive && user.Role == UserRole.Lecturer)
                .OrderBy(user => user.FullName)
                .ThenBy(user => user.Email)
                .Select(user => new OfficialExamShiftStaffMemberDto(
                    user.Id,
                    user.FullName,
                    user.Email,
                    user.Username,
                    user.Role,
                    string.IsNullOrWhiteSpace(user.Email) ? "Giảng viên" : user.Email,
                    false,
                    0,
                    false))
                .ToListAsync(cancellationToken);

            return Result<IReadOnlyList<OfficialExamShiftStaffMemberDto>>.Success(allLecturers);
        }

        var course = await context.Courses
            .AsNoTracking()
            .Where(item => item.Id == courseId.Value)
            .Select(item => new
            {
                item.Id,
                item.Code,
                item.SemesterId,
                item.AcademicProgramId,
                ProgramCode = item.AcademicProgram != null ? item.AcademicProgram.Code : null
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (course is null)
        {
            return Result<IReadOnlyList<OfficialExamShiftStaffMemberDto>>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.CourseNotFound}");
        }

        var assignedLecturerIds = await context.CourseLecturers
            .AsNoTracking()
            .Where(cl =>
                cl.CourseId == course.Id
                && cl.IsActive
                && (!semesterId.HasValue || cl.SemesterId == null || cl.SemesterId == semesterId.Value)
                && (cl.CourseOffering == null
                    || (cl.CourseOffering.IsEnabled
                        && (!semesterId.HasValue || cl.CourseOffering.SemesterId == semesterId.Value))))
            .Select(cl => cl.LecturerUserId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var classLecturerIds = await context.Classes
            .AsNoTracking()
            .Where(cls =>
                cls.CourseId == course.Id
                && cls.IsActive
                && cls.LecturerId.HasValue
                && (!semesterId.HasValue || cls.SemesterId == Guid.Empty || cls.SemesterId == semesterId.Value)
                && (cls.CourseOffering == null
                    || (cls.CourseOffering.IsEnabled
                        && (!semesterId.HasValue || cls.CourseOffering.SemesterId == semesterId.Value))))
            .Select(cls => cls.LecturerId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

        var courseAssignedIds = assignedLecturerIds
            .Concat(classLecturerIds)
            .Where(id => id != Guid.Empty)
            .ToHashSet();

        var sameProgramLecturerIds = new HashSet<Guid>();
        if (course.AcademicProgramId.HasValue)
        {
            var programCourseIds = await context.Courses
                .AsNoTracking()
                .Where(c => c.IsActive && c.AcademicProgramId == course.AcademicProgramId.Value && c.Id != course.Id)
                .Select(c => c.Id)
                .ToListAsync(cancellationToken);

            if (programCourseIds.Count > 0)
            {
                var fromAssignments = await context.CourseLecturers
                    .AsNoTracking()
                    .Where(cl =>
                        cl.IsActive
                        && programCourseIds.Contains(cl.CourseId)
                        && (!semesterId.HasValue || cl.SemesterId == null || cl.SemesterId == semesterId.Value)
                        && (cl.CourseOffering == null
                            || (cl.CourseOffering.IsEnabled
                                && (!semesterId.HasValue || cl.CourseOffering.SemesterId == semesterId.Value))))
                    .Select(cl => cl.LecturerUserId)
                    .Distinct()
                    .ToListAsync(cancellationToken);

                var fromClasses = await context.Classes
                    .AsNoTracking()
                    .Where(cls =>
                        cls.IsActive
                        && cls.LecturerId.HasValue
                        && programCourseIds.Contains(cls.CourseId)
                        && (!semesterId.HasValue || cls.SemesterId == Guid.Empty || cls.SemesterId == semesterId.Value)
                        && (cls.CourseOffering == null
                            || (cls.CourseOffering.IsEnabled
                                && (!semesterId.HasValue || cls.CourseOffering.SemesterId == semesterId.Value))))
                    .Select(cls => cls.LecturerId!.Value)
                    .Distinct()
                    .ToListAsync(cancellationToken);

                foreach (var id in fromAssignments.Concat(fromClasses))
                {
                    if (id != Guid.Empty && !courseAssignedIds.Contains(id))
                    {
                        sameProgramLecturerIds.Add(id);
                    }
                }
            }
        }

        var scopedIds = courseAssignedIds
            .Concat(sameProgramLecturerIds)
            .Distinct()
            .ToList();

        // Giám khảo chấm thi CHỈ chấp nhận tài khoản Giảng viên (lecturer) đang hoạt động;
        // tuyệt đối không đưa Trưởng bộ môn (department_head) hay Giám thị (proctor) vào danh sách.
        var scopedUsers = scopedIds.Count == 0
            ? []
            : await context.Users
                .AsNoTracking()
                .Where(user =>
                    scopedIds.Contains(user.Id)
                    && user.IsActive
                    && user.Role == UserRole.Lecturer)
                .Select(user => new { user.Id, user.FullName, user.Email, user.Username, user.Role })
                .ToListAsync(cancellationToken);

        var targetStudentIds = new HashSet<Guid>();
        if (shiftId.HasValue)
        {
            var shiftTicketStudents = await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => t.ShiftId == shiftId.Value)
                .Select(t => t.StudentId)
                .Distinct()
                .ToListAsync(cancellationToken);

            foreach (var studentId in shiftTicketStudents)
            {
                if (studentId != Guid.Empty)
                {
                    targetStudentIds.Add(studentId);
                }
            }
        }

        if (targetStudentIds.Count == 0 && sessionId.HasValue)
        {
            var sessionCandidateStudents = await context.OfficialExamCandidates
                .AsNoTracking()
                .Where(c => c.SessionId == sessionId.Value)
                .Select(c => c.StudentId)
                .Distinct()
                .ToListAsync(cancellationToken);

            foreach (var studentId in sessionCandidateStudents)
            {
                if (studentId != Guid.Empty)
                {
                    targetStudentIds.Add(studentId);
                }
            }
        }

        var overlapCountByLecturer = new Dictionary<Guid, int>();
        if (targetStudentIds.Count > 0 && scopedUsers.Count > 0)
        {
            var effectiveSemesterId = semesterId
                ?? (course.SemesterId != Guid.Empty ? course.SemesterId : (Guid?)null);
            var activeLecturerIds = scopedUsers.Select(u => u.Id).ToList();

            var overlapRows = await (
                from enrollment in context.ClassEnrollments.AsNoTracking()
                join cls in context.Classes.AsNoTracking() on enrollment.ClassId equals cls.Id
                where cls.CourseId == course.Id
                    && cls.IsActive
                    && cls.LecturerId.HasValue
                    && activeLecturerIds.Contains(cls.LecturerId.Value)
                    && (!effectiveSemesterId.HasValue || cls.SemesterId == Guid.Empty || cls.SemesterId == effectiveSemesterId.Value)
                    && enrollment.Status == "enrolled"
                    && targetStudentIds.Contains(enrollment.StudentId)
                select new { LecturerId = cls.LecturerId!.Value, enrollment.StudentId })
                .Distinct()
                .ToListAsync(cancellationToken);

            overlapCountByLecturer = overlapRows
                .GroupBy(x => x.LecturerId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.StudentId).Distinct().Count());
        }

        var programLabel = !string.IsNullOrWhiteSpace(course.ProgramCode)
            ? $"GV ngành {course.ProgramCode}"
            : "GV cùng ngành";

        var result = scopedUsers
            .Where(u => u.Role == UserRole.Lecturer)
            .GroupBy(u => u.Id)
            .Select(g => g.First())
            .Select(user =>
            {
                var isCourseAssigned = courseAssignedIds.Contains(user.Id);
                var fallbackLabel = isCourseAssigned ? $"GV môn {course.Code}" : programLabel;
                var overlapCount = overlapCountByLecturer.GetValueOrDefault(user.Id, 0);
                var hasOverlap = overlapCount > 0;
                var baseDetail = string.IsNullOrWhiteSpace(user.Email)
                    ? fallbackLabel
                    : $"{fallbackLabel} · {user.Email}";
                var detail = hasOverlap
                    ? $"{baseDetail} · Trùng lớp dạy ({overlapCount} SV)"
                    : baseDetail;

                return new OfficialExamShiftStaffMemberDto(
                    user.Id,
                    user.FullName,
                    user.Email,
                    user.Username,
                    user.Role,
                    detail,
                    isCourseAssigned,
                    overlapCount,
                    hasOverlap);
            })
            .OrderBy(item => item.TeachingClassOverlapCount == 0 ? 0 : 1)
            .ThenBy(item => item.IsCourseAssigned ? 0 : 1)
            .ThenBy(item => item.TeachingClassOverlapCount)
            .ThenBy(item => item.FullName, StringComparer.OrdinalIgnoreCase)
            .ThenBy(item => item.Email ?? string.Empty, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return Result<IReadOnlyList<OfficialExamShiftStaffMemberDto>>.Success(result);
    }
}
