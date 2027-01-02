using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftPoolStats;

public sealed class GetInClassShiftPoolStatsQueryHandler(
    IApplicationDbContext context)
    : IRequestHandler<GetInClassShiftPoolStatsQuery, Result<InClassShiftPoolStatsResponse>>
{
    public async Task<Result<InClassShiftPoolStatsResponse>> Handle(
        GetInClassShiftPoolStatsQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ClassId == Guid.Empty)
        {
            return Result<InClassShiftPoolStatsResponse>.Failure("ClassId không được để trống.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
        {
            return Result<InClassShiftPoolStatsResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        var classEntity = await context.Classes
            .AsNoTracking()
            .Include(c => c.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(c => c.CourseOffering)
            .FirstOrDefaultAsync(c => c.Id == request.ClassId, cancellationToken);

        if (classEntity is null || !await InClassShiftAcademicContext.IsOperationalAsync(context, classEntity, cancellationToken))
        {
            return Result<InClassShiftPoolStatsResponse>.Failure(InClassShiftErrors.ClassNotFound);
        }

        if (classEntity.LecturerId != actor.Id)
        {
            return Result<InClassShiftPoolStatsResponse>.Failure(InClassShiftErrors.LecturerNotAuthorized);
        }

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(
            classEntity.Course.AcademicProgram?.Code,
            classEntity.Course.Code);

        var activeClos = await context.CourseClos
            .AsNoTracking()
            .Where(c => c.CourseId == classEntity.CourseId && c.IsActive)
            .OrderBy(c => c.OrderIndex)
            .ThenBy(c => c.CloCode)
            .Select(c => new
            {
                c.Id,
                c.CloCode,
                c.Description,
                c.OrderIndex
            })
            .ToListAsync(cancellationToken);

        var activeQuestionTypes = await context.CourseQuestionTypes
            .AsNoTracking()
            .Where(qt => qt.CourseId == classEntity.CourseId && qt.IsActive)
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.Name)
            .ThenBy(qt => qt.Id)
            .Select(qt => new
            {
                qt.Id,
                qt.Code,
                qt.Name,
                qt.ArchetypeCode
            })
            .ToListAsync(cancellationToken);

        var nonPart4Types = activeQuestionTypes
            .Where(qt => !PracticeQuestionDtoHelper.IsPart4Archetype(qt.ArchetypeCode))
            .ToList();

        var approvedQuestions = await context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Where(q =>
                q.CourseId == classEntity.CourseId &&
                q.ApprovalStatus == ApprovalStatus.Approved &&
                q.IsActive &&
                !q.IsDeleted)
            .Select(q => new
            {
                q.CloId,
                q.QuestionTypeId,
                q.Difficulty,
                ArchetypeCode = q.QuestionType != null ? q.QuestionType.ArchetypeCode : null
            })
            .ToListAsync(cancellationToken);

        int bankEasy = 0;
        int bankMedium = 0;
        int bankHard = 0;

        var cloCountsMap = activeClos.ToDictionary(
            c => c.Id,
            _ => (Easy: 0, Medium: 0, Hard: 0));

        var typeCountsMap = nonPart4Types.ToDictionary(
            qt => qt.Id,
            _ => (Easy: 0, Medium: 0, Hard: 0));

        foreach (var q in approvedQuestions)
        {
            if (PracticeQuestionDtoHelper.IsPart4Archetype(q.ArchetypeCode))
            {
                continue;
            }

            if (!InClassShiftPoolConfig.TryNormalizeDifficulty(q.Difficulty, out var diff))
            {
                continue;
            }

            switch (diff)
            {
                case "easy":
                    bankEasy++;
                    break;
                case "medium":
                    bankMedium++;
                    break;
                case "hard":
                    bankHard++;
                    break;
            }

            if (q.CloId.HasValue && cloCountsMap.TryGetValue(q.CloId.Value, out var current))
            {
                cloCountsMap[q.CloId.Value] = diff switch
                {
                    "easy" => (current.Easy + 1, current.Medium, current.Hard),
                    "medium" => (current.Easy, current.Medium + 1, current.Hard),
                    "hard" => (current.Easy, current.Medium, current.Hard + 1),
                    _ => current
                };
            }

            if (q.QuestionTypeId.HasValue && typeCountsMap.TryGetValue(q.QuestionTypeId.Value, out var qtCurrent))
            {
                typeCountsMap[q.QuestionTypeId.Value] = diff switch
                {
                    "easy" => (qtCurrent.Easy + 1, qtCurrent.Medium, qtCurrent.Hard),
                    "medium" => (qtCurrent.Easy, qtCurrent.Medium + 1, qtCurrent.Hard),
                    "hard" => (qtCurrent.Easy, qtCurrent.Medium, qtCurrent.Hard + 1),
                    _ => qtCurrent
                };
            }
        }

        var bankCountsDto = new InClassDifficultyCountsDto(
            bankEasy,
            bankMedium,
            bankHard,
            bankEasy + bankMedium + bankHard);

        var cloStatDtos = activeClos
            .Select(c =>
            {
                var (easy, medium, hard) = cloCountsMap[c.Id];
                return new InClassCloPoolStatDto(
                    c.Id,
                    c.CloCode,
                    c.Description,
                    c.OrderIndex,
                    new InClassDifficultyCountsDto(easy, medium, hard, easy + medium + hard));
            })
            .ToList();

        var questionTypeStatDtos = nonPart4Types
            .Select(qt =>
            {
                var (easy, medium, hard) = typeCountsMap[qt.Id];
                return new InClassPoolQuestionTypeStatsDto(
                    qt.Id,
                    qt.Code,
                    qt.Name,
                    qt.ArchetypeCode,
                    new InClassDifficultyCountsDto(easy, medium, hard, easy + medium + hard));
            })
            .Where(dto => dto.Counts.Total > 0)
            .ToList();

        var response = new InClassShiftPoolStatsResponse(
            classEntity.Id,
            classEntity.Code,
            classEntity.Name,
            classEntity.CourseId,
            classEntity.Course.Code,
            classEntity.Course.Name,
            bankCountsDto,
            cloStatDtos,
            isEnglishCourse,
            questionTypeStatDtos);

        return Result<InClassShiftPoolStatsResponse>.Success(response);
    }
}
