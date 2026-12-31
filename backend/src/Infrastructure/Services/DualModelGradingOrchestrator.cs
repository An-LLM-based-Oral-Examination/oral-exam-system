using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Infrastructure.Services;

public sealed class DualModelGradingOrchestrator : IAiGradingService, IAudioNativeGradingService
{
    private readonly GeminiAiGradingService _geminiService;
    private readonly ICrossFamilyJudgeClient _crossFamilyJudge;
    private readonly DualModelGradingOptions _options;
    private readonly ILogger<DualModelGradingOrchestrator> _logger;
    private readonly Func<double> _randomSampleProvider;
    private readonly IConfiguration? _configuration;

    public DualModelGradingOrchestrator(
        GeminiAiGradingService geminiService,
        ICrossFamilyJudgeClient crossFamilyJudge,
        IOptions<DualModelGradingOptions> options,
        ILogger<DualModelGradingOrchestrator>? logger = null,
        Func<double>? randomSampleProvider = null,
        IConfiguration? configuration = null)
    {
        _geminiService = geminiService ?? throw new ArgumentNullException(nameof(geminiService));
        _crossFamilyJudge = crossFamilyJudge ?? throw new ArgumentNullException(nameof(crossFamilyJudge));
        _options = options?.Value ?? throw new ArgumentNullException(nameof(options));
        _logger = logger ?? NullLogger<DualModelGradingOrchestrator>.Instance;
        _randomSampleProvider = randomSampleProvider ?? DefaultRandomSampleProvider;
        _configuration = configuration;
    }

    public Task<AiGradingResult> GradeAnswerAsync(
        AiGradingRequest request,
        CancellationToken cancellationToken = default) =>
        GradeCoreAsync(request, studentAudioBase64: null, studentAudioMimeType: null, cancellationToken);

    public Task<AiGradingResult> GradeAudioNativeAsync(
        AiGradingRequest request,
        string audioBase64,
        string audioMimeType,
        CancellationToken cancellationToken = default) =>
        GradeCoreAsync(request, audioBase64, audioMimeType, cancellationToken);

