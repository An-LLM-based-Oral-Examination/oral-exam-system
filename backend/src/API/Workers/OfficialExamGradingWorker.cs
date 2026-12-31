using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;

namespace OralExamination.API.Workers;

public sealed partial class OfficialExamGradingWorker : BackgroundService
{
    private const decimal SuspiciousConfidenceThreshold = 0.70m;
    private const int MaxDeliveryAttempts = 5;
    private const int MaxVerifiedAudioCacheEntries = 1024;
    private const int MaxMasterTranscriptCacheEntries = 256;
    internal const int MaxAudioNativeBytes = 14 * 1024 * 1024;
    private const int MaxCrossBlockSourcePromptLength = 2000;
    private const int MaxCrossBlockSourceTextLength = 8000;
    private static readonly TimeSpan AudioNativeRetryFetchTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan DlqReplayDelay = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan CrossBlockSourceSttWaitTimeout = TimeSpan.FromSeconds(120);
    private static readonly TimeSpan CrossBlockDeferDelay = TimeSpan.FromSeconds(4);
    private const string AiRoleplayZeroTurnsLastError = "AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE";
    internal static readonly TimeSpan MaxJobExecutionBudget = TimeSpan.FromSeconds(270);
    internal static readonly TimeSpan MaxTranscribeRetryBudget = TimeSpan.FromSeconds(95);
    internal static readonly TimeSpan MaxGradingRetryBudget = TimeSpan.FromSeconds(165);
    private static readonly TimeSpan[] RetryDelays =
    [
        TimeSpan.FromSeconds(2),
        TimeSpan.FromSeconds(4),
        TimeSpan.FromSeconds(8)
    ];

    private readonly IOfficialExamGradingQueue _queue;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<OfficialExamGradingWorker> _logger;
    private readonly int _maxDegreeOfParallelism;
    private readonly ConcurrentDictionary<string, byte> _verifiedAudioKeys = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SpeechTranscriptionResult> _masterAudioTranscriptCache = new(StringComparer.Ordinal);

    public OfficialExamGradingWorker(
        IOfficialExamGradingQueue queue,
        IServiceScopeFactory scopeFactory,
        ILogger<OfficialExamGradingWorker> logger,
        IConfiguration? configuration = null)
    {
        _queue = queue;
        _scopeFactory = scopeFactory;
        _logger = logger;

        var configuredConcurrency = configuration?["OfficialExamGradingQueue:MaxDegreeOfParallelism"]
            ?? configuration?["GradingQueue:MaxDegreeOfParallelism"]
            ?? Environment.GetEnvironmentVariable("OFFICIAL_EXAM_GRADING_MAX_DEGREE_OF_PARALLELISM")
            ?? Environment.GetEnvironmentVariable("GRADING_QUEUE_MAX_DEGREE_OF_PARALLELISM")
            ?? Environment.GetEnvironmentVariable("GRADING_MAX_PARALLELISM");
        _maxDegreeOfParallelism = int.TryParse(configuredConcurrency, out var parsedConcurrency)
            ? Math.Clamp(parsedConcurrency, 1, 32)
            : 12;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "OfficialExamGradingWorker đã khởi động ở chế độ song song đa luồng (MaxDegreeOfParallelism = {MaxDegree}).",
            _maxDegreeOfParallelism);

        var parallelOptions = new ParallelOptions
        {
            MaxDegreeOfParallelism = _maxDegreeOfParallelism,
            CancellationToken = stoppingToken
        };

        try
        {
            await Parallel.ForEachAsync(
                _queue.ReadAllAsync(stoppingToken),
                parallelOptions,
                async (task, ct) =>
                {
                    var leaseContext = new LeaseContext(task.ClaimedAttemptCount);
                    try
                    {
                        await ProcessCoreAsync(task, leaseContext, ct);
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                    {
                        // Graceful shutdown
                    }
                    catch (Exception exception)
                    {
                        if (IsPermanentNonRetryableFailure(exception))
                        {
                            _logger.LogError(exception,
                                "Permanent non-retryable official grading failure for submission {SubmissionId}; flagging terminal without auto-retry.",
                                task.SubmissionId);
                        }
                        else
                        {
                            _logger.LogError(exception,
                                "Official grading failed for submission {SubmissionId}; scheduling DLQ replay.",
                                task.SubmissionId);
                        }

                        var failedTask = leaseContext.ClaimedAttemptCount.HasValue
                            ? task with { ClaimedAttemptCount = leaseContext.ClaimedAttemptCount }
                            : task;
                        try
                        {
                            await MarkFailedAsync(failedTask, exception, CancellationToken.None);
                        }
                        catch (Exception markFailedException)
                        {
                            _logger.LogError(markFailedException,
                                "Failed to record grading failure state for submission {SubmissionId} (Job {JobId}); isolating exception to preserve worker host.",
                                task.SubmissionId,
                                task.JobId);
                        }
                    }
                });
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Graceful shutdown khi Host dừng
        }
    }

    internal Task ProcessAsync(OfficialExamGradingTask task, CancellationToken cancellationToken) =>
        ProcessCoreAsync(task, new LeaseContext(task.ClaimedAttemptCount), cancellationToken);

    private sealed class LeaseContext(int? claimedAttemptCount)
    {
        public int? ClaimedAttemptCount { get; set; } = claimedAttemptCount;
    }

