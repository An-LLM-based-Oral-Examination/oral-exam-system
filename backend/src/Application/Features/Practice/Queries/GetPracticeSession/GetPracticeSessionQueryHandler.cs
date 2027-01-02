using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Practice.Queries.GetPracticeSession;

public sealed class GetPracticeSessionQueryHandler(
    IApplicationDbContext context,
    ILogger<GetPracticeSessionQueryHandler>? logger = null,
    TimeProvider? clock = null,
    IServiceProvider? serviceProvider = null)
    : IRequestHandler<GetPracticeSessionQuery, Result<PracticeSessionDetailDto>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly IStorageService? _storageService = serviceProvider?.GetService(typeof(IStorageService)) as IStorageService;

    public async Task<Result<PracticeSessionDetailDto>> Handle(GetPracticeSessionQuery request, CancellationToken cancellationToken)
    {
        var session = await context.PracticeSessions
            .Include(s => s.Course)
                .ThenInclude(c => c!.AcademicProgram)
            .Include(s => s.Student)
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
            return Result<PracticeSessionDetailDto>.Failure("Phiên luyện tập không tồn tại.");
        }

        if (!request.IsElevatedRole && request.RequestingUserId.HasValue && request.RequestingUserId.Value != Guid.Empty && session.StudentId != request.RequestingUserId.Value)
        {
            return Result<PracticeSessionDetailDto>.Failure("Bạn không có quyền truy cập phiên luyện tập này.");
        }

        if (string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                int timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(context, cancellationToken);
                await PracticeSessionTimeoutHelper.TryAutoCloseIfTimedOutAsync(
                    context,
                    session,
                    timeoutMinutes,
                    cancellationToken,
                    utcNow: _clock.GetUtcNow().UtcDateTime);
            }
            catch (Exception ex)
            {
                logger?.LogWarning(ex, "Lỗi xảy ra trong quá trình tự động đóng phiên luyện tập hết hạn {SessionId}. Tiếp tục trả về thông tin phiên.", session.Id);
            }
        }

        var isFullSession = string.Equals(session.PracticeMode, "full_session", StringComparison.OrdinalIgnoreCase);
        var isLiveVoice = string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase);

        var sessionAnswers = session.Answers ?? Array.Empty<Domain.Entities.PracticeAnswer>();

        var orderedQuestionIds = new List<Guid>(session.SelectedQuestionIds ?? new List<Guid>());
        foreach (var answeredQid in sessionAnswers
                     .OrderBy(a => a.OrderIndex > 0 ? a.OrderIndex : int.MaxValue)
                     .ThenBy(a => a.SubmittedAt)
                     .Select(a => a.QuestionId))
        {
            if (answeredQid != Guid.Empty && !orderedQuestionIds.Contains(answeredQid))
            {
                orderedQuestionIds.Add(answeredQid);
            }
        }

        // Lấy danh sách câu hỏi thuộc phiên (nếu đã có danh sách ID) hoặc fallback theo Course (riêng live_voice v3.1 không gắn câu hỏi cố định nên giữ rỗng)
        var courseQuestions = orderedQuestionIds.Count > 0
            ? await context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r.Criteria)
                .AsSplitQuery()
                .Where(q => orderedQuestionIds.Contains(q.Id))
                .ToListAsync(cancellationToken)
            : isLiveVoice
                ? new List<Domain.Entities.PracticeQuestion>()
                : await context.PracticeQuestions
                    .AsNoTracking()
                    .Include(q => q.QuestionType)
                    .Include(q => q.Items)
                    .Include(q => q.Rubric)
                        .ThenInclude(r => r.Criteria)
                    .AsSplitQuery()
                    .Where(q => q.CourseId == session.CourseId && q.IsActive && !q.IsDeleted && q.ApprovalStatus == ApprovalStatus.Approved)
                    .ToListAsync(cancellationToken);

        var questionById = courseQuestions?.ToDictionary(q => q.Id) ?? new Dictionary<Guid, Domain.Entities.PracticeQuestion>();

        List<PracticeQuestionDto> questions;
        if (orderedQuestionIds.Count > 0)
        {
            questions = new List<PracticeQuestionDto>(orderedQuestionIds.Count);
            foreach (var id in orderedQuestionIds)
            {
                if (questionById.TryGetValue(id, out var q))
                {
                    questions.Add(await PracticeQuestionDtoHelper.ToPracticeQuestionDtoAsync(q, _storageService, cancellationToken));
                }
            }
        }
        else if (isLiveVoice)
        {
            questions = new List<PracticeQuestionDto>();
        }
        else
        {
            IEnumerable<Domain.Entities.PracticeQuestion> filteredQuestions = (courseQuestions ?? new List<Domain.Entities.PracticeQuestion>())
                .Where(q => !PracticeQuestionDtoHelper.IsPart4Archetype(q.QuestionType?.ArchetypeCode));

            var selectedTypeIds = PracticeQuestionDtoHelper.ParseSelectedQuestionTypeIds(session.SelectedQuestionTypeIdsJson);
            if (selectedTypeIds.Count > 0)
            {
                var selectedTypeSet = selectedTypeIds.ToHashSet();
                filteredQuestions = filteredQuestions.Where(q =>
                    q.QuestionTypeId.HasValue &&
                    selectedTypeSet.Contains(q.QuestionTypeId.Value));
            }

            var selectedDiffs = (session.DifficultiesList ?? Enumerable.Empty<string>())
                .Where(d => !string.IsNullOrWhiteSpace(d))
                .Select(d => d.Trim().ToLowerInvariant())
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            if (selectedDiffs.Count > 0)
            {
                filteredQuestions = filteredQuestions.Where(q =>
                    !string.IsNullOrWhiteSpace(q.Difficulty) &&
                    selectedDiffs.Contains(q.Difficulty.Trim().ToLowerInvariant()));
            }

            if (!isFullSession)
            {
                filteredQuestions = filteredQuestions.Take(1);
            }

            questions = new List<PracticeQuestionDto>();
            foreach (var q in filteredQuestions)
            {
                questions.Add(await PracticeQuestionDtoHelper.ToPracticeQuestionDtoAsync(q, _storageService, cancellationToken));
            }
        }

        var maxFollowUpConfig = await context.SystemConfigs
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.Key == "MaxPracticeFollowUpQuestions", cancellationToken);
        int maxAllowedFollowUps = (maxFollowUpConfig != null && int.TryParse(maxFollowUpConfig.Value, out var parsedMaxFollowUps))
            ? Math.Clamp(parsedMaxFollowUps, 1, 5)
            : 2;

        var answerDtos = sessionAnswers
            .OrderBy(a => a.OrderIndex > 0 ? a.OrderIndex : int.MaxValue)
            .ThenBy(a => a.IsFollowUp ? 1 : 0)
            .ThenBy(a => a.SubmittedAt)
            .Select(a =>
            {
                var evaluation = (a.AiEvaluations ?? Enumerable.Empty<Domain.Entities.AiEvaluation>())
                    .OrderByDescending(e => e.EvaluatedAt)
                    .FirstOrDefault();
                var isInProgress = string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase);
                var qArchetype = questionById.TryGetValue(a.QuestionId, out var qForArchetype)
                    ? qForArchetype.QuestionType?.ArchetypeCode
                    : null;
                var followUpAllowed = !a.QuestionItemId.HasValue
                    && !QuestionArchetype.ForbidsFollowUp(qArchetype)
                    && !string.Equals(qArchetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase);
                bool isBorderline = isInProgress &&
                                    !isFullSession &&
                                    !isLiveVoice &&
                                    followUpAllowed &&
                                    evaluation != null &&
                                    evaluation.TotalScore >= 4.0m &&
                                    evaluation.TotalScore <= 8.0m;

                int followUpsCountForQuestion = sessionAnswers.Count(x => x.QuestionId == a.QuestionId && x.IsFollowUp && x.SubmittedAt <= a.SubmittedAt);
                bool hasChildFollowUp = sessionAnswers.Any(x =>
                    x.Id != a.Id &&
                    (x.ParentAnswerId == a.Id ||
                     (x.QuestionId == a.QuestionId && x.SubmittedAt > a.SubmittedAt)));
                bool hasProgressedToLaterQuestion = !isFullSession &&
                    (sessionAnswers.Any(x => x.QuestionId != a.QuestionId && x.SubmittedAt > a.SubmittedAt) ||
                     (session.SelectedQuestionIds != null &&
                      session.SelectedQuestionIds.Count > 0 &&
                      session.SelectedQuestionIds[^1] != a.QuestionId &&
                      session.SelectedQuestionIds.Contains(a.QuestionId)));
                bool needsFollowUp = isBorderline && !hasChildFollowUp && !hasProgressedToLaterQuestion && followUpsCountForQuestion < maxAllowedFollowUps;

                string? followUpPrompt = FollowUpPromptBuilder.ResolveEvaluationFollowUpPrompt(evaluation);
                if (needsFollowUp)
                {
                    try
                    {
                        var persistedFollowUp = followUpPrompt;
                        if (!string.IsNullOrWhiteSpace(persistedFollowUp))
                        {
                            followUpPrompt = persistedFollowUp;
                        }
                        else
                        {
                            questionById.TryGetValue(a.QuestionId, out var qEntity);
                            var mainAnsText = sessionAnswers
                                .Where(x => x.QuestionId == a.QuestionId && !x.IsFollowUp)
                                .OrderBy(x => x.SubmittedAt)
                                .Select(x => x.AnswerText)
                                .FirstOrDefault();
                            var prevPrompts = sessionAnswers
                                .Where(x => x.QuestionId == a.QuestionId && x.SubmittedAt < a.SubmittedAt)
                                .SelectMany(x => (x.AiEvaluations ?? Enumerable.Empty<Domain.Entities.AiEvaluation>()).OrderByDescending(e => e.EvaluatedAt).Take(1))
                                .Select(FollowUpPromptBuilder.ResolveEvaluationFollowUpPrompt)
                                .Where(p => !string.IsNullOrWhiteSpace(p))
                                .Select(p => p!.Trim())
                                .Distinct(StringComparer.OrdinalIgnoreCase)
                                .ToList();

                            var weakestDetail = evaluation?.Details
                                .OrderBy(d => d.Criterion != null && d.Criterion.MaxScore > 0m ? d.Score / d.Criterion.MaxScore : d.Score)
                                .FirstOrDefault();
                            int nextFollowUpSequence = followUpsCountForQuestion + 1;
                            var candidatePrompt = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                                session.Course?.Code,
                                null,
                                null,
                                nextFollowUpSequence,
                                weakestDetail?.Criterion?.CriterionName,
                                weakestDetail?.Criterion?.Description,
                                evaluation?.Details?.Select(d => d.Criterion?.CriterionName ?? string.Empty),
                                qEntity?.Content,
                                null,
                                a.AnswerText,
                                mainAnsText,
                                prevPrompts,
                                academicProgramCode: session.Course?.AcademicProgram?.Code);

                            if (!string.IsNullOrWhiteSpace(candidatePrompt))
                            {
                                followUpPrompt = candidatePrompt;
                            }
                            else
                            {
                                needsFollowUp = false;
                                followUpPrompt = null;
                            }
                        }
                    }
                    catch
                    {
                        needsFollowUp = false;
                        followUpPrompt = null;
                    }
                }

                return new PracticeAnswerDetailDto
                {
                    AnswerId = a.Id,
                    QuestionId = a.QuestionId,
                    QuestionItemId = a.QuestionItemId,
                    InputModality = string.IsNullOrWhiteSpace(a.InputModality) ? "VOICE" : a.InputModality,
                    AnswerText = a.AnswerText,
                    IsFollowUp = a.IsFollowUp,
                    ParentAnswerId = a.ParentAnswerId,
                    PromptText = a.PromptText,
                    Status = a.Status,
                    SubmittedAt = a.SubmittedAt,
                    TotalScore = evaluation?.TotalScore,
                    Feedback = evaluation?.Feedback,
                    ConfidenceScore = evaluation?.ConfidenceScore,
                    IsSuspicious = evaluation != null
                        ? (evaluation.ConfidenceScore < 0.70m ||
                           evaluation.TotalScore == 0.0m ||
                           (!string.IsNullOrWhiteSpace(evaluation.CotTrace) &&
                            evaluation.CotTrace.Contains("[NON_ANSWER_GUARD]", StringComparison.OrdinalIgnoreCase)))
                        : null,
                    NeedsFollowUp = needsFollowUp,
                    FollowUpPrompt = followUpPrompt,
                    CriteriaScores = evaluation?.Details != null
                        ? evaluation.Details
                            .OrderBy(d => d.Criterion != null ? d.Criterion.OrderIndex : 0)
                            .Select(d =>
                            {
                                var critName = d.Criterion?.CriterionName;
                                var critMaxScore = d.Criterion?.MaxScore ?? 0m;
                                if ((string.IsNullOrWhiteSpace(critName) || critMaxScore <= 0m) &&
                                    questionById.TryGetValue(a.QuestionId, out var qRef))
                                {
                                    var matchedCrit = qRef.Rubric?.Criteria.FirstOrDefault(c => c.Id == d.CriterionId);
                                    if (string.IsNullOrWhiteSpace(critName))
                                    {
                                        critName = matchedCrit?.CriterionName;
                                    }

                                    if (critMaxScore <= 0m && matchedCrit != null)
                                    {
                                        critMaxScore = matchedCrit.MaxScore;
                                    }
                                }

                                return new PracticeEvaluationDetailDto
                                {
                                    CriterionId = d.CriterionId,
                                    CriterionName = critName ?? string.Empty,
                                    Score = d.Score,
                                    MaxScore = critMaxScore > 0m ? critMaxScore : 10.0m,
                                    Comment = d.Comment
                                };
                            }).ToList()
                        : new List<PracticeEvaluationDetailDto>()
                };
            }).ToList();

        var sysBufferStr = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "TranscriptBufferSeconds")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);

        var bufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(
            session.Course?.TranscriptBufferSeconds,
            sysBufferStr);
        var examInputMode = CourseLearningPolicyHelper.NormalizeExamInputMode(session.Course?.ExamInputMode);

        var result = new PracticeSessionDetailDto
        {
            SessionId = session.Id,
            CourseId = session.CourseId,
            AcademicProgramCode = session.Course?.AcademicProgram?.Code,
            CourseCode = session.Course != null ? session.Course.Code : string.Empty,
            CourseName = session.Course != null ? session.Course.Name : string.Empty,
            StudentId = session.StudentId,
            StudentName = session.Student != null ? session.Student.FullName : string.Empty,
            PracticeMode = session.PracticeMode,
            Status = session.Status,
            TotalScore = PracticeSessionTimeoutHelper.ResolveSessionTotalScore(session, sessionAnswers, questionById),
            TranscriptBufferSeconds = bufferSeconds,
            ExamInputMode = examInputMode,
            StartedAt = session.StartedAt,
            EndedAt = session.CompletedAt,
            LivePersona = session.LivePersona,
            LiveDurationSeconds = session.LiveDurationSeconds,
            LiveOffTopicStrikes = isLiveVoice ? session.LiveOffTopicStrikes : null,
            LiveTerminationReason = session.LiveTerminationReason,
            LiveTranscriptJson = session.LiveTranscriptJson,
            LiveSummaryText = session.LiveSummaryText,
            Questions = questions,
            Answers = answerDtos
        };

        return Result<PracticeSessionDetailDto>.Success(result);
    }
}
