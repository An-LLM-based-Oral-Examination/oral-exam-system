using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Practice.Common;

public static class PracticeSessionTimeoutHelper
{
    public static async Task<int> GetTimeoutMinutesAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken)
    {
        var timeoutConfig = await context.SystemConfigs
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Key == "SessionInactivityTimeoutMinutes", cancellationToken);

        return timeoutConfig != null &&
               int.TryParse(timeoutConfig.Value, out var parsedTimeout) &&
               parsedTimeout > 0
            ? parsedTimeout
            : 5;
    }

    private static bool IsFinished(PracticeSession session) =>
        string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(session.Status, "timed_out", StringComparison.OrdinalIgnoreCase);

    public static decimal? ResolveSessionTotalScore(
        PracticeSession session,
        ICollection<PracticeAnswer> answers,
        IReadOnlyDictionary<Guid, PracticeQuestion>? questionsById = null)
    {
        if (string.Equals(session.Status, "abandoned", StringComparison.OrdinalIgnoreCase))
        {
            return session.TotalScore;
        }

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return session.TotalScore;
        }

        // Older per-question sessions may have stored a score that excluded blanks.
        if (IsFinished(session) && string.Equals(session.PracticeMode, "per_question", StringComparison.OrdinalIgnoreCase))
        {
            // Legacy records without a question list or answers cannot be recalculated.
            return session.SelectedQuestionIds.Count == 0 && answers.Count == 0
                ? session.TotalScore
                : ComputeSessionTotalScore(session, answers, questionsById);
        }

        return session.TotalScore ?? ComputeSessionTotalScore(session, answers, questionsById);
    }

    public static decimal? ComputeSessionTotalScore(
        PracticeSession session,
        ICollection<PracticeAnswer>? answersOverride = null,
        IReadOnlyDictionary<Guid, PracticeQuestion>? questionsById = null)
    {
        var answers = answersOverride ?? session.Answers ?? Array.Empty<PracticeAnswer>();
        bool hasPendingAnswers = answers.Any(a =>
            string.Equals(a.Status, "pending", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(a.Status, "grading", StringComparison.OrdinalIgnoreCase));

        if (hasPendingAnswers)
        {
            return null;
        }

        var totalQuestions = session.SelectedQuestionIds
            .Concat(answers.Where(a => !a.IsFollowUp).Select(a => a.QuestionId))
            .Distinct()
            .Count();

        var mainScores = answers
            .Where(a => a.AiEvaluations != null && a.AiEvaluations.Any())
            .GroupBy(a => a.QuestionId)
            .Select(g =>
            {
                var question = (questionsById != null && questionsById.TryGetValue(g.Key, out var qRef))
                    ? qRef
                    : g.Select(a => a.Question).FirstOrDefault(q => q != null);
                var archetype = question?.QuestionType?.ArchetypeCode;
                var isStimulusMulti = string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase);

                var itemAnswers = g
                    .Where(a => !a.IsFollowUp && a.QuestionItemId.HasValue)
                    .ToList();

                if ((isStimulusMulti || itemAnswers.Count > 0) && question?.Items is { Count: > 0 } && !g.Any(a => a.IsFollowUp))
                {
                    var latestEvalByItemId = new Dictionary<Guid, AiEvaluation>();
                    foreach (var itemAns in itemAnswers)
                    {
                        if (!itemAns.QuestionItemId.HasValue)
                        {
                            continue;
                        }

                        var eval = (itemAns.AiEvaluations ?? Array.Empty<AiEvaluation>())
                            .OrderByDescending(e => e.EvaluatedAt)
                            .FirstOrDefault();
                        if (eval is not null)
                        {
                            latestEvalByItemId[itemAns.QuestionItemId.Value] = eval;
                        }
                    }

                    decimal totalWeight = 0m;
                    decimal weightedScore = 0m;
                    foreach (var item in question.Items)
                    {
                        var weight = item.InternalWeight > 0m ? item.InternalWeight : 1.0m;
                        totalWeight += weight;
                        if (latestEvalByItemId.TryGetValue(item.Id, out var eval))
                        {
                            weightedScore += Math.Clamp(eval.TotalScore, 0.0m, 10.0m) * weight;
                        }
                    }

                    return totalWeight > 0m
                        ? Math.Clamp(Math.Round(weightedScore / totalWeight, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m)
                        : 0.0m;
                }

                if (itemAnswers.Count > 0 && !g.Any(a => a.IsFollowUp))
                {
                    decimal totalWeight = 0m;
                    decimal weightedScore = 0m;
                    foreach (var itemAns in itemAnswers)
                    {
                        var eval = (itemAns.AiEvaluations ?? Array.Empty<AiEvaluation>())
                            .OrderByDescending(e => e.EvaluatedAt)
                            .FirstOrDefault();
                        if (eval is null)
                        {
                            continue;
                        }

                        var weight = itemAns.QuestionItem?.InternalWeight > 0m
                            ? itemAns.QuestionItem.InternalWeight
                            : 1.0m;
                        totalWeight += weight;
                        weightedScore += Math.Clamp(eval.TotalScore, 0.0m, 10.0m) * weight;
                    }

                    return totalWeight > 0m
                        ? Math.Clamp(Math.Round(weightedScore / totalWeight, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m)
                        : 0.0m;
                }

                var mainAnswerEval = g
                    .Where(a => !a.IsFollowUp)
                    .SelectMany(a => a.AiEvaluations)
                    .OrderByDescending(e => e.EvaluatedAt)
                    .FirstOrDefault();
                var followUpEvals = g
                    .Where(a => a.IsFollowUp)
                    .Select(a => a.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).FirstOrDefault())
                    .Where(e => e != null)
                    .Cast<AiEvaluation>()
                    .ToList();

                return FollowUpPromptBuilder.ComputeEffectiveQuestionScore(mainAnswerEval, followUpEvals);
            })
            .ToList();

        if (IsFinished(session) && totalQuestions > 0)
        {
            return Math.Clamp(
                Math.Round(mainScores.Sum() / totalQuestions, 2, MidpointRounding.AwayFromZero),
                0.0m,
                10.0m);
        }

        var fallbackScores = mainScores.Count > 0
            ? mainScores
            : answers
                .Where(a => a.AiEvaluations != null && a.AiEvaluations.Any())
                .Select(a => a.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).First().TotalScore)
                .ToList();

        return fallbackScores.Count > 0
            ? Math.Clamp(
                Math.Round(fallbackScores.Average(), 2, MidpointRounding.AwayFromZero),
                0.0m,
                10.0m)
            : null;
    }

    public static async Task<bool> PopulateMissingFullSessionAnswersAsync(
        IApplicationDbContext context,
        PracticeSession session,
        DateTime submittedAtUtc,
        string cotReason,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(session.PracticeMode, "full_session", StringComparison.OrdinalIgnoreCase) ||
            session.SelectedQuestionIds.Count == 0)
        {
            return false;
        }

        ICollection<PracticeAnswer> existingAnswers = session.Answers;
        if (existingAnswers == null || existingAnswers.Count == 0)
        {
            existingAnswers = await context.PracticeAnswers
                .AsNoTracking()
                .Where(a => a.SessionId == session.Id)
                .ToListAsync(cancellationToken);
        }

        var existingMainKeys = existingAnswers
            .Where(a => !a.IsFollowUp)
            .Select(a => (a.QuestionId, a.QuestionItemId))
            .ToHashSet();
        var existingMainQuestionIds = existingMainKeys
            .Select(k => k.QuestionId)
            .ToHashSet();

        var distinctSelectedIds = session.SelectedQuestionIds
            .Where(qid => qid != Guid.Empty)
            .Distinct()
            .ToList();

        if (distinctSelectedIds.Count == 0)
        {
            return false;
        }

        var selectedQuestionsById = await context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .AsSplitQuery()
            .Where(q => distinctSelectedIds.Contains(q.Id))
            .ToDictionaryAsync(q => q.Id, cancellationToken);

        session.Answers ??= new List<PracticeAnswer>();
        var addedAny = false;

        void AddSkippedAnswer(
            Guid questionId,
            PracticeQuestion? question,
            Guid? questionItemId,
            string inputModality,
            int orderIndex)
        {
            var skippedAnswer = new PracticeAnswer
            {
                SessionId = session.Id,
                QuestionId = questionId,
                QuestionItemId = questionItemId,
                StudentId = session.StudentId,
                OrderIndex = orderIndex,
                AnswerText = string.Empty,
                InputModality = inputModality,
                IsFollowUp = false,
                ParentAnswerId = null,
                Status = "graded",
                SubmittedAt = submittedAtUtc
            };

            var eval = new AiEvaluation
            {
                AnswerType = "practice",
                StudentId = session.StudentId,
                PracticeAnswerId = skippedAnswer.Id,
                TotalScore = 0.0m,
                ConfidenceScore = 1.0m,
                Feedback = "Sinh viên bỏ qua câu hỏi này (0.0/10đ).",
                CotTrace = cotReason,
                EvaluatedAt = submittedAtUtc
            };

            if (question?.Rubric?.Criteria != null)
            {
                foreach (var crit in question.Rubric.Criteria.OrderBy(c => c.OrderIndex))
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
            context.PracticeAnswers.Add(skippedAnswer);
            context.AiEvaluations.Add(eval);
            addedAny = true;
        }

        foreach (var selectedQid in distinctSelectedIds)
        {
            var selectedIdx = session.SelectedQuestionIds.IndexOf(selectedQid);
            var orderIndex = selectedIdx >= 0 ? selectedIdx + 1 : session.Answers.Count + 1;

            selectedQuestionsById.TryGetValue(selectedQid, out var selectedQ);
            var archetype = selectedQ?.QuestionType?.ArchetypeCode;

            if (selectedQ is not null &&
                string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase) &&
                selectedQ.Items is { Count: > 0 })
            {
                foreach (var item in selectedQ.Items.OrderBy(i => i.OrderIndex))
                {
                    if (!existingMainKeys.Contains((selectedQid, (Guid?)item.Id)))
                    {
                        AddSkippedAnswer(selectedQid, selectedQ, item.Id, "VOICE", orderIndex);
                        existingMainKeys.Add((selectedQid, item.Id));
                    }
                }
            }
            else if (!existingMainQuestionIds.Contains(selectedQid))
            {
                var inputModality = string.Equals(archetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase)
                    ? "TEXT"
                    : "VOICE";
                AddSkippedAnswer(selectedQid, selectedQ, null, inputModality, orderIndex);
                existingMainQuestionIds.Add(selectedQid);
            }
        }

        return addedAny;
    }

    private static DateTime NormalizeUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };

    public static bool IsTimedOut(PracticeSession session, int timeoutMinutes, DateTime? utcNow = null)
    {
        if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var effectiveNow = NormalizeUtc(utcNow ?? DateTime.UtcNow);
        var lastActivityUtc = NormalizeUtc(session.LastActivityAt);
        return effectiveNow - lastActivityUtc > TimeSpan.FromMinutes(timeoutMinutes);
    }

    public static bool WasClosedByInactivityTimeout(PracticeSession session, int timeoutMinutes)
    {
        if (string.Equals(session.Status, "timed_out", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (!string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase) ||
            !session.CompletedAt.HasValue)
        {
            return false;
        }

        // TryAutoCloseIfTimedOutAsync đóng phiên bằng cách gán CompletedAt = LastActivityAt.AddMinutes(timeoutMinutes)
        // (giữ Status = "completed" tương thích tuyệt đối với lịch sử/dashboard & các test hiện có),
        // trong khi hoàn tất thủ công (CompleteSession / SubmitBatch) đồng bộ CompletedAt == LastActivityAt.
        // Cho phép sai số <= 1ms để an toàn với độ chính xác microsecond của PostgreSQL timestamptz.
        var expectedTimeoutAt = session.LastActivityAt.AddMinutes(timeoutMinutes);
        return Math.Abs((session.CompletedAt.Value - expectedTimeoutAt).TotalMilliseconds) <= 1.0;
    }

    public static async Task<bool> TryAutoCloseIfTimedOutAsync(
        IApplicationDbContext context,
        PracticeSession session,
        int timeoutMinutes,
        CancellationToken cancellationToken,
        bool saveChanges = true,
        DateTime? utcNow = null)
    {
        // P2-05: Phiên đã hoàn tất hợp lệ từ trước (không còn in_progress) KHÔNG phải timeout mới ->
        // trả về false để NextQuestion/SubmitAnswer trả 409 Conflict nhất quán với SubmitBatch thay vì 410 Gone.
        if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var effectiveNowUtc = NormalizeUtc(utcNow ?? DateTime.UtcNow);

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            var liveMaxDuration = await LivePracticeConfigHelper.GetLiveMaxDurationSecondsAsync(context, cancellationToken);
            if (!LivePracticeConfigHelper.IsLiveSessionExpired(session, liveMaxDuration, effectiveNowUtc))
            {
                return false;
            }

            if (saveChanges)
            {
                var reaped = await context.TryReapLiveSessionAtomicAsync(session.Id, liveMaxDuration, effectiveNowUtc, cancellationToken);
                if (reaped)
                {
                    LivePracticeConfigHelper.TryReapSingleLiveSession(session, liveMaxDuration, effectiveNowUtc);
                }

                return reaped;
            }

            return LivePracticeConfigHelper.TryReapSingleLiveSession(session, liveMaxDuration, effectiveNowUtc);
        }

        if (!IsTimedOut(session, timeoutMinutes, effectiveNowUtc))
        {
            return false;
        }

        var changed = false;
        var completedAt = session.CompletedAt ?? session.LastActivityAt.AddMinutes(timeoutMinutes);

        if (string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            session.Status = "completed";
            session.CompletedAt = completedAt;
            changed = true;
        }

        if (string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            var addedSkipped = await PopulateMissingFullSessionAnswersAsync(
                context,
                session,
                completedAt,
                $"[SKIPPED_QUESTION] Phiên luyện tập đóng tự động do quá {timeoutMinutes} phút không có tương tác.",
                cancellationToken);
            if (addedSkipped)
            {
                changed = true;
            }

            if (changed || !session.TotalScore.HasValue)
            {
                var allSessionAnswers = await context.PracticeAnswers
                    .AsNoTracking()
                    .Include(a => a.QuestionItem)
                    .Include(a => a.AiEvaluations)
                        .ThenInclude(e => e.Details)
                            .ThenInclude(d => d.Criterion)
                    .AsSplitQuery()
                    .Where(a => a.SessionId == session.Id)
                    .ToListAsync(cancellationToken);
                if (session.Answers != null)
                {
                    foreach (var localAns in session.Answers)
                    {
                        if (allSessionAnswers.All(a => a.Id != localAns.Id))
                        {
                            allSessionAnswers.Add(localAns);
                        }
                    }
                }

                var relevantQIds = session.SelectedQuestionIds
                    .Concat(allSessionAnswers.Select(a => a.QuestionId))
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                var questionsById = relevantQIds.Count > 0
                    ? await context.PracticeQuestions
                        .AsNoTracking()
                        .Include(q => q.QuestionType)
                        .Include(q => q.Items)
                        .AsSplitQuery()
                        .Where(q => relevantQIds.Contains(q.Id))
                        .ToDictionaryAsync(q => q.Id, cancellationToken)
                    : null;

                var computedScore = ComputeSessionTotalScore(session, allSessionAnswers, questionsById);
                if (session.TotalScore != computedScore)
                {
                    session.TotalScore = computedScore;
                    changed = true;
                }
            }
        }

        if (changed && saveChanges)
        {
            await context.SaveChangesAsync(cancellationToken);
        }

        return string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase);
    }
}
