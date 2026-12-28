using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Security;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Infrastructure.Services;

/// <summary>
/// Bộ điều phối tổng hợp giọng nói AI giám khảo (Text-to-Speech Orchestrator):
/// - Hỗ trợ 2 giọng chuẩn khảo thí: Cô Hoài My (vi-VN-HoaiMyNeural) và Thầy Nam Minh (vi-VN-NamMinhNeural).
/// - Lưu bộ nhớ đệm SHA-256 trong RAM (tối đa 250 câu hỏi, TTL 6 giờ) giúp phát lại tức thì (&lt; 1ms).
/// - Phương án 1 (Primary): Microsoft Edge Neural Read-Aloud TTS (WebSocket MP3 24kHz).
/// - Phương án 2 (Auto-Fallback): Google Neural Translate HTTP TTS (và nhánh dự phòng Gemini Audio) khi Phương án 1 gặp lỗi.
/// </summary>
public class ResilientTextToSpeechService : ITextToSpeechService
{
    public const string DefaultFemaleVoice = "vi-VN-HoaiMyNeural";
    public const string DefaultMaleVoice = "vi-VN-NamMinhNeural";
    public const string DefaultEnglishFemaleVoice = "en-US-JennyNeural";
    public const string DefaultEnglishMaleVoice = "en-US-GuyNeural";

    private const string EdgeTrustedClientToken = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    private const string EdgeSecMsGecVersion = "1-143.0.3650.96";
    private const string EdgeUserAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
    private const string GeminiInteractionsApiUrl = "https://generativelanguage.googleapis.com/v1beta/interactions";
    public const string DefaultGeminiTtsModel = "gemini-3.8-flash-lite-tts";
    private const string FallbackGeminiTtsGenerateContentUrl =
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent";
    private const int DefaultMaxCacheEntries = 500;
    private const int MaxConfiguredCacheEntries = 2000;
    public const long MaxSharedCacheTotalBytes = 96L * 1024 * 1024;
    private const int DefaultCacheTtlHours = 12;
    private const int MaxConfiguredCacheTtlHours = 48;
    private const int DefaultGeminiTtsCooldownSeconds = 60;
    private const int MaxGeminiTtsCooldownSeconds = 600;
    public const int MaxStylePromptLength = 200;
    private static readonly TimeSpan OverallSynthesisRequestBudget = TimeSpan.FromSeconds(110);
    private static readonly TimeSpan MinRemainingBudgetForSecondaryGeminiFallback = TimeSpan.FromSeconds(10);

