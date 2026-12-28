using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Resilience;
using Polly.CircuitBreaker;

namespace OralExamination.Infrastructure.Services;

public sealed class OpenAiGradingJudgeClient : ICrossFamilyJudgeClient
{
    public const string ProviderName = "openai";
    public const string DefaultBaseUrl = "https://api.openai.com/v1/chat/completions";
    public const string DefaultGradingModel = "gpt-5-mini";
    public const string DefaultSynthesizerModel = "gpt-4.1-mini";

    private static readonly TimeSpan CooldownDuration = TimeSpan.FromSeconds(45);
    private static readonly SemaphoreSlim OpenAiBulkhead = new(24, 24);
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly object GradingResponseFormat = new
    {
        type = "json_schema",
        json_schema = new
        {
            name = "oral_exam_grading_result",
            strict = true,
            schema = new
            {
                type = "object",
                additionalProperties = false,
                properties = new
                {
                    CotTrace = new { type = "string" },
                    Details = new
                    {
                        type = "array",
                        items = new
                        {
                            type = "object",
                            additionalProperties = false,
                            properties = new
                            {
                                CriterionId = new { type = "string" },
                                EvidenceQuote = new { type = new[] { "string", "null" } },
                                MissingOrWrongPoints = new { type = new[] { "string", "null" } },
                                BandPercent = new { type = new[] { "integer", "null" } },
                                Score = new { type = "number" },
                                Comment = new { type = "string" }
                            },
                            required = new[] { "CriterionId", "EvidenceQuote", "MissingOrWrongPoints", "BandPercent", "Score", "Comment" }
                        }
                    },
                    Score = new { type = "number" },
                    ConfidenceScore = new { type = "number" },
                    IsSuspicious = new { type = "boolean" },
                    SuspiciousReason = new { type = new[] { "string", "null" } },
                    Feedback = new { type = "string" },
                    FollowUpPrompt = new { type = new[] { "string", "null" } }
                },
                required = new[] { "CotTrace", "Details", "Score", "ConfidenceScore", "IsSuspicious", "SuspiciousReason", "Feedback", "FollowUpPrompt" }
            }
        }
    };

    private static readonly object SynthesizerResponseFormat = new
    {
        type = "json_schema",
        json_schema = new
        {
            name = "oral_exam_feedback_synthesis",
            strict = true,
            schema = new
            {
                type = "object",
                additionalProperties = false,
                properties = new
                {
                    Feedback = new { type = "string" }
                },
                required = new[] { "Feedback" }
            }
        }
    };

    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<OpenAiGradingJudgeClient> _logger;
    private readonly ProviderKeyHealthTracker _keyHealthTracker;
    private readonly Func<string, CancellationToken, Task<IPAddress[]>>? _dnsResolver;
    private readonly IReadOnlyList<string>? _localUploadRoots;
    private readonly bool _hasResilienceHandler;
    private readonly string _baseUrl;
    private readonly IReadOnlyList<string> _candidateKeys;
    private readonly IReadOnlyList<string> _gradingModelCandidates;
    private readonly string _synthesizerModel;
    private readonly string _reasoningEffort;
    private readonly int _maxCompletionTokens;
    private readonly TimeSpan _outerDefensiveTimeout;