    private async Task ProcessCoreAsync(
        OfficialExamGradingTask task,
        LeaseContext leaseContext,
        CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
        var gradingService = scope.ServiceProvider.GetRequiredService<IAiGradingService>();
        var storageService = scope.ServiceProvider.GetService<IStorageService>();
        var sttService = scope.ServiceProvider.GetService<ISpeechToTextService>();
        var pronunciationService = scope.ServiceProvider.GetService<IPronunciationAssessmentService>();
        var azureSpeechOptions = scope.ServiceProvider.GetService<IOptions<AzureSpeechOptions>>()?.Value;

        var job = await context.GradingJobs
            .AsNoTracking()
            .FirstOrDefaultAsync(item => item.Id == task.JobId && item.SubmissionId == task.SubmissionId, cancellationToken)
            ?? throw new InvalidOperationException("The official grading job no longer exists.");

        if (job.Status == "completed")
        {
            return;
        }

        // Fencing Token Guard ngay đầu ProcessCoreAsync: nếu worker nhận task với ClaimedAttemptCount đã lỗi thời
        // (hoặc job không còn ở trạng thái processing), thoát sạch ngay trước khi đụng R2/STT/LLM.
        if (task.ClaimedAttemptCount.HasValue &&
            (!string.Equals(job.Status, "processing", StringComparison.OrdinalIgnoreCase) ||
             job.AttemptCount != task.ClaimedAttemptCount.Value))
        {
            return;
        }

        // Lưu lease token (AttemptCount khi Dispatcher claim sang "processing") để chống worker chậm ghi đè worker mới.
        var claimedAttemptCount = task.ClaimedAttemptCount ?? job.AttemptCount;
        var enforceProcessingLease = task.ClaimedAttemptCount.HasValue
            || (claimedAttemptCount > 0 && string.Equals(job.Status, "processing", StringComparison.OrdinalIgnoreCase));
        if (enforceProcessingLease)
        {
            leaseContext.ClaimedAttemptCount = claimedAttemptCount;
        }

        var submission = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Include(item => item.Ticket)
            .Include(item => item.QuestionItem)
            .Include(item => item.PronunciationAssessment)
            .Include(item => item.ExamQuestion)
                .ThenInclude(question => question.Course)
                    .ThenInclude(course => course!.AcademicProgram)
            .Include(item => item.ExamQuestion)
                .ThenInclude(question => question.Rubric)
                    .ThenInclude(rubric => rubric.Criteria)
            .AsSingleQuery()
            .FirstOrDefaultAsync(item => item.Id == task.SubmissionId, cancellationToken)
            ?? throw new InvalidOperationException("The official exam submission no longer exists.");

        // Phòng thủ: tuyệt đối bỏ qua nếu submission vẫn đang là bản nháp (draft) chưa chốt nộp,
        // đồng thời đóng sạch GradingJob mồ côi dưới ticket lock để Dispatcher không retry vô hạn.
        if (string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogInformation(
                "Skipping official grading for submission {SubmissionId} because grading_status is still 'draft'; closing orphan grading job {JobId}.",
                submission.Id,
                job.Id);
            await CompleteDraftOrphanJobUnderTicketLockAsync(
                context,
                submission.TicketId,
                submission.Id,
                job.Id,
                claimedAttemptCount,
                enforceProcessingLease,
                DateTime.UtcNow,
                cancellationToken);
            return;
        }

        var existingEvaluation = await context.AiEvaluations
            .AsNoTracking()
            .AnyAsync(item => item.ExamSubmissionId == submission.Id, cancellationToken);
        if (existingEvaluation || submission.AiScore.HasValue || IsSubmissionTerminal(submission.GradingStatus))
        {
            await PromoteCompletedSubmissionUnderTicketLockAsync(
                context,
                submission.TicketId,
                submission.Id,
                job.Id,
                claimedAttemptCount,
                enforceProcessingLease,
                DateTime.UtcNow,
                cancellationToken);
            return;
        }

        var questionItem = submission.QuestionItem;
        if (questionItem is null && submission.QuestionItemId.HasValue)
        {
            questionItem = await context.ExamQuestionItems
                .AsNoTracking()
                .FirstOrDefaultAsync(item => item.Id == submission.QuestionItemId.Value, cancellationToken);
        }

        var (examInputMode, slotGradingMode, slotQuestionArchetype, contextSourceSlotId, examSetId, effectiveScoringRuleNotes, effectiveBlueprintRubric, clozeGroupRule, maxFollowUpQuestions) = await ResolveExamSlotConfigAsync(
            context,
            submission.Ticket,
            submission.ExamQuestionId,
            cancellationToken);

        if (submission.RoleplayResponseMode is not null)
        {
            await GradeRoleplayAsync(context, scope.ServiceProvider, submission, job, claimedAttemptCount,
                enforceProcessingLease, effectiveBlueprintRubric, effectiveScoringRuleNotes, cancellationToken);
            return;
        }

        var isAiRoleplaySkippedSystemError =
            string.Equals(slotQuestionArchetype, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase)
            && string.Equals(submission.FollowUpGenerationStatus, OfficialExamRules.FollowUpStatusSkippedSystemError, StringComparison.OrdinalIgnoreCase);

        string? initialRoleplaySuspiciousReason = null;
        if (isAiRoleplaySkippedSystemError)
        {
            var (initialSpokenTurns, expectedTurns) = await ComputeRoleplayTurnCountsAsync(
                context,
                submission,
                submission.TranscriptWhisper,
                submission.InitialVoiceTranscript,
                maxFollowUpQuestions,
                cancellationToken);

            if (initialSpokenTurns == 0)
            {
                await PersistAiRoleplayZeroTurnsFailureUnderTicketLockAsync(
                    context,
                    submission.TicketId,
                    submission.Id,
                    job.Id,
                    claimedAttemptCount,
                    enforceProcessingLease,
                    expectedTurns,
                    DateTime.UtcNow,
                    cancellationToken);
                return;
            }

            initialRoleplaySuspiciousReason = BuildAiRoleplayPartialConversationSuspiciousReason(initialSpokenTurns, expectedTurns);
        }

        // A skipped item contributes zero to the denominator. Legacy batch submissions
        // may still need their shared audio, even with an empty per-item transcript.
        if (!submission.HasAnswerEvidence() && string.IsNullOrWhiteSpace(submission.AudioHashSha256)
            && (submission.RecordingCount == 0 || submission.WrittenAnswerText is not null
                || string.IsNullOrWhiteSpace(submission.Ticket?.AudioObjectKey)))
        {
            await PersistGradedSubmissionUnderTicketLockAsync(
                context, submission.TicketId, submission.Ticket?.StudentId, submission.Id, job.Id,
                claimedAttemptCount, enforceProcessingLease,
                audioVerifiedAt: null, initialVoiceTranscript: null, transcriptWhisper: null,
                transcriptEditRatio: null, timestampsWhisper: null, score: 0m, confidenceScore: null,
                feedback: null, cotTrace: null,
                isSuspicious: isAiRoleplaySkippedSystemError,
                suspiciousReason: initialRoleplaySuspiciousReason,
                detailSpecs: [], nowUtc: DateTime.UtcNow, cancellationToken: cancellationToken,
                skippedAnswer: true);
            return;
        }

        var rubric = submission.ExamQuestion?.Rubric;
        var orderedCriteria = rubric?.Criteria?.OrderBy(item => item.OrderIndex).ToList() ?? [];
        if (orderedCriteria.Count == 0)
        {
            throw new InvalidOperationException("The exam question has no rubric criteria.");
        }

        if (contextSourceSlotId.HasValue
            && examSetId.HasValue
            && await ShouldDeferForCrossBlockSourceSttAsync(
                context,
                submission.TicketId,
                examSetId.Value,
                contextSourceSlotId.Value,
                job.CreatedAt,
                job.WaitForSectionStateId,
                cancellationToken))
        {
            await DeferTargetJobForCrossBlockSourceSttUnderTicketLockAsync(
                context,
                submission.TicketId,
                job.Id,
                claimedAttemptCount,
                enforceProcessingLease,
                DateTime.UtcNow,
                cancellationToken);
            return;
        }
        var wordTarget = !submission.IsFollowUp && slotQuestionArchetype == QuestionArchetype.OralClozeReadAloud
            ? questionItem?.PromptText?.Trim()
            : null;
        var isVoiceOnly = wordTarget is not null || string.Equals(examInputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase);

        // Nhánh TEXT_RUBRIC (v4.1): bài viết tự luận thuần có WrittenAnswerText và không có AudioObjectKey
        // -> bỏ qua hoàn toàn bước tải R2 & Whisper STT, chấm thẳng WrittenAnswerText bằng Rubric gốc.
        var isTextRubric = (submission.WrittenAnswerText is not null && string.IsNullOrWhiteSpace(submission.AudioObjectKey))
            || (string.Equals(slotGradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
                && string.IsNullOrWhiteSpace(submission.AudioObjectKey));
        var supportsAudioNativeAttachment = !isTextRubric
            && (string.Equals(slotGradingMode, SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase)
                || string.Equals(slotGradingMode, SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase));

        var transcriptTamperSuspected = false;
        string? transcriptTamperReason = null;

        var audioVerifiedAt = submission.AudioVerifiedAt;
        var initialVoiceTranscript = submission.InitialVoiceTranscript;
        var transcriptWhisper = submission.TranscriptWhisper;
        var transcriptEditRatio = submission.TranscriptEditRatio;
        decimal? sttConfidenceScore = null;
        var timestampsWhisper = submission.TimestampsWhisper;
        string? audioKey = null;
        string? expectedHash = null;
        var isSharedMasterAudio = false;
        var alreadyTranscribed = false;
        byte[]? capturedAudioBytes = null;
        var audioCapExceeded = false;
        PronunciationAssessmentSnapshot? pronunciationSnapshot = null;
        string? pronunciationServiceErrorReason = null;
        var pronunciationExplicitNoSpeech = false;
        var pronunciationAttempted = false;
        var courseCode = submission.ExamQuestion?.Course?.Code;
        var academicProgramCode = submission.ExamQuestion?.Course?.AcademicProgram?.Code;
        // Azure PA chạy cho AUDIO_NATIVE_RUBRIC/CROSS_BLOCK_CHECK và cả Part 1 đọc từng từ (ORAL_CLOZE_READ_ALOUD)
        // dù gradingMode là TRANSCRIPT_RUBRIC; vẫn tôn trọng EnabledCoursePrefixes qua IsEnabledForCourse.
        var shouldRunPronunciation = !isTextRubric
            && PronunciationAssessmentStatuses.IsSlotEligible(slotGradingMode, slotQuestionArchetype)
            && IsPronunciationEnabledForCourse(pronunciationService, courseCode, academicProgramCode);

        using var jobBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        jobBudgetCts.CancelAfter(MaxJobExecutionBudget);
        var jobToken = jobBudgetCts.Token;

        if (!isTextRubric)
        {
            audioKey = ResolveR2AudioObjectKey(submission);
            expectedHash = !string.IsNullOrWhiteSpace(submission.AudioHashSha256)
                ? submission.AudioHashSha256
                : submission.Ticket?.AudioHashSha256;

            // Phát hiện chế độ Batch Master Audio (nhiều câu hỏi trong cùng vé dùng chung 1 file STT_MSSV.webm của ticket).
            if (!string.IsNullOrWhiteSpace(audioKey)
                && !string.IsNullOrWhiteSpace(submission.Ticket?.AudioObjectKey)
                && string.Equals(audioKey, submission.Ticket.AudioObjectKey.Trim(), StringComparison.Ordinal))
            {
                var textWritingQuestionIds = await ResolveTextWritingQuestionIdsAsync(
                    context,
                    submission.Ticket,
                    jobToken);

                var sharedAudioSubmissionCount = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .CountAsync(
                        item => item.TicketId == submission.TicketId
                            && !item.IsFollowUp
                            && item.GradingStatus != "draft"
                            && (item.AudioObjectKey == audioKey
                                || item.AudioR2Url == audioKey
                                || (item.AudioObjectKey == null
                                    && item.AudioR2Url == null
                                    && item.WrittenAnswerText == null
                                    && !textWritingQuestionIds.Contains(item.ExamQuestionId))),
                        jobToken);
                isSharedMasterAudio = sharedAudioSubmissionCount > 1;
            }

            // Monotonic Stage Guard: nếu submission đã ở giai đoạn "transcribed" kèm TranscriptWhisper hợp lệ
            // (hoặc là AUDIO_NATIVE_RUBRIC / CROSS_BLOCK_CHECK đã qua bước STT dù transcript trống),
            // bỏ qua bước tải R2 / gọi Whisper STT và đi thẳng sang bước chấm AI (tránh livelock khi kéo lùi "transcribing").
            alreadyTranscribed = string.Equals(submission.GradingStatus, "transcribed", StringComparison.OrdinalIgnoreCase)
                && (!string.IsNullOrWhiteSpace(transcriptWhisper) || supportsAudioNativeAttachment);

            if (!alreadyTranscribed && storageService is not null && sttService is not null && IsInternalR2ObjectKey(audioKey))
            {
                var canTranscribe = await TryAdvanceSubmissionStageUnderTicketLockAsync(
                    context,
                    submission.TicketId,
                    submission.Id,
                    job.Id,
                    claimedAttemptCount,
                    enforceProcessingLease,
                    targetStage: "transcribing",
                    nowUtc: DateTime.UtcNow,
                    audioVerifiedAt: null,
                    initialVoiceTranscript: null,
                    transcriptWhisper: null,
                    transcriptEditRatio: null,
                    timestampsWhisper: null,
                    cancellationToken: jobToken);
                if (!canTranscribe)
                {
                    return;
                }

                if (!string.IsNullOrWhiteSpace(expectedHash))
                {
                    var verifyCacheKey = $"{submission.TicketId:N}|{audioKey}|{expectedHash.Trim().ToLowerInvariant()}";
                    if (isSharedMasterAudio && _verifiedAudioKeys.ContainsKey(verifyCacheKey))
                    {
                        audioVerifiedAt ??= DateTime.UtcNow;
                    }
                    else
                    {
                        bool hashValid;
                        try
                        {
                            hashValid = await storageService.VerifySha256Async(audioKey!, expectedHash, jobToken);
                        }
                        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && jobBudgetCts.IsCancellationRequested)
                        {
                            throw new TimeoutException($"Official grading job {task.JobId} exceeded its {MaxJobExecutionBudget.TotalSeconds:0}s execution budget during R2 SHA-256 verification.");
                        }

                        if (!hashValid)
                        {
                            var flagged = await FlagAudioIntegrityMismatchUnderTicketLockAsync(
                                context,
                                submission.TicketId,
                                submission.Id,
                                job.Id,
                                claimedAttemptCount,
                                enforceProcessingLease,
                                "Phát hiện sai lệch mã băm SHA-256 của tệp âm thanh trên Cloudflare R2 (nghi ngờ giả mạo bằng chứng).",
                                cancellationToken);
                            if (!flagged)
                            {
                                return;
                            }

                            throw new InvalidOperationException(
                                $"AUDIO_INTEGRITY_MISMATCH: Audio SHA-256 verification failed for submission {submission.Id} (objectKey={audioKey}).");
                        }

                        audioVerifiedAt ??= DateTime.UtcNow;
                        if (isSharedMasterAudio)
                        {
                            if (_verifiedAudioKeys.Count >= MaxVerifiedAudioCacheEntries)
                            {
                                _verifiedAudioKeys.Clear();
                            }

                            _verifiedAudioKeys[verifyCacheKey] = 0;
                        }
                    }
                }

                if (isSharedMasterAudio)
                {
                    // Chế độ Batch Master Audio: nhiều câu chia sẻ chung 1 tệp âm thanh tổng STT_MSSV.webm.
                    // - Chỉ gọi Whisper STT (có cache theo ticket/objectKey) để fallback khi câu đơn lẻ thực sự trống transcript.
                    // - Tuyệt đối không ghi đè transcript từng câu bằng transcript tổng cả bài và không so Levenshtein câu đơn lẻ với master transcript.
                    if (string.IsNullOrWhiteSpace(transcriptWhisper))
                    {
                        var masterCacheKey = $"{submission.TicketId:N}|{audioKey}";
                        if (!_masterAudioTranscriptCache.TryGetValue(masterCacheKey, out var masterSttResult))
                        {
                            try
                            {
                                // Shared master audio covers multiple questions -> never capture/attach for single-question AUDIO_NATIVE_RUBRIC.
                                masterSttResult = await TranscribeWithTransientRetryAsync(
                                    storageService,
                                    sttService,
                                    audioKey!,
                                    Path.GetFileName(audioKey!),
                                    SpeechCourseLanguage.UsesEnglishStt(
                                            submission.ExamQuestion?.Course?.AcademicProgram?.Code,
                                            submission.ExamQuestion?.Course?.Code)
                                        ? SpeechCourseLanguage.EnglishHint : submission.ExamQuestion?.Course?.Code,
                                    jobToken);
                            }
                            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && jobBudgetCts.IsCancellationRequested)
                            {
                                throw new TimeoutException($"Official grading job {task.JobId} exceeded its {MaxJobExecutionBudget.TotalSeconds:0}s execution budget during transcription.");
                            }

                            if (_masterAudioTranscriptCache.Count >= MaxMasterTranscriptCacheEntries)
                            {
                                _masterAudioTranscriptCache.Clear();
                            }

                            _masterAudioTranscriptCache[masterCacheKey] = masterSttResult;
                        }

                        var masterWhisperText = masterSttResult.Text?.Trim() ?? string.Empty;
                        if (masterSttResult.ConfidenceScore.HasValue)
                        {
                            sttConfidenceScore = Math.Clamp((decimal)masterSttResult.ConfidenceScore.Value, 0m, 1m);
                        }
                        if (!string.IsNullOrWhiteSpace(masterSttResult.TimestampsJson) && string.IsNullOrWhiteSpace(timestampsWhisper))
                        {
                            timestampsWhisper = masterSttResult.TimestampsJson;
                        }

                        if (string.IsNullOrWhiteSpace(initialVoiceTranscript))
                        {
                            initialVoiceTranscript = masterWhisperText;
                        }

                        transcriptWhisper = masterWhisperText;
                        transcriptEditRatio ??= 0m;
                    }
                    else if (!string.IsNullOrWhiteSpace(initialVoiceTranscript))
                    {
                        var singleQuestionEditRatio = TranscriptEditRatioCalculator.CalculateRatio(initialVoiceTranscript, transcriptWhisper);
                        transcriptEditRatio = transcriptEditRatio.HasValue
                            ? Math.Max(transcriptEditRatio.Value, singleQuestionEditRatio)
                            : singleQuestionEditRatio;

                        if (isVoiceOnly && singleQuestionEditRatio > 0m)
                        {
                            transcriptTamperSuspected = true;
                            transcriptTamperReason =
                                $"Phát hiện transcript câu hỏi bị chỉnh sửa trong chế độ VoiceOnly ({singleQuestionEditRatio:P1}), yêu cầu Giảng viên hậu kiểm.";
                        }
                        else if (!isVoiceOnly && singleQuestionEditRatio > OfficialExamRules.MaxTranscriptEditRatio)
                        {
                            transcriptTamperSuspected = true;
                            transcriptTamperReason =
                                $"Phát hiện chênh lệch giữa bản ghi âm gốc và transcript câu hỏi thí sinh nộp ({singleQuestionEditRatio:P1} > {OfficialExamRules.MaxTranscriptEditRatio:P0}), yêu cầu Giảng viên hậu kiểm.";
                        }
                    }
                }
                else
                {
                    SpeechTranscriptionResult sttResult;
                    var vocabHint = SpeechCourseLanguage.UsesEnglishStt(
                            submission.ExamQuestion?.Course?.AcademicProgram?.Code,
                            submission.ExamQuestion?.Course?.Code)
                        ? SpeechCourseLanguage.EnglishHint : submission.ExamQuestion?.Course?.Code;
                    var audioFileName = Path.GetFileName(audioKey!);
                    try
                    {
                        if (shouldRunPronunciation)
                        {
                            // Tải audio từ R2 đúng 1 lần vào bộ nhớ có giới hạn rồi chạy song song Whisper STT + Azure Pronunciation Assessment.
                            var (downloadedBytes, exceededCap) = await TryDownloadBoundedAudioWithStatusAsync(
                                storageService,
                                audioKey!,
                                submission.Id,
                                jobToken,
                                cancellationToken);
                            audioCapExceeded = exceededCap;
                            if (!exceededCap && downloadedBytes is { Length: > 0 })
                            {
                                capturedAudioBytes = downloadedBytes;
                                using var azureCts = CancellationTokenSource.CreateLinkedTokenSource(jobToken);
                                azureCts.CancelAfter(ComputeAzureAttemptBudget(azureSpeechOptions, wordTarget is not null));
                                var whisperTask = TranscribeBufferWithTransientRetryAsync(
                                    sttService,
                                    downloadedBytes,
                                    audioFileName,
                                    vocabHint,
                                    jobToken);
                                pronunciationAttempted = true;
                                var azureTask = AssessPronunciationSafeAsync(
                                    pronunciationService!,
                                    downloadedBytes,
                                    audioFileName,
                                    courseCode,
                                    academicProgramCode,
                                    slotQuestionArchetype,
                                    wordTarget ?? submission.ExamQuestion?.SampleAnswer,
                                    wordTarget is not null,
                                    submission.Id,
                                    azureCts.Token);
                                try
                                {
                                    sttResult = await whisperTask;
                                }
                                catch
                                {
                                    azureCts.Cancel();
                                    try { await azureTask; } catch { /* Hủy gọn khi STT đã thất bại */ }
                                    throw;
                                }

                                var azureOutcome = await azureTask;
                                jobToken.ThrowIfCancellationRequested();
                                pronunciationSnapshot = azureOutcome.Snapshot;
                                if (IsOversizedPronunciationOutcome(azureOutcome))
                                {
                                    audioCapExceeded = true;
                                }
                                else if (azureOutcome.FailureKind == PronunciationAssessmentFailureKind.NoSpeech && pronunciationSnapshot is null)
                                {
                                    pronunciationExplicitNoSpeech = true;
                                }
                                else
                                {
                                    pronunciationServiceErrorReason = BuildPronunciationServiceErrorReason(azureOutcome);
                                }
                            }
                            else
                            {
                                var (transcribed, fallbackBytes, fallbackExceededCap) = await TranscribeWithTransientRetryCoreAsync(
                                    storageService,
                                    sttService,
                                    audioKey!,
                                    audioFileName,
                                    vocabHint,
                                    captureAudioBytes: !exceededCap,
                                    cancellationToken: jobToken);
                                sttResult = transcribed;
                                capturedAudioBytes = fallbackBytes;
                                audioCapExceeded = exceededCap || fallbackExceededCap;
                            }
                        }
                        else
                        {
                            var (transcribed, downloadedBytes, exceededCap) = await TranscribeWithTransientRetryCoreAsync(
                                storageService,
                                sttService,
                                audioKey!,
                                audioFileName,
                                vocabHint,
                                captureAudioBytes: wordTarget is null && supportsAudioNativeAttachment,
                                cancellationToken: jobToken);
                            sttResult = transcribed;
                            if (supportsAudioNativeAttachment)
                            {
                                capturedAudioBytes = downloadedBytes;
                                audioCapExceeded = exceededCap;
                                if (exceededCap)
                                {
                                    _logger.LogWarning(
                                        "AUDIO_NATIVE_RUBRIC audio object {AudioObjectKey} for submission {SubmissionId} exceeds the {MaxBytes}-byte cap; falling back to transcript-only grading.",
                                        audioKey,
                                        submission.Id,
                                        MaxAudioNativeBytes);
                                }
                            }
                        }
                    }
                    catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && jobBudgetCts.IsCancellationRequested)
                    {
                        throw new TimeoutException($"Official grading job {task.JobId} exceeded its {MaxJobExecutionBudget.TotalSeconds:0}s execution budget during transcription.");
                    }

                    var whisperText = wordTarget is not null && !string.IsNullOrWhiteSpace(sttResult.RawText)
                        ? sttResult.RawText.Trim()
                        : sttResult.Text?.Trim() ?? string.Empty;
                    if (sttResult.ConfidenceScore.HasValue)
                    {
                        sttConfidenceScore = Math.Clamp((decimal)sttResult.ConfidenceScore.Value, 0m, 1m);
                    }
                    if (!string.IsNullOrWhiteSpace(sttResult.TimestampsJson) && string.IsNullOrWhiteSpace(timestampsWhisper))
                    {
                        timestampsWhisper = sttResult.TimestampsJson;
                    }

                    if (isVoiceOnly)
                    {
                        initialVoiceTranscript = whisperText;
                        transcriptWhisper = whisperText;
                        transcriptEditRatio = 0m;
                    }
                    else if (string.IsNullOrWhiteSpace(transcriptWhisper))
                    {
                        if (string.IsNullOrWhiteSpace(initialVoiceTranscript))
                        {
                            initialVoiceTranscript = whisperText;
                        }

                        transcriptWhisper = whisperText;
                        transcriptEditRatio ??= 0m;
                    }
                    else
                    {
                        if (string.IsNullOrWhiteSpace(initialVoiceTranscript))
                        {
                            initialVoiceTranscript = whisperText;
                        }

                        var serverEditRatio = TranscriptEditRatioCalculator.CalculateRatio(whisperText, transcriptWhisper);
                        transcriptEditRatio = transcriptEditRatio.HasValue
                            ? Math.Max(transcriptEditRatio.Value, serverEditRatio)
                            : serverEditRatio;

                        if (serverEditRatio > OfficialExamRules.MaxTranscriptEditRatio)
                        {
                            transcriptTamperSuspected = true;
                            transcriptTamperReason =
                                $"Phát hiện chênh lệch giữa bản bóc băng Whisper từ R2 và transcript thí sinh nộp ({serverEditRatio:P1} > {OfficialExamRules.MaxTranscriptEditRatio:P0}), yêu cầu Giảng viên hậu kiểm.";
                        }
                    }
                }
            }
        }

        if (!isTextRubric && submission.PronunciationAssessment is not null)
        {
            pronunciationSnapshot ??= ToPronunciationSnapshot(submission.PronunciationAssessment);
            pronunciationAttempted = true;
        }

        var needsLateBoundedAudioForAzure = shouldRunPronunciation
            && !pronunciationAttempted
            && pronunciationSnapshot is null;
        var needsLateBoundedAudioForNative = supportsAudioNativeAttachment && capturedAudioBytes is null;
        if (!isTextRubric
            && !isSharedMasterAudio
            && !audioCapExceeded
            && storageService is not null
            && IsInternalR2ObjectKey(audioKey)
            && (needsLateBoundedAudioForAzure || needsLateBoundedAudioForNative))
        {
            var downloadedOnLatePath = false;
            if (capturedAudioBytes is null && (alreadyTranscribed || supportsAudioNativeAttachment))
            {
                var (lateBytes, lateExceededCap) = await TryDownloadBoundedAudioWithStatusAsync(
                    storageService,
                    audioKey!,
                    submission.Id,
                    jobToken,
                    cancellationToken);
                audioCapExceeded |= lateExceededCap;
                if (!lateExceededCap && lateBytes is { Length: > 0 })
                {
                    capturedAudioBytes = lateBytes;
                    downloadedOnLatePath = true;
                }
            }

            if (capturedAudioBytes is { Length: > 0 }
                && (alreadyTranscribed || downloadedOnLatePath)
                && !string.IsNullOrWhiteSpace(expectedHash))
            {
                var computedHex = Convert.ToHexString(SHA256.HashData(capturedAudioBytes));
                if (!string.Equals(computedHex, expectedHash.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    if (!alreadyTranscribed || string.IsNullOrWhiteSpace(transcriptWhisper))
                    {
                        var flagged = await FlagAudioIntegrityMismatchUnderTicketLockAsync(
                            context,
                            submission.TicketId,
                            submission.Id,
                            job.Id,
                            claimedAttemptCount,
                            enforceProcessingLease,
                            "Phát hiện sai lệch mã băm SHA-256 của tệp âm thanh trên Cloudflare R2 (nghi ngờ giả mạo bằng chứng).",
                            cancellationToken);
                        if (!flagged)
                        {
                            return;
                        }

                        throw new InvalidOperationException(
                            $"AUDIO_INTEGRITY_MISMATCH: Audio SHA-256 verification failed for submission {submission.Id} (objectKey={audioKey}).");
                    }

                    capturedAudioBytes = null;
                    transcriptTamperSuspected = true;
                    transcriptTamperReason = MergeSuspiciousReasons(
                        transcriptTamperReason,
                        "Phát hiện sai lệch mã băm SHA-256 khi tải lại tệp âm thanh từ Cloudflare R2 (bỏ đính kèm audio và yêu cầu Giảng viên hậu kiểm).");
                    _logger.LogWarning(
                        "Late R2 audio SHA-256 mismatch for already-transcribed submission {SubmissionId} (objectKey={AudioObjectKey}); skipping audio attachment/Azure PA and falling back to transcript-only grading with suspicious flag.",
                        submission.Id,
                        audioKey);
                }
                else
                {
                    audioVerifiedAt ??= DateTime.UtcNow;
                }
            }

            if (shouldRunPronunciation
                && !pronunciationAttempted
                && pronunciationSnapshot is null
                && !audioCapExceeded
                && capturedAudioBytes is { Length: > 0 })
            {
                pronunciationAttempted = true;
                using var lateAzureCts = CancellationTokenSource.CreateLinkedTokenSource(jobToken);
                lateAzureCts.CancelAfter(ComputeAzureAttemptBudget(azureSpeechOptions, wordTarget is not null));
                var lateAzureOutcome = await AssessPronunciationSafeAsync(
                    pronunciationService!,
                    capturedAudioBytes,
                    Path.GetFileName(audioKey!),
                    courseCode,
                    academicProgramCode,
                    slotQuestionArchetype,
                    wordTarget ?? submission.ExamQuestion?.SampleAnswer,
                    wordTarget is not null,
                    submission.Id,
                    lateAzureCts.Token);
                pronunciationSnapshot = lateAzureOutcome.Snapshot;
                if (IsOversizedPronunciationOutcome(lateAzureOutcome))
                {
                    audioCapExceeded = true;
                }
                else if (lateAzureOutcome.FailureKind == PronunciationAssessmentFailureKind.NoSpeech && pronunciationSnapshot is null)
                {
                    pronunciationExplicitNoSpeech = true;
                }
                else
                {
                    pronunciationServiceErrorReason = MergeSuspiciousReasons(
                        pronunciationServiceErrorReason,
                        BuildPronunciationServiceErrorReason(lateAzureOutcome));
                }
            }
        }

        var oversizedAudioMarkerReason = shouldRunPronunciation && audioCapExceeded
            ? $"{PronunciationAssessmentStatuses.OversizedAudioMarker} Tệp âm thanh vượt giới hạn 14MB cho phân tích phát âm Azure."
            : null;

        var answerTextForGrading = isTextRubric
            ? submission.WrittenAnswerText?.Trim()
            : transcriptWhisper;

        var recoveredFromAzureOnEmptyWhisper = false;
        if (string.IsNullOrWhiteSpace(answerTextForGrading) && !isTextRubric && pronunciationSnapshot is not null)
        {
            var azureRecoveredTranscript = ExtractRecoveredTranscriptFromPronunciation(pronunciationSnapshot);
            if (!string.IsNullOrWhiteSpace(azureRecoveredTranscript))
            {
                recoveredFromAzureOnEmptyWhisper = true;
                answerTextForGrading = azureRecoveredTranscript;
                // Confidence cũ thuộc về transcript Whisper rỗng; dùng độ chính xác Azure của các từ được phục hồi.
                sttConfidenceScore = ResolveRecoveredTranscriptConfidence(pronunciationSnapshot);
                if (string.IsNullOrWhiteSpace(transcriptWhisper))
                {
                    transcriptWhisper = azureRecoveredTranscript;
                }

                _logger.LogInformation(
                    "Whisper STT returned empty for submission {SubmissionId}; recovered transcript from Azure Pronunciation Assessment.",
                    submission.Id);
            }
        }

        // An individual word has no open-ended rubric. Keep the original audio for lecturer review
        // unless the Blueprint explicitly enables AutoApproveClearMatches and Azure confirms a clear match.
        if (wordTarget is not null && questionItem is not null && !string.IsNullOrWhiteSpace(audioKey))
        {
            var reading = WordReadingPolicy.Evaluate(
                wordTarget,
                questionItem.OrderIndex,
                answerTextForGrading,
                sttConfidenceScore,
                clozeGroupRule,
                pronunciationSnapshot);
            var (requiresReview, readingFeedback) = WordReadingPolicy.EvaluateAutoApproval(
                reading,
                clozeGroupRule,
                pronunciationSnapshot,
                pronunciationServiceErrorReason,
                wordTarget);
            if (recoveredFromAzureOnEmptyWhisper)
            {
                requiresReview = true;
                readingFeedback = reading.ContentScore == 10m
                    ? "Đọc đúng từ theo bản chữ phục hồi từ Azure Speech (Whisper STT trả rỗng ở lượt đọc ngắn). Giảng viên bắt buộc nghe bản thu để xác nhận điểm."
                    : $"{readingFeedback} (Bản chữ được phục hồi từ Azure Speech do Whisper STT trả rỗng — Giảng viên bắt buộc nghe kiểm tra bản thu.)";
            }
            if (transcriptTamperSuspected)
            {
                requiresReview = true;
            }

            await PersistGradedSubmissionUnderTicketLockAsync(
                context, submission.TicketId, submission.Ticket?.StudentId, submission.Id, job.Id,
                claimedAttemptCount, enforceProcessingLease, audioVerifiedAt, initialVoiceTranscript,
                transcriptWhisper, transcriptEditRatio, timestampsWhisper,
                score: reading.ContentScore,
                confidenceScore: sttConfidenceScore,
                feedback: readingFeedback,
                cotTrace: pronunciationExplicitNoSpeech ? PronunciationAssessmentStatuses.NoSpeechMarker : null,
                // Khi chưa đủ dữ liệu tự động, không tạo AiEvaluation nên đưa lý do vào SuspiciousReason để GV nhìn thấy trên Evidence Panel.
                isSuspicious: !reading.ContentScore.HasValue
                    || transcriptTamperSuspected
                    || !string.IsNullOrWhiteSpace(pronunciationServiceErrorReason),
                suspiciousReason: MergeSuspiciousReasons(
                    reading.ContentScore.HasValue ? null : readingFeedback,
                    transcriptTamperReason,
                    pronunciationServiceErrorReason,
                    oversizedAudioMarkerReason,
                    pronunciationExplicitNoSpeech
                        ? PronunciationAssessmentStatuses.NoSpeechMarker
                        : null),
                detailSpecs: [],
                nowUtc: DateTime.UtcNow,
                pronunciationSnapshot: pronunciationSnapshot,
                cancellationToken: cancellationToken,
                requiresPronunciationReview: requiresReview);
            return;
        }

        var audioNativeGradingService = gradingService as IAudioNativeGradingService
            ?? scope.ServiceProvider.GetService<IAudioNativeGradingService>();

        var canFallbackToAudioNativeOnEmptyStt = string.IsNullOrWhiteSpace(answerTextForGrading)
            && !isTextRubric
            && audioNativeGradingService is not null
            && (string.Equals(slotGradingMode, SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase)
                || string.Equals(slotGradingMode, SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase))
            && !isSharedMasterAudio
            && !audioCapExceeded
            && (capturedAudioBytes is { Length: > 0 }
                || (storageService is not null && IsInternalR2ObjectKey(audioKey)));

        if (string.IsNullOrWhiteSpace(answerTextForGrading) && !canFallbackToAudioNativeOnEmptyStt)
        {
            string? emptyRoleplaySuspiciousReason = null;
            if (isAiRoleplaySkippedSystemError)
            {
                var (emptySpokenTurns, expectedTurns) = await ComputeRoleplayTurnCountsAsync(
                    context,
                    submission,
                    isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
                    initialVoiceTranscript,
                    maxFollowUpQuestions,
                    cancellationToken,
                    currentTurnVerifiedNoSpeech: true);
                if (emptySpokenTurns == 0)
                {
                    await PersistAiRoleplayZeroTurnsFailureUnderTicketLockAsync(
                        context,
                        submission.TicketId,
                        submission.Id,
                        job.Id,
                        claimedAttemptCount,
                        enforceProcessingLease,
                        expectedTurns,
                        DateTime.UtcNow,
                        cancellationToken);
                    return;
                }

                emptyRoleplaySuspiciousReason = BuildAiRoleplayPartialConversationSuspiciousReason(emptySpokenTurns, expectedTurns);
            }

            var emptyNow = DateTime.UtcNow;
            var emptyDetailSpecs = orderedCriteria
                .Select(criterion => (
                    criterion.Id,
                    Score: 0m,
                    Comment: $"Sinh viên không trả lời câu hỏi này (0.00/{criterion.MaxScore:0.00} cho tiêu chí '{criterion.CriterionName}')."))
                .ToList();

            var emptyCotTrace = isTextRubric
                ? "[NON_ANSWER_GUARD]: Bài viết tự luận trống (WrittenAnswerText rỗng) -> Chấm 0.0 điểm để bảo toàn mẫu số trung bình của toàn bộ đề thi."
                : "[NON_ANSWER_GUARD]: Bản nộp câu hỏi trống (TranscriptWhisper rỗng) -> Chấm 0.0 điểm để bảo toàn mẫu số trung bình của toàn bộ đề thi.";

            await PersistGradedSubmissionUnderTicketLockAsync(
                context,
                ticketId: submission.TicketId,
                studentId: submission.Ticket?.StudentId,
                submissionId: submission.Id,
                jobId: job.Id,
                claimedAttemptCount: claimedAttemptCount,
                enforceProcessingLease: enforceProcessingLease,
                audioVerifiedAt: audioVerifiedAt,
                initialVoiceTranscript: initialVoiceTranscript,
                transcriptWhisper: isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
                transcriptEditRatio: transcriptEditRatio,
                timestampsWhisper: timestampsWhisper,
                score: 0m,
                confidenceScore: 1.00m,
                feedback: "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm).",
                cotTrace: emptyCotTrace,
                isSuspicious: true,
                suspiciousReason: MergeSuspiciousReasons(
                    emptyRoleplaySuspiciousReason,
                    pronunciationServiceErrorReason,
                    oversizedAudioMarkerReason,
                    "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm)."),
                detailSpecs: emptyDetailSpecs,
                nowUtc: emptyNow,
                pronunciationSnapshot: pronunciationSnapshot,
                cancellationToken: cancellationToken);
            return;
        }

        var canGrade = await TryAdvanceSubmissionStageUnderTicketLockAsync(
            context,
            submission.TicketId,
            submission.Id,
            job.Id,
            claimedAttemptCount,
            enforceProcessingLease,
            targetStage: "transcribed",
            nowUtc: DateTime.UtcNow,
            audioVerifiedAt: audioVerifiedAt,
            initialVoiceTranscript: initialVoiceTranscript,
            transcriptWhisper: isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
            transcriptEditRatio: transcriptEditRatio,
            timestampsWhisper: timestampsWhisper,
            pronunciationSnapshot: pronunciationSnapshot,
            cancellationToken: cancellationToken);
        if (!canGrade)
        {
            return;
        }

        if (pronunciationSnapshot is null && shouldRunPronunciation && !isSharedMasterAudio)
        {
            var existingPronunciation = await context.PronunciationAssessments
                .AsNoTracking()
                .FirstOrDefaultAsync(item => item.ExamSubmissionId == submission.Id, jobToken);
            if (existingPronunciation is not null)
            {
                pronunciationSnapshot = ToPronunciationSnapshot(existingPronunciation);
            }
        }

        string? originalAnswerTranscript = null;
        var previousFollowUpPrompts = new List<string>();
        if (submission.IsFollowUp)
        {
            var priorTurns = await context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(item => item.TicketId == submission.TicketId
                    && item.ExamQuestionId == submission.ExamQuestionId
                    && item.QuestionItemId == submission.QuestionItemId
                    && item.FollowUpIndex < submission.FollowUpIndex)
                .OrderBy(item => item.FollowUpIndex)
                .Select(item => new
                {
                    item.IsFollowUp,
                    item.FollowUpIndex,
                    item.TranscriptWhisper,
                    item.WrittenAnswerText,
                    item.FollowUpPrompt
                })
                .ToListAsync(cancellationToken);

            var mainPriorTurn = priorTurns
                .FirstOrDefault(item => !item.IsFollowUp || item.FollowUpIndex == 0);
            originalAnswerTranscript = !string.IsNullOrWhiteSpace(mainPriorTurn?.TranscriptWhisper)
                ? mainPriorTurn.TranscriptWhisper
                : mainPriorTurn?.WrittenAnswerText;

            previousFollowUpPrompts = priorTurns
                .Where(item => item.IsFollowUp && !string.IsNullOrWhiteSpace(item.FollowUpPrompt))
                .Select(item => item.FollowUpPrompt!.Trim())
                .ToList();
        }

        string? studentAudioBase64 = null;
        string? studentAudioMimeType = null;
        if (supportsAudioNativeAttachment
            && !isSharedMasterAudio
            && !audioCapExceeded
            && IsInternalR2ObjectKey(audioKey)
            && capturedAudioBytes is { Length: > 0 })
        {
            studentAudioBase64 = Convert.ToBase64String(capturedAudioBytes);
            studentAudioMimeType = ResolveAudioMimeTypeFromObjectKey(audioKey!);
        }

        if (string.IsNullOrWhiteSpace(answerTextForGrading) && !isTextRubric && pronunciationSnapshot is not null)
        {
            var lateAzureRecovered = ExtractRecoveredTranscriptFromPronunciation(pronunciationSnapshot);
            if (!string.IsNullOrWhiteSpace(lateAzureRecovered))
            {
                answerTextForGrading = lateAzureRecovered;
                if (string.IsNullOrWhiteSpace(transcriptWhisper))
                {
                    transcriptWhisper = lateAzureRecovered;
                }
            }
        }

        if (string.IsNullOrWhiteSpace(answerTextForGrading)
            && (string.IsNullOrWhiteSpace(studentAudioBase64) || string.IsNullOrWhiteSpace(studentAudioMimeType)))
        {
            string? fallbackRoleplaySuspiciousReason = null;
            if (isAiRoleplaySkippedSystemError)
            {
                var (fallbackSpokenTurns, expectedTurns) = await ComputeRoleplayTurnCountsAsync(
                    context,
                    submission,
                    isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
                    initialVoiceTranscript,
                    maxFollowUpQuestions,
                    cancellationToken,
                    currentTurnVerifiedNoSpeech: true);
                if (fallbackSpokenTurns == 0)
                {
                    await PersistAiRoleplayZeroTurnsFailureUnderTicketLockAsync(
                        context,
                        submission.TicketId,
                        submission.Id,
                        job.Id,
                        claimedAttemptCount,
                        enforceProcessingLease,
                        expectedTurns,
                        DateTime.UtcNow,
                        cancellationToken);
                    return;
                }

                fallbackRoleplaySuspiciousReason = BuildAiRoleplayPartialConversationSuspiciousReason(fallbackSpokenTurns, expectedTurns);
            }

            var emptyFallbackNow = DateTime.UtcNow;
            var emptyFallbackDetailSpecs = orderedCriteria
                .Select(criterion => (
                    criterion.Id,
                    Score: 0m,
                    Comment: $"Sinh viên không trả lời câu hỏi này (0.00/{criterion.MaxScore:0.00} cho tiêu chí '{criterion.CriterionName}')."))
                .ToList();

            await PersistGradedSubmissionUnderTicketLockAsync(
                context,
                ticketId: submission.TicketId,
                studentId: submission.Ticket?.StudentId,
                submissionId: submission.Id,
                jobId: job.Id,
                claimedAttemptCount: claimedAttemptCount,
                enforceProcessingLease: enforceProcessingLease,
                audioVerifiedAt: audioVerifiedAt,
                initialVoiceTranscript: initialVoiceTranscript,
                transcriptWhisper: isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
                transcriptEditRatio: transcriptEditRatio,
                timestampsWhisper: timestampsWhisper,
                score: 0m,
                confidenceScore: 1.00m,
                feedback: "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm).",
                cotTrace: "[NON_ANSWER_GUARD]: Bản nộp câu hỏi trống (Whisper STT rỗng và không đính kèm được tệp âm thanh gốc) -> Chấm 0.0 điểm.",
                isSuspicious: true,
                suspiciousReason: MergeSuspiciousReasons(
                    fallbackRoleplaySuspiciousReason,
                    transcriptTamperReason,
                    pronunciationServiceErrorReason,
                    oversizedAudioMarkerReason,
                    "Sinh viên bỏ trống không trả lời câu hỏi này (0.0/10.0 điểm)."),
                detailSpecs: emptyFallbackDetailSpecs,
                nowUtc: emptyFallbackNow,
                pronunciationSnapshot: pronunciationSnapshot,
                cancellationToken: cancellationToken);
            return;
        }

        string? crossBlockSourceText = null;
        string? crossBlockSourcePrompt = null;
        if (contextSourceSlotId.HasValue
            && examSetId.HasValue
            && (string.Equals(slotGradingMode, SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase)
                || string.Equals(slotQuestionArchetype, QuestionArchetype.OralReproduction, StringComparison.OrdinalIgnoreCase)))
        {
            (crossBlockSourceText, crossBlockSourcePrompt) = await ResolveCrossBlockSourceContextAsync(
                context,
                submission.TicketId,
                examSetId.Value,
                contextSourceSlotId.Value,
                jobToken);
        }

        var (questionContentForAi, sampleAnswerForAi) = ComposeQuestionContextForGrading(
            submission.ExamQuestion!,
            questionItem,
            wordTarget);

        var orderedBlueprintCriteria = effectiveBlueprintRubric?.Criteria?
            .OrderBy(c => c.OrderIndex)
            .ToList() ?? [];

        var blueprintBandByCriterionName = orderedBlueprintCriteria
            .Where(c => !string.IsNullOrWhiteSpace(c.CriterionName) && !string.IsNullOrWhiteSpace(c.BandDescriptorsJson))
            .GroupBy(c => c.CriterionName.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First().BandDescriptorsJson, StringComparer.OrdinalIgnoreCase);

        var blueprintBandByOrderIndex = orderedBlueprintCriteria
            .Where(c => !string.IsNullOrWhiteSpace(c.BandDescriptorsJson))
            .GroupBy(c => c.OrderIndex)
            .ToDictionary(g => g.Key, g => g.First().BandDescriptorsJson);

        string? ResolveCriterionBandDescriptors(RubricCriterion criterion, int index)
        {
            if (!string.IsNullOrWhiteSpace(criterion.BandDescriptorsJson))
            {
                return criterion.BandDescriptorsJson;
            }

            if (!string.IsNullOrWhiteSpace(criterion.CriterionName))
            {
                var trimmedName = criterion.CriterionName.Trim();
                if (blueprintBandByCriterionName.TryGetValue(trimmedName, out var byName))
                {
                    return byName;
                }

                var alias = trimmedName.Contains("lexical", StringComparison.OrdinalIgnoreCase)
                        || trimmedName.Contains("vocabulary", StringComparison.OrdinalIgnoreCase)
                    ? "Range"
                    : trimmedName.Contains("grammatical", StringComparison.OrdinalIgnoreCase)
                        || trimmedName.Contains("grammar", StringComparison.OrdinalIgnoreCase)
                    ? "Accuracy"
                    : trimmedName.Contains("fluency", StringComparison.OrdinalIgnoreCase)
                    ? "Fluency"
                    : trimmedName.Contains("coherence", StringComparison.OrdinalIgnoreCase)
                        || trimmedName.Contains("task achievement", StringComparison.OrdinalIgnoreCase)
                    ? "Coherence"
                    : trimmedName.Contains("interaction", StringComparison.OrdinalIgnoreCase)
                    ? "Interaction"
                    : null;
                if (alias is not null && blueprintBandByCriterionName.TryGetValue(alias, out var byAlias))
                {
                    return byAlias;
                }
            }

            if (orderedBlueprintCriteria.Count == orderedCriteria.Count)
            {
                if (blueprintBandByOrderIndex.TryGetValue(criterion.OrderIndex, out var byOrder))
                {
                    return byOrder;
                }

                if (index >= 0
                    && index < orderedBlueprintCriteria.Count
                    && !string.IsNullOrWhiteSpace(orderedBlueprintCriteria[index].BandDescriptorsJson))
                {
                    return orderedBlueprintCriteria[index].BandDescriptorsJson;
                }
            }

            return null;
        }

        var request = new AiGradingRequest
        {
            QuestionContent = KioskQuestionPresentation.WithRoleplayContext(
                questionContentForAi, slotQuestionArchetype, submission.ExamQuestion!.AuthoringConfigJson),
            SampleAnswer = sampleAnswerForAi,
            CourseCode = submission.ExamQuestion!.Course?.Code,
            AcademicProgramCode = submission.ExamQuestion!.Course?.AcademicProgram?.Code,
            Transcript = answerTextForGrading ?? string.Empty,
            QuestionImageUrl = submission.ExamQuestion.ImageUrl,
            QuestionImageDescription = submission.ExamQuestion.ImageDescription,
            IsFollowUp = submission.IsFollowUp,
            FollowUpPrompt = submission.IsFollowUp ? submission.FollowUpPrompt : null,
            FollowUpIndex = submission.FollowUpIndex,
            OriginalAnswerTranscript = originalAnswerTranscript,
            PreviousFollowUpPrompts = previousFollowUpPrompts,
            ThrowOnTransientFailure = true,
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            EnableCrossFamilyCouncil = true,
            SttConfidenceScore = sttConfidenceScore,
            TranscriptEditRatio = transcriptEditRatio,
            GradingMode = slotGradingMode,
            QuestionArchetype = slotQuestionArchetype,
            CrossBlockSourceText = crossBlockSourceText,
            CrossBlockSourcePrompt = crossBlockSourcePrompt,
            SlotScoringRuleNotes = effectiveScoringRuleNotes,
            ClozeMissingEndingScorePercent = clozeGroupRule?.MissingEndingScorePercent,
            ClozeFullCreditAccuracyThreshold = clozeGroupRule?.FullCreditAccuracyThreshold,
            PronunciationAssessment = pronunciationSnapshot,
            Criteria = orderedCriteria.Select((item, index) => new AiGradingCriterion
            {
                Id = item.Id.ToString(),
                Name = item.CriterionName,
                Description = item.Description ?? string.Empty,
                MaxScore = item.MaxScore,
                Weight = item.Weight,
                BandDescriptorsJson = ResolveCriterionBandDescriptors(item, index)
            }).ToList()
        };

        var hasAudioNativePayload = !string.IsNullOrWhiteSpace(studentAudioBase64)
            && !string.IsNullOrWhiteSpace(studentAudioMimeType);

        AiGradingResult result;
        try
        {
            result = hasAudioNativePayload && audioNativeGradingService is not null
                ? await GradeAudioNativeWithTransientRetryAsync(
                    audioNativeGradingService,
                    request,
                    studentAudioBase64!,
                    studentAudioMimeType!,
                    jobToken)
                : await GradeWithTransientRetryAsync(gradingService, request, jobToken);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && jobBudgetCts.IsCancellationRequested)
        {
            throw new TimeoutException($"Official grading job {task.JobId} exceeded its {MaxJobExecutionBudget.TotalSeconds:0}s execution budget during AI grading.");
        }
        var rawDetails = result.Details ?? [];
        var clampedOverallScore = Math.Clamp(Math.Round(result.Score, 2, MidpointRounding.AwayFromZero), 0m, 10m);
        var details = BuildDetails(orderedCriteria, rawDetails, clampedOverallScore);
        var totalCriteriaMax = orderedCriteria.Sum(c => Math.Max(0m, c.MaxScore));
        var score = details.Count > 0 && !(totalCriteriaMax > 0m && totalCriteriaMax < 10.0m)
            ? Math.Clamp(Math.Round(details.Sum(item => item.Score), 2, MidpointRounding.AwayFromZero), 0m, 10m)
            : clampedOverallScore;
        string? roleplayOutageSuspiciousReason = null;
        if (isAiRoleplaySkippedSystemError)
        {
            var currentTurnVerifiedNoSpeech = !isTextRubric
                && string.IsNullOrWhiteSpace(answerTextForGrading)
                && score <= 0m;
            var (spokenTurns, expectedTurns) = await ComputeRoleplayTurnCountsAsync(
                context,
                submission,
                isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
                initialVoiceTranscript,
                maxFollowUpQuestions,
                cancellationToken,
                currentTurnVerifiedNoSpeech: currentTurnVerifiedNoSpeech);
            if (spokenTurns == 0)
            {
                await PersistAiRoleplayZeroTurnsFailureUnderTicketLockAsync(
                    context,
                    submission.TicketId,
                    submission.Id,
                    job.Id,
                    claimedAttemptCount,
                    enforceProcessingLease,
                    expectedTurns,
                    DateTime.UtcNow,
                    cancellationToken);
                return;
            }

            roleplayOutageSuspiciousReason = BuildAiRoleplayPartialConversationSuspiciousReason(spokenTurns, expectedTurns);
        }

        var isSystemFallback = result.CotTrace?.StartsWith("[SYSTEM_FALLBACK]", StringComparison.OrdinalIgnoreCase) == true;
        var suspicious = result.IsSuspicious
            || isAiRoleplaySkippedSystemError
            || isSystemFallback
            || transcriptTamperSuspected
            || !string.IsNullOrWhiteSpace(pronunciationServiceErrorReason)
            || result.ConfidenceScore < SuspiciousConfidenceThreshold;
        var now = DateTime.UtcNow;

        string? suspiciousReason = oversizedAudioMarkerReason;
        if (suspicious)
        {
            suspiciousReason = MergeSuspiciousReasons(
                roleplayOutageSuspiciousReason,
                transcriptTamperReason,
                pronunciationServiceErrorReason,
                oversizedAudioMarkerReason,
                result.SuspiciousReason,
                isSystemFallback ? "Bài thi được chấm bằng cơ chế dự phòng [SYSTEM_FALLBACK], bắt buộc Giảng viên hậu kiểm." : null);

            if (string.IsNullOrWhiteSpace(suspiciousReason))
            {
                suspiciousReason = $"AI confidence {result.ConfidenceScore:0.00} is below {SuspiciousConfidenceThreshold:0.00}.";
            }
        }
        var detailSpecs = details
            .Select(item => (item.CriterionId, item.Score, item.Comment ?? string.Empty))
            .ToList();

        await PersistGradedSubmissionUnderTicketLockAsync(
            context,
            ticketId: submission.TicketId,
            studentId: submission.Ticket?.StudentId,
            submissionId: submission.Id,
            jobId: job.Id,
            claimedAttemptCount: claimedAttemptCount,
            enforceProcessingLease: enforceProcessingLease,
            audioVerifiedAt: audioVerifiedAt,
            initialVoiceTranscript: initialVoiceTranscript,
            transcriptWhisper: isTextRubric ? submission.TranscriptWhisper : transcriptWhisper,
            transcriptEditRatio: transcriptEditRatio,
            timestampsWhisper: timestampsWhisper,
            score: score,
            confidenceScore: result.ConfidenceScore,
            feedback: result.Feedback,
            cotTrace: pronunciationExplicitNoSpeech
                ? (string.IsNullOrWhiteSpace(result.CotTrace)
                    ? PronunciationAssessmentStatuses.NoSpeechMarker
                    : $"{result.CotTrace}\n{PronunciationAssessmentStatuses.NoSpeechMarker}")
                : result.CotTrace,
            isSuspicious: suspicious,
            suspiciousReason: suspiciousReason,
            detailSpecs: detailSpecs,
            nowUtc: now,
            followUpPrompt: result.FollowUpPrompt,
            pronunciationSnapshot: pronunciationSnapshot,
            cancellationToken: cancellationToken);
    }

    internal static (string QuestionContent, string SampleAnswer) ComposeQuestionContextForGrading(
        ExamQuestion examQuestion,
        ExamQuestionItem? questionItem,
        string? wordTarget)
    {
        if (wordTarget is not null)
        {
            return ($"Đọc một từ duy nhất: {wordTarget}. Chỉ chấm từ này, không yêu cầu đọc cả đoạn.",
                wordTarget);
        }

        var baseContent = examQuestion.Content ?? string.Empty;
        var baseSample = examQuestion.SampleAnswer ?? string.Empty;

        if (questionItem is null)
        {
            return (baseContent, baseSample);
        }

        var composedContent =
            $"[NGỮ LIỆU CÂU HỎI GỐC]\n{baseContent}\n\n" +
            $"[CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.PromptText}";

        var sampleSegments = new List<string>();
        if (!string.IsNullOrWhiteSpace(questionItem.ExpectedAnswer))
        {
            sampleSegments.Add($"[ĐÁP ÁN CHUẨN CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ExpectedAnswer.Trim()}");
        }

        if (!string.IsNullOrWhiteSpace(questionItem.ScoringNotes))
        {
            sampleSegments.Add($"[HƯỚNG DẪN CHẤM BỔ SUNG CÂU HỎI CON #{questionItem.OrderIndex}]\n{questionItem.ScoringNotes.Trim()}");
        }

        if (!string.IsNullOrWhiteSpace(baseSample))
        {
            sampleSegments.Add($"[ĐÁP ÁN THAM KHẢO NGỮ LIỆU GỐC]\n{baseSample.Trim()}");
        }

        return (composedContent, string.Join("\n\n", sampleSegments));
    }

    private static bool IsSubmissionTerminal(string? gradingStatus) =>
        string.Equals(gradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
        || string.Equals(gradingStatus, "audited", StringComparison.OrdinalIgnoreCase);

    private static int GetStageRank(string? gradingStatus) =>
        gradingStatus?.Trim().ToLowerInvariant() switch
        {
            "transcribing" => 1,
            "transcribed" => 2,
            "ai_graded" => 3,
            "audited" => 4,
            _ => 0
        };

    private static bool HasLostJobLease(
        GradingJob? trackedJob,
        int claimedAttemptCount,
        bool enforceProcessingLease)
    {
        if (trackedJob is null)
        {
            return true;
        }

        if (string.Equals(trackedJob.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (enforceProcessingLease &&
            (trackedJob.AttemptCount != claimedAttemptCount ||
             !string.Equals(trackedJob.Status, "processing", StringComparison.OrdinalIgnoreCase)))
        {
            return true;
        }

        return false;
    }

    private static Task<bool> IsTicketSealedForGradingAsync(
        OralExamDbContext context,
        Guid ticketId,
        CancellationToken cancellationToken) =>
        context.StudentExamTickets
            .AsNoTracking()
            .AnyAsync(
                ticket => ticket.Id == ticketId
                    && (ticket.IsLocked || ticket.Status == ExamTicketStatus.Published),
                cancellationToken);

    private static async Task<bool> TryAdvanceSubmissionStageUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        string targetStage,
        DateTime nowUtc,
        DateTime? audioVerifiedAt,
        string? initialVoiceTranscript,
        string? transcriptWhisper,
        decimal? transcriptEditRatio,
        string? timestampsWhisper,
        PronunciationAssessmentSnapshot? pronunciationSnapshot = null,
        CancellationToken cancellationToken = default)
    {
        return await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return false;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return false;
                }

                var trackedSubmission = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(item => item.Id == submissionId, ct);
                if (trackedSubmission is null)
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return false;
                }

                if (string.Equals(trackedSubmission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }

                var isAlreadyAudited = string.Equals(
                    trackedSubmission.GradingStatus,
                    "audited",
                    StringComparison.OrdinalIgnoreCase);

                var alreadyEvaluated = await context.AiEvaluations
                    .AsNoTracking()
                    .AnyAsync(item => item.ExamSubmissionId == submissionId, ct);

                if (alreadyEvaluated || trackedSubmission.AiScore.HasValue || IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    if (!isAlreadyAudited
                        && (alreadyEvaluated || trackedSubmission.AiScore.HasValue)
                        && !IsSubmissionTerminal(trackedSubmission.GradingStatus))
                    {
                        trackedSubmission.GradingStatus = "ai_graded";
                    }

                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                    }

                    await PromoteTicketIfAllSubmissionsTerminalAsync(context, ticketId, submissionId, ct);
                    await SyncLecturerAuditAfterSubmissionGradingAsync(
                        context,
                        ticketId,
                        trackedSubmission,
                        isAlreadyAudited,
                        ct);
                    await context.SaveChangesAsync(ct);
                    return false;
                }

                var currentRank = GetStageRank(trackedSubmission.GradingStatus);
                var targetRank = GetStageRank(targetStage);
                var isExclusiveActiveStage =
                    string.Equals(targetStage, "transcribing", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(targetStage, "grading", StringComparison.OrdinalIgnoreCase);

                if (currentRank > targetRank)
                {
                    // Tuyệt đối không kéo lùi stage (vd: transcribed -> transcribing).
                    return false;
                }

                if (isExclusiveActiveStage && currentRank >= targetRank)
                {
                    // Không cho 2 worker đồng thời cùng đi vào giai đoạn "transcribing"/"grading".
                    // Chỉ cho phép worker recovery giữ lease mới hơn (AttemptCount > 1 và GradingStartedAt cũ hơn mốc claim hiện tại) tiếp quản sau khi worker trước sự cố.
                    var canReclaimStaleActiveStage = enforceProcessingLease
                        && claimedAttemptCount > 1
                        && trackedJob is not null
                        && (!trackedSubmission.GradingStartedAt.HasValue
                            || trackedSubmission.GradingStartedAt.Value < trackedJob.UpdatedAt);
                    if (!canReclaimStaleActiveStage)
                    {
                        return false;
                    }

                    trackedSubmission.GradingStartedAt = nowUtc >= trackedJob!.UpdatedAt
                        ? nowUtc
                        : trackedJob.UpdatedAt;
                }
                else
                {
                    if (currentRank < targetRank)
                    {
                        trackedSubmission.GradingStatus = targetStage;
                    }
                    trackedSubmission.GradingStartedAt ??= nowUtc;
                }

                if (audioVerifiedAt.HasValue)
                {
                    trackedSubmission.AudioVerifiedAt ??= audioVerifiedAt;
                }

                if (!string.IsNullOrWhiteSpace(initialVoiceTranscript))
                {
                    trackedSubmission.InitialVoiceTranscript = initialVoiceTranscript;
                }

                if (transcriptWhisper is not null)
                {
                    trackedSubmission.TranscriptWhisper = transcriptWhisper;
                }

                if (transcriptEditRatio.HasValue)
                {
                    trackedSubmission.TranscriptEditRatio = transcriptEditRatio;
                }

                if (!string.IsNullOrWhiteSpace(timestampsWhisper))
                {
                    trackedSubmission.TimestampsWhisper = timestampsWhisper;
                }

                if (pronunciationSnapshot is not null)
                {
                    await UpsertPronunciationAssessmentAsync(context, submissionId, pronunciationSnapshot, ct);
                }

                // Gia hạn lease khi chuyển pha (ví dụ STT -> LLM) để tránh Dispatcher claim trùng trong lúc gọi LLM chậm.
                if (trackedJob is not null && string.Equals(trackedJob.Status, "processing", StringComparison.OrdinalIgnoreCase))
                {
                    trackedJob.LockedUntil = nowUtc.Add(OfficialExamGradingDispatcher.LeaseDuration);
                    trackedJob.UpdatedAt = nowUtc;
                }

                await context.SaveChangesAsync(ct);
                return true;
            },
            cancellationToken);
    }

    private static async Task<bool> FlagAudioIntegrityMismatchUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        string reason,
        CancellationToken cancellationToken)
    {
        return await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return false;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, DateTime.UtcNow);
                        await context.SaveChangesAsync(ct);
                    }

                    return false;
                }

                var trackedSubmission = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(item => item.Id == submissionId, ct);
                if (trackedSubmission is null || IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    return false;
                }

                trackedSubmission.IsSuspicious = true;
                trackedSubmission.SuspiciousReason = reason;
                await context.SaveChangesAsync(ct);
                return true;
            },
            cancellationToken);
    }

    private static async Task PromoteTicketIfAllSubmissionsTerminalAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid completedSubmissionId,
        CancellationToken cancellationToken)
    {
        var hasOtherIncompleteSubmissions = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .AnyAsync(item =>
                item.TicketId == ticketId
                && item.Id != completedSubmissionId
                && (!item.IsFollowUp || item.RoleplayResponseMode == null)
                && item.GradingStatus != "draft"
                && item.GradingStatus != "ai_graded"
                && item.GradingStatus != "audited",
                cancellationToken);

        if (!hasOtherIncompleteSubmissions)
        {
            var ticket = await context.StudentExamTickets
                .FirstOrDefaultAsync(item => item.Id == ticketId, cancellationToken);
            if (ticket is not null &&
                string.Equals(ticket.Status, ExamTicketStatus.Submitted, StringComparison.OrdinalIgnoreCase))
            {
                ticket.Status = ExamTicketStatus.AiGraded;
            }
        }
    }

    private static async Task PersistGradedSubmissionUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid? studentId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        DateTime? audioVerifiedAt,
        string? initialVoiceTranscript,
        string? transcriptWhisper,
        decimal? transcriptEditRatio,
        string? timestampsWhisper,
        decimal? score,
        decimal? confidenceScore,
        string? feedback,
        string? cotTrace,
        bool isSuspicious,
        string? suspiciousReason,
        IReadOnlyList<(Guid CriterionId, decimal Score, string Comment)> detailSpecs,
        DateTime nowUtc,
        string? followUpPrompt = null,
        PronunciationAssessmentSnapshot? pronunciationSnapshot = null,
        CancellationToken cancellationToken = default,
        bool requiresPronunciationReview = false,
        bool skippedAnswer = false,
        IReadOnlyList<ExamQuestionSubmission>? roleplayTurns = null)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return true;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                var trackedSubmission = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(item => item.Id == submissionId, ct);
                if (trackedSubmission is null)
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                if (string.Equals(trackedSubmission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                var isAlreadyAudited = string.Equals(
                    trackedSubmission.GradingStatus,
                    "audited",
                    StringComparison.OrdinalIgnoreCase);

                var alreadyEvaluated = await context.AiEvaluations
                    .AsNoTracking()
                    .AnyAsync(item => item.ExamSubmissionId == submissionId, ct);

                if (!isAlreadyAudited
                    && !alreadyEvaluated
                    && !trackedSubmission.AiScore.HasValue
                    && !IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    if (roleplayTurns is not null &&
                        !await ApplyRoleplayEvidenceAsync(context, trackedSubmission, roleplayTurns, ct))
                    {
                        DeferConversation(trackedJob!, nowUtc);
                        await context.SaveChangesAsync(ct);
                        return true;
                    }

                    if (audioVerifiedAt.HasValue)
                    {
                        trackedSubmission.AudioVerifiedAt ??= audioVerifiedAt;
                    }

                    if (!string.IsNullOrWhiteSpace(initialVoiceTranscript))
                    {
                        trackedSubmission.InitialVoiceTranscript = initialVoiceTranscript;
                    }

                    if (transcriptWhisper is not null)
                    {
                        trackedSubmission.TranscriptWhisper = transcriptWhisper;
                    }

                    if (transcriptEditRatio.HasValue)
                    {
                        trackedSubmission.TranscriptEditRatio = transcriptEditRatio;
                    }

                    if (!string.IsNullOrWhiteSpace(timestampsWhisper))
                    {
                        trackedSubmission.TimestampsWhisper = timestampsWhisper;
                    }

                    trackedSubmission.RequiresPronunciationReview = requiresPronunciationReview;
                    if (skippedAnswer)
                    {
                        trackedSubmission.RecordingCount = 0;
                    }
                    else if (score.HasValue)
                    {
                        context.AiEvaluations.Add(new AiEvaluation
                        {
                            AnswerType = "exam",
                            StudentId = studentId,
                            ExamSubmissionId = submissionId,
                            TotalScore = score.Value,
                            ConfidenceScore = confidenceScore,
                            Feedback = feedback,
                            CotTrace = cotTrace,
                            FollowUpPrompt = string.IsNullOrWhiteSpace(followUpPrompt) ? null : followUpPrompt.Trim(),
                            EvaluatedAt = nowUtc,
                            Details = detailSpecs.Select(spec => new AiEvaluationDetail
                            {
                                CriterionId = spec.CriterionId,
                                Score = spec.Score,
                                Comment = spec.Comment
                            }).ToList()
                        });
                    }

                    trackedSubmission.AiScore = score;
                    trackedSubmission.GradingStatus = "ai_graded";
                    trackedSubmission.IsSuspicious = trackedSubmission.IsSuspicious || isSuspicious;
                    trackedSubmission.SuspiciousReason = MergeSuspiciousReasons(
                        trackedSubmission.SuspiciousReason,
                        suspiciousReason);
                }
                else if (!isAlreadyAudited
                    && (alreadyEvaluated || trackedSubmission.AiScore.HasValue)
                    && !IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    trackedSubmission.GradingStatus = "ai_graded";
                }

                if (!isAlreadyAudited && pronunciationSnapshot is not null)
                {
                    await UpsertPronunciationAssessmentAsync(context, submissionId, pronunciationSnapshot, ct);
                }

                if (trackedJob is not null)
                {
                    CompleteJob(trackedJob, nowUtc);
                }

                await PromoteTicketIfAllSubmissionsTerminalAsync(context, ticketId, submissionId, ct);
                await SyncLecturerAuditAfterSubmissionGradingAsync(
                    context,
                    ticketId,
                    trackedSubmission,
                    isAlreadyAudited,
                    ct);
                await context.SaveChangesAsync(ct);
                return true;
            },
            cancellationToken);
    }

    private static async Task PromoteCompletedSubmissionUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return true;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                var trackedSubmission = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(item => item.Id == submissionId, ct);
                var isAlreadyAudited = trackedSubmission is not null
                    && string.Equals(trackedSubmission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase);

                if (trackedSubmission is not null
                    && !isAlreadyAudited
                    && !IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    var alreadyEvaluated = await context.AiEvaluations
                        .AsNoTracking()
                        .AnyAsync(item => item.ExamSubmissionId == submissionId, ct);
                    if (alreadyEvaluated || trackedSubmission.AiScore.HasValue)
                    {
                        trackedSubmission.GradingStatus = "ai_graded";
                    }
                }

                if (trackedJob is not null)
                {
                    CompleteJob(trackedJob, nowUtc);
                }

                await PromoteTicketIfAllSubmissionsTerminalAsync(context, ticketId, submissionId, ct);
                if (trackedSubmission is not null)
                {
                    await SyncLecturerAuditAfterSubmissionGradingAsync(
                        context,
                        ticketId,
                        trackedSubmission,
                        isAlreadyAudited,
                        ct);
                }
                await context.SaveChangesAsync(ct);
                return true;
            },
            cancellationToken);
    }

    private static async Task SyncLecturerAuditAfterSubmissionGradingAsync(
        OralExamDbContext context,
        Guid ticketId,
        ExamQuestionSubmission trackedSubmission,
        bool wasSubmissionManuallyAuditedBeforePersist,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .FirstOrDefaultAsync(t => t.Id == ticketId, cancellationToken);

        if (ticket is null
            || ticket.LecturerAudit is not { } audit
            || ticket.IsLocked
            || audit.IsLocked
            || ticket.GradesPublishedAt.HasValue
            || string.Equals(ticket.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase)
            || IsAbsentOrSuspendedAudit(audit))
        {
            return;
        }

        var activeSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?.ToList();

        var weightedAi = OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(
            activeSubmissions,
            examSetQuestions,
            treatEmptyAsZero: true) ?? 0.00m;

        var weightedFinal = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
            activeSubmissions,
            examSetQuestions,
            treatEmptyAsZero: true) ?? 0.00m;

        var previousOriginalAiScore = audit.OriginalAiScore;
        audit.OriginalAiScore = weightedAi;

        var isSubmissionManuallyOverridden = wasSubmissionManuallyAuditedBeforePersist
            || string.Equals(trackedSubmission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase)
            || trackedSubmission.FinalScore.HasValue;

        if (!isSubmissionManuallyOverridden)
        {
            var hasPerQuestionOverrides = activeSubmissions.Any(s =>
                s.FinalScore.HasValue
                || string.Equals(s.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase));

            if (audit.AuditedScore == previousOriginalAiScore || hasPerQuestionOverrides)
            {
                audit.AuditedScore = weightedFinal;
            }
        }
    }

    private static bool IsAbsentOrSuspendedAudit(LecturerAudit audit) =>
        audit.OverrideReason?.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase) == true
        || audit.OverrideReason?.StartsWith("[SUSPENDED", StringComparison.OrdinalIgnoreCase) == true;

    private static async Task CompleteDraftOrphanJobUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return true;
                }

                var trackedSubmissionStatus = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(item => item.Id == submissionId)
                    .Select(item => item.GradingStatus)
                    .FirstOrDefaultAsync(ct);

                // Chỉ đóng job nếu submission đã biến mất hoặc vẫn chắc chắn là 'draft' tại thời điểm giữ khóa
                // (tránh đóng nhầm nếu luồng Submit vừa chuyển draft -> pending ngay trong khoảng race).
                if (trackedJob is not null &&
                    (trackedSubmissionStatus is null || string.Equals(trackedSubmissionStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                {
                    CompleteJob(trackedJob, nowUtc);
                    await context.SaveChangesAsync(ct);
                }

                return true;
            },
            cancellationToken);
    }

    private static async Task<List<Guid>> ResolveTextWritingQuestionIdsAsync(
        OralExamDbContext context,
        StudentExamTicket? ticket,
        CancellationToken cancellationToken)
    {
        var result = new HashSet<Guid>();
        if (ticket is null)
        {
            return [];
        }

        if (ticket.SessionSetId.HasValue)
        {
            var examSetId = await context.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => ss.Id == ticket.SessionSetId.Value)
                .Select(ss => (Guid?)ss.ExamSetId)
                .FirstOrDefaultAsync(cancellationToken);

            if (examSetId.HasValue)
            {
                var setQuestions = await context.ExamSetQuestions
                    .AsNoTracking()
                    .Include(esq => esq.StructureSlot)
                        .ThenInclude(sl => sl!.QuestionType)
                    .Include(esq => esq.ExamQuestion)
                        .ThenInclude(q => q.QuestionType)
                    .Where(esq => esq.ExamSetId == examSetId.Value)
                    .ToListAsync(cancellationToken);

                foreach (var esq in setQuestions)
                {
                    if (string.Equals(esq.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(esq.StructureSlot?.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase)
                        || string.Equals(esq.ExamQuestion?.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
                    {
                        result.Add(esq.ExamQuestionId);
                    }
                }
            }
        }

        var ticketQuestionIds = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id && s.GradingStatus != "draft")
            .Select(s => s.ExamQuestionId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var remainingIds = ticketQuestionIds.Where(id => !result.Contains(id)).ToList();
        if (remainingIds.Count > 0)
        {
            var textTypedIds = await context.ExamQuestions
                .AsNoTracking()
                .Include(q => q.QuestionType)
                .Where(q => remainingIds.Contains(q.Id)
                    && q.QuestionType != null
                    && q.QuestionType.ArchetypeCode == QuestionArchetype.TextWriting)
                .Select(q => q.Id)
                .ToListAsync(cancellationToken);

            foreach (var id in textTypedIds)
            {
                result.Add(id);
            }
        }

        return [.. result];
    }

    private static async Task<(string InputMode, string GradingMode, string? QuestionArchetype, Guid? ContextSourceSlotId, Guid? ExamSetId, string? EffectiveScoringRuleNotes, Rubric? EffectiveBlueprintRubric, ItemGroupRule? ClozeGroupRule, int MaxFollowUpQuestions)> ResolveExamSlotConfigAsync(
        OralExamDbContext context,
        StudentExamTicket? ticket,
        Guid examQuestionId,
        CancellationToken cancellationToken)
    {
        if (ticket is null || !ticket.SessionSetId.HasValue)
        {
            return (ExamInputMode.VoiceWithTranscriptEdit, SlotGradingMode.TranscriptRubric, null, null, null, null, null, null, 0);
        }

        var examSetId = await context.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => ss.Id == ticket.SessionSetId.Value)
            .Select(ss => (Guid?)ss.ExamSetId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!examSetId.HasValue)
        {
            return (ExamInputMode.VoiceWithTranscriptEdit, SlotGradingMode.TranscriptRubric, null, null, null, null, null, null, 0);
        }

        var examSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .AsSplitQuery()
            .Include(esq => esq.StructureSlot)
                .ThenInclude(slot => slot!.QuestionType)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(slot => slot!.Rubric)
                    .ThenInclude(r => r!.Criteria)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(slot => slot!.Section)
                    .ThenInclude(sec => sec!.Rubric)
                        .ThenInclude(r => r!.Criteria)
            .Include(esq => esq.ExamQuestion)
                .ThenInclude(question => question.QuestionType)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == examSetId.Value && esq.ExamQuestionId == examQuestionId,
                cancellationToken);

        if (examSetQuestion is null)
        {
            return (ExamInputMode.VoiceWithTranscriptEdit, SlotGradingMode.TranscriptRubric, null, null, examSetId, null, null, null, 0);
        }

        var resolved = OfficialExamHandedOverSetResolver.ResolveSlotConfig(examSetQuestion);
        var effectiveScoringRule = CombineScoringRuleNotes(
            examSetQuestion.StructureSlot?.Section?.ScoringRuleNotes,
            examSetQuestion.StructureSlot?.ScoringRuleNotes);
        var isCloze = string.Equals(resolved.ArchetypeCode, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase);
        var effectiveBlueprintRubric = !isCloze
            ? (examSetQuestion.StructureSlot?.Rubric ?? examSetQuestion.StructureSlot?.Section?.Rubric)
            : null;
        var clozeRule = SlotPresentationRules.ReadGroups(examSetQuestion.StructureSlot?.ItemGroupsJson)
            ?.FirstOrDefault(g => g.PassageCount is > 0);
        return (
            resolved.InputMode,
            resolved.GradingMode,
            resolved.ArchetypeCode,
            resolved.ContextSourceSlotId,
            examSetId,
            effectiveScoringRule,
            effectiveBlueprintRubric,
            clozeRule,
            resolved.MaxFollowUpQuestions);
    }

    private static string BuildAiRoleplayPartialConversationSuspiciousReason(int spokenTurns, int expectedTurns) =>
        $"[LỖI AI HỆ THỐNG: Mới thực hiện {spokenTurns}/{expectedTurns} lượt hội thoại — Cần Giám khảo chấm xác nhận]";

    private static string BuildAiRoleplayZeroTurnsSuspiciousReason(int expectedTurns) =>
        $"[LỖI AI HỆ THỐNG: 0/{expectedTurns} lượt hội thoại — Đề xuất Khảo thí xem xét khôi phục/thi bù]";

    private static async Task<(int SpokenTurns, int ExpectedTurns)> ComputeRoleplayTurnCountsAsync(
        OralExamDbContext context,
        ExamQuestionSubmission currentSubmission,
        string? currentTranscriptWhisper,
        string? currentInitialVoiceTranscript,
        int maxFollowUpQuestions,
        CancellationToken cancellationToken,
        bool currentTurnVerifiedNoSpeech = false)
    {
        var expectedTurns = 1 + Math.Max(0, maxFollowUpQuestions);

        var siblingTurns = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s => s.TicketId == currentSubmission.TicketId
                && s.ExamQuestionId == currentSubmission.ExamQuestionId
                && s.QuestionItemId == currentSubmission.QuestionItemId
                && s.Id != currentSubmission.Id
                && s.GradingStatus != "draft")
            .Select(s => new
            {
                s.TranscriptWhisper,
                s.InitialVoiceTranscript,
                s.AudioObjectKey,
                s.AudioR2Url,
                s.GradingStatus
            })
            .ToListAsync(cancellationToken);

        static bool HasSpokenEvidence(
            string? transcriptWhisper,
            string? initialVoiceTranscript,
            string? audioObjectKey,
            string? audioR2Url,
            bool verifiedNoSpeech) =>
            !string.IsNullOrWhiteSpace(transcriptWhisper)
            || !string.IsNullOrWhiteSpace(initialVoiceTranscript)
            || (!verifiedNoSpeech
                && (!string.IsNullOrWhiteSpace(audioObjectKey)
                    || !string.IsNullOrWhiteSpace(audioR2Url)));

        var spokenTurns = HasSpokenEvidence(
            currentTranscriptWhisper ?? currentSubmission.TranscriptWhisper,
            currentInitialVoiceTranscript ?? currentSubmission.InitialVoiceTranscript,
            currentSubmission.AudioObjectKey,
            currentSubmission.AudioR2Url,
            currentTurnVerifiedNoSpeech)
            ? 1
            : 0;

        foreach (var turn in siblingTurns)
        {
            var siblingVerifiedNoSpeech =
                string.Equals(turn.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(turn.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase);
            if (HasSpokenEvidence(
                turn.TranscriptWhisper,
                turn.InitialVoiceTranscript,
                turn.AudioObjectKey,
                turn.AudioR2Url,
                siblingVerifiedNoSpeech))
            {
                spokenTurns++;
            }
        }

        return (spokenTurns, expectedTurns);
    }

    private static async Task PersistAiRoleplayZeroTurnsFailureUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid submissionId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        int expectedTurns,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return true;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                var trackedSubmission = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(item => item.Id == submissionId, ct);
                if (trackedSubmission is null)
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                if (string.Equals(trackedSubmission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                var isAlreadyAudited = string.Equals(
                    trackedSubmission.GradingStatus,
                    "audited",
                    StringComparison.OrdinalIgnoreCase);

                var alreadyEvaluated = await context.AiEvaluations
                    .AsNoTracking()
                    .AnyAsync(item => item.ExamSubmissionId == submissionId, ct);

                if (!isAlreadyAudited
                    && !alreadyEvaluated
                    && !trackedSubmission.AiScore.HasValue
                    && !IsSubmissionTerminal(trackedSubmission.GradingStatus))
                {
                    trackedSubmission.GradingStatus = "failed";
                    trackedSubmission.AiScore = null;
                    trackedSubmission.IsSuspicious = true;
                    trackedSubmission.SuspiciousReason = MergeSuspiciousReasons(
                        trackedSubmission.SuspiciousReason,
                        BuildAiRoleplayZeroTurnsSuspiciousReason(expectedTurns));
                }

                if (trackedJob is not null)
                {
                    trackedJob.Status = "completed";
                    trackedJob.LockedUntil = null;
                    trackedJob.NextAttemptAt = null;
                    trackedJob.LastError = AiRoleplayZeroTurnsLastError;
                    trackedJob.UpdatedAt = nowUtc;
                    trackedJob.CompletedAt = nowUtc;
                }

                await context.SaveChangesAsync(ct);
                return true;
            },
            cancellationToken);
    }

    private static async Task<bool> ShouldDeferForCrossBlockSourceSttAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid examSetId,
        Guid contextSourceSlotId,
        DateTime targetJobCreatedAt,
        Guid? waitForSectionStateId,
        CancellationToken cancellationToken)
    {
        static DateTime NormalizeUtc(DateTime value) => value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };

        var waitAnchorUtc = NormalizeUtc(targetJobCreatedAt);
        if (waitForSectionStateId.HasValue)
        {
            var waitSection = await context.TicketSectionStates
                .AsNoTracking()
                .Where(s => s.Id == waitForSectionStateId.Value)
                .Select(s => new { s.Status, s.CompletedAt, s.DeadlineUtc })
                .FirstOrDefaultAsync(cancellationToken);

            if (waitSection is not null)
            {
                DateTime? sectionReleaseUtc = waitSection.CompletedAt
                    ?? (string.Equals(waitSection.Status, TicketSectionStatus.TimedOut, StringComparison.OrdinalIgnoreCase)
                        ? waitSection.DeadlineUtc
                        : null);
                if (sectionReleaseUtc.HasValue)
                {
                    var normalizedRelease = NormalizeUtc(sectionReleaseUtc.Value);
                    if (normalizedRelease > waitAnchorUtc)
                    {
                        waitAnchorUtc = normalizedRelease;
                    }
                }
                else if (string.Equals(waitSection.Status, TicketSectionStatus.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    waitAnchorUtc = DateTime.UtcNow;
                }
            }
        }

        if (DateTime.UtcNow - waitAnchorUtc >= CrossBlockSourceSttWaitTimeout)
        {
            return false;
        }

        var sourceSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.QuestionType)
            .Include(esq => esq.ExamQuestion)
                .ThenInclude(q => q.QuestionType)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == examSetId
                    && esq.StructureSlotId == contextSourceSlotId
                    && !esq.ExamQuestion.IsDeleted,
                cancellationToken);

        if (sourceSetQuestion is null)
        {
            return false;
        }

        var isSourceTextWriting =
            string.Equals(sourceSetQuestion.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
            || string.Equals(sourceSetQuestion.StructureSlot?.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase)
            || string.Equals(sourceSetQuestion.ExamQuestion?.QuestionType?.ArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase);

        if (isSourceTextWriting)
        {
            return false;
        }

        var sourceSubmission = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(item => item.TicketId == ticketId
                && item.ExamQuestionId == sourceSetQuestion.ExamQuestionId
                && !item.IsFollowUp
                && item.GradingStatus != "draft")
            .OrderByDescending(item => item.SubmittedAt)
            .ThenByDescending(item => item.DraftVersion)
            .Select(item => new
            {
                item.GradingStatus,
                item.TranscriptWhisper,
                item.WrittenAnswerText,
                item.AudioObjectKey,
                item.AudioR2Url,
                item.AudioVerifiedAt,
                item.RecordingCount,
                JobStatus = item.GradingJob != null ? item.GradingJob.Status : null
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (sourceSubmission is null || !string.IsNullOrWhiteSpace(sourceSubmission.TranscriptWhisper))
        {
            return false;
        }

        var isOralAudioAnswer = !(sourceSubmission.WrittenAnswerText is not null
                && string.IsNullOrWhiteSpace(sourceSubmission.AudioObjectKey)
                && string.IsNullOrWhiteSpace(sourceSubmission.AudioR2Url))
            && (!string.IsNullOrWhiteSpace(sourceSubmission.AudioObjectKey)
                || !string.IsNullOrWhiteSpace(sourceSubmission.AudioR2Url)
                || sourceSubmission.AudioVerifiedAt.HasValue
                || sourceSubmission.RecordingCount > 0);

        if (!isOralAudioAnswer)
        {
            return false;
        }

        var isNonTerminalPreStt =
            string.Equals(sourceSubmission.GradingStatus, "pending", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sourceSubmission.GradingStatus, "transcribing", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sourceSubmission.GradingStatus, "processing", StringComparison.OrdinalIgnoreCase);

        if (!isNonTerminalPreStt)
        {
            return false;
        }

        if (string.Equals(sourceSubmission.JobStatus, "completed", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sourceSubmission.JobStatus, "failed", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return true;
    }

    private static async Task DeferTargetJobForCrossBlockSourceSttUnderTicketLockAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid jobId,
        int claimedAttemptCount,
        bool enforceProcessingLease,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        await context.ExecuteTicketDecisionAsync(
            ticketId,
            async ct =>
            {
                context.ChangeTracker.Clear();

                var trackedJob = await context.GradingJobs
                    .FirstOrDefaultAsync(item => item.Id == jobId, ct);
                if (HasLostJobLease(trackedJob, claimedAttemptCount, enforceProcessingLease))
                {
                    return true;
                }

                if (await IsTicketSealedForGradingAsync(context, ticketId, ct))
                {
                    if (trackedJob is not null)
                    {
                        CompleteJob(trackedJob, nowUtc);
                        await context.SaveChangesAsync(ct);
                    }

                    return true;
                }

                if (trackedJob is null)
                {
                    return true;
                }

                if (string.Equals(trackedJob.Status, "processing", StringComparison.OrdinalIgnoreCase)
                    && trackedJob.AttemptCount == claimedAttemptCount)
                {
                    trackedJob.Status = "pending";
                    trackedJob.LockedUntil = null;
                    trackedJob.NextAttemptAt = nowUtc.Add(CrossBlockDeferDelay);
                    trackedJob.AttemptCount = Math.Max(0, trackedJob.AttemptCount - 1);
                    trackedJob.UpdatedAt = nowUtc;
                    await context.SaveChangesAsync(ct);
                }
                else if (!enforceProcessingLease
                    && string.Equals(trackedJob.Status, "pending", StringComparison.OrdinalIgnoreCase))
                {
                    trackedJob.LockedUntil = null;
                    trackedJob.NextAttemptAt = nowUtc.Add(CrossBlockDeferDelay);
                    trackedJob.UpdatedAt = nowUtc;
                    await context.SaveChangesAsync(ct);
                }

                return true;
            },
            cancellationToken);
    }

    private static string? CombineScoringRuleNotes(string? sectionNotes, string? slotNotes)
    {
        var sec = sectionNotes?.Trim();
        var sl = slotNotes?.Trim();
        if (string.IsNullOrWhiteSpace(sec) && string.IsNullOrWhiteSpace(sl))
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(sl))
        {
            return sec;
        }

        if (string.IsNullOrWhiteSpace(sec))
        {
            return sl;
        }

        return $"[Quy chế chung Phần]\n{sec}\n\n[Lưu ý riêng vị trí]\n{sl}";
    }

    private static bool IsOversizedPronunciationOutcome(PronunciationAssessmentOutcome outcome) =>
        !string.IsNullOrWhiteSpace(outcome.FailureReason)
        && outcome.FailureReason.Contains(PronunciationAssessmentStatuses.OversizedAudioMarker, StringComparison.OrdinalIgnoreCase);

    private static string? BuildPronunciationServiceErrorReason(PronunciationAssessmentOutcome outcome)
    {
        if (outcome.FailureKind != PronunciationAssessmentFailureKind.ServiceError
            || IsOversizedPronunciationOutcome(outcome))
        {
            return null;
        }

        var detail = string.IsNullOrWhiteSpace(outcome.FailureReason)
            ? "Dịch vụ chấm phát âm Azure tạm thời gián đoạn — vui lòng nghe trực tiếp bản ghi âm."
            : outcome.FailureReason.Trim();
        return $"{PronunciationAssessmentStatuses.ServiceErrorMarker} {detail}";
    }

    private static bool IsPronunciationEnabledForCourse(
        IPronunciationAssessmentService? pronunciationService,
        string? courseCode,
        string? academicProgramCode) =>
        pronunciationService is not null
        && (pronunciationService.IsEnabledForCourse(courseCode, academicProgramCode)
            || (!string.IsNullOrWhiteSpace(courseCode) && pronunciationService.IsEnabledForCourse(courseCode))
            || (!string.IsNullOrWhiteSpace(academicProgramCode) && pronunciationService.IsEnabledForCourse(academicProgramCode)));

    internal static TimeSpan ComputeAzureAttemptBudget(AzureSpeechOptions? options, bool isIndividualWord)
    {
        var timeoutSeconds = options?.GetClampedTimeoutSeconds() ?? 25;
        var endpointCount = Math.Max(1, options?.GetCandidateEndpoints().Length ?? 2);
        var ffmpegOverheadSeconds = Math.Min(timeoutSeconds, 20);
        var perAttemptSeconds = isIndividualWord ? Math.Min(timeoutSeconds, 12) : timeoutSeconds;
        var neededSeconds = ffmpegOverheadSeconds + (perAttemptSeconds * endpointCount) + 15;

        var boundedSeconds = isIndividualWord
            ? Math.Clamp(neededSeconds, 90, 150)
            : Math.Clamp(neededSeconds, 75, (int)MaxTranscribeRetryBudget.TotalSeconds);
        return TimeSpan.FromSeconds(boundedSeconds);
    }

    private async Task<PronunciationAssessmentOutcome> AssessPronunciationSafeAsync(
        IPronunciationAssessmentService pronunciationService,
        byte[] audioBytes,
        string fileName,
        string? courseCode,
        string? academicProgramCode,
        string? questionArchetype,
        string? sampleAnswer,
        bool isIndividualWord,
        Guid submissionId,
        CancellationToken jobToken)
    {
        try
        {
            var req = new PronunciationAssessmentRequest(
                AudioBytes: audioBytes,
                FileName: fileName,
                CourseCode: courseCode,
                QuestionArchetype: questionArchetype,
                ReferenceText: sampleAnswer,
                IsIndividualWord: isIndividualWord,
                AcademicProgramCode: academicProgramCode);

            var outcome = await pronunciationService.AssessDetailedAsync(req, jobToken);
            if (outcome is not null)
            {
                return outcome;
            }

            var fallbackSnapshot = await pronunciationService.AssessAsync(req, jobToken);
            return fallbackSnapshot is not null
                ? new PronunciationAssessmentOutcome(fallbackSnapshot, PronunciationAssessmentFailureKind.None)
                : new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech);
        }
        catch (OperationCanceledException) when (jobToken.IsCancellationRequested)
        {
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Dịch vụ chấm phát âm Azure bị hủy do hết thời gian xử lý.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Pronunciation assessment failed for submission {SubmissionId}; continuing with standard grading.",
                submissionId);
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Dịch vụ chấm phát âm Azure gặp sự cố kỹ thuật — vui lòng nghe trực tiếp bản ghi âm.");
        }
    }

    private async Task<(byte[]? Bytes, bool ExceededCap)> TryDownloadBoundedAudioWithStatusAsync(
        IStorageService storageService,
        string audioObjectKey,
        Guid submissionId,
        CancellationToken jobToken,
        CancellationToken callerCancellationToken)
    {
        using var downloadCts = CancellationTokenSource.CreateLinkedTokenSource(jobToken);
        downloadCts.CancelAfter(AudioNativeRetryFetchTimeout);

        try
        {
            await using var stream = await storageService.OpenReadStreamAsync(audioObjectKey, downloadCts.Token);
            var (bytes, exceededLimit) = await ReadStreamWithCapAsync(stream, MaxAudioNativeBytes, downloadCts.Token);
            if (exceededLimit)
            {
                _logger.LogWarning(
                    "AUDIO_NATIVE_RUBRIC audio object {AudioObjectKey} for submission {SubmissionId} exceeds the {MaxBytes}-byte cap; skipping Azure Speech and falling back to transcript-only grading.",
                    audioObjectKey,
                    submissionId,
                    MaxAudioNativeBytes);
                return (null, true);
            }

            return (bytes is { Length: > 0 } ? bytes : null, false);
        }
        catch (OperationCanceledException) when (callerCancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Bounded audio download failed for submission {SubmissionId}; falling back to streaming transcription.",
                submissionId);
            return (null, false);
        }
    }

    private static async Task<SpeechTranscriptionResult> TranscribeBufferWithTransientRetryAsync(
        ISpeechToTextService sttService,
        byte[] audioBytes,
        string fileName,
        string? vocabularyHint,
        CancellationToken cancellationToken)
    {
        var effectiveFileName = string.IsNullOrWhiteSpace(fileName) ? "official-answer.webm" : fileName;
        var started = Stopwatch.GetTimestamp();
        using var budgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budgetCts.CancelAfter(MaxTranscribeRetryBudget);

        for (var retry = 0; ; retry++)
        {
            try
            {
                await using var sttStream = new MemoryStream(audioBytes, writable: false);
                return await sttService.TranscribeDetailedAsync(
                    sttStream,
                    effectiveFileName,
                    vocabularyHint,
                    budgetCts.Token);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && budgetCts.IsCancellationRequested)
            {
                throw new TimeoutException($"Official STT transcription exceeded its {MaxTranscribeRetryBudget.TotalSeconds:0.##}s aggregate retry budget.");
            }
            catch (Exception exception) when (IsTransient(exception) && retry < RetryDelays.Length)
            {
                var delay = RetryDelays[retry];
                if (Stopwatch.GetElapsedTime(started) + delay >= MaxTranscribeRetryBudget)
                {
                    throw;
                }

                await Task.Delay(delay, budgetCts.Token);
            }
        }
    }

    private static readonly JsonSerializerOptions PronunciationWordJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    private static async Task UpsertPronunciationAssessmentAsync(
        OralExamDbContext context,
        Guid submissionId,
        PronunciationAssessmentSnapshot snapshot,
        CancellationToken cancellationToken)
    {
        var wordsJson = JsonSerializer.Serialize(snapshot.Words, PronunciationWordJsonOptions);
        var existing = await context.PronunciationAssessments
            .FirstOrDefaultAsync(item => item.ExamSubmissionId == submissionId, cancellationToken);

        if (existing is null)
        {
            context.PronunciationAssessments.Add(new PronunciationAssessment
            {
                ExamSubmissionId = submissionId,
                Provider = snapshot.Provider,
                AssessmentMode = snapshot.AssessmentMode,
                Locale = snapshot.Locale,
                AccuracyScore = snapshot.AccuracyScore,
                FluencyScore = snapshot.FluencyScore,
                ProsodyScore = snapshot.ProsodyScore,
                CompletenessScore = snapshot.CompletenessScore,
                PronunciationScore = snapshot.PronunciationScore,
                SpeechRateWpm = snapshot.SpeechRateWpm,
                PauseCount = snapshot.PauseCount,
                MispronouncedWordCount = snapshot.MispronouncedWordCount,
                OmissionCount = snapshot.OmissionCount,
                WordDetailsJson = wordsJson,
                AssessedAt = snapshot.AssessedAtUtc
            });
            return;
        }

        existing.Provider = snapshot.Provider;
        existing.AssessmentMode = snapshot.AssessmentMode;
        existing.Locale = snapshot.Locale;
        existing.AccuracyScore = snapshot.AccuracyScore;
        existing.FluencyScore = snapshot.FluencyScore;
        existing.ProsodyScore = snapshot.ProsodyScore;
        existing.CompletenessScore = snapshot.CompletenessScore;
        existing.PronunciationScore = snapshot.PronunciationScore;
        existing.SpeechRateWpm = snapshot.SpeechRateWpm;
        existing.PauseCount = snapshot.PauseCount;
        existing.MispronouncedWordCount = snapshot.MispronouncedWordCount;
        existing.OmissionCount = snapshot.OmissionCount;
        existing.WordDetailsJson = wordsJson;
        existing.AssessedAt = snapshot.AssessedAtUtc;
    }

    private static PronunciationAssessmentSnapshot ToPronunciationSnapshot(PronunciationAssessment entity)
    {
        IReadOnlyList<PronunciationWordDetail> words = [];
        if (!string.IsNullOrWhiteSpace(entity.WordDetailsJson))
        {
            try
            {
                words = JsonSerializer.Deserialize<List<PronunciationWordDetail>>(entity.WordDetailsJson, PronunciationWordJsonOptions) ?? [];
            }
            catch (JsonException)
            {
                words = [];
            }
        }

        return new PronunciationAssessmentSnapshot(
            Provider: entity.Provider,
            AssessmentMode: entity.AssessmentMode,
            Locale: entity.Locale,
            AccuracyScore: entity.AccuracyScore,
            FluencyScore: entity.FluencyScore,
            ProsodyScore: entity.ProsodyScore,
            CompletenessScore: entity.CompletenessScore,
            PronunciationScore: entity.PronunciationScore,
            SpeechRateWpm: entity.SpeechRateWpm,
            PauseCount: entity.PauseCount,
            MispronouncedWordCount: entity.MispronouncedWordCount,
            OmissionCount: entity.OmissionCount,
            Words: words,
            AssessedAtUtc: entity.AssessedAt);
    }

    private static async Task<(string? SourceText, string? SourcePrompt)> ResolveCrossBlockSourceContextAsync(
        OralExamDbContext context,
        Guid ticketId,
        Guid examSetId,
        Guid contextSourceSlotId,
        CancellationToken cancellationToken)
    {
        var sourceSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.ExamQuestion)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == examSetId && esq.StructureSlotId == contextSourceSlotId,
                cancellationToken);

        if (sourceSetQuestion is null)
        {
            return (null, null);
        }

        var sourcePrompt = TruncateOptionalText(
            sourceSetQuestion.ExamQuestion?.Content,
            MaxCrossBlockSourcePromptLength);

        var sourceSubmissions = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(item => item.TicketId == ticketId
                && item.ExamQuestionId == sourceSetQuestion.ExamQuestionId
                && !item.IsFollowUp)
            .Select(item => new
            {
                item.GradingStatus,
                item.WrittenAnswerText,
                item.TranscriptWhisper,
                item.DraftVersion,
                item.SubmittedAt
            })
            .ToListAsync(cancellationToken);

        // Primary: non-draft submitted Part 3 WrittenAnswerText ordered by SubmittedAt DESC.
        var selectedText = sourceSubmissions
            .Where(item => !string.Equals(item.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(item.WrittenAnswerText))
            .OrderByDescending(item => item.SubmittedAt)
            .ThenByDescending(item => item.DraftVersion)
            .Select(item => item.WrittenAnswerText)
            .FirstOrDefault();

        // Fallback 1: persisted Part 3 writing draft row (GradingStatus == "draft", highest DraftVersion).
        if (string.IsNullOrWhiteSpace(selectedText))
        {
            selectedText = sourceSubmissions
                .Where(item => string.Equals(item.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                    && !string.IsNullOrWhiteSpace(item.WrittenAnswerText))
                .OrderByDescending(item => item.DraftVersion)
                .ThenByDescending(item => item.SubmittedAt)
                .Select(item => item.WrittenAnswerText)
                .FirstOrDefault();
        }

        // Fallback 2: non-draft oral transcript if a future DAG links to an oral source slot.
        if (string.IsNullOrWhiteSpace(selectedText))
        {
            selectedText = sourceSubmissions
                .Where(item => !string.Equals(item.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                    && !string.IsNullOrWhiteSpace(item.TranscriptWhisper))
                .OrderByDescending(item => item.SubmittedAt)
                .Select(item => item.TranscriptWhisper)
                .FirstOrDefault();
        }

        var truncatedSourceText = TruncateOptionalText(selectedText, MaxCrossBlockSourceTextLength);
        return (truncatedSourceText, sourcePrompt);
    }

    private static string? TruncateOptionalText(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    internal static string ResolveAudioMimeTypeFromObjectKey(string audioObjectKey)
    {
        var cleanKey = audioObjectKey.Split(['?', '#'], 2)[0];
        var extension = Path.GetExtension(cleanKey)?.Trim().ToLowerInvariant();
        return extension switch
        {
            ".webm" => "audio/webm",
            ".mp3" => "audio/mpeg",
            ".wav" => "audio/wav",
            ".ogg" => "audio/ogg",
            ".m4a" or ".mp4" => "audio/mp4",
            ".flac" => "audio/flac",
            _ => "audio/webm"
        };
    }

    private static async Task<(byte[]? Bytes, bool ExceededLimit)> ReadStreamWithCapAsync(
        Stream stream,
        int maxBytes,
        CancellationToken cancellationToken)
    {
        if (stream.CanSeek)
        {
            var remainingLength = stream.Length - stream.Position;
            if (remainingLength > maxBytes)
            {
                return (null, true);
            }

            if (remainingLength <= 0)
            {
                return ([], false);
            }
        }

        var initialCapacity = stream.CanSeek
            ? (int)Math.Min(stream.Length - stream.Position, maxBytes)
            : 65536;
        using var buffer = new MemoryStream(initialCapacity);
        var chunk = new byte[81920];
        long totalRead = 0;

        while (true)
        {
            var read = await stream.ReadAsync(chunk.AsMemory(0, chunk.Length), cancellationToken);
            if (read == 0)
            {
                break;
            }

            totalRead += read;
            if (totalRead > maxBytes)
            {
                return (null, true);
            }

            buffer.Write(chunk, 0, read);
        }

        return (buffer.ToArray(), false);
    }

    private static string? ResolveR2AudioObjectKey(ExamQuestionSubmission submission)
    {
        if (!string.IsNullOrWhiteSpace(submission.AudioObjectKey))
        {
            return submission.AudioObjectKey.Trim();
        }

        if (!string.IsNullOrWhiteSpace(submission.AudioR2Url))
        {
            return submission.AudioR2Url.Trim();
        }

        if (!string.IsNullOrWhiteSpace(submission.Ticket?.AudioObjectKey))
        {
            return submission.Ticket.AudioObjectKey.Trim();
        }

        return null;
    }

    private static bool IsInternalR2ObjectKey(string? audioKey)
    {
        if (string.IsNullOrWhiteSpace(audioKey))
        {
            return false;
        }

        return !audioKey.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            && !audioKey.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
    }

    internal static async Task<SpeechTranscriptionResult> TranscribeWithTransientRetryAsync(
        IStorageService storageService,
        ISpeechToTextService sttService,
        string audioObjectKey,
        string fileName,
        string? vocabularyHint,
        CancellationToken cancellationToken,
        TimeSpan? maxBudget = null,
        TimeSpan[]? retryDelays = null)
    {
        var (result, _, _) = await TranscribeWithTransientRetryCoreAsync(
            storageService,
            sttService,
            audioObjectKey,
            fileName,
            vocabularyHint,
            captureAudioBytes: false,
            cancellationToken,
            maxBudget,
            retryDelays);
        return result;
    }

    private static async Task<(SpeechTranscriptionResult Result, byte[]? CapturedAudioBytes, bool ExceededAudioCap)> TranscribeWithTransientRetryCoreAsync(
        IStorageService storageService,
        ISpeechToTextService sttService,
        string audioObjectKey,
        string fileName,
        string? vocabularyHint,
        bool captureAudioBytes,
        CancellationToken cancellationToken,
        TimeSpan? maxBudget = null,
        TimeSpan[]? retryDelays = null)
    {
        var effectiveBudget = maxBudget ?? MaxTranscribeRetryBudget;
        var delays = retryDelays ?? RetryDelays;
        var effectiveFileName = string.IsNullOrWhiteSpace(fileName) ? "official-answer.webm" : fileName;
        var started = Stopwatch.GetTimestamp();
        using var budgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budgetCts.CancelAfter(effectiveBudget);

        for (var retry = 0; ; retry++)
        {
            try
            {
                await using var audioStream = await storageService.OpenReadStreamAsync(audioObjectKey, budgetCts.Token);
                if (captureAudioBytes)
                {
                    var (bytes, exceededLimit) = await ReadStreamWithCapAsync(audioStream, MaxAudioNativeBytes, budgetCts.Token);
                    if (!exceededLimit)
                    {
                        await using var sttStream = new MemoryStream(bytes ?? [], writable: false);
                        var sttResult = await sttService.TranscribeDetailedAsync(
                            sttStream,
                            effectiveFileName,
                            vocabularyHint,
                            budgetCts.Token);
                        return (sttResult, bytes is { Length: > 0 } ? bytes : null, false);
                    }

                    if (audioStream.CanSeek)
                    {
                        audioStream.Position = 0;
                        var seekSttResult = await sttService.TranscribeDetailedAsync(
                            audioStream,
                            effectiveFileName,
                            vocabularyHint,
                            budgetCts.Token);
                        return (seekSttResult, null, true);
                    }

                    await using var fallbackSttStream = await storageService.OpenReadStreamAsync(audioObjectKey, budgetCts.Token);
                    var fallbackSttResult = await sttService.TranscribeDetailedAsync(
                        fallbackSttStream,
                        effectiveFileName,
                        vocabularyHint,
                        budgetCts.Token);
                    return (fallbackSttResult, null, true);
                }

                var directResult = await sttService.TranscribeDetailedAsync(
                    audioStream,
                    effectiveFileName,
                    vocabularyHint,
                    budgetCts.Token);
                return (directResult, null, false);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && budgetCts.IsCancellationRequested)
            {
                throw new TimeoutException($"Official STT transcription exceeded its {effectiveBudget.TotalSeconds:0.##}s aggregate retry budget.");
            }
            catch (Exception exception) when (IsTransient(exception) && retry < delays.Length)
            {
                var delay = delays[retry];
                if (Stopwatch.GetElapsedTime(started) + delay >= effectiveBudget)
                {
                    throw;
                }

                try
                {
                    await Task.Delay(delay, budgetCts.Token);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && budgetCts.IsCancellationRequested)
                {
                    throw new TimeoutException($"Official STT transcription exceeded its {effectiveBudget.TotalSeconds:0.##}s aggregate retry budget.");
                }
            }
        }
    }

    internal static Task<AiGradingResult> GradeWithTransientRetryAsync(
        IAiGradingService service,
        AiGradingRequest request,
        CancellationToken cancellationToken,
        TimeSpan? maxBudget = null,
        TimeSpan[]? retryDelays = null) =>
        ExecuteGradingWithTransientRetryAsync(
            ct => service.GradeAnswerAsync(request, ct),
            cancellationToken,
            maxBudget,
            retryDelays);

    internal static Task<AiGradingResult> GradeAudioNativeWithTransientRetryAsync(
        IAudioNativeGradingService service,
        AiGradingRequest request,
        string audioBase64,
        string audioMimeType,
        CancellationToken cancellationToken,
        TimeSpan? maxBudget = null,
        TimeSpan[]? retryDelays = null) =>
        ExecuteGradingWithTransientRetryAsync(
            ct => service.GradeAudioNativeAsync(request, audioBase64, audioMimeType, ct),
            cancellationToken,
            maxBudget,
            retryDelays);

    private static async Task<T> ExecuteGradingWithTransientRetryAsync<T>(
        Func<CancellationToken, Task<T>> gradeOperation,
        CancellationToken cancellationToken,
        TimeSpan? maxBudget = null,
        TimeSpan[]? retryDelays = null)
    {
        var effectiveBudget = maxBudget ?? MaxGradingRetryBudget;
        var delays = retryDelays ?? RetryDelays;
        var started = Stopwatch.GetTimestamp();
        using var budgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budgetCts.CancelAfter(effectiveBudget);

        for (var retry = 0; ; retry++)
        {
            try
            {
                return await gradeOperation(budgetCts.Token);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && budgetCts.IsCancellationRequested)
            {
                throw new TimeoutException($"Official AI grading exceeded its {effectiveBudget.TotalSeconds:0.##}s aggregate retry budget.");
            }
            catch (Exception exception) when (IsTransient(exception) && retry < delays.Length)
            {
                var delay = delays[retry];
                if (Stopwatch.GetElapsedTime(started) + delay >= effectiveBudget)
                {
                    throw;
                }

                try
                {
                    await Task.Delay(delay, budgetCts.Token);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && budgetCts.IsCancellationRequested)
                {
                    throw new TimeoutException($"Official AI grading exceeded its {effectiveBudget.TotalSeconds:0.##}s aggregate retry budget.");
                }
            }
        }
    }

    internal static bool IsTransient(Exception? exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is TimeoutException || ExternalDependencyResilience.IsTransient(current))
            {
                return true;
            }

            if (current is AggregateException aggregateException
                && aggregateException.InnerExceptions.Any(IsTransient))
            {
                return true;
            }
        }

        return false;
    }

    internal async Task MarkFailedAsync(
        OfficialExamGradingTask task,
        Exception exception,
        CancellationToken cancellationToken)
    {
        using var scope = _scopeFactory.CreateScope();
        var context = scope.ServiceProvider.GetRequiredService<OralExamDbContext>();

        var ticketId = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(item => item.Id == task.SubmissionId)
            .Select(item => (Guid?)item.TicketId)
            .FirstOrDefaultAsync(cancellationToken);

        if (ticketId.HasValue)
        {
            await context.ExecuteTicketDecisionAsync(
                ticketId.Value,
                async ct =>
                {
                    context.ChangeTracker.Clear();
                    await MarkFailedCoreAsync(context, task, ticketId.Value, exception, ct);
                    return true;
                },
                cancellationToken);
            return;
        }

        await MarkFailedCoreAsync(context, task, null, exception, cancellationToken);
    }

    internal static bool IsPermanentNonRetryableFailure(Exception exception)
    {
        if (exception is RoleplayAudioTooLargeException) return true;
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current.Message.Contains("AUDIO_INTEGRITY_MISMATCH", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (current is HttpRequestException { StatusCode: HttpStatusCode.BadRequest } httpEx
                && !IsGeminiApiKeyBadRequestMessage(httpEx.Message))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsAudioIntegrityMismatch(Exception exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current.Message.Contains("AUDIO_INTEGRITY_MISMATCH", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsGeminiApiKeyBadRequestMessage(string? message) =>
        !string.IsNullOrWhiteSpace(message)
        && (message.Contains("API_KEY_INVALID", StringComparison.OrdinalIgnoreCase)
            || message.Contains("API key not valid", StringComparison.OrdinalIgnoreCase));

    private static async Task MarkFailedCoreAsync(
        OralExamDbContext context,
        OfficialExamGradingTask task,
        Guid? ticketId,
        Exception exception,
        CancellationToken cancellationToken)
    {
        var job = await context.GradingJobs.FirstOrDefaultAsync(item => item.Id == task.JobId, cancellationToken);
        var claimedAttemptCount = task.ClaimedAttemptCount ?? 0;
        var enforceProcessingLease = task.ClaimedAttemptCount.HasValue;
        if (job is null || HasLostJobLease(job, claimedAttemptCount, enforceProcessingLease))
        {
            return;
        }

        var now = DateTime.UtcNow;
        if (ticketId.HasValue && await IsTicketSealedForGradingAsync(context, ticketId.Value, cancellationToken))
        {
            CompleteJob(job, now);
            await context.SaveChangesAsync(cancellationToken);
            return;
        }

        var isAudioIntegrityMismatch = IsAudioIntegrityMismatch(exception);
        var isPermanentFailure = IsPermanentNonRetryableFailure(exception);
        var permanentSuspiciousReason = isAudioIntegrityMismatch
            ? "Phát hiện sai lệch mã băm SHA-256 của tệp âm thanh trên Cloudflare R2 (nghi ngờ giả mạo bằng chứng)."
            : "Dữ liệu bài nộp không hợp lệ khi gửi chấm AI (HTTP 400 BadRequest), cần Khảo thí/Giảng viên kiểm tra lại.";
        var permanentResolutionNotes = isAudioIntegrityMismatch
            ? "Lỗi vĩnh viễn sai lệch toàn vẹn âm thanh SHA-256 (AUDIO_INTEGRITY_MISMATCH); ngừng tự động thử lại, yêu cầu Khảo thí/Giám khảo hậu kiểm."
            : "Lỗi vĩnh viễn dữ liệu yêu cầu không hợp lệ (HTTP 400 BadRequest); ngừng tự động thử lại, yêu cầu Khảo thí kiểm tra.";
        if (exception is RoleplayAudioTooLargeException)
        {
            permanentSuspiciousReason = "Một bản ghi hội thoại vượt giới hạn gửi chấm tự động. Cần hậu kiểm bản gốc.";
            permanentResolutionNotes = "Giữ nguyên bản ghi hội thoại và chuyển hậu kiểm. Gửi lại cùng tệp sẽ tiếp tục vượt giới hạn.";
        }
        var submission = await context.ExamQuestionSubmissions
            .AsSingleQuery()
            .FirstOrDefaultAsync(item => item.Id == task.SubmissionId, cancellationToken);

        if (submission is not null)
        {
            var alreadyEvaluated = await context.AiEvaluations
                .AsNoTracking()
                .AnyAsync(item => item.ExamSubmissionId == submission.Id, cancellationToken);

            var isAlreadyAudited = string.Equals(submission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase);

            if (alreadyEvaluated || submission.AiScore.HasValue || IsSubmissionTerminal(submission.GradingStatus))
            {
                if (!isAlreadyAudited
                    && (alreadyEvaluated || submission.AiScore.HasValue)
                    && !IsSubmissionTerminal(submission.GradingStatus))
                {
                    submission.GradingStatus = "ai_graded";
                }

                CompleteJob(job, now);
                if (ticketId.HasValue)
                {
                    await PromoteTicketIfAllSubmissionsTerminalAsync(context, ticketId.Value, submission.Id, cancellationToken);
                    await SyncLecturerAuditAfterSubmissionGradingAsync(
                        context,
                        ticketId.Value,
                        submission,
                        isAlreadyAudited,
                        cancellationToken);
                }

                await context.SaveChangesAsync(cancellationToken);
                return;
            }

            if (isPermanentFailure)
            {
                submission.IsSuspicious = true;
                submission.SuspiciousReason = !string.IsNullOrWhiteSpace(submission.SuspiciousReason)
                    ? submission.SuspiciousReason
                    : permanentSuspiciousReason;
            }

            var wasTranscribedBeforeFailure =
                !isPermanentFailure
                && (string.Equals(submission.GradingStatus, "transcribed", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(submission.GradingStatus, "grading", StringComparison.OrdinalIgnoreCase))
                && !string.IsNullOrWhiteSpace(submission.TranscriptWhisper)
                && !submission.IsSuspicious;

            submission.GradingStatus = "failed";

            if (submission.RoleplayResponseMode is not null)
            {
                submission.IsSuspicious = true;
                submission.SuspiciousReason = MergeSuspiciousReasons(submission.SuspiciousReason,
                    "Chưa thể chấm đủ bằng chứng hội thoại. Giảng viên cần đối chiếu bản ghi gốc.");
            }

            job.Status = "failed";
            job.LockedUntil = null;
            job.NextAttemptAt = isPermanentFailure ? null : now.Add(DlqReplayDelay);
            job.LastError = exception.Message;
            job.UpdatedAt = now;

            var hasExistingDlqWithSubmission = await context.DeadLetterQueues.AnyAsync(entry =>
                entry.TaskType == "OfficialExamGrading" && entry.CorrelationId == task.JobId &&
                (entry.Status == "pending" || (isPermanentFailure && entry.Status == "abandoned")), cancellationToken);
            if (!hasExistingDlqWithSubmission)
            {
                var canReplay = !isPermanentFailure && job.AttemptCount < MaxDeliveryAttempts;
                context.DeadLetterQueues.Add(new DeadLetterQueue
                {
                    TaskType = "OfficialExamGrading",
                    FlowType = "OFFICIAL_EXAM",
                    ManagedByRole = "examination_officer",
                    CorrelationId = task.JobId,
                    PayloadJson = JsonSerializer.Serialize(new OfficialExamGradingTask(
                        task.JobId,
                        task.SubmissionId,
                        ResumeFromTranscribed: wasTranscribedBeforeFailure)),
                    ErrorMessage = exception.Message,
                    RetryCount = job.AttemptCount,
                    Status = canReplay ? "pending" : "abandoned",
                    ResolutionNotes = isPermanentFailure ? permanentResolutionNotes : null,
                    CreatedAt = now,
                    NextRetryAt = canReplay ? now.Add(DlqReplayDelay) : null,
                    LastAttemptAt = now
                });
            }

            await context.SaveChangesAsync(cancellationToken);
            return;
        }

        job.Status = "failed";
        job.LockedUntil = null;
        job.NextAttemptAt = isPermanentFailure ? null : now.Add(DlqReplayDelay);
        job.LastError = exception.Message;
        job.UpdatedAt = now;

        var hasExistingDlq = await context.DeadLetterQueues.AnyAsync(entry =>
            entry.TaskType == "OfficialExamGrading" && entry.CorrelationId == task.JobId &&
            (entry.Status == "pending" || (isPermanentFailure && entry.Status == "abandoned")), cancellationToken);
        if (!hasExistingDlq)
        {
            var canReplay = !isPermanentFailure && job.AttemptCount < MaxDeliveryAttempts;
            context.DeadLetterQueues.Add(new DeadLetterQueue
            {
                TaskType = "OfficialExamGrading",
                FlowType = "OFFICIAL_EXAM",
                ManagedByRole = "examination_officer",
                CorrelationId = task.JobId,
                PayloadJson = JsonSerializer.Serialize(new OfficialExamGradingTask(task.JobId, task.SubmissionId)),
                ErrorMessage = exception.Message,
                RetryCount = job.AttemptCount,
                Status = canReplay ? "pending" : "abandoned",
                ResolutionNotes = isPermanentFailure ? permanentResolutionNotes : null,
                CreatedAt = now,
                NextRetryAt = canReplay ? now.Add(DlqReplayDelay) : null,
                LastAttemptAt = now
            });
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static void CompleteJob(GradingJob job, DateTime completedAt)
    {
        job.Status = "completed";
        job.LockedUntil = null;
        job.NextAttemptAt = null;
        job.LastError = null;
        job.UpdatedAt = completedAt;
        job.CompletedAt = completedAt;
    }

    private static List<AiEvaluationDetail> BuildDetails(
        IReadOnlyList<RubricCriterion> criteria,
        IReadOnlyList<GradingDetailDto> rawDetails,
        decimal fallbackOverallScore = 0m)
    {
        var details = new List<AiEvaluationDetail>(criteria.Count);
        var matchedByCriterionIndex = new GradingDetailDto?[criteria.Count];
        var usedRawIndices = new HashSet<int>();

        for (var index = 0; index < criteria.Count; index++)
        {
            var criterion = criteria[index];
            var matchedIdx = -1;

            for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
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
                for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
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
                matchedByCriterionIndex[index] = rawDetails[matchedIdx];
            }
        }

        var totalCriteriaMax = criteria.Sum(c => c.MaxScore);
        decimal runningAllocatedScore = 0m;

        for (var index = 0; index < criteria.Count; index++)
        {
            var criterion = criteria[index];
            var raw = matchedByCriterionIndex[index];
            if (raw is null && index < rawDetails.Count && !usedRawIndices.Contains(index))
            {
                usedRawIndices.Add(index);
                raw = rawDetails[index];
            }

            decimal score;
            if (rawDetails.Count > 0)
            {
                score = raw is null
                    ? 0m
                    : Math.Clamp(Math.Round(raw.Score, 2, MidpointRounding.AwayFromZero), 0m, criterion.MaxScore);
            }
            else if (totalCriteriaMax > 0m && fallbackOverallScore > 0m)
            {
                if (index == criteria.Count - 1)
                {
                    score = Math.Clamp(
                        Math.Round(fallbackOverallScore - runningAllocatedScore, 2, MidpointRounding.AwayFromZero),
                        0m,
                        criterion.MaxScore);
                }
                else
                {
                    score = Math.Clamp(
                        Math.Round(fallbackOverallScore * (criterion.MaxScore / totalCriteriaMax), 2, MidpointRounding.AwayFromZero),
                        0m,
                        criterion.MaxScore);
                    runningAllocatedScore += score;
                }
            }
            else
            {
                score = 0m;
            }

            details.Add(new AiEvaluationDetail
            {
                CriterionId = criterion.Id,
                Score = score,
                Comment = !string.IsNullOrWhiteSpace(raw?.Comment)
                    ? raw.Comment
                    : $"Score {score:0.00}/{criterion.MaxScore:0.00} for {criterion.CriterionName}."
            });
        }

        return details;
    }

    internal static string ExtractRecoveredTranscriptFromPronunciation(PronunciationAssessmentSnapshot? snapshot)
    {
        if (snapshot?.Words is null || snapshot.Words.Count == 0)
        {
            return string.Empty;
        }

        var words = snapshot.Words
            .Where(w => !string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(w.Word))
            .Select(w => w.Word.Trim())
            .ToArray();

        return words.Length > 0 ? string.Join(" ", words) : string.Empty;
    }

    /// <summary>
    /// Độ tin cậy cho transcript được phục hồi từ Azure khi Whisper trả rỗng: trung bình AccuracyScore (0..100 -> 0..1)
    /// của các từ Azure nhận ra. Có từ bị Azure gắn lỗi (Mispronunciation/Insertion...) thì chặn dưới ngưỡng 0.70
    /// để WordReadingPolicy chuyển cho Giảng viên nghe lại thay vì tự chấm.
    /// </summary>
    internal static decimal? ResolveRecoveredTranscriptConfidence(PronunciationAssessmentSnapshot? snapshot)
    {
        if (snapshot?.Words is null)
        {
            return null;
        }

        var recognized = snapshot.Words
            .Where(w => !string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(w.Word))
            .ToList();
        if (recognized.Count == 0)
        {
            return null;
        }

        var confidence = Math.Clamp(recognized.Average(w => w.AccuracyScore) / 100m, 0m, 1m);
        var hasFlaggedWord = recognized.Any(w =>
            !string.IsNullOrWhiteSpace(w.ErrorType)
            && !string.Equals(w.ErrorType, "None", StringComparison.OrdinalIgnoreCase));
        return hasFlaggedWord ? Math.Min(confidence, 0.69m) : confidence;
    }

    internal static string? MergeSuspiciousReasons(params string?[] reasons)
    {
        if (reasons is null || reasons.Length == 0)
        {
            return null;
        }

        var merged = new List<string>();
        foreach (var raw in reasons)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            foreach (var part in raw.Split('|', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (string.IsNullOrWhiteSpace(part))
                {
                    continue;
                }

                if (!merged.Any(existing =>
                        string.Equals(existing, part, StringComparison.OrdinalIgnoreCase)
                        || existing.Contains(part, StringComparison.OrdinalIgnoreCase)))
                {
                    merged.Add(part);
                }
            }
        }

        return merged.Count > 0 ? string.Join(" | ", merged) : null;
    }
}
