using System;
using System.Data.Common;
using System.Linq;
using System.Net.Sockets;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Diagnostics;

namespace OralExamination.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services.AddSingleton<IQuestionGenerationGuidanceProvider, OralExamination.Infrastructure.Services.QuestionGenerationGuidanceProvider>();
        services.AddAbuseTelemetry(configuration);
        var appealHours = configuration.GetValue<int?>("Appeals:WindowHours")
            ?? OralExamination.Application.Features.Appeals.AppealWindowOptions.DefaultHours;
        if (appealHours <= 0 || appealHours > 8760)
            throw new InvalidOperationException("Appeals:WindowHours must be between 1 and 8760.");
        services.AddSingleton(new OralExamination.Application.Features.Appeals.AppealWindowOptions { Hours = appealHours });
        var minimumKioskVersion = configuration["KioskSecurity:MinimumSupportedVersion"]?.Trim();
        if (string.IsNullOrWhiteSpace(minimumKioskVersion))
            minimumKioskVersion = OralExamination.Application.Features.OfficialExams.Common.KioskSecurityOptions.DefaultMinimumSupportedVersion;
        var emergencyExitLifetimeSeconds = configuration.GetValue<int?>("KioskSecurity:EmergencyExitLifetimeSeconds")
            ?? OralExamination.Application.Features.OfficialExams.Common.KioskSecurityOptions.DefaultEmergencyExitLifetimeSeconds;
        if (emergencyExitLifetimeSeconds is < 30 or > 300)
            throw new InvalidOperationException("KioskSecurity:EmergencyExitLifetimeSeconds must be between 30 and 300.");
        var requireCheckInPhoto = configuration.GetValue<bool>("OfficialExam:RequireCheckInPhoto", false);
        var requiredKioskVersion = configuration["KioskSecurity:RequiredVersion"]?.Trim();
        services.AddSingleton(new OralExamination.Application.Features.OfficialExams.Common.KioskSecurityOptions
        {
            MinimumSupportedVersion = minimumKioskVersion,
            RequiredVersion = requiredKioskVersion,
            EnforceMinimumVersion = true,
            EmergencyExitLifetimeSeconds = emergencyExitLifetimeSeconds,
            RequireCheckInPhoto = requireCheckInPhoto
        });
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "Connection string 'DefaultConnection' is missing.");

        var envName = configuration["ASPNETCORE_ENVIRONMENT"]
            ?? Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")
            ?? "Production";
        var isProduction = string.Equals(envName, "Production", StringComparison.OrdinalIgnoreCase);

        var allowInMemoryFallback = !isProduction && (bool.TryParse(
            configuration["Database:AllowInMemoryFallback"] ?? configuration["DATABASE_ALLOW_IN_MEMORY_FALLBACK"],
            out var parsedAllowFallback) && parsedAllowFallback);

        var usePostgres = !allowInMemoryFallback || IsPostgresEndpointReachable(connectionString);
        if (usePostgres)
        {
            connectionString = EnsureHighConcurrencyPostgresPool(connectionString);
        }

        services.AddSingleton<OralExamination.Infrastructure.Persistence.Interceptors.OneWayLockInterceptor>();

        services.AddDbContext<OralExamDbContext>((sp, options) =>
        {
            if (usePostgres)
            {
                options.UseNpgsql(connectionString, npgsql =>
                {
                    npgsql.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery);
                    npgsql.EnableRetryOnFailure(
                        maxRetryCount: 3,
                        maxRetryDelay: TimeSpan.FromSeconds(5),
                        errorCodesToAdd: null);
                });
            }
            else
            {
                options.UseInMemoryDatabase("OralExamLiveDb");
            }

            options.AddInterceptors(sp.GetRequiredService<OralExamination.Infrastructure.Persistence.Interceptors.OneWayLockInterceptor>());
        });

        services.AddScoped<IApplicationDbContext>(sp =>
            sp.GetRequiredService<OralExamDbContext>());

        services.AddSingleton<ExternalDependencyResilience>();
        services.AddSingleton<OralExamination.Infrastructure.Services.ProviderKeyHealthTracker>();
        services.Configure<OralExamination.Infrastructure.Services.DualModelGradingOptions>(
            configuration.GetSection("AiGrading:DualModel"));
        services.PostConfigure<OralExamination.Infrastructure.Services.DualModelGradingOptions>(options =>
        {
            var geminiModel = configuration["AiGrading:DualModel:GeminiModel"]
                ?? configuration["AiGrading__DualModel__GeminiModel"];
            if (!string.IsNullOrWhiteSpace(geminiModel))
            {
                options.GeminiPrimaryModel = geminiModel.Trim();
            }

            var thinkingLevel = configuration["AiGrading:DualModel:GeminiThinkingLevel"]
                ?? configuration["AiGrading__DualModel__GeminiThinkingLevel"];
            if (!string.IsNullOrWhiteSpace(thinkingLevel))
            {
                options.GeminiThinkingLevel = thinkingLevel.Trim();
            }

            var maxOutputTokensRaw = configuration["AiGrading:DualModel:GeminiMaxOutputTokens"]
                ?? configuration["AiGrading__DualModel__GeminiMaxOutputTokens"];
            if (int.TryParse(maxOutputTokensRaw, out var parsedMaxOutputTokens))
            {
                options.GeminiMaxOutputTokens = parsedMaxOutputTokens;
            }

            var scalarFallbacks = configuration["AiGrading:DualModel:GeminiFallbackModels"]
                ?? configuration["AiGrading__DualModel__GeminiFallbackModels"];
            if (!string.IsNullOrWhiteSpace(scalarFallbacks))
            {
                options.GeminiFallbackModels = scalarFallbacks
                    .Split([',', ';', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Where(model => !string.IsNullOrWhiteSpace(model))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToArray();
            }

            var feedbackModel = configuration["AiGrading:DualModel:FeedbackModel"]
                ?? configuration["AiGrading__DualModel__FeedbackModel"];
            if (!string.IsNullOrWhiteSpace(feedbackModel))
            {
                var trimmedFeedbackModel = feedbackModel.Trim();
                var isOpenAiFeedbackModel = trimmedFeedbackModel.StartsWith("gpt-", StringComparison.OrdinalIgnoreCase)
                    || trimmedFeedbackModel.StartsWith("o1", StringComparison.OrdinalIgnoreCase)
                    || trimmedFeedbackModel.StartsWith("o3", StringComparison.OrdinalIgnoreCase)
                    || trimmedFeedbackModel.StartsWith("o4", StringComparison.OrdinalIgnoreCase);

                if (isOpenAiFeedbackModel)
                {
                    options.SynthesizerOpenAiModel = trimmedFeedbackModel;
                    options.PreferOpenAiSynthesizer = true;
                }
                else
                {
                    options.SynthesizerGeminiModel = trimmedFeedbackModel;
                    options.PreferOpenAiSynthesizer = false;
                }
            }
        });
        services.AddHttpClient<IAiQuestionGenerationService, OralExamination.Infrastructure.Services.GeminiQuestionGenerationService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.Gemini));
        services.AddHttpClient<OralExamination.Infrastructure.Services.GeminiAiGradingService>(
                nameof(IAiGradingService),
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.Gemini));
        services.AddHttpClient<OralExamination.Infrastructure.Services.ICrossFamilyJudgeClient,
                OralExamination.Infrastructure.Services.OpenAiGradingJudgeClient>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.OpenAi));
        services.AddTransient<IAiGradingService, OralExamination.Infrastructure.Services.DualModelGradingOrchestrator>();
        services.AddTransient<IRoleplayDialogueService>(sp =>
            sp.GetRequiredService<OralExamination.Infrastructure.Services.GeminiAiGradingService>());
        services.AddTransient<IRoleplayGradingService>(sp =>
            sp.GetRequiredService<OralExamination.Infrastructure.Services.GeminiAiGradingService>());
        services.AddTransient<IAudioNativeGradingService, OralExamination.Infrastructure.Services.DualModelGradingOrchestrator>();
        services.AddHttpClient<OralExamination.Infrastructure.Services.CloudflareWhisperService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.Whisper));
        services.AddHttpClient<OralExamination.Infrastructure.Services.GeminiSpeechToTextService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.GeminiStt));
        services.AddHttpClient<IGeminiLiveTokenService, OralExamination.Infrastructure.Services.GeminiLiveTokenService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.GeminiLive));
        services.AddHttpClient<ILivePracticeSummaryService, OralExamination.Infrastructure.Services.GeminiLiveSummaryService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.Gemini));
        services.AddScoped<ISpeechToTextService, OralExamination.Infrastructure.Services.ResilientSpeechToTextService>();
        services.Configure<OralExamination.Infrastructure.Services.AzureSpeechOptions>(
            configuration.GetSection(OralExamination.Infrastructure.Services.AzureSpeechOptions.SectionName));
        services.PostConfigure<OralExamination.Infrastructure.Services.AzureSpeechOptions>(options =>
            ApplyAzureSpeechConfiguration(options, configuration));
        services.AddSingleton<IPronunciationAssessmentService, OralExamination.Infrastructure.Services.AzurePronunciationAssessmentService>();
        services.AddHttpClient<ITextToSpeechService, OralExamination.Infrastructure.Services.ResilientTextToSpeechService>(
                client => client.Timeout = System.Threading.Timeout.InfiniteTimeSpan)
            .AddHttpMessageHandler(sp => new ExternalDependencyHttpHandler(sp.GetRequiredService<ExternalDependencyResilience>(), ExternalDependency.GoogleTts));
        services.AddSingleton<IStorageService, OralExamination.Infrastructure.Services.CloudflareR2StorageService>();
        services.AddScoped<IOfficialExamDataResetService, OralExamination.Infrastructure.Services.OfficialExamDataResetService>();
        services.AddSingleton<IInClassGradingCompletionTracker, OralExamination.Infrastructure.Channels.InClassGradingCompletionTracker>();
        services.AddSingleton<IInClassShiftSecurityMonitor, OralExamination.Infrastructure.Services.InClassShiftSecurityMonitor>();
        services.AddSingleton<IGradingQueueChannel, OralExamination.Infrastructure.Channels.BoundedGradingQueueChannel>();
        services.AddSingleton<IRuntimeMetricsTracker, RuntimeMetricsTracker>();
        services.AddSingleton<IOfficialExamGradingQueue, OralExamination.Infrastructure.Channels.BoundedOfficialExamGradingQueue>();
        services.AddSingleton<IPdfDigitalSigner, OralExamination.Infrastructure.Reporting.PadesPdfDigitalSigner>();
        services.AddSingleton<IExamGradeReportExporter, OralExamination.Infrastructure.Reporting.ExamGradeReportExporter>();
        services.AddSingleton<IInClassShiftReportExporter, OralExamination.Infrastructure.Reporting.InClassShiftReportExporter>();
        services.AddSingleton<IExamRosterFileParser, OralExamination.Infrastructure.Services.ExamRosterFileParser>();
        services.AddSingleton<ICandidateRosterFileParser, OralExamination.Infrastructure.Services.CandidateRosterFileParser>();
        services.AddSingleton<IAdminUserSpreadsheetService, OralExamination.Infrastructure.Services.AdminUserSpreadsheetService>();

        return services;
    }

    public static void ApplyAzureSpeechConfiguration(
        OralExamination.Infrastructure.Services.AzureSpeechOptions options,
        IConfiguration configuration,
        Func<string, string?>? getEnvironmentVariable = null)
    {
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(configuration);
        var envLookup = getEnvironmentVariable ?? Environment.GetEnvironmentVariable;

        static string? FirstNonBlank(params string?[] candidates)
        {
            foreach (var candidate in candidates)
            {
                if (!string.IsNullOrWhiteSpace(candidate))
                {
                    return candidate.Trim();
                }
            }

            return null;
        }

        string? Resolve(string envKey, string doubleUnderscoreKey, string colonKey) =>
            FirstNonBlank(
                envLookup(envKey),
                configuration[envKey],
                envLookup(doubleUnderscoreKey),
                configuration[doubleUnderscoreKey],
                configuration[colonKey]);

        var enabledRaw = Resolve("AZURE_SPEECH_ENABLED", "AzureSpeech__Enabled", "AzureSpeech:Enabled");
        if (bool.TryParse(enabledRaw, out var parsedEnabled))
        {
            options.Enabled = parsedEnabled;
        }

        var key1 = Resolve("AZURE_SPEECH_KEY", "AzureSpeech__SubscriptionKey", "AzureSpeech:SubscriptionKey");
        if (!string.IsNullOrWhiteSpace(key1))
        {
            options.SubscriptionKey = key1;
        }

        var key2 = Resolve("AZURE_SPEECH_KEY_2", "AzureSpeech__SecondarySubscriptionKey", "AzureSpeech:SecondarySubscriptionKey");
        if (!string.IsNullOrWhiteSpace(key2))
        {
            options.SecondarySubscriptionKey = key2;
        }

        var region = Resolve("AZURE_SPEECH_REGION", "AzureSpeech__Region", "AzureSpeech:Region");
        if (!string.IsNullOrWhiteSpace(region))
        {
            options.Region = region;
        }

        var secondaryRegion = Resolve("AZURE_SPEECH_REGION_2", "AzureSpeech__SecondaryRegion", "AzureSpeech:SecondaryRegion");
        if (!string.IsNullOrWhiteSpace(secondaryRegion))
        {
            options.SecondaryRegion = secondaryRegion;
        }

        var locale = Resolve("AZURE_SPEECH_LOCALE", "AzureSpeech__Locale", "AzureSpeech:Locale");
        if (!string.IsNullOrWhiteSpace(locale))
        {
            options.Locale = locale;
        }

        var timeoutRaw = Resolve("AZURE_SPEECH_TIMEOUT_SECONDS", "AzureSpeech__TimeoutSeconds", "AzureSpeech:TimeoutSeconds");
        if (int.TryParse(timeoutRaw, out var parsedTimeout))
        {
            options.TimeoutSeconds = parsedTimeout;
        }

        var concurrencyRaw = Resolve("AZURE_SPEECH_MAX_CONCURRENCY", "AzureSpeech__MaxConcurrency", "AzureSpeech:MaxConcurrency");
        if (int.TryParse(concurrencyRaw, out var parsedConcurrency))
        {
            options.MaxConcurrency = parsedConcurrency;
        }

        var ffmpegPath = Resolve("AZURE_SPEECH_FFMPEG_PATH", "AzureSpeech__FfmpegPath", "AzureSpeech:FfmpegPath");
        if (!string.IsNullOrWhiteSpace(ffmpegPath))
        {
            options.FfmpegPath = ffmpegPath;
        }

        var prefixesRaw = Resolve(
            "AZURE_SPEECH_ENABLED_COURSE_PREFIXES",
            "AzureSpeech__EnabledCoursePrefixes",
            "AzureSpeech:EnabledCoursePrefixes");
        if (!string.IsNullOrWhiteSpace(prefixesRaw))
        {
            var parsedPrefixes = prefixesRaw
                .Split([',', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(prefix => !string.IsNullOrWhiteSpace(prefix))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            if (parsedPrefixes.Length > 0)
            {
                options.EnabledCoursePrefixes = parsedPrefixes;
            }
        }
    }

    private static string EnsureHighConcurrencyPostgresPool(string connectionString)
    {
        try
        {
            var builder = new NpgsqlConnectionStringBuilder(connectionString);
            if (builder.MinPoolSize < 10)
            {
                builder.MinPoolSize = 10;
            }

            if (builder.MinPoolSize > builder.MaxPoolSize)
            {
                builder.MinPoolSize = builder.MaxPoolSize;
            }

            if (builder.ConnectionIdleLifetime == 300)
            {
                builder.ConnectionIdleLifetime = 60;
            }

            var rawKeys = new DbConnectionStringBuilder { ConnectionString = connectionString };
            bool HasExplicitOption(string normalizedName) =>
                rawKeys.Keys.Cast<string>().Any(key =>
                    string.Equals(
                        key.Replace(" ", string.Empty, StringComparison.Ordinal)
                           .Replace("_", string.Empty, StringComparison.Ordinal),
                        normalizedName,
                        StringComparison.OrdinalIgnoreCase));

            if (!HasExplicitOption("MaxAutoPrepare"))
            {
                builder.MaxAutoPrepare = 64;
                if (!HasExplicitOption("AutoPrepareMinUsages"))
                {
                    builder.AutoPrepareMinUsages = 2;
                }
            }

            return builder.ConnectionString;
        }
        catch
        {
            return connectionString;
        }
    }

    private static bool IsPostgresEndpointReachable(string connectionString)
    {
        try
        {
            var builder = new NpgsqlConnectionStringBuilder(connectionString);
            var host = string.IsNullOrWhiteSpace(builder.Host) ? "localhost" : builder.Host;
            var port = builder.Port > 0 ? builder.Port : 5432;

            using var tcpClient = new TcpClient();
            var connectTask = tcpClient.ConnectAsync(host, port);
            if (connectTask.Wait(TimeSpan.FromMilliseconds(3000)) && tcpClient.Connected) return true;
            using var retryClient = new TcpClient();
            return retryClient.ConnectAsync(host, port).Wait(TimeSpan.FromMilliseconds(3000)) && retryClient.Connected;
        }
        catch
        {
            return false;
        }
    }
}