    private async Task<AiGradingResult> GradeCoreAsync(
        AiGradingRequest request,
        string? studentAudioBase64,
        string? studentAudioMimeType,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        var hasAudioNativePayload = !string.IsNullOrWhiteSpace(studentAudioBase64)
            && !string.IsNullOrWhiteSpace(studentAudioMimeType);

        // Step 0A: Backward-compatible passthrough for MF-01/02/05 or when flag/key is disabled.
        if (!request.EnableCrossFamilyCouncil || !_options.Enabled || !_crossFamilyJudge.IsConfigured)
        {
            var effectiveRequest = request.EnableCrossFamilyCouncil && request.StrictSingleModel
                ? CloneForSingleModelFallback(request)
                : request;
            var singleResult = hasAudioNativePayload
                ? await _geminiService.GradeAudioNativeAsync(effectiveRequest, studentAudioBase64!, studentAudioMimeType!, cancellationToken)
                : await _geminiService.GradeAnswerAsync(effectiveRequest, cancellationToken);
            return ApplyPronunciationAzureDiscrepancyGuard(singleResult, effectiveRequest);
        }

        // Step 0B: Zero-cost deterministic pre-check (0 LLM calls).
        var preCheckZero = CouncilPromptBuilder.TryBuildPreCheckZeroResult(request, hasAudioNativePayload);
        if (preCheckZero is not null)
        {
            return preCheckZero;
        }

        var sanitizedTranscript = CouncilPromptBuilder.SanitizeTranscriptForXml(request.Transcript);
        var hasNonEmptyTranscript = !string.IsNullOrWhiteSpace(sanitizedTranscript);

        // Khi Whisper STT trả rỗng trên bài AUDIO_NATIVE_RUBRIC nhưng có audio gốc cho Gemini Audio-Native,
        // không đưa chuỗi rỗng sang OpenAI Judge B (chỉ đọc text) mà chấm trực tiếp bằng Gemini Audio-Native và đánh dấu hậu kiểm.
        if (!hasNonEmptyTranscript
            && hasAudioNativePayload
            && (string.Equals(request.GradingMode, Domain.Enums.SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase)
                || string.Equals(request.GradingMode, Domain.Enums.SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase)))
        {
            var fallbackRequest = request.StrictSingleModel
                ? CloneForSingleModelFallback(request)
                : request;
            var audioOnlyResult = await _geminiService.GradeAudioNativeAsync(
                fallbackRequest,
                studentAudioBase64!,
                studentAudioMimeType!,
                cancellationToken);
            var guardedAudioOnly = ApplyPronunciationAzureDiscrepancyGuard(audioOnlyResult, fallbackRequest);
            return new AiGradingResult
            {
                Score = guardedAudioOnly.Score,
                ConfidenceScore = Math.Min(guardedAudioOnly.ConfidenceScore, 0.68m),
                IsSuspicious = true,
                SuspiciousReason = AppendReason(
                    guardedAudioOnly.SuspiciousReason,
                    "[WHISPER_EMPTY_AUDIO_NATIVE_FALLBACK] Whisper STT trả rỗng; đã chấm trực tiếp từ âm thanh gốc bằng Gemini Audio-Native và chuyển Giảng viên hậu kiểm."),
                CotTrace = guardedAudioOnly.CotTrace,
                Feedback = guardedAudioOnly.Feedback,
                FollowUpPrompt = null,
                Details = guardedAudioOnly.Details
            };
        }
        var isEnglishCourse = CouncilPromptBuilder.IsEnglishCourse(request);
        var attemptTimeout = _options.GetClampedAttemptTimeoutSeconds();
        var totalTimeout = _options.GetClampedTotalTimeoutSeconds();
        var geminiModels = _options.GetGeminiModelCandidates(_configuration);

        // Step 1: Parallel Round 1 Blind Grading (Task.WhenAll) + Two-Way Fail-Safe.
        // Judge A (Gemini) receives optional audio-native payload; Judge B (OpenAI) only ever receives transcript-only AiGradingRequest.
        var r1TaskA = CaptureJudgeExecutionAsync(
            () => _geminiService.GradeCouncilRound1Async(
                request,
                geminiModels,
                attemptTimeout,
                totalTimeout,
                studentAudioBase64,
                studentAudioMimeType,
                cancellationToken),
            cancellationToken);
        var r1TaskB = CaptureJudgeExecutionAsync(
            () => _crossFamilyJudge.GradeRound1Async(request, attemptTimeout, totalTimeout, cancellationToken),
            cancellationToken);

        await Task.WhenAll(r1TaskA, r1TaskB);
        cancellationToken.ThrowIfCancellationRequested();

        var (rawR1EvalA, errorA) = await r1TaskA;
        var (rawR1EvalB, errorB) = await r1TaskB;

        if (rawR1EvalA is null && rawR1EvalB is null)
        {
            var (preferredError, status) = SelectPreferredDualFailure(errorA, errorB);
            throw new HttpRequestException(
                $"Both Cross-Family AI Council judges failed in Round 1. Gemini={errorA?.Message}; OpenAI={errorB?.Message}",
                preferredError,
                status);
        }

        if (rawR1EvalA is not null && rawR1EvalB is null)
        {
            _logger.LogWarning(
                errorB,
                "OpenAI Judge B failed in Round 1; degrading cleanly to single-vendor Gemini ({ModelA}) with [DUAL_MODEL_DEGRADED].",
                rawR1EvalA.ModelUsed);
            var normalizedA = EnsureCouncilNormalizedEvaluation(rawR1EvalA, request, sanitizedTranscript, isEnglishCourse);
            return BuildDegradedSingleVendorResult(
                normalizedA,
                request,
                isGeminiDown: false,
                tag: "[DUAL_MODEL_DEGRADED]",
                reason: "[DUAL_MODEL_DEGRADED] Giám khảo OpenAI tạm thời không khả dụng; giữ kết quả đơn mô hình từ Gemini và chuyển Giảng viên hậu kiểm.",
                judgeLabel: $"JudgeA={normalizedA.ModelUsed}, JudgeB=UNAVAILABLE",
                r1Summary: FormattableString.Invariant($"R1(A={normalizedA.Result.Score:0.00}, B=N/A)"));
        }

        if (rawR1EvalA is null && rawR1EvalB is not null)
        {
            _logger.LogWarning(
                errorA,
                "Gemini Judge A failed in Round 1; degrading cleanly to single-vendor OpenAI ({ModelB}) with [DUAL_MODEL_DEGRADED_GEMINI_DOWN].",
                rawR1EvalB.ModelUsed);
            var normalizedB = EnsureCouncilNormalizedEvaluation(rawR1EvalB, request, sanitizedTranscript, isEnglishCourse);
            return BuildDegradedSingleVendorResult(
                normalizedB,
                request,
                isGeminiDown: true,
                tag: "[DUAL_MODEL_DEGRADED_GEMINI_DOWN]",
                reason: "[DUAL_MODEL_DEGRADED_GEMINI_DOWN] Giám khảo Gemini tạm thời không khả dụng; giữ kết quả đơn mô hình từ OpenAI và chuyển Giảng viên hậu kiểm.",
                judgeLabel: $"JudgeA=UNAVAILABLE, JudgeB={normalizedB.ModelUsed}",
                r1Summary: FormattableString.Invariant($"R1(A=N/A, B={normalizedB.Result.Score:0.00})"));
        }

        var r1EvalA = EnsureCouncilNormalizedEvaluation(rawR1EvalA!, request, sanitizedTranscript, isEnglishCourse);
        var r1EvalB = EnsureCouncilNormalizedEvaluation(rawR1EvalB!, request, sanitizedTranscript, isEnglishCourse);

        // Step 2: Hard C# Gate (Early-Exit, EnterRound2, or DirectLecturerEscalation).
        var r1Gate = AiGradingReliabilityEvaluator.EvaluateRound1Gate(
            request.Criteria,
            r1EvalA.Result.Score,
            r1EvalA.Result.Details,
            r1EvalA.Grounding,
            r1EvalB.Result.Score,
            r1EvalB.Result.Details,
            r1EvalB.Grounding,
            hasNonEmptyTranscript,
            sanitizedTranscript);

        var activeEvalA = r1EvalA;
        var activeEvalB = r1EvalB;
        CouncilConfidenceBranch branch;
        string statusTag;
        decimal deltaForConfidence;
        bool isSuspicious = false;
        string? suspiciousReason = null;
        Round2ConvergenceEvaluation? r2Convergence = null;

        switch (r1Gate.Decision)
        {
            case Round1GateDecision.DirectLecturerEscalation:
                statusTag = "[COUNCIL_ESCALATED]";
                branch = CouncilConfidenceBranch.EscalatedOrDiverged;
                deltaForConfidence = r1Gate.Delta1;
                isSuspicious = true;
                suspiciousReason = BuildEscalationReason(r1EvalA.Result.Score, r1EvalB.Result.Score, r1Gate);
                break;

            case Round1GateDecision.EarlyExit:
                statusTag = "[COUNCIL_R1_AGREEMENT]";
                branch = r1Gate.Delta1 <= 0.50m
                    ? CouncilConfidenceBranch.R1Agreement
                    : CouncilConfidenceBranch.R1Moderate;
                deltaForConfidence = r1Gate.Delta1;
                break;

            default:
                // Step 3: Score-Blind Anonymous Round 2 (Task.WhenAll).
                var contextForA = BuildScoreBlindRound2Context(r1Gate.DivergentCriteria, request.Criteria, r1EvalB.Result.Details);
                var contextForB = BuildScoreBlindRound2Context(r1Gate.DivergentCriteria, request.Criteria, r1EvalA.Result.Details);

                var r2TaskA = CaptureJudgeExecutionAsync(
                    () => _geminiService.GradeCouncilRound2Async(
                        request,
                        contextForA,
                        geminiModels,
                        attemptTimeout,
                        totalTimeout,
                        studentAudioBase64,
                        studentAudioMimeType,
                        cancellationToken),
                    cancellationToken);
                var r2TaskB = CaptureJudgeExecutionAsync(
                    () => _crossFamilyJudge.GradeRound2Async(request, contextForB, attemptTimeout, totalTimeout, cancellationToken),
                    cancellationToken);

                await Task.WhenAll(r2TaskA, r2TaskB);
                cancellationToken.ThrowIfCancellationRequested();

                var (rawR2EvalA, r2ErrorA) = await r2TaskA;
                var (rawR2EvalB, r2ErrorB) = await r2TaskB;

                if (rawR2EvalA is null || rawR2EvalB is null)
                {
                    _logger.LogWarning(
                        "Round 2 partial/dual failure (GeminiError={ErrorA}, OpenAiError={ErrorB}); retaining Round 1 scores with [ROUND2_PARTIAL_FAILURE].",
                        r2ErrorA?.Message,
                        r2ErrorB?.Message);
                    statusTag = "[ROUND2_PARTIAL_FAILURE]";
                    branch = CouncilConfidenceBranch.R2PartialFailure;
                    deltaForConfidence = r1Gate.Delta1;
                    isSuspicious = true;
                    suspiciousReason = "[ROUND2_PARTIAL_FAILURE] Round 2 gặp lỗi ở một hoặc cả hai giám khảo; giữ nguyên điểm Round 1 và yêu cầu Giảng viên hậu kiểm.";
                }
                else
                {
                    var normalizedR2A = EnsureCouncilNormalizedEvaluation(rawR2EvalA, request, sanitizedTranscript, isEnglishCourse);
                    var normalizedR2B = EnsureCouncilNormalizedEvaluation(rawR2EvalB, request, sanitizedTranscript, isEnglishCourse);

                    activeEvalA = LockNonDivergentRound1Details(
                        r1EvalA,
                        normalizedR2A,
                        r1Gate,
                        request,
                        sanitizedTranscript,
                        isEnglishCourse);
                    activeEvalB = LockNonDivergentRound1Details(
                        r1EvalB,
                        normalizedR2B,
                        r1Gate,
                        request,
                        sanitizedTranscript,
                        isEnglishCourse);

                    r2Convergence = AiGradingReliabilityEvaluator.EvaluateRound2Convergence(
                        r1EvalA.Result.Score,
                        r1EvalB.Result.Score,
                        activeEvalA.Result.Score,
                        activeEvalA.Grounding,
                        activeEvalB.Result.Score,
                        activeEvalB.Grounding,
                        hasNonEmptyTranscript);

                    deltaForConfidence = r2Convergence.Delta2;
                    if (r2Convergence.Converged)
                    {
                        statusTag = "[COUNCIL_R2_CONVERGED]";
                        branch = CouncilConfidenceBranch.R2Converged;
                    }
                    else
                    {
                        statusTag = "[COUNCIL_R2_DIVERGED]";
                        branch = CouncilConfidenceBranch.EscalatedOrDiverged;
                        isSuspicious = true;
                        suspiciousReason = r2Convergence.SuspiciousReason;
                    }
                }

                break;
        }

        // Step 4: Deterministic C# Score Finalization, Composite Confidence, FollowUp, 5% QA Sampling & CotTrace.
        var geminiFellBackToText = activeEvalA.Result.CotTrace?.Contains("[AUDIO_NATIVE_FALLBACK_TO_STT]", StringComparison.Ordinal) == true;
        var useAudioPronunciationWeight = hasAudioNativePayload
            && !geminiFellBackToText
            && (string.Equals(request.GradingMode, Domain.Enums.SlotGradingMode.AudioNativeRubric, StringComparison.OrdinalIgnoreCase)
                || string.Equals(request.GradingMode, Domain.Enums.SlotGradingMode.CrossBlockCheck, StringComparison.OrdinalIgnoreCase));

        var weighted = AiGradingReliabilityEvaluator.ComputeGroundingWeightedDetails(
            request.Criteria,
            activeEvalA.Result.Details,
            activeEvalA.Grounding,
            activeEvalB.Result.Details,
            activeEvalB.Grounding,
            preferAudioNativeJudgeForPronunciation: useAudioPronunciationWeight);

        var isBlockingSuspicious = isSuspicious;
        var (azureDiscrepant, azureDiscrepancyReason) = AiGradingReliabilityEvaluator.EvaluatePronunciationAzureDiscrepancy(
            request.Criteria,
            weighted.Details,
            request.PronunciationAssessment);
        if (azureDiscrepant && !string.IsNullOrWhiteSpace(azureDiscrepancyReason))
        {
            isSuspicious = true;
            suspiciousReason = AppendReason(suspiciousReason, azureDiscrepancyReason);
        }

        var finalScore = (request.Criteria is { Count: > 0 })
            ? weighted.TotalScore
            : Math.Clamp(
                Math.Round((weighted.WeightA * activeEvalA.Result.Score) + (weighted.WeightB * activeEvalB.Result.Score), 2, MidpointRounding.AwayFromZero),
                0.00m,
                10.00m);

        var finalConfidence = AiGradingReliabilityEvaluator.ComputeCouncilCompositeConfidence(
            branch: branch,
            rawConfidenceA: activeEvalA.RawLlmConfidence,
            rawConfidenceB: activeEvalB.RawLlmConfidence,
            groundingA: activeEvalA.Grounding,
            groundingB: activeEvalB.Grounding,
            delta: deltaForConfidence,
            sttConfidenceScore: request.SttConfidenceScore,
            transcriptEditRatio: request.TranscriptEditRatio);

        if (finalConfidence < 0.70m)
        {
            var qualityNote = BuildSttOrEditSuspiciousNote(request.SttConfidenceScore, request.TranscriptEditRatio);
            if (!isSuspicious)
            {
                suspiciousReason = AppendReason(suspiciousReason, qualityNote ?? "Độ tin cậy tổng hợp thấp (< 0.70), cần Giảng viên hậu kiểm.");
            }
            else if (qualityNote is not null)
            {
                suspiciousReason = AppendReason(suspiciousReason, qualityNote);
            }

            isSuspicious = true;
            isBlockingSuspicious = true;
        }

        // Compute Follow-Up prompt BEFORE 5% QA Random Sampling so sampled high-confidence answers
        // and answers flagged solely by [AZURE_PRONUNCIATION_DELTA] still keep follow-up questions.
        string? followUpPrompt = null;
        if (!isBlockingSuspicious && finalScore > 0.0m)
        {
            var weakestCriterion = FindWeakestCriterion(request.Criteria, weighted.Details);
            var candidatePrompt = !string.IsNullOrWhiteSpace(activeEvalA.Result.FollowUpPrompt)
                ? activeEvalA.Result.FollowUpPrompt
                : activeEvalB.Result.FollowUpPrompt;

            followUpPrompt = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                request.CourseCode,
                null,
                candidatePrompt,
                Math.Max(1, request.FollowUpIndex + 1),
                weakestCriterion?.Name,
                weakestCriterion?.Description,
                request.Criteria?.Select(c => c.Name),
                request.QuestionContent,
                null,
                request.Transcript,
                request.OriginalAnswerTranscript,
                request.PreviousFollowUpPrompts,
                academicProgramCode: request.AcademicProgramCode);
        }

