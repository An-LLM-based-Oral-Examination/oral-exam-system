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
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;
using Polly.CircuitBreaker;
using Xunit;

namespace OralExamination.UnitTests.Infrastructure.Services;

public sealed class GeminiLiveTokenServiceTests
{
    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => handler(request, cancellationToken);
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    private static GeminiLiveTokenRequest CreateSampleRequest(
        string courseCode = "PRN222",
        bool isEnglishCourse = false) =>
        new(
            CourseCode: courseCode,
            CourseName: isEnglishCourse ? "English Speaking 3" : "Advanced Cross-Platform Application Programming with .NET",
            CourseDescription: isEnglishCourse
                ? "Academic English oral communication and fluency."
                : "Phát triển ứng dụng đa nền tảng với .NET 8 và Clean Architecture.",
            ActiveClos:
            [
                "CLO1: Apply Clean Architecture and Dependency Inversion in .NET 8",
                "CLO2: Implement asynchronous processing with BoundedChannel and SignalR"
            ],
            ReferenceTopics:
            [
                "Dependency Inversion & Clean Architecture",
                "Async Channels & SignalR Hubs"
            ],
            IsEnglishCourse: isEnglishCourse,
            MaxDurationSeconds: 300,
            MaxOffTopicStrikes: 2);

    [Fact(DisplayName = "LIVE-TOKEN-01: Wire payload v1beta/auth_tokens đúng chuẩn gemini-3.8-live, cấm field lỗi 400 và không khóa sai fieldMask")]
    public void BuildCreateAuthTokenPayloadJson_MatchesV1BetaSchema_AndExcludesForbiddenFields()
    {
        var utcNow = new DateTime(2026, 12, 9, 10, 0, 0, DateTimeKind.Utc);
        var request = CreateSampleRequest();

        var json = GeminiLiveTokenService.BuildCreateAuthTokenPayloadJson(request, utcNow);

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        root.GetProperty("uses").GetInt32().Should().Be(1);
        root.GetProperty("newSessionExpireTime").GetString().Should().Be("2026-12-09T10:01:00Z");
        root.GetProperty("expireTime").GetString().Should().Be("2026-12-09T10:06:00Z");
        root.TryGetProperty("fieldMask", out _).Should().BeFalse("để trống/bỏ fieldMask để Google khóa cứng toàn bộ bidiGenerateContentSetup");
        root.TryGetProperty("liveConnectConstraints", out _).Should().BeFalse("wire schema v1beta/auth_tokens dùng bidiGenerateContentSetup");

        var setup = root.GetProperty("bidiGenerateContentSetup");
        setup.GetProperty("model").GetString().Should().Be("models/gemini-3.8-live");

        var genConfig = setup.GetProperty("generationConfig");
        var modalities = genConfig.GetProperty("responseModalities");
        modalities.GetArrayLength().Should().Be(1);
        modalities[0].GetString().Should().Be("AUDIO");

        var inputTranscription = setup.GetProperty("inputAudioTranscription");
        var inputLangs = inputTranscription.GetProperty("languageCodes");
        inputLangs.EnumerateArray().Select(x => x.GetString()).Should().Equal("vi-VN", "en-US");

        var outputTranscription = setup.GetProperty("outputAudioTranscription");
        var outputLangs = outputTranscription.GetProperty("languageCodes");
        outputLangs.EnumerateArray().Select(x => x.GetString()).Should().Equal("vi-VN");

        // Môn Tiếng Anh khóa cả input lẫn output về en-US
        var entJson = GeminiLiveTokenService.BuildCreateAuthTokenPayloadJson(
            CreateSampleRequest("ENT303", isEnglishCourse: true),
            utcNow);
        using var entDoc = JsonDocument.Parse(entJson);
        var entSetup = entDoc.RootElement.GetProperty("bidiGenerateContentSetup");
        entSetup.GetProperty("inputAudioTranscription").GetProperty("languageCodes")
            .EnumerateArray().Select(x => x.GetString()).Should().Equal("en-US");
        entSetup.GetProperty("outputAudioTranscription").GetProperty("languageCodes")
            .EnumerateArray().Select(x => x.GetString()).Should().Equal("en-US");

        var tools = setup.GetProperty("tools");
        tools.GetArrayLength().Should().Be(1);
        var decl = tools[0].GetProperty("functionDeclarations")[0];
        decl.GetProperty("name").GetString().Should().Be("report_interview_guard_event");
        decl.GetProperty("behavior").GetString().Should().Be("NON_BLOCKING");

        // Cấm tuyệt đối các trường gây lỗi 400 trên gemini-3.8-live
        json.Should().NotContain("thinkingConfig");
        json.Should().NotContain("thinkingLevel");
        json.Should().NotContain("proactiveAudio");
        json.Should().NotContain("enableAffectiveDialog");
    }

