using MediatR;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using System.Collections.Generic;

namespace OralExamination.Application.Features.Practice.Commands.SubmitPracticeBatch;

public sealed class SubmitPracticeBatchCommandHandler : IRequestHandler<SubmitPracticeBatchCommand, Result<Unit>>
{
    private readonly IApplicationDbContext _context;
    private readonly IGradingQueueChannel _queueChannel;

    public SubmitPracticeBatchCommandHandler(IApplicationDbContext context, IGradingQueueChannel queueChannel)
    {
        _context = context;
        _queueChannel = queueChannel;
    }

    public async Task<Result<Unit>> Handle(SubmitPracticeBatchCommand request, CancellationToken cancellationToken)
    {
        var persistResult = await _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            ct => PersistBatchAsync(request, ct),
            cancellationToken);

        if (!persistResult.IsSuccess || persistResult.Value is null)
        {
            return Result<Unit>.Failure(persistResult.Error);
        }

        // 5. Đẩy vào Hàng đợi BoundedChannel ngoài transaction (chỉ đẩy sau khi SaveChanges commit)
        foreach (var task in persistResult.Value)
        {
            await _queueChannel.EnqueueAsync(task, cancellationToken);
        }

        return Result<Unit>.Success(Unit.Value);
    }

    private async Task<Result<List<GradingTask>>> PersistBatchAsync(
        SubmitPracticeBatchCommand request,
        CancellationToken cancellationToken)
    {
        // 1. Validate Session & Ownership
        var session = await _context.PracticeSessions
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);
            
        if (session == null)
        {
            return Result<List<GradingTask>>.Failure("NOT_FOUND: Phiên luyện tập không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<List<GradingTask>>.Failure("FORBIDDEN: Phiên luyện tập không thuộc về sinh viên này.");
        }

        if (string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result<List<GradingTask>>.Failure(
                "CONFLICT: Phiên luyện tập Voice Live không hỗ trợ thao tác của chế độ từng câu hoặc trọn gói.");
        }

        // Lazy Inactivity Timeout Check (đọc từ system_configs, mặc định 5 phút)
        int timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(_context, cancellationToken);
        if (await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(_context, session, timeoutMinutes, cancellationToken) ||
            PracticeSessionTimeoutHelper.WasClosedByInactivityTimeout(session, timeoutMinutes))
        {
            return Result<List<GradingTask>>.Failure(
                $"SESSION_TIMEOUT_410: Phiên luyện tập đã kết thúc tự động do không có tương tác trong hơn {timeoutMinutes} phút. Điểm các câu đã nộp trước đó được bảo toàn.");
        }

        if (session.Status != "in_progress")
        {
            return Result<List<GradingTask>>.Failure("CONFLICT: Phiên luyện tập đã kết thúc.");
        }

        if (session.PracticeMode != "full_session")
        {
            return Result<List<GradingTask>>.Failure("Tính năng nộp trọn gói chỉ hỗ trợ cho phiên [Full-Session].");
        }

        if (request.Answers == null || request.Answers.Count == 0)
        {
            return Result<List<GradingTask>>.Failure("VALIDATION: Danh sách câu trả lời nộp hàng loạt không được để trống.");
        }

        if (string.Equals(session.PracticeMode, "full_session", StringComparison.OrdinalIgnoreCase) && request.Answers.Any(a => a.IsFollowUp))
        {
            return Result<List<GradingTask>>.Failure("VALIDATION: Chế độ Full-Session Progressive không cho phép nộp câu trả lời phụ (Follow-up).");
        }

        var requestedQuestionIds = request.Answers
            .Where(a => a.QuestionId != Guid.Empty)
            .Select(a => a.QuestionId)
            .Distinct()
            .ToList();

        var allRelevantQuestionIds = requestedQuestionIds
            .Concat(session.SelectedQuestionIds.Where(id => id != Guid.Empty))
            .Distinct()
            .ToList();

        var validQuestionsById = allRelevantQuestionIds.Count > 0
            ? await _context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r.Criteria)
                .AsSplitQuery()
                .Where(q => q.CourseId == session.CourseId && q.IsActive && !q.IsDeleted && q.ApprovalStatus == ApprovalStatus.Approved && allRelevantQuestionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, cancellationToken)
            : new Dictionary<Guid, PracticeQuestion>();

        foreach (var answerDto in request.Answers)
        {
            if (answerDto.QuestionId == Guid.Empty)
            {
                return Result<List<GradingTask>>.Failure("VALIDATION: Mã câu hỏi (QuestionId) trong danh sách nộp hàng loạt không hợp lệ.");
            }

            if (session.SelectedQuestionIds.Count > 0 && !session.SelectedQuestionIds.Contains(answerDto.QuestionId))
            {
                return Result<List<GradingTask>>.Failure("VALIDATION: Câu hỏi nộp không nằm trong danh sách câu hỏi của phiên luyện tập này.");
            }

            if (!validQuestionsById.ContainsKey(answerDto.QuestionId))
            {
                return Result<List<GradingTask>>.Failure("VALIDATION: Câu hỏi không tồn tại hoặc không thuộc môn học của phiên luyện tập này.");
            }
        }

        // Khử trùng lặp theo (QuestionId, QuestionItemId) (lấy câu trả lời cuối cùng cho mỗi cặp trong batch)
        var deduplicatedAnswers = request.Answers
            .GroupBy(a => (a.QuestionId, a.QuestionItemId))
            .Select(g => g.Last())
            .ToList();

        var existingMainEntries = await _context.PracticeAnswers
            .AsNoTracking()
            .Where(a => a.SessionId == request.SessionId && !a.IsFollowUp)
            .Select(a => new { a.QuestionId, a.QuestionItemId })
            .ToListAsync(cancellationToken);

        var existingMainKeys = existingMainEntries
            .Select(e => (e.QuestionId, e.QuestionItemId))
            .ToHashSet();

        // P1-29: Xử lý lũy đẳng (idempotent) cho các câu hỏi/câu con đã được ghi nhận trong cùng phiên khi mạng retry batch,
        // giữ nguyên bài đã lưu và không enqueue chấm đúp thay vì làm hỏng toàn bộ batch bằng 409 CONFLICT.
        deduplicatedAnswers = deduplicatedAnswers
            .Where(a => !existingMainKeys.Contains((a.QuestionId, a.QuestionItemId)))
            .ToList();

        var courseExamInputMode = await _context.Courses
            .AsNoTracking()
            .Where(c => c.Id == session.CourseId)
            .Select(c => (string?)c.ExamInputMode)
            .FirstOrDefaultAsync(cancellationToken) ?? session.Course?.ExamInputMode;

        var combinedByQuestion = existingMainKeys
            .Concat(deduplicatedAnswers.Select(a => (a.QuestionId, a.QuestionItemId)))
            .GroupBy(k => k.QuestionId);
        foreach (var qGroup in combinedByQuestion)
        {
            var hasWhole = qGroup.Any(k => !k.QuestionItemId.HasValue);
            var hasPerItem = qGroup.Any(k => k.QuestionItemId.HasValue);
            if (hasWhole && hasPerItem)
            {
                return Result<List<GradingTask>>.Failure(
                    "CONFLICT: MIXED_SUBMISSION_GRANULARITY: Không thể nộp trộn cả bài và từng ý con cho cùng một câu hỏi trong cùng một phiên.");
            }
        }

        var resolvedModalities = new Dictionary<(Guid QuestionId, Guid? QuestionItemId), string>();
        foreach (var answerDto in deduplicatedAnswers)
        {
            var questionEntity = validQuestionsById[answerDto.QuestionId];
            var (resolvedModality, modalityError) = PracticeQuestionDtoHelper.ResolveAndValidateSubmissionModalityAndItem(
                questionEntity,
                answerDto.QuestionItemId,
                answerDto.InputModality,
                answerDto.AnswerText,
                request.StudentId,
                courseExamInputMode,
                allowEmptySkippedText: true,
                allowClozePerItem: true);

            if (modalityError is not null)
            {
                return Result<List<GradingTask>>.Failure(modalityError);
            }

            resolvedModalities[(answerDto.QuestionId, answerDto.QuestionItemId)] = resolvedModality;
        }

        if (session.SelectedQuestionIds.Count > 0)
        {
            var submittedKeys = deduplicatedAnswers
                .Select(a => (a.QuestionId, a.QuestionItemId))
                .ToHashSet();

            foreach (var selectedQId in session.SelectedQuestionIds)
            {
                validQuestionsById.TryGetValue(selectedQId, out var selectedQ);
                var selectedArchetype = selectedQ?.QuestionType?.ArchetypeCode;
                if (selectedQ is not null &&
                    string.Equals(selectedArchetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase) &&
                    selectedQ.Items is { Count: > 0 })
                {
                    foreach (var item in selectedQ.Items.OrderBy(i => i.OrderIndex))
                    {
                        var itemKey = (selectedQId, (Guid?)item.Id);
                        if (!submittedKeys.Contains(itemKey) && !existingMainKeys.Contains(itemKey))
                        {
                            deduplicatedAnswers.Add(new BatchAnswerDto(selectedQId, string.Empty, false, null, item.Id, "VOICE"));
                            resolvedModalities[itemKey] = "VOICE";
                            submittedKeys.Add(itemKey);
                        }
                    }
                }
                else
                {
                    var anySubmittedForQ = submittedKeys.Any(k => k.QuestionId == selectedQId);
                    var anyExistingForQ = existingMainKeys.Any(k => k.QuestionId == selectedQId);
                    if (!anySubmittedForQ && !anyExistingForQ)
                    {
                        var padModality = string.Equals(selectedArchetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase)
                            ? "TEXT"
                            : "VOICE";
                        deduplicatedAnswers.Add(new BatchAnswerDto(selectedQId, string.Empty, false, null, null, padModality));
                        resolvedModalities[(selectedQId, null)] = padModality;
                    }
                }
            }
        }

        var skippedQuestionsWithRubrics = validQuestionsById;

        // 2. Prepare Entities for Bulk Insert
        var answers = new List<PracticeAnswer>();
        var skippedEvaluations = new List<AiEvaluation>();
        var pendingQueuePairs = new List<(GradingTask Task, PracticeAnswer Answer)>();

        for (int i = 0; i < deduplicatedAnswers.Count; i++)
        {
            var answerDto = deduplicatedAnswers[i];
            var isSkipped = string.IsNullOrWhiteSpace(answerDto.AnswerText);
            var selectedIdx = session.SelectedQuestionIds.IndexOf(answerDto.QuestionId);
            var orderIndex = selectedIdx >= 0 ? selectedIdx + 1 : i + 1;
            var modality = resolvedModalities.TryGetValue((answerDto.QuestionId, answerDto.QuestionItemId), out var resolvedMod)
                ? resolvedMod
                : "VOICE";

            var answer = new PracticeAnswer
            {
                SessionId = request.SessionId,
                QuestionId = answerDto.QuestionId,
                QuestionItemId = answerDto.QuestionItemId,
                StudentId = request.StudentId,
                OrderIndex = orderIndex,
                AnswerText = isSkipped ? string.Empty : answerDto.AnswerText.Trim(),
                InputModality = modality,
                IsFollowUp = false,
                ParentAnswerId = null,
                Status = isSkipped ? "graded" : "pending",
                SubmittedAt = DateTime.UtcNow
            };

            answers.Add(answer);

            if (isSkipped)
            {
                var eval = new AiEvaluation
                {
                    AnswerType = "practice",
                    StudentId = request.StudentId,
                    PracticeAnswerId = answer.Id,
                    TotalScore = 0.0m,
                    ConfidenceScore = 1.0m,
                    Feedback = "Sinh viên bỏ qua câu hỏi này (0.0/10đ).",
                    CotTrace = "[SKIPPED_QUESTION] Câu hỏi bị bỏ qua trong phiên Full-Session Progressive nên được tính 0.0 điểm.",
                    EvaluatedAt = DateTime.UtcNow
                };

                if (skippedQuestionsWithRubrics.TryGetValue(answerDto.QuestionId, out var skippedQ) && skippedQ.Rubric?.Criteria != null)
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

                answer.AiEvaluations.Add(eval);
                skippedEvaluations.Add(eval);
            }
            else
            {
                var task = new GradingTask
                {
                    AnswerId = answer.Id,
                    SessionId = session.Id,
                    QuestionId = answerDto.QuestionId,
                    StudentId = request.StudentId,
                    AnswerText = answer.AnswerText,
                    IsFollowUp = false,
                    ParentAnswerId = null,
                    IsFullSession = true,
                    ConnectionId = string.Empty,
                    QuestionItemId = answer.QuestionItemId,
                    InputModality = answer.InputModality
                };

                pendingQueuePairs.Add((task, answer));
            }
        }

        // 3. Update Session Status
        session.Status = "completed";
        session.CompletedAt = DateTime.UtcNow;
        session.LastActivityAt = DateTime.UtcNow;
        if (pendingQueuePairs.Count == 0)
        {
            if (existingMainKeys.Count == 0)
            {
                session.TotalScore = 0.0m;
            }
            else
            {
                var existingAnswers = await _context.PracticeAnswers
                    .AsNoTracking()
                    .Include(a => a.QuestionItem)
                    .Include(a => a.AiEvaluations)
                        .ThenInclude(e => e.Details)
                            .ThenInclude(d => d.Criterion)
                    .AsSplitQuery()
                    .Where(a => a.SessionId == request.SessionId)
                    .ToListAsync(cancellationToken);

                bool hasUnscoredExistingAnswer = existingAnswers.Any(a =>
                    string.Equals(a.Status, "pending", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a.Status, "grading", StringComparison.OrdinalIgnoreCase) ||
                    a.AiEvaluations == null ||
                    a.AiEvaluations.Count == 0);

                if (hasUnscoredExistingAnswer)
                {
                    session.TotalScore = null;
                }
                else
                {
                    var allAnswers = new List<PracticeAnswer>(existingAnswers.Count + answers.Count);
                    allAnswers.AddRange(existingAnswers);
                    allAnswers.AddRange(answers);
                    session.TotalScore = PracticeSessionTimeoutHelper.ComputeSessionTotalScore(session, allAnswers, validQuestionsById);
                }
            }
        }
        else
        {
            session.TotalScore = null;
        }

        // 4. Bulk Insert & Save
        try
        {
            _context.PracticeAnswers.AddRange(answers);
            if (skippedEvaluations.Count > 0)
            {
                _context.AiEvaluations.AddRange(skippedEvaluations);
            }
            await _context.SaveChangesAsync(cancellationToken); // 1 Transaction cho tất cả
        }
        catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
        {
            return Result<List<GradingTask>>.Failure("CONFLICT: Một hoặc nhiều câu trả lời trong phiên này đã được nộp trước đó.");
        }

        var tasksToEnqueue = new List<GradingTask>(pendingQueuePairs.Count);
        foreach (var (task, answer) in pendingQueuePairs)
        {
            task.AnswerId = answer.Id;
            tasksToEnqueue.Add(task);
        }

        return Result<List<GradingTask>>.Success(tasksToEnqueue);
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        Exception? current = ex;
        while (current != null)
        {
            if (current.GetType().Name == "PostgresException")
            {
                var sqlStateProp = current.GetType().GetProperty("SqlState");
                var sqlState = sqlStateProp?.GetValue(current)?.ToString();
                if (sqlState == "23505")
                {
                    return true;
                }
            }

            var msg = current.Message;
            if (msg.Contains("23505", StringComparison.OrdinalIgnoreCase) ||
                msg.Contains("duplicate key", StringComparison.OrdinalIgnoreCase) ||
                msg.Contains("unique constraint", StringComparison.OrdinalIgnoreCase) ||
                msg.Contains("uq_practice_answers", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            current = current.InnerException;
        }

        return false;
    }
}
