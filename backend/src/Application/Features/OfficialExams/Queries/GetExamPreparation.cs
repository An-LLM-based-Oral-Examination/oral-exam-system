using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries;

public sealed record GetExamPreparationQuery(Guid? SessionId, Guid ActorId, string? ActorRole,
    Guid? ExamSetId = null, bool Duplicates = false, bool Detail = false) : IRequest<Result<object>>;

public sealed class GetExamPreparationQueryHandler(IApplicationDbContext db) : IRequestHandler<GetExamPreparationQuery, Result<object>>
{
    public async Task<Result<object>> Handle(GetExamPreparationQuery r, CancellationToken ct)
    {
        if (r.ActorRole is not (UserRole.DepartmentHead or UserRole.Lecturer or UserRole.ExaminationOfficer) ||
            !await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, r.ActorId, r.ActorRole, r.ActorRole, ct))
            return Result<object>.Failure(OfficialExamErrors.Forbidden);

        if (r.ExamSetId.HasValue)
        {
            var set = await db.ExamSets.AsNoTracking()
                .Include(x => x.ExamSetQuestions)
                .FirstOrDefaultAsync(x => x.Id == r.ExamSetId, ct);
            if (set is null) return Result<object>.Failure("NOT_FOUND: Không tìm thấy bộ đề.");

            var isHandedOver = r.ActorRole == UserRole.ExaminationOfficer
                && await db.OfficialExamSessionSets.AsNoTracking()
                    .AnyAsync(ss => ss.ExamSetId == set.Id && ss.RevokedAt == null, ct);

            if (!await OfficialExamAuthorization.CanAccessCourseForExamSetAsync(db, set.CourseId, r.ActorId, r.ActorRole, true, ct) ||
                (r.ActorRole == UserRole.Lecturer && set.CreatedBy != r.ActorId) ||
                (r.ActorRole == UserRole.ExaminationOfficer && !isHandedOver) ||
                (r.ActorRole == UserRole.DepartmentHead && set.Status == ExamSetStatus.Draft && set.CreatedBy != r.ActorId))
                return Result<object>.Failure(OfficialExamErrors.Forbidden);

            if (r.Duplicates)
            {
                if (r.ActorRole == UserRole.Lecturer) return Result<object>.Failure(OfficialExamErrors.Forbidden);
                return Result<object>.Success(await ExamPaperRules.Duplicates(db, set, ct));
            }

            if (r.Detail)
            {
                var detail = await new GetExamSetByIdQueryHandler(db).Handle(
                    new GetExamSetByIdQuery(set.Id, r.ActorId, r.ActorRole, IncludeInactive: false), ct);
                return detail.IsSuccess
                    ? Result<object>.Success(detail.Value)
                    : Result<object>.Failure(detail.Error);
            }

            var logs = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityName == "ExamSet" && a.EntityId == set.Id)
                .OrderByDescending(a => a.CreatedAt)
                .ToListAsync(ct);

            var history = logs.Select((log, idx) =>
            {
                string? notes = null;
                int sequence = logs.Count - idx;
                string action = log.Action;
                if (!string.IsNullOrWhiteSpace(log.NewValues))
                {
                    try
                    {
                        using var doc = JsonDocument.Parse(log.NewValues);
                        if (doc.RootElement.TryGetProperty("Sequence", out var seqEl) && seqEl.TryGetInt32(out var parsedSeq))
                            sequence = parsedSeq;
                        if (doc.RootElement.TryGetProperty("Action", out var actEl) && actEl.ValueKind == JsonValueKind.String)
                            action = actEl.GetString() ?? action;
                        if (doc.RootElement.TryGetProperty("Notes", out var notesEl) && notesEl.ValueKind == JsonValueKind.String)
                            notes = notesEl.GetString();
                    }
                    catch (JsonException)
                    {
                        // Bỏ qua nếu log không phải JSON
                    }
                }

                return new
                {
                    log.Id,
                    Sequence = sequence,
                    Action = action,
                    ActorId = log.UserId,
                    log.CreatedAt,
                    Notes = notes,
                    Snapshot = log.NewValues
                };
            }).ToList();