    public OpenAiGradingJudgeClient(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<OpenAiGradingJudgeClient>? logger = null,
        ProviderKeyHealthTracker? keyHealthTracker = null,
        Func<string, CancellationToken, Task<IPAddress[]>>? dnsResolver = null,
        IReadOnlyList<string>? localUploadRoots = null,
        ExternalDependencyResilience? resilience = null)
    {
        _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _logger = logger ?? NullLogger<OpenAiGradingJudgeClient>.Instance;
        _keyHealthTracker = keyHealthTracker ?? new ProviderKeyHealthTracker();
        _dnsResolver = dnsResolver;
        _localUploadRoots = localUploadRoots;
        _hasResilienceHandler = resilience is not null;

        var configuredBaseUrl = FirstNonWhiteSpace(
            configuration["OpenAi:BaseUrl"],
            configuration["OpenAi__BaseUrl"],
            Environment.GetEnvironmentVariable("OPENAI_BASE_URL"));
        _baseUrl = string.IsNullOrWhiteSpace(configuredBaseUrl) ? DefaultBaseUrl : configuredBaseUrl.Trim();

        _candidateKeys = LoadCandidateKeys(configuration);
        _gradingModelCandidates = LoadGradingModelCandidates(configuration);

        var configuredSynth = FirstNonWhiteSpace(
            configuration["OpenAi:SynthesizerModel"],
            configuration["OpenAi__SynthesizerModel"]);
        _synthesizerModel = string.IsNullOrWhiteSpace(configuredSynth) ? DefaultSynthesizerModel : configuredSynth.Trim();

        var configuredReasoningEffort = FirstNonWhiteSpace(
            configuration["OpenAi:ReasoningEffort"],
            configuration["OpenAi__ReasoningEffort"],
            Environment.GetEnvironmentVariable("OPENAI_REASONING_EFFORT"));
        _reasoningEffort = DualModelGradingOptions.NormalizeThinkingLevel(configuredReasoningEffort);

        var configuredMaxTokens = FirstNonWhiteSpace(
            configuration["OpenAi:MaxCompletionTokens"],
            configuration["OpenAi__MaxCompletionTokens"],
            Environment.GetEnvironmentVariable("OPENAI_MAX_COMPLETION_TOKENS"));
        _maxCompletionTokens = int.TryParse(configuredMaxTokens, out var parsedMaxTokens)
            ? Math.Clamp(parsedMaxTokens, 512, 16384)
            : 6144;

        _outerDefensiveTimeout = ExternalDependencyResilience.ResolveOuterDefensiveTimeout(configuration, ExternalDependency.OpenAi);
    }

