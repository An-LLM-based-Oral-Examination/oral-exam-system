using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Queries.GetAppealAllocationProposal;

public sealed class GetAppealAllocationProposalQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetAppealAllocationProposalQuery, Result<AppealAllocationProposalDto>>
{
    private readonly IApplicationDbContext _context = context;

    public async Task<Result<AppealAllocationProposalDto>> Handle(
        GetAppealAllocationProposalQuery request,
        CancellationToken cancellationToken)
    {
        var actor = await AppealAuthorization.ActiveClaimedActorAsync(
            _context, request.ActorUserId, request.ActorRole, cancellationToken);
        if (actor is null || actor.Role != UserRole.ExaminationOfficer)
        {
            return Result<AppealAllocationProposalDto>.Failure(AppealAuthorization.Forbidden);
        }

        var hasSessionFilter = request.SessionId.HasValue && request.SessionId.Value != Guid.Empty;
        var hasCourseFilter = request.CourseId.HasValue && request.CourseId.Value != Guid.Empty;
        var hasSemesterFilter = request.SemesterId.HasValue && request.SemesterId.Value != Guid.Empty;
        var isUnscopedCall = !hasSessionFilter && !hasCourseFilter && !hasSemesterFilter;

        var appealQuery = _context.AppealRequests.AsNoTracking()
            .Include(a => a.Session)
                .ThenInclude(s => s!.Course)
            .Include(a => a.Student)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
                        .ThenInclude(sess => sess!.Course)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.ExaminerUser)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.LecturerAudit)
            .Where(a => a.Status == AppealStatus.SubmittedToExamOffice);

        if (hasSessionFilter)
        {
            var sid = request.SessionId!.Value;
            appealQuery = appealQuery.Where(a => a.SessionId == sid);
        }

        if (hasCourseFilter)
        {
            var cid = request.CourseId!.Value;
            appealQuery = appealQuery.Where(a =>
                (a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null && a.Ticket.Shift.Session.CourseId == cid)
                || (a.Session != null && a.Session.CourseId == cid));
        }

        if (hasSemesterFilter)
        {
            var semId = request.SemesterId!.Value;
            appealQuery = appealQuery.Where(a =>
                (a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null &&
                    (a.Ticket.Shift.Session.SemesterId == semId
                     || (a.Ticket.Shift.Session.SemesterId == Guid.Empty
                         && a.Ticket.Shift.Session.Course != null
                         && a.Ticket.Shift.Session.Course.SemesterId == semId)))
                || (a.Session != null &&
                    (a.Session.SemesterId == semId
                     || (a.Session.SemesterId == Guid.Empty
                         && a.Session.Course != null
                         && a.Session.Course.SemesterId == semId))));
        }

        var pendingAppeals = await appealQuery
            .OrderBy(a => a.CreatedAt)
            .ToListAsync(cancellationToken);

        var targetScopes = new HashSet<(Guid CourseId, Guid? SemesterId)>();
        foreach (var appeal in pendingAppeals)
        {
            var session = appeal.Ticket?.Shift?.Session ?? appeal.Session;
            if (session is not null && session.CourseId != Guid.Empty)
            {
                var appealSemId = AppealWorkflowEffects.ResolveEffectiveSemesterId(session);
                targetScopes.Add((session.CourseId, appealSemId));
            }
        }

        if (hasSessionFilter)
        {
            var sessionMeta = await _context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == request.SessionId!.Value)
                .Select(s => new
                {
                    s.CourseId,
                    s.SemesterId,
                    CourseSemesterId = s.Course != null ? s.Course.SemesterId : Guid.Empty
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (sessionMeta is not null && sessionMeta.CourseId != Guid.Empty)
            {
                Guid? sessionSemId = sessionMeta.SemesterId != Guid.Empty
                    ? sessionMeta.SemesterId
                    : (sessionMeta.CourseSemesterId != Guid.Empty ? sessionMeta.CourseSemesterId : null);
                targetScopes.Add((sessionMeta.CourseId, sessionSemId));
            }
        }

        if (hasCourseFilter && (hasSemesterFilter || targetScopes.Count == 0))
        {
            targetScopes.Add((request.CourseId!.Value, hasSemesterFilter ? request.SemesterId : null));
        }

        var scopeCourseIds = targetScopes.Select(s => s.CourseId).Distinct().ToList();
        var eligibleLecturerIdsByScope = new Dictionary<(Guid CourseId, Guid? SemesterId), HashSet<Guid>>();
        var allEligibleLecturerIds = new HashSet<Guid>();

        if (isUnscopedCall || (!hasSessionFilter && !hasCourseFilter && hasSemesterFilter) || scopeCourseIds.Count > 0)
        {
            var clQuery = _context.CourseLecturers
                .AsNoTracking()
                .Where(cl =>
                    cl.IsActive
                    && (cl.Course == null || cl.Course.IsActive)
                    && (cl.CourseOffering == null || cl.CourseOffering.IsEnabled));

            var classQuery = _context.Classes
                .AsNoTracking()
                .Where(c =>
                    c.LecturerId.HasValue
                    && c.LecturerId.Value != Guid.Empty
                    && c.IsActive
                    && (c.Course == null || c.Course.IsActive)
                    && (c.CourseOffering == null || c.CourseOffering.IsEnabled));

            if (!isUnscopedCall && scopeCourseIds.Count > 0)
            {
                clQuery = clQuery.Where(cl => scopeCourseIds.Contains(cl.CourseId));
                classQuery = classQuery.Where(c => scopeCourseIds.Contains(c.CourseId));
            }

            var courseLecturerRows = await clQuery
                .Select(cl => new
                {
                    cl.CourseId,
                    LecturerId = cl.LecturerUserId,
                    cl.CourseOfferingId,
                    OfferingSemesterId = cl.CourseOffering != null ? (Guid?)cl.CourseOffering.SemesterId : null,
                    cl.SemesterId
                })
                .ToListAsync(cancellationToken);

            var classLecturerRows = await classQuery
                .Select(c => new
                {
                    c.CourseId,
                    LecturerId = c.LecturerId!.Value,
                    c.SemesterId
                })
                .ToListAsync(cancellationToken);

            static bool CourseLecturerMatchesSemester(
                Guid? offeringId,
                Guid? offeringSemesterId,
                Guid? directSemesterId,
                Guid? targetSemesterId)
            {
                if (!targetSemesterId.HasValue || targetSemesterId.Value == Guid.Empty)
                {
                    return true;
                }

                if (offeringSemesterId.HasValue)
                {
                    return offeringSemesterId.Value == targetSemesterId.Value;
                }

                if (directSemesterId.HasValue)
                {
                    return directSemesterId.Value == targetSemesterId.Value;
                }

                return !offeringId.HasValue;
            }

            static bool ClassMatchesSemester(Guid classSemesterId, Guid? targetSemesterId) =>
                !targetSemesterId.HasValue
                || targetSemesterId.Value == Guid.Empty
                || classSemesterId == targetSemesterId.Value
                || classSemesterId == Guid.Empty;

            // Khi gọi không tham số (vd. course.service.ts lấy ứng viên xếp ca thi), luôn trả toàn bộ GV đang giảng dạy ở môn/lớp mở.
            if (isUnscopedCall)
            {
                foreach (var row in courseLecturerRows)
                {
                    allEligibleLecturerIds.Add(row.LecturerId);
                }

                foreach (var row in classLecturerRows)
                {
                    allEligibleLecturerIds.Add(row.LecturerId);
                }
            }
            else if (!hasSessionFilter && !hasCourseFilter && hasSemesterFilter)
            {
                var targetSem = request.SemesterId!.Value;
                foreach (var row in courseLecturerRows)
                {
                    if (CourseLecturerMatchesSemester(row.CourseOfferingId, row.OfferingSemesterId, row.SemesterId, targetSem))
                    {
                        allEligibleLecturerIds.Add(row.LecturerId);
                    }
                }

                foreach (var row in classLecturerRows)
                {
                    if (ClassMatchesSemester(row.SemesterId, targetSem))
                    {
                        allEligibleLecturerIds.Add(row.LecturerId);
                    }
                }
            }

            foreach (var scope in targetScopes)
            {
                var set = new HashSet<Guid>();
                foreach (var row in courseLecturerRows)
                {
                    if (row.CourseId == scope.CourseId
                        && CourseLecturerMatchesSemester(row.CourseOfferingId, row.OfferingSemesterId, row.SemesterId, scope.SemesterId))
                    {
                        set.Add(row.LecturerId);
                        allEligibleLecturerIds.Add(row.LecturerId);
                    }
                }

                foreach (var row in classLecturerRows)
                {
                    if (row.CourseId == scope.CourseId && ClassMatchesSemester(row.SemesterId, scope.SemesterId))
                    {
                        set.Add(row.LecturerId);
                        allEligibleLecturerIds.Add(row.LecturerId);
                    }
                }

                eligibleLecturerIdsByScope[scope] = set;
            }
        }

        var lecturers = allEligibleLecturerIds.Count == 0
            ? new List<Domain.Entities.User>()
            : await _context.Users.AsNoTracking()
                .Where(u => u.Role == UserRole.Lecturer && u.IsActive && allEligibleLecturerIds.Contains(u.Id))
                .OrderBy(u => u.FullName)
                .ToListAsync(cancellationToken);

        var lecturerById = lecturers.ToDictionary(l => l.Id);
        var fallbackReviewerCache = new Dictionary<(Guid CourseId, Guid? InitialExaminerId, Guid? InitialAuditorId), List<Domain.Entities.User>>();
        var appealCandidates = new List<(Domain.Entities.AppealRequest Appeal, Guid CourseId, Guid SemesterId, List<Domain.Entities.User> Candidates)>();

        foreach (var appeal in pendingAppeals)
        {
            var initialExaminerId = appeal.Ticket?.Shift?.ExaminerUserId;
            var initialAuditorId = appeal.Ticket?.LecturerAudit?.LecturerId;
            var session = appeal.Ticket?.Shift?.Session ?? appeal.Session;
            var appealCourseId = session?.CourseId ?? Guid.Empty;
            var appealSemesterId = AppealWorkflowEffects.ResolveEffectiveSemesterId(session);
            var courseEligibleLecturers = appealCourseId != Guid.Empty
                ? eligibleLecturerIdsByScope.GetValueOrDefault((appealCourseId, appealSemesterId))
                : null;

            var candidates = lecturers
                .Where(l =>
                    courseEligibleLecturers != null && courseEligibleLecturers.Contains(l.Id) &&
                    (!initialExaminerId.HasValue || l.Id != initialExaminerId.Value) &&
                    (!initialAuditorId.HasValue || l.Id != initialAuditorId.Value))
                .ToList();

            if (candidates.Count == 0 && appealCourseId != Guid.Empty)
            {
                var fallbackKey = (appealCourseId, initialExaminerId, initialAuditorId);
                if (!fallbackReviewerCache.TryGetValue(fallbackKey, out var fallbackReviewers))
                {
                    fallbackReviewers = await AppealWorkflowEffects.ResolveFallbackAppealReviewersAsync(
                        _context,
                        appealCourseId,
                        initialExaminerId,
                        initialAuditorId,
                        cancellationToken);
                    fallbackReviewerCache[fallbackKey] = fallbackReviewers;
                }

                foreach (var fallbackUser in fallbackReviewers)
                {
                    if (!lecturerById.TryGetValue(fallbackUser.Id, out var existingUser))
                    {
                        lecturers.Add(fallbackUser);
                        lecturerById[fallbackUser.Id] = fallbackUser;
                        existingUser = fallbackUser;
                    }
                    candidates.Add(existingUser);
                }
            }

            appealCandidates.Add((appeal, appealCourseId, appealSemesterId ?? Guid.Empty, candidates));
        }

        lecturers = lecturers.OrderBy(u => u.FullName).ToList();

        if (pendingAppeals.Count > 0 && lecturers.Count == 0)
        {
            return Result<AppealAllocationProposalDto>.Failure(
                "Không tìm thấy giảng viên nào đang hoạt động được phân công môn học của đơn phúc khảo trong học kỳ này.");
        }

        int totalAppeals = pendingAppeals.Count;
        int totalLecturers = lecturers.Count;
        var lecturerIds = lecturers.Select(lecturer => lecturer.Id).ToList();
        var activeLoads = lecturerIds.Count == 0
            ? new Dictionary<Guid, int>()
            : await _context.AppealRequests.AsNoTracking()
                .Where(a => a.AssignedTo.HasValue && lecturerIds.Contains(a.AssignedTo.Value) &&
                    (a.Status == AppealStatus.AssignedToLecturer || a.Status == AppealStatus.RegradedByLecturer))
                .GroupBy(a => a.AssignedTo!.Value)
                .Select(group => new { LecturerId = group.Key, Count = group.Count() })
                .ToDictionaryAsync(item => item.LecturerId, item => item.Count, cancellationToken);

        var existingCourseStudentRows = lecturerIds.Count == 0
            ? []
            : await _context.AppealRequests.AsNoTracking()
                .Where(a => a.AssignedTo.HasValue
                    && lecturerIds.Contains(a.AssignedTo.Value)
                    && AppealWorkflowEffects.CourseSemesterStudentQuotaStatuses.Contains(a.Status))
                .Select(a => new
                {
                    LecturerId = a.AssignedTo!.Value,
                    a.StudentId,
                    CourseId = a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null
                        ? a.Ticket.Shift.Session.CourseId
                        : a.Session != null
                            ? a.Session.CourseId
                            : Guid.Empty,
                    SemesterId = a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null
                        ? (a.Ticket.Shift.Session.SemesterId != Guid.Empty
                            ? a.Ticket.Shift.Session.SemesterId
                            : (a.Ticket.Shift.Session.Course != null ? a.Ticket.Shift.Session.Course.SemesterId : Guid.Empty))
                        : a.Session != null
                            ? (a.Session.SemesterId != Guid.Empty
                                ? a.Session.SemesterId
                                : (a.Session.Course != null ? a.Session.Course.SemesterId : Guid.Empty))
                            : Guid.Empty
                })
                .ToListAsync(cancellationToken);

        var existingStudentsByScope = new Dictionary<(Guid LecturerId, Guid CourseId, Guid SemesterId), HashSet<Guid>>();
        var workingStudentsByScope = new Dictionary<(Guid LecturerId, Guid CourseId, Guid SemesterId), HashSet<Guid>>();
        foreach (var row in existingCourseStudentRows)
        {
            if (row.CourseId == Guid.Empty) continue;
            var key = (row.LecturerId, row.CourseId, row.SemesterId);
            if (!existingStudentsByScope.TryGetValue(key, out var existingSet))
            {
                existingSet = new HashSet<Guid>();
                existingStudentsByScope[key] = existingSet;
            }
            existingSet.Add(row.StudentId);

            if (!workingStudentsByScope.TryGetValue(key, out var workingSet))
            {
                workingSet = new HashSet<Guid>();
                workingStudentsByScope[key] = workingSet;
            }
            workingSet.Add(row.StudentId);
        }

        int GetWorkingCourseStudentCount(Guid lecturerId, Guid courseId, Guid semesterId) =>
            courseId != Guid.Empty && workingStudentsByScope.TryGetValue((lecturerId, courseId, semesterId), out var set)
                ? set.Count
                : 0;

        bool CanTakeCourseStudent(Guid lecturerId, Guid courseId, Guid semesterId, Guid studentId)
        {
            if (courseId == Guid.Empty) return true;
            if (!workingStudentsByScope.TryGetValue((lecturerId, courseId, semesterId), out var set))
            {
                return true;
            }
            return set.Contains(studentId)
                || set.Count < AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester;
        }

        void RecordWorkingCourseStudent(Guid lecturerId, Guid courseId, Guid semesterId, Guid studentId)
        {
            if (courseId == Guid.Empty) return;
            var key = (lecturerId, courseId, semesterId);
            if (!workingStudentsByScope.TryGetValue(key, out var set))
            {
                set = new HashSet<Guid>();
                workingStudentsByScope[key] = set;
            }
            set.Add(studentId);
        }

        int globalRemainingQuota = lecturers.Sum(lecturer =>
            Math.Max(0, AppealWorkflowEffects.MaxActiveAppealsPerLecturer - activeLoads.GetValueOrDefault(lecturer.Id)));

        var lecturerAssignments = lecturers.ToDictionary(l => l.Id, _ => new List<Guid>());

        // Ưu tiên bài có ít ứng viên hợp lệ nhất trước
        var sortedAppeals = appealCandidates
            .OrderBy(x => x.Candidates.Count)
            .ThenBy(x => x.Appeal.CreatedAt)
            .ToList();

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context,
            pendingAppeals.Select(a => a.Ticket?.Shift?.Session ?? a.Session),
            cancellationToken);

        var proposalItems = new List<AppealAssignmentProposalItemDto>();
        bool hasUnassignedDueToQuota = false;

        foreach (var (appeal, appealCourseId, appealSemesterId, candidates) in sortedAppeals)
        {
            Domain.Entities.User? chosenLecturer = null;

            if (candidates.Count > 0)
            {
                var underCapCandidates = candidates
                    .Where(c =>
                        activeLoads.GetValueOrDefault(c.Id) + lecturerAssignments[c.Id].Count <
                            AppealWorkflowEffects.MaxActiveAppealsPerLecturer
                        && CanTakeCourseStudent(c.Id, appealCourseId, appealSemesterId, appeal.StudentId))
                    .OrderBy(c => GetWorkingCourseStudentCount(c.Id, appealCourseId, appealSemesterId))
                    .ThenBy(c => activeLoads.GetValueOrDefault(c.Id) + lecturerAssignments[c.Id].Count)
                    .ThenBy(c => c.FullName)
                    .ToList();

                if (underCapCandidates.Count > 0)
                {
                    chosenLecturer = underCapCandidates[0];
                }
                else
                {
                    hasUnassignedDueToQuota = true;
                }
            }

            if (chosenLecturer != null)
            {
                lecturerAssignments[chosenLecturer.Id].Add(appeal.Id);
                RecordWorkingCourseStudent(chosenLecturer.Id, appealCourseId, appealSemesterId, appeal.StudentId);
            }

            var itemEligibleLecturerIds = candidates.Select(c => c.Id).ToList();
            var session = appeal.Ticket?.Shift?.Session ?? appeal.Session;
            var itemCourseId = session is not null && session.CourseId != Guid.Empty ? session.CourseId : (Guid?)null;
            var itemCourse = itemCourseId.HasValue ? coursesById.GetValueOrDefault(itemCourseId.Value) : null;
            var itemSemesterId = AppealWorkflowEffects.ResolveEffectiveSemesterId(session, itemCourse);
            var itemSemester = itemSemesterId.HasValue ? semestersById.GetValueOrDefault(itemSemesterId.Value) : null;

            proposalItems.Add(new AppealAssignmentProposalItemDto
            {
                AppealId = appeal.Id,
                TicketId = appeal.TicketId,
                StudentCode = appeal.Student?.StudentCode ?? string.Empty,
                StudentName = appeal.Student?.FullName ?? string.Empty,
                SessionId = appeal.SessionId,
                SessionTitle = session?.Title ?? string.Empty,
                CourseId = itemCourseId,
                CourseCode = itemCourse?.Code,
                CourseName = itemCourse?.Name,
                AcademicProgramId = itemCourse?.AcademicProgramId,
                AcademicProgramCode = itemCourse?.AcademicProgram?.Code,
                AcademicProgramName = itemCourse?.AcademicProgram?.Name,
                SemesterId = itemSemesterId,
                SemesterCode = itemSemester?.Code,
                InitialExaminerUserId = appeal.Ticket?.Shift?.ExaminerUserId,
                InitialExaminerName = appeal.Ticket?.Shift?.ExaminerUser?.FullName,
                ProposedLecturerId = chosenLecturer?.Id,
                ProposedLecturerName = chosenLecturer?.FullName,
                OriginalScore = appeal.OriginalScore,
                Reason = appeal.Reason,
                EligibleLecturerIds = itemEligibleLecturerIds
            });
        }

        proposalItems = proposalItems.OrderBy(p => p.StudentCode).ThenBy(p => p.AppealId).ToList();

        (Guid CourseId, Guid? SemesterId)? singleScope = targetScopes.Count == 1
            ? targetScopes.First()
            : hasCourseFilter
                ? (request.CourseId!.Value, hasSemesterFilter ? request.SemesterId : null)
                : null;

        var summaries = lecturers.Select(l =>
        {
            var existingActiveCount = activeLoads.GetValueOrDefault(l.Id);
            int? courseStudentCount = null;
            int? remainingCourseStudentQuota = null;

            if (singleScope.HasValue)
            {
                var sc = singleScope.Value;
                int existingCourseCount;
                if (sc.SemesterId.HasValue)
                {
                    existingCourseCount = existingStudentsByScope.TryGetValue((l.Id, sc.CourseId, sc.SemesterId.Value), out var set)
                        ? set.Count
                        : 0;
                }
                else
                {
                    var mergedStudents = new HashSet<Guid>();
                    foreach (var kv in existingStudentsByScope)
                    {
                        if (kv.Key.LecturerId == l.Id && kv.Key.CourseId == sc.CourseId)
                        {
                            mergedStudents.UnionWith(kv.Value);
                        }
                    }
                    existingCourseCount = mergedStudents.Count;
                }

                courseStudentCount = existingCourseCount;
                remainingCourseStudentQuota = Math.Max(
                    0,
                    AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester - existingCourseCount);
            }

            return new LecturerAllocationSummaryDto
            {
                LecturerId = l.Id,
                LecturerName = l.FullName,
                Email = l.Email,
                AssignedCount = lecturerAssignments[l.Id].Count,
                ExistingActiveCount = existingActiveCount,
                RemainingQuota = Math.Max(0, AppealWorkflowEffects.MaxActiveAppealsPerLecturer - existingActiveCount),
                CourseStudentCount = courseStudentCount,
                RemainingCourseStudentQuota = remainingCourseStudentQuota
            };
        }).ToList();

        var exceedsStandardQuota = hasUnassignedDueToQuota || totalAppeals > globalRemainingQuota;

        var result = new AppealAllocationProposalDto
        {
            TotalAppeals = totalAppeals,
            TotalLecturers = totalLecturers,
            ExceedsStandardQuota = exceedsStandardQuota,
            LecturerSummaries = summaries,
            Items = proposalItems
        };

        return Result<AppealAllocationProposalDto>.Success(result);
    }
}
