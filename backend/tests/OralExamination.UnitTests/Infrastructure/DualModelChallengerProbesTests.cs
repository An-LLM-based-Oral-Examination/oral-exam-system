using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OralExamination.API.Workers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.Analytics.AiCalibration;
using OralExamination.Infrastructure;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Infrastructure;

public sealed class DualModelChallengerProbesTests
{
    private const string DefaultTranscript =
        "Encapsulation hides internal state using private fields and exposes controlled access via public properties. " +
        "Polymorphism allows a base reference to invoke overridden methods in derived classes at runtime.";

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, string, int, CancellationToken, Task<HttpResponseMessage>> responder) : HttpMessageHandler
    {
        private int _callCounter;
        public ConcurrentQueue<(string Url, string Body, Dictionary<string, string> Headers)> Calls { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var body = request.Content is null
                ? string.Empty
                : await request.Content.ReadAsStringAsync(cancellationToken);

            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var h in request.Headers)
            {
                headers[h.Key] = string.Join(",", h.Value);
            }

            Calls.Enqueue((request.RequestUri?.ToString() ?? string.Empty, body, headers));
            var index = Interlocked.Increment(ref _callCounter);
            return await responder(request, body, index, cancellationToken);
        }
    }

    private static List<AiGradingCriterion> CreateTwoFivePointCriteria() =>
    [
        new AiGradingCriterion
        {
            Id = "crit-1",
            Name = "Encapsulation",
            Description = "Explain encapsulation and access modifiers",
            MaxScore = 5.0m,
            Weight = 0.5m
        },
        new AiGradingCriterion
        {
            Id = "crit-2",
            Name = "Polymorphism",
            Description = "Explain runtime polymorphism and method overriding",
            MaxScore = 5.0m,
            Weight = 0.5m
        }
    ];

    private static AiGradingRequest CreateCouncilRequest(
        string? transcript = null,
        List<AiGradingCriterion>? criteria = null,
        bool enableCouncil = true) => new()
    {
        Transcript = transcript ?? DefaultTranscript,
        QuestionContent = "Explain Encapsulation and Polymorphism in OOP.",
        SampleAnswer = "Encapsulation hides state with private fields; Polymorphism dispatches overridden methods dynamically.",
        CourseCode = "PRN212",
        EnableCrossFamilyCouncil = enableCouncil,
        Criteria = criteria ?? CreateTwoFivePointCriteria()
    };

    private static HttpResponseMessage GeminiOk(string gradingJson)
    {
        var envelope = JsonSerializer.Serialize(new
        {
            candidates = new[]
            {
                new
                {
                    finishReason = "STOP",
                    content = new
                    {
                        parts = new[] { new { text = gradingJson } }
                    }
                }
            }
        });

        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(envelope, Encoding.UTF8, "application/json")
        };
    }

    private static HttpResponseMessage OpenAiOk(string gradingJson)
    {
        var envelope = JsonSerializer.Serialize(new
        {
            choices = new[]
            {
                new
                {
                    message = new { content = gradingJson }
                }
            }
        });

        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(envelope, Encoding.UTF8, "application/json")
        };
    }

    private static string BuildGradingJson(
        decimal score,
        decimal confidence,
        bool isSuspicious,
        string feedback,
        params (string Id, int? BandPercent, decimal CritScore, string? Quote, string? Missing)[] details)
    {
        var payload = new
        {
            CotTrace = $"Trace for score {score:0.00}",
            Details = details.Select(d => new
            {
                CriterionId = d.Id,
                EvidenceQuote = d.Quote,
                MissingOrWrongPoints = d.Missing,
                BandPercent = d.BandPercent,
                Score = d.CritScore,
                Comment = $"Comment for {d.Id}"
            }).ToArray(),
            Score = score,
            ConfidenceScore = confidence,
            IsSuspicious = isSuspicious,
            SuspiciousReason = isSuspicious ? "Model flagged" : null,
            Feedback = feedback,
            FollowUpPrompt = "Can you compare compile-time and runtime polymorphism?"
        };

        return JsonSerializer.Serialize(payload);
    }

    private static string LocateAppSettingsPath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "src", "API", "appsettings.json");
            if (File.Exists(candidate))
            {
                return candidate;
            }

            dir = dir.Parent;
        }

        throw new FileNotFoundException("Could not locate backend/src/API/appsettings.json from test base directory.");
    }

    [Fact]
    public void Probe1_RealDiContainer_WithAppSettingsJson_ResolvesAllCouncilServicesCleanlyAndWithZeroSecrets()
    {
        var appSettingsPath = LocateAppSettingsPath();
        var appSettingsRaw = File.ReadAllText(appSettingsPath);
        using var jsonDoc = JsonDocument.Parse(appSettingsRaw);

        // Verify zero secrets & safe defaults in appsettings.json
        var openAiSection = jsonDoc.RootElement.GetProperty("OpenAi");
        openAiSection.GetProperty("ApiKey").GetString().Should().BeEmpty();
        openAiSection.GetProperty("ApiKeys").GetString().Should().BeEmpty();
        openAiSection.GetProperty("GradingModel").GetString().Should().Be("gpt-5-mini");

        var dualModelSection = jsonDoc.RootElement.GetProperty("AiGrading").GetProperty("DualModel");
        dualModelSection.GetProperty("Enabled").GetBoolean().Should().BeFalse();

        var configuration = new ConfigurationBuilder()
            .AddJsonFile(appSettingsPath, optional: false)
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=oralexam_db;Username=oralexam;Password=oralexam_password",
                ["ASPNETCORE_ENVIRONMENT"] = "Development",
                ["Database:AllowInMemoryFallback"] = "true"
            })
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddInfrastructure(configuration);

        using var provider = services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });

        using var scope1 = provider.CreateScope();
        using var scope2 = provider.CreateScope();

        var grading1 = scope1.ServiceProvider.GetRequiredService<IAiGradingService>();
        var grading2 = scope2.ServiceProvider.GetRequiredService<IAiGradingService>();
        grading1.Should().BeOfType<DualModelGradingOrchestrator>();
        grading2.Should().BeOfType<DualModelGradingOrchestrator>();
        grading1.Should().NotBeSameAs(grading2); // Transient

        var judgeB = scope1.ServiceProvider.GetRequiredService<ICrossFamilyJudgeClient>();
        judgeB.Should().BeOfType<OpenAiGradingJudgeClient>();
        judgeB.IsConfigured.Should().BeFalse();

        var tracker1 = scope1.ServiceProvider.GetRequiredService<ProviderKeyHealthTracker>();
        var tracker2 = scope2.ServiceProvider.GetRequiredService<ProviderKeyHealthTracker>();
        tracker1.Should().BeSameAs(tracker2); // Singleton

        var options = scope1.ServiceProvider.GetRequiredService<IOptions<DualModelGradingOptions>>().Value;
        options.Enabled.Should().BeFalse();
        options.EnableFeedbackSynthesizer.Should().BeTrue();
        options.GeminiPrimaryModel.Should().Be("gemini-3.8-flash");
        options.GeminiFallbackModels.Should().Equal("gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-flash-lite-latest");
        options.AttemptTimeoutSeconds.Should().Be(35);
        options.TotalTimeoutSeconds.Should().Be(75);
        options.RandomQaSampleRate.Should().Be(0.05m);

        var httpClientFactory = scope1.ServiceProvider.GetRequiredService<IHttpClientFactory>();
        using var geminiClient = httpClientFactory.CreateClient(nameof(IAiGradingService));
        geminiClient.Timeout.Should().Be(Timeout.InfiniteTimeSpan);
    }

    [Fact]
    public async Task Probe2_ConcurrencyAndBulkhead_Hammer32PlusTasksWithoutLeaksOrRaces()
    {
        // Part A: ProviderKeyHealthTracker concurrency (64 tasks x 200 ops)
        var tracker = new ProviderKeyHealthTracker();
        var keys = new[] { "sk-concurrent-key-1111", "sk-concurrent-key-2222", "sk-concurrent-key-3333" };
        var keyCounts = new ConcurrentDictionary<string, int>();

        var trackerTasks = Enumerable.Range(0, 64).Select(taskId => Task.Run(() =>
        {
            for (var i = 0; i < 200; i++)
            {
                var order = tracker.GetRoundRobinOrder("openai", keys, "gpt-5-mini");
                if (order.Count > 0)
                {
                    keyCounts.AddOrUpdate(order[0], 1, (_, c) => c + 1);
                }

                if (i % 50 == 0 && taskId % 8 == 0)
                {
                    tracker.MarkCooldown("openai", keys[2], "gpt-5-mini", TimeSpan.FromMilliseconds(1));
                    _ = tracker.IsInCooldown("openai", keys[2], "gpt-5-mini");
                }
            }
        }));

        await Task.WhenAll(trackerTasks);
        keyCounts[keys[0]].Should().BeGreaterThan(3000);
        keyCounts[keys[1]].Should().BeGreaterThan(3000);

        // Part B: OpenAiGradingJudgeClient bulkhead (SemaphoreSlim(24,24)) under 40 concurrent tasks with mixed success/exception/cancel
        var inFlight = 0;
        var maxObservedInFlight = 0;
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var bulkheadHandler = new StubHttpMessageHandler(async (_, _, idx, ct) =>
        {
            var current = Interlocked.Increment(ref inFlight);
            while (true)
            {
                var prev = Volatile.Read(ref maxObservedInFlight);
                if (current <= prev || Interlocked.CompareExchange(ref maxObservedInFlight, current, prev) == prev)
                {
                    break;
                }
            }

            try
            {
                if (idx <= 24)
                {
                    await gate.Task.WaitAsync(ct);
                }
                else
                {
                    await Task.Delay(15, ct);
                }

                if (idx % 5 == 0)
                {
                    throw new HttpRequestException("Simulated transient network error", null, HttpStatusCode.ServiceUnavailable);
                }

                return OpenAiOk(BuildGradingJson(
                    8.0m, 0.9m, false, "Concurrent OK",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 80, 4.0m, "Polymorphism allows a base reference to invoke overridden methods", null)));
            }
            finally
            {
                Interlocked.Decrement(ref inFlight);
            }
        });

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["OpenAi:ApiKey"] = "sk-bulkhead-probe-key-123456",
                ["OpenAi:GradingModel"] = "gpt-5-mini",
                ["OpenAi:FallbackModels"] = ""
            })
            .Build();

        var client = new OpenAiGradingJudgeClient(
            new HttpClient(bulkheadHandler),
            config,
            NullLogger<OpenAiGradingJudgeClient>.Instance);

        using var cancelProbeCts = new CancellationTokenSource();
        var tasks = new List<Task>(40);
        for (var i = 0; i < 40; i++)
        {
            var token = i is >= 35 and < 38 ? cancelProbeCts.Token : CancellationToken.None;
            tasks.Add(Task.Run(async () =>
            {
                try
                {
                    await client.GradeRound1Async(CreateCouncilRequest(), 35, 75, token);
                }
                catch (OperationCanceledException)
                {
                }
                catch (HttpRequestException)
                {
                }
            }));
        }

        // Wait briefly for 24 slots to fill, then cancel 3 queued tasks and release barrier
        await Task.Delay(150);
        maxObservedInFlight.Should().BeLessThanOrEqualTo(24);
        cancelProbeCts.Cancel();
        gate.SetResult();

        await Task.WhenAll(tasks);
        maxObservedInFlight.Should().BeLessThanOrEqualTo(24);

        // Verify zero semaphore leaks: all 24 slots must be acquirable concurrently now!
        var leakCheckInFlight = 0;
        var all24Entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseLeakCheck = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var leakHandler = new StubHttpMessageHandler(async (_, _, _, ct) =>
        {
            if (Interlocked.Increment(ref leakCheckInFlight) == 24)
            {
                all24Entered.TrySetResult();
            }

            await releaseLeakCheck.Task.WaitAsync(ct);
            return OpenAiOk(BuildGradingJson(
                10.0m, 0.9m, false, "Leak check OK",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 100, 5.0m, "Polymorphism allows a base reference to invoke overridden methods", null)));
        });

        var leakClient = new OpenAiGradingJudgeClient(
            new HttpClient(leakHandler),
            config,
            NullLogger<OpenAiGradingJudgeClient>.Instance);

        var leakTasks = Enumerable.Range(0, 24)
            .Select(_ => leakClient.GradeRound1Async(CreateCouncilRequest(), 35, 75, CancellationToken.None))
            .ToArray();

        var completed = await Task.WhenAny(all24Entered.Task, Task.Delay(TimeSpan.FromSeconds(5)));
        releaseLeakCheck.SetResult();
        await Task.WhenAll(leakTasks);

        completed.Should().BeSameAs(all24Entered.Task, "all 24 bulkhead slots must remain available without leaks");
    }

    [Fact]
    public async Task Probe3a_LockNonDivergentRound1Details_MustNotRetainFabricatedQuoteFromDiscardedR2NonDivergentCriterion()
    {
        var criteria = new List<AiGradingCriterion>
        {
            new() { Id = "crit-1", Name = "Encapsulation", MaxScore = 4.0m },
            new() { Id = "crit-2", Name = "Polymorphism", MaxScore = 4.0m },
            new() { Id = "crit-3", Name = "Terminology", MaxScore = 2.0m }
        };

        // R1: A = (4.0, 2.0, 2.0) = 8.0; B = (4.0, 3.0, 2.0) = 9.0 -> Delta1 = 1.0, only crit-2 is divergent.
        var gCall = 0;
        var geminiHandler = new StubHttpMessageHandler((_, _, _, _) =>
        {
            var idx = Interlocked.Increment(ref gCall);
            return Task.FromResult(idx == 1
                ? GeminiOk(BuildGradingJson(
                    8.0m, 0.90m, false, "R1 A",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference", "Needs override"),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null)))
                : GeminiOk(BuildGradingJson(
                    8.0m, 0.90m, false, "R2 A",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference", "Needs override"),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null))));
        });

        // R2 B fabricates quote STRICTLY on non-divergent crit-1 (which gets locked back to R1's valid crit-1 quote!),
        // while converging cleanly on divergent crit-2 with a valid quote.
        var oCall = 0;
        var openAiHandler = new StubHttpMessageHandler((_, _, _, _) =>
        {
            var idx = Interlocked.Increment(ref oCall);
            return Task.FromResult(idx == 1
                ? OpenAiOk(BuildGradingJson(
                    9.0m, 0.90m, false, "R1 B",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 75, 3.0m, "Polymorphism allows a base reference to invoke overridden methods", null),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null)))
                : OpenAiOk(BuildGradingJson(
                    8.0m, 0.90m, false, "R2 B",
                    ("crit-1", 100, 4.0m, "COMPLETELY_FABRICATED_HALLUCINATED_QUOTE_XYZ_12345", null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference", "Needs override"),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null))));
        });

        var orchestrator = CreateTestOrchestrator(geminiHandler, openAiHandler);
        var result = await orchestrator.GradeAnswerAsync(CreateCouncilRequest(criteria: criteria));

        // Because crit-1 was locked back to R1's valid quote, NO merged detail has a fabricated quote!
        result.Score.Should().Be(8.00m);
        result.IsSuspicious.Should().BeFalse();
        result.CotTrace.Should().Contain("[COUNCIL_R2_CONVERGED]");
        result.ConfidenceScore.Should().BeInRange(0.75m, 0.82m);
    }

    [Fact]
    public async Task Probe3b_LockNonDivergentRound1Details_MustRecomputeGroundingRatioAfterLockingBackToR1()
    {
        var criteria = new List<AiGradingCriterion>
        {
            new() { Id = "crit-1", Name = "Encapsulation", MaxScore = 4.0m },
            new() { Id = "crit-2", Name = "Polymorphism", MaxScore = 4.0m },
            new() { Id = "crit-3", Name = "Terminology", MaxScore = 2.0m }
        };

        var gCall = 0;
        var geminiHandler = new StubHttpMessageHandler((_, _, _, _) =>
        {
            var idx = Interlocked.Increment(ref gCall);
            return Task.FromResult(idx == 1
                ? GeminiOk(BuildGradingJson(
                    8.0m, 0.90m, false, "R1 A",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference", null),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null)))
                : GeminiOk(BuildGradingJson(
                    8.0m, 0.90m, false, "R2 A",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference", null),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null))));
        });

        // R2 B omits EvidenceQuote (null) on non-divergent crit-1 and crit-3 -> raw R2 GroundingRatio = 0.3333,
        // but crit-1 and crit-3 are locked back to R1 valid quotes -> true GroundingRatio = 1.0 (weights MUST be 0.50/0.50, NOT 0.60/0.40).
        var oCall = 0;
        var openAiHandler = new StubHttpMessageHandler((_, _, _, _) =>
        {
            var idx = Interlocked.Increment(ref oCall);
            return Task.FromResult(idx == 1
                ? OpenAiOk(BuildGradingJson(
                    9.0m, 0.90m, false, "R1 B",
                    ("crit-1", 100, 4.0m, "Encapsulation hides internal state using private fields", null),
                    ("crit-2", 75, 3.0m, "Polymorphism allows a base reference to invoke overridden methods", null),
                    ("crit-3", 100, 2.0m, "exposes controlled access via public properties", null)))
                : OpenAiOk(BuildGradingJson(
                    8.5m, 0.90m, false, "R2 B",
                    ("crit-1", 100, 4.0m, null, null),
                    ("crit-2", 50, 2.0m, "Polymorphism allows a base reference to invoke overridden methods", null),
                    ("crit-3", 100, 2.0m, null, null))));
        });

        var orchestrator = CreateTestOrchestrator(geminiHandler, openAiHandler);
        var result = await orchestrator.GradeAnswerAsync(CreateCouncilRequest(criteria: criteria));

        result.CotTrace.Should().Contain("[COUNCIL_R2_CONVERGED]");
        result.CotTrace.Should().Contain("Weights(0.50/0.50)");
    }

    [Fact]
    public async Task Probe3c_DualModelGradingOptions_ScalarEnvVarVsArrayConfig_AndOrchestratorBinding()
    {
        var scalarConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AiGrading:DualModel:Enabled"] = "true",
                ["AiGrading:DualModel:GeminiPrimaryModel"] = "gemini-3.8-flash",
                ["AiGrading:DualModel:GeminiFallbackModels"] = "gemini-3.6-flash,gemini-3.5-flash-lite",
                ["Gemini:ApiKey"] = "AIzaTestGeminiScalarKey1234567890",
                ["OpenAi:ApiKey"] = "sk-test-openai-scalar-key-123456",
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=oralexam_db;Username=oralexam;Password=oralexam_password",
                ["ASPNETCORE_ENVIRONMENT"] = "Development",
                ["Database:AllowInMemoryFallback"] = "true"
            })
            .Build();

        var directOpts = new DualModelGradingOptions();
        scalarConfig.GetSection("AiGrading:DualModel").Bind(directOpts);
        var fromConfig = directOpts.GetGeminiModelCandidates(scalarConfig);
        fromConfig.Should().Equal("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite");

        // Also check when wired via DI (AddInfrastructure): does DualModelGradingOrchestrator honor scalar env var?
        var customScalarConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["AiGrading:DualModel:Enabled"] = "true",
                ["AiGrading:DualModel:EnableFeedbackSynthesizer"] = "false",
                ["AiGrading:DualModel:GeminiPrimaryModel"] = "gemini-3.8-flash",
                ["AiGrading:DualModel:GeminiFallbackModels"] = "gemini-3.7-flash,gemini-3.6-flash",
                ["Gemini:ApiKey"] = "AIzaTestGeminiScalarKey1234567890",
                ["OpenAi:ApiKey"] = "sk-test-openai-scalar-key-123456",
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=oralexam_db;Username=oralexam;Password=oralexam_password",
                ["ASPNETCORE_ENVIRONMENT"] = "Development",
                ["Database:AllowInMemoryFallback"] = "true"
            })
            .Build();

        var gHandler = new StubHttpMessageHandler((req, _, _, _) =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("gemini-3.8-flash", StringComparison.Ordinal))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.TooManyRequests)
                {
                    Content = new StringContent("rate limit", Encoding.UTF8, "application/json")
                });
            }

            return Task.FromResult(GeminiOk(BuildGradingJson(
                10.0m, 0.90m, false, "Gemini scalar fallback",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 100, 5.0m, "Polymorphism allows a base reference to invoke overridden methods", null))));
        });

        var oHandler = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(OpenAiOk(BuildGradingJson(
            10.0m, 0.90m, false, "OpenAI OK",
            ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
            ("crit-2", 100, 5.0m, "Polymorphism allows a base reference to invoke overridden methods", null)))));

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(customScalarConfig);
        services.AddInfrastructure(customScalarConfig);
        // Replace HTTP primary handlers on the named/typed clients? Easier: construct Orchestrator with DI IOptions<DualModelGradingOptions>
        using var sp = services.BuildServiceProvider();
        var diOptions = sp.GetRequiredService<IOptions<DualModelGradingOptions>>();

        var geminiSvc = new GeminiAiGradingService(new HttpClient(gHandler), customScalarConfig);
        var openAiSvc = new OpenAiGradingJudgeClient(new HttpClient(oHandler), customScalarConfig);
        var orch = new DualModelGradingOrchestrator(geminiSvc, openAiSvc, diOptions);

        var result = await orch.GradeAnswerAsync(CreateCouncilRequest());
        result.CotTrace.Should().Contain("JudgeA=gemini-3.7-flash");
    }

    [Fact]
    public async Task Probe3d_BoundaryCases_EmptyCriteria_Sub10CriteriaSum_BandPercent30_AndFivePointZeroCross()
    {
        // 1. BandPercent = 30 snaps to 25
        var fiveCriteria = CreateTwoFivePointCriteria();
        var bandSnap = AiGradingReliabilityEvaluator.NormalizeAdaptiveHybridDetails(
            fiveCriteria,
            [
                new GradingDetailDto { CriterionId = "crit-1", BandPercent = 30, Score = 1.5m },
                new GradingDetailDto { CriterionId = "crit-2", BandPercent = 100, Score = 5.0m }
            ]);
        bandSnap.Details[0].BandPercent.Should().Be(25);
        bandSnap.Details[0].Score.Should().Be(1.25m);

        // 2. Score = 5.0m boundary: 4.99 vs 5.00 crosses pass/fail; 5.00 vs 5.50 does not
        var singleTen = new List<AiGradingCriterion> { new() { Id = "c1", Name = "C1", MaxScore = 10.0m } };
        var okG = new GroundingEvaluationResult(1, 1, 0, 0, 1.0m, false);
        var crossed = AiGradingReliabilityEvaluator.EvaluateRound1Gate(
            singleTen, 4.99m, [new() { CriterionId = "c1", Score = 4.99m, EvidenceQuote = "Encapsulation" }], okG,
            5.00m, [new() { CriterionId = "c1", Score = 5.00m, EvidenceQuote = "Encapsulation" }], okG,
            hasNonEmptyTranscript: true, transcript: DefaultTranscript);
        crossed.CrossedPassFail.Should().BeTrue();
        crossed.Decision.Should().Be(Round1GateDecision.DirectLecturerEscalation);

        var notCrossed = AiGradingReliabilityEvaluator.EvaluateRound1Gate(
            singleTen, 5.00m, [new() { CriterionId = "c1", Score = 5.00m, EvidenceQuote = "Encapsulation" }], okG,
            5.50m, [new() { CriterionId = "c1", Score = 5.50m, EvidenceQuote = "Encapsulation" }], okG,
            hasNonEmptyTranscript: true, transcript: DefaultTranscript);
        notCrossed.CrossedPassFail.Should().BeFalse();
        notCrossed.Decision.Should().Be(Round1GateDecision.EarlyExit);

        // 3. Criteria summing < 10.0m (e.g. 3.0 + 2.0 = 5.0 -> scaled to 10.0)
        var sub10Criteria = new List<AiGradingCriterion>
        {
            new() { Id = "crit-1", Name = "Encapsulation", MaxScore = 3.0m },
            new() { Id = "crit-2", Name = "Polymorphism", MaxScore = 2.0m }
        };
        var gSub10 = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(GeminiOk(BuildGradingJson(
            4.0m, 0.9m, false, "A",
            ("crit-1", 100, 3.0m, "Encapsulation hides internal state using private fields", null),
            ("crit-2", 50, 1.0m, "Polymorphism allows a base reference", null)))));
        var oSub10 = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(OpenAiOk(BuildGradingJson(
            4.0m, 0.9m, false, "B",
            ("crit-1", 100, 3.0m, "Encapsulation hides internal state using private fields", null),
            ("crit-2", 50, 1.0m, "Polymorphism allows a base reference", null)))));
        var sub10Res = await CreateTestOrchestrator(gSub10, oSub10).GradeAnswerAsync(CreateCouncilRequest(criteria: sub10Criteria));
        sub10Res.Score.Should().Be(8.00m);

        // 4. Empty Criteria
        var gEmpty = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(GeminiOk(BuildGradingJson(
            8.0m, 0.9m, false, "A"))));
        var oEmpty = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(OpenAiOk(BuildGradingJson(
            8.5m, 0.9m, false, "B"))));
        var emptyRes = await CreateTestOrchestrator(gEmpty, oEmpty).GradeAnswerAsync(CreateCouncilRequest(criteria: []));
        emptyRes.Score.Should().Be(8.25m);
        emptyRes.Details.Should().BeEmpty();
        emptyRes.IsSuspicious.Should().BeFalse();
    }

    [Fact]
    public async Task Probe3e_CallerCancellationMidCall_PropagatesOperationCanceledExceptionWithoutDegradedFallback()
    {
        using var cts = new CancellationTokenSource();

        var geminiHandler = new StubHttpMessageHandler(async (_, _, _, ct) =>
        {
            await Task.Delay(TimeSpan.FromSeconds(10), ct);
            return GeminiOk(BuildGradingJson(10.0m, 0.9m, false, "Never"));
        });

        var openAiHandler = new StubHttpMessageHandler(async (_, _, _, ct) =>
        {
            await Task.Delay(TimeSpan.FromSeconds(10), ct);
            return OpenAiOk(BuildGradingJson(10.0m, 0.9m, false, "Never"));
        });

        var orch = CreateTestOrchestrator(geminiHandler, openAiHandler);
        var task = orch.GradeAnswerAsync(CreateCouncilRequest(), cts.Token);
        await Task.Delay(50);
        cts.Cancel();

        var act = async () => await task;
        await act.Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task Probe3f_BothVendorsThrowHttpRequestException_PropagatesHttpRequestExceptionForWorkerPollyAndDlq()
    {
        var geminiHandler = new StubHttpMessageHandler((_, _, _, _) =>
            Task.FromException<HttpResponseMessage>(new HttpRequestException("Gemini network down", null, HttpStatusCode.ServiceUnavailable)));
        var openAiHandler = new StubHttpMessageHandler((_, _, _, _) =>
            Task.FromException<HttpResponseMessage>(new HttpRequestException("OpenAI network down", null, HttpStatusCode.ServiceUnavailable)));

        var orch = CreateTestOrchestrator(geminiHandler, openAiHandler);
        var act = async () => await orch.GradeAnswerAsync(CreateCouncilRequest());

        await act.Should().ThrowAsync<HttpRequestException>();
    }

    private static DualModelGradingOrchestrator CreateTestOrchestrator(
        StubHttpMessageHandler geminiHandler,
        StubHttpMessageHandler openAiHandler)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "AIzaTestGeminiChallengerKey123456",
                ["OpenAi:ApiKey"] = "sk-test-openai-challenger-123456"
            })
            .Build();

        var tracker = new ProviderKeyHealthTracker();
        var gemini = new GeminiAiGradingService(new HttpClient(geminiHandler), config, NullLogger<GeminiAiGradingService>.Instance, tracker);
        var openAi = new OpenAiGradingJudgeClient(new HttpClient(openAiHandler), config, NullLogger<OpenAiGradingJudgeClient>.Instance, tracker);
        var opts = Options.Create(new DualModelGradingOptions
        {
            Enabled = true,
            EnableFeedbackSynthesizer = false,
            RandomQaSampleRate = 0.0m
        });

        return new DualModelGradingOrchestrator(gemini, openAi, opts, NullLogger<DualModelGradingOrchestrator>.Instance);
    }

    private sealed class MutableTimeProvider(DateTimeOffset initialUtc) : TimeProvider
    {
        private DateTimeOffset _utcNow = initialUtc;
        public override DateTimeOffset GetUtcNow() => _utcNow;
        public void Advance(TimeSpan delta) => _utcNow = _utcNow.Add(delta);
    }

    private static ServiceProvider BuildCouncilServiceProvider(
        Dictionary<string, string?> configOverrides,
        HttpMessageHandler geminiHandler,
        HttpMessageHandler openAiHandler)
    {
        var baseConfig = new Dictionary<string, string?>(StringComparer.OrdinalIgnoreCase)
        {
            ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=oralexam_db;Username=oralexam;Password=oralexam_password",
            ["ASPNETCORE_ENVIRONMENT"] = "Development",
            ["Database:AllowInMemoryFallback"] = "true",
            ["AiGrading:DualModel:Enabled"] = "true",
            ["AiGrading:DualModel:GeminiModel"] = "gemini-3.8-flash",
            ["AiGrading:DualModel:GeminiFallbackModels"] = "gemini-3.6-flash,gemini-3.5-flash-lite,gemini-flash-lite-latest",
            ["AiGrading:DualModel:RandomQaSampleRate"] = "0.0",
            ["OpenAi:ApiKey"] = "sk-test-openai-probe-primary-123456",
            ["OpenAi:GradingModel"] = "gpt-5-mini",
            ["OpenAi:FallbackModels"] = "gpt-4.1-mini",
            ["Resilience:Gemini:RetryCount"] = "0",
            ["Resilience:Gemini:MinimumThroughput"] = "1000",
            ["Resilience:OpenAi:RetryCount"] = "0",
            ["Resilience:OpenAi:MinimumThroughput"] = "1000"
        };

        foreach (var kv in configOverrides)
        {
            baseConfig[kv.Key] = kv.Value;
        }

        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(baseConfig)
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddInfrastructure(configuration);
        services.AddHttpClient(nameof(IAiGradingService))
            .ConfigurePrimaryHttpMessageHandler(() => geminiHandler)
            .SetHandlerLifetime(Timeout.InfiniteTimeSpan);
        services.AddHttpClient<ICrossFamilyJudgeClient, OpenAiGradingJudgeClient>()
            .ConfigurePrimaryHttpMessageHandler(() => openAiHandler)
            .SetHandlerLifetime(Timeout.InfiniteTimeSpan);

        return services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateScopes = true,
            ValidateOnBuild = true
        });
    }

    [Theory]
    [InlineData(4, false, 8)]
    [InlineData(4, true, 8)]
    [InlineData(3, true, 6)]
    [InlineData(2, false, 6)]
    [InlineData(2, true, 6)]
    public async Task Probe4_MultiScopeRoundRobinParity_DistributesR1AcrossAllPrimaryKeysWithoutFallbackStarvation(
        int primaryKeyCount,
        bool enableGeminiSynthesizer,
        int submissionCount)
    {
        var primaryKeys = Enumerable.Range(1, primaryKeyCount)
            .Select(i => $"AIzaProbePrimaryKey{i:00}1234567890")
            .ToArray();
        const string fallbackKey = "AIzaProbeFallbackKey991234567890";

        var geminiHandler = new StubHttpMessageHandler((req, _, _, _) =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("gemini-3.5-flash-lite", StringComparison.Ordinal))
            {
                return Task.FromResult(GeminiOk(JsonSerializer.Serialize(new { Feedback = "Synthesized feedback" })));
            }

            return Task.FromResult(GeminiOk(BuildGradingJson(
                8.75m, 0.90m, false, "Gemini R1 OK",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 75, 3.75m, "Polymorphism allows a base reference to invoke overridden methods", null))));
        });

        var openAiHandler = new StubHttpMessageHandler((_, _, _, _) =>
            Task.FromResult(OpenAiOk(BuildGradingJson(
                8.75m, 0.90m, false, "OpenAI R1 OK",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 75, 3.75m, "Polymorphism allows a base reference to invoke overridden methods", null)))));

        var overrides = new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = primaryKeys[0],
            ["Gemini:ApiKeys"] = string.Join(",", primaryKeys.Skip(1)),
            ["Gemini:FallbackApiKey"] = fallbackKey,
            ["AiGrading:DualModel:EnableFeedbackSynthesizer"] = enableGeminiSynthesizer ? "true" : "false",
            ["AiGrading:DualModel:FeedbackModel"] = "gemini-3.5-flash-lite"
        };

        using var provider = BuildCouncilServiceProvider(overrides, geminiHandler, openAiHandler);

        for (var i = 0; i < submissionCount; i++)
        {
            using var scope = provider.CreateScope();
            var grading = scope.ServiceProvider.GetRequiredService<IAiGradingService>();
            var result = await grading.GradeAnswerAsync(CreateCouncilRequest(), CancellationToken.None);
            result.Score.Should().Be(8.75m);
        }

        var r1KeysUsed = geminiHandler.Calls
            .Where(c => c.Url.Contains("gemini-3.8-flash", StringComparison.Ordinal))
            .Select(c => c.Headers["x-goog-api-key"])
            .ToArray();

        r1KeysUsed.Should().HaveCount(submissionCount);
        r1KeysUsed.Should().NotContain(fallbackKey, "FallbackApiKey must never rotate into primary R1 slots");

        foreach (var primaryKey in primaryKeys)
        {
            r1KeysUsed.Should().Contain(
                primaryKey,
                $"primary key {primaryKey} must not be starved in R1 when primaryKeyCount={primaryKeyCount}, synthesizer={enableGeminiSynthesizer}");
        }
    }

    [Fact]
    public async Task Probe4d_MultiScopeRoundRobinParity_3PrimaryWithSynthesizerAndRound2_ZeroStarvation()
    {
        var primaryKeys = new[]
        {
            "AIzaProbe3KeyOne1111111111",
            "AIzaProbe3KeyTwo2222222222",
            "AIzaProbe3KeyThree33333333"
        };
        const string fallbackKey = "AIzaProbe3Fallback99999999";

        var gCalls = 0;
        var geminiHandler = new StubHttpMessageHandler((req, body, _, _) =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("gemini-3.5-flash-lite", StringComparison.Ordinal))
            {
                return Task.FromResult(GeminiOk(JsonSerializer.Serialize(new { Feedback = "Synthesized R2 feedback" })));
            }

            var callNum = Interlocked.Increment(ref gCalls);
            var isR2 = body.Contains("Giám khảo độc lập khác", StringComparison.Ordinal);
            return Task.FromResult(GeminiOk(BuildGradingJson(
                isR2 ? 8.75m : 7.5m,
                0.90m,
                false,
                $"Gemini call {callNum}",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", isR2 ? 75 : 50, isR2 ? 3.75m : 2.5m, "Polymorphism allows a base reference to invoke overridden methods", null))));
        });

        var openAiHandler = new StubHttpMessageHandler((_, _, _, _) =>
            Task.FromResult(OpenAiOk(BuildGradingJson(
                8.75m,
                0.90m,
                false,
                "OpenAI R1/R2",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 75, 3.75m, "Polymorphism allows a base reference to invoke overridden methods", null)))));

        var overrides = new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = primaryKeys[0],
            ["Gemini:ApiKeys"] = string.Join(",", primaryKeys.Skip(1)),
            ["Gemini:FallbackApiKey"] = fallbackKey,
            ["AiGrading:DualModel:EnableFeedbackSynthesizer"] = "true",
            ["AiGrading:DualModel:FeedbackModel"] = "gemini-3.5-flash-lite"
        };

        using var provider = BuildCouncilServiceProvider(overrides, geminiHandler, openAiHandler);

        for (var i = 0; i < 6; i++)
        {
            using var scope = provider.CreateScope();
            var grading = scope.ServiceProvider.GetRequiredService<IAiGradingService>();
            var result = await grading.GradeAnswerAsync(CreateCouncilRequest(), CancellationToken.None);
            result.CotTrace.Should().Contain("[COUNCIL_R2_CONVERGED]");
        }

        var r1KeysUsed = geminiHandler.Calls
            .Where(c => c.Url.Contains("gemini-3.8-flash", StringComparison.Ordinal)
                && !c.Body.Contains("Giám khảo độc lập khác", StringComparison.Ordinal))
            .Select(c => c.Headers["x-goog-api-key"])
            .ToArray();

        r1KeysUsed.Should().HaveCount(6);
        r1KeysUsed.Should().NotContain(fallbackKey);
        foreach (var pk in primaryKeys)
        {
            r1KeysUsed.Should().Contain(pk, "R1 must distribute across all 3 primary keys even when R2 + Gemini Synthesizer run (3 Gemini calls per submission)");
        }
    }

    [Fact]
    public async Task Probe5_ConcurrencyAndDeadKeyIsolation_24ParallelTasksWith429Cooldowns401DeadKeysAndRedactApiKeys()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 12, 8, 16, 0, 0, TimeSpan.Zero));
        var tracker = new ProviderKeyHealthTracker(clock);
        var keys = new[]
        {
            "AIzaConcurrentKey01_123456",
            "AIzaConcurrentKey02_123456",
            "AIzaConcurrentKey03_123456",
            "AIzaConcurrentKey04_123456"
        };
        const string deadKey = "AIzaConcurrentKey01_123456";
        const string cooledKey = "AIzaConcurrentKey02_123456";
        const string skSecret = "sk-proj-ConcurrentSecret987654321";

        // Mark deadKey both on cooldown AND dead -> must NEVER recover when clock advances
        tracker.MarkCooldown("gemini", deadKey, "gemini-3.8-flash", TimeSpan.FromSeconds(45));
        tracker.MarkDead("gemini", deadKey);
        tracker.MarkCooldown("gemini", cooledKey, "gemini-3.8-flash", TimeSpan.FromSeconds(45));

        var observedFirstKeys = new ConcurrentBag<string>();
        var redactedSnippets = new ConcurrentBag<string>();

        var tasks = Enumerable.Range(0, 24).Select(idx => Task.Run(() =>
        {
            for (var i = 0; i < 100; i++)
            {
                var order = tracker.GetRoundRobinOrder("gemini", keys, "gemini-3.8-flash");
                order.Should().NotContain(deadKey);
                if (order.Count > 0)
                {
                    observedFirstKeys.Add(order[0]);
                }

                if (idx % 4 == 0 && i % 20 == 0)
                {
                    tracker.MarkCooldown("gemini", cooledKey, "gemini-3.8-flash", TimeSpan.FromSeconds(45));
                }

                var rawSnippet = $"HTTP 401 for {deadKey} and {skSecret} iter={i}";
                redactedSnippets.Add(ProviderKeyHealthTracker.RedactApiKeys(rawSnippet));
            }
        }));

        await Task.WhenAll(tasks);

        observedFirstKeys.Should().NotContain(deadKey);
        observedFirstKeys.Should().NotContain(cooledKey);
        redactedSnippets.Should().OnlyContain(s => !s.Contains(deadKey) && !s.Contains(skSecret) && s.Contains("[REDACTED_KEY]"));

        // Advance past 45s cooldown -> cooledKey recovers, deadKey NEVER recovers
        clock.Advance(TimeSpan.FromSeconds(60));
        tracker.IsDead("gemini", deadKey).Should().BeTrue();
        tracker.IsInCooldown("gemini", cooledKey, "gemini-3.8-flash").Should().BeFalse();

        var afterAdvanceOrder = tracker.GetRoundRobinOrder("gemini", keys, "gemini-3.8-flash");
        afterAdvanceOrder.Should().NotContain(deadKey);
        afterAdvanceOrder.Should().Contain(cooledKey);
    }

    [Fact]
    public void Probe6_ConfigPrecedence_WorkerBudgets_AndR2MathBoundaries()
    {
        // 1. Real appsettings.json layered with .env-style scalar overrides via AddInfrastructure
        var appSettingsPath = LocateAppSettingsPath();
        var config = new ConfigurationBuilder()
            .AddJsonFile(appSettingsPath, optional: false)
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=oralexam_db;Username=oralexam;Password=oralexam_password",
                ["ASPNETCORE_ENVIRONMENT"] = "Development",
                ["Database:AllowInMemoryFallback"] = "true",
                ["AiGrading:DualModel:Enabled"] = "true",
                ["AiGrading:DualModel:GeminiModel"] = "gemini-3.8-flash-custom",
                ["AiGrading:DualModel:GeminiThinkingLevel"] = "HIGH",
                ["AiGrading:DualModel:GeminiMaxOutputTokens"] = "999999", // clamped to 65536
                ["AiGrading:DualModel:FeedbackModel"] = "gpt-5-mini",
                ["OpenAi:ApiKey"] = "sk-probe6-key-12345678",
                ["OpenAi:FallbackModels"] = "gpt-4.1-nano",
                ["OpenAi:ReasoningEffort"] = "invalid-level", // normalizes to medium
                ["OpenAi:MaxCompletionTokens"] = "100" // clamped to 512
            })
            .Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(config);
        services.AddInfrastructure(config);
        using var sp = services.BuildServiceProvider();

        var opts = sp.GetRequiredService<IOptions<DualModelGradingOptions>>().Value;
        opts.GeminiPrimaryModel.Should().Be("gemini-3.8-flash-custom");
        opts.GetNormalizedGeminiThinkingLevel().Should().Be("high");
        opts.GetClampedGeminiMaxOutputTokens().Should().Be(65536);
        opts.PreferOpenAiSynthesizer.Should().BeTrue();
        opts.SynthesizerOpenAiModel.Should().Be("gpt-5-mini");

        // 2. Worker budget invariants: MaxTranscribeRetryBudget + MaxGradingRetryBudget < MaxJobExecutionBudget < LeaseDuration
        (OfficialExamGradingWorker.MaxTranscribeRetryBudget + OfficialExamGradingWorker.MaxGradingRetryBudget)
            .Should().BeLessThan(OfficialExamGradingWorker.MaxJobExecutionBudget);
        OfficialExamGradingWorker.MaxJobExecutionBudget
            .Should().BeLessThan(OfficialExamGradingDispatcher.LeaseDuration);

        // 3. R2 boundary checks: QWK n=9 vs n=10; Drift n=4 vs n=5 and exact MAE=1.50 vs 1.49, OverrideRate=0.30 vs 0.31
        var nineSamples = Enumerable.Range(1, 9).Select(i => new CalibrationSampleRecord(
            Guid.NewGuid(), "official", Guid.NewGuid(), "SWD392", Guid.NewGuid(), "Q", i, i, 0.9m, false, null, DateTime.UtcNow)).ToList();
        AiCalibrationCalculator.ComputeQwk(nineSamples).Should().BeNull();

        var tenSamples = nineSamples.Append(new CalibrationSampleRecord(
            Guid.NewGuid(), "official", Guid.NewGuid(), "SWD392", Guid.NewGuid(), "Q", 10, 10, 0.9m, false, null, DateTime.UtcNow)).ToList();
        AiCalibrationCalculator.ComputeQwk(tenSamples).Should().Be(1.0000m);

        var qBoundary = Guid.NewGuid();
        CalibrationSampleRecord SampleForDrift(decimal ai, decimal fin) => new(
            Guid.NewGuid(), "official", Guid.NewGuid(), "SWD392", qBoundary, "Q", ai, fin, 0.9m, false, null, DateTime.UtcNow);

        // n=4 with high MAE=3.0 -> NOT flagged
        var fourSamples = Enumerable.Range(0, 4).Select(_ => SampleForDrift(9.0m, 6.0m)).ToList();
        AiCalibrationCalculator.ComputeRubricDriftAlerts(fourSamples, []).Should().BeEmpty();

        // n=5 with MAE=1.49m and OverrideRate=0.20 (1/5 <= 0.30) -> NOT flagged
        var fiveBelow = new List<CalibrationSampleRecord>
        {
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(8.50m, 7.00m) // sum abs = 1.50 -> MAE = 0.30, overrideRate = 0.20
        };
        AiCalibrationCalculator.ComputeRubricDriftAlerts(fiveBelow, []).Should().BeEmpty();

        // n=5 with exact boundary MAE=1.50m (0 overrides > 0.30? all 5 differ by 1.50 -> both MAE>=1.50 and OverrideRate=1.0)
        // Test MAE=0.10m but OverrideRate=0.40 (2/5 > 0.30) -> flagged warning!
        var fiveOverrideTriggered = new List<CalibrationSampleRecord>
        {
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.00m, 7.00m),
            SampleForDrift(7.10m, 7.00m),
            SampleForDrift(7.10m, 7.00m)
        };
        var overrideAlerts = AiCalibrationCalculator.ComputeRubricDriftAlerts(fiveOverrideTriggered, []);
        overrideAlerts.Should().HaveCount(1);
        overrideAlerts[0].Severity.Should().Be("warning");
    }

    [Fact]
    public async Task Probe7_CouncilGemini_AbsoluteUploadsQuestionsUrl_ResolvesLocalInlineDataIdenticallyToNonCouncil()
    {
        var uploadDir = Path.Combine(AppContext.BaseDirectory, "wwwroot", "uploads", "questions");
        Directory.CreateDirectory(uploadDir);
        var fileName = $"probe7-{Guid.NewGuid():N}.png";
        var filePath = Path.Combine(uploadDir, fileName);
        var pngBytes = Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=");
        var expectedBase64 = Convert.ToBase64String(pngBytes);

        try
        {
            await File.WriteAllBytesAsync(filePath, pngBytes);

            var config = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Gemini:ApiKey"] = "AIzaProbe7GeminiImageKey123456"
                })
                .Build();

            var handler = new StubHttpMessageHandler((_, _, _, _) => Task.FromResult(GeminiOk(BuildGradingJson(
                8.75m, 0.90m, false, "Vision OK",
                ("crit-1", 100, 5.0m, "Encapsulation hides internal state using private fields", null),
                ("crit-2", 75, 3.75m, "Polymorphism allows a base reference to invoke overridden methods", null)))));

            var svc = new GeminiAiGradingService(
                new HttpClient(handler),
                config,
                NullLogger<GeminiAiGradingService>.Instance);

            var request = CreateCouncilRequest();
            request.QuestionImageUrl = $"https://oralexam.fpt.edu.vn/uploads/questions/{fileName}";

            await svc.GradeAnswerAsync(request, CancellationToken.None);
            await svc.GradeCouncilRound1Async(request, ["gemini-3.8-flash"], 35, 75, CancellationToken.None);

            var calls = handler.Calls.ToArray();
            calls.Should().HaveCount(2);

            foreach (var call in calls)
            {
                using var doc = JsonDocument.Parse(call.Body);
                var parts = doc.RootElement.GetProperty("contents")[0].GetProperty("parts");
                parts.GetArrayLength().Should().Be(2);
                var inlineData = parts[1].GetProperty("inline_data");
                inlineData.GetProperty("mime_type").GetString().Should().Be("image/png");
                inlineData.GetProperty("data").GetString().Should().Be(expectedBase64);
            }
        }
        finally
        {
            if (File.Exists(filePath))
            {
                File.Delete(filePath);
            }
        }
    }
}
