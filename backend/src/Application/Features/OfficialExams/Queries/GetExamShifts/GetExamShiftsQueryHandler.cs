using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts;

/// <summary>
/// Handler truy vấn danh sách ca thi phòng Lab (RealExamSessionShift).
/// Áp dụng fail-closed role scoping và ẩn CertificateHash với người không có quyền hậu kiểm/khảo thí.
/// </summary>
public sealed class GetExamShiftsQueryHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<GetExamShiftsQuery, Result<List<ExamShiftResponse>>>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.ExaminationOfficer,
        UserRole.DepartmentHead,
        UserRole.Lecturer,
        UserRole.Proctor
    ];

    private readonly IApplicationDbContext _context = context;
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<List<ExamShiftResponse>>> Handle(
        GetExamShiftsQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<List<ExamShiftResponse>>.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<ExamShiftResponse>>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await _context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null ||
            !AllowedRoles.Contains(actor.Role, StringComparer.OrdinalIgnoreCase) ||
            !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<ExamShiftResponse>>.Failure(OfficialExamErrors.Forbidden);
        }

        var query = _context.RealExamSessionShifts.AsNoTracking().AsQueryable();

        if (string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
        {
            var ownedCourseIds = _context.Courses
                .AsNoTracking()
                .Where(c =>
                    (c.AcademicProgram != null && c.AcademicProgram.DepartmentHeadUserId == actor.Id)
                    || ((c.AcademicProgram == null
                        || c.AcademicProgram.DepartmentHeadUserId == null
                        || c.AcademicProgram.DepartmentHeadUserId == Guid.Empty)
                        && c.DepartmentHeadUserId == actor.Id))
                .Select(c => c.Id);

            var ownedSessionIds = _context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => ownedCourseIds.Contains(s.CourseId))
                .Select(s => s.Id);

            query = query.Where(sh => ownedSessionIds.Contains(sh.SessionId));
        }
        else if (string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(sh => sh.ExaminerUserId == actor.Id || sh.ProctorUserId == actor.Id);
        }
        else if (string.Equals(actor.Role, UserRole.Proctor, StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(sh => sh.ProctorUserId == actor.Id);
        }

        if (request.SessionId.HasValue && request.SessionId.Value != Guid.Empty)
        {
            query = query.Where(sh => sh.SessionId == request.SessionId.Value);
        }

        if (request.ProctorUserId.HasValue && request.ProctorUserId.Value != Guid.Empty)
        {
            query = query.Where(sh => sh.ProctorUserId == request.ProctorUserId.Value);
        }

        if (request.ExaminerUserId.HasValue && request.ExaminerUserId.Value != Guid.Empty)
        {
            query = query.Where(sh => sh.ExaminerUserId == request.ExaminerUserId.Value);
        }

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var normalizedStatus = request.Status.Trim().ToLowerInvariant();
            query = query.Where(sh => sh.Status.ToLower() == normalizedStatus);
        }

        if (request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty)
        {
            var semesterId = request.SemesterId.Value;
            query = query.Where(sh =>
                sh.Session != null
                && (sh.Session.SemesterId == semesterId
                    || (sh.Session.SemesterId == Guid.Empty && sh.Session.Course.SemesterId == semesterId)));
        }

        if (request.AcademicProgramId.HasValue && request.AcademicProgramId.Value != Guid.Empty)
        {
            var academicProgramId = request.AcademicProgramId.Value;
            query = query.Where(sh =>
                sh.Session != null && sh.Session.Course.AcademicProgramId == academicProgramId);
        }

        var rawShifts = await query
            .OrderByDescending(sh => sh.StartTime)
            .Select(sh => new
            {
                sh.Id,
                sh.SessionId,
                sh.ShiftName,
                sh.RoomLab,
                sh.OriginalStartTime,
                sh.OriginalEndTime,
                sh.StartTime,
                sh.EndTime,
                sh.ProctorUserId,
                sh.Status,
                sh.ExaminerUserId,
                ExaminerName = sh.ExaminerUser != null ? sh.ExaminerUser.FullName : null,
                ProctorName = sh.ProctorUser != null ? sh.ProctorUser.FullName : null,
                sh.MaxSeats,
                sh.IsExamPublished,
                sh.GradingFinalizedAt,
                IsGradesPublished = sh.StudentExamTickets.Any(t => t.Status == ExamTicketStatus.Published),
                GradesPublishedAt = sh.StudentExamTickets.Where(t => t.GradesPublishedAt != null).Max(t => t.GradesPublishedAt),
                sh.CertificateHash,
                sh.CheckInPhotoPolicy,
                sh.AllowMultipleDisplays,
                sh.EnforceUniqueDevice,
                sh.EnableKeyboardLockdown,
                sh.EnableFocusMonitoring,
                sh.PolicyVersion,
                AssignedTicketsCount = sh.StudentExamTickets.Count(),
                MaxCompensatedDeadline = sh.StudentExamTickets
                    .Where(t => t.CompensatedSeconds > 0 && t.ExamDeadlineUtc != null)
                    .Max(t => t.ExamDeadlineUtc)
            })
            .ToListAsync(cancellationToken);

        var sessionIds = rawShifts.Select(s => s.SessionId).Distinct().ToList();
        var sessionMetaRows = sessionIds.Count == 0
            ? []
            : await _context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => sessionIds.Contains(s.Id))
                .Select(s => new
                {
                    s.Id,
                    s.ExamAttemptType,
                    s.CourseId,
                    s.SemesterId,
                    CourseSemesterId = s.Course != null ? s.Course.SemesterId : Guid.Empty,
                    s.ExamStructureId
                })
                .ToListAsync(cancellationToken);

        var attemptTypeBySession = sessionMetaRows.ToDictionary(
            s => s.Id,
            s => string.IsNullOrWhiteSpace(s.ExamAttemptType) ? OfficialExamAttemptType.FinalExam : s.ExamAttemptType);
        var courseIdBySession = sessionMetaRows.ToDictionary(s => s.Id, s => s.CourseId);
        var semesterIdBySession = sessionMetaRows.ToDictionary(
            s => s.Id,
            s => s.SemesterId != Guid.Empty
                ? (Guid?)s.SemesterId
                : (s.CourseSemesterId != Guid.Empty ? (Guid?)s.CourseSemesterId : null));

        var explicitStructureIds = sessionMetaRows
            .Where(s => s.ExamStructureId.HasValue && s.ExamStructureId.Value != Guid.Empty)
            .Select(s => s.ExamStructureId!.Value)
            .Distinct()
            .ToList();
        var explicitStructureDurations = explicitStructureIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await _context.ExamStructures
                .AsNoTracking()
                .Where(es => explicitStructureIds.Contains(es.Id))
                .ToDictionaryAsync(es => es.Id, es => es.DurationMinutes, cancellationToken);

        var handedOverMaxDurationBySession = sessionIds.Count == 0
            ? new Dictionary<Guid, int>()
            : (await _context.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => sessionIds.Contains(ss.SessionId) && ss.RevokedAt == null && ss.Structure != null)
                .Select(ss => new { ss.SessionId, ss.Structure!.DurationMinutes })
                .ToListAsync(cancellationToken))
                .GroupBy(x => x.SessionId)
                .ToDictionary(g => g.Key, g => g.Max(x => x.DurationMinutes));

        var boundDurationBySession = new Dictionary<Guid, int>();
        var unboundCourseIds = new HashSet<Guid>();
        foreach (var s in sessionMetaRows)
        {
            int? boundMinutes = null;
            if (s.ExamStructureId.HasValue
                && explicitStructureDurations.TryGetValue(s.ExamStructureId.Value, out var explicitDur)
                && explicitDur > 0)
            {
                boundMinutes = explicitDur;
            }
            if (handedOverMaxDurationBySession.TryGetValue(s.Id, out var hoDur) && hoDur > 0)
            {
                boundMinutes = boundMinutes.HasValue ? Math.Max(boundMinutes.Value, hoDur) : hoDur;
            }

            if (boundMinutes.HasValue)
            {
                boundDurationBySession[s.Id] = boundMinutes.Value;
            }
            else if (s.CourseId != Guid.Empty)
            {
                unboundCourseIds.Add(s.CourseId);
            }
        }

        var advisoryDurationByCourse = unboundCourseIds.Count == 0
            ? new Dictionary<Guid, int>()
            : (await _context.ExamStructures
                .AsNoTracking()
                .Where(es => unboundCourseIds.Contains(es.CourseId)
                    && es.StructureKind == ExamStructureKind.Official
                    && es.IsActive)
                .OrderByDescending(es => es.Version)
                .Select(es => new { es.CourseId, es.DurationMinutes })
                .ToListAsync(cancellationToken))
                .GroupBy(es => es.CourseId)
                .Where(g => g.First().DurationMinutes > 0)
                .ToDictionary(g => g.Key, g => g.First().DurationMinutes);

        var overlapCountByShiftId = new Dictionary<Guid, int>();
        var isProctorRole = string.Equals(actor.Role, UserRole.Proctor, StringComparison.OrdinalIgnoreCase);
        var examinerShiftIds = isProctorRole
            ? []
            : rawShifts
                .Where(sh => sh.ExaminerUserId.HasValue && sh.ExaminerUserId.Value != Guid.Empty && sh.AssignedTicketsCount > 0)
                .Select(sh => sh.Id)
                .ToList();

        if (examinerShiftIds.Count > 0)
        {
            var shiftTicketStudents = await _context.StudentExamTickets
                .AsNoTracking()
                .Where(t => examinerShiftIds.Contains(t.ShiftId))
                .Select(t => new { t.ShiftId, t.StudentId })
                .ToListAsync(cancellationToken);

            var distinctTicketStudentIds = shiftTicketStudents.Select(t => t.StudentId).Distinct().ToList();
            var relevantCourseIds = courseIdBySession.Values.Where(id => id != Guid.Empty).Distinct().ToList();
            var relevantExaminerIds = rawShifts
                .Where(sh => sh.ExaminerUserId.HasValue && sh.ExaminerUserId.Value != Guid.Empty)
                .Select(sh => sh.ExaminerUserId!.Value)
                .Distinct()
                .ToList();

            if (distinctTicketStudentIds.Count > 0 && relevantCourseIds.Count > 0 && relevantExaminerIds.Count > 0)
            {
                var teachingRows = await (
                    from enrollment in _context.ClassEnrollments.AsNoTracking()
                    join cls in _context.Classes.AsNoTracking() on enrollment.ClassId equals cls.Id
                    where distinctTicketStudentIds.Contains(enrollment.StudentId)
                        && enrollment.Status == "enrolled"
                        && cls.IsActive
                        && relevantCourseIds.Contains(cls.CourseId)
                        && cls.LecturerId.HasValue
                        && relevantExaminerIds.Contains(cls.LecturerId.Value)
                    select new
                    {
                        enrollment.StudentId,
                        cls.CourseId,
                        cls.SemesterId,
                        LecturerId = cls.LecturerId!.Value
                    })
                    .ToListAsync(cancellationToken);

                var studentsByShift = shiftTicketStudents
                    .GroupBy(x => x.ShiftId)
                    .ToDictionary(g => g.Key, g => g.Select(x => x.StudentId).ToHashSet());

                foreach (var sh in rawShifts)
                {
                    if (!sh.ExaminerUserId.HasValue
                        || sh.ExaminerUserId.Value == Guid.Empty
                        || !studentsByShift.TryGetValue(sh.Id, out var shiftStudents)
                        || shiftStudents.Count == 0
                        || !courseIdBySession.TryGetValue(sh.SessionId, out var shCourseId)
                        || shCourseId == Guid.Empty)
                    {
                        continue;
                    }

                    var shSemesterId = semesterIdBySession.GetValueOrDefault(sh.SessionId);
                    var count = teachingRows
                        .Where(row =>
                            row.CourseId == shCourseId
                            && row.LecturerId == sh.ExaminerUserId.Value
                            && shiftStudents.Contains(row.StudentId)
                            && (!shSemesterId.HasValue || row.SemesterId == Guid.Empty || row.SemesterId == shSemesterId.Value))
                        .Select(row => row.StudentId)
                        .Distinct()
                        .Count();

                    if (count > 0)
                    {
                        overlapCountByShiftId[sh.Id] = count;
                    }
                }
            }
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var canAlwaysViewCertificateHash =
            string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase)
            || string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);

        var shifts = rawShifts.Select(sh =>
        {
            var attemptType = attemptTypeBySession.GetValueOrDefault(sh.SessionId, OfficialExamAttemptType.FinalExam);
            var remainingSeats = Math.Max(0, sh.MaxSeats - sh.AssignedTicketsCount);
            var canViewCertificateHash = canAlwaysViewCertificateHash
                || (string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase)
                    && sh.ExaminerUserId.HasValue
                    && sh.ExaminerUserId.Value == actor.Id);

            string? bufferWarning = null;
            if (!string.Equals(sh.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase)
                && !sh.IsGradesPublished
                && sh.StartTime != default
                && sh.EndTime > sh.StartTime)
            {
                var durationMinutes = (sh.EndTime - sh.StartTime).TotalMinutes;
                if (boundDurationBySession.TryGetValue(sh.SessionId, out var boundMinutes))
                {
                    bufferWarning = durationMinutes < boundMinutes
                        ? ExamPaperRules.BuildShortShiftDurationHumanMessage(durationMinutes, boundMinutes)
                        : ExamPaperRules.BuildBufferWarning(durationMinutes, boundMinutes);
                }
                else if (courseIdBySession.TryGetValue(sh.SessionId, out var courseId)
                    && advisoryDurationByCourse.TryGetValue(courseId, out var advisoryMinutes))
                {
                    bufferWarning = ExamPaperRules.BuildAdvisoryBufferWarning(durationMinutes, advisoryMinutes);
                }
            }

            DateTime? extendedEndTime = sh.MaxCompensatedDeadline.HasValue && sh.MaxCompensatedDeadline.Value > sh.EndTime
                ? sh.MaxCompensatedDeadline.Value
                : sh.EndTime;

            var (pendingHours, isOverdueSla) = OfficialExamOperationalStageHelper.ComputeShiftPendingSla(
                sh.Status,
                sh.IsGradesPublished,
                sh.EndTime,
                extendedEndTime,
                nowUtc);

            return new ExamShiftResponse(
                sh.Id,
                sh.SessionId,
                sh.ShiftName,
                sh.RoomLab,
                sh.StartTime,
                sh.EndTime,
                sh.ProctorUserId,
                sh.Status,
                sh.ExaminerUserId,
                sh.ExaminerName,
                sh.ProctorName,
                sh.MaxSeats,
                sh.IsExamPublished,
                sh.IsGradesPublished,
                sh.GradesPublishedAt,
                canViewCertificateHash ? sh.CertificateHash : null,
                attemptType,
                sh.AssignedTicketsCount,
                remainingSeats,
                sh.CheckInPhotoPolicy,
                sh.AllowMultipleDisplays,
                sh.EnforceUniqueDevice,
                sh.EnableKeyboardLockdown,
                sh.PolicyVersion,
                sh.EnableFocusMonitoring,
                GradingFinalizedAt: sh.GradingFinalizedAt,
                OriginalStartTime: sh.OriginalStartTime,
                OriginalEndTime: sh.OriginalEndTime,
                ExtendedEndTime: extendedEndTime,
                BufferWarning: bufferWarning,
                ExaminerTeachingOverlapCount: overlapCountByShiftId.GetValueOrDefault(sh.Id, 0),
                PendingHours: pendingHours,
                IsOverdueSla: isOverdueSla);
        }).ToList();

        return Result<List<ExamShiftResponse>>.Success(shifts);
    }
}
