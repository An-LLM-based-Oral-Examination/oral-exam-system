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
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;

/// <summary>
/// Handler truy vấn danh sách kỳ thi thật (OfficialExamSession) có lọc theo môn, học kỳ, đợt FE/RE và trạng thái.
/// Áp dụng fail-closed role scoping theo vai trò đã xác thực trong DB.
/// </summary>
public sealed class GetOfficialExamSessionsQueryHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<GetOfficialExamSessionsQuery, Result<List<OfficialExamSessionResponse>>>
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

    public async Task<Result<List<OfficialExamSessionResponse>>> Handle(
        GetOfficialExamSessionsQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<List<OfficialExamSessionResponse>>.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<List<OfficialExamSessionResponse>>.Failure(OfficialExamErrors.Forbidden);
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
            return Result<List<OfficialExamSessionResponse>>.Failure(OfficialExamErrors.Forbidden);
        }

        var query = _context.OfficialExamSessions.AsNoTracking().AsQueryable();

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

            query = query.Where(s => ownedCourseIds.Contains(s.CourseId));
        }
        else if (string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase))
        {
            var assignedCourseIds = _context.CourseLecturers
                .AsNoTracking()
                .Where(cl =>
                    cl.LecturerUserId == actor.Id
                    && cl.IsActive
                    && cl.Course != null
                    && cl.Course.IsActive
                    && (cl.CourseOffering == null || cl.CourseOffering.IsEnabled))
                .Select(cl => cl.CourseId)
                .Union(_context.Classes
                    .AsNoTracking()
                    .Where(c =>
                        c.LecturerId == actor.Id
                        && c.IsActive
                        && c.Course != null
                        && c.Course.IsActive
                        && (c.CourseOffering == null || c.CourseOffering.IsEnabled))
                    .Select(c => c.CourseId));

            var assignedShiftSessionIds = _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(sh => sh.Status.ToLower() != ExamShiftWindow.Cancelled
                    && (sh.ExaminerUserId == actor.Id || sh.ProctorUserId == actor.Id))
                .Select(sh => sh.SessionId);

            query = query.Where(s =>
                assignedCourseIds.Contains(s.CourseId)
                || assignedShiftSessionIds.Contains(s.Id));
        }
        else if (string.Equals(actor.Role, UserRole.Proctor, StringComparison.OrdinalIgnoreCase))
        {
            var proctorSessionIds = _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(sh => sh.Status.ToLower() != ExamShiftWindow.Cancelled && sh.ProctorUserId == actor.Id)
                .Select(sh => sh.SessionId);

            query = query.Where(s => proctorSessionIds.Contains(s.Id));
        }

        if (request.CourseId.HasValue && request.CourseId.Value != Guid.Empty)
        {
            query = query.Where(s => s.CourseId == request.CourseId.Value);
        }

        if (request.AcademicProgramId.HasValue && request.AcademicProgramId.Value != Guid.Empty)
        {
            var academicProgramId = request.AcademicProgramId.Value;
            query = query.Where(s => s.Course.AcademicProgramId == academicProgramId);
        }

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var normalizedStatus = request.Status.Trim().ToLowerInvariant();
            query = query.Where(s => s.Status.ToLower() == normalizedStatus);
        }

        if (!string.IsNullOrWhiteSpace(request.ExamAttemptType))
        {
            var normalizedAttempt = request.ExamAttemptType.Trim().ToUpperInvariant();
            if (!OfficialExamAttemptType.IsValid(normalizedAttempt))
            {
                return Result<List<OfficialExamSessionResponse>>.Failure(
                    "BAD_REQUEST: Loại đợt thi (examAttemptType) chỉ chấp nhận FE hoặc RE.");
            }

            query = query.Where(s => s.ExamAttemptType == normalizedAttempt);
        }

        var rawSessions = await query
            .OrderByDescending(s => s.ExamDate)
            .ThenByDescending(s => s.CreatedAt)
            .Select(s => new
            {
                s.Id,
                s.CourseId,
                s.ExamStructureId,
                s.Title,
                s.ExamDate,
                s.Status,
                s.SemesterId,
                s.ExamAttemptType,
                s.ExamDistributionMode,
                s.RequiredSetCount,
                s.ReusePercent,
                s.PreparationDeadline,
                s.PreparationRequestedAt,
                s.HandedOverAt
            })
            .ToListAsync(cancellationToken);

        var courseIds = rawSessions.Select(s => s.CourseId).Distinct().ToList();
        var coursesById = courseIds.Count == 0
            ? new Dictionary<Guid, (string Code, string Name, Guid SemesterId, bool HasFollowUp, int MaxFollowUpQuestions, string ExamInputMode, int TranscriptBufferSeconds, Guid? AcademicProgramId, string? AcademicProgramCode, string? AcademicProgramName)>()
            : (await _context.Courses
                .AsNoTracking()
                .Where(c => courseIds.Contains(c.Id))
                .Select(c => new
                {
                    c.Id,
                    c.Code,
                    c.Name,
                    c.SemesterId,
                    c.HasFollowUp,
                    c.MaxFollowUpQuestions,
                    c.ExamInputMode,
                    c.TranscriptBufferSeconds,
                    c.AcademicProgramId,
                    AcademicProgramCode = c.AcademicProgram != null ? c.AcademicProgram.Code : null,
                    AcademicProgramName = c.AcademicProgram != null ? c.AcademicProgram.Name : null
                })
                .ToListAsync(cancellationToken))
                .ToDictionary(c => c.Id, c => (c.Code, c.Name, c.SemesterId, c.HasFollowUp, c.MaxFollowUpQuestions, c.ExamInputMode, c.TranscriptBufferSeconds, c.AcademicProgramId, c.AcademicProgramCode, c.AcademicProgramName));

        if (request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty)
        {
            var filterSemId = request.SemesterId.Value;
            rawSessions = rawSessions
                .Where(s =>
                    s.SemesterId == filterSemId
                    || (s.SemesterId == Guid.Empty
                        && coursesById.TryGetValue(s.CourseId, out var c)
                        && c.SemesterId == filterSemId))
                .ToList();
        }

        var sessionIds = rawSessions.Select(s => s.Id).ToList();

        var candidateIdsBySession = sessionIds.Count == 0
            ? new Dictionary<Guid, HashSet<Guid>>()
            : (await _context.OfficialExamCandidates
                .AsNoTracking()
                .Where(c => sessionIds.Contains(c.SessionId))
                .Select(c => new { c.SessionId, c.StudentId })
                .ToListAsync(cancellationToken))
                .GroupBy(c => c.SessionId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.StudentId).ToHashSet());

        var shifts = sessionIds.Count == 0
            ? []
            : await _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(sh => sessionIds.Contains(sh.SessionId) && sh.Status.ToLower() != ExamShiftWindow.Cancelled)
                .Select(sh => new
                {
                    sh.Id,
                    sh.SessionId,
                    sh.Status,
                    sh.StartTime,
                    sh.EndTime,
                    sh.IsExamPublished,
                    sh.GradingFinalizedAt
                })
                .ToListAsync(cancellationToken);

        var shiftToSession = shifts.ToDictionary(sh => sh.Id, sh => sh.SessionId);
        var shiftsBySession = shifts.GroupBy(sh => sh.SessionId).ToDictionary(g => g.Key, g => g.ToList());
        var shiftIds = shifts.Select(sh => sh.Id).ToList();

        var ticketRows = shiftIds.Count == 0
            ? []
            : await _context.StudentExamTickets
                .AsNoTracking()
                .Where(t => shiftIds.Contains(t.ShiftId))
                .Select(t => new
                {
                    t.ShiftId,
                    t.StudentId,
                    t.Status,
                    t.GradesPublishedAt,
                    t.CompensatedSeconds,
                    t.ExamDeadlineUtc
                })
                .ToListAsync(cancellationToken);

        var allocatedStudentsBySession = ticketRows
            .GroupBy(t => shiftToSession[t.ShiftId])
            .ToDictionary(g => g.Key, g => g.Select(x => x.StudentId).ToHashSet());

        var ticketsByShift = ticketRows
            .GroupBy(t => t.ShiftId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var activeSessionSets = sessionIds.Count == 0
            ? []
            : await _context.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => sessionIds.Contains(ss.SessionId) && ss.RevokedAt == null)
                .Select(ss => new { ss.SessionId, ss.StructureId })
                .ToListAsync(cancellationToken);

        var handedOverCountsBySession = activeSessionSets
            .GroupBy(ss => ss.SessionId)
            .ToDictionary(g => g.Key, g => g.Count());

        var structureIds = rawSessions
            .Where(s => s.ExamStructureId.HasValue)
            .Select(s => s.ExamStructureId!.Value)
            .Concat(activeSessionSets.Select(ss => ss.StructureId))
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        var structureDurationById = structureIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await _context.ExamStructures.AsNoTracking()
                .Where(es => structureIds.Contains(es.Id))
                .ToDictionaryAsync(es => es.Id, es => es.DurationMinutes, cancellationToken);

        var maxHandedOverDurationBySession = activeSessionSets
            .GroupBy(ss => ss.SessionId)
            .ToDictionary(
                g => g.Key,
                g => g
                    .Select(ss => structureDurationById.TryGetValue(ss.StructureId, out var d) ? (int?)d : null)
                    .Where(d => d.HasValue && d.Value > 0)
                    .Select(d => d!.Value)
                    .DefaultIfEmpty(0)
                    .Max());

        var activeBlueprintDurationByCourse = courseIds.Count == 0
            ? new Dictionary<Guid, int>()
            : (await _context.ExamStructures.AsNoTracking()
                .Where(es => courseIds.Contains(es.CourseId) && es.StructureKind == ExamStructureKind.Official && es.IsActive)
                .OrderByDescending(es => es.Version)
                .Select(es => new { es.CourseId, es.DurationMinutes })
                .ToListAsync(cancellationToken))
                .GroupBy(es => es.CourseId)
                .ToDictionary(g => g.Key, g => g.First().DurationMinutes);

        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var sessions = rawSessions.Select(s =>
        {
            var hasCourse = coursesById.TryGetValue(s.CourseId, out var course);
            Guid? resolvedSemesterId = s.SemesterId != Guid.Empty
                ? s.SemesterId
                : (hasCourse && course.SemesterId != Guid.Empty ? course.SemesterId : null);
            var candidates = candidateIdsBySession.GetValueOrDefault(s.Id);
            var allocated = allocatedStudentsBySession.GetValueOrDefault(s.Id);
            var candidateCount = candidates?.Count ?? 0;
            var allocatedCandidateCount = candidates is null || allocated is null
                ? 0
                : candidates.Count(allocated.Contains);

            var sessionShifts = shiftsBySession.GetValueOrDefault(s.Id) ?? [];
            var handedOverCount = handedOverCountsBySession.GetValueOrDefault(s.Id);
            int? blueprintDuration = s.ExamStructureId.HasValue && structureDurationById.TryGetValue(s.ExamStructureId.Value, out var sd)
                ? sd
                : (activeBlueprintDurationByCourse.TryGetValue(s.CourseId, out var cd) ? cd : null);
            var maxRequiredDuration = blueprintDuration;
            if (maxHandedOverDurationBySession.TryGetValue(s.Id, out var handedOverMaxDuration)
                && handedOverMaxDuration > 0
                && (!maxRequiredDuration.HasValue || handedOverMaxDuration > maxRequiredDuration.Value))
            {
                maxRequiredDuration = handedOverMaxDuration;
            }

            var hasMismatch = maxRequiredDuration.HasValue
                && maxRequiredDuration.Value > 0
                && sessionShifts.Any(sh => (sh.EndTime - sh.StartTime).TotalMinutes < maxRequiredDuration.Value);
            string? prepStatus = !s.PreparationRequestedAt.HasValue
                ? null
                : (handedOverCount >= (s.RequiredSetCount ?? 1) && handedOverCount > 0 ? "HANDED_OVER" : "REQUESTED");

            var stageShiftItems = sessionShifts
                .Select(sh =>
                {
                    var shTickets = ticketsByShift.GetValueOrDefault(sh.Id);
                    var assignedCount = shTickets?.Count ?? 0;
                    var isGradesPublished = shTickets is { Count: > 0 }
                        && shTickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue);
                    DateTime? maxCompensated = shTickets?
                        .Where(t => t.CompensatedSeconds > 0 && t.ExamDeadlineUtc.HasValue)
                        .Select(t => t.ExamDeadlineUtc)
                        .Max();
                    DateTime? extendedEnd = maxCompensated.HasValue && maxCompensated.Value > sh.EndTime
                        ? maxCompensated.Value
                        : sh.EndTime;

                    return new OfficialExamOperationalStageHelper.SessionShiftStageItem(
                        sh.Status,
                        sh.StartTime,
                        sh.EndTime,
                        extendedEnd,
                        sh.GradingFinalizedAt,
                        sh.IsExamPublished,
                        isGradesPublished,
                        assignedCount);
                })
                .ToList();

            var operationalStage = OfficialExamOperationalStageHelper.ResolveOperationalStage(
                s.Status,
                candidateCount,
                allocatedCandidateCount,
                prepStatus,
                handedOverCount,
                s.RequiredSetCount,
                stageShiftItems,
                nowUtc);

            var (pendingHours, isOverdueSla) = OfficialExamOperationalStageHelper.ComputeSessionPendingSla(
                s.Status,
                stageShiftItems,
                nowUtc);

            return new OfficialExamSessionResponse(
                s.Id,
                s.CourseId,
                s.ExamStructureId,
                s.Title,
                s.ExamDate,
                hasCourse && course.HasFollowUp,
                hasCourse ? course.MaxFollowUpQuestions : OfficialExamRules.DefaultFollowUpQuestions,
                hasCourse ? course.ExamInputMode : ExamInputMode.VoiceWithTranscriptEdit,
                hasCourse ? course.TranscriptBufferSeconds : 60,
                s.Status,
                resolvedSemesterId,
                string.IsNullOrWhiteSpace(s.ExamAttemptType) ? OfficialExamAttemptType.FinalExam : s.ExamAttemptType,
                hasCourse ? course.Code : null,
                hasCourse ? course.Name : null,
                candidateCount,
                allocatedCandidateCount,
                s.RequiredSetCount,
                s.ReusePercent,
                s.PreparationDeadline,
                prepStatus,
                handedOverCount,
                sessionShifts.Count,
                blueprintDuration,
                hasMismatch,
                ExamDistributionMode: s.ExamDistributionMode,
                AcademicProgramId: hasCourse ? course.AcademicProgramId : null,
                AcademicProgramCode: hasCourse ? course.AcademicProgramCode : null,
                AcademicProgramName: hasCourse ? course.AcademicProgramName : null,
                OperationalStage: operationalStage,
                PendingHours: pendingHours,
                IsOverdueSla: isOverdueSla);
        }).ToList();

        return Result<List<OfficialExamSessionResponse>>.Success(sessions);
    }
}
