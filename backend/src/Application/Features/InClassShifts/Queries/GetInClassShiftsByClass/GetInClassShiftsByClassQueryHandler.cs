using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;

public sealed class GetInClassShiftsByClassQueryHandler(
    IApplicationDbContext context)
    : IRequestHandler<GetInClassShiftsByClassQuery, Result<IReadOnlyList<InClassExamShiftResponse>>>
{
    public async Task<Result<IReadOnlyList<InClassExamShiftResponse>>> Handle(
        GetInClassShiftsByClassQuery request,
        CancellationToken cancellationToken)
    {
        var classEntity = await context.Classes
            .AsNoTracking()
            .Include(c => c.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(c => c.CourseOffering)
            .FirstOrDefaultAsync(c => c.Id == request.ClassId, cancellationToken);

        if (!InClassShiftAcademicContext.IsOperational(classEntity))
        {
            return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.ClassNotFound);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive)
        {
            return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        if (actor.Role == UserRole.Student)
        {
            bool isEnrolled = await context.ClassEnrollments.AnyAsync(
                e => e.ClassId == classEntity.Id && e.StudentId == actor.Id && e.Status == "enrolled",
                cancellationToken);

            if (!isEnrolled)
            {
                return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.StudentNotEnrolled);
            }
        }
        else if (actor.Role == UserRole.Lecturer)
        {
            bool isAssigned = classEntity.LecturerId == actor.Id;

            if (!isAssigned)
            {
                return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }
        else if (actor.Role == UserRole.DepartmentHead)
        {
            if (!AcademicCourseOwnership.IsOwnedBy(classEntity.Course, actor.Id))
                return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }
        else
        {
            return Result<IReadOnlyList<InClassExamShiftResponse>>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        var rawShifts = await context.InClassExamShifts
            .AsNoTracking()
            .Where(s => s.ClassId == request.ClassId)
            .OrderByDescending(s => s.CreatedAt)
            .Select(s => new
            {
                s.Id,
                s.ClassId,
                s.LecturerId,
                LecturerFullName = s.Lecturer != null ? s.Lecturer.FullName : null,
                s.ShiftName,
                s.StartTime,
                s.EndTime,
                s.Status,
                s.IsLocked,
                s.FinalizedAt,
                s.CreatedAt,
                s.Description,
                s.QuestionPoolMode,
                s.SelectedQuestionIdsJson, s.ResultSectionsJson,
                s.TotalQuestionsPerStudent,
                s.HasFollowUp,
                s.MaxFollowUpQuestions,
                s.IsAutoPublishGrades,
                s.ExamDurationMinutes,
                s.SelectedDifficultiesJson,
                s.SelectedCloIdsJson,
                Mine = s.Participants
                    .Where(p => p.StudentId == actor.Id)
                    .Select(p => new
                    {
                        p.Status,
                        p.PartClockStart,
                        p.JoinedAt,
                        p.TotalFinalScore,
                        p.TotalAiScore
                    })
                    .FirstOrDefault(),
                MySubmissions = s.Submissions
                    .Where(sub => sub.StudentId == actor.Id)
                    .Select(sub => new
                    {
                        sub.Id,
                        sub.QuestionId,
                        sub.QuestionItemId,
                        sub.IsFollowUp,
                        sub.AiScore,
                        sub.FinalScore
                    })
                    .ToList()
            })
            .ToListAsync(cancellationToken);

        var utcNow = DateTime.UtcNow;

        var shiftIds = rawShifts.Select(s => s.Id).ToList();
        var typeAllocationsByShift = shiftIds.Count == 0
            ? new Dictionary<Guid, List<InClassShiftTypeAllocationDto>>()
            : (await context.InClassShiftTypeAllocations
                .AsNoTracking()
                .Include(a => a.QuestionType)
                .Where(a => shiftIds.Contains(a.ShiftId))
                .OrderBy(a => a.QuestionType.DisplayOrder)
                .ThenBy(a => a.QuestionType.Name)
                .ThenBy(a => a.QuestionTypeId)
                .Select(a => new
                {
                    a.ShiftId,
                    Dto = new InClassShiftTypeAllocationDto(
                        a.QuestionTypeId,
                        a.QuestionType.Code,
                        a.QuestionType.Name,
                        a.QuestionType.ArchetypeCode,
                        a.QuestionCount)
                })
                .ToListAsync(cancellationToken))
                .GroupBy(x => x.ShiftId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.Dto).ToList());

        var selectedQuestionIdsByShift = shiftIds.Count == 0
            ? new Dictionary<Guid, List<Guid>>()
            : (await context.InClassShiftSelectedQuestions
                .AsNoTracking()
                .Where(sq => shiftIds.Contains(sq.ShiftId))
                .Select(sq => new { sq.ShiftId, sq.PracticeQuestionId })
                .ToListAsync(cancellationToken))
                .GroupBy(x => x.ShiftId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.PracticeQuestionId).Distinct().ToList());

        var itemWeightsById = await InClassScoreAggregator.LoadItemWeightsByIdAsync(
            context,
            rawShifts.SelectMany(s => s.MySubmissions).Select(sub => sub.QuestionItemId),
            cancellationToken);
        var participantRows = shiftIds.Count == 0
            ? []
            : await context.InClassShiftParticipants
                .AsNoTracking()
                .Where(p => shiftIds.Contains(p.ShiftId))
                .Select(p => new { p.ShiftId, p.StudentId, p.Status })
                .ToListAsync(cancellationToken);

        var mainSubmittedStudentsByShift = shiftIds.Count == 0
            ? new Dictionary<Guid, HashSet<Guid>>()
            : (await context.InClassExamSubmissions
                .AsNoTracking()
                .Where(sub => shiftIds.Contains(sub.ShiftId) && !sub.IsFollowUp)
                .Select(sub => new { sub.ShiftId, sub.StudentId })
                .Distinct()
                .ToListAsync(cancellationToken))
                .GroupBy(x => x.ShiftId)
                .ToDictionary(g => g.Key, g => g.Select(x => x.StudentId).ToHashSet());

        var participantsByShift = participantRows
            .GroupBy(p => p.ShiftId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var allSelectedCloIds = rawShifts
            .SelectMany(s => InClassShiftPoolConfig.ParseGuidList(s.SelectedCloIdsJson))
            .Distinct()
            .ToList();

        var cloCodeMap = allSelectedCloIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await context.CourseClos
                .AsNoTracking()
                .Where(c => allSelectedCloIds.Contains(c.Id))
                .ToDictionaryAsync(c => c.Id, c => c.CloCode, cancellationToken);

        // Luôn trả trạng thái tham gia của user hiện tại (SV) để FE khóa card sau khi nộp bài.
        var shifts = rawShifts
            .Select(s =>
            {
                var effectiveStatus = !s.IsLocked && InClassShiftLifecycle.IsClosable(s.Status) && s.EndTime <= utcNow
                    ? "CLOSED"
                    : s.Status;
                var mine = s.Mine;
                DateTime? joinedAt = mine?.JoinedAt;
                DateTime? examEndsAt = mine is null
                    ? null
                    : InClassShiftLifecycle.GetPersonalExamEndsAt(mine.PartClockStart ?? mine.JoinedAt, s.ExamDurationMinutes, s.EndTime);
                int? remaining = examEndsAt is null
                    ? null
                    : InClassShiftLifecycle.GetRemainingExamSeconds(examEndsAt.Value, utcNow);
                var shiftCloIds = InClassShiftPoolConfig.ParseGuidList(s.SelectedCloIdsJson);
                var shiftCloCodes = shiftCloIds
                    .Where(cloCodeMap.ContainsKey)
                    .Select(id => cloCodeMap[id])
                    .ToList();

                decimal? myFinalScore = null;
                var isFinalized = s.IsLocked || string.Equals(effectiveStatus, "FINALIZED", StringComparison.OrdinalIgnoreCase);
                if (actor.Role == UserRole.Student &&
                    isFinalized &&
                    mine is not null &&
                    !string.Equals(mine.Status, "ABSENT", StringComparison.OrdinalIgnoreCase))
                {
                    if (mine.TotalFinalScore.HasValue)
                    {
                        myFinalScore = Math.Round(mine.TotalFinalScore.Value, 2, MidpointRounding.AwayFromZero);
                    }
                    else if (mine.TotalAiScore.HasValue)
                    {
                        myFinalScore = Math.Round(mine.TotalAiScore.Value, 2, MidpointRounding.AwayFromZero);
                    }
                    else if (s.MySubmissions.Count > 0)
                    {
                        var relevantSubmissions = s.HasFollowUp
                            ? s.MySubmissions
                            : s.MySubmissions.Where(sub => !sub.IsFollowUp).ToList();

                        if (relevantSubmissions.Count > 0)
                        {
                            myFinalScore = InClassScoreAggregator.ComputeFinalizedAverageAcrossTotalQuestions(
                                relevantSubmissions.Select(sub => new InClassSubmissionScoreEntry(
                                    sub.Id,
                                    sub.QuestionId,
                                    sub.QuestionItemId,
                                    sub.IsFollowUp,
                                    sub.AiScore,
                                    sub.FinalScore)),
                                s.TotalQuestionsPerStudent,
                                itemWeightsById);
                        }
                    }
                }

                participantsByShift.TryGetValue(s.Id, out var shiftParticipants);
                mainSubmittedStudentsByShift.TryGetValue(s.Id, out var submittedStudentIds);
                var participantsCount = shiftParticipants is null
                    ? 0
                    : shiftParticipants
                        .Where(p => !string.Equals(p.Status, "ABSENT", StringComparison.OrdinalIgnoreCase))
                        .Select(p => p.StudentId)
                        .Distinct()
                        .Count();
                var submissionsCount = shiftParticipants is null || submittedStudentIds is null
                    ? 0
                    : shiftParticipants
                        .Where(p =>
                            submittedStudentIds.Contains(p.StudentId)
                            && (string.Equals(p.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(p.Status, "GRADED", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(p.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase)
                                || string.Equals(p.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase)))
                        .Select(p => p.StudentId)
                        .Distinct()
                        .Count();

                var shiftSelectedIds = selectedQuestionIdsByShift.TryGetValue(s.Id, out var dbSelectedIds) && dbSelectedIds.Count > 0
                    ? dbSelectedIds
                    : EnterInClassShiftCommandHandler.ParseGuidList(s.SelectedQuestionIdsJson);
                typeAllocationsByShift.TryGetValue(s.Id, out var shiftTypeAllocations);

                return new InClassExamShiftResponse(
                    s.Id,
                    s.ClassId,
                    classEntity.Code,
                    classEntity.Name,
                    s.LecturerId,
                    s.LecturerFullName,
                    s.ShiftName,
                    s.StartTime,
                    s.EndTime,
                    effectiveStatus,
                    s.IsLocked,
                    s.FinalizedAt,
                    s.CreatedAt,
                    participantsCount,
                    submissionsCount,
                    s.Description,
                    s.QuestionPoolMode,
                    shiftSelectedIds,
                    s.TotalQuestionsPerStudent,
                    s.HasFollowUp,
                    s.MaxFollowUpQuestions,
                    s.IsAutoPublishGrades,
                    s.ExamDurationMinutes,
                    mine?.Status,
                    joinedAt,
                    examEndsAt,
                    remaining,
                    InClassShiftPoolConfig.ParseStoredDifficulties(s.SelectedDifficultiesJson),
                    shiftCloIds,
                    shiftCloCodes,
                    classEntity.Course.Code,
                    classEntity.Course.Name,
                    myFinalScore,
                    shiftTypeAllocations is { Count: > 0 } ? shiftTypeAllocations : null, InClassBlueprint.Parts(s.ResultSectionsJson));
            })
            .ToList();

        return Result<IReadOnlyList<InClassExamShiftResponse>>.Success(shifts);
    }
}