        // 5% Random QA Sampling (preserves ConfidenceScore >= 0.85m and does not strip FollowUpPrompt).
        var clampedSampleRate = _options.GetClampedRandomQaSampleRate();
        if (!isSuspicious && finalConfidence >= 0.85m && clampedSampleRate > 0m)
        {
            var sampleRoll = _randomSampleProvider();
            if (sampleRoll < (double)clampedSampleRate)
            {
                isSuspicious = true;
                suspiciousReason = AppendReason(
                    suspiciousReason,
                    "[QA_RANDOM_SAMPLE] Bài thi được chọn ngẫu nhiên vào mẫu kiểm định chất lượng (5% QA sampling).");
            }
        }

        var r2TraceSegment = r2Convergence is not null
            ? FormattableString.Invariant($" | R2(A={activeEvalA.Result.Score:0.00}, B={activeEvalB.Result.Score:0.00}, Δ2={r2Convergence.Delta2:0.00}, ShiftA={r2Convergence.ShiftA:0.00}, ShiftB={r2Convergence.ShiftB:0.00})")
            : string.Empty;

        var round1Models = r2Convergence is null ? string.Empty
            : $" | R1Models(A={r1EvalA.ModelUsed}, B={r1EvalB.ModelUsed})";
        var councilTraceHeader =
            FormattableString.Invariant($"{statusTag} JudgeA={activeEvalA.ModelUsed}, JudgeB={activeEvalB.ModelUsed} | ") +
            FormattableString.Invariant($"R1(A={r1EvalA.Result.Score:0.00}, B={r1EvalB.Result.Score:0.00}, Δ1={r1Gate.Delta1:0.00}){r2TraceSegment}{round1Models} | ") +
            FormattableString.Invariant($"Weights({weighted.WeightA:0.00}/{weighted.WeightB:0.00}), FinalScore={finalScore:0.00}, Confidence={finalConfidence:0.00}, IsSuspicious={isSuspicious}");