    [Fact(DisplayName = "LIVE-TOKEN-02: SystemInstruction nạp đủ mô tả môn + toàn bộ CLO active, giữ văn phong Trợ giảng nói tự nhiên (SE vs ENT), ràng buộc 3 lớp và không có SampleAnswer")]
    public void BuildSystemInstruction_ContainsAllActiveClos_LocksTutorStyleAndHasNoSampleAnswerField()
    {
        typeof(GeminiLiveTokenRequest).GetProperty("SampleAnswer").Should().BeNull(
            "thiết kế compile-time phải loại bỏ hoàn toàn SampleAnswer khỏi request cấp Ephemeral Token");

        var seInstruction = GeminiLiveTokenService.BuildSystemInstruction(CreateSampleRequest("PRN222", isEnglishCourse: false));
        seInstruction.Should().Contain("PRN222");
        seInstruction.Should().Contain("CLO1:");
        seInstruction.Should().Contain("CLO2:");
        seInstruction.Should().Contain("Trợ giảng AI");
        seInstruction.Should().Contain("KHÓA NGÔN NGỮ TUYỆT ĐỐI");
        seInstruction.Should().Contain("tiếng Nhật");
        seInstruction.Should().Contain("CẤM TUYỆT ĐỐI xưng");
        seInstruction.Should().Contain("3–6 câu");
        seInstruction.Should().Contain("KHÔNG hỏi dồn dập");
        seInstruction.Should().Contain("buộc phải dừng cuộc trò chuyện");
        seInstruction.Should().Contain("CHỐNG PHẠT OAN DO NHIỄU MICRO");
        seInstruction.Should().Contain("CẤM đọc ký hiệu markdown");
        seInstruction.Should().Contain("report_interview_guard_event");
        seInstruction.Should().Contain("PROMPT_INJECTION");
        seInstruction.Should().NotContain("Người thầy");
        seInstruction.Should().NotContain("Để thầy");

        var entInstruction = GeminiLiveTokenService.BuildSystemInstruction(CreateSampleRequest("ENT303", isEnglishCourse: true));
        entInstruction.Should().Contain("ENT303");
        entInstruction.Should().Contain("English Speaking Tutor");
        entInstruction.Should().Contain("ABSOLUTE LANGUAGE LOCK");
        entInstruction.Should().Contain("Japanese");
        entInstruction.Should().Contain("100% in natural English");
        entInstruction.Should().Contain("3–6 natural spoken sentences");
        entInstruction.Should().Contain("NO rapid-fire interrogation");
        entInstruction.Should().Contain("have to end this conversation");
        entInstruction.Should().Contain("MICROPHONE NOISE / ASR GLITCH TOLERANCE");
        entInstruction.Should().Contain("report_interview_guard_event");
    }

