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
public sealed class GetExamShiftsQueryHandler(IApplicationDbContext context)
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
                .Select(s => new { s.Id, s.ExamAttemptType, s.CourseId, s.ExamStructureId })
                .ToListAsync(cancellationToken);

        var attemptTypeBySession = sessionMetaRows.ToDictionary(
            s => s.Id,
            s => string.IsNullOrWhiteSpace(s.ExamAttemptType) ? OfficialExamAttemptType.FinalExam : s.ExamAttemptType);
        var courseIdBySession = sessionMetaRows.ToDictionary(s => s.Id, s => s.CourseId);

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
                ExtendedEndTime: sh.MaxCompensatedDeadline.HasValue && sh.MaxCompensatedDeadline.Value > sh.EndTime
                    ? sh.MaxCompensatedDeadline.Value
                    : sh.EndTime,
                BufferWarning: bufferWarning);
        }).ToList();

        return Result<List<ExamShiftResponse>>.Success(shifts);
    }
}