    public bool IsConfigured =>
        _candidateKeys.Count > 0
        && Uri.TryCreate(_baseUrl, UriKind.Absolute, out var uri)
        && (string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            || string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase));

    public static bool IsReasoningModel(string? modelName)
    {
        if (string.IsNullOrWhiteSpace(modelName))
        {
            return false;
        }

        var normalized = modelName.Trim();
        var slashIndex = normalized.LastIndexOf('/');
        if (slashIndex >= 0 && slashIndex < normalized.Length - 1)
        {
            normalized = normalized[(slashIndex + 1)..];
        }

        return normalized.StartsWith("gpt-5", StringComparison.OrdinalIgnoreCase)
            || normalized.StartsWith("o1", StringComparison.OrdinalIgnoreCase)
            || normalized.StartsWith("o3", StringComparison.OrdinalIgnoreCase)
            || normalized.StartsWith("o4", StringComparison.OrdinalIgnoreCase);
    }

    public Task<CouncilJudgeEvaluation> GradeRound1Async(
        AiGradingRequest request,
        int attemptTimeoutSeconds,
        int totalTimeoutSeconds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var sanitizedTranscript = CouncilPromptBuilder.SanitizeTranscriptForXml(request.Transcript);
        var isEnglishCourse = CouncilPromptBuilder.IsEnglishCourse(request);
        var prompt = CouncilPromptBuilder.BuildRound1Prompt(request, sanitizedTranscript, isEnglishCourse);
        return ExecuteGradingCouncilAsync(
            request,
            prompt,
            sanitizedTranscript,
            attemptTimeoutSeconds,
            totalTimeoutSeconds,
            cancellationToken);
    }

    public Task<CouncilJudgeEvaluation> GradeRound2Async(
        AiGradingRequest request,
        CrossFamilyRound2Context round2Context,
        int attemptTimeoutSeconds,
        int totalTimeoutSeconds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(round2Context);
        var sanitizedTranscript = CouncilPromptBuilder.SanitizeTranscriptForXml(request.Transcript);
        var isEnglishCourse = CouncilPromptBuilder.IsEnglishCourse(request);
        var prompt = CouncilPromptBuilder.BuildRound2Prompt(request, round2Context, sanitizedTranscript, isEnglishCourse);
        return ExecuteGradingCouncilAsync(
            request,
            prompt,
            sanitizedTranscript,
            attemptTimeoutSeconds,
            totalTimeoutSeconds,
            cancellationToken);
    }

    public async Task<string?> SynthesizeFeedbackAsync(
        FeedbackSynthesisRequest request,
        string? modelName,
        int timeoutSeconds,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!IsConfigured)
        {
            return null;
        }

        var targetModel = string.IsNullOrWhiteSpace(modelName) ? _synthesizerModel : modelName.Trim();
        var prompt = CouncilPromptBuilder.BuildFeedbackSynthesisPrompt(request);
        var effectiveTimeout = Math.Clamp(timeoutSeconds, 1, 60);
        using var totalBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        totalBudgetCts.CancelAfter(TimeSpan.FromSeconds(effectiveTimeout));

        var keys = _keyHealthTracker.GetRoundRobinOrder(ProviderName, _candidateKeys, targetModel);
        foreach (var apiKey in keys)
        {
            if (totalBudgetCts.IsCancellationRequested)
            {
                break;
            }

            try
            {
                var payloadJson = BuildChatCompletionPayloadJson(
                    targetModel,
                    prompt,
                    resolvedImageUrl: null,
                    isSynthesizer: true,
                    includeReasoningEffort: IsReasoningModel(targetModel));

                using var response = await SendSingleRequestAsync(
                    apiKey,
                    payloadJson,
                    effectiveTimeout,
                    effectiveTimeout,
                    totalBudgetCts.Token);

                if (response.IsSuccessStatusCode)
                {
                    var rawBody = await response.Content.ReadAsStringAsync(totalBudgetCts.Token);
                    var content = TryExtractMessageContent(rawBody);
                    if (!string.IsNullOrWhiteSpace(content))
                    {
                        var feedback = CouncilPromptBuilder.ParseSynthesizerFeedbackJson(content);
                        if (!string.IsNullOrWhiteSpace(feedback))
                        {
                            return feedback;
                        }
                    }

                    continue;
                }

                await HandleNonSuccessResponseAsync(response, apiKey, targetModel, totalBudgetCts.Token);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (OperationCanceledException)
            {
                _keyHealthTracker.MarkCooldown(ProviderName, apiKey, targetModel, CooldownDuration);
                break;
            }
            catch (HttpRequestException ex) when (ex.InnerException is BrokenCircuitException)
            {
                _logger.LogWarning(ex, "OpenAI circuit open during feedback synthesis.");
                break;
            }
            catch (HttpRequestException ex)
            {
                HandleHttpRequestException(ex, apiKey, targetModel);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    "OpenAI feedback synthesis failed unexpectedly on model {Model}: {Message}",
                    targetModel,
                    ProviderKeyHealthTracker.RedactApiKeys(ex.Message));
            }
        }

        return null;
    }

    private async Task<CouncilJudgeEvaluation> ExecuteGradingCouncilAsync(
        AiGradingRequest request,
        string prompt,
        string sanitizedTranscript,
        int attemptTimeoutSeconds,
        int totalTimeoutSeconds,
        CancellationToken cancellationToken)
    {
        if (!IsConfigured)
        {
            throw new HttpRequestException(
                "OpenAI Judge B is not configured (missing valid OpenAI API key or BaseUrl).",
                null,
                HttpStatusCode.ServiceUnavailable);
        }

        var clampedAttemptSeconds = Math.Clamp(attemptTimeoutSeconds, 5, 120);
        var clampedTotalSeconds = Math.Clamp(totalTimeoutSeconds, 10, 300);

        var resolvedImage = await QuestionImageAttachmentHelper.ResolveForOpenAiAsync(
            request,
            _logger,
            _dnsResolver,
            _localUploadRoots,
            cancellationToken);

        using var totalBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        totalBudgetCts.CancelAfter(TimeSpan.FromSeconds(clampedTotalSeconds));

        string lastError = "Tất cả OpenAI API Key và model dự phòng đều thất bại.";
        HttpStatusCode? lastTransientStatusCode = null;
        HttpStatusCode? lastObservedStatusCode = null;

        foreach (var model in _gradingModelCandidates)
        {
            if (totalBudgetCts.IsCancellationRequested)
            {
                break;
            }

            var moveToNextModel = false;
            var keysForModel = _keyHealthTracker.GetRoundRobinOrder(ProviderName, _candidateKeys, model);
            foreach (var apiKey in keysForModel)
            {
                if (moveToNextModel || totalBudgetCts.IsCancellationRequested)
                {
                    break;
                }

                var useReasoningEffort = IsReasoningModel(model);
                var strippedReasoningEffort = false;

                for (var attempt = 0; attempt < 2; attempt++)
                {
                    if (totalBudgetCts.IsCancellationRequested)
                    {
                        break;
                    }

                    try
                    {
                        var payloadJson = BuildChatCompletionPayloadJson(
                            model,
                            prompt,
                            resolvedImage?.OpenAiImageUrl,
                            isSynthesizer: false,
                            includeReasoningEffort: useReasoningEffort);

                        using var response = await SendSingleRequestAsync(
                            apiKey,
                            payloadJson,
                            clampedAttemptSeconds,
                            clampedTotalSeconds,
                            totalBudgetCts.Token);

                        if (response.IsSuccessStatusCode)
                        {
                            var body = await response.Content.ReadAsStringAsync(totalBudgetCts.Token);
                            var content = TryExtractMessageContent(body);
                            if (string.IsNullOrWhiteSpace(content))
                            {
                                lastError = $"OpenAI returned empty content for model {model}.";
                                lastTransientStatusCode ??= HttpStatusCode.BadGateway;
                                break;
                            }

                            AiGradingResult? parsed;
                            try
                            {
                                parsed = CouncilPromptBuilder.ParseCleanAiGradingJson(content);
                            }
                            catch (JsonException jsonEx)
                            {
                                lastError = $"OpenAI returned invalid JSON for model {model}: {jsonEx.Message}";
                                lastTransientStatusCode ??= HttpStatusCode.BadGateway;
                                _logger.LogWarning(jsonEx, "OpenAI returned malformed grading JSON on model {Model}.", model);
                                break;
                            }

                            if (parsed is null)
                            {
                                lastError = $"OpenAI deserialized null grading result for model {model}.";
                                lastTransientStatusCode ??= HttpStatusCode.BadGateway;
                                break;
                            }

                            return CouncilPromptBuilder.EvaluateCouncilResponse(
                                parsed,
                                request,
                                sanitizedTranscript,
                                GradingModelIdentity.Read(body, "model", model));
                        }

                        var statusCode = response.StatusCode;
                        lastObservedStatusCode = statusCode;
                        var errorBody = await response.Content.ReadAsStringAsync(totalBudgetCts.Token);

                        if (statusCode == HttpStatusCode.BadRequest
                            && useReasoningEffort
                            && !strippedReasoningEffort
                            && errorBody.Contains("reasoning_effort", StringComparison.OrdinalIgnoreCase))
                        {
                            strippedReasoningEffort = true;
                            useReasoningEffort = false;
                            _logger.LogWarning(
                                "OpenAI returned HTTP 400 mentioning reasoning_effort on model {Model}; stripping reasoning_effort and retrying.",
                                model);
                            continue;
                        }

                        if (statusCode == HttpStatusCode.NotFound
                            || errorBody.Contains("model_not_found", StringComparison.OrdinalIgnoreCase)
                            || errorBody.Contains("does not exist", StringComparison.OrdinalIgnoreCase))
                        {
                            lastError = $"OpenAI HTTP {(int)statusCode} ({model}): {Truncate(ProviderKeyHealthTracker.RedactApiKeys(errorBody), 300)}";
                            _logger.LogWarning(
                                "OpenAI model {Model} is unavailable (HTTP {StatusCode}); advancing immediately to next fallback model.",
                                model,
                                (int)statusCode);
                            moveToNextModel = true;
                            break;
                        }

                        var failureDisposition = ClassifyAndTrackFailure(statusCode, errorBody, apiKey, model);
                        lastError = $"OpenAI HTTP {(int)statusCode} ({model}): {Truncate(ProviderKeyHealthTracker.RedactApiKeys(errorBody), 300)}";
                        if (failureDisposition.TransientStatus.HasValue)
                        {
                            lastTransientStatusCode = failureDisposition.TransientStatus.Value;
                        }

                        break;
                    }
                    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                    {
                        throw;
                    }
                    catch (OperationCanceledException) when (totalBudgetCts.IsCancellationRequested)
                    {
                        lastError = $"OpenAI grading exceeded total timeout budget ({clampedTotalSeconds}s) on model {model}.";
                        lastTransientStatusCode ??= HttpStatusCode.RequestTimeout;
                        lastObservedStatusCode ??= HttpStatusCode.RequestTimeout;
                        break;
                    }
                    catch (OperationCanceledException)
                    {
                        _keyHealthTracker.MarkCooldown(ProviderName, apiKey, model, CooldownDuration);
                        lastError = $"OpenAI attempt timed out after {clampedAttemptSeconds}s on model {model}.";
                        lastTransientStatusCode = HttpStatusCode.RequestTimeout;
                        lastObservedStatusCode = HttpStatusCode.RequestTimeout;
                        _logger.LogWarning("OpenAI attempt timed out after {TimeoutSeconds}s on model {Model}; rotating key.", clampedAttemptSeconds, model);
                        break;
                    }
                    catch (HttpRequestException ex) when (ex.InnerException is BrokenCircuitException)
                    {
                        _logger.LogWarning(ex, "OpenAI circuit breaker open on model {Model}.", model);
                        throw new HttpRequestException(
                            $"OpenAI Judge B circuit breaker is open ({model}).",
                            ex,
                            HttpStatusCode.ServiceUnavailable);
                    }
                    catch (HttpRequestException ex)
                    {
                        lastObservedStatusCode ??= ex.StatusCode;
                        lastError = $"OpenAI network/HTTP error ({model}): {ProviderKeyHealthTracker.RedactApiKeys(ex.Message)}";
                        var transientStatus = HandleHttpRequestException(ex, apiKey, model);
                        if (transientStatus.HasValue)
                        {
                            lastTransientStatusCode ??= transientStatus.Value;
                        }
                        break;
                    }
                }
            }
        }

        if (totalBudgetCts.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            lastTransientStatusCode ??= HttpStatusCode.RequestTimeout;
        }

        throw new HttpRequestException(
            $"OpenAI Judge B failed across all models/keys: {lastError}",
            null,
            lastTransientStatusCode ?? lastObservedStatusCode ?? HttpStatusCode.ServiceUnavailable);
    }

    private async Task<HttpResponseMessage> SendSingleRequestAsync(
        string apiKey,
        string payloadJson,
        int attemptTimeoutSeconds,
        int totalTimeoutSeconds,
        CancellationToken budgetToken)
    {
        using var attemptCts = CancellationTokenSource.CreateLinkedTokenSource(budgetToken);
        var perCallTimeout = _hasResilienceHandler
            ? TimeSpan.FromSeconds(Math.Max(totalTimeoutSeconds + 2, (int)_outerDefensiveTimeout.TotalSeconds))
            : TimeSpan.FromSeconds(attemptTimeoutSeconds);

        await OpenAiBulkhead.WaitAsync(budgetToken);
        try
        {
            attemptCts.CancelAfter(perCallTimeout);
            using var requestMessage = new HttpRequestMessage(HttpMethod.Post, _baseUrl)
            {
                Content = new StringContent(payloadJson, Encoding.UTF8, "application/json")
            };
            requestMessage.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
            requestMessage.Options.Set(ExternalDependencyHttpHandler.DependencyOptionKey, ExternalDependency.OpenAi);
            requestMessage.Options.Set(ExternalDependencyHttpHandler.BypassRetryOptionKey, true);

            return await _httpClient.SendAsync(requestMessage, attemptCts.Token);
        }
        finally
        {
            OpenAiBulkhead.Release();
        }
    }

    private async Task HandleNonSuccessResponseAsync(
        HttpResponseMessage response,
        string apiKey,
        string model,
        CancellationToken ct)
    {
        var body = await response.Content.ReadAsStringAsync(ct);
        ClassifyAndTrackFailure(response.StatusCode, body, apiKey, model);
    }

    private (bool IsDeadKey, HttpStatusCode? TransientStatus) ClassifyAndTrackFailure(
        HttpStatusCode statusCode,
        string errorBody,
        string apiKey,
        string model)
    {
        if (statusCode is HttpStatusCode.Unauthorized or HttpStatusCode.PaymentRequired or HttpStatusCode.Forbidden)
        {
            _keyHealthTracker.MarkDead(ProviderName, apiKey);
            _logger.LogWarning("OpenAI key marked dead due to HTTP {StatusCode} on model {Model}.", (int)statusCode, model);
            return (true, null);
        }

        if (statusCode == HttpStatusCode.TooManyRequests)
        {
            if (IsQuotaExhaustedBody(errorBody))
            {
                _keyHealthTracker.MarkDead(ProviderName, apiKey);
                _logger.LogWarning("OpenAI key marked dead due to 429 quota/billing exhaustion on model {Model}.", model);
                return (true, HttpStatusCode.TooManyRequests);
            }

            _keyHealthTracker.MarkCooldown(ProviderName, apiKey, model, CooldownDuration);
            _logger.LogWarning("OpenAI key placed on 45s cooldown due to HTTP 429 rate limit on model {Model}.", model);
            return (false, HttpStatusCode.TooManyRequests);
        }

        if (statusCode == HttpStatusCode.RequestTimeout || (int)statusCode >= 500)
        {
            _keyHealthTracker.MarkCooldown(ProviderName, apiKey, model, CooldownDuration);
            _logger.LogWarning("OpenAI key placed on 45s cooldown due to HTTP {StatusCode} on model {Model}.", (int)statusCode, model);
            return (false, statusCode);
        }

        return (false, null);
    }

    private HttpStatusCode? HandleHttpRequestException(HttpRequestException ex, string apiKey, string model)
    {
        if (ex.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.PaymentRequired or HttpStatusCode.Forbidden)
        {
            _keyHealthTracker.MarkDead(ProviderName, apiKey);
            _logger.LogWarning("OpenAI key marked dead from HttpRequestException status {StatusCode} on model {Model}.", ex.StatusCode, model);
            return null;
        }

        if (ex.StatusCode == HttpStatusCode.TooManyRequests && IsQuotaExhaustedBody(ex.Message))
        {
            _keyHealthTracker.MarkDead(ProviderName, apiKey);
            return HttpStatusCode.TooManyRequests;
        }

        if (ExternalDependencyResilience.IsTransient(ex))
        {
            _keyHealthTracker.MarkCooldown(ProviderName, apiKey, model, CooldownDuration);
            _logger.LogWarning(
                "OpenAI key placed on 45s cooldown due to transient HttpRequestException on model {Model}: {Message}",
                model,
                ProviderKeyHealthTracker.RedactApiKeys(ex.Message));
            return ex.StatusCode ?? HttpStatusCode.ServiceUnavailable;
        }

        return ex.StatusCode;
    }

    private static bool IsQuotaExhaustedBody(string? body) =>
        !string.IsNullOrEmpty(body)
        && (body.Contains("insufficient_quota", StringComparison.OrdinalIgnoreCase)
            || body.Contains("billing_hard_limit_reached", StringComparison.OrdinalIgnoreCase));

    private string BuildChatCompletionPayloadJson(
        string modelName,
        string prompt,
        string? resolvedImageUrl,
        bool isSynthesizer,
        bool includeReasoningEffort)
    {
        var isReasoning = IsReasoningModel(modelName);
        var maxCompletionTokens = isSynthesizer ? 450 : _maxCompletionTokens;
        var effectiveReasoningEffort = isSynthesizer
            ? (string.Equals(_reasoningEffort, "minimal", StringComparison.Ordinal) ? "minimal" : "low")
            : _reasoningEffort;
        var responseFormat = isSynthesizer ? SynthesizerResponseFormat : GradingResponseFormat;

        object userContent = !string.IsNullOrWhiteSpace(resolvedImageUrl)
            ? new object[]
            {
                new { type = "text", text = prompt },
                new { type = "image_url", image_url = new { url = resolvedImageUrl } }
            }
            : prompt;

        var messages = new object[]
        {
            new { role = "user", content = userContent }
        };

        if (isReasoning)
        {
            if (includeReasoningEffort)
            {
                return JsonSerializer.Serialize(new
                {
                    model = modelName,
                    messages,
                    reasoning_effort = effectiveReasoningEffort,
                    max_completion_tokens = maxCompletionTokens,
                    response_format = responseFormat
                }, JsonOptions);
            }

            return JsonSerializer.Serialize(new
            {
                model = modelName,
                messages,
                max_completion_tokens = maxCompletionTokens,
                response_format = responseFormat
            }, JsonOptions);
        }

        return JsonSerializer.Serialize(new
        {
            model = modelName,
            messages,
            temperature = isSynthesizer ? 0.2 : 0.0,
            max_completion_tokens = maxCompletionTokens,
            response_format = responseFormat
        }, JsonOptions);
    }

    private static string? TryExtractMessageContent(string rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return null;
        }

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(rawJson);
        }
        catch (JsonException)
        {
            return null;
        }

        using (doc)
        {
            if (!doc.RootElement.TryGetProperty("choices", out var choices)
                || choices.ValueKind != JsonValueKind.Array
                || choices.GetArrayLength() == 0)
            {
                return null;
            }

            var firstChoice = choices[0];
            if (!firstChoice.TryGetProperty("message", out var message)
                || !message.TryGetProperty("content", out var content))
            {
                return null;
            }

            if (content.ValueKind == JsonValueKind.String)
            {
                return content.GetString();
            }

            if (content.ValueKind == JsonValueKind.Array)
            {
                var sb = new StringBuilder();
                foreach (var part in content.EnumerateArray())
                {
                    if (part.ValueKind == JsonValueKind.Object
                        && part.TryGetProperty("text", out var textProp)
                        && textProp.ValueKind == JsonValueKind.String)
                    {
                        sb.Append(textProp.GetString());
                    }
                }

                var joined = sb.ToString();
                return string.IsNullOrWhiteSpace(joined) ? null : joined;
            }

            return null;
        }
    }

    private static IReadOnlyList<string> LoadCandidateKeys(IConfiguration configuration)
    {
        var rawTokens = new List<string>();

        void AddDelimited(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return;
            }

            rawTokens.AddRange(raw.Split(
                [',', ';', '\n', '\r'],
                StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        }

        void ReadSectionOrValue(string key)
        {
            var section = configuration.GetSection(key);
            foreach (var child in section.GetChildren())
            {
                AddDelimited(child.Value);
            }

            AddDelimited(section.Value);
        }

        ReadSectionOrValue("OpenAi:ApiKeys");
        ReadSectionOrValue("OpenAi__ApiKeys");
        AddDelimited(Environment.GetEnvironmentVariable("OPENAI_API_KEYS"));

        AddDelimited(configuration["OpenAi:ApiKey"]);
        AddDelimited(configuration["OpenAi__ApiKey"]);
        AddDelimited(Environment.GetEnvironmentVariable("OPENAI_API_KEY"));

        var result = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var candidate in rawTokens)
        {
            if (ProviderKeyHealthTracker.IsPlaceholderKey(candidate))
            {
                continue;
            }

            var trimmed = candidate.Trim();
            if (seen.Add(trimmed))
            {
                result.Add(trimmed);
            }
        }

        return result;
    }

    private static IReadOnlyList<string> LoadGradingModelCandidates(IConfiguration configuration)
    {
        var result = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void AddModel(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return;
            }

            foreach (var part in raw.Split([',', ';', '\n', '\r'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!string.IsNullOrWhiteSpace(part) && seen.Add(part))
                {
                    result.Add(part);
                }
            }
        }

        var primary = FirstNonWhiteSpace(
            configuration["OpenAi:GradingModel"],
            configuration["OpenAi__GradingModel"]) ?? DefaultGradingModel;
        AddModel(primary);

        var hasConfiguredFallbacks = false;
        void ReadFallbackSection(string key)
        {
            var section = configuration.GetSection(key);
            if (!string.IsNullOrWhiteSpace(section.Value))
            {
                hasConfiguredFallbacks = true;
                AddModel(section.Value);
            }
            else
            {
                foreach (var child in section.GetChildren())
                {
                    if (!string.IsNullOrWhiteSpace(child.Value))
                    {
                        hasConfiguredFallbacks = true;
                        AddModel(child.Value);
                    }
                }
            }
        }

        var scalarFallback = FirstNonWhiteSpace(
            configuration["OpenAi:FallbackModels"],
            configuration["OpenAi__FallbackModels"]);
        if (!string.IsNullOrWhiteSpace(scalarFallback))
        {
            hasConfiguredFallbacks = true;
            AddModel(scalarFallback);
        }
        else
        {
            ReadFallbackSection("OpenAi:FallbackModels");
            ReadFallbackSection("OpenAi__FallbackModels");
        }

        if (!hasConfiguredFallbacks)
        {
            AddModel(DefaultSynthesizerModel);
        }

        return result;
    }

    private static string? FirstNonWhiteSpace(params string?[] values)
    {
        foreach (var value in values)
        {
            if (!string.IsNullOrWhiteSpace(value))
            {
                return value;
            }
        }

        return null;
    }

    private static string Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        return value.Length <= maxLength ? value : value[..maxLength];
    }
}