        var fullCotTrace = BuildCombinedCotTrace(councilTraceHeader, activeEvalA.Result.CotTrace, activeEvalB.Result.CotTrace);

        // Step 5: Feedback Synthesizer (Feedback ONLY, anti-tamper, never throws).
        var synthesizedFeedback = await SynthesizeFeedbackSafeAsync(
            new FeedbackSynthesisRequest(
                GradingRequest: request,
                JudgeAResult: activeEvalA.Result,
                JudgeAModelUsed: activeEvalA.ModelUsed,
                JudgeBResult: activeEvalB.Result,
                JudgeBModelUsed: activeEvalB.ModelUsed,
                FinalScore: finalScore,
                ConfidenceScore: finalConfidence,
                IsSuspicious: isSuspicious,
                SuspiciousReason: suspiciousReason,
                WeightedDetails: weighted.Details),
            cancellationToken);

        return new AiGradingResult
        {
            Score = finalScore,
            ConfidenceScore = finalConfidence,
            IsSuspicious = isSuspicious,
            SuspiciousReason = suspiciousReason ?? string.Empty,
            CotTrace = fullCotTrace,
            Feedback = synthesizedFeedback,
            FollowUpPrompt = string.IsNullOrWhiteSpace(followUpPrompt) ? null : followUpPrompt,
            Details = weighted.Details
        };
    }

    private static double DefaultRandomSampleProvider() =>
        RandomNumberGenerator.GetInt32(0, 1_000_000) / 1_000_000.0;

    private static async Task<(CouncilJudgeEvaluation? Evaluation, Exception? Error)> CaptureJudgeExecutionAsync(
        Func<Task<CouncilJudgeEvaluation>> action,
        CancellationToken callerCancellationToken)
    {
        try
        {
            var result = await action();
            return (result, null);
        }
        catch (OperationCanceledException) when (callerCancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return (null, ex);
        }
    }

    private AiGradingResult BuildDegradedSingleVendorResult(
        CouncilJudgeEvaluation survivingEval,
        AiGradingRequest request,
        bool isGeminiDown,
        string tag,
        string reason,
        string judgeLabel,
        string r1Summary)
    {
        var confidence = AiGradingReliabilityEvaluator.ComputeCouncilCompositeConfidence(
            branch: CouncilConfidenceBranch.DegradedSingleVendor,
            rawConfidenceA: survivingEval.RawLlmConfidence,
            rawConfidenceB: null,
            groundingA: survivingEval.Grounding,
            groundingB: null,
            delta: 0.00m,
            sttConfidenceScore: request.SttConfidenceScore,
            transcriptEditRatio: request.TranscriptEditRatio);

        confidence = Math.Min(confidence, 0.68m);
        var suspiciousReason = AppendReason(survivingEval.Result.SuspiciousReason, reason);
        var (azureDiscrepant, azureReason) = AiGradingReliabilityEvaluator.EvaluatePronunciationAzureDiscrepancy(
            request.Criteria,
            survivingEval.Result.Details,
            request.PronunciationAssessment);
        if (azureDiscrepant
            && !string.IsNullOrWhiteSpace(azureReason)
            && (suspiciousReason is null || !suspiciousReason.Contains("[AZURE_PRONUNCIATION_DELTA]", StringComparison.Ordinal)))
        {
            suspiciousReason = AppendReason(suspiciousReason, azureReason);
        }
        var finalScore = survivingEval.Result.Score;
        var degradedWeights = isGeminiDown ? "0.00/1.00" : "1.00/0.00";
        var traceHeader = FormattableString.Invariant(
            $"{tag} {judgeLabel} | {r1Summary} | Weights({degradedWeights}), FinalScore={finalScore:0.00}, Confidence={confidence:0.00}, IsSuspicious=True");

        var cotTrace = string.IsNullOrWhiteSpace(survivingEval.Result.CotTrace)
            ? traceHeader
            : $"{traceHeader}\n{survivingEval.Result.CotTrace}";

        var feedback = string.IsNullOrWhiteSpace(survivingEval.Result.Feedback)
            ? (isGeminiDown
                ? "Đã chấm điểm tạm thời bằng mô hình dự phòng OpenAI do hệ thống Gemini gián đoạn; kết quả sẽ được Giảng viên hậu kiểm."
                : "Đã chấm điểm tạm thời bằng mô hình Gemini do hệ thống OpenAI gián đoạn; kết quả sẽ được Giảng viên hậu kiểm.")
            : survivingEval.Result.Feedback.Trim();

        var preservedFollowUpPrompt =
            string.Equals(request.QuestionArchetype, Domain.Enums.QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase)
            && finalScore > 0m
            && !survivingEval.Result.IsSuspicious
            && !string.IsNullOrWhiteSpace(survivingEval.Result.FollowUpPrompt)
                ? survivingEval.Result.FollowUpPrompt.Trim()
                : null;

        return new AiGradingResult
        {
            Score = finalScore,
            ConfidenceScore = confidence,
            IsSuspicious = true,
            SuspiciousReason = suspiciousReason,
            CotTrace = cotTrace,
            Feedback = feedback,
            FollowUpPrompt = preservedFollowUpPrompt,
            Details = survivingEval.Result.Details
        };
    }

    private static AiGradingResult ApplyPronunciationAzureDiscrepancyGuard(
        AiGradingResult result,
        AiGradingRequest request)
    {
        if (request.PronunciationAssessment is null)
        {
            return result;
        }

        if (!string.IsNullOrWhiteSpace(result.SuspiciousReason)
            && result.SuspiciousReason.Contains("[AZURE_PRONUNCIATION_DELTA]", StringComparison.Ordinal))
        {
            return result;
        }

        var (isDiscrepant, azureReason) = AiGradingReliabilityEvaluator.EvaluatePronunciationAzureDiscrepancy(
            request.Criteria,
            result.Details,
            request.PronunciationAssessment);
        if (!isDiscrepant || string.IsNullOrWhiteSpace(azureReason))
        {
            return result;
        }

        return new AiGradingResult
        {
            Score = result.Score,
            ConfidenceScore = result.ConfidenceScore,
            IsSuspicious = true,
            SuspiciousReason = AppendReason(result.SuspiciousReason, azureReason),
            CotTrace = result.CotTrace,
            Feedback = result.Feedback,
            FollowUpPrompt = result.FollowUpPrompt,
            Details = result.Details
        };
    }

    private static CouncilJudgeEvaluation EnsureCouncilNormalizedEvaluation(
        CouncilJudgeEvaluation evaluation,
        AiGradingRequest request,
        string sanitizedTranscript,
        bool isEnglishCourse)
    {
        if (evaluation.IsZeroRefusal)
        {
            return evaluation;
        }

        var normalized = AiGradingReliabilityEvaluator.NormalizeAdaptiveHybridDetails(
            request.Criteria,
            evaluation.Result.Details,
            evaluation.Result.Score,
            isEnglishCourse);

        evaluation.Result.Details = normalized.Details;
        evaluation.Result.Score = normalized.TotalScore;

        var grounding = evaluation.Grounding;
        if (grounding == default && normalized.Details.Any(d => d.Score > 0m))
        {
            grounding = AiGradingReliabilityEvaluator.EvaluateGrounding(
                sanitizedTranscript,
                normalized.Details,
                strictSingleModel: true);
        }

        return evaluation with { Grounding = grounding };
    }

    private static CrossFamilyRound2Context BuildScoreBlindRound2Context(
        IReadOnlyList<DivergentCriterionInfo> divergentCriteria,
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? otherJudgeDetails)
    {
        var evidences = new List<Round2DivergentEvidence>(divergentCriteria.Count);
        foreach (var div in divergentCriteria)
        {
            var matched = FindMatchingDetail(div.CriterionId, div.CriterionName, criteria, otherJudgeDetails);
            evidences.Add(new Round2DivergentEvidence(
                CriterionId: div.CriterionId,
                CriterionName: div.CriterionName,
                OtherJudgeEvidenceQuote: string.IsNullOrWhiteSpace(matched?.EvidenceQuote) ? null : matched!.EvidenceQuote!.Trim(),
                OtherJudgeMissingOrWrongPoints: string.IsNullOrWhiteSpace(matched?.MissingOrWrongPoints) ? null : matched!.MissingOrWrongPoints!.Trim()));
        }

        return new CrossFamilyRound2Context(evidences);
    }

    private static CouncilJudgeEvaluation LockNonDivergentRound1Details(
        CouncilJudgeEvaluation r1Eval,
        CouncilJudgeEvaluation r2Eval,
        Round1GateEvaluation r1Gate,
        AiGradingRequest request,
        string sanitizedTranscript,
        bool isEnglishCourse)
    {
        if (request.Criteria is null || request.Criteria.Count == 0)
        {
            return r2Eval;
        }

        var divergentIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var divergentNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var div in r1Gate.DivergentCriteria)
        {
            if (!string.IsNullOrWhiteSpace(div.CriterionId))
            {
                divergentIds.Add(div.CriterionId.Trim());
            }

            if (!string.IsNullOrWhiteSpace(div.CriterionName))
            {
                divergentNames.Add(div.CriterionName.Trim());
            }
        }

        var mergedDetails = new List<GradingDetailDto>(request.Criteria.Count);
        var totalCriteriaMax = 0m;
        var sumMerged = 0m;

        for (var i = 0; i < request.Criteria.Count; i++)
        {
            var criterion = request.Criteria[i];
            totalCriteriaMax += Math.Max(0m, criterion.MaxScore);

            var r1Detail = FindMatchingDetailByIndexFallback(criterion, i, r1Eval.Result.Details);
            var r2Detail = FindMatchingDetailByIndexFallback(criterion, i, r2Eval.Result.Details);

            var isDivergent = (!string.IsNullOrWhiteSpace(criterion.Id) && divergentIds.Contains(criterion.Id.Trim()))
                || (!string.IsNullOrWhiteSpace(criterion.Name) && divergentNames.Contains(criterion.Name.Trim()));
            var withinLockThreshold = !isDivergent;

            GradingDetailDto chosen;
            if (withinLockThreshold && r1Detail is not null)
            {
                chosen = new GradingDetailDto
                {
                    CriterionId = criterion.Id,
                    EvidenceQuote = r1Detail.EvidenceQuote,
                    MissingOrWrongPoints = r1Detail.MissingOrWrongPoints,
                    BandPercent = r1Detail.BandPercent,
                    Score = r1Detail.Score,
                    Comment = r1Detail.Comment
                };
            }
            else if (r2Detail is not null)
            {
                chosen = r2Detail;
            }
            else
            {
                chosen = r1Detail ?? new GradingDetailDto
                {
                    CriterionId = criterion.Id,
                    BandPercent = criterion.MaxScore <= 5.0m ? 0 : null,
                    Score = 0m,
                    Comment = isEnglishCourse
                        ? $"Chưa thể hiện được năng lực cho tiêu chí '{criterion.Name}'."
                        : $"Chưa trình bày được nội dung kiến thức của tiêu chí '{criterion.Name}'."
                };
            }

            mergedDetails.Add(chosen);
            sumMerged += chosen.Score;
        }

        var recomputedTotal = (totalCriteriaMax > 0.0m && totalCriteriaMax < 10.0m)
            ? Math.Clamp(Math.Round((sumMerged / totalCriteriaMax) * 10.0m, 2, MidpointRounding.AwayFromZero), 0.00m, 10.00m)
            : Math.Clamp(Math.Round(sumMerged, 2, MidpointRounding.AwayFromZero), 0.00m, 10.00m);

        r2Eval.Result.Details = mergedDetails;
        r2Eval.Result.Score = recomputedTotal;

        var grounding = !string.IsNullOrWhiteSpace(sanitizedTranscript)
            ? AiGradingReliabilityEvaluator.EvaluateGrounding(
                sanitizedTranscript,
                mergedDetails,
                strictSingleModel: true)
            : r2Eval.Grounding;

        return r2Eval with { Grounding = grounding };
    }

    private async Task<string> SynthesizeFeedbackSafeAsync(
        FeedbackSynthesisRequest synthRequest,
        CancellationToken cancellationToken)
    {
        if (_options.EnableFeedbackSynthesizer)
        {
            var synthTimeout = _options.GetClampedSynthesizerTimeoutSeconds();
            var (preferOpenAi, geminiSynthModel, openAiSynthModel) = ResolveSynthesizerSettings();

            if (preferOpenAi)
            {
                var openAiFeedback = await TrySynthesizeWithOpenAiAsync(synthRequest, openAiSynthModel, synthTimeout, cancellationToken);
                if (!string.IsNullOrWhiteSpace(openAiFeedback))
                {
                    return openAiFeedback;
                }

                var geminiFallback = await TrySynthesizeWithGeminiAsync(synthRequest, geminiSynthModel, synthTimeout, cancellationToken);
                if (!string.IsNullOrWhiteSpace(geminiFallback))
                {
                    return geminiFallback;
                }
            }
            else
            {
                var geminiFeedback = await TrySynthesizeWithGeminiAsync(synthRequest, geminiSynthModel, synthTimeout, cancellationToken);
                if (!string.IsNullOrWhiteSpace(geminiFeedback))
                {
                    return geminiFeedback;
                }

                var openAiFallback = await TrySynthesizeWithOpenAiAsync(synthRequest, openAiSynthModel, synthTimeout, cancellationToken);
                if (!string.IsNullOrWhiteSpace(openAiFallback))
                {
                    return openAiFallback;
                }
            }
        }

        // Fallback: Deterministic C# merge
        return BuildDeterministicMergedFeedback(synthRequest);
    }

    private (bool PreferOpenAi, string GeminiModel, string OpenAiModel) ResolveSynthesizerSettings()
    {
        var configuredFeedbackModel = !string.IsNullOrWhiteSpace(_options.FeedbackModel)
            ? _options.FeedbackModel
            : (_configuration?["AiGrading:DualModel:FeedbackModel"]
                ?? _configuration?["AiGrading__DualModel__FeedbackModel"]);
        var trimmedFeedbackModel = string.IsNullOrWhiteSpace(configuredFeedbackModel)
            ? null
            : configuredFeedbackModel.Trim();

        var feedbackIsOpenAi = trimmedFeedbackModel is not null
            && (trimmedFeedbackModel.StartsWith("gpt-", StringComparison.OrdinalIgnoreCase)
                || trimmedFeedbackModel.StartsWith("o1", StringComparison.OrdinalIgnoreCase)
                || trimmedFeedbackModel.StartsWith("o3", StringComparison.OrdinalIgnoreCase)
                || trimmedFeedbackModel.StartsWith("o4", StringComparison.OrdinalIgnoreCase));

        var preferOpenAi = _options.PreferOpenAiSynthesizer
            || (feedbackIsOpenAi
                && string.Equals(_options.SynthesizerOpenAiModel?.Trim(), "gpt-4.1-mini", StringComparison.OrdinalIgnoreCase));

        var geminiModel = !string.IsNullOrWhiteSpace(_options.SynthesizerGeminiModel)
            ? _options.SynthesizerGeminiModel.Trim()
            : null;
        if (trimmedFeedbackModel is not null
            && !feedbackIsOpenAi
            && (geminiModel is null || string.Equals(geminiModel, "gemini-3.5-flash-lite", StringComparison.OrdinalIgnoreCase)))
        {
            geminiModel = trimmedFeedbackModel;
        }

        if (string.IsNullOrWhiteSpace(geminiModel))
        {
            geminiModel = !string.IsNullOrWhiteSpace(_options.GeminiPrimaryModel)
                ? _options.GeminiPrimaryModel.Trim()
                : (_options.GetGeminiModelCandidates(_configuration).FirstOrDefault() ?? "gemini-3.5-flash-lite");
        }

        var openAiModel = !string.IsNullOrWhiteSpace(_options.SynthesizerOpenAiModel)
            ? _options.SynthesizerOpenAiModel.Trim()
            : null;
        if (trimmedFeedbackModel is not null
            && feedbackIsOpenAi
            && (openAiModel is null || string.Equals(openAiModel, "gpt-4.1-mini", StringComparison.OrdinalIgnoreCase)))
        {
            openAiModel = trimmedFeedbackModel;
        }

        openAiModel ??= "gpt-4.1-mini";
        return (preferOpenAi, geminiModel, openAiModel);
    }

    private async Task<string?> TrySynthesizeWithGeminiAsync(
        FeedbackSynthesisRequest synthRequest,
        string geminiSynthModel,
        int synthTimeout,
        CancellationToken cancellationToken)
    {
        try
        {
            var geminiFeedback = await _geminiService.SynthesizeFeedbackAsync(
                synthRequest,
                geminiSynthModel,
                synthTimeout,
                cancellationToken);
            return string.IsNullOrWhiteSpace(geminiFeedback) ? null : geminiFeedback.Trim();
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Gemini Feedback Synthesizer failed.");
            return null;
        }
    }

    private async Task<string?> TrySynthesizeWithOpenAiAsync(
        FeedbackSynthesisRequest synthRequest,
        string openAiSynthModel,
        int synthTimeout,
        CancellationToken cancellationToken)
    {
        try
        {
            var openAiFeedback = await _crossFamilyJudge.SynthesizeFeedbackAsync(
                synthRequest,
                openAiSynthModel,
                synthTimeout,
                cancellationToken);
            return string.IsNullOrWhiteSpace(openAiFeedback) ? null : openAiFeedback.Trim();
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "OpenAI Feedback Synthesizer failed.");
            return null;
        }
    }

    private static string BuildDeterministicMergedFeedback(FeedbackSynthesisRequest request)
    {
        var feedbackA = request.JudgeAResult.Feedback?.Trim();
        var feedbackB = request.JudgeBResult.Feedback?.Trim();

        var sb = new StringBuilder();
        if (!string.IsNullOrWhiteSpace(feedbackA))
        {
            sb.Append(feedbackA);
        }

        if (!string.IsNullOrWhiteSpace(feedbackB)
            && !string.Equals(feedbackA, feedbackB, StringComparison.OrdinalIgnoreCase))
        {
            if (sb.Length > 0)
            {
                sb.Append(' ');
            }

            sb.Append("Bổ sung nhận xét đối chiếu: ");
            sb.Append(feedbackB);
        }

        if (request.IsSuspicious && sb.Length > 0)
        {
            sb.Append(" (Bài làm được đánh dấu để Giảng viên hậu kiểm theo quy chế.)");
        }

        return sb.Length > 0
            ? sb.ToString()
            : $"Bài làm đạt {request.FinalScore:0.00}/10.00 điểm theo đánh giá của Hội đồng chấm thi.";
    }

    private static GradingDetailDto? FindMatchingDetail(
        string criterionId,
        string criterionName,
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? details)
    {
        if (details is null || details.Count == 0)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(criterionId))
        {
            var byId = details.FirstOrDefault(d =>
                string.Equals(d.CriterionId?.Trim(), criterionId.Trim(), StringComparison.OrdinalIgnoreCase));
            if (byId is not null)
            {
                return byId;
            }
        }

        if (!string.IsNullOrWhiteSpace(criterionName))
        {
            var byName = details.FirstOrDefault(d =>
                string.Equals(d.CriterionId?.Trim(), criterionName.Trim(), StringComparison.OrdinalIgnoreCase));
            if (byName is not null)
            {
                return byName;
            }
        }

        if (criteria is not null)
        {
            for (var i = 0; i < criteria.Count && i < details.Count; i++)
            {
                if (string.Equals(criteria[i].Id?.Trim(), criterionId?.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return details[i];
                }
            }
        }

        return null;
    }

    private static GradingDetailDto? FindMatchingDetailByIndexFallback(
        AiGradingCriterion criterion,
        int index,
        IReadOnlyList<GradingDetailDto>? details)
    {
        if (details is null || details.Count == 0)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(criterion.Id))
        {
            var byId = details.FirstOrDefault(d =>
                string.Equals(d.CriterionId?.Trim(), criterion.Id.Trim(), StringComparison.OrdinalIgnoreCase));
            if (byId is not null)
            {
                return byId;
            }
        }

        if (!string.IsNullOrWhiteSpace(criterion.Name))
        {
            var byName = details.FirstOrDefault(d =>
                string.Equals(d.CriterionId?.Trim(), criterion.Name.Trim(), StringComparison.OrdinalIgnoreCase));
            if (byName is not null)
            {
                return byName;
            }
        }

        return index >= 0 && index < details.Count ? details[index] : null;
    }

    private static AiGradingCriterion? FindWeakestCriterion(
        IReadOnlyList<AiGradingCriterion>? criteria,
        IReadOnlyList<GradingDetailDto>? details)
    {
        if (criteria is null || criteria.Count == 0)
        {
            return null;
        }

        if (details is null || details.Count == 0)
        {
            return criteria[0];
        }

        AiGradingCriterion? weakest = null;
        var lowestRatio = decimal.MaxValue;

        for (var i = 0; i < criteria.Count; i++)
        {
            var c = criteria[i];
            var matched = FindMatchingDetailByIndexFallback(c, i, details);
            var ratio = c.MaxScore > 0m && matched is not null
                ? matched.Score / c.MaxScore
                : 0m;
            if (ratio < lowestRatio)
            {
                lowestRatio = ratio;
                weakest = c;
            }
        }

        return weakest ?? criteria[0];
    }

    private static string BuildEscalationReason(decimal scoreA, decimal scoreB, Round1GateEvaluation gate)
    {
        var reasons = new List<string>(2);
        if (gate.Delta1 >= AiGradingReliabilityEvaluator.CouncilEscalationDeltaThreshold)
        {
            reasons.Add($"chênh lệch điểm Round 1 lớn (Δ1={gate.Delta1:0.00} >= {AiGradingReliabilityEvaluator.CouncilEscalationDeltaThreshold:0.00})");
        }

        if (gate.CrossedPassFail)
        {
            reasons.Add($"khác ngưỡng đạt/rớt 5.0 ({scoreA:0.00} vs {scoreB:0.00})");
        }

        return $"Hội đồng chuyển thẳng Giảng viên hậu kiểm ở Round 1 do {string.Join(" và ", reasons)}.";
    }

    private static string? BuildSttOrEditSuspiciousNote(decimal? sttConfidenceScore, decimal? transcriptEditRatio)
    {
        if (sttConfidenceScore.HasValue && sttConfidenceScore.Value < 0.60m)
        {
            return $"Độ tin cậy nhận dạng giọng nói STT thấp ({sttConfidenceScore.Value:0.00} < 0.60), cần Giảng viên hậu kiểm.";
        }

        if (transcriptEditRatio.HasValue && transcriptEditRatio.Value > 0.30m)
        {
            return $"Tỷ lệ chỉnh sửa transcript cao ({transcriptEditRatio.Value:0.00} > 0.30), cần Giảng viên hậu kiểm.";
        }

        return null;
    }

    private static string BuildCombinedCotTrace(string header, string? cotA, string? cotB)
    {
        var sb = new StringBuilder(header);
        if (!string.IsNullOrWhiteSpace(cotA))
        {
            sb.Append("\n[JudgeA] ").Append(cotA.Trim());
        }

        if (!string.IsNullOrWhiteSpace(cotB))
        {
            sb.Append("\n[JudgeB] ").Append(cotB.Trim());
        }

        return sb.ToString();
    }

    private static string AppendReason(string? existing, string addition)
    {
        if (string.IsNullOrWhiteSpace(existing))
        {
            return addition;
        }

        if (existing.Contains(addition, StringComparison.OrdinalIgnoreCase))
        {
            return existing;
        }

        return $"{existing.Trim()} | {addition}";
    }

    private static HttpStatusCode? ExtractHttpStatusCode(Exception? ex) =>
        ex is HttpRequestException httpEx ? httpEx.StatusCode : null;

    private static bool IsTransientFailure(Exception? ex, HttpStatusCode? status)
    {
        if (status is HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout)
        {
            return true;
        }

        if (status.HasValue && (int)status.Value >= 500)
        {
            return true;
        }

        return ex is TimeoutException or TaskCanceledException
            || ex?.GetType().Name.Contains("Timeout", StringComparison.OrdinalIgnoreCase) == true
            || (ex is HttpRequestException && status is null);
    }

    private static (Exception? PreferredError, HttpStatusCode Status) SelectPreferredDualFailure(
        Exception? errorA,
        Exception? errorB)
    {
        var statusA = ExtractHttpStatusCode(errorA);
        var statusB = ExtractHttpStatusCode(errorB);
        var transientA = IsTransientFailure(errorA, statusA);
        var transientB = IsTransientFailure(errorB, statusB);

        if (transientA && !transientB)
        {
            return (errorA, statusA ?? HttpStatusCode.ServiceUnavailable);
        }

        if (transientB && !transientA)
        {
            return (errorB, statusB ?? HttpStatusCode.ServiceUnavailable);
        }

        return (errorA ?? errorB, statusA ?? statusB ?? HttpStatusCode.ServiceUnavailable);
    }

    private static AiGradingRequest CloneForSingleModelFallback(AiGradingRequest source) => new()
    {
        Transcript = source.Transcript,
        QuestionContent = source.QuestionContent,
        SampleAnswer = source.SampleAnswer,
        CourseCode = source.CourseCode,
        QuestionImageUrl = source.QuestionImageUrl,
        QuestionImageDescription = source.QuestionImageDescription,
        QuestionImageBase64 = source.QuestionImageBase64,
        QuestionImageMimeType = source.QuestionImageMimeType,
        IsFollowUp = source.IsFollowUp,
        FollowUpPrompt = source.FollowUpPrompt,
        FollowUpIndex = source.FollowUpIndex,
        OriginalAnswerTranscript = source.OriginalAnswerTranscript,
        PreviousFollowUpPrompts = source.PreviousFollowUpPrompts,
        Criteria = source.Criteria,
        ThrowOnTransientFailure = source.ThrowOnTransientFailure,
        StrictSingleModel = false,
        EnableBorderlineDualPass = source.EnableBorderlineDualPass,
        EnableCrossFamilyCouncil = source.EnableCrossFamilyCouncil,
        SttConfidenceScore = source.SttConfidenceScore,
        TranscriptEditRatio = source.TranscriptEditRatio,
        GradingMode = source.GradingMode,
        QuestionArchetype = source.QuestionArchetype,
        CrossBlockSourceText = source.CrossBlockSourceText,
        CrossBlockSourcePrompt = source.CrossBlockSourcePrompt,
        SlotScoringRuleNotes = source.SlotScoringRuleNotes,
        ClozeMissingEndingScorePercent = source.ClozeMissingEndingScorePercent,
        ClozeFullCreditAccuracyThreshold = source.ClozeFullCreditAccuracyThreshold,
        PronunciationAssessment = source.PronunciationAssessment
    };
}
