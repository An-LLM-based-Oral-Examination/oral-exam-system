using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using OralExamination.API.Hubs;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Exceptions;
using Polly;
using Polly.Retry;
using Microsoft.EntityFrameworkCore;
using System;
using System.Collections.Concurrent;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.API.Workers;

public class GradingQueueWorker : BackgroundService
{
    private readonly IGradingQueueChannel _queueChannel;
    private readonly IServiceProvider _serviceProvider;
    private readonly IHubContext<PracticeHub, IPracticeClient> _hubContext;
    private readonly IHubContext<InClassShiftHub, IInClassShiftClient>? _inClassHubContext;
    private readonly IInClassGradingCompletionTracker? _inClassGradingTracker;
    private readonly ILogger<GradingQueueWorker> _logger;
    private readonly int _maxDegreeOfParallelism;
    private readonly ConcurrentDictionary<(bool IsInClass, Guid ItemId), byte> _inFlightTasks = new();

    // Cấu hình Polly Resilience Pipeline: Retry 3 lần với Exponential Backoff (mặc định 2s, 4s, 8s)
    private readonly ResiliencePipeline _resiliencePipeline;

    public GradingQueueWorker(
        IGradingQueueChannel queueChannel,
        IServiceProvider serviceProvider,
        IHubContext<PracticeHub, IPracticeClient> hubContext,
        ILogger<GradingQueueWorker> logger,
        IConfiguration? configuration = null,
        IHubContext<InClassShiftHub, IInClassShiftClient>? inClassHubContext = null,
        IInClassGradingCompletionTracker? inClassGradingTracker = null)
    {
        _queueChannel = queueChannel;
        _serviceProvider = serviceProvider;
        _hubContext = hubContext;
        _inClassHubContext = inClassHubContext;
        _inClassGradingTracker = inClassGradingTracker;
        _logger = logger;

        var configuredParallelism = configuration?["GradingQueue:MaxDegreeOfParallelism"]
            ?? configuration?["GradingQueue__MaxDegreeOfParallelism"]
            ?? Environment.GetEnvironmentVariable("GRADING_QUEUE_MAX_PARALLELISM");
        _maxDegreeOfParallelism = int.TryParse(configuredParallelism, out var parsedParallelism)
            ? Math.Clamp(parsedParallelism, 1, 32)
            : 12;

        var configuredRetryDelayMs = configuration?["GradingQueue:RetryDelayMilliseconds"]
            ?? configuration?["GradingQueue__RetryDelayMilliseconds"];
        var retryDelayMs = int.TryParse(configuredRetryDelayMs, out var parsedRetryDelayMs)
            ? Math.Clamp(parsedRetryDelayMs, 0, 60000)
            : 2000;

        _resiliencePipeline = new ResiliencePipelineBuilder()
            .AddRetry(new RetryStrategyOptions
            {
                MaxRetryAttempts = 3,
                BackoffType = DelayBackoffType.Exponential,
                Delay = TimeSpan.FromMilliseconds(retryDelayMs),
                ShouldHandle = new PredicateBuilder().Handle<Exception>(ShouldRetryGradingException)
            })
            .Build();
    }

    private sealed class PermanentGradingConfigurationException(string message) : InvalidOperationException(message);

