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
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Practice.Commands.CompletePracticeSession;

public sealed class CompletePracticeSessionCommandHandler : IRequestHandler<CompletePracticeSessionCommand, Result>
{
    private readonly IApplicationDbContext _context;

    public CompletePracticeSessionCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public Task<Result> Handle(CompletePracticeSessionCommand request, CancellationToken cancellationToken)
        => _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);

    private async Task<Result> HandleLockedAsync(CompletePracticeSessionCommand request, CancellationToken cancellationToken)
    {
        var session = await _context.PracticeSessions
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session == null)
        {
            return Result.Failure("NOT_FOUND: Phiên luyện tập không tồn tại hoặc không thuộc về sinh viên này.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result.Failure("FORBIDDEN: Phiên luyện tập không tồn tại hoặc không thuộc về sinh viên này.");
        }

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: Vui lòng hoàn tất phiên Trợ giảng AI Live qua endpoint /live-sessions/{sessionId}/complete.");
        }

        if (string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            var timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(_context, cancellationToken);
            var timedOut = await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(
                _context,
                session,
                timeoutMinutes,
                cancellationToken);
            if (timedOut)
            {
                return Result.Failure($"SESSION_TIMEOUT_410: Phiên luyện tập đã tự động kết thúc do không có tương tác trong hơn {timeoutMinutes} phút.");
            }
        }

        if (string.Equals(session.Status, "abandoned", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "timed_out", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: Phiên luyện tập đã bị hủy hoặc hết thời gian hoạt động, không thể hoàn tất.");
        }

        var hasAddedSkippedAnswers = false;
        if (string.Equals(session.PracticeMode, "full_session", StringComparison.OrdinalIgnoreCase)
            && session.SelectedQuestionIds.Count > 0)
        {
            var answeredQuestionIds = session.Answers
                .Select(a => a.QuestionId)
                .ToHashSet();

            var missingQuestionIds = session.SelectedQuestionIds
                .Where(qid => qid != Guid.Empty && !answeredQuestionIds.Contains(qid))
                .Distinct()
                .ToList();

            if (missingQuestionIds.Count > 0)
            {
                var skippedQuestionsWithRubrics = await _context.PracticeQuestions
                    .AsNoTracking()
                    .Include(q => q.Rubric)
                        .ThenInclude(r => r.Criteria)
                    .Where(q => missingQuestionIds.Contains(q.Id))
                    .ToDictionaryAsync(q => q.Id, cancellationToken);

                var now = DateTime.UtcNow;
                foreach (var missingQid in missingQuestionIds)
                {
                    var selectedIdx = session.SelectedQuestionIds.IndexOf(missingQid);
                    var orderIndex = selectedIdx >= 0 ? selectedIdx + 1 : session.Answers.Count + 1;

                    var skippedAnswer = new PracticeAnswer
                    {
                        SessionId = session.Id,
                        QuestionId = missingQid,
                        StudentId = session.StudentId,
                        OrderIndex = orderIndex,
                        AnswerText = string.Empty,
                        IsFollowUp = false,
                        ParentAnswerId = null,
                        Status = "graded",
                        SubmittedAt = now
                    };

                    var eval = new AiEvaluation
                    {
                        AnswerType = "practice",
                        StudentId = session.StudentId,
                        PracticeAnswerId = skippedAnswer.Id,
                        TotalScore = 0.0m,
                        ConfidenceScore = 1.0m,
                        Feedback = "Sinh viên bỏ qua câu hỏi này (0.0/10đ).",
                        CotTrace = "[SKIPPED_QUESTION] Sinh viên kết thúc phiên sớm mà không trả lời câu hỏi này.",
                        EvaluatedAt = now
                    };

                    if (skippedQuestionsWithRubrics.TryGetValue(missingQid, out var skippedQ) && skippedQ.Rubric?.Criteria != null)
                    {
                        foreach (var crit in skippedQ.Rubric.Criteria.OrderBy(c => c.OrderIndex))
                        {
                            eval.Details.Add(new AiEvaluationDetail
                            {
                                EvaluationId = eval.Id,
                                CriterionId = crit.Id,
                                Score = 0.0m,
                                Comment = "Chưa trả lời tiêu chí này (0 điểm)."
                            });
                        }
                    }

                    skippedAnswer.AiEvaluations.Add(eval);
                    session.Answers.Add(skippedAnswer);
                    _context.PracticeAnswers.Add(skippedAnswer);
                    _context.AiEvaluations.Add(eval);
                }

                hasAddedSkippedAnswers = true;
            }
        }

        if (session.Status == "completed")
        {
            var computed = PracticeSessionTimeoutHelper.ComputeSessionTotalScore(session, session.Answers);
            if (hasAddedSkippedAnswers || session.TotalScore != computed)
            {
                session.TotalScore = computed;
                await _context.SaveChangesAsync(cancellationToken);
            }

            return Result.Success(); // Idempotent: nếu đã hoàn thành thì trả về thành công
        }

        var completedAt = DateTime.UtcNow;
        session.Status = "completed";
        session.CompletedAt = completedAt;
        session.LastActivityAt = completedAt;
        session.TotalScore = PracticeSessionTimeoutHelper.ComputeSessionTotalScore(session, session.Answers);

        await _context.SaveChangesAsync(cancellationToken);

        return Result.Success();
    }
}
