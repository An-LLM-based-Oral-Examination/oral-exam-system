using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Infrastructure;

public sealed class GeminiAiGradingReliabilityTests
{
    private const string PrimaryGeminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

    private static IConfiguration BuildConfig(bool withCloudflare = true)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "test-reliability-gemini-key",
            ["Gemini:Model"] = "gemini-2.5-flash"
        };

        if (withCloudflare)
        {
            settings["Cloudflare:AccountId"] = "test-cf-account";
            settings["Cloudflare:ApiToken"] = "test-cf-token";
        }

        return new ConfigurationBuilder()
            .AddInMemoryCollection(settings)
            .Build();
    }

    private static List<AiGradingCriterion> CreateSeCriteria() =>
    [
        new() { Id = "c-di", Name = "Khái niệm DI", Description = "Giải thích Dependency Injection", MaxScore = 5.0m, Weight = 0.5m },
        new() { Id = "c-test", Name = "Lợi ích Unit Test", Description = "Giải thích khả năng kiểm thử", MaxScore = 5.0m, Weight = 0.5m }
    ];

    private static HttpResponseMessage BuildGeminiOkResponse(
        decimal score,
        decimal confidenceScore,
        params (string CriterionId, string? EvidenceQuote, decimal Score, string Comment)[] details)
    {
        var payload = new
        {
            modelVersion = "gemini-test-version",
            candidates = new[]
            {
                new
                {
                    content = new
                    {
                        parts = new[]
                        {
                            new
                            {
                                text = JsonSerializer.Serialize(new
                                {
                                    CotTrace = "Phân tích đối chiếu bài làm với Barem Rubric.",
                                    Details = details.Select(d => new
                                    {
                                        d.CriterionId,
                                        d.EvidenceQuote,
                                        d.Score,
                                        d.Comment
                                    }).ToArray(),
                                    Score = score,
                                    ConfidenceScore = confidenceScore,
                                    IsSuspicious = false,
                                    SuspiciousReason = (string?)null,
                                    Feedback = "Bài trả lời rõ ràng và bám sát yêu cầu.",
                                    FollowUpPrompt = (string?)null
                                })
                            }
                        }
                    }
                }
            }
        };

        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
        };
    }

    [Fact(DisplayName = "1A-SCHEMA: Gemini request includes responseSchema, responseMimeType, temperature 0.0 and removes 0.95 confidence anchor")]
    public async Task GradeAnswerAsync_SendsResponseSchema_AndRemovesConfidenceAnchorFromPrompt()
    {
        var capturedRequests = new List<(Uri Uri, string Body)>();
        var handler = new RecordingHttpMessageHandler((req, body) =>
        {
            capturedRequests.Add((req.RequestUri!, body));
            return BuildGeminiOkResponse(
                score: 8.5m,
                confidenceScore: 0.90m,
                ("c-di", "Dependency Injection giúp giảm phụ thuộc cứng giữa các lớp", 4.5m, "Giải thích chính xác."),
                ("c-test", "dễ dàng mock interface khi viết unit test", 4.0m, "Nêu rõ lợi ích test."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày khái niệm Dependency Injection và lợi ích khi viết Unit Test.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc từ bên ngoài qua constructor giúp giảm coupling và dễ mock khi unit test.",
            Transcript = "Dependency Injection giúp giảm phụ thuộc cứng giữa các lớp và cho phép dễ dàng mock interface khi viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        capturedRequests.Should().HaveCount(1);
        var (_, body) = capturedRequests[0];

        using var doc = JsonDocument.Parse(body);
        var genConfig = doc.RootElement.GetProperty("generationConfig");
        genConfig.GetProperty("response_mime_type").GetString().Should().Be("application/json");
        genConfig.GetProperty("temperature").GetDouble().Should().Be(0.0);

        var schema = genConfig.GetProperty("response_schema");
        schema.GetProperty("type").GetString().Should().Be("OBJECT");
        var properties = schema.GetProperty("properties");
        properties.TryGetProperty("CotTrace", out _).Should().BeTrue();
        properties.TryGetProperty("Details", out var detailsSchema).Should().BeTrue();
        properties.TryGetProperty("Score", out _).Should().BeTrue();
        properties.TryGetProperty("ConfidenceScore", out _).Should().BeTrue();
        properties.TryGetProperty("IsSuspicious", out _).Should().BeTrue();
        properties.TryGetProperty("SuspiciousReason", out _).Should().BeTrue();
        properties.TryGetProperty("Feedback", out _).Should().BeTrue();
        properties.TryGetProperty("FollowUpPrompt", out _).Should().BeTrue();

        var itemProps = detailsSchema.GetProperty("items").GetProperty("properties");
        itemProps.TryGetProperty("CriterionId", out _).Should().BeTrue();
        itemProps.TryGetProperty("EvidenceQuote", out _).Should().BeTrue();
        itemProps.TryGetProperty("Score", out _).Should().BeTrue();
        itemProps.TryGetProperty("Comment", out _).Should().BeTrue();

        var promptText = doc.RootElement.GetProperty("contents")[0].GetProperty("parts")[0].GetProperty("text").GetString()!;
        promptText.Should().NotContain("\"ConfidenceScore\": 0.95");

        result.Score.Should().Be(8.5m);
        result.IsSuspicious.Should().BeFalse();
        result.Details.Should().HaveCount(2);
        result.Details[0].EvidenceQuote.Should().Contain("Dependency Injection");
    }

    [Fact(DisplayName = "1A-GROUNDING-VALID: Token overlap handles casing, punctuation, and Vietnamese diacritic variations")]
    public void EvaluateGrounding_WithRealQuotesDifferentCasingPunctuation_ReturnsFullGrounding()
    {
        var transcript = "Trong Clean Architecture, tầng Domain không phụ thuộc Infrastructure; nhờ vậy, mã nguồn dễ bảo trì và kiểm thử!";
        var details = new List<GradingDetailDto>
        {
            new()
            {
                CriterionId = "c1",
                Score = 4.0m,
                EvidenceQuote = "TANG DOMAIN KHONG PHU THUOC INFRASTRUCTURE"
            },
            new()
            {
                CriterionId = "c2",
                Score = 4.0m,
                EvidenceQuote = "mã nguồn dễ bảo trì, và kiểm thử."
            },
            new()
            {
                CriterionId = "c3",
                Score = 0.0m,
                EvidenceQuote = null // 0-point criterion does not require positive quote
            }
        };

        var grounding = AiGradingReliabilityEvaluator.EvaluateGrounding(transcript, details, strictSingleModel: true);

        grounding.ScoredCriteriaCount.Should().Be(2);
        grounding.GroundedCount.Should().Be(2);
        grounding.FabricatedCount.Should().Be(0);
        grounding.GroundingRatio.Should().Be(1.0m);
        grounding.HasFabricatedQuote.Should().BeFalse();
    }

    [Fact(DisplayName = "1A-GROUNDING-FABRICATED: Fabricated EvidenceQuote lowers confidence and flags suspicious without zeroing score")]
    public async Task GradeAnswerAsync_WithFabricatedEvidenceQuote_LowersConfidenceAndFlagsSuspiciousWithoutZeroingScore()
    {
        var handler = new RecordingHttpMessageHandler((_, _) => BuildGeminiOkResponse(
            score: 8.0m,
            confidenceScore: 0.96m,
            ("c-di", "Dependency Injection giúp giảm phụ thuộc cứng", 4.0m, "Đúng."),
            ("c-test", "Kubernetes autoscaling pods with Envoy service mesh", 4.0m, "Trích dẫn bịa.")));

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection và lợi ích kiểm thử.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor giúp dễ mock khi unit test.",
            Transcript = "Dependency Injection giúp giảm phụ thuộc cứng và giúp tách biệt khởi tạo đối tượng trong ứng dụng.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = false
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        result.Score.Should().Be(8.0m, "không được tự ý đánh 0 điểm oan khi chỉ lỗi grounding");
        result.ConfidenceScore.Should().BeLessThanOrEqualTo(0.68m);
        result.IsSuspicious.Should().BeTrue();
        result.SuspiciousReason.Should().Contain("EvidenceQuote");
    }

    [Fact(DisplayName = "1A-CONFIDENCE: Noisy STT, high TranscriptEditRatio, and score math mismatch penalize composite confidence")]
    public void ComputeCompositeConfidence_AppliesObjectiveCapsAndMathPenalty()
    {
        var perfectGrounding = new GroundingEvaluationResult(2, 2, 0, 0, 1.0m, false);

        var cleanConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.95m,
            rawLlmDeclaredScore: 8.5m,
            computedDetailsSum: 8.5m,
            grounding: perfectGrounding,
            strictSingleModel: true,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: 0.94m,
            transcriptEditRatio: 0.02m);

        var noisySttConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.95m,
            rawLlmDeclaredScore: 8.5m,
            computedDetailsSum: 8.5m,
            grounding: perfectGrounding,
            strictSingleModel: true,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: 0.50m,
            transcriptEditRatio: 0.02m);

        var highEditRatioConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.95m,
            rawLlmDeclaredScore: 8.5m,
            computedDetailsSum: 8.5m,
            grounding: perfectGrounding,
            strictSingleModel: true,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: 0.94m,
            transcriptEditRatio: 0.35m);

        var mathMismatchConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.95m,
            rawLlmDeclaredScore: 9.5m,
            computedDetailsSum: 7.0m,
            grounding: perfectGrounding,
            strictSingleModel: true,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: 0.94m,
            transcriptEditRatio: 0.02m);

        cleanConfidence.Should().BeGreaterThanOrEqualTo(0.80m);
        cleanConfidence.Should().BeLessThan(0.95m, "không được tin mù con số 0.95 LLM tự điền");
        noisySttConfidence.Should().BeLessThanOrEqualTo(0.68m);
        highEditRatioConfidence.Should().BeLessThanOrEqualTo(0.65m);
        mathMismatchConfidence.Should().BeLessThan(cleanConfidence - 0.15m);
    }

    [Theory(DisplayName = "1A-STRICT-SINGLE-MODEL: StrictSingleModel=true does not fallback to flash-lite or Cloudflare Llama on 503/429")]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    [InlineData(HttpStatusCode.TooManyRequests)]
    public async Task GradeAnswerAsync_StrictSingleModel_ThrowsWithoutFallbackOnTransientError(HttpStatusCode statusCode)
    {
        var calledUrls = new List<string>();
        var handler = new RecordingHttpMessageHandler((req, _) =>
        {
            calledUrls.Add(req.RequestUri!.ToString());
            return new HttpResponseMessage(statusCode)
            {
                Content = new StringContent("{\"error\":\"transient\"}", Encoding.UTF8, "application/json")
            };
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig(withCloudflare: true));
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection giúp tiêm phụ thuộc từ bên ngoài qua constructor để giảm liên kết chặt.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true
        };

        var act = () => service.GradeAnswerAsync(request, CancellationToken.None);

        await act.Should().ThrowAsync<HttpRequestException>();
        calledUrls.Should().OnlyContain(url => url == PrimaryGeminiUrl);
        calledUrls.Should().NotContain(url => url.Contains("flash-lite", StringComparison.OrdinalIgnoreCase));
        calledUrls.Should().NotContain(url => url.Contains("cloudflare.com", StringComparison.OrdinalIgnoreCase));
    }

    [Fact(DisplayName = "1A-DUAL-PASS-SKIP: High score 8.5 with good grounding and high confidence calls Gemini only once")]
    public async Task GradeAnswerAsync_HighScoreGrounded_CallsGeminiOnlyOnce()
    {
        var callCount = 0;
        var handler = new RecordingHttpMessageHandler((_, _) =>
        {
            callCount++;
            return BuildGeminiOkResponse(
                score: 8.5m,
                confidenceScore: 0.92m,
                ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 4.5m, "Đầy đủ."),
                ("c-test", "dễ dàng tạo mock cho unit test", 4.0m, "Rõ ràng."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor giúp dễ mock khi unit test.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và giúp dễ dàng tạo mock cho unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            SttConfidenceScore = 0.93m,
            TranscriptEditRatio = 0.01m
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        callCount.Should().Be(1);
        result.Score.Should().Be(8.5m);
        result.IsSuspicious.Should().BeFalse();
    }

    [Fact(DisplayName = "1A-DUAL-PASS-AGREE: Borderline 4.5 triggers pass 2 (temp 0.2); agreement <= 0.5 boosts confidence without suspicious flag")]
    public async Task GradeAnswerAsync_BorderlineScore_WhenDualPassAgrees_BoostsConfidenceAndNotSuspicious()
    {
        var temperatures = new List<double>();
        var callCount = 0;
        var handler = new RecordingHttpMessageHandler((_, body) =>
        {
            callCount++;
            using var doc = JsonDocument.Parse(body);
            temperatures.Add(doc.RootElement.GetProperty("generationConfig").GetProperty("temperature").GetDouble());

            return callCount == 1
                ? BuildGeminiOkResponse(
                    score: 4.5m,
                    confidenceScore: 0.88m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.5m, "Hiểu cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Chưa sâu."))
                : BuildGeminiOkResponse(
                    score: 4.8m,
                    confidenceScore: 0.86m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.8m, "Hiểu cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Chưa sâu."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor giúp dễ mock khi unit test.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            SttConfidenceScore = 0.92m,
            TranscriptEditRatio = 0.0m
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        callCount.Should().Be(2);
        temperatures.Should().Equal(0.0, 0.2);
        result.Score.Should().Be(4.5m);
        result.ConfidenceScore.Should().BeGreaterThan(0.85m);
        result.IsSuspicious.Should().BeFalse();
        result.CotTrace.Should().Contain("[GEMINI_PASS] Model=gemini-test-version Score=4.50");
        result.CotTrace.Should().Contain("[DUAL_PASS]").And.EndWith("Model=gemini-test-version");
    }

    [Fact(DisplayName = "1A-DUAL-PASS-DIVERGE: Borderline 4.5 with pass 2 diverging >= 1.0 caps confidence <= 0.60 and flags suspicious")]
    public async Task GradeAnswerAsync_BorderlineScore_WhenDualPassDiverges_FlagsSuspiciousAndCapsConfidence()
    {
        var callCount = 0;
        var handler = new RecordingHttpMessageHandler((_, _) =>
        {
            callCount++;
            return callCount == 1
                ? BuildGeminiOkResponse(
                    score: 4.5m,
                    confidenceScore: 0.88m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.5m, "Cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Cơ bản."))
                : BuildGeminiOkResponse(
                    score: 6.2m,
                    confidenceScore: 0.86m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 3.2m, "Khá."),
                    ("c-test", "hỗ trợ viết unit test", 3.0m, "Khá."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor giúp dễ mock khi unit test.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            SttConfidenceScore = 0.92m,
            TranscriptEditRatio = 0.0m
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        callCount.Should().Be(2);
        result.Score.Should().Be(4.5m);
        result.ConfidenceScore.Should().BeLessThanOrEqualTo(0.60m);
        result.IsSuspicious.Should().BeTrue();
        result.SuspiciousReason.Should().Contain("4.50");
        result.SuspiciousReason.Should().Contain("6.20");
    }

    [Fact(DisplayName = "1A-DUAL-PASS-RESILIENT: Transient failure on pass 2 preserves pass 1 result with confidence <= 0.72")]
    public async Task GradeAnswerAsync_WhenDualPass2FailsTransiently_PreservesPass1AndCapsConfidence()
    {
        var callCount = 0;
        var handler = new RecordingHttpMessageHandler((_, _) =>
        {
            callCount++;
            if (callCount == 1)
            {
                return BuildGeminiOkResponse(
                    score: 4.5m,
                    confidenceScore: 0.90m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.5m, "Cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Cơ bản."));
            }

            return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
            {
                Content = new StringContent("{\"error\":\"overloaded\"}", Encoding.UTF8, "application/json")
            };
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        callCount.Should().Be(2);
        result.Score.Should().Be(4.5m);
        result.ConfidenceScore.Should().BeLessThanOrEqualTo(0.72m);
        result.CotTrace.Should().Contain("[DUAL_PASS_SKIPPED]");
    }

    [Fact(DisplayName = "1A-THOUGHT-MAX-TOKENS: Thought-only MAX_TOKENS response never falls back to parts[0] thought prose")]
    public async Task GradeAnswerAsync_WithThoughtOnlyMaxTokensResponse_DoesNotLeakThoughtIntoJsonParser()
    {
        var handler = new RecordingHttpMessageHandler((_, _) =>
        {
            var payload = new
            {
                candidates = new[]
                {
                    new
                    {
                        finishReason = "MAX_TOKENS",
                        content = new
                        {
                            parts = new[]
                            {
                                new
                                {
                                    thought = true,
                                    text = "Thinking Process: {\"Score\": 9.9} internal reasoning must never be parsed"
                                }
                            }
                        }
                    }
                }
            };

            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
            };
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig(withCloudflare: false));
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection giúp giảm phụ thuộc cứng và tách biệt khởi tạo đối tượng.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            ThrowOnTransientFailure = true
        };

        var act = () => service.GradeAnswerAsync(request, CancellationToken.None);

        var exception = await act.Should().ThrowAsync<HttpRequestException>();
        exception.Which.StatusCode.Should().Be(HttpStatusCode.BadGateway);
        exception.Which.Message.Should().Contain("MAX_TOKENS");
    }

    [Fact(DisplayName = "1A-THINKING-CONFIG-SCOPED: Sends thinking_budget=0 only to gemini-2.5, strips on 400 thinking error, omits on gemini-3.1-flash-lite")]
    public async Task GradeAnswerAsync_ScopesThinkingConfigToGemini25_AndStripsOnThinkingBadRequest()
    {
        var capturedCalls = new List<(string Url, bool HasThinkingConfig, int? ThinkingBudget)>();
        var gemini25Attempt = 0;

        var handler = new RecordingHttpMessageHandler((req, body) =>
        {
            var url = req.RequestUri!.ToString();
            using var doc = JsonDocument.Parse(body);
            var genConfig = doc.RootElement.GetProperty("generationConfig");
            var hasThinking = genConfig.TryGetProperty("thinking_config", out var thinkingProp);
            int? budget = hasThinking && thinkingProp.TryGetProperty("thinking_budget", out var budgetProp)
                ? budgetProp.GetInt32()
                : null;
            capturedCalls.Add((url, hasThinking, budget));

            if (url.Contains("gemini-2.5-flash", StringComparison.OrdinalIgnoreCase))
            {
                gemini25Attempt++;
                if (gemini25Attempt == 1)
                {
                    return new HttpResponseMessage(HttpStatusCode.BadRequest)
                    {
                        Content = new StringContent("{\"error\":{\"message\":\"Unknown name \\\"thinking_config\\\" at generationConfig\"}}", Encoding.UTF8, "application/json")
                    };
                }

                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                {
                    Content = new StringContent("{\"error\":\"overloaded\"}", Encoding.UTF8, "application/json")
                };
            }

            if (url.Contains("gemini-3.8-flash", StringComparison.OrdinalIgnoreCase)
                || url.Contains("gemini-flash-lite-latest", StringComparison.OrdinalIgnoreCase))
            {
                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                {
                    Content = new StringContent("{\"error\":\"overloaded\"}", Encoding.UTF8, "application/json")
                };
            }

            return BuildGeminiOkResponse(
                score: 8.0m,
                confidenceScore: 0.90m,
                ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 4.0m, "Đúng."),
                ("c-test", "dễ dàng tạo mock cho unit test", 4.0m, "Đúng."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và dễ dàng tạo mock cho unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = false,
            EnableBorderlineDualPass = false
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        result.Score.Should().Be(8.0m);
        capturedCalls.Should().HaveCount(4);
        capturedCalls[0].Url.Should().Contain("gemini-2.5-flash");
        capturedCalls[0].HasThinkingConfig.Should().BeTrue();
        capturedCalls[0].ThinkingBudget.Should().Be(0);

        capturedCalls[1].Url.Should().Contain("gemini-2.5-flash");
        capturedCalls[1].HasThinkingConfig.Should().BeFalse("strip-and-retry phải bỏ thinking_config sau lỗi 400 thinking");

        capturedCalls[2].Url.Should().Contain("gemini-3.8-flash");
        capturedCalls[2].HasThinkingConfig.Should().BeTrue("Gemini 3.6+ uses thinking_level instead of the Gemini 2.5 thinking_budget contract");

        capturedCalls[3].Url.Should().Contain("gemini-3.5-flash-lite");
        capturedCalls[3].HasThinkingConfig.Should().BeFalse();
    }

    [Fact(DisplayName = "1A-400-DEAD-KEY: Tracks dead API_KEY_INVALID keys across passes without retrying dead key in Pass 2")]
    public async Task GradeAnswerAsync_WithDeadKeyInPass1_SkipsDeadKeyInPass2()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "dead-key-alpha",
                ["Gemini:FallbackApiKey"] = "live-key-beta",
                ["Gemini:Model"] = "gemini-2.5-flash"
            })
            .Build();

        var keySequence = new List<string>();
        var liveCalls = 0;

        var handler = new RecordingHttpMessageHandler((req, _) =>
        {
            var sentKey = req.Headers.GetValues("x-goog-api-key").Single();
            keySequence.Add(sentKey);

            if (sentKey == "dead-key-alpha")
            {
                return new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent("{\"error\":{\"message\":\"API key not valid. Please pass a valid API key.\",\"status\":\"INVALID_ARGUMENT\"}}", Encoding.UTF8, "application/json")
                };
            }

            liveCalls++;
            return liveCalls == 1
                ? BuildGeminiOkResponse(
                    score: 4.5m,
                    confidenceScore: 0.88m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.5m, "Cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Cơ bản."))
                : BuildGeminiOkResponse(
                    score: 4.6m,
                    confidenceScore: 0.87m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.6m, "Cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Cơ bản."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), config);
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        result.Score.Should().Be(4.5m);
        keySequence.Should().Contain("dead-key-alpha");
        keySequence.Count(k => k == "dead-key-alpha").Should().Be(1, "dead key ở Pass 1 phải bị bỏ qua ở Pass 2");
        keySequence.Count(k => k == "live-key-beta").Should().Be(2);
    }

    [Fact(DisplayName = "1A-400-MODEL-VS-PAYLOAD: Model-specific 400 fails over to fallback URL, while payload-fatal 400 short-circuits without burning keys")]
    public async Task GradeAnswerAsync_DistinguishesModelSpecific400FromPayloadFatal400()
    {
        // 1. Model-specific 400 on primary fails over to FallbackApiUrls on same key
        var modelFallbackUrls = new List<string>();
        var modelHandler = new RecordingHttpMessageHandler((req, _) =>
        {
            var url = req.RequestUri!.ToString();
            modelFallbackUrls.Add(url);
            if (url.Contains("gemini-2.5-flash", StringComparison.OrdinalIgnoreCase))
            {
                return new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent("{\"error\":{\"message\":\"JSON response_schema is not enabled for this model\"}}", Encoding.UTF8, "application/json")
                };
            }

            return BuildGeminiOkResponse(
                score: 8.5m,
                confidenceScore: 0.90m,
                ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 4.5m, "Đúng."),
                ("c-test", "hỗ trợ viết unit test", 4.0m, "Đúng."));
        });

        var modelService = new GeminiAiGradingService(new HttpClient(modelHandler), BuildConfig(withCloudflare: false));
        var okResult = await modelService.GradeAnswerAsync(new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = false
        }, CancellationToken.None);

        okResult.Score.Should().Be(8.5m);
        modelFallbackUrls.Should().HaveCount(2);
        modelFallbackUrls[0].Should().Contain("gemini-2.5-flash");
        modelFallbackUrls[1].Should().Contain("gemini-3.8-flash");

        // 2. Payload-fatal 400 short-circuits on key 1 without calling key 2 or key 3
        var payloadConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "payload-key-1,payload-key-2,payload-key-3",
                ["Gemini:Model"] = "gemini-2.5-flash"
            })
            .Build();
        var payloadCallCount = 0;
        var payloadHandler = new RecordingHttpMessageHandler((_, _) =>
        {
            payloadCallCount++;
            return new HttpResponseMessage(HttpStatusCode.BadRequest)
            {
                Content = new StringContent("{\"error\":{\"message\":\"Request payload size exceeds the limit: 20971520 bytes.\",\"status\":\"INVALID_ARGUMENT\"}}", Encoding.UTF8, "application/json")
            };
        });

        var payloadService = new GeminiAiGradingService(new HttpClient(payloadHandler), payloadConfig);
        var act = () => payloadService.GradeAnswerAsync(new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true
        }, CancellationToken.None);

        var ex = await act.Should().ThrowAsync<HttpRequestException>();
        ex.Which.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        payloadCallCount.Should().Be(1, "payload-fatal 400 không được đốt thêm các key còn lại");
    }

    [Fact(DisplayName = "1A-FALLBACK-503-HANDLER: Non-strict grading fails over across FallbackApiUrls on 503 via ExternalDependencyHttpHandler")]
    public async Task GradeAnswerAsync_NonStrict_FailsOverAcrossFallbackUrlsOn503ThroughResilienceHandler()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "test-reliability-gemini-key",
                ["Gemini:Model"] = "gemini-2.5-flash",
                ["Resilience:Gemini:RetryCount"] = "0",
                ["Resilience:Gemini:MinimumThroughput"] = "10"
            })
            .Build();

        using var resilience = new ExternalDependencyResilience(config, NullLogger<ExternalDependencyResilience>.Instance);
        var calledUrls = new List<string>();

        var innerTransport = new RecordingHttpMessageHandler((req, _) =>
        {
            var url = req.RequestUri!.ToString();
            calledUrls.Add(url);

            if (url.Contains("gemini-2.5-flash", StringComparison.OrdinalIgnoreCase))
            {
                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                {
                    Content = new StringContent("{\"error\":\"primary overloaded\"}", Encoding.UTF8, "application/json")
                };
            }

            return BuildGeminiOkResponse(
                score: 8.5m,
                confidenceScore: 0.90m,
                ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 4.5m, "Đúng."),
                ("c-test", "hỗ trợ viết unit test", 4.0m, "Đúng."));
        });

        using var httpClient = new HttpClient(new ExternalDependencyHttpHandler(resilience, ExternalDependency.Gemini)
        {
            InnerHandler = innerTransport
        });

        var service = new GeminiAiGradingService(httpClient, config);
        var result = await service.GradeAnswerAsync(new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = false
        }, CancellationToken.None);

        result.Score.Should().Be(8.5m);
        calledUrls.Should().HaveCount(2);
        calledUrls[0].Should().Contain("gemini-2.5-flash");
        calledUrls[1].Should().Contain("gemini-3.8-flash");
    }

    [Fact(DisplayName = "1A-GROUNDING-1CHAR: Single-character technical tokens (C, O, 1, n, 0) in quotes do not falsely trigger fabricated grounding")]
    public void EvaluateGrounding_WithSingleCharTechnicalTokens_DoesNotFalsePositiveFabricated()
    {
        var transcript = "Trong ngôn ngữ C, độ phức tạp thuật toán là O(1) khi n = 0.";
        var details = new List<GradingDetailDto>
        {
            new() { CriterionId = "c1", Score = 5.0m, EvidenceQuote = "C# O(1)" },
            new() { CriterionId = "c2", Score = 5.0m, EvidenceQuote = "n = 0" }
        };

        var grounding = AiGradingReliabilityEvaluator.EvaluateGrounding(transcript, details, strictSingleModel: true);

        grounding.ScoredCriteriaCount.Should().Be(2);
        grounding.GroundedCount.Should().Be(2);
        grounding.FabricatedCount.Should().Be(0);
        grounding.HasFabricatedQuote.Should().BeFalse();
        grounding.GroundingRatio.Should().Be(1.0m);
    }

    [Fact(DisplayName = "1A-DUAL-PASS-2-FABRICATED: Fabricated quote in Pass 2 flags suspicious and caps confidence <= 0.68")]
    public async Task GradeAnswerAsync_WhenPass2HasFabricatedQuote_TreatsPass2AsUntrustedAndCapsConfidence()
    {
        var callCount = 0;
        var handler = new RecordingHttpMessageHandler((_, _) =>
        {
            callCount++;
            return callCount == 1
                ? BuildGeminiOkResponse(
                    score: 4.5m,
                    confidenceScore: 0.90m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.5m, "Cơ bản."),
                    ("c-test", "hỗ trợ viết unit test", 2.0m, "Cơ bản."))
                : BuildGeminiOkResponse(
                    score: 4.6m,
                    confidenceScore: 0.92m,
                    ("c-di", "Dependency Injection tiêm phụ thuộc qua constructor", 2.6m, "Cơ bản."),
                    ("c-test", "Kubernetes Envoy service mesh mTLS", 2.0m, "Trích dẫn bịa ở lượt 2."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var request = new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = "Dependency Injection tiêm phụ thuộc qua constructor và hỗ trợ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true,
            EnableBorderlineDualPass = true,
            SttConfidenceScore = 0.95m,
            TranscriptEditRatio = 0.0m
        };

        var result = await service.GradeAnswerAsync(request, CancellationToken.None);

        callCount.Should().Be(2);
        result.Score.Should().Be(4.5m);
        result.IsSuspicious.Should().BeTrue();
        result.ConfidenceScore.Should().BeLessThanOrEqualTo(0.68m);
        result.FollowUpPrompt.Should().BeNull();
        result.SuspiciousReason.Should().Contain("EvidenceQuote");
    }

    [Fact(DisplayName = "1A-CONFIDENCE-MISSING-QUOTE-DAMPING: Damps missing quotes in strict/dual-pass modes while preserving non-strict legacy mode")]
    public void ComputeCompositeConfidence_AppliesMissingQuoteDampingInStrictOrDualPassOnly()
    {
        var missingQuotes = new GroundingEvaluationResult(
            ScoredCriteriaCount: 2,
            GroundedCount: 0,
            FabricatedCount: 0,
            MissingQuoteCount: 2,
            GroundingRatio: 1.0m,
            HasFabricatedQuote: false);

        var legacyConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.98m,
            rawLlmDeclaredScore: 9.2m,
            computedDetailsSum: 9.2m,
            grounding: missingQuotes,
            strictSingleModel: false,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: null,
            transcriptEditRatio: null,
            dualPassDelta: null,
            enableBorderlineDualPass: false);

        var dualPassMissingQuoteConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.98m,
            rawLlmDeclaredScore: 9.2m,
            computedDetailsSum: 9.2m,
            grounding: missingQuotes,
            strictSingleModel: false,
            hasNonEmptyTranscript: true,
            sttConfidenceScore: null,
            transcriptEditRatio: null,
            dualPassDelta: null,
            enableBorderlineDualPass: true);

        var strictNoTranscriptConfidence = AiGradingReliabilityEvaluator.ComputeCompositeConfidence(
            rawLlmConfidence: 0.98m,
            rawLlmDeclaredScore: 9.2m,
            computedDetailsSum: 9.2m,
            grounding: missingQuotes,
            strictSingleModel: true,
            hasNonEmptyTranscript: false,
            sttConfidenceScore: null,
            transcriptEditRatio: null,
            dualPassDelta: null,
            enableBorderlineDualPass: false);

        legacyConfidence.Should().Be(0.98m, "CHALLENGE-M2-12 yêu cầu giữ nguyên khi cả StrictSingleModel và EnableBorderlineDualPass đều false");
        dualPassMissingQuoteConfidence.Should().BeLessThan(0.68m);
        strictNoTranscriptConfidence.Should().BeLessThan(0.68m);
    }

    [Fact(DisplayName = "1A-REDACT-CAMPUS-PREFIXES: Redacts all 15 FPT campus student code prefixes before sending prompt to Gemini")]
    public async Task GradeAnswerAsync_RedactsAll15CampusStudentCodePrefixes()
    {
        string? capturedBody = null;
        var handler = new RecordingHttpMessageHandler((_, body) =>
        {
            capturedBody = body;
            return BuildGeminiOkResponse(
                score: 8.0m,
                confidenceScore: 0.90m,
                ("c-di", "Dependency Injection giảm phụ thuộc cứng", 4.0m, "Đúng."),
                ("c-test", "dễ viết unit test", 4.0m, "Đúng."));
        });

        var service = new GeminiAiGradingService(new HttpClient(handler), BuildConfig());
        var prefixes = new[] { "SE", "HE", "QE", "DE", "GD", "SS", "HS", "CE", "CS", "CA", "SA", "AI", "DS", "IB", "MC" };
        var codes = prefixes.Select((p, idx) => $"{p}{180000 + idx}").ToArray();

        await service.GradeAnswerAsync(new AiGradingRequest
        {
            CourseCode = "SWD392",
            QuestionContent = "Trình bày Dependency Injection.",
            SampleAnswer = "Dependency Injection tiêm phụ thuộc qua constructor.",
            Transcript = $"Mã sinh viên {string.Join(", ", codes)}: Dependency Injection giảm phụ thuộc cứng và dễ viết unit test.",
            Criteria = CreateSeCriteria(),
            StrictSingleModel = true
        }, CancellationToken.None);

        capturedBody.Should().NotBeNullOrWhiteSpace();
        foreach (var code in codes)
        {
            capturedBody.Should().NotContain(code);
        }
        capturedBody.Should().Contain("[MSSV]");
    }

    [Fact(DisplayName = "1A-WORKER-BUDGET-AND-400: Worker caps aggregate retry budget under 5-minute lease and flags payload-fatal 400 permanent")]
    public async Task OfficialExamGradingWorker_CapsRetryBudgetAndTreatsPayloadFatal400AsPermanent()
    {
        OfficialExamGradingWorker.MaxJobExecutionBudget.Should().BeLessThan(OfficialExamGradingDispatcher.LeaseDuration);

        OfficialExamGradingWorker.IsPermanentNonRetryableFailure(
            new HttpRequestException("Gemini API HTTP Error BadRequest: payload too large", null, HttpStatusCode.BadRequest))
            .Should().BeTrue();
        OfficialExamGradingWorker.IsPermanentNonRetryableFailure(
            new HttpRequestException("Gemini API HTTP Error BadRequest (API_KEY_INVALID)", null, HttpStatusCode.BadRequest))
            .Should().BeFalse();

        var attempts = 0;
        var failingService = new StubTransientAiGradingService(() =>
        {
            attempts++;
            return Task.FromException<AiGradingResult>(
                new HttpRequestException("transient 503", null, HttpStatusCode.ServiceUnavailable));
        });

        var act = () => OfficialExamGradingWorker.GradeWithTransientRetryAsync(
            failingService,
            new AiGradingRequest { Transcript = "Dependency Injection" },
            CancellationToken.None,
            maxBudget: TimeSpan.FromMilliseconds(40),
            retryDelays: [TimeSpan.FromMilliseconds(100), TimeSpan.FromMilliseconds(200)]);

        await act.Should().ThrowAsync<HttpRequestException>();
        attempts.Should().Be(1, "khi delay tiếp theo vượt aggregate budget phải dừng retry ngay");
    }

    private sealed class StubTransientAiGradingService(Func<Task<AiGradingResult>> handler) : IAiGradingService
    {
        public Task<AiGradingResult> GradeAnswerAsync(AiGradingRequest request, CancellationToken cancellationToken) =>
            handler();
    }

    private sealed class RecordingHttpMessageHandler(Func<HttpRequestMessage, string, HttpResponseMessage> responder)
        : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var body = request.Content != null
                ? await request.Content.ReadAsStringAsync(cancellationToken)
                : string.Empty;
            return responder(request, body);
        }
    }
}
