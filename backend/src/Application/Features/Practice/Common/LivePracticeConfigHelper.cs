using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Practice.Common;

public sealed record LivePracticeRuntimeSettings(
    bool LiveEnabled,
    int GlobalMaxSessionsPerCoursePerDay,
    int EffectiveMaxSessionsPerCoursePerDay,
    int MaxDurationSeconds,
    int IdleTimeoutSeconds,
    int MaxOffTopicStrikes);

public static class LivePracticeConfigHelper
{
    public const string PracticeModeLiveVoice = "live_voice";
    public const string LiveModelName = "gemini-3.8-live";
    public const string LiveModelConfigKey = "Gemini:LiveModel";
    public const string LiveModelEnvVar = "GEMINI_LIVE_MODEL";
    public const string LiveFallbackModelsConfigKey = "Gemini:LiveFallbackModels";
    public const string LiveFallbackModelsEnvVar = "GEMINI_LIVE_FALLBACK_MODELS";

    /// <summary>
    /// Cho phép ghi đè model Gemini Live qua IConfiguration ("Gemini:LiveModel" / "GEMINI_LIVE_MODEL")
    /// hoặc biến môi trường GEMINI_LIVE_MODEL; giữ mặc định LiveModelName nếu không cấu hình.
    /// </summary>
    public static string ResolveLiveModelName(
        Func<string, string?>? configLookup = null,
        Func<string, string?>? envLookup = null)
    {
        var raw = configLookup?.Invoke(LiveModelEnvVar);
        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = configLookup?.Invoke(LiveModelConfigKey);
        }

        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = (envLookup ?? Environment.GetEnvironmentVariable)(LiveModelEnvVar);
        }

        if (string.IsNullOrWhiteSpace(raw))
        {
            return LiveModelName;
        }

        var trimmed = raw.Trim();
        if (trimmed.StartsWith("models/", StringComparison.OrdinalIgnoreCase))
        {
            trimmed = trimmed["models/".Length..].Trim();
        }

        return string.IsNullOrWhiteSpace(trimmed) ? LiveModelName : trimmed;
    }

    /// <summary>
    /// Danh sách ứng viên model Gemini Live theo thứ tự ưu tiên: [primary, ...fallbackModels].
    /// </summary>
    public static IReadOnlyList<string> ResolveLiveModelCandidates(
        Func<string, string?>? configLookup = null,
        Func<string, string?>? envLookup = null)
    {
        var candidates = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void AddNormalized(string? rawModel)
        {
            if (string.IsNullOrWhiteSpace(rawModel))
            {
                return;
            }

            var trimmed = rawModel.Trim();
            if (trimmed.StartsWith("models/", StringComparison.OrdinalIgnoreCase))
            {
                trimmed = trimmed["models/".Length..].Trim();
            }

            if (!string.IsNullOrWhiteSpace(trimmed) && seen.Add(trimmed))
            {
                candidates.Add(trimmed);
            }
        }

        AddNormalized(ResolveLiveModelName(configLookup, envLookup));

        var rawFallbacks = configLookup?.Invoke(LiveFallbackModelsEnvVar);
        if (string.IsNullOrWhiteSpace(rawFallbacks))
        {
            rawFallbacks = configLookup?.Invoke(LiveFallbackModelsConfigKey);
        }
        if (string.IsNullOrWhiteSpace(rawFallbacks))
        {
            rawFallbacks = (envLookup ?? Environment.GetEnvironmentVariable)(LiveFallbackModelsEnvVar);
        }

        if (!string.IsNullOrWhiteSpace(rawFallbacks))
        {
            foreach (var part in rawFallbacks.Split([',', ';', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                AddNormalized(part);
            }
        }

        return candidates;
    }

    public static string ToWireLiveModelName(string? modelName)
    {
        var trimmed = string.IsNullOrWhiteSpace(modelName) ? LiveModelName : modelName.Trim();
        return trimmed.StartsWith("models/", StringComparison.OrdinalIgnoreCase)
            ? trimmed
            : $"models/{trimmed}";
    }
    public const int LiveReapGraceSeconds = 120;
    public const int AbortRefundMaxElapsedSeconds = 15;
    public const int MaxClientAbortRefundsPerDay = 3;
    public const int MinNormalCompleteElapsedSeconds = 10;
    public const double MaxSanityWpm = 320.0;
    public const int MinWordsForWpmCheck = 30;
    public const int MaxTurns = 200;
    public const int MaxTotalTranscriptChars = 40_000;

    public const string PersonaSeTechLead = "se_tech_lead";
    public const string PersonaSeClient = "se_client";
    public const string PersonaEntExaminer = "ent_examiner";

    public const string TerminationCompletedByStudent = "completed_by_student";
    public const string TerminationTimeLimitReached = "time_limit_reached";
    public const string TerminationIdleTimeout = "idle_timeout";
    public const string TerminationOffTopicTerminated = "off_topic_terminated";
    public const string TerminationPromptInjectionTerminated = "prompt_injection_terminated";
    public const string TerminationAborted = "aborted";
    public const string TerminationConnectionLost = "connection_lost";

    public static readonly IReadOnlySet<string> AllowedPersonas = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        PersonaSeTechLead,
        PersonaSeClient,
        PersonaEntExaminer
    };

    public static readonly IReadOnlySet<string> AllowedCompleteTerminationReasons = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        TerminationCompletedByStudent,
        TerminationTimeLimitReached,
        TerminationIdleTimeout,
        TerminationOffTopicTerminated,
        TerminationPromptInjectionTerminated,
        TerminationConnectionLost
    };

    public static readonly IReadOnlySet<string> AllowedDifficulties = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "easy",
        "medium",
        "hard"
    };

    private static readonly string[] LiveConfigKeys =
    [
        "Practice:LiveEnabled",
        "PracticeLiveEnabled",
        "Practice:LiveMaxSessionsPerCoursePerDay",
        "PracticeLiveMaxSessionsPerCoursePerDay",
        "Practice:LiveMaxDurationSeconds",
        "PracticeLiveMaxDurationSeconds",
        "Practice:LiveIdleTimeoutSeconds",
        "PracticeLiveIdleTimeoutSeconds",
        "Practice:LiveMaxOffTopicStrikes",
        "PracticeLiveMaxOffTopicStrikes"
    ];

    public static async Task<LivePracticeRuntimeSettings> ReadLiveRuntimeSettingsAsync(
        IApplicationDbContext context,
        Guid? courseId,
        CancellationToken cancellationToken)
    {
        var configs = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => LiveConfigKeys.Contains(c.Key))
            .ToDictionaryAsync(c => c.Key, c => c.Value, StringComparer.OrdinalIgnoreCase, cancellationToken);

        int? courseOverride = null;
        if (courseId.HasValue && courseId.Value != Guid.Empty)
        {
            courseOverride = await context.Courses
                .AsNoTracking()
                .Where(c => c.Id == courseId.Value && c.IsActive)
                .Select(c => c.MaxLivePracticePerDay)
                .FirstOrDefaultAsync(cancellationToken);
        }

        return ParseSettings(configs, courseOverride);
    }

    public static LivePracticeRuntimeSettings ParseSettings(
        IReadOnlyDictionary<string, string> configs,
        int? courseOverrideMaxPerDay = null)
    {
        var liveEnabled = ReadBool(configs, "Practice:LiveEnabled", "PracticeLiveEnabled", defaultValue: true);
        var globalMax = ReadInt(configs, "Practice:LiveMaxSessionsPerCoursePerDay", "PracticeLiveMaxSessionsPerCoursePerDay", defaultValue: 3, min: 0, max: 20);
        var effectiveMax = courseOverrideMaxPerDay.HasValue
            ? Math.Clamp(courseOverrideMaxPerDay.Value, 0, 20)
            : globalMax;
        var maxDuration = ReadInt(configs, "Practice:LiveMaxDurationSeconds", "PracticeLiveMaxDurationSeconds", defaultValue: 300, min: 60, max: 600);
        var idleTimeout = ReadInt(configs, "Practice:LiveIdleTimeoutSeconds", "PracticeLiveIdleTimeoutSeconds", defaultValue: 45, min: 15, max: 120);
        var maxStrikes = ReadInt(configs, "Practice:LiveMaxOffTopicStrikes", "PracticeLiveMaxOffTopicStrikes", defaultValue: 2, min: 1, max: 5);

        return new LivePracticeRuntimeSettings(
            LiveEnabled: liveEnabled,
            GlobalMaxSessionsPerCoursePerDay: globalMax,
            EffectiveMaxSessionsPerCoursePerDay: effectiveMax,
            MaxDurationSeconds: maxDuration,
            IdleTimeoutSeconds: idleTimeout,
            MaxOffTopicStrikes: maxStrikes);
    }

    public static async Task<int> GetLiveMaxDurationSecondsAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken)
    {
        var configs = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "Practice:LiveMaxDurationSeconds" || c.Key == "PracticeLiveMaxDurationSeconds")
            .ToDictionaryAsync(c => c.Key, c => c.Value, StringComparer.OrdinalIgnoreCase, cancellationToken);

        return ReadInt(configs, "Practice:LiveMaxDurationSeconds", "PracticeLiveMaxDurationSeconds", defaultValue: 300, min: 60, max: 600);
    }

    public static (DateTime DayStartUtc, DateTime DayEndUtc) GetVietnamDayUtcRange(DateTime utcNow)
    {
        var normalizedUtc = NormalizeUtc(utcNow);
        var vietnamDate = DateOnly.FromDateTime(normalizedUtc.AddHours(7));
        var dayStartUtc = DateTime.SpecifyKind(vietnamDate.ToDateTime(TimeOnly.MinValue).AddHours(-7), DateTimeKind.Utc);
        return (dayStartUtc, dayStartUtc.AddDays(1));
    }

    public static async Task<int> CountUsedLiveSessionsTodayAsync(
        IApplicationDbContext context,
        Guid studentId,
        Guid courseId,
        DateTime utcNow,
        CancellationToken cancellationToken)
    {
        var (dayStartUtc, dayEndUtc) = GetVietnamDayUtcRange(utcNow);
        return await context.PracticeSessions
            .AsNoTracking()
            .CountAsync(
                s => s.StudentId == studentId
                     && s.CourseId == courseId
                     && s.PracticeMode == PracticeModeLiveVoice
                     && s.StartedAt >= dayStartUtc
                     && s.StartedAt < dayEndUtc
                     && !s.LiveQuotaRefunded,
                cancellationToken);
    }

    public static async Task<int> CountClientAbortRefundsTodayAsync(
        IApplicationDbContext context,
        Guid studentId,
        DateTime utcNow,
        CancellationToken cancellationToken)
    {
        var (dayStartUtc, dayEndUtc) = GetVietnamDayUtcRange(utcNow);
        // Phiên do lỗi Google 503 ở server để LiveDurationSeconds = null nên không bị tính vào trần hoàn lượt của client /abort.
        return await context.PracticeSessions
            .AsNoTracking()
            .CountAsync(
                s => s.StudentId == studentId
                     && s.PracticeMode == PracticeModeLiveVoice
                     && s.Status == "abandoned"
                     && s.LiveTerminationReason == TerminationAborted
                     && s.LiveQuotaRefunded
                     && s.LiveDurationSeconds != null
                     && s.StartedAt >= dayStartUtc
                     && s.StartedAt < dayEndUtc,
                cancellationToken);
    }

    public static bool IsLiveSessionExpired(PracticeSession session, int maxDurationSeconds, DateTime utcNow)
    {
        if (!string.Equals(session.PracticeMode, PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase) ||
            !string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var normalizedUtcNow = NormalizeUtc(utcNow);
        var startedAtUtc = NormalizeUtc(session.StartedAt);
        var expirySeconds = Math.Clamp(maxDurationSeconds, 60, 600) + LiveReapGraceSeconds;
        return (normalizedUtcNow - startedAtUtc).TotalSeconds > expirySeconds;
    }

    public static bool TryReapSingleLiveSession(PracticeSession session, int maxDurationSeconds, DateTime utcNow)
    {
        var normalizedUtcNow = NormalizeUtc(utcNow);
        if (!IsLiveSessionExpired(session, maxDurationSeconds, normalizedUtcNow))
        {
            return false;
        }

        var clampedDuration = Math.Clamp(maxDurationSeconds, 60, 600);
        session.Status = "timed_out";
        session.CompletedAt = normalizedUtcNow;
        session.LastActivityAt = normalizedUtcNow;
        session.LiveTerminationReason = TerminationTimeLimitReached;
        session.LiveDurationSeconds ??= clampedDuration;
        return true;
    }

    private static DateTime NormalizeUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };

    public static Task<int> AutoReapExpiredLiveSessionsAsync(
        IApplicationDbContext context,
        Guid studentId,
        int maxDurationSeconds,
        DateTime utcNow,
        CancellationToken cancellationToken,
        bool saveChanges = true) =>
        context.ReapExpiredLiveSessionsAtomicAsync(studentId, maxDurationSeconds, utcNow, cancellationToken);

    public static bool IsEnglishCourse(Course course) =>
        SpeechCourseLanguage.UsesEnglishStt(course.AcademicProgram?.Code, course.Code)
        || FollowUpPromptBuilder.IsEnglishCourse(course.Code);

    public static Result<(string Persona, bool IsEnglishCourse)> ResolvePersona(Course course, string? requestedPersona)
    {
        var isEnglish = IsEnglishCourse(course);
        var normalizedRequested = string.IsNullOrWhiteSpace(requestedPersona)
            ? null
            : requestedPersona.Trim().ToLowerInvariant();

        if (normalizedRequested is not null && !AllowedPersonas.Contains(normalizedRequested))
        {
            return Result<(string, bool)>.Failure(
                "VALIDATION: Vai diễn giám khảo (persona) không hợp lệ. Chỉ chấp nhận: se_tech_lead, se_client, ent_examiner.");
        }

        if (isEnglish)
        {
            if (normalizedRequested is not null && !string.Equals(normalizedRequested, PersonaEntExaminer, StringComparison.Ordinal))
            {
                return Result<(string, bool)>.Failure(
                    "VALIDATION: Môn Tiếng Anh chỉ hỗ trợ vai diễn Giám khảo Speaking (ent_examiner).");
            }

            return Result<(string, bool)>.Success((PersonaEntExaminer, true));
        }

        if (string.Equals(normalizedRequested, PersonaEntExaminer, StringComparison.Ordinal))
        {
            return Result<(string, bool)>.Failure(
                "VALIDATION: Vai diễn ent_examiner chỉ áp dụng cho môn Tiếng Anh (ENT/ENG).");
        }

        if (normalizedRequested is not null)
        {
            return Result<(string, bool)>.Success((normalizedRequested, false));
        }

        var defaultSePersona = !string.IsNullOrWhiteSpace(course.Code)
            && course.Code.Trim().StartsWith("SWR", StringComparison.OrdinalIgnoreCase)
            ? PersonaSeClient
            : PersonaSeTechLead;

        return Result<(string, bool)>.Success((defaultSePersona, false));
    }

    private static bool ReadBool(
        IReadOnlyDictionary<string, string> configs,
        string canonicalKey,
        string aliasKey,
        bool defaultValue)
    {
        if (TryGetConfig(configs, canonicalKey, aliasKey, out var raw) && bool.TryParse(raw, out var parsed))
        {
            return parsed;
        }

        return defaultValue;
    }

    private static int ReadInt(
        IReadOnlyDictionary<string, string> configs,
        string canonicalKey,
        string aliasKey,
        int defaultValue,
        int min,
        int max)
    {
        if (TryGetConfig(configs, canonicalKey, aliasKey, out var raw) &&
            int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            return Math.Clamp(parsed, min, max);
        }

        return Math.Clamp(defaultValue, min, max);
    }

    private static bool TryGetConfig(
        IReadOnlyDictionary<string, string> configs,
        string canonicalKey,
        string aliasKey,
        out string value)
    {
        if (configs.TryGetValue(canonicalKey, out var canonical) && !string.IsNullOrWhiteSpace(canonical))
        {
            value = canonical.Trim();
            return true;
        }

        if (configs.TryGetValue(aliasKey, out var alias) && !string.IsNullOrWhiteSpace(alias))
        {
            value = alias.Trim();
            return true;
        }

        value = string.Empty;
        return false;
    }
}
