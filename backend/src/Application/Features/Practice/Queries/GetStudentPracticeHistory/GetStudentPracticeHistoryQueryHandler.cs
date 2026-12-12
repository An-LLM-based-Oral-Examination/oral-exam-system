using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Practice.Queries.GetStudentPracticeHistory;

public sealed class GetStudentPracticeHistoryQueryHandler : IRequestHandler<GetStudentPracticeHistoryQuery, Result<List<PracticeHistoryItemDto>>>
{
    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _clock;

    public GetStudentPracticeHistoryQueryHandler(IApplicationDbContext context, TimeProvider? clock = null)
    {
        _context = context;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<List<PracticeHistoryItemDto>>> Handle(GetStudentPracticeHistoryQuery request, CancellationToken cancellationToken)
    {
        var timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(_context, cancellationToken);
        var inProgressSessions = await _context.PracticeSessions
            .Include(s => s.Answers)
            .Where(s => s.StudentId == request.StudentId && s.Status == "in_progress")
            .ToListAsync(cancellationToken);

        foreach (var activeSession in inProgressSessions)
        {
            await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(
                _context,
                activeSession,
                timeoutMinutes,
                cancellationToken,
                utcNow: _clock.GetUtcNow().UtcDateTime);
        }

        var sessions = await _context.PracticeSessions
            .AsNoTracking()
            .Include(s => s.Course)
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .Where(s => s.StudentId == request.StudentId)
            .OrderByDescending(s => s.StartedAt)
            .ThenByDescending(s => s.Id)
            .ToListAsync(cancellationToken);

        var result = sessions.Select(s =>
        {
            var answers = s.Answers ?? new List<PracticeAnswer>();
            var actualAnsweredMainCount = answers
                .Where(a => !a.IsFollowUp && !string.IsNullOrWhiteSpace(a.AnswerText))
                .Select(a => a.QuestionId)
                .Distinct()
                .Count();
            var totalQuestions = s.SelectedQuestionIds
                .Concat(answers.Where(a => !a.IsFollowUp).Select(a => a.QuestionId))
                .Distinct()
                .Count();

            var avgScore = PracticeSessionTimeoutHelper.ResolveSessionTotalScore(s, answers);

            var isLiveVoice = string.Equals(s.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase);

            return new PracticeHistoryItemDto
            {
                SessionId = s.Id,
                CourseId = s.CourseId,
                CourseCode = s.Course?.Code ?? string.Empty,
                CourseName = s.Course?.Name ?? string.Empty,
                PracticeMode = s.PracticeMode,
                Status = s.Status,
                StartedAt = s.StartedAt,
                EndedAt = s.CompletedAt,
                TotalQuestions = totalQuestions,
                AnsweredQuestions = actualAnsweredMainCount,
                AverageScore = avgScore,
                LivePersona = s.LivePersona,
                LiveDurationSeconds = s.LiveDurationSeconds,
                LiveOffTopicStrikes = isLiveVoice ? s.LiveOffTopicStrikes : null,
                LiveTerminationReason = s.LiveTerminationReason,
                HasLiveSummary = isLiveVoice && !string.IsNullOrWhiteSpace(s.LiveSummaryText)
            };
        }).ToList();

        return Result<List<PracticeHistoryItemDto>>.Success(result);
    }
}