    [Fact(DisplayName = "LIVE-CB-01: ExternalDependencyHttpHandler cô lập ExternalDependency.GeminiLive khỏi cầu dao chấm điểm ExternalDependency.Gemini")]
    public async Task ExternalDependencyHttpHandler_IsolatesGeminiLiveCircuitFromGeminiGradingCircuit()
    {
        var resolved = ExternalDependencyHttpHandler.ResolveDependency(
            ExternalDependency.GeminiLive,
            new Uri(GeminiLiveTokenService.AuthTokensEndpoint));
        resolved.Should().Be(ExternalDependency.GeminiLive);

        var resolvedByPath = ExternalDependencyHttpHandler.ResolveDependency(
            ExternalDependency.Gemini,
            new Uri(GeminiLiveTokenService.AuthTokensEndpoint));
        resolvedByPath.Should().Be(ExternalDependency.GeminiLive);

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Resilience:GeminiLive:MinimumThroughput"] = "2",
                ["Resilience:GeminiLive:FailureRatio"] = "0.5",
                ["Resilience:GeminiLive:RetryCount"] = "0",
                ["Resilience:GeminiLive:BreakDurationSeconds"] = "60",
                ["Resilience:Gemini:RetryCount"] = "0"
            })
            .Build();

        using var resilience = new ExternalDependencyResilience(config, NullLogger<ExternalDependencyResilience>.Instance);

        var failingLiveHandler = new ExternalDependencyHttpHandler(resilience, ExternalDependency.GeminiLive)
        {
            InnerHandler = new StubHttpMessageHandler((_, _) =>
                Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)))
        };
        using var liveClient = new HttpClient(failingLiveHandler);

        for (var i = 0; i < 2; i++)
        {
            var act = async () => await liveClient.PostAsync(
                GeminiLiveTokenService.AuthTokensEndpoint,
                new StringContent("{}", Encoding.UTF8, "application/json"));
            await act.Should().ThrowAsync<HttpRequestException>();
        }

        // Cầu dao chấm điểm Gemini trên cùng host generativelanguage.googleapis.com vẫn thông suốt 100%
        var healthyGradingHandler = new ExternalDependencyHttpHandler(resilience, ExternalDependency.Gemini)
        {
            InnerHandler = new StubHttpMessageHandler((_, _) =>
                Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"ok\":true}", Encoding.UTF8, "application/json")
                }))
        };
        using var gradingClient = new HttpClient(healthyGradingHandler);
        using var gradingResponse = await gradingClient.GetAsync(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
        gradingResponse.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact(DisplayName = "LIVE-TOKEN-03: Xoay vòng khóa API khi gặp 401/429 và trả về Ephemeral Token thành công từ khóa dự phòng")]
    public async Task CreateEphemeralTokenAsync_RotatesPastUnauthorizedAndRateLimitedKeys()
    {
        var seenKeys = new List<string>();
        var handler = new StubHttpMessageHandler((req, _) =>
        {
            req.Options.TryGetValue(ExternalDependencyHttpHandler.DependencyOptionKey, out var dep).Should().BeTrue();
            dep.Should().Be(ExternalDependency.GeminiLive);

            var key = string.Join(",", req.Headers.GetValues("x-goog-api-key"));
            seenKeys.Add(key);

            if (key == "AIzaDeadKey11111111")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized)
                {
                    Content = new StringContent("{\"error\":\"invalid key\"}", Encoding.UTF8, "application/json")
                });
            }

            if (key == "AIzaBusyKey22222222")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.TooManyRequests)
                {
                    Content = new StringContent("{\"error\":\"rate limited\"}", Encoding.UTF8, "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"name\":\"auth_tokens/ephemeral-live-xyz\"}", Encoding.UTF8, "application/json")
            });
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaDeadKey11111111,AIzaBusyKey22222222",
                ["Gemini:FallbackApiKey"] = "AIzaGoodKey33333333"
            })
            .Build();

        var tracker = new ProviderKeyHealthTracker();
        var utcNow = new DateTimeOffset(2026, 12, 9, 10, 0, 0, TimeSpan.Zero);
        using var httpClient = new HttpClient(handler);
        var service = new GeminiLiveTokenService(
            httpClient,
            config,
            tracker,
            NullLogger<GeminiLiveTokenService>.Instance,
            new FixedTimeProvider(utcNow));

        var result = await service.CreateEphemeralTokenAsync(CreateSampleRequest());

        result.IsSuccess.Should().BeTrue();
        result.Value!.EphemeralToken.Should().Be("auth_tokens/ephemeral-live-xyz");
        result.Value.Model.Should().Be("gemini-3.8-live");
        result.Value.ExpiresAtUtc.Should().Be(utcNow.UtcDateTime.AddSeconds(360));
        seenKeys.Should().Contain("AIzaGoodKey33333333");
        tracker.IsDead("gemini", "AIzaDeadKey11111111").Should().BeTrue();
        tracker.IsInCooldown("gemini", "AIzaBusyKey22222222", "gemini-3.8-live").Should().BeTrue();
    }

    [Fact(DisplayName = "LIVE-TOKEN-04: Dừng sớm ngay khi gặp 400 Bad Request và bật BypassRetry khi pool nhiều khóa")]
    public async Task CreateEphemeralTokenAsync_StopsEarlyOnBadRequest_AndSetsBypassRetryForMultiKeyPool()
    {
        var callCount = 0;
        var sawBypassRetry = false;
        var handler = new StubHttpMessageHandler((req, _) =>
        {
            callCount++;
            if (req.Options.TryGetValue(ExternalDependencyHttpHandler.BypassRetryOptionKey, out var bypass) && bypass)
            {
                sawBypassRetry = true;
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest)
            {
                Content = new StringContent("{\"error\":\"invalid argument\"}", Encoding.UTF8, "application/json")
            });
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaKeyAlpha111111,AIzaKeyBeta2222222",
                ["Gemini:FallbackApiKey"] = "AIzaKeyGamma333333"
            })
            .Build();

        using var httpClient = new HttpClient(handler);
        var service = new GeminiLiveTokenService(httpClient, config, new ProviderKeyHealthTracker());
        var result = await service.CreateEphemeralTokenAsync(CreateSampleRequest());

        result.IsSuccess.Should().BeFalse();
        result.Error.Should().StartWith("SERVICE_UNAVAILABLE:");
        callCount.Should().Be(1, "400 Bad Request là lỗi schema cố định, phải dừng sớm thay vì gửi lặp sang mọi khóa");
        sawBypassRetry.Should().BeTrue("pool nhiều khóa phải bật BypassRetry để xoay khóa ngay khi gặp 429");
    }

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<string> Messages { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            Messages.Add(formatter(state, exception));
        }
    }

    [Fact(DisplayName = "LIVE-TOKEN-05: FallbackApiKey luôn đứng cuối qua nhiều lượt gọi khi khóa chính còn khỏe")]
    public async Task CreateEphemeralTokenAsync_KeepsFallbackKeyStrictlyLast_AcrossMultipleCalls()
    {
        var firstKeysPerCall = new List<string>();
        var handler = new StubHttpMessageHandler((req, _) =>
        {
            var key = string.Join(",", req.Headers.GetValues("x-goog-api-key"));
            firstKeysPerCall.Add(key);
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"name\":\"auth_tokens/primary-ok\"}", Encoding.UTF8, "application/json")
            });
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaPrimaryAlpha1111,AIzaPrimaryBeta2222",
                ["Gemini:FallbackApiKey"] = "AIzaFallbackLast9999"
            })
            .Build();

        using var httpClient = new HttpClient(handler);
        var service = new GeminiLiveTokenService(httpClient, config, new ProviderKeyHealthTracker());

        for (var i = 0; i < 4; i++)
        {
            var res = await service.CreateEphemeralTokenAsync(CreateSampleRequest());
            res.IsSuccess.Should().BeTrue();
        }

        firstKeysPerCall.Should().HaveCount(4);
        firstKeysPerCall.Should().NotContain("AIzaFallbackLast9999");
        firstKeysPerCall.Should().Contain("AIzaPrimaryAlpha1111");
        firstKeysPerCall.Should().Contain("AIzaPrimaryBeta2222");
    }

    [Fact(DisplayName = "LIVE-TOKEN-06: HTTP 400 API_KEY_INVALID đánh dấu dead và xoay khóa dự phòng; lỗi 400 khác dừng sớm")]
    public async Task CreateEphemeralTokenAsync_RotatesOnApiKeyInvalid400_AndFailsFastOnNonKey400()
    {
        var seenKeys = new List<string>();
        var handler = new StubHttpMessageHandler((req, _) =>
        {
            var key = string.Join(",", req.Headers.GetValues("x-goog-api-key"));
            seenKeys.Add(key);

            if (key == "AIzaInvalid400Key1111")
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent("{\"error\":{\"status\":\"INVALID_ARGUMENT\",\"message\":\"API key not valid\",\"details\":[{\"reason\":\"API_KEY_INVALID\"}]}}", Encoding.UTF8, "application/json")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"name\":\"auth_tokens/recovered-from-400-key\"}", Encoding.UTF8, "application/json")
            });
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaInvalid400Key1111",
                ["Gemini:FallbackApiKey"] = "AIzaHealthyKey2222"
            })
            .Build();

        var tracker = new ProviderKeyHealthTracker();
        using var httpClient = new HttpClient(handler);
        var service = new GeminiLiveTokenService(httpClient, config, tracker);

        var res = await service.CreateEphemeralTokenAsync(CreateSampleRequest());
        res.IsSuccess.Should().BeTrue();
        res.Value!.EphemeralToken.Should().Be("auth_tokens/recovered-from-400-key");
        seenKeys.Should().Equal("AIzaInvalid400Key1111", "AIzaHealthyKey2222");
        tracker.IsDead("gemini", "AIzaInvalid400Key1111").Should().BeTrue();
    }

    [Fact(DisplayName = "LIVE-TOKEN-07: BrokenCircuitException dừng xoay khóa ngay lập tức và trả SERVICE_UNAVAILABLE")]
    public async Task CreateEphemeralTokenAsync_StopsRotationImmediatelyOnBrokenCircuitException()
    {
        var callCount = 0;
        var handler = new StubHttpMessageHandler((_, _) =>
        {
            callCount++;
            throw new HttpRequestException(
                "Dependency GeminiLive circuit is open.",
                new BrokenCircuitException("Circuit is open"),
                HttpStatusCode.ServiceUnavailable);
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaKeyOne11111111,AIzaKeyTwo22222222",
                ["Gemini:FallbackApiKey"] = "AIzaKeyThree333333"
            })
            .Build();

        using var httpClient = new HttpClient(handler);
        var service = new GeminiLiveTokenService(httpClient, config, new ProviderKeyHealthTracker());

        var res = await service.CreateEphemeralTokenAsync(CreateSampleRequest());
        res.IsSuccess.Should().BeFalse();
        res.Error.Should().StartWith("SERVICE_UNAVAILABLE:");
        callCount.Should().Be(1);
    }

    [Fact(DisplayName = "LIVE-TOKEN-08: Pool rỗng/placeholder trả SERVICE_UNAVAILABLE; 200 OK thiếu 'name' trả SERVICE_UNAVAILABLE; se_client SWR* & ẩn API key khỏi log/error")]
    public async Task CreateEphemeralTokenAsync_HandlesEmptyPool_MissingTokenName_SeClientPrompt_AndKeyRedaction()
    {
        // 1. Empty / placeholder pool -> SERVICE_UNAVAILABLE
        var emptyConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "YOUR_GEMINI_API_KEY,<replace_me>",
                ["Gemini:FallbackApiKey"] = "sk-placeholder-key"
            })
            .Build();
        using var unusedClient = new HttpClient(new StubHttpMessageHandler((_, _) => throw new InvalidOperationException("Should not send")));
        var emptyService = new GeminiLiveTokenService(unusedClient, emptyConfig, new ProviderKeyHealthTracker());
        var emptyRes = await emptyService.CreateEphemeralTokenAsync(CreateSampleRequest());
        emptyRes.IsSuccess.Should().BeFalse();
        emptyRes.Error.Should().StartWith("SERVICE_UNAVAILABLE:");

        // 2. 200 OK thiếu trường 'name' -> thử khóa kế tiếp hoặc trả SERVICE_UNAVAILABLE
        var missingNameHandler = new StubHttpMessageHandler((_, _) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"token\":\"wrong_field\"}", Encoding.UTF8, "application/json")
            }));
        var validConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = "AIzaSecretAlpha123456"
            })
            .Build();
        using var missingNameClient = new HttpClient(missingNameHandler);
        var missingNameService = new GeminiLiveTokenService(missingNameClient, validConfig, new ProviderKeyHealthTracker());
        var missingNameRes = await missingNameService.CreateEphemeralTokenAsync(CreateSampleRequest());
        missingNameRes.IsSuccess.Should().BeFalse();
        missingNameRes.Error.Should().StartWith("SERVICE_UNAVAILABLE:");

        // 3. Môn SE khác (SWR302) dùng chung vai Trợ giảng chuyên ngành Tiếng Việt và nạp đúng mã môn
        var swrPrompt = GeminiLiveTokenService.BuildSystemInstruction(CreateSampleRequest("SWR302", isEnglishCourse: false));
        swrPrompt.Should().Contain("SWR302");
        swrPrompt.Should().Contain("Trợ giảng");
        swrPrompt.Should().Contain("CẤM CHẤM ĐIỂM GIỮA PHIÊN");

        // 4. Redact API key trong error snippet và ILogger
        var secretKey = "AIzaVerySecretLeakTest987654";
        var logger = new CapturingLogger<GeminiLiveTokenService>();
        var leakConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKeys"] = secretKey
            })
            .Build();
        var leakyErrorHandler = new StubHttpMessageHandler((_, _) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.BadRequest)
            {
                Content = new StringContent($"{{\"error\":\"Rejected key {secretKey} on schema\"}}", Encoding.UTF8, "application/json")
            }));
        using var leakyClient = new HttpClient(leakyErrorHandler);
        var leakyService = new GeminiLiveTokenService(leakyClient, leakConfig, new ProviderKeyHealthTracker(), logger);
        var leakyRes = await leakyService.CreateEphemeralTokenAsync(CreateSampleRequest());

        leakyRes.IsSuccess.Should().BeFalse();
        leakyRes.Error.Should().NotContain(secretKey);
        logger.Messages.Should().NotBeEmpty();
        logger.Messages.Should().NotContain(m => m.Contains(secretKey, StringComparison.Ordinal));
        logger.Messages.Should().Contain(m => m.Contains("[REDACTED_KEY]", StringComparison.Ordinal));
    }
}
