using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;

public sealed class GetMyInClassShiftsQueryHandler(
    IApplicationDbContext context)
    : IRequestHandler<GetMyInClassShiftsQuery, Result<IReadOnlyList<InClassExamShiftResponse>>>
{
    public async Task<Result<IReadOnlyList<InClassExamShiftResponse>>> Handle(
        GetMyInClassShiftsQuery request,
        CancellationToken cancellationToken)
    {
        var enrolledClassIds = await context.ClassEnrollments
            .AsNoTracking()
            .Where(e =>
                e.StudentId == request.StudentUserId &&
                e.Status == "enrolled" &&
                e.Class.IsActive &&
                e.Class.Course.IsActive &&
                (e.Class.CourseOffering == null || e.Class.CourseOffering.IsEnabled))
            .Select(e => e.ClassId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var droppedClassIds = await context.ClassEnrollments
            .AsNoTracking()
            .Where(e =>
                e.StudentId == request.StudentUserId &&
                e.Status == "dropped")
            .Select(e => e.ClassId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var droppedFinalizedShiftIds = droppedClassIds.Count == 0
            ? new List<Guid>()
            : await context.InClassShiftParticipants
                .AsNoTracking()
                .Where(p =>
                    p.StudentId == request.StudentUserId &&
                    droppedClassIds.Contains(p.Shift.ClassId) &&
                    (p.Shift.IsLocked || p.Shift.Status == "FINALIZED"))
                .Select(p => p.ShiftId)
                .Distinct()
                .ToListAsync(cancellationToken);

        if (enrolledClassIds.Count == 0 && droppedFinalizedShiftIds.Count == 0)
        {
            return Result<IReadOnlyList<InClassExamShiftResponse>>.Success(Array.Empty<InClassExamShiftResponse>());
        }

        var rawShifts = await context.InClassExamShifts
            .AsNoTracking()
            .Where(s => enrolledClassIds.Contains(s.ClassId) || droppedFinalizedShiftIds.Contains(s.Id))
            .OrderByDescending(s => s.StartTime)
            .Select(s => new
            {
                s.Id,
                s.ClassId,
                ClassCode = s.Class != null ? s.Class.Code : string.Empty,
                ClassName = s.Class != null ? s.Class.Name : string.Empty,
                CourseCode = s.Class != null && s.Class.Course != null ? s.Class.Course.Code : string.Empty,
                CourseName = s.Class != null && s.Class.Course != null ? s.Class.Course.Name : string.Empty,
                s.LecturerId,
                LecturerFullName = s.Lecturer != null ? s.Lecturer.FullName : null,
                s.ShiftName,
                s.StartTime,
                s.EndTime,
                s.Status,
                s.IsLocked,
                s.FinalizedAt,
                s.CreatedAt,
                ParticipantsCount = s.Participants.Count(),
                SubmissionsCount = s.Submissions
                    .Where(submission => !submission.IsFollowUp)
                    .Select(submission => submission.StudentId)
                    .Distinct()
                    .Count(),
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
                    .Where(p => p.StudentId == request.StudentUserId)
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
                    .Where(sub => sub.StudentId == request.StudentUserId)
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

        var utcNow = DateTime.UtcNow;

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
                if (isFinalized &&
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

                var shiftSelectedIds = selectedQuestionIdsByShift.TryGetValue(s.Id, out var dbSelectedIds) && dbSelectedIds.Count > 0
                    ? dbSelectedIds
                    : EnterInClassShiftCommandHandler.ParseGuidList(s.SelectedQuestionIdsJson);
                typeAllocationsByShift.TryGetValue(s.Id, out var shiftTypeAllocations);

                return new InClassExamShiftResponse(
                    s.Id,
                    s.ClassId,
                    s.ClassCode,
                    s.ClassName,
                    s.LecturerId,
                    s.LecturerFullName,
                    s.ShiftName,
                    s.StartTime,
                    s.EndTime,
                    effectiveStatus,
                    s.IsLocked,
                    s.FinalizedAt,
                    s.CreatedAt,
                    s.ParticipantsCount,
                    s.SubmissionsCount,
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
                    s.CourseCode,
                    s.CourseName,
                    myFinalScore,
                    shiftTypeAllocations is { Count: > 0 } ? shiftTypeAllocations : null, InClassBlueprint.Parts(s.ResultSectionsJson)
                );
            })
            .ToList();

        return Result<IReadOnlyList<InClassExamShiftResponse>>.Success(shifts);
    }
}
