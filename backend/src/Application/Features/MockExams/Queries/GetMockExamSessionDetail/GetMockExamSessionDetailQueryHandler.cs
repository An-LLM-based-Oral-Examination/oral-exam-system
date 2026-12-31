using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.MockExams.Queries.GetMockExamSessionDetail;

public sealed class GetMockExamSessionDetailQueryHandler
    : IRequestHandler<GetMockExamSessionDetailQuery, Result<MockExamScorecardDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IAiGradingService? _aiGradingService;
    private readonly IStorageService? _storageService;

    public GetMockExamSessionDetailQueryHandler(
        IApplicationDbContext context,
        IAiGradingService? aiGradingService = null,
        IStorageService? storageService = null)
    {
        _context = context;
        _aiGradingService = aiGradingService;
        _storageService = storageService;
    }

    public async Task<Result<MockExamScorecardDto>> Handle(
        GetMockExamSessionDetailQuery request,
        CancellationToken cancellationToken)
    {
        var session = await _context.MockExamSessions
            .AsNoTracking()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Answers)
                .ThenInclude(a => a.Question)
                    .ThenInclude(pq => pq.Clo)
            .Include(s => s.Answers)
                .ThenInclude(a => a.Question)
                    .ThenInclude(pq => pq.QuestionType)
            .Include(s => s.Answers)
                .ThenInclude(a => a.Question)
                    .ThenInclude(pq => pq.Items)
            .Include(s => s.Answers)
                .ThenInclude(a => a.Question)
                    .ThenInclude(pq => pq.Rubric)
                        .ThenInclude(r => r.Criteria)
            .Include(s => s.Answers)
                .ThenInclude(a => a.QuestionItem)
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session == null)
        {
            return Result<MockExamScorecardDto>.Failure("NOT_FOUND: Không tìm thấy thông tin ca thi thử.");
        }

        if (!request.IsElevatedRole && session.StudentId != request.StudentId)
        {
            return Result<MockExamScorecardDto>.Failure("FORBIDDEN: Bạn không có quyền truy cập ca thi này.");
        }

        var nowUtc = DateTime.UtcNow;
        var isInProgress = string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase);
        var baseDurationForExpiry = isInProgress
            ? await MockExamClockHelper.ResolveBaseDurationMinutesAsync(_context, session, cancellationToken)
            : 0;
        var isExpiredInProgress = isInProgress
            && MockExamClockHelper.IsSessionExpired(session, nowUtc, baseDurationForExpiry, graceSeconds: 10);
        var isPendingDeferredGrading = string.Equals(session.Status, "submitted", StringComparison.OrdinalIgnoreCase)
            && (!session.TotalScore.HasValue
                || session.Answers.Any(a => !string.IsNullOrWhiteSpace(a.AnswerText) && a.Status != "graded"));

        if (request.AttemptLazyGrading && _aiGradingService != null && (isExpiredInProgress || isPendingDeferredGrading))
        {
            var isBlockedByDlq = await _context.DeadLetterQueues
                .AsNoTracking()
                .AnyAsync(
                    q => q.TaskType == "MockExamGrading"
                         && q.CorrelationId == session.Id
                         && (q.Status == "abandoned"
                             || (q.Status == "pending" && q.NextRetryAt != null && q.NextRetryAt > nowUtc)),
                    cancellationToken);

            if (!isBlockedByDlq)
            {
                try
                {
                    var submitHandler = new SubmitMockExamSessionCommandHandler(_context, _aiGradingService, _storageService);
                    var autoGradedResult = await submitHandler.Handle(
                        new SubmitMockExamSessionCommand(session.Id, session.StudentId),
                        cancellationToken);
                    if (autoGradedResult.IsSuccess && autoGradedResult.Value != null)
                    {
                        return autoGradedResult;
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    // Nếu AI vẫn đang tạm thời gián đoạn, tiếp tục trả về dữ liệu hiện có đã lưu của các câu trả lời
                    _ = ex;
                }
            }
        }

        var orderedAnswers = MockExamAnswerOrdering.OrderAnswers(session.Answers);
        var resolvedStructure = await MockExamTwoTierHelper.ResolveSessionMockStructureAsync(
            _context,
            session,
            cancellationToken);
        var isTwoTierSession = resolvedStructure is not null
            && (MockExamTwoTierHelper.IsTwoTierBlueprint(session.Course, resolvedStructure)
                || MockSectionClock.DurationMinutes(session) > 0);
        var questionScores = new List<MockExamQuestionScoreDto>();
        var answerScorePairs = new List<(MockExamAnswer Answer, MockExamQuestionScoreDto Score)>();
        bool isOverdue = session.SubmittedAt.HasValue && session.SubmittedAt.Value > session.ExpiresAt.AddSeconds(10);
        var unansweredReason = isOverdue
            ? "Hết giờ làm bài - Không có câu trả lời"
            : "Thí sinh không trả lời câu hỏi này";

        int mainOrderIndex = 0;
        for (int i = 0; i < orderedAnswers.Count; i++)
        {
            var a = orderedAnswers[i];
            if (a.IsFollowUp && string.IsNullOrWhiteSpace(a.AnswerText))
            {
                continue;
            }

            if (!a.IsFollowUp)
            {
                mainOrderIndex++;
            }

            var q = a.Question;
            int orderIndex = a.OrderIndex > 0 ? a.OrderIndex : mainOrderIndex;
            var aiEval = a.AiEvaluations?.OrderByDescending(e => e.EvaluatedAt).FirstOrDefault();
            var questionItem = a.QuestionItem
                ?? (a.QuestionItemId.HasValue ? q.Items?.FirstOrDefault(it => it.Id == a.QuestionItemId.Value) : null);
            var displayTitle = a.IsFollowUp
                ? $"Câu hỏi phụ · {q.Title}"
                : (questionItem is not null ? $"{q.Title} · Câu {questionItem.OrderIndex}" : q.Title);
            var displayContent = a.IsFollowUp
                ? (!string.IsNullOrWhiteSpace(a.PromptText) ? a.PromptText! : q.Content)
                : (questionItem is not null ? questionItem.PromptText : q.Content);
            var isAnswerAwaitingAi = aiEval == null
                && !string.IsNullOrWhiteSpace(a.AnswerText)
                && (isPendingDeferredGrading || !string.Equals(a.Status, "graded", StringComparison.OrdinalIgnoreCase));

            var criterionScores = new List<MockExamCriterionScoreDto>();
            if (!isAnswerAwaitingAi)
            {
                var allRubricCriteria = q.Rubric?.Criteria?.OrderBy(x => x.OrderIndex).ToList() ?? new List<RubricCriterion>();
                List<RubricCriterion> effectiveCriteria;
                if (aiEval?.Details != null && aiEval.Details.Count > 0)
                {
                    var rubricById = allRubricCriteria.ToDictionary(c => c.Id);
                    var snapshottedCriteria = new List<RubricCriterion>(aiEval.Details.Count);
                    var seenIds = new HashSet<Guid>();
                    foreach (var detail in aiEval.Details)
                    {
                        if (!seenIds.Add(detail.CriterionId))
                        {
                            continue;
                        }

                        var matchedCriterion = detail.Criterion
                            ?? (rubricById.TryGetValue(detail.CriterionId, out var fromRubric) ? fromRubric : null);
                        if (matchedCriterion is not null)
                        {
                            snapshottedCriteria.Add(matchedCriterion);
                        }
                    }

                    effectiveCriteria = snapshottedCriteria.Count > 0
                        ? snapshottedCriteria.OrderBy(c => c.OrderIndex).ToList()
                        : allRubricCriteria;
                }
                else
                {
                    effectiveCriteria = allRubricCriteria;
                }

                foreach (var c in effectiveCriteria)
                {
                    var detail = aiEval?.Details?.FirstOrDefault(d => d.CriterionId == c.Id);
                    var score = detail?.Score ?? 0.0m;
                    var comment = detail?.Comment ?? (string.IsNullOrWhiteSpace(a.AnswerText)
                        ? unansweredReason
                        : string.Empty);

                    criterionScores.Add(new MockExamCriterionScoreDto(
                        CriterionId: c.Id,
                        CriterionName: c.CriterionName,
                        BloomLevel: c.BloomLevel,
                        MaxScore: c.MaxScore,
                        Score: score,
                        Comment: comment,
                        CloCode: q.Clo?.CloCode
                    ));
                }
            }

            var questionScoreItem = new MockExamQuestionScoreDto(
                QuestionId: q.Id,
                OrderIndex: orderIndex,
                Title: displayTitle,
                Content: displayContent,
                BloomLevel: q.BloomLevel ?? "Remember",
                Difficulty: q.Difficulty,
                Transcript: a.AnswerText,
                Score: aiEval?.TotalScore ?? 0.0m,
                Feedback: aiEval?.Feedback ?? (string.IsNullOrWhiteSpace(a.AnswerText) ? unansweredReason : null),
                ConfidenceScore: isAnswerAwaitingAi ? null : (aiEval?.ConfidenceScore ?? 1.0m),
                CriteriaScores: criterionScores,
                ImageUrl: a.IsFollowUp ? null : q.ImageUrl,
                ImageDescription: a.IsFollowUp ? null : q.ImageDescription,
                IsFollowUp: a.IsFollowUp,
                AnswerId: a.Id,
                ParentAnswerId: a.ParentAnswerId,
                CloCode: q.Clo?.CloCode,
                QuestionItemId: a.QuestionItemId,
                InputModality: a.InputModality,
                QuestionTypeId: q.QuestionTypeId,
                QuestionTypeCode: q.QuestionType?.Code,
                QuestionTypeName: q.QuestionType?.Name,
                ArchetypeCode: q.QuestionType?.ArchetypeCode
            );
            questionScores.Add(questionScoreItem);
            if (!a.IsFollowUp)
            {
                answerScorePairs.Add((a, questionScoreItem));
            }
        }

        var mainAnswers = orderedAnswers.Where(a => !a.IsFollowUp).ToList();
        int expectedTotalQuestions = mainAnswers.Count;
        if (mainAnswers.Count == 0)
        {
            var structureTotalQuestions = await _context.ExamStructures
                .AsNoTracking()
                .Where(s => s.CourseId == session.CourseId && s.IsActive)
                .WhereMockOnly(_context)
                .OrderByDescending(s => s.CreatedAt)
                .Select(s => s.TotalQuestions)
                .FirstOrDefaultAsync(cancellationToken);

            expectedTotalQuestions = structureTotalQuestions > 0
                ? structureTotalQuestions
                : (session.Course is { MockExamTotalQuestions: > 0 }
                    ? session.Course.MockExamTotalQuestions
                    : 0);
        }
        if (mainAnswers.Count == 0 && expectedTotalQuestions > 0)
        {
            var existingQuestionIds = mainAnswers.Select(a => a.QuestionId).ToHashSet();
            var missingCandidates = (await _context.PracticeQuestions
                .AsNoTracking()
                .Include(pq => pq.Clo)
                .Include(pq => pq.QuestionType)
                .Include(pq => pq.Rubric)
                    .ThenInclude(r => r.Criteria)
                .Where(pq => pq.CourseId == session.CourseId && pq.IsActive && !pq.IsDeleted && pq.ApprovalStatus == ApprovalStatus.Approved && !existingQuestionIds.Contains(pq.Id))
                .OrderBy(pq => pq.CreatedAt)
                .ToListAsync(cancellationToken))
                .Where(pq => !PracticeQuestionAuthoringHelper.IsPart4Archetype(pq.QuestionType?.ArchetypeCode?.Trim().ToUpperInvariant()))
                .ToList();

            int targetTotal = expectedTotalQuestions > 0
                ? expectedTotalQuestions
                : mainAnswers.Count + missingCandidates.Count;
            int neededCount = Math.Max(0, targetTotal - mainAnswers.Count);

            foreach (var missingQ in missingCandidates.Take(neededCount))
            {
                mainOrderIndex++;
                var criterionScores = (missingQ.Rubric?.Criteria?.OrderBy(x => x.OrderIndex) ?? Enumerable.Empty<RubricCriterion>())
                    .Select(c => new MockExamCriterionScoreDto(
                        CriterionId: c.Id,
                        CriterionName: c.CriterionName,
                        BloomLevel: c.BloomLevel,
                        MaxScore: c.MaxScore,
                        Score: 0.0m,
                        Comment: unansweredReason,
                        CloCode: missingQ.Clo?.CloCode
                    ))
                    .ToList();

                questionScores.Add(new MockExamQuestionScoreDto(
                    QuestionId: missingQ.Id,
                    OrderIndex: mainOrderIndex,
                    Title: missingQ.Title,
                    Content: missingQ.Content,
                    BloomLevel: missingQ.BloomLevel ?? "Remember",
                    Difficulty: missingQ.Difficulty,
                    Transcript: null,
                    Score: 0.0m,
                    Feedback: unansweredReason,
                    ConfidenceScore: 1.0m,
                    CriteriaScores: criterionScores,
                    ImageUrl: missingQ.ImageUrl,
                    ImageDescription: missingQ.ImageDescription,
                    IsFollowUp: false,
                    AnswerId: null,
                    ParentAnswerId: null,
                    CloCode: missingQ.Clo?.CloCode
                ));
            }
        }

        var mainScores = questionScores.Where(x => !x.IsFollowUp).ToList();
        bool isGradingPending = string.Equals(session.Status, "submitted", StringComparison.OrdinalIgnoreCase)
            && !session.TotalScore.HasValue;

        List<MockExamSectionScorecardDto>? sectionBreakdowns = null;
        decimal computedTwoTierScore = 0.0m;
        if (isTwoTierSession && !isGradingPending)
        {
            (sectionBreakdowns, computedTwoTierScore) = MockExamTwoTierHelper.BuildSectionBreakdowns(
                resolvedStructure!,
                answerScorePairs);
        }

        decimal totalScore = session.TotalScore ?? (isTwoTierSession
            ? computedTwoTierScore
            : (mainScores.Count > 0
                ? MockExamPoints.Total(session.ResultSectionsJson, mainScores.Count, mainScores.Select(x => (x.OrderIndex, x.Score)))
                : 0.0m));

        var sectionDtos = isTwoTierSession
            ? await MockExamTwoTierHelper.BuildSectionsDtoAsync(
                resolvedStructure!,
                orderedAnswers,
                _storageService,
                session.CourseId,
                cancellationToken)
            : null;

        string classification = isGradingPending
            ? "Đang chờ chấm điểm"
            : totalScore switch
            {
                >= 9.0m => "Xuất sắc",
                >= 8.0m => "Giỏi",
                >= 6.5m => "Khá",
                >= 5.0m => "Trung bình",
                _ => "Yếu"
            };

        int totalQuestions = mainScores.Count > 0
            ? mainScores.Count
            : expectedTotalQuestions;
        int answeredQuestions = mainScores.Count(q => !string.IsNullOrWhiteSpace(q.Transcript));
        int durationMinutes = baseDurationForExpiry > 0
            ? baseDurationForExpiry
            : await MockExamClockHelper.ResolveBaseDurationMinutesAsync(
                _context,
                session,
                cancellationToken);

        var sysBufferStr = await _context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "TranscriptBufferSeconds")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);

        var transcriptBufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(
            session.Course?.TranscriptBufferSeconds,
            sysBufferStr);

        var maxFollowUps = session.HasFollowUp
            ? Math.Clamp(session.Course is { MaxFollowUpQuestions: > 0 } ? session.Course.MaxFollowUpQuestions : 2, 1, 5)
            : 0;

        var summaryCloCode = string.Join(
            " · ",
            mainScores
                .Select(q => q.CloCode?.Trim())
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Distinct(StringComparer.OrdinalIgnoreCase));

        var scorecard = new MockExamScorecardDto(
            SessionId: session.Id,
            CourseId: session.CourseId,
            CourseCode: session.Course?.Code ?? string.Empty,
            CourseName: session.Course?.Name ?? string.Empty,
            TotalScore: totalScore,
            Classification: classification,
            TotalQuestions: totalQuestions,
            AnsweredQuestions: answeredQuestions,
            DurationMinutes: durationMinutes,
            IsOverdue: isOverdue,
            StartedAt: session.StartedAt,
            SubmittedAt: session.SubmittedAt ?? session.StartedAt,
            Questions: MockExamQuestionScoreDto.WithSections(questionScores, session.ResultSectionsJson),
            CloCode: string.IsNullOrWhiteSpace(summaryCloCode) ? null : summaryCloCode,
            IsGradingPending: isGradingPending,
            TranscriptBufferSeconds: transcriptBufferSeconds,
            MaxFollowUps: maxFollowUps,
            ExamInputMode: CourseLearningPolicyHelper.NormalizeExamInputMode(session.Course?.ExamInputMode),
            SectionBreakdowns: sectionBreakdowns,
            Sections: sectionDtos,
            AcademicProgramCode: session.Course?.AcademicProgram?.Code
        );

        return Result<MockExamScorecardDto>.Success(scorecard);
    }
}