    private static readonly IReadOnlyDictionary<string, string> StylePromptPresets =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["examiner_clear"] =
                "Speak clearly and calmly like a university oral examiner, with natural pacing and clear articulation.",
            ["ent_natural_stress"] =
                "Speak in natural academic English with clear word stress, natural intonation, and brief pauses at punctuation.",
            ["se_technical_clear"] =
                "Speak clearly in Vietnamese while pronouncing English software engineering terms accurately and naturally."
        };

    private static readonly Regex StylePromptInjectionRegex = new(
        @"(?:\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\b|\bdisregard\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\b|\boverride\s+(?:all\s+|any\s+)?(?:previous\s+|prior\s+|system\s+)?instructions?\b|\bforget\s+(?:all|everything|previous|prior)\b|\b(?:system|developer|assistant)\s*:|\bjailbreak\b|\binstead\s+say\b)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(200));

    private static readonly Regex StylePromptCodeFenceRegex = new(
        @"```+",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(200));

    private static readonly Regex StylePromptMultiSpaceRegex = new(
        @"\s+",
        RegexOptions.Compiled,
        TimeSpan.FromMilliseconds(200));

    private readonly record struct GeminiTtsCandidate(string ApiUrl, string? InteractionsModel);

    private static readonly IReadOnlyList<TtsVoiceOptionDto> SupportedVoices =
    [
        new TtsVoiceOptionDto(
            VoiceId: DefaultFemaleVoice,
            DisplayName: "Cô Hoài My (Giọng Nữ miền Bắc - Chuẩn Khảo thí)",
            Gender: "Female",
            Locale: "vi-VN",
            IsDefault: true),
        new TtsVoiceOptionDto(
            VoiceId: DefaultMaleVoice,
            DisplayName: "Thầy Nam Minh (Giọng Nam miền Bắc - Trầm ấm)",
            Gender: "Male",
            Locale: "vi-VN",
            IsDefault: false)
    ];

    private static readonly TtsCacheStore SharedProductionCache = new();
    private static long _edgeCooldownUntilUtcTicks;
    private static int _edgeProbeInFlight;
    private static long _geminiTtsCooldownUntilUtcTicks;

    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<ResilientTextToSpeechService>? _logger;
    private readonly Func<string, string, double, CancellationToken, Task<byte[]>> _primaryEdgeSynthesizer;
    private readonly bool _useCustomPrimarySynthesizer;
    private readonly bool _trackCooldown;
    private readonly TtsCacheStore _cache;
    private readonly int _maxCacheEntries;
    private readonly long _maxCacheTotalBytes;
    private readonly TimeSpan _cacheTtl;
    private readonly TimeSpan _googleTtsDefensiveTimeout;
    private readonly TimeSpan _geminiDefensiveTimeout;

    [ActivatorUtilitiesConstructor]
    public ResilientTextToSpeechService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<ResilientTextToSpeechService>? logger = null)
        : this(httpClient, configuration, logger, null, enableCooldownForCustom: false)
    {
    }

    public ResilientTextToSpeechService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<ResilientTextToSpeechService>? logger,
        Func<string, string, double, CancellationToken, Task<byte[]>>? primaryEdgeSynthOverride)
        : this(httpClient, configuration, logger, primaryEdgeSynthOverride, enableCooldownForCustom: false)
    {
    }

    public ResilientTextToSpeechService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<ResilientTextToSpeechService>? logger,
        Func<string, string, double, CancellationToken, Task<byte[]>>? primaryEdgeSynthOverride,
        bool enableCooldownForCustom)
    {
        _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _logger = logger;
        _useCustomPrimarySynthesizer = primaryEdgeSynthOverride is not null;
        _primaryEdgeSynthesizer = primaryEdgeSynthOverride ?? SynthesizeWithEdgeNeuralWebSocketAsync;
        _trackCooldown = primaryEdgeSynthOverride is null || enableCooldownForCustom;
        _cache = primaryEdgeSynthOverride is null
            ? SharedProductionCache
            : new TtsCacheStore();
        _maxCacheEntries = ResolveMaxCacheEntries(configuration);
        _maxCacheTotalBytes = ResolveMaxCacheTotalBytes(configuration);
        _cacheTtl = ResolveCacheTtl(configuration);
        _googleTtsDefensiveTimeout = OralExamination.Infrastructure.Resilience.ExternalDependencyResilience
            .ResolveOuterDefensiveTimeout(configuration, OralExamination.Infrastructure.Resilience.ExternalDependency.GoogleTts);
        _geminiDefensiveTimeout = OralExamination.Infrastructure.Resilience.ExternalDependencyResilience
            .ResolveOuterDefensiveTimeout(configuration, OralExamination.Infrastructure.Resilience.ExternalDependency.GeminiTts);
    }

    public long CurrentCacheTotalBytes => _cache.TotalBytes;
    public int CurrentCacheEntryCount => _cache.Count;

    private static int ResolveMaxCacheEntries(IConfiguration configuration)
    {
        if (int.TryParse(configuration["Speech:MaxCacheEntries"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var configuredEntries) &&
            configuredEntries > 0)
        {
            return Math.Min(configuredEntries, MaxConfiguredCacheEntries);
        }

        return DefaultMaxCacheEntries;
    }

    private static long ResolveMaxCacheTotalBytes(IConfiguration configuration)
    {
        if (long.TryParse(configuration["Speech:MaxCacheTotalBytes"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var configuredBytes) &&
            configuredBytes > 0)
        {
            return Math.Min(configuredBytes, MaxSharedCacheTotalBytes);
        }

        return MaxSharedCacheTotalBytes;
    }

    private static TimeSpan ResolveCacheTtl(IConfiguration configuration)
    {
        if (int.TryParse(configuration["Speech:CacheTtlHours"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var configuredHours) &&
            configuredHours > 0)
        {
            return TimeSpan.FromHours(Math.Min(configuredHours, MaxConfiguredCacheTtlHours));
        }

        return TimeSpan.FromHours(DefaultCacheTtlHours);
    }

    private static int ResolveGeminiTtsCooldownSeconds(IConfiguration configuration)
    {
        if (int.TryParse(configuration["Speech:GeminiTtsCooldownSeconds"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var configuredSeconds) &&
            configuredSeconds > 0)
        {
            return Math.Min(configuredSeconds, MaxGeminiTtsCooldownSeconds);
        }

        return DefaultGeminiTtsCooldownSeconds;
    }

    /// <summary>
    /// Đặt lại thời gian đóng băng (cooldown) của Gemini Audio TTS về 0.
    /// </summary>
    public static void ResetGeminiTtsCooldown()
    {
        Interlocked.Exchange(ref _geminiTtsCooldownUntilUtcTicks, 0);
    }

    /// <summary>
    /// Kiểm tra xem Gemini Audio TTS có đang trong thời gian đóng băng (429/503 cooldown) hay không.
    /// </summary>
    public static bool IsGeminiTtsInCooldown =>
        Interlocked.Read(ref _geminiTtsCooldownUntilUtcTicks) > DateTimeOffset.UtcNow.UtcTicks;

    /// <summary>
    /// Thiết lập thủ công thời gian đóng băng Gemini Audio TTS (phục vụ viết unit test).
    /// </summary>
    public static void SetGeminiTtsCooldown(TimeSpan duration)
    {
        Interlocked.Exchange(
            ref _geminiTtsCooldownUntilUtcTicks,
            DateTimeOffset.UtcNow.Add(duration).UtcTicks);
    }

    /// <summary>
    /// Lấy thời điểm kết thúc thời gian đóng băng Gemini Audio TTS theo UTC.
    /// </summary>
    public static DateTimeOffset? GeminiTtsCooldownUntilUtc
    {
        get
        {
            var ticks = Interlocked.Read(ref _geminiTtsCooldownUntilUtcTicks);
            return ticks > DateTimeOffset.UtcNow.UtcTicks
                ? new DateTimeOffset(ticks, TimeSpan.Zero)
                : null;
        }
    }

    /// <summary>
    /// Đặt lại thời gian đóng băng (cooldown) của Edge Neural TTS về 0 (cho phép gọi lại ngay lập tức).
    /// </summary>
    public static void ResetEdgeCooldown()
    {
        Interlocked.Exchange(ref _edgeCooldownUntilUtcTicks, 0);
    }

    // Only one request probes Edge after an outage. Other students can immediately
    // use the existing fallback instead of waiting for another WebSocket handshake.
    private bool TryStartEdge(out long probeDeadline)
    {
        probeDeadline = 0;
        if (!_trackCooldown) return true;
        var until = Interlocked.Read(ref _edgeCooldownUntilUtcTicks);
        if (until == 0) return true;
        if (until > DateTimeOffset.UtcNow.UtcTicks ||
            Interlocked.CompareExchange(ref _edgeProbeInFlight, 1, 0) != 0)
            return false;
        if (Interlocked.Read(ref _edgeCooldownUntilUtcTicks) != until)
        {
            Interlocked.Exchange(ref _edgeProbeInFlight, 0);
            return false;
        }
        probeDeadline = until;
        return true;
    }

    private void CoolDownEdge(Exception error)
    {
        var seconds = int.TryParse(_configuration["Speech:EdgeCooldownSeconds"], CultureInfo.InvariantCulture,
            out var configured) && configured > 0 ? configured : 60;
        // A denied handshake will not normally recover on the next turn.
        if (error is HttpRequestException { StatusCode: HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized })
            seconds = Math.Max(seconds, 600);
        var until = DateTimeOffset.UtcNow.AddSeconds(seconds).UtcTicks;
        long observed;
        do
        {
            observed = Interlocked.Read(ref _edgeCooldownUntilUtcTicks);
            if (observed >= until) return;
        } while (Interlocked.CompareExchange(ref _edgeCooldownUntilUtcTicks, until, observed) != observed);
    }

    /// <summary>
    /// Kiểm tra xem Edge Neural TTS có đang trong thời gian đóng băng (cooldown) do lỗi trước đó hay không.
    /// </summary>
    public static bool IsEdgeInCooldown =>
        Interlocked.Read(ref _edgeCooldownUntilUtcTicks) > DateTimeOffset.UtcNow.UtcTicks;

    /// <summary>
    /// Thiết lập thủ công thời gian đóng băng Edge Neural TTS (phục vụ viết unit test).
    /// </summary>
    public static void SetEdgeCooldown(TimeSpan duration)
    {
        Interlocked.Exchange(
            ref _edgeCooldownUntilUtcTicks,
            DateTimeOffset.UtcNow.Add(duration).UtcTicks);
    }

    /// <summary>
    /// Lấy thời điểm kết thúc thời gian đóng băng Edge Neural TTS theo UTC.
    /// </summary>
    public static DateTimeOffset? EdgeCooldownUntilUtc
    {
        get
        {
            var ticks = Interlocked.Read(ref _edgeCooldownUntilUtcTicks);
            return ticks > DateTimeOffset.UtcNow.UtcTicks
                ? new DateTimeOffset(ticks, TimeSpan.Zero)
                : null;
        }
    }

    public IReadOnlyList<TtsVoiceOptionDto> GetAvailableVoices() => SupportedVoices;

    public static bool IsAllowedStylePromptPreset(string? stylePrompt) =>
        !string.IsNullOrWhiteSpace(stylePrompt)
        && StylePromptPresets.ContainsKey(stylePrompt.Trim());

    /// <summary>
    /// Chuẩn hóa và kiểm lọc chỉ dẫn sắc thái giọng đọc (stylePrompt) cho Gemini 3.8 TTS:
    /// hỗ trợ preset dựng sẵn, khử ký tự điều khiển/thẻ góc/code-fence, chặn prompt injection và giới hạn 200 ký tự.
    /// </summary>
    public static string? SanitizeStylePrompt(string? stylePrompt)
    {
        if (string.IsNullOrWhiteSpace(stylePrompt))
        {
            return null;
        }

        var trimmed = stylePrompt.Trim();
        if (StylePromptPresets.TryGetValue(trimmed, out var preset))
        {
            return preset;
        }

        var sb = new StringBuilder(trimmed.Length);
        foreach (var ch in trimmed)
        {
            if (char.IsControl(ch) || ch is '<' or '>')
            {
                sb.Append(' ');
            }
            else
            {
                sb.Append(ch);
            }
        }

        var cleaned = StylePromptCodeFenceRegex.Replace(sb.ToString(), " ");
        cleaned = StylePromptMultiSpaceRegex.Replace(cleaned, " ").Trim();
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return null;
        }

        try
        {
            if (StylePromptInjectionRegex.IsMatch(cleaned))
            {
                return null;
            }
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }

        if (cleaned.Length > MaxStylePromptLength)
        {
            cleaned = cleaned[..MaxStylePromptLength].Trim();
        }

        return string.IsNullOrWhiteSpace(cleaned) ? null : cleaned;
    }

    public Task<SpeechSynthesisResult> SynthesizeSpeechAsync(
        string text,
        string? voiceName = null,
        double speakingRate = 1.0,
        CancellationToken cancellationToken = default)
        => SynthesizeSpeechAsync(
            text,
            voiceName,
            speakingRate,
            stylePrompt: null,
            preferExpressive: false,
            cancellationToken);

    public async Task<SpeechSynthesisResult> SynthesizeSpeechAsync(
        string text,
        string? voiceName,
        double speakingRate,
        string? stylePrompt,
        bool preferExpressive,
        CancellationToken cancellationToken = default)
    {
        var effectiveStylePrompt = SanitizeStylePrompt(stylePrompt);
        var useExpressiveMode = preferExpressive || !string.IsNullOrWhiteSpace(effectiveStylePrompt);

        var plainText = SeTerminologyNormalizer.PrepareTextForTts(text, preserveEmphasisForGemini: false);
        if (string.IsNullOrWhiteSpace(plainText) || !ContainsSpeakableCharacters(plainText))
        {
            throw new ArgumentException("Nội dung văn bản cần tổng hợp giọng nói không được để trống.", nameof(text));
        }

        var geminiText = useExpressiveMode
            ? SeTerminologyNormalizer.PrepareTextForTts(text, preserveEmphasisForGemini: true)
            : plainText;
        if (string.IsNullOrWhiteSpace(geminiText) || !ContainsSpeakableCharacters(geminiText))
        {
            geminiText = plainText;
        }

        var resolvedVoice = ResolveVoiceName(voiceName);
        var clampedRate = Math.Clamp(speakingRate, 0.75, 1.35);
        var cacheKey = ComputeCacheKeySha256(
            resolvedVoice,
            clampedRate,
            plainText,
            effectiveStylePrompt,
            useExpressiveMode,
            geminiText);

        // Kiểm tra bộ nhớ đệm SHA-256
        if (_cache.TryGetValid(cacheKey, _cacheTtl, out var cachedEntry) && cachedEntry is not null)
        {
            return new SpeechSynthesisResult(
                AudioBytes: cachedEntry.AudioBytes,
                ContentType: cachedEntry.ContentType,
                Provider: cachedEntry.Provider,
                VoiceName: resolvedVoice,
                SpeakingRate: clampedRate,
                UsedFallback: cachedEntry.UsedFallback,
                FromCache: true,
                CacheKeySha256: cacheKey);
        }

        var geminiApiKeys = GeminiApiKeyPriority.GetCandidates(_configuration);
        using var totalBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        totalBudgetCts.CancelAfter(OverallSynthesisRequestBudget);
        var requestStopwatch = Stopwatch.StartNew();

        // Production can restrict TTS to official Gemini endpoints when OfficialTtsOnly=true.
        if (string.Equals(_configuration["Speech:OfficialTtsOnly"], "true", StringComparison.OrdinalIgnoreCase))
        {
            var officialResult = await TrySynthesizeWithGeminiCandidatesAsync(
                geminiText,
                plainText,
                resolvedVoice,
                geminiApiKeys,
                totalBudgetCts.Token,
                respectCooldown: false,
                stylePrompt: effectiveStylePrompt);

            if (officialResult is not null)
            {
                var (audioBytes, contentType) = officialResult.Value;
                StoreInCache(cacheKey, audioBytes, "GeminiAudioTts", usedFallback: false, contentType: contentType);
                return new SpeechSynthesisResult(audioBytes, contentType, "GeminiAudioTts", resolvedVoice,
                    clampedRate, false, false, cacheKey);
            }

            throw new InvalidOperationException("Gemini TTS không khả dụng hoặc chưa cấu hình API key hợp lệ.");
        }

        var triedGeminiPrimary = false;
        var geminiPrimaryFailed = false;

        // Nhánh Expressive (PA-1): Ưu tiên Gemini 3.8 TTS có speech_metadata / nhấn trọng âm & <short pause>
        if (useExpressiveMode && geminiApiKeys.Count > 0)
        {
            triedGeminiPrimary = true;
            var expressiveResult = await TrySynthesizeWithGeminiCandidatesAsync(
                geminiText,
                plainText,
                resolvedVoice,
                geminiApiKeys,
                totalBudgetCts.Token,
                respectCooldown: true,
                stylePrompt: effectiveStylePrompt);

            if (expressiveResult is not null)
            {
                var (expressiveBytes, expressiveContentType) = expressiveResult.Value;
                StoreInCache(cacheKey, expressiveBytes, "GeminiAudioTts", usedFallback: false, contentType: expressiveContentType);
                return new SpeechSynthesisResult(
                    AudioBytes: expressiveBytes,
                    ContentType: expressiveContentType,
                    Provider: "GeminiAudioTts",
                    VoiceName: resolvedVoice,
                    SpeakingRate: clampedRate,
                    UsedFallback: false,
                    FromCache: false,
                    CacheKeySha256: cacheKey);
            }

            geminiPrimaryFailed = true;
        }

        Exception? primaryException = null;

        // Bước 1: Phương án 1 (Primary) — Edge Neural TTS (Hoài My & Nam Minh chuẩn Neural) — luôn dùng plainText
        var disablePrimary = string.Equals(
            _configuration["Speech:DisableEdgePrimary"],
            "true",
            StringComparison.OrdinalIgnoreCase);
        if (!disablePrimary && !totalBudgetCts.IsCancellationRequested && TryStartEdge(out var probeDeadline))
        {
            try
            {
                var edgeBytes = await _primaryEdgeSynthesizer(plainText, resolvedVoice, clampedRate, totalBudgetCts.Token);
                if (edgeBytes is { Length: > 0 })
                {
                    if (probeDeadline != 0)
                        Interlocked.CompareExchange(ref _edgeCooldownUntilUtcTicks, 0, probeDeadline);

                    StoreInCache(cacheKey, edgeBytes, "EdgeNeuralTts", usedFallback: geminiPrimaryFailed, contentType: "audio/mpeg");
                    return new SpeechSynthesisResult(
                        AudioBytes: edgeBytes,
                        ContentType: "audio/mpeg",
                        Provider: "EdgeNeuralTts",
                        VoiceName: resolvedVoice,
                        SpeakingRate: clampedRate,
                        UsedFallback: geminiPrimaryFailed,
                        FromCache: false,
                        CacheKeySha256: cacheKey);
                }

                throw new InvalidOperationException("EdgeNeuralTts trả về dữ liệu âm thanh rỗng.");
            }
            catch (OperationCanceledException) when (totalBudgetCts.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                primaryException = ex;
                if (_trackCooldown) CoolDownEdge(ex);
                _logger?.LogWarning(
                    ex,
                    "Phương án 1 (EdgeNeuralTts) gặp lỗi cho giọng '{Voice}'. Tự động chuyển sang nhánh dự phòng.",
                    resolvedVoice);
            }
            finally
            {
                if (probeDeadline != 0) Interlocked.Exchange(ref _edgeProbeInFlight, 0);
            }
        }

        var preferGeminiFallback = string.Equals(
            _configuration["Speech:PreferGeminiTtsFallback"],
            "true",
            StringComparison.OrdinalIgnoreCase);
        var triedGeminiFallback = false;

        // Nếu cấu hình ưu tiên Gemini TTS làm Fallback số 1 khi Edge Neural lỗi (và chưa thử ở nhánh Primary)
        if (!triedGeminiPrimary && !triedGeminiFallback && !totalBudgetCts.IsCancellationRequested && preferGeminiFallback && geminiApiKeys.Count > 0)
        {
            triedGeminiFallback = true;
            var geminiFirstResult = await TrySynthesizeWithGeminiCandidatesAsync(
                geminiText,
                plainText,
                resolvedVoice,
                geminiApiKeys,
                totalBudgetCts.Token,
                respectCooldown: true,
                stylePrompt: effectiveStylePrompt);

            if (geminiFirstResult is not null)
            {
                var (geminiBytes, geminiContentType) = geminiFirstResult.Value;
                var isFallback = !disablePrimary;
                StoreInCache(cacheKey, geminiBytes, "GeminiAudioTts", usedFallback: isFallback, contentType: geminiContentType);
                return new SpeechSynthesisResult(
                    AudioBytes: geminiBytes,
                    ContentType: geminiContentType,
                    Provider: "GeminiAudioTts",
                    VoiceName: resolvedVoice,
                    SpeakingRate: clampedRate,
                    UsedFallback: isFallback,
                    FromCache: false,
                    CacheKeySha256: cacheKey);
            }
        }

        // Nhánh Giọng Nam Nội Bộ Windows (Microsoft An OneCore vi-VN) khi Edge Neural bị tắt hoặc lỗi
        // Đặt trước GoogleNeuralTranslateTts vì Google Translate TTS chỉ có giọng Nữ
        if (!_useCustomPrimarySynthesizer &&
            !totalBudgetCts.IsCancellationRequested &&
            string.Equals(resolvedVoice, DefaultMaleVoice, StringComparison.OrdinalIgnoreCase) &&
            OperatingSystem.IsWindows())
        {
            var maleWavBytes = TrySynthesizeWindowsOneCoreMaleVoice(plainText, clampedRate, totalBudgetCts.Token);
            if (maleWavBytes is { Length: > 0 })
            {
                var isFallback = geminiPrimaryFailed || !disablePrimary;
                StoreInCache(cacheKey, maleWavBytes, "WindowsOneCoreMaleTts", usedFallback: isFallback, contentType: "audio/wav");
                return new SpeechSynthesisResult(
                    AudioBytes: maleWavBytes,
                    ContentType: "audio/wav",
                    Provider: "WindowsOneCoreMaleTts",
                    VoiceName: resolvedVoice,
                    SpeakingRate: clampedRate,
                    UsedFallback: isFallback,
                    FromCache: false,
                    CacheKeySha256: cacheKey);
            }
        }

        // Bước 2: Phương án 2 (Auto-Fallback) — Google Neural HTTP TTS (luôn dùng plainText)
        try
        {
            totalBudgetCts.Token.ThrowIfCancellationRequested();
            var fallbackBytes = await SynthesizeWithGoogleTranslateTtsAsync(plainText, resolvedVoice, clampedRate, totalBudgetCts.Token);
            if (fallbackBytes is { Length: > 0 })
            {
                StoreInCache(cacheKey, fallbackBytes, "GoogleNeuralTranslateTts", usedFallback: true, contentType: "audio/mpeg");
                return new SpeechSynthesisResult(
                    AudioBytes: fallbackBytes,
                    ContentType: "audio/mpeg",
                    Provider: "GoogleNeuralTranslateTts",
                    VoiceName: resolvedVoice,
                    SpeakingRate: clampedRate,
                    UsedFallback: true,
                    FromCache: false,
                    CacheKeySha256: cacheKey);
            }

            throw new InvalidOperationException("GoogleNeuralTranslateTts trả về mảng byte âm thanh rỗng.");
        }
        catch (OperationCanceledException) when (totalBudgetCts.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception googleEx)
        {
            _logger?.LogWarning(
                googleEx,
                "Phương án 2A (GoogleNeuralTranslateTts) gặp sự cố. Kiểm tra nhánh Gemini TTS dự phòng.");

            var remainingBudget = OverallSynthesisRequestBudget - requestStopwatch.Elapsed;
            if (!triedGeminiFallback &&
                !totalBudgetCts.IsCancellationRequested &&
                geminiApiKeys.Count > 0 &&
                (!triedGeminiPrimary || remainingBudget >= MinRemainingBudgetForSecondaryGeminiFallback))
            {
                triedGeminiFallback = true;
                var geminiFallbackResult = await TrySynthesizeWithGeminiCandidatesAsync(
                    geminiText,
                    plainText,
                    resolvedVoice,
                    geminiApiKeys,
                    totalBudgetCts.Token,
                    respectCooldown: true,
                    stylePrompt: effectiveStylePrompt,
                    maxBudgetOverride: remainingBudget);

                if (geminiFallbackResult is not null)
                {
                    var (geminiBytes, geminiContentType) = geminiFallbackResult.Value;
                    StoreInCache(cacheKey, geminiBytes, "GeminiAudioTts", usedFallback: true, contentType: geminiContentType);
                    return new SpeechSynthesisResult(
                        AudioBytes: geminiBytes,
                        ContentType: geminiContentType,
                        Provider: "GeminiAudioTts",
                        VoiceName: resolvedVoice,
                        SpeakingRate: clampedRate,
                        UsedFallback: true,
                        FromCache: false,
                        CacheKeySha256: cacheKey);
                }
            }

            throw new InvalidOperationException(
                $"Cả Phương án 1 (EdgeNeuralTts: {primaryException?.Message ?? "Disabled"}) và Phương án 2 (GoogleNeuralTranslateTts: {googleEx.Message}) đều thất bại khi tổng hợp giọng đọc.",
                googleEx);
        }
    }

    private static bool ContainsSpeakableCharacters(string text)
    {
        foreach (var ch in text)
        {
            if (char.IsLetterOrDigit(ch))
            {
                return true;
            }
        }

        return false;
    }

    public static bool ContainsVietnameseDiacritics(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        foreach (var ch in text)
        {
            if ("ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵĂÂĐÊÔƠƯÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ".IndexOf(ch) >= 0)
            {
                return true;
            }
        }

        return false;
    }

    public static string ResolveVoiceName(string? voiceName)
    {
        if (string.IsNullOrWhiteSpace(voiceName))
        {
            return DefaultFemaleVoice;
        }

        var normalized = voiceName.Trim();
        if (normalized.Contains("Guy", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("en-male", StringComparison.OrdinalIgnoreCase))
        {
            return DefaultEnglishMaleVoice;
        }

        if (normalized.StartsWith("en-", StringComparison.OrdinalIgnoreCase) ||
            normalized.Contains("Jenny", StringComparison.OrdinalIgnoreCase) ||
            normalized.Contains("Aria", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("english", StringComparison.OrdinalIgnoreCase))
        {
            return DefaultEnglishFemaleVoice;
        }
        if (normalized.Contains("NamMinh", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("male", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("nam", StringComparison.OrdinalIgnoreCase))
        {
            return DefaultMaleVoice;
        }

        return DefaultFemaleVoice;
    }

    public static string ComputeCacheKeySha256(string resolvedVoice, double clampedRate, string cleanedText)
    {
        var rawKey = $"{resolvedVoice}|{clampedRate.ToString("F2", CultureInfo.InvariantCulture)}|{cleanedText}";
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawKey));
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }

    public static string ComputeCacheKeySha256(
        string resolvedVoice,
        double clampedRate,
        string plainText,
        string? effectiveStylePrompt,
        bool useExpressiveMode,
        string? expressiveText = null)
    {
        if (!useExpressiveMode)
        {
            return ComputeCacheKeySha256(resolvedVoice, clampedRate, plainText);
        }

        var rawKey =
            $"{resolvedVoice}|{clampedRate.ToString("F2", CultureInfo.InvariantCulture)}|{plainText}|expr:1|{effectiveStylePrompt ?? string.Empty}|{expressiveText ?? plainText}";
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawKey));
        return Convert.ToHexString(hashBytes).ToLowerInvariant();
    }

    private void StoreInCache(string cacheKey, byte[] audioBytes, string provider, bool usedFallback, string contentType = "audio/mpeg")
    {
        if (audioBytes is null || audioBytes.Length == 0)
        {
            return;
        }

        _cache.Store(
            cacheKey: cacheKey,
            audioBytes: audioBytes,
            provider: provider,
            usedFallback: usedFallback,
            contentType: contentType,
            maxEntries: _maxCacheEntries,
            maxTotalBytes: _maxCacheTotalBytes,
            ttl: _cacheTtl);
    }

    private static async Task<byte[]> SynthesizeWithEdgeNeuralWebSocketAsync(
        string cleanedText,
        string resolvedVoice,
        double clampedRate,
        CancellationToken cancellationToken)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(6));
        var ct = timeoutCts.Token;

        var connectionId = Guid.NewGuid().ToString("N");
        var secMsGec = GenerateSecMsGec();
        var wsUri = new Uri(
            $"wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1" +
            $"?TrustedClientToken={EdgeTrustedClientToken}&Sec-MS-GEC={secMsGec}&Sec-MS-GEC-Version={EdgeSecMsGecVersion}&ConnectionId={connectionId}");

        using var webSocket = new ClientWebSocket();
        webSocket.Options.CollectHttpResponseDetails = true;
        webSocket.Options.SetRequestHeader("Pragma", "no-cache");
        webSocket.Options.SetRequestHeader("Cache-Control", "no-cache");
        webSocket.Options.SetRequestHeader("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold");
        webSocket.Options.SetRequestHeader("User-Agent", EdgeUserAgent);

        try
        {
            await webSocket.ConnectAsync(wsUri, ct);
        }
        catch (WebSocketException) when (webSocket.HttpStatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized)
        {
            throw new HttpRequestException("Edge TTS denied the WebSocket handshake.", null, webSocket.HttpStatusCode);
        }

        var timestamp = DateTimeOffset.UtcNow.ToString("ddd MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", CultureInfo.InvariantCulture);
        var configMessage =
            $"X-Timestamp:{timestamp}\r\n" +
            "Content-Type:application/json; charset=utf-8\r\n" +
            "Path:speech.config\r\n\r\n" +
            "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"},\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}";

        await SendWebSocketTextAsync(webSocket, configMessage, ct);

        var rateDeltaPercent = (int)Math.Round((clampedRate - 1.0) * 100.0);
        var ratePercent = rateDeltaPercent >= 0 ? $"+{rateDeltaPercent}%" : $"{rateDeltaPercent}%";
        var requestId = Guid.NewGuid().ToString("N");
        var escapedText = SecurityElement.Escape(cleanedText) ?? cleanedText;

        var isEnglishVoice = !string.IsNullOrWhiteSpace(resolvedVoice) && resolvedVoice.StartsWith("en-", StringComparison.OrdinalIgnoreCase);
        var effectiveEdgeVoice = isEnglishVoice && ContainsVietnameseDiacritics(cleanedText)
            ? (resolvedVoice.Contains("Guy", StringComparison.OrdinalIgnoreCase) ? DefaultMaleVoice : DefaultFemaleVoice)
            : resolvedVoice;
        var xmlLang = !string.IsNullOrWhiteSpace(effectiveEdgeVoice) && effectiveEdgeVoice.StartsWith("en-", StringComparison.OrdinalIgnoreCase)
            ? "en-US"
            : "vi-VN";

        var ssml =
            $"<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='{xmlLang}'>" +
            $"<voice name='{effectiveEdgeVoice}'>" +
            $"<prosody pitch='+0Hz' rate='{ratePercent}' volume='+0%'>{escapedText}</prosody>" +
            $"</voice></speak>";

        var ssmlMessage =
            $"X-RequestId:{requestId}\r\n" +
            "Content-Type:application/ssml+xml\r\n" +
            $"X-Timestamp:{timestamp}\r\n" +
            "Path:ssml\r\n\r\n" +
            ssml;

        await SendWebSocketTextAsync(webSocket, ssmlMessage, ct);

        using var audioBuffer = new MemoryStream();
        var receiveBuffer = new byte[16 * 1024];
        var pathAudioMarker = Encoding.ASCII.GetBytes("Path:audio\r\n");

        while (webSocket.State == WebSocketState.Open)
        {
            using var frameStream = new MemoryStream();
            WebSocketReceiveResult result;
            do
            {
                result = await webSocket.ReceiveAsync(new ArraySegment<byte>(receiveBuffer), ct);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    break;
                }

                frameStream.Write(receiveBuffer, 0, result.Count);
            }
            while (!result.EndOfMessage);

            if (result.MessageType == WebSocketMessageType.Close)
            {
                break;
            }

            var frameBytes = frameStream.ToArray();
            if (result.MessageType == WebSocketMessageType.Text)
            {
                var textFrame = Encoding.UTF8.GetString(frameBytes);
                if (textFrame.Contains("Path:turn.end", StringComparison.Ordinal))
                {
                    break;
                }
            }
            else if (result.MessageType == WebSocketMessageType.Binary && frameBytes.Length > 2)
            {
                var audioStartIndex = FindAudioPayloadOffset(frameBytes, pathAudioMarker);
                if (audioStartIndex >= 0 && audioStartIndex < frameBytes.Length)
                {
                    audioBuffer.Write(frameBytes, audioStartIndex, frameBytes.Length - audioStartIndex);
                }
            }
        }

        return audioBuffer.ToArray();
    }

    private static int FindAudioPayloadOffset(byte[] frameBytes, byte[] marker)
    {
        if (frameBytes.Length >= 2)
        {
            int headerLength = (frameBytes[0] << 8) | frameBytes[1];
            int candidateOffset = 2 + headerLength;
            if (candidateOffset <= frameBytes.Length)
            {
                return candidateOffset;
            }
        }

        for (int i = 0; i <= frameBytes.Length - marker.Length; i++)
        {
            bool match = true;
            for (int j = 0; j < marker.Length; j++)
            {
                if (frameBytes[i + j] != marker[j])
                {
                    match = false;
                    break;
                }
            }

            if (match)
            {
                return i + marker.Length;
            }
        }

        return -1;
    }

    private static Task SendWebSocketTextAsync(ClientWebSocket webSocket, string message, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(message);
        return webSocket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, endOfMessage: true, ct);
    }

    private static string GenerateSecMsGec()
    {
        long unixSeconds = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        long ticks = unixSeconds + 11644473600L;
        ticks -= ticks % 300;
        ticks *= 10_000_000L;

        var strToHash = $"{ticks}{EdgeTrustedClientToken}";
        var hash = SHA256.HashData(Encoding.ASCII.GetBytes(strToHash));
        return Convert.ToHexString(hash);
    }

    private async Task<byte[]> SynthesizeWithGoogleTranslateTtsAsync(
        string cleanedText,
        string resolvedVoice,
        double clampedRate,
        CancellationToken cancellationToken)
    {
        var tl = !string.IsNullOrWhiteSpace(resolvedVoice) && resolvedVoice.StartsWith("en-", StringComparison.OrdinalIgnoreCase) ? "en" : "vi";
        var ttsSpeed = clampedRate <= 0.85
            ? "0.5"
            : (Math.Abs(clampedRate - 1.0) <= 0.03
                ? "1.0"
                : clampedRate.ToString("0.0#", CultureInfo.InvariantCulture));

        var chunks = SplitIntoSentenceChunks(cleanedText, maxChunkLength: 180);

        using var combinedAudio = new MemoryStream();
        using var totalTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        totalTimeoutCts.CancelAfter(_googleTtsDefensiveTimeout);

        try
        {
            foreach (var chunk in chunks)
            {
                var chunkTl = ContainsVietnameseDiacritics(chunk)
                    ? "vi"
                    : (!string.IsNullOrWhiteSpace(resolvedVoice) && resolvedVoice.StartsWith("en-", StringComparison.OrdinalIgnoreCase) ? "en" : tl);
                var url = $"https://translate.googleapis.com/translate_tts?ie=UTF-8&tl={chunkTl}&client=tw-ob&ttsspeed={ttsSpeed}&q={Uri.EscapeDataString(chunk)}";
                using var request = new HttpRequestMessage(HttpMethod.Get, url);
                request.Headers.TryAddWithoutValidation(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36");

                using var response = await _httpClient.SendAsync(request, totalTimeoutCts.Token);
                if (!response.IsSuccessStatusCode)
                {
                    var errorBody = await response.Content.ReadAsStringAsync(totalTimeoutCts.Token);
                    throw new HttpRequestException(
                        $"Google Neural Translate TTS failed: {response.StatusCode} - {errorBody}",
                        null,
                        response.StatusCode);
                }

                var chunkBytes = await response.Content.ReadAsByteArrayAsync(totalTimeoutCts.Token);
                if (chunkBytes.Length > 0)
                {
                    await combinedAudio.WriteAsync(chunkBytes, totalTimeoutCts.Token);
                }
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new HttpRequestException(
                $"Google Neural Translate TTS exceeded its timeout budget ({(int)_googleTtsDefensiveTimeout.TotalSeconds}s).",
                null,
                System.Net.HttpStatusCode.RequestTimeout);
        }

        return combinedAudio.ToArray();
    }

    private static readonly object WindowsSapiSyncLock = new();

    /// <summary>
    /// Tổng hợp giọng Nam tiếng Việt thật 100% (Microsoft An - MSTTS_V110_viVN_An) qua Windows Speech OneCore COM
    /// với tốc độ phản hồi cực nhanh (&lt; 80ms) và nhịp đọc dứt khoát chuẩn giám khảo vấn đáp.
    /// </summary>
    private byte[] TrySynthesizeWindowsOneCoreMaleVoice(string cleanedText, double clampedRate, CancellationToken cancellationToken = default)
    {
        if (!OperatingSystem.IsWindows() || cancellationToken.IsCancellationRequested)
        {
            return [];
        }

        static void ReleaseComObjectSafe(object? comObj)
        {
            if (OperatingSystem.IsWindows() && comObj is not null && System.Runtime.InteropServices.Marshal.IsComObject(comObj))
            {
                try
                {
                    System.Runtime.InteropServices.Marshal.ReleaseComObject(comObj);
                }
                catch
                {
                    // Bỏ qua lỗi giải phóng COM RCW.
                }
            }
        }

        var tempWavPath = Path.Combine(Path.GetTempPath(), $"oral_exam_male_{Guid.NewGuid():N}.wav");
        try
        {
            lock (WindowsSapiSyncLock)
            {
                if (cancellationToken.IsCancellationRequested)
                {
                    return [];
                }

                var voiceType = Type.GetTypeFromProgID("SAPI.SpVoice");
                var catType = Type.GetTypeFromProgID("SAPI.SpObjectTokenCategory");
                var streamType = Type.GetTypeFromProgID("SAPI.SpFileStream");
                if (voiceType is null || catType is null || streamType is null)
                {
                    return [];
                }

                object? spVoice = null;
                object? spCategory = null;
                object? spFileStream = null;
                object? tokens = null;
                object? maleToken = null;
                try
                {
                    spVoice = Activator.CreateInstance(voiceType);
                    spCategory = Activator.CreateInstance(catType);
                    spFileStream = Activator.CreateInstance(streamType);
                    if (spVoice is null || spCategory is null || spFileStream is null)
                    {
                        return [];
                    }

                    const System.Reflection.BindingFlags invokeMethod = System.Reflection.BindingFlags.InvokeMethod;
                    const System.Reflection.BindingFlags setProperty = System.Reflection.BindingFlags.SetProperty;
                    const System.Reflection.BindingFlags getProperty = System.Reflection.BindingFlags.GetProperty;

                    catType.InvokeMember(
                        "SetId",
                        invokeMethod,
                        null,
                        spCategory,
                        [@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices", false]);

                    tokens = catType.InvokeMember("EnumerateTokens", invokeMethod, null, spCategory, null);
                    if (tokens is null)
                    {
                        return [];
                    }

                    var tokensType = tokens.GetType();
                    var countObj = tokensType.InvokeMember("Count", getProperty, null, tokens, null);
                    int count = countObj is int c ? c : Convert.ToInt32(countObj, CultureInfo.InvariantCulture);

                    for (int i = 0; i < count; i++)
                    {
                        if (cancellationToken.IsCancellationRequested)
                        {
                            return [];
                        }

                        var token = tokensType.InvokeMember("Item", invokeMethod, null, tokens, [i]);
                        if (token is null)
                        {
                            continue;
                        }

                        try
                        {
                            var tokenId = Convert.ToString(
                                token.GetType().InvokeMember("Id", getProperty, null, token, null),
                                CultureInfo.InvariantCulture) ?? string.Empty;

                            if (tokenId.Contains("viVN_An", StringComparison.OrdinalIgnoreCase) ||
                                tokenId.Contains("vi-VN", StringComparison.OrdinalIgnoreCase))
                            {
                                ReleaseComObjectSafe(maleToken);
                                maleToken = token;
                                if (tokenId.Contains("viVN_An", StringComparison.OrdinalIgnoreCase))
                                {
                                    break;
                                }
                            }
                        }
                        finally
                        {
                            if (!ReferenceEquals(maleToken, token))
                            {
                                ReleaseComObjectSafe(token);
                            }
                        }
                    }

                    if (maleToken is null || cancellationToken.IsCancellationRequested)
                    {
                        return [];
                    }

                    // Tốc độ đọc SAPI (-10..10): 0.85x -> 1, 1.0x -> 3 (nhanh dứt khoát), 1.15x -> 5
                    int sapiRate = Math.Clamp((int)Math.Round(3 + (clampedRate - 1.0) * 14.0), -2, 8);

                    voiceType.InvokeMember("Voice", setProperty, null, spVoice, [maleToken]);
                    voiceType.InvokeMember("Rate", setProperty, null, spVoice, [sapiRate]);
                    voiceType.InvokeMember("Volume", setProperty, null, spVoice, [100]);

                    // SSFMCreateForWrite = 3
                    streamType.InvokeMember("Open", invokeMethod, null, spFileStream, [tempWavPath, 3, false]);
                    try
                    {
                        voiceType.InvokeMember("AudioOutputStream", setProperty, null, spVoice, [spFileStream]);
                        voiceType.InvokeMember("Speak", invokeMethod, null, spVoice, [cleanedText, 0]);
                    }
                    finally
                    {
                        streamType.InvokeMember("Close", invokeMethod, null, spFileStream, null);
                    }
                }
                finally
                {
                    ReleaseComObjectSafe(spFileStream);
                    ReleaseComObjectSafe(maleToken);
                    ReleaseComObjectSafe(tokens);
                    ReleaseComObjectSafe(spCategory);
                    ReleaseComObjectSafe(spVoice);
                }
            }

            if (File.Exists(tempWavPath))
            {
                var wavBytes = File.ReadAllBytes(tempWavPath);
                if (wavBytes.Length > 44)
                {
                    return wavBytes;
                }
            }
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Không thể tổng hợp giọng Nam qua Windows OneCore Speech (Microsoft An).");
        }
        finally
        {
            try
            {
                if (File.Exists(tempWavPath))
                {
                    File.Delete(tempWavPath);
                }
            }
            catch
            {
                // Bỏ qua lỗi xóa file tạm.
            }
        }

        return [];
    }

    private async Task<(byte[] AudioBytes, string ContentType)?> TrySynthesizeWithGeminiCandidatesAsync(
        string geminiText,
        string plainText,
        string resolvedVoice,
        IReadOnlyList<string> apiKeys,
        CancellationToken cancellationToken,
        bool respectCooldown = true,
        string? stylePrompt = null,
        TimeSpan? maxBudgetOverride = null)
    {
        if (_trackCooldown &&
            respectCooldown &&
            Interlocked.Read(ref _geminiTtsCooldownUntilUtcTicks) > DateTimeOffset.UtcNow.UtcTicks)
        {
            _logger?.LogInformation("Bỏ qua Gemini Audio TTS vì đang trong thời gian cooldown sau lỗi 429/503/408.");
            return null;
        }

        if (maxBudgetOverride is { } overrideBudget && overrideBudget <= TimeSpan.Zero)
        {
            return null;
        }

        var effectiveBudget = maxBudgetOverride is { } bounded && bounded < _geminiDefensiveTimeout
            ? bounded
            : _geminiDefensiveTimeout;

        var sawRateLimitOrOutage = false;
        using var multiKeyBudgetCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        multiKeyBudgetCts.CancelAfter(effectiveBudget);

        foreach (var apiKey in apiKeys)
        {
            if (multiKeyBudgetCts.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
            {
                sawRateLimitOrOutage = true;
                break;
            }

            try
            {
                var (audioBytes, contentType) = await SynthesizeWithGeminiAudioFallbackAsync(
                    geminiText,
                    plainText,
                    resolvedVoice,
                    apiKey,
                    multiKeyBudgetCts.Token,
                    stylePrompt);
                if (audioBytes.Length > 0)
                {
                    if (_trackCooldown && Interlocked.Read(ref _geminiTtsCooldownUntilUtcTicks) > 0)
                    {
                        Interlocked.Exchange(ref _geminiTtsCooldownUntilUtcTicks, 0);
                    }

                    return (audioBytes, contentType);
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (OperationCanceledException)
            {
                sawRateLimitOrOutage = true;
                _logger?.LogWarning("Gemini TTS vượt tổng ngân sách thời gian qua danh sách khóa ({TimeoutSeconds}s).", (int)effectiveBudget.TotalSeconds);
                break;
            }
            catch (HttpRequestException ex)
            {
                if (ex.StatusCode is System.Net.HttpStatusCode.TooManyRequests
                    or System.Net.HttpStatusCode.ServiceUnavailable
                    or System.Net.HttpStatusCode.RequestTimeout
                    or System.Net.HttpStatusCode.BadGateway
                    or System.Net.HttpStatusCode.GatewayTimeout)
                {
                    sawRateLimitOrOutage = true;
                }

                _logger?.LogWarning(ex, "Gemini TTS key failed; trying next configured key.");
            }
            catch (Exception ex)
            {
                _logger?.LogWarning(ex, "Gemini TTS key failed; trying next configured key.");
            }
        }

        if (_trackCooldown && respectCooldown && sawRateLimitOrOutage)
        {
            var cooldownSeconds = ResolveGeminiTtsCooldownSeconds(_configuration);
            Interlocked.Exchange(
                ref _geminiTtsCooldownUntilUtcTicks,
                DateTimeOffset.UtcNow.AddSeconds(cooldownSeconds).UtcTicks);
            _logger?.LogWarning(
                "Gemini Audio TTS đạt giới hạn 429/503/timeout trên toàn bộ khóa cấu hình. Bật cooldown {CooldownSeconds}s.",
                cooldownSeconds);
        }

        return null;
    }

    private async Task<(byte[] AudioBytes, string ContentType)> SynthesizeWithGeminiAudioFallbackAsync(
        string geminiText,
        string plainText,
        string resolvedVoice,
        string apiKey,
        CancellationToken cancellationToken,
        string? stylePrompt = null)
    {
        var candidates = BuildGeminiTtsCandidates();
        var geminiVoiceName = string.Equals(resolvedVoice, DefaultMaleVoice, StringComparison.OrdinalIgnoreCase) ||
                              string.Equals(resolvedVoice, DefaultEnglishMaleVoice, StringComparison.OrdinalIgnoreCase)
            ? "Puck"
            : "Kore";

        // Payload cổ điển cho :generateContent (dự phòng gemini-2.5-flash-preview-tts hoặc model 2.5 cấu hình thủ công)
        // Gemini 2.5 TTS accepts only plain spoken text in contents. Do not add unsupported
        // speech_metadata or set multiple voice_config oneof fields.
        var generateContentPayload = new
        {
            contents = new[]
            {
                new
                {
                    parts = new[]
                    {
                        new { text = plainText }
                    }
                }
            },
            generationConfig = new
            {
                responseModalities = new[] { "AUDIO" },
                speechConfig = new
                {
                    voiceConfig = new
                    {
                        prebuiltVoiceConfig = new
                        {
                            voiceName = geminiVoiceName
                        }
                    }
                }
            }
        };

        var serializedGenerateContentPayload = JsonSerializer.Serialize(generateContentPayload);
        object interactionsContentBlock = !string.IsNullOrWhiteSpace(stylePrompt)
            ? new
            {
                type = "text",
                text = geminiText,
                annotations = new[]
                {
                    new
                    {
                        type = "speech_metadata",
                        style = stylePrompt
                    }
                }
            }
            : new
            {
                type = "text",
                text = geminiText
            };
        HttpRequestException? lastException = null;

        static bool IsCooldownWorthyStatus(System.Net.HttpStatusCode? status) =>
            status is System.Net.HttpStatusCode.TooManyRequests
                or System.Net.HttpStatusCode.ServiceUnavailable
                or System.Net.HttpStatusCode.RequestTimeout
                or System.Net.HttpStatusCode.BadGateway
                or System.Net.HttpStatusCode.GatewayTimeout;

        void RecordCandidateFailure(HttpRequestException failure)
        {
            if (lastException is null ||
                !IsCooldownWorthyStatus(lastException.StatusCode) ||
                IsCooldownWorthyStatus(failure.StatusCode))
            {
                lastException = failure;
            }
        }

        foreach (var candidate in candidates)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var serializedPayload = candidate.InteractionsModel is not null
                ? JsonSerializer.Serialize(new
                {
                    model = candidate.InteractionsModel,
                    input = new[]
                    {
                        new
                        {
                            type = "user_input",
                            content = new[] { interactionsContentBlock }
                        }
                    },
                    response_format = new
                    {
                        type = "audio"
                    },
                    generation_config = new
                    {
                        speech_config = new[]
                        {
                            new { voice = geminiVoiceName }
                        }
                    }
                })
                : serializedGenerateContentPayload;

            using var request = new HttpRequestMessage(HttpMethod.Post, candidate.ApiUrl)
            {
                Content = new StringContent(serializedPayload, Encoding.UTF8, "application/json")
            };
            request.Options.Set(
                OralExamination.Infrastructure.Resilience.ExternalDependencyHttpHandler.DependencyOptionKey,
                OralExamination.Infrastructure.Resilience.ExternalDependency.GeminiTts);
            request.Headers.TryAddWithoutValidation("x-goog-api-key", apiKey);

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(_geminiDefensiveTimeout);
            try
            {
                using var response = await _httpClient.SendAsync(request, timeoutCts.Token);
                var body = await response.Content.ReadAsStringAsync(timeoutCts.Token);

                if (!response.IsSuccessStatusCode)
                {
                    RecordCandidateFailure(new HttpRequestException($"Gemini Audio TTS failed: {response.StatusCode}", null, response.StatusCode));
                    if (response.StatusCode is System.Net.HttpStatusCode.Unauthorized
                        or System.Net.HttpStatusCode.Forbidden
                        || (response.StatusCode == System.Net.HttpStatusCode.BadRequest
                            && (body.Contains("API_KEY_INVALID", StringComparison.OrdinalIgnoreCase)
                                || body.Contains("API key not valid", StringComparison.OrdinalIgnoreCase))))
                    {
                        break;
                    }
                    continue;
                }

                if (TryExtractGeminiAudioPayload(body, out var rawAudioBytes, out var inlineMimeType))
                {
                    return NormalizeGeminiAudioOutput(rawAudioBytes, inlineMimeType);
                }
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                RecordCandidateFailure(new HttpRequestException(
                    $"Gemini Audio TTS exceeded its timeout budget ({(int)_geminiDefensiveTimeout.TotalSeconds}s).",
                    null,
                    System.Net.HttpStatusCode.RequestTimeout));
                break;
            }
            catch (HttpRequestException ex)
            {
                RecordCandidateFailure(ex);
                if (ex.StatusCode is System.Net.HttpStatusCode.Unauthorized
                    or System.Net.HttpStatusCode.Forbidden
                    || ex.InnerException is Polly.CircuitBreaker.BrokenCircuitException)
                {
                    break;
                }
                continue;
            }
        }

        if (lastException is not null)
        {
            throw lastException;
        }

        return ([], "audio/wav");
    }

    private List<GeminiTtsCandidate> BuildGeminiTtsCandidates()
    {
        var candidates = new List<GeminiTtsCandidate>();

        void AddUnique(string url, string? interactionsModel)
        {
            var normalizedUrl = url.Trim();
            var normalizedModel = string.IsNullOrWhiteSpace(interactionsModel) ? null : interactionsModel.Trim();
            if (!candidates.Any(existing =>
                    string.Equals(existing.ApiUrl, normalizedUrl, StringComparison.OrdinalIgnoreCase) &&
                    string.Equals(existing.InteractionsModel, normalizedModel, StringComparison.OrdinalIgnoreCase)))
            {
                candidates.Add(new GeminiTtsCandidate(normalizedUrl, normalizedModel));
            }
        }

        var configuredUrl = _configuration["Gemini:TtsApiUrl"] ?? _configuration["Gemini__TtsApiUrl"];
        var configuredModel = _configuration["Gemini:TtsModel"] ?? _configuration["Gemini__TtsModel"];
        var trimmedModel = string.IsNullOrWhiteSpace(configuredModel) ? null : configuredModel.Trim();

        if (!string.IsNullOrWhiteSpace(configuredUrl))
        {
            var url = configuredUrl.Trim();
            var modelForInteractions = IsInteractionsApiUrl(url)
                ? (trimmedModel is not null &&
                   !trimmedModel.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                   !trimmedModel.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                    ? trimmedModel
                    : DefaultGeminiTtsModel)
                : null;
            AddUnique(url, modelForInteractions);
        }

        if (trimmedModel is not null)
        {
            if (trimmedModel.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                trimmedModel.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                AddUnique(trimmedModel, IsInteractionsApiUrl(trimmedModel) ? DefaultGeminiTtsModel : null);
            }
            else if (IsInteractionsNativeTtsModel(trimmedModel))
            {
                AddUnique(GeminiInteractionsApiUrl, trimmedModel);
            }
            else
            {
                AddUnique(
                    $"https://generativelanguage.googleapis.com/v1beta/models/{trimmedModel}:generateContent",
                    null);
            }
        }

        // Mặc định Phương án A+: GA gemini-3.8-flash-lite-tts (Interactions API) -> dự phòng gemini-2.5-flash-preview-tts
        AddUnique(GeminiInteractionsApiUrl, DefaultGeminiTtsModel);
        AddUnique(FallbackGeminiTtsGenerateContentUrl, null);

        return candidates;
    }

    private static bool IsInteractionsApiUrl(string url)
    {
        if (Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri))
        {
            return uri.AbsolutePath.TrimEnd('/').EndsWith("/interactions", StringComparison.OrdinalIgnoreCase);
        }

        var pathOnly = url.Trim().Split('?', '#')[0].TrimEnd('/');
        return pathOnly.EndsWith("/interactions", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsInteractionsNativeTtsModel(string modelName) =>
        modelName.StartsWith("gemini-3.", StringComparison.OrdinalIgnoreCase) ||
        modelName.StartsWith("gemini-4", StringComparison.OrdinalIgnoreCase);

    private static bool TryExtractGeminiAudioPayload(string body, out byte[] rawAudioBytes, out string? inlineMimeType)
    {
        rawAudioBytes = [];
        inlineMimeType = null;
        if (string.IsNullOrWhiteSpace(body))
        {
            return false;
        }

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(body);
        }
        catch (JsonException)
        {
            return false;
        }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            // 1. Interactions API v1beta: steps[] -> type="model_output" -> content[] -> type="audio" (lấy block cuối cùng)
            if (root.TryGetProperty("steps", out var steps) && steps.ValueKind == JsonValueKind.Array)
            {
                string? lastBase64 = null;
                string? lastMime = null;
                foreach (var step in steps.EnumerateArray())
                {
                    if (step.ValueKind != JsonValueKind.Object)
                    {
                        continue;
                    }

                    if (step.TryGetProperty("type", out var stepType) &&
                        stepType.ValueKind == JsonValueKind.String &&
                        !string.Equals(stepType.GetString(), "model_output", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    if (step.TryGetProperty("content", out var contentBlocks) && contentBlocks.ValueKind == JsonValueKind.Array)
                    {
                        ExtractLastAudioBlock(contentBlocks, ref lastBase64, ref lastMime);
                    }
                }

                if (TryDecodeBase64(lastBase64, out rawAudioBytes))
                {
                    inlineMimeType = lastMime;
                    return true;
                }
            }

            // 2. Interactions API tương thích ngược: outputs[] -> type="audio"
            if (root.TryGetProperty("outputs", out var outputs) && outputs.ValueKind == JsonValueKind.Array)
            {
                string? lastBase64 = null;
                string? lastMime = null;
                ExtractLastAudioBlock(outputs, ref lastBase64, ref lastMime);
                if (TryDecodeBase64(lastBase64, out rawAudioBytes))
                {
                    inlineMimeType = lastMime;
                    return true;
                }
            }

            // 3. Classic generateContent: candidates[*].content.parts[*].inlineData
            if (root.TryGetProperty("candidates", out var candidates) &&
                candidates.ValueKind == JsonValueKind.Array)
            {
                foreach (var candidate in candidates.EnumerateArray())
                {
                    if (candidate.ValueKind != JsonValueKind.Object ||
                        !candidate.TryGetProperty("content", out var content) ||
                        content.ValueKind != JsonValueKind.Object ||
                        !content.TryGetProperty("parts", out var parts) ||
                        parts.ValueKind != JsonValueKind.Array)
                    {
                        continue;
                    }

                    foreach (var part in parts.EnumerateArray())
                    {
                        if (part.ValueKind != JsonValueKind.Object ||
                            !part.TryGetProperty("inlineData", out var inlineData) ||
                            inlineData.ValueKind != JsonValueKind.Object ||
                            !inlineData.TryGetProperty("data", out var dataProp) ||
                            dataProp.ValueKind != JsonValueKind.String ||
                            !TryDecodeBase64(dataProp.GetString(), out rawAudioBytes))
                        {
                            continue;
                        }

                        inlineMimeType = inlineData.TryGetProperty("mimeType", out var mimeProp) &&
                                         mimeProp.ValueKind == JsonValueKind.String
                            ? mimeProp.GetString()
                            : (inlineData.TryGetProperty("mime_type", out var snakeMimeProp) &&
                               snakeMimeProp.ValueKind == JsonValueKind.String
                                ? snakeMimeProp.GetString()
                                : null);
                        return true;
                    }
                }
            }

            return false;
        }
    }

    private static bool TryDecodeBase64(string? base64, out byte[] decoded)
    {
        decoded = [];
        if (string.IsNullOrWhiteSpace(base64))
        {
            return false;
        }

        var trimmed = base64.Trim();
        var buffer = new byte[(trimmed.Length * 3 / 4) + 3];
        if (!Convert.TryFromBase64String(trimmed, buffer, out var bytesWritten) || bytesWritten <= 0)
        {
            return false;
        }

        decoded = buffer.AsSpan(0, bytesWritten).ToArray();
        return true;
    }

    private static void ExtractLastAudioBlock(JsonElement blocks, ref string? lastBase64, ref string? lastMime)
    {
        foreach (var block in blocks.EnumerateArray())
        {
            if (block.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            if (block.TryGetProperty("type", out var blockType) &&
                blockType.ValueKind == JsonValueKind.String &&
                !string.Equals(blockType.GetString(), "audio", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (block.TryGetProperty("data", out var dataProp) && dataProp.ValueKind == JsonValueKind.String)
            {
                var candidateData = dataProp.GetString();
                if (!string.IsNullOrWhiteSpace(candidateData))
                {
                    lastBase64 = candidateData;
                    lastMime = null;
                    if (block.TryGetProperty("mime_type", out var mimeSnake) && mimeSnake.ValueKind == JsonValueKind.String)
                    {
                        lastMime = mimeSnake.GetString();
                    }
                    else if (block.TryGetProperty("mimeType", out var mimeCamel) && mimeCamel.ValueKind == JsonValueKind.String)
                    {
                        lastMime = mimeCamel.GetString();
                    }
                }
            }
        }
    }

    public static (byte[] AudioBytes, string ContentType) NormalizeGeminiAudioOutput(byte[] rawAudioBytes, string? inlineMimeType)
    {
        if (rawAudioBytes.Length == 0)
        {
            return ([], "audio/wav");
        }

        // Nếu đã có RIFF WAV header chuẩn ("RIFF".... "WAVE")
        if (rawAudioBytes.Length >= 12 &&
            rawAudioBytes[0] == (byte)'R' &&
            rawAudioBytes[1] == (byte)'I' &&
            rawAudioBytes[2] == (byte)'F' &&
            rawAudioBytes[3] == (byte)'F')
        {
            return (rawAudioBytes, "audio/wav");
        }

        var normalizedMime = NormalizeAudioMimeType(inlineMimeType);

        // Nếu Gemini trả về audio/L16, audio/pcm hoặc audio/raw (raw 24kHz 16-bit mono PCM), đóng gói vào 44-byte RIFF WAV header
        if (normalizedMime is not null && IsRawPcmMimeType(normalizedMime))
        {
            return (WrapPcm16InWavHeader(rawAudioBytes, sampleRate: 24000, channels: 1, bitsPerSample: 16), "audio/wav");
        }

        // Nếu là định dạng audio đã đóng gói (MP3, OGG, WAV, WebM, ...) -> giữ nguyên payload và MIME type thực tế, KHÔNG bọc nhầm WAV header
        if (normalizedMime is not null && normalizedMime.StartsWith("audio/", StringComparison.OrdinalIgnoreCase))
        {
            var mappedContentType = normalizedMime.Equals("audio/mp3", StringComparison.OrdinalIgnoreCase)
                ? "audio/mpeg"
                : (normalizedMime.Equals("audio/x-wav", StringComparison.OrdinalIgnoreCase) ||
                   normalizedMime.Equals("audio/wave", StringComparison.OrdinalIgnoreCase)
                    ? "audio/wav"
                    : normalizedMime);
            return (rawAudioBytes, mappedContentType);
        }

        // Nhận diện theo magic bytes khi inlineMimeType bị thiếu hoặc không rõ
        if (rawAudioBytes.Length >= 3 &&
            ((rawAudioBytes[0] == (byte)'I' && rawAudioBytes[1] == (byte)'D' && rawAudioBytes[2] == (byte)'3') ||
             (rawAudioBytes[0] == 0xFF && (rawAudioBytes[1] & 0xE0) == 0xE0)))
        {
            return (rawAudioBytes, "audio/mpeg");
        }

        if (rawAudioBytes.Length >= 4 &&
            rawAudioBytes[0] == (byte)'O' &&
            rawAudioBytes[1] == (byte)'g' &&
            rawAudioBytes[2] == (byte)'g' &&
            rawAudioBytes[3] == (byte)'S')
        {
            return (rawAudioBytes, "audio/ogg");
        }

        if (rawAudioBytes.Length >= 4 &&
            rawAudioBytes[0] == 0x1A &&
            rawAudioBytes[1] == 0x45 &&
            rawAudioBytes[2] == 0xDF &&
            rawAudioBytes[3] == 0xA3)
        {
            return (rawAudioBytes, "audio/webm");
        }

        if (rawAudioBytes.Length >= 4 &&
            rawAudioBytes[0] == (byte)'f' &&
            rawAudioBytes[1] == (byte)'L' &&
            rawAudioBytes[2] == (byte)'a' &&
            rawAudioBytes[3] == (byte)'C')
        {
            return (rawAudioBytes, "audio/flac");
        }

        // Mặc định Gemini TTS trả về PCM/WAV 24kHz 16-bit mono -> bọc RIFF WAV header để trình duyệt phát trực tiếp
        return (WrapPcm16InWavHeader(rawAudioBytes, sampleRate: 24000, channels: 1, bitsPerSample: 16), "audio/wav");
    }

    private static string? NormalizeAudioMimeType(string? inlineMimeType)
    {
        if (string.IsNullOrWhiteSpace(inlineMimeType))
        {
            return null;
        }

        var semicolonIndex = inlineMimeType.IndexOf(';');
        var baseMime = (semicolonIndex >= 0 ? inlineMimeType[..semicolonIndex] : inlineMimeType).Trim();
        return string.IsNullOrWhiteSpace(baseMime) ? null : baseMime.ToLowerInvariant();
    }

    private static bool IsRawPcmMimeType(string baseMime) =>
        baseMime.Contains("l16", StringComparison.OrdinalIgnoreCase) ||
        baseMime.Contains("pcm", StringComparison.OrdinalIgnoreCase) ||
        baseMime.Equals("audio/raw", StringComparison.OrdinalIgnoreCase);

    public static byte[] WrapPcm16InWavHeader(byte[] pcmBytes, int sampleRate = 24000, short channels = 1, short bitsPerSample = 16)
    {
        var byteRate = sampleRate * channels * (bitsPerSample / 8);
        var blockAlign = (short)(channels * (bitsPerSample / 8));
        var dataSize = pcmBytes.Length;
        var riffChunkSize = 36 + dataSize;

        var wavBytes = new byte[44 + dataSize];
        using var ms = new MemoryStream(wavBytes);
        using var writer = new BinaryWriter(ms, Encoding.ASCII, leaveOpen: true);

        writer.Write(Encoding.ASCII.GetBytes("RIFF"));
        writer.Write(riffChunkSize);
        writer.Write(Encoding.ASCII.GetBytes("WAVE"));
        writer.Write(Encoding.ASCII.GetBytes("fmt "));
        writer.Write(16); // Subchunk1Size for PCM
        writer.Write((short)1); // AudioFormat = 1 (PCM)
        writer.Write(channels);
        writer.Write(sampleRate);
        writer.Write(byteRate);
        writer.Write(blockAlign);
        writer.Write(bitsPerSample);
        writer.Write(Encoding.ASCII.GetBytes("data"));
        writer.Write(dataSize);
        writer.Flush();

        Buffer.BlockCopy(pcmBytes, 0, wavBytes, 44, dataSize);
        return wavBytes;
    }

    public static IReadOnlyList<string> SplitIntoSentenceChunks(string text, int maxChunkLength = 180)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return [];
        }

        var normalized = text.Trim();
        if (normalized.Length <= maxChunkLength)
        {
            return [normalized];
        }

        var chunks = new List<string>();
        int currentIndex = 0;

        while (currentIndex < normalized.Length)
        {
            int remaining = normalized.Length - currentIndex;
            if (remaining <= maxChunkLength)
            {
                var tail = normalized.Substring(currentIndex).Trim();
                if (tail.Length > 0)
                {
                    chunks.Add(tail);
                }
                break;
            }

            int searchEnd = currentIndex + maxChunkLength;
            int splitPos = -1;

            char[] punctuationSeparators = ['.', ';', '?', '!', ',', ' '];
            foreach (var sep in punctuationSeparators)
            {
                int found = normalized.LastIndexOf(sep, searchEnd - 1, maxChunkLength);
                if (found > currentIndex)
                {
                    splitPos = found + 1;
                    break;
                }
            }

            if (splitPos <= currentIndex)
            {
                splitPos = searchEnd;
            }

            var piece = normalized.Substring(currentIndex, splitPos - currentIndex).Trim();
            if (piece.Length > 0)
            {
                chunks.Add(piece);
            }

            currentIndex = splitPos;
        }

        return chunks;
    }

    private sealed record CachedTtsEntry(
        byte[] AudioBytes,
        string Provider,
        bool UsedFallback,
        DateTimeOffset CreatedAtUtc,
        long Sequence,
        string ContentType = "audio/mpeg"
    );

    private sealed class TtsCacheStore
    {
        private readonly ConcurrentDictionary<string, CachedTtsEntry> _entries = new(StringComparer.Ordinal);
        private readonly object _evictionLock = new();
        private long _totalBytes;
        private long _sequence;

        public long TotalBytes => Interlocked.Read(ref _totalBytes);
        public int Count => _entries.Count;

        public bool TryGetValid(string cacheKey, TimeSpan ttl, out CachedTtsEntry? entry)
        {
            if (_entries.TryGetValue(cacheKey, out var cached))
            {
                if (DateTimeOffset.UtcNow - cached.CreatedAtUtc <= ttl && cached.AudioBytes.Length > 0)
                {
                    entry = cached;
                    return true;
                }

                RemoveIfSame(cacheKey, cached);
            }

            entry = null;
            return false;
        }

        public void Store(
            string cacheKey,
            byte[] audioBytes,
            string provider,
            bool usedFallback,
            string contentType,
            int maxEntries,
            long maxTotalBytes,
            TimeSpan ttl)
        {
            var entrySize = (long)audioBytes.Length;
            if (entrySize <= 0 || entrySize > maxTotalBytes)
            {
                // Payload đơn lẻ vượt trần RAM byte budget -> không đưa vào cache để tránh quét sạch cache hoặc vượt ngưỡng RAM.
                return;
            }

            lock (_evictionLock)
            {
                var now = DateTimeOffset.UtcNow;

                foreach (var kvp in _entries)
                {
                    if (now - kvp.Value.CreatedAtUtc > ttl)
                    {
                        RemoveUnlocked(kvp.Key);
                    }
                }

                RemoveUnlocked(cacheKey);

                while (_entries.Count >= maxEntries || Interlocked.Read(ref _totalBytes) + entrySize > maxTotalBytes)
                {
                    var oldestKey = _entries
                        .OrderBy(kvp => kvp.Value.CreatedAtUtc)
                        .ThenBy(kvp => kvp.Value.Sequence)
                        .Select(kvp => kvp.Key)
                        .FirstOrDefault();

                    if (oldestKey is null)
                    {
                        break;
                    }

                    RemoveUnlocked(oldestKey);
                }

                var newEntry = new CachedTtsEntry(
                    AudioBytes: audioBytes,
                    Provider: provider,
                    UsedFallback: usedFallback,
                    CreatedAtUtc: now,
                    Sequence: Interlocked.Increment(ref _sequence),
                    ContentType: contentType);

                if (_entries.TryAdd(cacheKey, newEntry))
                {
                    Interlocked.Add(ref _totalBytes, entrySize);
                }
            }
        }

        private void RemoveIfSame(string cacheKey, CachedTtsEntry expected)
        {
            lock (_evictionLock)
            {
                if (_entries.TryGetValue(cacheKey, out var current)
                    && current.Sequence == expected.Sequence)
                {
                    RemoveUnlocked(cacheKey);
                }
            }
        }

        private void RemoveUnlocked(string cacheKey)
        {
            if (_entries.TryRemove(cacheKey, out var removed))
            {
                var updated = Interlocked.Add(ref _totalBytes, -removed.AudioBytes.Length);
                if (updated < 0)
                {
                    Interlocked.Exchange(ref _totalBytes, 0);
                }
            }
        }
    }
}
