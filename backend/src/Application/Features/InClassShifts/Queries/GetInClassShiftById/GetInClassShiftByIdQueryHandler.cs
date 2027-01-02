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

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;

public sealed class GetInClassShiftByIdQueryHandler(
    IApplicationDbContext context,
    IInClassShiftSecurityMonitor? securityMonitor = null,
    IStorageService? storageService = null)
    : IRequestHandler<GetInClassShiftByIdQuery, Result<InClassShiftDetailResponse>>
{
    public async Task<Result<InClassShiftDetailResponse>> Handle(
        GetInClassShiftByIdQuery request,
        CancellationToken cancellationToken)
    {
        var utcNow = DateTime.UtcNow;

        var shift = await context.InClassExamShifts
            .AsNoTracking()
            .Include(s => s.Class)
                .ThenInclude(c => c.Course)
                    .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Lecturer)
            .Include(s => s.Participants)
                .ThenInclude(p => p.Student)
            .Include(s => s.Submissions)
                .ThenInclude(sub => sub.Student)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive)
        {
            return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        if (actor.Role == UserRole.Student)
        {
            bool isEnrolled = await context.ClassEnrollments
                .AsNoTracking()
                .AnyAsync(
                    e => e.ClassId == shift.ClassId && e.StudentId == actor.Id && e.Status == "enrolled",
                    cancellationToken);

            if (!isEnrolled)
            {
                bool isFinalized = shift.IsLocked || string.Equals(shift.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);
                bool hasDroppedEnrollment = isFinalized && await context.ClassEnrollments
                    .AsNoTracking()
                    .AnyAsync(
                        e => e.ClassId == shift.ClassId && e.StudentId == actor.Id && e.Status == "dropped",
                        cancellationToken);
                bool hasParticipantRecord = hasDroppedEnrollment && shift.Participants.Any(p => p.StudentId == actor.Id);

                if (!hasParticipantRecord)
                {
                    return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.StudentNotEnrolled);
                }
            }
        }
        else if (actor.Role == UserRole.Lecturer)
        {
            bool isAssigned = shift.Class.LecturerId == actor.Id;

            if (!isAssigned)
            {
                return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
            }
        }
        else if (actor.Role == UserRole.DepartmentHead)
        {
            if (!AcademicCourseOwnership.IsOwnedBy(shift.Class.Course, actor.Id))
                return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }
        else
        {
            return Result<InClassShiftDetailResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        // BOLA & Privacy Enforcement: Sinh viên chỉ được xem dữ liệu của chính mình
        bool isStudent = actor.Role == UserRole.Student;
        bool canStudentViewScores = !isStudent
            || shift.IsLocked
            || string.Equals(shift.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);
        bool canStudentViewLecturerNotes = canStudentViewScores;

        var visibleParticipants = isStudent
            ? shift.Participants.Where(p => p.StudentId == actor.Id).ToList()
            : shift.Participants.ToList();

        var visibleSubmissions = isStudent
            ? shift.Submissions.Where(s => s.StudentId == actor.Id).ToList()
            : shift.Submissions.ToList();

        var questionIds = visibleParticipants
            .SelectMany(p =>
            {
                var ids = EnterInClassShiftCommandHandler.ParseGuidList(p.AssignedQuestionIdsJson);
                if (p.AssignedQuestionId.HasValue)
                {
                    ids.Add(p.AssignedQuestionId.Value);
                }
                return ids;
            })
            .Concat(visibleSubmissions.Select(s => s.QuestionId))
            .Distinct()
            .ToList();

        var questionMap = await InClassQuestionDtoLoader.LoadMapAsync(
            context,
            storageService,
            questionIds,
            cancellationToken);

        var itemInfoMap = questionMap.Values
            .SelectMany(q => q.Items ?? [])
            .ToDictionary(i => i.Id, i => (i.OrderIndex, i.PromptText));

        var missingSubItemIds = visibleSubmissions
            .Where(s => s.QuestionItemId.HasValue && !itemInfoMap.ContainsKey(s.QuestionItemId.Value))
            .Select(s => s.QuestionItemId!.Value)
            .Distinct()
            .ToList();
        if (missingSubItemIds.Count > 0)
        {
            var extraItems = await context.PracticeQuestionItems
                .AsNoTracking()
                .Where(i => missingSubItemIds.Contains(i.Id))
                .Select(i => new { i.Id, i.OrderIndex, i.PromptText })
                .ToListAsync(cancellationToken);
            foreach (var item in extraItems)
            {
                itemInfoMap[item.Id] = (item.OrderIndex, item.PromptText);
            }
        }

        var typeAllocations = await context.InClassShiftTypeAllocations
            .AsNoTracking()
            .Include(a => a.QuestionType)
            .Where(a => a.ShiftId == shift.Id)
            .OrderBy(a => a.QuestionType.DisplayOrder)
            .ThenBy(a => a.QuestionType.Name)
            .ThenBy(a => a.QuestionTypeId)
            .Select(a => new InClassShiftTypeAllocationDto(
                a.QuestionTypeId,
                a.QuestionType.Code,
                a.QuestionType.Name,
                a.QuestionType.ArchetypeCode,
                a.QuestionCount))
            .ToListAsync(cancellationToken);

        var selectedQuestionRows = await context.InClassShiftSelectedQuestions
            .AsNoTracking()
            .Where(sq => sq.ShiftId == shift.Id)
            .Select(sq => sq.PracticeQuestionId)
            .ToListAsync(cancellationToken);

        var selectedPoolIds = selectedQuestionRows.Count > 0
            ? selectedQuestionRows.Distinct().ToList()
            : EnterInClassShiftCommandHandler.ParseGuidList(shift.SelectedQuestionIdsJson);
        var selectedDifficulties = InClassShiftPoolConfig.ParseStoredDifficulties(shift.SelectedDifficultiesJson);
        var selectedCloIds = InClassShiftPoolConfig.ParseGuidList(shift.SelectedCloIdsJson);
        var selectedCloCodes = new List<string>();
        if (selectedCloIds.Count > 0)
        {
            var cloCodeMap = await context.CourseClos
                .AsNoTracking()
                .Where(c => selectedCloIds.Contains(c.Id))
                .ToDictionaryAsync(c => c.Id, c => c.CloCode, cancellationToken);

            foreach (var cloId in selectedCloIds)
            {
                if (cloCodeMap.TryGetValue(cloId, out var code))
                {
                    selectedCloCodes.Add(code);
                }
            }
        }

        var effectiveStatus = !shift.IsLocked && InClassShiftLifecycle.IsClosable(shift.Status) && shift.EndTime <= utcNow
            ? "CLOSED"
            : shift.Status;

        if (securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, shift.Id, cancellationToken);
            if (effectiveStatus is "CLOSED" or "ENDED" or "FINALIZED")
            {
                securityMonitor.ClearShiftHolds(shift.Id);
            }
        }

        var participants = visibleParticipants
            .OrderBy(p => p.JoinedAt)
            .Select(p =>
            {
                var pIds = EnterInClassShiftCommandHandler.ParseGuidList(p.AssignedQuestionIdsJson);
                if (pIds.Count == 0 && p.AssignedQuestionId.HasValue)
                {
                    pIds.Add(p.AssignedQuestionId.Value);
                }

                var pDtos = pIds
                    .Where(id => questionMap.ContainsKey(id))
                    .Select(id => questionMap[id])
                    .ToList();

                InClassAssignedQuestionDto? firstAssignedQ = null;
                if (p.AssignedQuestionId.HasValue && questionMap.TryGetValue(p.AssignedQuestionId.Value, out var qDto))
                {
                    firstAssignedQ = qDto;
                }
                else if (pDtos.Count > 0)
                {
                    firstAssignedQ = pDtos[0];
                }

                var hideAbsentScores = string.Equals(p.Status, "ABSENT", StringComparison.OrdinalIgnoreCase);
                var isOnHold = false;
                string? holdReason = null;
                if (effectiveStatus == "IN_PROGRESS" &&
                    !p.FinishedAt.HasValue &&
                    !EnterInClassShiftCommandHandler.IsCompletedParticipation(p.Status) &&
                    securityMonitor is not null &&
                    securityMonitor.IsParticipantOnHold(p.ShiftId, p.StudentId, out var reason))
                {
                    isOnHold = true;
                    holdReason = reason;
                }

                return new InClassShiftParticipantResponse(
                    p.Id,
                    p.ShiftId,
                    p.StudentId,
                    p.Student?.FullName,
                    p.Student?.Email,
                    p.Status,
                    p.JoinedAt,
                    p.AssignedQuestionId,
                    firstAssignedQ,
                    pIds,
                    pDtos,
                    canStudentViewScores && !hideAbsentScores ? p.TotalAiScore : null,
                    canStudentViewScores && !hideAbsentScores ? p.TotalFinalScore : null,
                    p.Student?.StudentCode,
                    p.SuspensionReason,
                    isOnHold,
                    holdReason
                );
            })
            .ToList();

        var criteria = isStudent && canStudentViewScores
            ? await InClassCriterionScores.LoadAsync(context, actor.Id,
                visibleSubmissions.Select(s => s.Id).ToArray(), cancellationToken)
            : null;

        var slots = ResultSection.Read(shift.ResultSectionsJson);
        var sections = participants.ToDictionary(p => p.StudentId, p => ResultSection.Map(slots, p.AssignedQuestionIds));
        var submissions = visibleSubmissions
            .OrderByDescending(s => s.SubmittedAt)
            .Select(s =>
            {
                questionMap.TryGetValue(s.QuestionId, out var qDto);
                (int OrderIndex, string PromptText)? itemInfo = s.QuestionItemId.HasValue && itemInfoMap.TryGetValue(s.QuestionItemId.Value, out var foundItem)
                    ? foundItem
                    : null;
                return new InClassExamSubmissionResponse(
                    s.Id,
                    s.ShiftId,
                    s.StudentId,
                    s.Student?.FullName,
                    s.Student?.Email,
                    s.QuestionId,
                    s.Transcript,
                    canStudentViewScores ? s.AiScore : null,
                    canStudentViewScores ? s.AiFeedback : null,
                    canStudentViewScores ? s.FinalScore : null,
                    canStudentViewLecturerNotes ? s.LecturerNotes : null,
                    s.Status,
                    s.SubmittedAt,
                    s.GradedAt,
                    qDto?.Title,
                    qDto?.Content,
                    s.IsFollowUp,
                    s.ParentSubmissionId,
                    s.FollowUpIndex,
                    s.FollowUpPrompt,
                    canStudentViewScores ? s.AiConfidenceScore : null,
                    s.Student?.StudentCode,
                    s.QuestionItemId,
                    itemInfo?.OrderIndex,
                    s.ClozeAudio != null ? null : itemInfo?.PromptText,
                    s.InputModality,
                    qDto?.QuestionTypeId,
                    qDto?.QuestionTypeCode,
                    qDto?.QuestionTypeName,
                    qDto?.ArchetypeCode,
            s.ClozeAudio != null
                )
                {
                    Section = sections.GetValueOrDefault(s.StudentId)?.GetValueOrDefault(s.QuestionId),
                    CriteriaScores = criteria?.GetValueOrDefault(s.Id) ?? []
                };
            })
            .ToList();

        IReadOnlyList<InClassSecurityAlertDto>? securityAlerts = isStudent
            ? null
            : (securityMonitor?.GetAlerts(shift.Id) ?? Array.Empty<InClassSecurityAlertDto>());

        var detail = new InClassShiftDetailResponse(
            shift.Id,
            shift.ClassId,
            shift.Class.Code,
            shift.Class.Name,
            shift.LecturerId,
            shift.Lecturer?.FullName,
            shift.ShiftName,
            shift.StartTime,
            shift.EndTime,
            effectiveStatus,
            shift.IsLocked,
            shift.FinalizedAt,
            shift.CreatedAt,
            participants,
            submissions,
            shift.Description,
            shift.QuestionPoolMode,
            selectedPoolIds,
            shift.TotalQuestionsPerStudent,
            shift.HasFollowUp,
            shift.MaxFollowUpQuestions,
            shift.IsAutoPublishGrades,
            shift.ExamDurationMinutes,
            selectedDifficulties,
            selectedCloIds,
            selectedCloCodes,
            shift.Class.Course?.Code,
            shift.Class.Course?.Name,
            SpeechCourseLanguage.UsesEnglishStt(shift.Class.Course?.AcademicProgram?.Code, shift.Class.Course?.Code),
            securityAlerts,
            typeAllocations.Count > 0 ? typeAllocations : null, InClassBlueprint.Parts(shift.ResultSectionsJson)
        );
        return Result<InClassShiftDetailResponse>.Success(detail);
    }
}