    private static bool ShouldRetryGradingException(Exception exception)
    {
        if (exception is AggregateException aggregateException)
        {
            foreach (var inner in aggregateException.InnerExceptions)
            {
                if (!ShouldRetryGradingException(inner))
                {
                    return false;
                }
            }

            return true;
        }

        Exception? current = exception;
        while (current is not null)
        {
            if (current is OneWayLockException or PermanentGradingConfigurationException)
            {
                return false;
            }

            if (current.Message.Contains("không tìm thấy câu hỏi", StringComparison.OrdinalIgnoreCase)
                || current.Message.Contains("barem rubric", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            current = current.InnerException;
        }

        return true;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            var parallelOptions = new ParallelOptions
            {
                MaxDegreeOfParallelism = _maxDegreeOfParallelism,
                CancellationToken = stoppingToken
            };

            await Parallel.ForEachAsync(
                _queueChannel.ReadAllAsync(stoppingToken),
                parallelOptions,
                async (task, workerToken) =>
                {
                    var isInClass = task.InClassSubmissionId.HasValue;
                    var inFlightKeyId = isInClass ? task.InClassSubmissionId!.Value : task.AnswerId;
                    var claimedInFlight = false;
                    try
                    {
                        if (inFlightKeyId != Guid.Empty)
                        {
                            if (!_inFlightTasks.TryAdd((isInClass, inFlightKeyId), 0))
                            {
                                _logger.LogInformation(
                                    "Bỏ qua tác vụ chấm trùng lặp đang được xử lý trong bộ nhớ: IsInClass={IsInClass}, ItemId={ItemId}.",
                                    isInClass,
                                    inFlightKeyId);
                                return;
                            }

                            claimedInFlight = true;
                        }

                        await ExecuteQueuedTaskAsync(task, stoppingToken, workerToken);
                    }
                    finally
                    {
                        if (claimedInFlight)
                        {
                            _inFlightTasks.TryRemove((isInClass, inFlightKeyId), out _);
                        }

                        if (isInClass)
                        {
                            _inClassGradingTracker?.MarkSettled(task.InClassSubmissionId!.Value);
                        }
                    }
                });
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Graceful shutdown khi Host dừng
        }
    }

    private async Task ExecuteQueuedTaskAsync(
        GradingTask task,
        CancellationToken stoppingToken,
        CancellationToken workerToken)
    {
        try
        {
            _logger.LogInformation("Processing GradingTask for Answer {AnswerId}, InClassSubmissionId {InClassId}", task.AnswerId, task.InClassSubmissionId);

            // Thực thi qua Polly Resilience Pipeline
            await _resiliencePipeline.ExecuteAsync(async ct =>
            {
                if (task.InClassSubmissionId.HasValue)
                {
                    await ProcessInClassGradingTaskAsync(task, ct);
                }
                else
                {
                    await ProcessGradingTaskAsync(task, ct);
                }
            }, workerToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested || workerToken.IsCancellationRequested)
        {
            return;
        }
        catch (Exception ex)
        {
            var skipErrorNotification = false;

            if (task.InClassSubmissionId.HasValue)
            {
                _logger.LogError(ex, "Lỗi nghiêm trọng khi chấm điểm AI cho InClassSubmission {SubmissionId}. Đẩy vào Dead-Letter Queue (DLQ).", task.InClassSubmissionId);

                try
                {
                    using var errorScope = _serviceProvider.CreateScope();
                    var errorDbContext = errorScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                    var now = DateTime.UtcNow;

                    var latestInClassSub = await errorDbContext.InClassExamSubmissions
                        .AsNoTracking()
                        .Where(s => s.Id == task.InClassSubmissionId.Value)
                        .Select(s => new { s.Status, s.AiScore, s.ShiftId })
                        .FirstOrDefaultAsync(CancellationToken.None);
                    var isShiftLocked = latestInClassSub != null && await errorDbContext.InClassExamShifts
                        .AsNoTracking()
                        .AnyAsync(
                            sh => sh.Id == latestInClassSub.ShiftId && (sh.IsLocked || sh.Status == "FINALIZED"),
                            CancellationToken.None);
                    var isInClassFinalOrGraded = latestInClassSub != null &&
                        (latestInClassSub.AiScore.HasValue ||
                         isShiftLocked ||
                         string.Equals(latestInClassSub.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(latestInClassSub.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
                         string.Equals(latestInClassSub.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase));

                    if (isInClassFinalOrGraded)
                    {
                        skipErrorNotification = true;
                        _logger.LogInformation(
                            "Bỏ qua ghi DLQ cho InClassSubmission {SubmissionId} vì bài đã ở trạng thái {Status} hoặc ca đã khóa.",
                            task.InClassSubmissionId.Value,
                            latestInClassSub!.Status);
                    }
                    else
                    {
                        var existingDlq = await errorDbContext.DeadLetterQueues
                            .Where(d => d.TaskType == "InClassGrading" &&
                                        d.CorrelationId == task.InClassSubmissionId.Value &&
                                        d.Status != "resolved")
                            .OrderByDescending(d => d.CreatedAt)
                            .FirstOrDefaultAsync(CancellationToken.None);
                        if (existingDlq != null)
                        {
                            existingDlq.ManagedByRole = "admin";
                            existingDlq.RetryCount += 3;
                            existingDlq.ErrorMessage = ex.Message;
                            existingDlq.LastAttemptAt = now;
                            existingDlq.ResolvedAt = null;
                            if (existingDlq.RetryCount >= 9)
                            {
                                existingDlq.Status = "abandoned";
                                existingDlq.NextRetryAt = null;
                            }
                            else
                            {
                                existingDlq.Status = "pending";
                                existingDlq.NextRetryAt = now.AddMinutes(5);
                            }
                        }
                        else
                        {
                            var dlqEntry = new DeadLetterQueue
                            {
                                TaskType = "InClassGrading",
                                CorrelationId = task.InClassSubmissionId.Value,
                                FlowType = "IN_CLASS_EXAM",
                                ManagedByRole = "admin",
                                PayloadJson = System.Text.Json.JsonSerializer.Serialize(task),
                                ErrorMessage = ex.Message,
                                RetryCount = 3,
                                Status = "pending",
                                NextRetryAt = now.AddMinutes(5),
                                LastAttemptAt = now,
                                CreatedAt = now
                            };
                            errorDbContext.DeadLetterQueues.Add(dlqEntry);
                        }

                        await errorDbContext.SaveChangesAsync(CancellationToken.None);
                    }
                }
                catch (Exception dlqEx)
                {
                    _logger.LogCritical(dlqEx, "Không thể ghi bản ghi vào DeadLetterQueue cho InClassSubmission {SubmissionId}!", task.InClassSubmissionId);
                }
            }
            else
            {
                _logger.LogError(ex, "Lỗi nghiêm trọng khi chấm điểm AI cho Answer {AnswerId}. Đẩy vào Dead-Letter Queue (DLQ).", task.AnswerId);

                // 1. Thực thi logic lưu DLQ và cập nhật answer.Status = "failed" TRƯỚC TIÊN (bảo đảm bền vững dữ liệu)
                try
                {
                    using var errorScope = _serviceProvider.CreateScope();
                    var errorDbContext = errorScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                    var now = DateTime.UtcNow;

                    var latestPracticeStatus = await errorDbContext.PracticeAnswers
                        .AsNoTracking()
                        .Where(a => a.Id == task.AnswerId)
                        .Select(a => a.Status)
                        .FirstOrDefaultAsync(CancellationToken.None);
                    var isPracticeAlreadyGraded = string.Equals(latestPracticeStatus, "graded", StringComparison.OrdinalIgnoreCase);

                    if (isPracticeAlreadyGraded)
                    {
                        skipErrorNotification = true;
                        _logger.LogInformation(
                            "Bỏ qua ghi DLQ và không hạ ngược trạng thái graded cho PracticeAnswer {AnswerId}.",
                            task.AnswerId);
                    }
                    else
                    {
                        var existingDlq = await errorDbContext.DeadLetterQueues
                            .Where(d => d.TaskType == "PracticeGrading" &&
                                        d.CorrelationId == task.AnswerId &&
                                        d.Status != "resolved")
                            .OrderByDescending(d => d.CreatedAt)
                            .FirstOrDefaultAsync(CancellationToken.None);
                        if (existingDlq != null)
                        {
                            existingDlq.ManagedByRole = "admin";
                            existingDlq.RetryCount += 3;
                            existingDlq.ErrorMessage = ex.Message;
                            existingDlq.LastAttemptAt = now;
                            existingDlq.ResolvedAt = null;
                            if (existingDlq.RetryCount >= 9)
                            {
                                existingDlq.Status = "abandoned";
                                existingDlq.NextRetryAt = null;
                            }
                            else
                            {
                                existingDlq.Status = "pending";
                                existingDlq.NextRetryAt = now.AddMinutes(5);
                            }
                        }
                        else
                        {
                            var dlqEntry = new DeadLetterQueue
                            {
                                TaskType = "PracticeGrading",
                                CorrelationId = task.AnswerId,
                                FlowType = "PRACTICE",
                                ManagedByRole = "admin",
                                PayloadJson = System.Text.Json.JsonSerializer.Serialize(task),
                                ErrorMessage = ex.Message,
                                RetryCount = 3,
                                Status = "pending",
                                NextRetryAt = now.AddMinutes(5),
                                LastAttemptAt = now,
                                CreatedAt = now
                            };
                            errorDbContext.DeadLetterQueues.Add(dlqEntry);
                        }

                        var answer = await errorDbContext.PracticeAnswers.FindAsync(new object[] { task.AnswerId });
                        if (answer != null && !string.Equals(answer.Status, "graded", StringComparison.OrdinalIgnoreCase))
                        {
                            answer.Status = "failed";
                        }

                        await errorDbContext.SaveChangesAsync(CancellationToken.None);
                    }
                }
                catch (Exception dlqEx)
                {
                    _logger.LogCritical(dlqEx, "Không thể ghi bản ghi vào DeadLetterQueue cho Answer {AnswerId}!", task.AnswerId);
                }
            }

            // Gửi thông báo thất bại cho frontend qua SignalR Group trong khối try/catch độc lập riêng biệt (áp dụng cho cả MF-05 và MF-01)
            if (!skipErrorNotification)
            {
                try
                {
                    const string gradingError = "Hệ thống AI hiện đang quá tải. Đã lưu bài làm và sẽ chấm lại sau.";
                    if (task.InClassSubmissionId.HasValue)
                    {
                        if (_inClassHubContext is not null)
                        {
                            var errorEntityId = task.AnswerId != Guid.Empty ? task.AnswerId : task.InClassSubmissionId.Value;
                            await _inClassHubContext.Clients
                                .Group(InClassShiftHub.StaffGroupName(task.SessionId))
                                .ReceiveGradingError(errorEntityId, gradingError);
                            if (task.StudentId != Guid.Empty)
                            {
                                await _inClassHubContext.Clients
                                    .Group(InClassShiftHub.StudentGroupName(task.SessionId, task.StudentId))
                                    .ReceiveGradingError(errorEntityId, gradingError);
                            }
                        }
                    }
                    else
                    {
                        await _hubContext.Clients.Group($"session_{task.SessionId}")
                            .ReceiveGradingError(task.AnswerId, gradingError);
                    }
                }
                catch (Exception signalrEx)
                {
                    _logger.LogWarning(signalrEx, "Không thể gửi SignalR ReceiveGradingError cho Session {SessionId}, Answer {AnswerId}", task.SessionId, task.AnswerId);
                }
            }
        }
    }

    private async Task ProcessGradingTaskAsync(GradingTask gradingTask, CancellationToken cancellationToken)
    {
        // Đánh dấu ProcessingStartedAt trong scope ngắn TRƯỚC khi gọi LLM để bộ quét cứu hộ 3p/30s
        // không đẩy trùng các câu luyện tập MF-01 đang được chấm hoạt động dưới tải 120 SV.
        if (gradingTask.AnswerId != Guid.Empty)
        {
            using var claimScope = _serviceProvider.CreateScope();
            var claimDbContext = claimScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var claimAnswer = await claimDbContext.PracticeAnswers
                .FirstOrDefaultAsync(a => a.Id == gradingTask.AnswerId, cancellationToken);

            if (claimAnswer != null)
            {
                if (string.Equals(claimAnswer.Status, "graded", StringComparison.OrdinalIgnoreCase))
                {
                    _logger.LogInformation("Bỏ qua chấm AI cho PracticeAnswer {AnswerId} vì bài đã ở trạng thái graded.", gradingTask.AnswerId);
                    await ResolvePendingDlqEntriesAsync(
                        claimDbContext,
                        gradingTask.AnswerId,
                        "Auto-resolved because practice answer was already graded.",
                        cancellationToken);
                    return;
                }

                claimAnswer.ProcessingStartedAt = DateTime.UtcNow;
                await claimDbContext.SaveChangesAsync(cancellationToken);
            }
        }

        using var scope = _serviceProvider.CreateScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
        var aiGradingService = scope.ServiceProvider.GetRequiredService<IAiGradingService>();

        var question = await dbContext.PracticeQuestions
            .Include(q => q.Course)
                .ThenInclude(c => c!.AcademicProgram)
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .AsSplitQuery()
            .FirstOrDefaultAsync(q => q.Id == gradingTask.QuestionId, cancellationToken);

        if (question == null || question.Rubric == null || !question.Rubric.Criteria.Any())
        {
            throw new PermanentGradingConfigurationException("Không tìm thấy câu hỏi hoặc barem rubric.");
        }

        var currentAnswerMeta = gradingTask.AnswerId != Guid.Empty
            ? await dbContext.PracticeAnswers
                .AsNoTracking()
                .Where(a => a.Id == gradingTask.AnswerId)
                .Select(a => new { a.PromptText, a.QuestionItemId, a.InputModality })
                .FirstOrDefaultAsync(cancellationToken)
            : null;
        var effectiveQuestionItemId = gradingTask.QuestionItemId ?? currentAnswerMeta?.QuestionItemId;
        var effectiveInputModality = !string.IsNullOrWhiteSpace(gradingTask.InputModality)
            ? gradingTask.InputModality.Trim().ToUpperInvariant()
            : (!string.IsNullOrWhiteSpace(currentAnswerMeta?.InputModality)
                ? currentAnswerMeta.InputModality.Trim().ToUpperInvariant()
                : "VOICE");
        var questionItem = effectiveQuestionItemId.HasValue
            ? question.Items?.FirstOrDefault(i => i.Id == effectiveQuestionItemId.Value)
            : null;
        var archetype = question.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;

        // Tải lịch sử các câu trả lời trước đó của cùng câu hỏi này trong phiên luyện tập
        var priorQuestionAnswers = await dbContext.PracticeAnswers
            .AsNoTracking()
            .Include(a => a.AiEvaluations)
                .ThenInclude(e => e.Details)
            .Where(a => a.SessionId == gradingTask.SessionId &&
                        a.QuestionId == gradingTask.QuestionId &&
                        a.Id != gradingTask.AnswerId)
            .OrderBy(a => a.SubmittedAt)
            .ToListAsync(cancellationToken);

        // Đếm tổng số lượt câu trả lời phụ của câu hỏi này trong phiên (bao gồm lượt hiện tại nếu IsFollowUp == true)
        var existingFollowUpsCount = priorQuestionAnswers.Count(a => a.IsFollowUp) + (gradingTask.IsFollowUp ? 1 : 0);

        var rootAnswer = priorQuestionAnswers.FirstOrDefault(a => !a.IsFollowUp);
        var orderedPriorAnswers = rootAnswer != null
            ? new[] { rootAnswer }.Concat(priorQuestionAnswers.Where(a => a.Id != rootAnswer.Id).OrderBy(a => a.SubmittedAt))
            : priorQuestionAnswers.OrderBy(a => a.SubmittedAt);
        var priorTranscripts = orderedPriorAnswers
            .Where(a => !string.IsNullOrWhiteSpace(a.AnswerText))
            .Select(a => a.AnswerText!.Trim())
            .ToList();
        var originalAnswerTranscript = priorTranscripts.Count > 0
            ? string.Join(" ", priorTranscripts)
            : (!gradingTask.IsFollowUp ? gradingTask.AnswerText : null);

        var previousFollowUpPrompts = priorQuestionAnswers
            .SelectMany(a => a.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).Take(1))
            .Select(FollowUpPromptBuilder.ResolveEvaluationFollowUpPrompt)
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p!.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        string? answeredFollowUpPrompt = null;
        if (gradingTask.IsFollowUp)
        {
            if (!string.IsNullOrWhiteSpace(currentAnswerMeta?.PromptText))
            {
                answeredFollowUpPrompt = currentAnswerMeta.PromptText.Trim();
            }
            else if (gradingTask.ParentAnswerId.HasValue)
            {
                var parentEval = await dbContext.AiEvaluations
                    .AsNoTracking()
                    .Where(e => e.PracticeAnswerId == gradingTask.ParentAnswerId.Value)
                    .OrderByDescending(e => e.EvaluatedAt)
                    .FirstOrDefaultAsync(cancellationToken);

                answeredFollowUpPrompt = FollowUpPromptBuilder.ResolveEvaluationFollowUpPrompt(parentEval);
            }

            if (string.IsNullOrWhiteSpace(answeredFollowUpPrompt))
            {
                answeredFollowUpPrompt = previousFollowUpPrompts.LastOrDefault();
            }

            if (!string.IsNullOrWhiteSpace(answeredFollowUpPrompt) &&
                !previousFollowUpPrompts.Contains(answeredFollowUpPrompt, StringComparer.OrdinalIgnoreCase))
            {
                previousFollowUpPrompts.Add(answeredFollowUpPrompt);
            }
        }

        var allOrderedCriteria = question.Rubric.Criteria
            .OrderBy(c => c.OrderIndex)
            .ToList();

        var orderedCriteria = allOrderedCriteria;
        var isEnglishCourse = FollowUpPromptBuilder.IsEnglishCourse(
            question.Course?.Code,
            allOrderedCriteria.Select(c => c.CriterionName),
            question.Content,
            question.Course?.AcademicProgram?.Code);

        if (gradingTask.IsFollowUp && !isEnglishCourse && allOrderedCriteria.Count > 1)
        {
            var rootEvalDetails = rootAnswer?.AiEvaluations
                .OrderByDescending(e => e.EvaluatedAt)
                .FirstOrDefault()?.Details;

            var alreadyTargetedFollowUpCriteria = priorQuestionAnswers
                .Where(a => a.IsFollowUp)
                .SelectMany(a => a.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).Take(1))
                .Where(e => e.Details.Count == 1)
                .Select(e => e.Details.First().CriterionId)
                .ToHashSet();

            RubricCriterion? targetCriterion = null;
            decimal lowestRatio = decimal.MaxValue;

            if (rootEvalDetails != null && rootEvalDetails.Count > 0)
            {
                var candidates = allOrderedCriteria
                    .Where(c => !alreadyTargetedFollowUpCriteria.Contains(c.Id))
                    .ToList();
                if (candidates.Count == 0)
                {
                    candidates = allOrderedCriteria;
                }

                foreach (var crit in candidates)
                {
                    var detail = rootEvalDetails.FirstOrDefault(d => d.CriterionId == crit.Id);
                    var score = detail?.Score ?? 0m;
                    var ratio = crit.MaxScore > 0m ? score / crit.MaxScore : 0m;
                    if (ratio < lowestRatio)
                    {
                        lowestRatio = ratio;
                        targetCriterion = crit;
                    }
                }
            }

            targetCriterion ??= allOrderedCriteria[0];
            orderedCriteria = new System.Collections.Generic.List<RubricCriterion> { targetCriterion };
        }

        var criteriaContext = orderedCriteria.Select(c => new AiGradingCriterion
        {
            Id = c.Id.ToString(),
            Name = c.CriterionName,
            Description = c.Description ?? string.Empty,
            MaxScore = c.MaxScore,
            Weight = c.Weight
        }).ToList();

        AiGradingResult gradingResult;
        if (string.Equals(archetype, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
        {
            var clozeOutcome = OralExamination.Application.Common.ClozeAnswerGradingHelper.Evaluate(
                question,
                questionItem,
                gradingTask.AnswerText,
                effectiveInputModality);
            gradingResult = new AiGradingResult
            {
                Score = clozeOutcome.Score,
                ConfidenceScore = 1.0m,
                IsSuspicious = false,
                CotTrace = clozeOutcome.CotTrace,
                Feedback = clozeOutcome.Feedback,
                FollowUpPrompt = null,
                Details = new System.Collections.Generic.List<GradingDetailDto>()
            };
        }
        else
        {
            var questionContentForAi = question.Content;
            var sampleAnswerForAi = question.SampleAnswer ?? string.Empty;
            string? requestGradingMode = null;
            string? slotScoringRuleNotes = null;

            if (string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase)
                && questionItem is not null)
            {
                questionContentForAi =
                    $"[NGỮ LIỆU CÂU HỎI GỐC]\n{question.Content}\n\n" +
                    $"[CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.PromptText}";

                var sampleSegments = new System.Collections.Generic.List<string>();
                if (!string.IsNullOrWhiteSpace(questionItem.ExpectedAnswer))
                {
                    sampleSegments.Add($"[ĐÁP ÁN CHUẨN CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ExpectedAnswer.Trim()}");
                }
                if (!string.IsNullOrWhiteSpace(questionItem.ScoringNotes))
                {
                    sampleSegments.Add($"[HƯỚNG DẪN CHẤM BỔ SUNG CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ScoringNotes.Trim()}");
                }
                if (!string.IsNullOrWhiteSpace(question.SampleAnswer))
                {
                    sampleSegments.Add($"[NGỮ LIỆU / TRANSCRIPT THAM KHẢO NGỮ LIỆU GỐC]\n{question.SampleAnswer.Trim()}");
                }

                sampleAnswerForAi = string.Join("\n\n", sampleSegments);
                requestGradingMode = SlotGradingMode.TranscriptRubric;
            }
            else if (string.Equals(archetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
            {
                requestGradingMode = SlotGradingMode.TextRubric;
                slotScoringRuleNotes = "Đánh giá bài viết Tiếng Anh theo đúng 4 tiêu chí Writing Rubric (Task Achievement / Coherence & Cohesion / Lexical Resource / Grammatical Range & Accuracy). Đây là bài viết văn bản (TEXT), không chấm phát âm hay giọng nói.";
            }

            var request = new AiGradingRequest
            {
                QuestionContent = questionContentForAi,
                SampleAnswer = sampleAnswerForAi,
                CourseCode = question.Course?.Code,
                AcademicProgramCode = question.Course?.AcademicProgram?.Code,
                Transcript = gradingTask.AnswerText,
                Criteria = criteriaContext,
                QuestionImageUrl = question.ImageUrl,
                QuestionImageDescription = question.ImageDescription,
                IsFollowUp = gradingTask.IsFollowUp,
                FollowUpPrompt = answeredFollowUpPrompt,
                FollowUpIndex = existingFollowUpsCount,
                OriginalAnswerTranscript = originalAnswerTranscript,
                PreviousFollowUpPrompts = previousFollowUpPrompts,
                QuestionArchetype = question.QuestionType is not null ? archetype : null,
                GradingMode = requestGradingMode,
                SlotScoringRuleNotes = slotScoringRuleNotes,
                ThrowOnTransientFailure = true
            };

            gradingResult = await aiGradingService.GradeAnswerAsync(request, cancellationToken);
        }

        var evalDetails = new System.Collections.Generic.List<AiEvaluationDetail>();
        var criteriaScoreDtos = new System.Collections.Generic.List<PracticeEvaluationDetailDto>();
        var rawDetails = gradingResult.Details ?? new System.Collections.Generic.List<GradingDetailDto>();
        var matchedByCriterionIndex = new GradingDetailDto?[orderedCriteria.Count];
        var usedRawIndices = new System.Collections.Generic.HashSet<int>();

        for (int i = 0; i < orderedCriteria.Count; i++)
        {
            var criterion = orderedCriteria[i];
            int matchedIdx = -1;

            for (int rIdx = 0; rIdx < rawDetails.Count; rIdx++)
            {
                if (usedRawIndices.Contains(rIdx))
                {
                    continue;
                }

                var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                if (string.Equals(candidateId, criterion.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                {
                    matchedIdx = rIdx;
                    break;
                }
            }

            if (matchedIdx < 0 && !string.IsNullOrWhiteSpace(criterion.CriterionName))
            {
                for (int rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                {
                    if (usedRawIndices.Contains(rIdx))
                    {
                        continue;
                    }

                    var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                    if (string.Equals(candidateId, criterion.CriterionName.Trim(), StringComparison.OrdinalIgnoreCase))
                    {
                        matchedIdx = rIdx;
                        break;
                    }
                }
            }

            if (matchedIdx >= 0)
            {
                usedRawIndices.Add(matchedIdx);
                matchedByCriterionIndex[i] = rawDetails[matchedIdx];
            }
        }

        var totalCriteriaMax = orderedCriteria.Sum(c => c.MaxScore);
        var clampedOverallScore = Math.Clamp(Math.Round(gradingResult.Score, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m);
        decimal runningAllocatedScore = 0.0m;

        for (int i = 0; i < orderedCriteria.Count; i++)
        {
            var criterion = orderedCriteria[i];
            var matchedDetail = matchedByCriterionIndex[i];
            if (matchedDetail == null && i < rawDetails.Count && !usedRawIndices.Contains(i))
            {
                usedRawIndices.Add(i);
                matchedDetail = rawDetails[i];
            }

            decimal clampedScore;
            if (rawDetails.Count > 0)
            {
                if (matchedDetail != null)
                {
                    var rawScore = matchedDetail.Score;
                    if (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m && orderedCriteria.Count == 1 &&
                        rawScore > criterion.MaxScore && rawScore <= 10.0m)
                    {
                        rawScore = rawScore * (criterion.MaxScore / 10.0m);
                    }

                    clampedScore = Math.Clamp(Math.Round(rawScore, 2, MidpointRounding.AwayFromZero), 0.0m, criterion.MaxScore);
                }
                else
                {
                    clampedScore = 0.0m;
                }
            }
            else if (totalCriteriaMax > 0.0m && clampedOverallScore > 0.0m)
            {
                var targetScaleSum = (totalCriteriaMax < 10.0m && clampedOverallScore > totalCriteriaMax)
                    ? clampedOverallScore * (totalCriteriaMax / 10.0m)
                    : clampedOverallScore;

                if (i == orderedCriteria.Count - 1)
                {
                    clampedScore = Math.Clamp(
                        Math.Round(targetScaleSum - runningAllocatedScore, 2, MidpointRounding.AwayFromZero),
                        0.0m,
                        criterion.MaxScore);
                }
                else
                {
                    clampedScore = Math.Clamp(
                        Math.Round(targetScaleSum * (criterion.MaxScore / totalCriteriaMax), 2, MidpointRounding.AwayFromZero),
                        0.0m,
                        criterion.MaxScore);
                    runningAllocatedScore += clampedScore;
                }
            }
            else
            {
                clampedScore = 0.0m;
            }

            var comment = !string.IsNullOrWhiteSpace(matchedDetail?.Comment)
                ? matchedDetail!.Comment
                : clampedScore > 0.0m
                    ? $"Đạt {clampedScore:0.0}/{criterion.MaxScore:0.0}đ cho tiêu chí '{criterion.CriterionName}'."
                    : $"Chưa đáp ứng tiêu chí '{criterion.CriterionName}' (0.0/{criterion.MaxScore:0.0}đ).";

            evalDetails.Add(new AiEvaluationDetail
            {
                CriterionId = criterion.Id,
                Score = clampedScore,
                Comment = comment
            });

            criteriaScoreDtos.Add(new PracticeEvaluationDetailDto
            {
                CriterionId = criterion.Id,
                CriterionName = criterion.CriterionName,
                Score = clampedScore,
                MaxScore = criterion.MaxScore > 0m ? criterion.MaxScore : 10.0m,
                Comment = comment
            });
        }

        var sumDetailScores = evalDetails.Sum(d => d.Score);
        var finalTotalScore = evalDetails.Count > 0
            ? (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m
                ? Math.Clamp(Math.Round((sumDetailScores / totalCriteriaMax) * 10.0m, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m)
                : Math.Clamp(Math.Round(sumDetailScores, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m))
            : clampedOverallScore;

        // KÍCH HOẠT FOLLOW-UP ENGINE MF-01: Điểm ranh giới 4.0 <= Score <= 8.0 ở chế độ Per-Question
        // Chặn tuyệt đối follow-up cho câu hỏi con (QuestionItemId != null), StimulusMultiOral và các archetype cấm follow-up (Cloze, Writing)
        bool isBorderlineScore = finalTotalScore >= 4.0m && finalTotalScore <= 8.0m;
        bool allowFollowUp = !effectiveQuestionItemId.HasValue
            && !QuestionArchetype.ForbidsFollowUp(archetype)
            && !string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase);
        bool needsFollowUp = false;
        string? resolvedFollowUpPrompt = null;

        if (!gradingTask.IsFullSession && isBorderlineScore && allowFollowUp)
        {
            // Đọc cấu hình số câu hỏi phụ tối đa từ bảng system_configs (1-5 câu, mặc định 2 câu)
            var maxFollowUpConfig = await dbContext.SystemConfigs
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.Key == "MaxPracticeFollowUpQuestions", cancellationToken);
            int maxAllowedFollowUps = (maxFollowUpConfig != null && int.TryParse(maxFollowUpConfig.Value, out var parsedMaxFollowUps))
                ? Math.Clamp(parsedMaxFollowUps, 1, 5)
                : 2;

            if (existingFollowUpsCount < maxAllowedFollowUps)
            {
                try
                {
                    // Tìm tiêu chí có tỷ lệ điểm thấp nhất tiếp theo để đặt câu hỏi phụ xoáy sâu đúng chỗ hổng kiến thức
                    RubricCriterion? weakestCriterion = null;
                    decimal lowestRatio = decimal.MaxValue;
                    if (gradingTask.IsFollowUp && !isEnglishCourse && allOrderedCriteria.Count > 1)
                    {
                        var rootEvalDetails = rootAnswer?.AiEvaluations
                            .OrderByDescending(e => e.EvaluatedAt)
                            .FirstOrDefault()?.Details;
                        var usedFollowUpCriteria = priorQuestionAnswers
                            .Where(a => a.IsFollowUp)
                            .SelectMany(a => a.AiEvaluations.OrderByDescending(e => e.EvaluatedAt).Take(1))
                            .Where(e => e.Details.Count == 1)
                            .Select(e => e.Details.First().CriterionId)
                            .Concat(evalDetails.Select(d => d.CriterionId))
                            .ToHashSet();

                        var nextCandidates = allOrderedCriteria
                            .Where(c => !usedFollowUpCriteria.Contains(c.Id))
                            .ToList();
                        if (nextCandidates.Count == 0)
                        {
                            nextCandidates = allOrderedCriteria;
                        }

                        foreach (var crit in nextCandidates)
                        {
                            var detail = rootEvalDetails?.FirstOrDefault(d => d.CriterionId == crit.Id);
                            var detailScore = detail?.Score ?? 0m;
                            var ratio = crit.MaxScore > 0m ? detailScore / crit.MaxScore : 0m;
                            if (ratio < lowestRatio)
                            {
                                lowestRatio = ratio;
                                weakestCriterion = crit;
                            }
                        }
                    }
                    else
                    {
                        for (int i = 0; i < orderedCriteria.Count; i++)
                        {
                            var crit = orderedCriteria[i];
                            var detailScore = i < evalDetails.Count ? evalDetails[i].Score : 0m;
                            var ratio = crit.MaxScore > 0m ? detailScore / crit.MaxScore : 0m;
                            if (ratio < lowestRatio)
                            {
                                lowestRatio = ratio;
                                weakestCriterion = crit;
                            }
                        }
                    }

                    int nextFollowUpSequence = existingFollowUpsCount + 1;
                    var candidateFollowUp = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                        question.Course?.Code,
                        null,
                        gradingResult.FollowUpPrompt,
                        nextFollowUpSequence,
                        weakestCriterion?.CriterionName,
                        weakestCriterion?.Description,
                        allOrderedCriteria.Select(c => c.CriterionName),
                        question.Content,
                        null,
                        gradingTask.AnswerText,
                        originalAnswerTranscript,
                        previousFollowUpPrompts,
                        academicProgramCode: question.Course?.AcademicProgram?.Code);

                    if (!string.IsNullOrWhiteSpace(candidateFollowUp))
                    {
                        needsFollowUp = true;
                        resolvedFollowUpPrompt = candidateFollowUp;
                    }
                    else
                    {
                        needsFollowUp = false;
                        resolvedFollowUpPrompt = null;
                        gradingResult.Feedback = string.IsNullOrWhiteSpace(gradingResult.Feedback)
                            ? "Không thể tạo câu hỏi đào sâu, hệ thống chuyển sang câu hỏi tiếp theo."
                            : $"{gradingResult.Feedback.TrimEnd()} Không thể tạo câu hỏi đào sâu, hệ thống chuyển sang câu hỏi tiếp theo.";
                    }
                }
                catch (Exception followUpEx)
                {
                    _logger.LogWarning(
                        followUpEx,
                        "Lỗi khi tạo câu hỏi follow-up cho Answer {AnswerId}. Bỏ qua follow-up và chuyển sang câu hỏi tiếp theo.",
                        gradingTask.AnswerId);
                    needsFollowUp = false;
                    resolvedFollowUpPrompt = null;
                    gradingResult.Feedback = string.IsNullOrWhiteSpace(gradingResult.Feedback)
                        ? "Không thể tạo câu hỏi đào sâu, hệ thống chuyển sang câu hỏi tiếp theo."
                        : $"{gradingResult.Feedback.TrimEnd()} Không thể tạo câu hỏi đào sâu, hệ thống chuyển sang câu hỏi tiếp theo.";
                }
            }
        }

        async Task<PracticeGradingPersistOutcome> PersistPracticeOutcomeAsync(
            IApplicationDbContext persistDb,
            CancellationToken ct)
        {
            var answer = await persistDb.PracticeAnswers
                .FirstOrDefaultAsync(a => a.Id == gradingTask.AnswerId, ct);
            if (answer != null && string.Equals(answer.Status, "graded", StringComparison.OrdinalIgnoreCase))
            {
                _logger.LogInformation("Bỏ qua ghi đè kết quả AI cho PracticeAnswer {AnswerId} vì bài đã ở trạng thái graded trong lúc AI đang chấm.", gradingTask.AnswerId);
                await ResolvePendingDlqEntriesAsync(
                    persistDb,
                    gradingTask.AnswerId,
                    "Auto-resolved because practice answer was already graded.",
                    ct);
                return new PracticeGradingPersistOutcome(false);
            }

            var freshEvalDetails = evalDetails
                .Select(d => new AiEvaluationDetail
                {
                    CriterionId = d.CriterionId,
                    Score = d.Score,
                    Comment = d.Comment
                })
                .ToList();

            var evaluation = await persistDb.AiEvaluations
                .Include(e => e.Details)
                .FirstOrDefaultAsync(e => e.PracticeAnswerId == gradingTask.AnswerId, ct);

            if (evaluation != null)
            {
                evaluation.AnswerType = "practice";
                evaluation.StudentId = gradingTask.StudentId != Guid.Empty ? gradingTask.StudentId : answer?.StudentId;
                evaluation.TotalScore = finalTotalScore;
                evaluation.ConfidenceScore = gradingResult.ConfidenceScore;
                evaluation.Feedback = gradingResult.Feedback;
                evaluation.CotTrace = gradingResult.CotTrace;
                evaluation.FollowUpPrompt = needsFollowUp ? resolvedFollowUpPrompt : null;
                evaluation.EvaluatedAt = DateTime.UtcNow;

                if (evaluation.Details.Count > 0)
                {
                    persistDb.AiEvaluationDetails.RemoveRange(evaluation.Details);
                    evaluation.Details.Clear();
                }

                foreach (var detail in freshEvalDetails)
                {
                    detail.EvaluationId = evaluation.Id;
                    evaluation.Details.Add(detail);
                    persistDb.AiEvaluationDetails.Add(detail);
                }
            }
            else
            {
                evaluation = new AiEvaluation
                {
                    AnswerType = "practice",
                    StudentId = gradingTask.StudentId != Guid.Empty ? gradingTask.StudentId : answer?.StudentId,
                    PracticeAnswerId = gradingTask.AnswerId,
                    TotalScore = finalTotalScore,
                    ConfidenceScore = gradingResult.ConfidenceScore,
                    Feedback = gradingResult.Feedback,
                    CotTrace = gradingResult.CotTrace,
                    FollowUpPrompt = needsFollowUp ? resolvedFollowUpPrompt : null,
                    EvaluatedAt = DateTime.UtcNow,
                    Details = freshEvalDetails
                };

                persistDb.AiEvaluations.Add(evaluation);

                if (answer != null)
                {
                    answer.AiEvaluations.Add(evaluation);
                }
            }

            // Cập nhật câu trả lời: DÙNG 'graded' THAY VÌ 'AI_GRADED' (Tuân thủ ck_practice_answers_status)
            if (answer != null)
            {
                answer.Status = "graded";
                if (gradingTask.IsFollowUp && string.IsNullOrWhiteSpace(answer.PromptText) && !string.IsNullOrWhiteSpace(answeredFollowUpPrompt))
                {
                    answer.PromptText = answeredFollowUpPrompt;
                }
            }

            var sessionEntity = await persistDb.PracticeSessions
                .Include(s => s.Answers)
                    .ThenInclude(a => a.QuestionItem)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.AiEvaluations)
                        .ThenInclude(e => e.Details)
                            .ThenInclude(d => d.Criterion)
                .AsSplitQuery()
                .FirstOrDefaultAsync(s => s.Id == gradingTask.SessionId, ct);
            if (sessionEntity != null)
            {
                var sessionQIds = sessionEntity.SelectedQuestionIds
                    .Concat(sessionEntity.Answers.Select(a => a.QuestionId))
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .ToList();
                var sessionQuestionsById = sessionQIds.Count > 0
                    ? await persistDb.PracticeQuestions
                        .AsNoTracking()
                        .Include(q => q.QuestionType)
                        .Include(q => q.Items)
                        .AsSplitQuery()
                        .Where(q => sessionQIds.Contains(q.Id))
                        .ToDictionaryAsync(q => q.Id, ct)
                    : null;
                sessionEntity.TotalScore = OralExamination.Application.Features.Practice.Common.PracticeSessionTimeoutHelper
                    .ComputeSessionTotalScore(sessionEntity, sessionEntity.Answers, sessionQuestionsById);
            }

            var nowForDlq = DateTime.UtcNow;
            var pendingDlqEntries = await persistDb.DeadLetterQueues
                .Where(q => q.CorrelationId == gradingTask.AnswerId && q.Status == "pending")
                .ToListAsync(ct);
            foreach (var dlq in pendingDlqEntries)
            {
                dlq.Status = "resolved";
                dlq.ResolvedAt = nowForDlq;
                dlq.NextRetryAt = null;
                dlq.ResolutionNotes ??= "Auto-resolved after successful practice answer grading.";
            }

            await persistDb.SaveChangesAsync(ct);

            return new PracticeGradingPersistOutcome(
                Persisted: true,
                PromptText: answer?.PromptText,
                SubmittedAt: answer?.SubmittedAt,
                TotalScore: evaluation.TotalScore,
                Feedback: evaluation.Feedback,
                ConfidenceScore: evaluation.ConfidenceScore);
        }

        PracticeGradingPersistOutcome persistOutcome;
        try
        {
            using var persistScope = _serviceProvider.CreateScope();
            var persistDbContext = persistScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            persistOutcome = gradingTask.SessionId != Guid.Empty
                ? await persistDbContext.ExecutePracticeSessionMutationAsync(
                    gradingTask.SessionId,
                    ct => PersistPracticeOutcomeAsync(persistDbContext, ct),
                    cancellationToken)
                : await PersistPracticeOutcomeAsync(persistDbContext, cancellationToken);
        }
        catch (DbUpdateException ex) when (IsPracticeEvaluationUniqueViolation(ex))
        {
            using var reconcileScope = _serviceProvider.CreateScope();
            var reconcileDb = reconcileScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var reconcileAnswer = await reconcileDb.PracticeAnswers
                .FirstOrDefaultAsync(a => a.Id == gradingTask.AnswerId, cancellationToken);
            var existingEval = await reconcileDb.AiEvaluations
                .AsNoTracking()
                .FirstOrDefaultAsync(e => e.PracticeAnswerId == gradingTask.AnswerId, cancellationToken);

            var alreadyPersisted = existingEval != null ||
                (reconcileAnswer != null && string.Equals(reconcileAnswer.Status, "graded", StringComparison.OrdinalIgnoreCase));

            if (!alreadyPersisted)
            {
                throw;
            }

            if (reconcileAnswer != null && !string.Equals(reconcileAnswer.Status, "graded", StringComparison.OrdinalIgnoreCase))
            {
                reconcileAnswer.Status = "graded";
                if (gradingTask.IsFollowUp && string.IsNullOrWhiteSpace(reconcileAnswer.PromptText) && !string.IsNullOrWhiteSpace(answeredFollowUpPrompt))
                {
                    reconcileAnswer.PromptText = answeredFollowUpPrompt;
                }

                var reconcileSession = await reconcileDb.PracticeSessions
                    .Include(s => s.Answers)
                        .ThenInclude(a => a.QuestionItem)
                    .Include(s => s.Answers)
                        .ThenInclude(a => a.AiEvaluations)
                            .ThenInclude(e => e.Details)
                                .ThenInclude(d => d.Criterion)
                    .AsSplitQuery()
                    .FirstOrDefaultAsync(s => s.Id == gradingTask.SessionId, cancellationToken);
                if (reconcileSession != null)
                {
                    var reconcileQIds = reconcileSession.SelectedQuestionIds
                        .Concat(reconcileSession.Answers.Select(a => a.QuestionId))
                        .Where(id => id != Guid.Empty)
                        .Distinct()
                        .ToList();
                    var reconcileQuestionsById = reconcileQIds.Count > 0
                        ? await reconcileDb.PracticeQuestions
                            .AsNoTracking()
                            .Include(q => q.QuestionType)
                            .Include(q => q.Items)
                            .AsSplitQuery()
                            .Where(q => reconcileQIds.Contains(q.Id))
                            .ToDictionaryAsync(q => q.Id, cancellationToken)
                        : null;
                    reconcileSession.TotalScore = OralExamination.Application.Features.Practice.Common.PracticeSessionTimeoutHelper
                        .ComputeSessionTotalScore(reconcileSession, reconcileSession.Answers, reconcileQuestionsById);
                }

                await reconcileDb.SaveChangesAsync(cancellationToken);
            }

            await ResolvePendingDlqEntriesAsync(
                reconcileDb,
                gradingTask.AnswerId,
                "Auto-resolved after idempotent 23505 handling on uq_ai_evaluations_practice_answer.",
                cancellationToken);

            _logger.LogInformation(
                "Phát hiện xung đột unique 23505 (uq_ai_evaluations_practice_answer) khi lưu đánh giá AI cho PracticeAnswer {AnswerId}. Đã xử lý lũy đẳng (idempotent) và giữ nguyên kết quả đã lưu.",
                gradingTask.AnswerId);
            return;
        }

        if (!persistOutcome.Persisted)
        {
            return;
        }

        var detailDto = new PracticeAnswerDetailDto
        {
            AnswerId = gradingTask.AnswerId,
            QuestionId = gradingTask.QuestionId,
            QuestionItemId = effectiveQuestionItemId,
            InputModality = effectiveInputModality,
            AnswerText = gradingTask.AnswerText,
            IsFollowUp = gradingTask.IsFollowUp,
            ParentAnswerId = gradingTask.ParentAnswerId,
            PromptText = persistOutcome.PromptText ?? (gradingTask.IsFollowUp ? answeredFollowUpPrompt : null),
            Status = "graded",
            SubmittedAt = persistOutcome.SubmittedAt ?? DateTime.UtcNow,
            TotalScore = persistOutcome.TotalScore,
            Feedback = persistOutcome.Feedback,
            IsSuspicious = gradingResult.IsSuspicious,
            ConfidenceScore = persistOutcome.ConfidenceScore,
            NeedsFollowUp = needsFollowUp,
            FollowUpPrompt = resolvedFollowUpPrompt,
            CriteriaScores = criteriaScoreDtos
        };

        // Bắn SignalR RIÊNG cho nhóm Session (Bảo vệ tính riêng tư, không dùng Clients.All)
        try
        {
            await _hubContext.Clients.Group($"session_{gradingTask.SessionId}").ReceiveGradingResult(detailDto);
        }
        catch (Exception signalrEx)
        {
            _logger.LogWarning(
                signalrEx,
                "Không thể gửi SignalR ReceiveGradingResult cho Session {SessionId}, Answer {AnswerId}",
                gradingTask.SessionId,
                gradingTask.AnswerId);
        }
    }

    private sealed record PracticeGradingPersistOutcome(
        bool Persisted,
        string? PromptText = null,
        DateTime? SubmittedAt = null,
        decimal TotalScore = 0m,
        string? Feedback = null,
        decimal? ConfidenceScore = null);

    private static bool IsPracticeEvaluationUniqueViolation(DbUpdateException ex)
    {
        Exception? current = ex;
        while (current != null)
        {
            var sqlState = current.GetType().GetProperty("SqlState")?.GetValue(current)?.ToString();
            if (string.Equals(sqlState, "23505", StringComparison.Ordinal))
            {
                return true;
            }

            var message = current.Message;
            if (!string.IsNullOrWhiteSpace(message) &&
                (message.Contains("23505", StringComparison.OrdinalIgnoreCase) ||
                 message.Contains("uq_ai_evaluations_practice_answer", StringComparison.OrdinalIgnoreCase) ||
                 message.Contains("duplicate key", StringComparison.OrdinalIgnoreCase) ||
                 message.Contains("unique constraint", StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }

            current = current.InnerException;
        }

        return false;
    }

    private async Task ProcessInClassGradingTaskAsync(GradingTask gradingTask, CancellationToken cancellationToken)
    {
        var submissionId = gradingTask.InClassSubmissionId!.Value;

        // Đánh dấu ProcessingStartedAt trong scope ngắn TRƯỚC khi gọi LLM để bộ quét cứu hộ 3p/30s
        // nhận biết bài đang được chấm hoạt động và không đẩy trùng vào hàng đợi dưới tải 120 SV.
        using (var claimScope = _serviceProvider.CreateScope())
        {
            var claimDbContext = claimScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var claimSubmission = await claimDbContext.InClassExamSubmissions
                .Include(s => s.Shift)
                .FirstOrDefaultAsync(s => s.Id == submissionId, cancellationToken);

            if (claimSubmission == null)
            {
                _logger.LogWarning("Không tìm thấy InClassExamSubmission {SubmissionId}", submissionId);
                return;
            }

            var isClaimShiftLockedOrFinalized = claimSubmission.Shift?.IsLocked == true ||
                string.Equals(claimSubmission.Shift?.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);
            var isClaimAlreadyGradedOrFinalized = claimSubmission.AiScore.HasValue ||
                isClaimShiftLockedOrFinalized ||
                string.Equals(claimSubmission.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(claimSubmission.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(claimSubmission.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);

            if (isClaimAlreadyGradedOrFinalized)
            {
                _logger.LogInformation(
                    "Bỏ qua chấm AI cho InClassExamSubmission {SubmissionId} vì bài đã ở trạng thái {Status} hoặc ca đã khóa.",
                    submissionId,
                    claimSubmission.Status);
                await ResolvePendingDlqEntriesAsync(
                    claimDbContext,
                    submissionId,
                    "Auto-resolved because in-class submission was already graded or shift was locked.",
                    cancellationToken);
                return;
            }

            claimSubmission.ProcessingStartedAt = DateTime.UtcNow;
            try
            {
                await claimDbContext.SaveChangesAsync(cancellationToken);
            }
            catch (OneWayLockException)
            {
                _logger.LogInformation(
                    "Bỏ qua chấm AI cho InClassExamSubmission {SubmissionId} vì ca thi đã khóa một chiều trong lúc đánh dấu ProcessingStartedAt.",
                    submissionId);
                using var dlqScope = _serviceProvider.CreateScope();
                var dlqDbContext = dlqScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                await ResolvePendingDlqEntriesAsync(
                    dlqDbContext,
                    submissionId,
                    "Auto-resolved because in-class shift was locked during claim.",
                    cancellationToken);
                return;
            }
            catch (DbUpdateConcurrencyException)
            {
                _logger.LogInformation(
                    "Phát hiện xung đột đồng thời khi đánh dấu ProcessingStartedAt cho InClassExamSubmission {SubmissionId}. Kiểm tra lại trạng thái mới nhất.",
                    submissionId);
                var refreshed = await claimDbContext.InClassExamSubmissions
                    .AsNoTracking()
                    .Include(s => s.Shift)
                    .FirstOrDefaultAsync(s => s.Id == submissionId, cancellationToken);
                if (refreshed == null ||
                    refreshed.AiScore.HasValue ||
                    refreshed.Shift?.IsLocked == true ||
                    string.Equals(refreshed.Shift?.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(refreshed.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(refreshed.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(refreshed.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }
            }
        }

        using var scope = _serviceProvider.CreateScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
        var aiGradingService = scope.ServiceProvider.GetRequiredService<IAiGradingService>();

        var submission = await dbContext.InClassExamSubmissions
            .AsNoTracking()
            .Include(s => s.Shift)
                .ThenInclude(sh => sh.Class)
            .Include(s => s.ParentSubmission)
            .FirstOrDefaultAsync(s => s.Id == submissionId, cancellationToken);

        if (submission == null)
        {
            _logger.LogWarning("Không tìm thấy InClassExamSubmission {SubmissionId}", submissionId);
            return;
        }

        var isShiftLockedOrFinalized = submission.Shift?.IsLocked == true ||
            string.Equals(submission.Shift?.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);
        var isAlreadyGradedOrFinalized = submission.AiScore.HasValue ||
            isShiftLockedOrFinalized ||
            string.Equals(submission.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(submission.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(submission.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);

        if (isAlreadyGradedOrFinalized)
        {
            _logger.LogInformation(
                "Bỏ qua chấm AI cho InClassExamSubmission {SubmissionId} vì bài đã ở trạng thái {Status} hoặc ca đã khóa.",
                submissionId,
                submission.Status);
            await ResolvePendingDlqEntriesAsync(
                dbContext,
                submissionId,
                "Auto-resolved because in-class submission was already graded or shift was locked.",
                cancellationToken);
            return;
        }

        var shiftId = submission.ShiftId;
        var studentId = submission.StudentId;
        var questionId = submission.QuestionId;
        var effectiveQuestionItemId = submission.QuestionItemId ?? gradingTask.QuestionItemId;
        var effectiveInputModality = !string.IsNullOrWhiteSpace(submission.InputModality)
            ? submission.InputModality.Trim().ToUpperInvariant()
            : (!string.IsNullOrWhiteSpace(gradingTask.InputModality)
                ? gradingTask.InputModality.Trim().ToUpperInvariant()
                : "VOICE");
        var isFollowUp = submission.IsFollowUp;
        var parentSubmissionId = submission.ParentSubmissionId;
        var followUpIndex = submission.FollowUpIndex;
        var originalTranscript = submission.Transcript;
        var shiftHasFollowUp = submission.Shift?.HasFollowUp == true;
        var shiftMaxFollowUp = submission.Shift?.MaxFollowUpQuestions ?? 0;

        // 1. Tải câu hỏi và barem Rubric chuẩn 10.0đ từ kho PracticeQuestions (Cô lập R8)
        var practiceQ = await dbContext.PracticeQuestions
            .Include(q => q.Course)
                .ThenInclude(c => c!.AcademicProgram)
            .Include(q => q.QuestionType)
            .Include(q => q.Items)
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .AsSplitQuery()
            .AsNoTracking()
            .FirstOrDefaultAsync(q => q.Id == questionId, cancellationToken);

        if (practiceQ == null || practiceQ.Rubric == null || practiceQ.Rubric.Criteria == null || practiceQ.Rubric.Criteria.Count == 0)
        {
            throw new PermanentGradingConfigurationException($"Không tìm thấy câu hỏi luyện tập hoặc barem rubric hợp lệ cho InClassExamSubmission {submissionId} (QuestionId={questionId}).");
        }

        var questionItem = effectiveQuestionItemId.HasValue
            ? practiceQ.Items?.FirstOrDefault(i => i.Id == effectiveQuestionItemId.Value)
            : null;
        var archetype = practiceQ.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;

        string questionContent = practiceQ.Content;
        string sampleAnswer = practiceQ.SampleAnswer ?? string.Empty;
        string? courseCode = practiceQ.Course?.Code;
        var orderedCriteria = practiceQ.Rubric.Criteria
            .OrderBy(c => c.OrderIndex)
            .ToList();
        var criteriaContext = orderedCriteria
            .Select(c => new AiGradingCriterion
            {
                Id = c.Id.ToString(),
                Name = c.CriterionName,
                Description = c.Description ?? string.Empty,
                MaxScore = c.MaxScore,
                Weight = c.Weight
            }).ToList();

        // 2. Truy xuất lịch sử các lượt trả lời trước đó của cùng câu hỏi trong ca thi để cung cấp đủ ngữ cảnh Follow-up cho Gemini CoT
        var priorQuestionSubmissions = await dbContext.InClassExamSubmissions
            .AsNoTracking()
            .Where(s => s.ShiftId == shiftId &&
                        s.StudentId == studentId &&
                        s.QuestionId == questionId &&
                        s.Id != submissionId)
            .OrderBy(s => s.FollowUpIndex)
            .ThenBy(s => s.SubmittedAt)
            .ToListAsync(cancellationToken);

        var priorTranscripts = priorQuestionSubmissions
            .Where(s => !string.IsNullOrWhiteSpace(s.Transcript))
            .Select(s => s.Transcript.Trim())
            .ToList();

        string? originalAnswerTranscript = priorTranscripts.Count > 0
            ? string.Join(" ", priorTranscripts)
            : (!isFollowUp ? originalTranscript : submission.ParentSubmission?.Transcript);

        var previousFollowUpPrompts = priorQuestionSubmissions
            .Select(s => s.FollowUpPrompt)
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p!.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        string? answeredFollowUpPrompt = null;
        if (isFollowUp)
        {
            answeredFollowUpPrompt = !string.IsNullOrWhiteSpace(submission.ParentSubmission?.FollowUpPrompt)
                ? submission.ParentSubmission!.FollowUpPrompt!.Trim()
                : previousFollowUpPrompts.LastOrDefault();
        }

        AiGradingResult gradingResult;
        if (string.Equals(archetype, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
        {
            var clozeOutcome = await OralExamination.Application.Common.WebCloze.GradeAsync(
                practiceQ, questionItem, originalTranscript, effectiveInputModality, submission.ClozeAudio,
                practiceQ.Course?.Code, null, scope.ServiceProvider.GetService<IPronunciationAssessmentService>(), cancellationToken);
            gradingResult = new AiGradingResult
            {
                Score = clozeOutcome.Score,
                ConfidenceScore = clozeOutcome.Review ? 0.5m : 1.0m,
                IsSuspicious = clozeOutcome.Review,
                CotTrace = clozeOutcome.CotTrace,
                Feedback = clozeOutcome.Feedback,
                FollowUpPrompt = null,
                Details = new System.Collections.Generic.List<GradingDetailDto>()
            };
        }
        else
        {
            var questionContentForAi = questionContent;
            var sampleAnswerForAi = sampleAnswer;
            string? requestGradingMode = null;
            string? slotScoringRuleNotes = null;

            if (string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase)
                && questionItem is not null)
            {
                questionContentForAi =
                    $"[NGỮ LIỆU CÂU HỎI GỐC]\n{questionContent}\n\n" +
                    $"[CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.PromptText}";

                var sampleSegments = new System.Collections.Generic.List<string>();
                if (!string.IsNullOrWhiteSpace(questionItem.ExpectedAnswer))
                {
                    sampleSegments.Add($"[ĐÁP ÁN CHUẨN CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ExpectedAnswer.Trim()}");
                }
                if (!string.IsNullOrWhiteSpace(questionItem.ScoringNotes))
                {
                    sampleSegments.Add($"[HƯỚNG DẪN CHẤM BỔ SUNG CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ScoringNotes.Trim()}");
                }
                if (!string.IsNullOrWhiteSpace(sampleAnswer))
                {
                    sampleSegments.Add($"[NGỮ LIỆU / TRANSCRIPT THAM KHẢO NGỮ LIỆU GỐC]\n{sampleAnswer.Trim()}");
                }

                sampleAnswerForAi = string.Join("\n\n", sampleSegments);
                requestGradingMode = SlotGradingMode.TranscriptRubric;
            }
            else if (string.Equals(archetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
            {
                requestGradingMode = SlotGradingMode.TextRubric;
                slotScoringRuleNotes = "Đánh giá bài viết Tiếng Anh theo đúng 4 tiêu chí Writing Rubric (Task Achievement / Coherence & Cohesion / Lexical Resource / Grammatical Range & Accuracy). Đây là bài viết văn bản (TEXT), không chấm phát âm hay giọng nói.";
            }

            var gradingRequest = new AiGradingRequest
            {
                QuestionContent = questionContentForAi,
                SampleAnswer = sampleAnswerForAi,
                CourseCode = courseCode,
                AcademicProgramCode = practiceQ.Course?.AcademicProgram?.Code,
                Transcript = originalTranscript,
                Criteria = criteriaContext,
                QuestionImageUrl = practiceQ.ImageUrl,
                QuestionImageDescription = practiceQ.ImageDescription,
                IsFollowUp = isFollowUp,
                FollowUpPrompt = answeredFollowUpPrompt,
                FollowUpIndex = followUpIndex,
                OriginalAnswerTranscript = originalAnswerTranscript,
                PreviousFollowUpPrompts = previousFollowUpPrompts,
                QuestionArchetype = practiceQ.QuestionType is not null ? archetype : null,
                GradingMode = requestGradingMode,
                SlotScoringRuleNotes = slotScoringRuleNotes,
                ThrowOnTransientFailure = true
            };

            // Gọi LLM hoàn toàn NGOÀI lock DB để không giam transaction PostgreSQL
            gradingResult = await aiGradingService.GradeAnswerAsync(gradingRequest, cancellationToken);
        }

        decimal score = Math.Clamp(Math.Round(gradingResult.Score, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m);

        var detailTemplates = new System.Collections.Generic.List<(Guid CriterionId, decimal Score, string Comment)>();
        var rawDetails = gradingResult.Details ?? new System.Collections.Generic.List<GradingDetailDto>();
        if (orderedCriteria.Count > 0)
        {
            var matchedByCriterionIndex = new GradingDetailDto?[orderedCriteria.Count];
            var usedRawIndices = new System.Collections.Generic.HashSet<int>();

            for (int i = 0; i < orderedCriteria.Count; i++)
            {
                var criterion = orderedCriteria[i];
                int matchedIdx = -1;

                for (int rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                {
                    if (usedRawIndices.Contains(rIdx))
                    {
                        continue;
                    }

                    var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                    if (string.Equals(candidateId, criterion.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                    {
                        matchedIdx = rIdx;
                        break;
                    }
                }

                if (matchedIdx < 0 && !string.IsNullOrWhiteSpace(criterion.CriterionName))
                {
                    for (int rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                    {
                        if (usedRawIndices.Contains(rIdx))
                        {
                            continue;
                        }

                        var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                        if (string.Equals(candidateId, criterion.CriterionName.Trim(), StringComparison.OrdinalIgnoreCase))
                        {
                            matchedIdx = rIdx;
                            break;
                        }
                    }
                }

                if (matchedIdx >= 0)
                {
                    usedRawIndices.Add(matchedIdx);
                    matchedByCriterionIndex[i] = rawDetails[matchedIdx];
                }
            }

            var totalCriteriaMax = orderedCriteria.Sum(c => c.MaxScore);
            decimal runningAllocated = 0.0m;

            for (int i = 0; i < orderedCriteria.Count; i++)
            {
                var criterion = orderedCriteria[i];
                var matchedDetail = matchedByCriterionIndex[i];
                if (matchedDetail == null && i < rawDetails.Count && !usedRawIndices.Contains(i))
                {
                    usedRawIndices.Add(i);
                    matchedDetail = rawDetails[i];
                }

                decimal detailScore;
                if (matchedDetail != null)
                {
                    detailScore = Math.Clamp(Math.Round(matchedDetail.Score, 2, MidpointRounding.AwayFromZero), 0.0m, criterion.MaxScore);
                }
                else if (totalCriteriaMax > 0.0m && score > 0.0m)
                {
                    if (i == orderedCriteria.Count - 1)
                    {
                        detailScore = Math.Clamp(Math.Round(score - runningAllocated, 2, MidpointRounding.AwayFromZero), 0.0m, criterion.MaxScore);
                    }
                    else
                    {
                        detailScore = Math.Clamp(Math.Round(score * (criterion.MaxScore / totalCriteriaMax), 2, MidpointRounding.AwayFromZero), 0.0m, criterion.MaxScore);
                        runningAllocated += detailScore;
                    }
                }
                else
                {
                    detailScore = 0.0m;
                }

                var comment = !string.IsNullOrWhiteSpace(matchedDetail?.Comment)
                    ? matchedDetail.Comment
                    : detailScore > 0.0m
                        ? $"Đạt {detailScore:0.0}/{criterion.MaxScore:0.0}đ cho tiêu chí '{criterion.CriterionName}'."
                        : $"Chưa đáp ứng tiêu chí '{criterion.CriterionName}' (0.0/{criterion.MaxScore:0.0}đ).";

                detailTemplates.Add((criterion.Id, detailScore, comment));
            }

            if (detailTemplates.Count > 0)
            {
                var sumDetails = detailTemplates.Sum(d => d.Score);
                score = totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m
                    ? Math.Clamp(Math.Round((sumDetails / totalCriteriaMax) * 10.0m, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m)
                    : Math.Clamp(Math.Round(sumDetails, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m);
            }
        }

        string? candidateFollowUp = null;
        var allowInClassFollowUp = !effectiveQuestionItemId.HasValue
            && !InClassScoreAggregator.DoesArchetypeForbidFollowUp(archetype);
        if (allowInClassFollowUp &&
            shiftHasFollowUp &&
            followUpIndex < shiftMaxFollowUp &&
            !gradingResult.IsSuspicious &&
            !string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt))
        {
            candidateFollowUp = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                courseCode,
                null,
                gradingResult.FollowUpPrompt,
                followUpIndex + 1,
                null,
                null,
                orderedCriteria.Select(c => c.CriterionName),
                questionContent,
                sampleAnswer,
                originalTranscript,
                originalAnswerTranscript,
                previousFollowUpPrompts,
                academicProgramCode: practiceQ.Course?.AcademicProgram?.Code);
        }

        // Khóa tuần tự theo (ShiftId, StudentId) khi đọc lại tươi, lưu điểm bài nộp và tổng hợp InClassShiftParticipant
        // để 12 luồng chấm song song không bao giờ gây Lost Update lên TotalAiScore / TotalFinalScore / Status.
        var persistOutcome = await dbContext.ExecuteInClassSubmissionAsync(
            shiftId,
            studentId,
            async ct =>
            {
                var trackedSubmission = await dbContext.InClassExamSubmissions
                    .Include(s => s.Shift)
                    .FirstOrDefaultAsync(s => s.Id == submissionId, ct);

                if (trackedSubmission == null)
                {
                    _logger.LogInformation("Bỏ qua cập nhật điểm AI vì InClassExamSubmission {SubmissionId} không còn tồn tại.", submissionId);
                    return new InClassGradingPersistOutcome(false);
                }

                if (!string.Equals(trackedSubmission.Transcript, originalTranscript, StringComparison.Ordinal))
                {
                    _logger.LogInformation("Bỏ qua kết quả chấm cũ vì bài {SubmissionId} đã thay đổi nội dung.", submissionId);
                    return new InClassGradingPersistOutcome(false);
                }

                if (trackedSubmission.AiScore.HasValue ||
                    string.Equals(trackedSubmission.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(trackedSubmission.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(trackedSubmission.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
                    trackedSubmission.Shift?.IsLocked == true ||
                    string.Equals(trackedSubmission.Shift?.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase))
                {
                    _logger.LogInformation("Bỏ qua cập nhật điểm AI cho InClassExamSubmission {SubmissionId} vì bài đã được chấm/hậu kiểm hoặc ca đã khóa trong lúc AI đang chấm.", submissionId);
                    await ResolvePendingDlqEntriesAsync(
                        dbContext,
                        submissionId,
                        "Auto-resolved because in-class submission was already graded or shift was locked.",
                        ct);
                    return new InClassGradingPersistOutcome(false);
                }

                var evalDetails = detailTemplates
                    .Select(d => new AiEvaluationDetail
                    {
                        CriterionId = d.CriterionId,
                        Score = d.Score,
                        Comment = d.Comment
                    })
                    .ToList();

                var existingInClassEval = await dbContext.AiEvaluations
                    .Include(e => e.Details)
                    .FirstOrDefaultAsync(e => e.InClassSubmissionId == trackedSubmission.Id, ct);

                var evaluatedAtUtc = DateTime.UtcNow;
                if (existingInClassEval != null)
                {
                    existingInClassEval.AnswerType = "in_class";
                    existingInClassEval.StudentId = trackedSubmission.StudentId;
                    existingInClassEval.TotalScore = score;
                    existingInClassEval.ConfidenceScore = gradingResult.ConfidenceScore;
                    existingInClassEval.Feedback = gradingResult.Feedback;
                    existingInClassEval.CotTrace = gradingResult.CotTrace;
                    existingInClassEval.EvaluatedAt = evaluatedAtUtc;

                    if (existingInClassEval.Details.Count > 0)
                    {
                        dbContext.AiEvaluationDetails.RemoveRange(existingInClassEval.Details);
                        existingInClassEval.Details.Clear();
                    }

                    foreach (var detail in evalDetails)
                    {
                        detail.EvaluationId = existingInClassEval.Id;
                        existingInClassEval.Details.Add(detail);
                        dbContext.AiEvaluationDetails.Add(detail);
                    }
                }
                else
                {
                    var inClassEvaluation = new AiEvaluation
                    {
                        AnswerType = "in_class",
                        StudentId = trackedSubmission.StudentId,
                        InClassSubmissionId = trackedSubmission.Id,
                        TotalScore = score,
                        ConfidenceScore = gradingResult.ConfidenceScore,
                        Feedback = gradingResult.Feedback,
                        CotTrace = gradingResult.CotTrace,
                        EvaluatedAt = evaluatedAtUtc,
                        Details = evalDetails
                    };

                    dbContext.AiEvaluations.Add(inClassEvaluation);
                }

                trackedSubmission.AiScore = score;
                trackedSubmission.AiConfidenceScore = gradingResult.ConfidenceScore;
                trackedSubmission.CotTrace = gradingResult.CotTrace;
                trackedSubmission.AiFeedback = gradingResult.Feedback;
                trackedSubmission.FinalScore = score;
                trackedSubmission.Status = "AI_GRADED";
                trackedSubmission.GradedAt = evaluatedAtUtc;

                bool hasMoreFollowUp = false;
                if (allowInClassFollowUp &&
                    trackedSubmission.Shift != null &&
                    trackedSubmission.Shift.HasFollowUp &&
                    trackedSubmission.FollowUpIndex < trackedSubmission.Shift.MaxFollowUpQuestions)
                {
                    var existingFollowUpPrompt = !string.IsNullOrWhiteSpace(trackedSubmission.FollowUpPrompt)
                        ? trackedSubmission.FollowUpPrompt.Trim()
                        : null;

                    if (!string.IsNullOrWhiteSpace(existingFollowUpPrompt))
                    {
                        hasMoreFollowUp = true;
                        trackedSubmission.FollowUpPrompt = existingFollowUpPrompt;
                    }
                    else if (!string.IsNullOrWhiteSpace(candidateFollowUp))
                    {
                        hasMoreFollowUp = true;
                        trackedSubmission.FollowUpPrompt = candidateFollowUp;
                    }
                }

                var participant = await dbContext.InClassShiftParticipants
                    .FirstOrDefaultAsync(
                        p => p.ShiftId == shiftId && p.StudentId == studentId,
                        ct);

                if (participant != null && participant.Status != "SUSPENDED")
                {
                    var otherSubs = await dbContext.InClassExamSubmissions
                        .AsNoTracking()
                        .Where(s => s.ShiftId == shiftId && s.StudentId == studentId && s.Id != trackedSubmission.Id)
                        .ToListAsync(ct);

                    var allSubs = otherSubs.Append(trackedSubmission).ToList();
                    var itemWeightsById = await InClassScoreAggregator.LoadItemWeightsByIdAsync(
                        dbContext,
                        allSubs.Select(s => s.QuestionItemId),
                        ct);

                    var (totalAi, totalFinal) = InClassScoreAggregator.ComputeParticipantTotals(
                        allSubs,
                        itemWeightsById);

                    if (totalAi.HasValue)
                    {
                        participant.TotalAiScore = totalAi.Value;
                    }

                    if (totalFinal.HasValue)
                    {
                        participant.TotalFinalScore = totalFinal.Value;
                    }

                    var canPromoteToGraded =
                        string.Equals(participant.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) ||
                        (string.Equals(participant.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase) &&
                         trackedSubmission.Shift != null &&
                         trackedSubmission.Shift.HasFollowUp &&
                         trackedSubmission.Shift.MaxFollowUpQuestions > 0);

                    if (canPromoteToGraded)
                    {
                        var assignedIds = OralExamination.Application.Features.InClassShifts.InClassShiftPoolConfig
                            .ParseGuidList(participant.AssignedQuestionIdsJson)
                            .ToList();
                        if (assignedIds.Count == 0 && participant.AssignedQuestionId.HasValue)
                        {
                            assignedIds.Add(participant.AssignedQuestionId.Value);
                        }

                        var multiItemIdsByQuestion = await InClassScoreAggregator.LoadMultiItemIdsByQuestionAsync(
                            dbContext,
                            assignedIds,
                            ct);
                        var requiredSlots = InClassScoreAggregator.BuildRequiredMainSlots(
                            assignedIds,
                            multiItemIdsByQuestion);

                        var mainSubmittedSlots = allSubs
                            .Where(s => !s.IsFollowUp)
                            .Select(s => new InClassRequiredSlot(s.QuestionId, s.QuestionItemId))
                            .ToHashSet();
                        var allMainSubmitted = requiredSlots.Count == 0 || requiredSlots.All(mainSubmittedSlots.Contains);
                        var allGraded = allSubs.Count > 0 && allSubs.All(s =>
                            InClassScoreAggregator.HasCompletedGrade(s.Status, s.FinalScore, s.AiScore));

                        var hasUnansweredFollowUp = false;
                        if (string.Equals(participant.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase) &&
                            !participant.FinishedAt.HasValue &&
                            trackedSubmission.Shift != null &&
                            trackedSubmission.Shift.HasFollowUp &&
                            trackedSubmission.Shift.MaxFollowUpQuestions > 0)
                        {
                            var maxFollowUps = trackedSubmission.Shift.MaxFollowUpQuestions;
                            var questionGroups = allSubs.GroupBy(s => s.QuestionId);
                            var effectiveQids = assignedIds.Count > 0 ? assignedIds : allSubs.Select(s => s.QuestionId).Distinct().ToList();
                            var archetypesByQid = await dbContext.PracticeQuestions
                                .AsNoTracking()
                                .Include(q => q.QuestionType)
                                .Where(q => effectiveQids.Contains(q.Id))
                                .ToDictionaryAsync(
                                    q => q.Id,
                                    q => q.QuestionType != null ? q.QuestionType.ArchetypeCode : QuestionArchetype.OralStandard,
                                    ct);

                            foreach (var group in questionGroups)
                            {
                                var qArch = archetypesByQid.GetValueOrDefault(group.Key, QuestionArchetype.OralStandard);
                                if (InClassScoreAggregator.DoesArchetypeForbidFollowUp(qArch) ||
                                    multiItemIdsByQuestion.ContainsKey(group.Key))
                                {
                                    continue;
                                }

                                var latest = group.OrderByDescending(s => s.FollowUpIndex).First();
                                if (latest.FollowUpIndex < maxFollowUps &&
                                    !string.IsNullOrWhiteSpace(latest.FollowUpPrompt))
                                {
                                    hasUnansweredFollowUp = true;
                                    break;
                                }
                            }
                        }

                        if (allMainSubmitted && allGraded && !hasUnansweredFollowUp)
                        {
                            participant.Status = "GRADED";
                        }
                    }
                }

                var nowForDlq = DateTime.UtcNow;
                var pendingDlqEntries = await dbContext.DeadLetterQueues
                    .Where(q => q.CorrelationId == submissionId && q.Status == "pending")
                    .ToListAsync(ct);
                foreach (var dlq in pendingDlqEntries)
                {
                    dlq.Status = "resolved";
                    dlq.ResolvedAt = nowForDlq;
                    dlq.NextRetryAt = null;
                    dlq.ResolutionNotes ??= "Auto-resolved after successful in-class submission grading.";
                }

                try
                {
                    await dbContext.SaveChangesAsync(ct);
                }
                catch (DbUpdateConcurrencyException)
                {
                    _logger.LogInformation("Phát hiện xung đột đồng thời (DbUpdateConcurrencyException) cho InClassExamSubmission {SubmissionId}. Bỏ qua cập nhật vì bản ghi đã bị thay đổi (giảng viên đã hậu kiểm AUDITED hoặc ca thi đã chốt sổ).", submissionId);
                    return new InClassGradingPersistOutcome(false);
                }

                return new InClassGradingPersistOutcome(true, hasMoreFollowUp, trackedSubmission.FollowUpPrompt);
            },
            cancellationToken);

        if (!persistOutcome.Persisted)
        {
            return;
        }

        // Publish điểm song song theo thời gian thực (Parallel Real-time Grade Publishing) qua SignalR Group của Ca thi
        try
        {
            var inClassEventDto = new
            {
                shiftId,
                submissionId,
                studentId,
                questionId,
                questionItemId = effectiveQuestionItemId,
                inputModality = effectiveInputModality,
                aiScore = score,
                aiFeedback = gradingResult.Feedback,
                status = "AI_GRADED",
                isFollowUp,
                parentSubmissionId,
                followUpIndex,
                needsFollowUp = persistOutcome.HasMoreFollowUp,
                followUpPrompt = persistOutcome.FollowUpPrompt,
                followUpQuestion = persistOutcome.HasMoreFollowUp && !string.IsNullOrWhiteSpace(persistOutcome.FollowUpPrompt)
                    ? new
                    {
                        prompt = persistOutcome.FollowUpPrompt,
                        followUpIndex = followUpIndex + 1
                    }
                    : null
            };

            if (_inClassHubContext is not null)
            {
                await _inClassHubContext.Clients
                    .Group(InClassShiftHub.StaffGroupName(shiftId))
                    .InClassSubmissionGraded(inClassEventDto);

                await _inClassHubContext.Clients
                    .Group(InClassShiftHub.StudentGroupName(shiftId, studentId))
                    .InClassSubmissionGraded(new
                    {
                        shiftId,
                        submissionId,
                        questionId,
                        questionItemId = effectiveQuestionItemId,
                        inputModality = effectiveInputModality,
                        status = "AI_GRADED",
                        isFollowUp,
                        parentSubmissionId,
                        followUpIndex,
                        needsFollowUp = persistOutcome.HasMoreFollowUp,
                        followUpPrompt = persistOutcome.HasMoreFollowUp ? persistOutcome.FollowUpPrompt : null
                    });
            }
        }
        catch (Exception signalrEx)
        {
            _logger.LogWarning(signalrEx, "Không thể phát sự kiện SignalR ReceiveGradingResult cho InClassShift {ShiftId}, Submission {SubmissionId}", shiftId, submissionId);
        }

        _logger.LogInformation("InClassExamSubmission {SubmissionId} đã được chấm AI thành công: {Score}đ", submissionId, score);
    }

    private sealed record InClassGradingPersistOutcome(
        bool Persisted,
        bool HasMoreFollowUp = false,
        string? FollowUpPrompt = null);

    private static async Task ResolvePendingDlqEntriesAsync(
        IApplicationDbContext dbContext,
        Guid correlationId,
        string resolutionNote,
        CancellationToken cancellationToken)
    {
        var pendingDlqEntries = await dbContext.DeadLetterQueues
            .Where(q => q.CorrelationId == correlationId && q.Status == "pending")
            .ToListAsync(cancellationToken);

        if (pendingDlqEntries.Count == 0)
        {
            return;
        }

        var resolvedNow = DateTime.UtcNow;
        foreach (var dlq in pendingDlqEntries)
        {
            dlq.Status = "resolved";
            dlq.ResolvedAt = resolvedNow;
            dlq.NextRetryAt = null;
            dlq.ResolutionNotes ??= resolutionNote;
        }

        await dbContext.SaveChangesAsync(cancellationToken);
    }
}