            return Result<object>.Success(history);
        }

        var sessionsQuery = db.OfficialExamSessions.AsNoTracking()
            .Where(x => x.PreparationRequestedAt != null);
        if (r.SessionId.HasValue) sessionsQuery = sessionsQuery.Where(x => x.Id == r.SessionId);

        var candidates = await sessionsQuery
            .Select(x => new { x.Id, x.CourseId })
            .ToListAsync(ct);

        List<Guid> visible;
        if (candidates.Count == 0)
        {
            visible = [];
        }
        else if (r.ActorRole == UserRole.ExaminationOfficer)
        {
            visible = candidates.Select(c => c.Id).ToList();
        }
        else if (r.ActorRole == UserRole.DepartmentHead)
        {
            var candidateCourseIds = candidates.Select(c => c.CourseId).Distinct().ToList();
            var ownedCourseIds = (await db.Courses.AsNoTracking()
                .Include(c => c.AcademicProgram)
                .Where(c => candidateCourseIds.Contains(c.Id))
                .ToListAsync(ct))
                .Where(c => AcademicCourseOwnership.IsOwnedBy(c, r.ActorId))
                .Select(c => c.Id)
                .ToHashSet();

            visible = candidates
                .Where(s => ownedCourseIds.Contains(s.CourseId))
                .Select(s => s.Id)
                .ToList();
        }
        else
        {
            var candidateSessionIds = candidates.Select(c => c.Id).ToList();
            var assignedSessionIds = (await db.ExamAuthoringAssignments.AsNoTracking()
                .Where(a => a.SessionId.HasValue && candidateSessionIds.Contains(a.SessionId.Value) && a.LecturerId == r.ActorId)
                .Select(a => a.SessionId!.Value)
                .Distinct()
                .ToListAsync(ct))
                .ToHashSet();

            var assignedCourseIds = candidates
                .Where(c => assignedSessionIds.Contains(c.Id))
                .Select(c => c.CourseId)
                .Distinct()
                .ToList();

            var lecturerCourseIds = assignedCourseIds.Count == 0
                ? new HashSet<Guid>()
                : (await db.CourseLecturers.AsNoTracking()
                    .Where(cl =>
                        assignedCourseIds.Contains(cl.CourseId)
                        && cl.LecturerUserId == r.ActorId
                        && cl.IsActive
                        && cl.Course != null
                        && cl.Course.IsActive
                        && (cl.CourseOffering == null || cl.CourseOffering.IsEnabled))
                    .Select(cl => cl.CourseId)
                    .Distinct()
                    .ToListAsync(ct))
                    .ToHashSet();

            var remainingCourseIds = assignedCourseIds.Where(id => !lecturerCourseIds.Contains(id)).ToList();
            if (remainingCourseIds.Count > 0)
            {
                var classCourseIds = await db.Classes.AsNoTracking()
                    .Where(c =>
                        remainingCourseIds.Contains(c.CourseId)
                        && c.LecturerId == r.ActorId
                        && c.IsActive
                        && c.Course != null
                        && c.Course.IsActive
                        && (c.CourseOffering == null || c.CourseOffering.IsEnabled))
                    .Select(c => c.CourseId)
                    .Distinct()
                    .ToListAsync(ct);
                lecturerCourseIds.UnionWith(classCourseIds);
            }

            visible = candidates
                .Where(s => assignedSessionIds.Contains(s.Id) && lecturerCourseIds.Contains(s.CourseId))
                .Select(s => s.Id)
                .ToList();
        }

        if (r.SessionId.HasValue && visible.Count == 0 && r.ActorRole != UserRole.ExaminationOfficer)
            return Result<object>.Failure(OfficialExamErrors.Forbidden);
        if (visible.Count == 0)
            return Result<object>.Success(Array.Empty<object>());

        var visibleSessions = await db.OfficialExamSessions.AsNoTracking()
            .Include(x => x.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(x => x.Semester)
            .Include(x => x.ExamStructure)
            .Where(x => visible.Contains(x.Id))
            .OrderByDescending(x => x.PreparationRequestedAt)
            .ToListAsync(ct);

        var visibleIds = visibleSessions.Select(x => x.Id).ToList();
        var visibleCourseIds = visibleSessions.Select(x => x.CourseId).Distinct().ToList();
        var visibleSemesterIds = visibleSessions.Select(x => x.SemesterId).Distinct().ToList();

        var activeBlueprintByCourse = (await db.ExamStructures.AsNoTracking()
            .Where(s => visibleCourseIds.Contains(s.CourseId) && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .OrderByDescending(s => s.Version)
            .ToListAsync(ct))
            .GroupBy(s => s.CourseId)
            .ToDictionary(g => g.Key, g => g.First());

        var shiftsBySession = (await ExamPaperRules.ActiveRooms(db, visibleIds)
            .ToListAsync(ct))
            .GroupBy(x => x.SessionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var candidateCountBySession = await db.OfficialExamCandidates.AsNoTracking()
            .Where(c => visibleIds.Contains(c.SessionId))
            .GroupBy(c => c.SessionId)
            .Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        var handedOverRawBySession = (await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => visibleIds.Contains(ss.SessionId) && ss.RevokedAt == null)
            .OrderBy(ss => ss.HandedOverAt)
            .ThenBy(ss => ss.ExamSet.SetCode)
            .Select(ss => new
            {
                ss.SessionId,
                ss.Id,
                ss.ExamSetId,
                ss.ExamSet.SetCode,
                ss.StructureId,
                StructureVersion = ss.Structure.Version,
                StructureDurationMinutes = ss.Structure.DurationMinutes,
                ss.SourceType,
                ss.HandedOverAt,
                TicketCount = ss.StudentExamTickets.Count()
            })
            .ToListAsync(ct))
            .GroupBy(x => x.SessionId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var officialSetsByCourse = (await db.ExamSets.AsNoTracking()
            .Where(e => visibleCourseIds.Contains(e.CourseId) && e.IsActive && e.Status == ExamSetStatus.Official)
            .Select(e => new { e.CourseId, e.Id, e.StructureId })
            .ToListAsync(ct))
            .GroupBy(e => e.CourseId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var semesterActiveSessionSets = await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => visibleCourseIds.Contains(ss.CourseId)
                && visibleSemesterIds.Contains(ss.SemesterId)
                && ss.RevokedAt == null)
            .Select(ss => new { ss.CourseId, ss.SemesterId, ss.SessionId, ss.ExamSetId })
            .ToListAsync(ct);

        var activeSessionSetsByCourseSemester = semesterActiveSessionSets
            .GroupBy(x => (x.CourseId, x.SemesterId))
            .ToDictionary(g => g.Key, g => g.ToList());

        var assignmentsRaw = await db.ExamAuthoringAssignments.AsNoTracking()
            .Include(a => a.Structure)
                .ThenInclude(s => s.Slots)
            .Include(a => a.Lecturer)
            .Where(a => a.SessionId.HasValue && visibleIds.Contains(a.SessionId.Value)
                && (r.ActorRole != UserRole.Lecturer || a.LecturerId == r.ActorId))
            .ToListAsync(ct);

        var assignmentIds = assignmentsRaw.Select(a => a.Id).ToList();
        var returnedAssignments = await ExamPaperRules.ReturnedAssignmentsAsync(db, assignmentIds, ct);
        var setStatsByAssignment = assignmentIds.Count == 0
            ? new Dictionary<Guid, List<(Guid Id, string Status)>>()
            : (await db.ExamSets.AsNoTracking()
                .Where(e => e.AssignmentId.HasValue && assignmentIds.Contains(e.AssignmentId.Value) && e.IsActive)
                .Select(e => new { AssignmentId = e.AssignmentId!.Value, e.Id, e.Status })
                .ToListAsync(ct))
                .GroupBy(x => x.AssignmentId)
                .ToDictionary(g => g.Key, g => g.Select(x => (x.Id, x.Status)).ToList());

        var result = visibleSessions.Select(x =>
        {
            var shifts = shiftsBySession.GetValueOrDefault(x.Id) ?? [];
            var activeShiftCount = shifts.Count;
            var maxShiftSeats = shifts.Count > 0 ? shifts.Max(s => s.MaxSeats) : 0;
            var candCount = candidateCountBySession.GetValueOrDefault(x.Id);
            var demand = ExamPaperRules.SetDemand(x.ExamDistributionMode, shifts, candCount);
            var requiredMinimum = x.ExamDistributionMode == ExamDistributionModes.UniquePerStudent && candCount > 0
                ? Math.Max(demand.Minimum, demand.Suggested)
                : demand.Minimum;
            var maxAllowed = ExamPaperRules.MaxAllowedSets(x.ExamDistributionMode, shifts, candCount);

            var sessionIsRevocable = string.Equals(x.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
                && !shifts.Any(sh => sh.IsExamPublished);

            var handedOverRaw = handedOverRawBySession.GetValueOrDefault(x.Id) ?? [];
            var handedOverSets = handedOverRaw
                .Select(ss => new SessionHandedOverSetDto(
                    ss.Id,
                    ss.ExamSetId,
                    ss.SetCode,
                    ss.StructureId,
                    ss.StructureVersion,
                    ss.SourceType,
                    ss.HandedOverAt,
                    ss.TicketCount,
                    sessionIsRevocable && ss.TicketCount == 0))
                .ToList();

            var activeCourseBlueprint = activeBlueprintByCourse.GetValueOrDefault(x.CourseId);
            var effectiveBlueprint = x.ExamStructure ?? activeCourseBlueprint;
            int? blueprintVersion = effectiveBlueprint?.Version;
            int? blueprintDurationMinutes = effectiveBlueprint?.DurationMinutes;
            var isUsingOutdatedBlueprint = activeCourseBlueprint is not null
                && effectiveBlueprint is not null
                && activeCourseBlueprint.Id != effectiveBlueprint.Id;
            int? maxHandedOverDurationMinutes = handedOverRaw.Count > 0
                ? handedOverRaw.Max(h => h.StructureDurationMinutes)
                : null;
            var effectiveRequiredDurationMinutes = (blueprintDurationMinutes, maxHandedOverDurationMinutes) switch
            {
                (int bp, int ho) => Math.Max(bp, ho),
                (int bp, null) => bp,
                (null, int ho) => ho,
                _ => (int?)null
            };
            var validShiftDurations = shifts
                .Where(sh => sh.StartTime != default && sh.EndTime != default)
                .Select(sh => (sh.EndTime - sh.StartTime).TotalMinutes)
                .ToList();
            var hasShiftDurationMismatch = effectiveRequiredDurationMinutes.HasValue
                && validShiftDurations.Any(d => d < effectiveRequiredDurationMinutes.Value);
            string? bufferWarning = null;
            if (effectiveRequiredDurationMinutes.HasValue && validShiftDurations.Count > 0)
            {
                var isBoundBlueprint = x.ExamStructure is not null || maxHandedOverDurationMinutes.HasValue;
                if (!isBoundBlueprint)
                {
                    bufferWarning = ExamPaperRules.BuildAdvisoryTightBufferWarning(
                        validShiftDurations,
                        effectiveRequiredDurationMinutes.Value);
                }
                else if (hasShiftDurationMismatch)
                {
                    bufferWarning = ExamPaperRules.BuildShortShiftDurationHumanMessage(
                        validShiftDurations.Min(),
                        effectiveRequiredDurationMinutes.Value);
                }
                else
                {
                    bufferWarning = ExamPaperRules.BuildTightBufferWarning(
                        validShiftDurations,
                        effectiveRequiredDurationMinutes.Value);
                }
            }

            var handedOverCount = handedOverSets.Count;
            var requiredSetCount = x.RequiredSetCount ?? 0;

            var courseOfficialSets = officialSetsByCourse.GetValueOrDefault(x.CourseId) ?? [];
            var usedInOtherSessionSameSemester = (activeSessionSetsByCourseSemester.GetValueOrDefault((x.CourseId, x.SemesterId)) ?? [])
                .Where(ss => ss.SessionId != x.Id)
                .Select(ss => ss.ExamSetId)
                .ToHashSet();
            var approvedSetCount = courseOfficialSets.Count(s =>
                !usedInOtherSessionSameSemester.Contains(s.Id)
                && (effectiveBlueprint is null || s.StructureId == effectiveBlueprint.Id));

            var sessionAssignments = assignmentsRaw.Where(a => a.SessionId == x.Id).ToList();
            var sessionHandedSetIds = handedOverSets.Select(v => v.ExamSetId).ToHashSet();

            var status = handedOverCount >= requiredSetCount && handedOverCount > 0 ? "HANDED_OVER"
                : approvedSetCount >= requiredSetCount && requiredSetCount > 0 ? "READY_FOR_HANDOVER"
                : sessionAssignments.Count > 0 ? "IN_PROGRESS"
                : effectiveBlueprint is not null ? "CONFIGURED"
                : "REQUESTED";

            return new
            {
                Id = x.Id,
                SessionId = x.Id,
                x.Title,
                x.CourseId,
                CourseCode = x.Course.Code,
                AcademicProgramCode = x.Course.AcademicProgram?.Code,
                x.SemesterId,
                SemesterCode = x.Semester?.Code ?? string.Empty,
                ExamStructureId = x.ExamStructureId ?? effectiveBlueprint?.Id,
                ActiveCourseBlueprintId = activeCourseBlueprint?.Id,
                ActiveCourseBlueprintVersion = activeCourseBlueprint?.Version,
                ActiveCourseBlueprintName = activeCourseBlueprint?.Name,
                IsUsingOutdatedBlueprint = isUsingOutdatedBlueprint,
                Status = status,
                ApprovedSetCount = approvedSetCount,
                HandedOverSetCount = handedOverCount,
                RequiredSetCount = requiredSetCount,
                x.ExamDistributionMode,
                CanUpdateRequiredSetCount = r.ActorRole == UserRole.ExaminationOfficer && sessionIsRevocable
                    && x.PreparationRequestedAt.HasValue,
                MinimumRequiredSetCount = Math.Max(requiredMinimum, handedOverCount),
                MaximumRequiredSetCount = maxAllowed,
                SuggestedRequiredSetCount = demand.Suggested,
                IsSetCountEstimate = demand.IsEstimate,
                ActiveShiftCount = activeShiftCount,
                MaxShiftSeats = maxShiftSeats,
                BlueprintVersion = blueprintVersion,
                BlueprintDurationMinutes = blueprintDurationMinutes,
                HasShiftDurationMismatch = hasShiftDurationMismatch,
                BufferWarning = bufferWarning,
                HandedOverSets = handedOverSets,
                x.ReusePercent,
                Deadline = x.PreparationDeadline,
                Notes = x.PreparationNotes,
                RequestedAt = x.PreparationRequestedAt,
                RequestedBy = x.PreparationRequestedBy,
                x.HandedOverAt,
                x.HandedOverBy,
                Assignments = sessionAssignments.Select(a =>
                {
                    var stats = setStatsByAssignment.GetValueOrDefault(a.Id) ?? [];
                    return new
                    {
                        a.Id,
                        a.LecturerId,
                        LecturerName = a.Lecturer?.FullName,
                        a.StructureId,
                        a.SetCount,
                        a.Deadline,
                        a.Notes,
                        a.AssignedAt,
                        a.AssignedBy,
                        Blueprint = new
                        {
                            a.Structure.Name,
                            a.Structure.Version,
                            a.Structure.TotalQuestions,
                            a.Structure.DurationMinutes,
                            a.Structure.EasyCount,
                            a.Structure.MediumCount,
                            a.Structure.HardCount,
                            CloIds = a.Structure.Slots.Where(sl => sl.CloId.HasValue).Select(sl => sl.CloId!.Value).Distinct().ToList()
                        },
                        Draft = stats.Count(s => s.Status == ExamSetStatus.Draft),
                        Pending = stats.Count(s => s.Status == ExamSetStatus.SubmittedForReview),
                        NeedsRevision = stats.Count(s => s.Status == ExamSetStatus.NeedsRevision),
                        Rejected = stats.Count(s => s.Status == ExamSetStatus.Rejected),
                        HasReturnedPapers = returnedAssignments.Contains(a.Id),
                        Approved = stats.Count(s => s.Status is ExamSetStatus.Official or ExamSetStatus.HandedOver),
                        HandedOver = stats.Count(s => sessionHandedSetIds.Contains(s.Id))
                    };
                }).ToList()
            };
        }).ToList();

        return Result<object>.Success(result);
    }
}
