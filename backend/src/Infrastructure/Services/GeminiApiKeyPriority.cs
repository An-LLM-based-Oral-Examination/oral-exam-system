using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Microsoft.Extensions.Configuration;

namespace OralExamination.Infrastructure.Services;

internal sealed record GeminiKeyPool(
    IReadOnlyList<string> PrimaryKeys,
    string? FallbackKey,
    IReadOnlyList<string> AllKeys,
    IReadOnlyList<string> UnrotatedPrimaryKeys);

/// <summary>
/// Rotates the primary Gemini keys while keeping the explicitly configured fallback last.
/// </summary>
internal static class GeminiApiKeyPriority
{
    private static int _roundRobinCounter;

    public static IReadOnlyList<string> GetCandidates(IConfiguration configuration) =>
        GetKeyPool(configuration).AllKeys;

    public static GeminiKeyPool GetKeyPool(IConfiguration configuration)
    {
        var primary = FirstNonWhiteSpace(
            configuration["Gemini:ApiKey"],
            configuration["Gemini__ApiKey"],
            Environment.GetEnvironmentVariable("GEMINI_API_KEY"));
        var poolTokens = ReadPoolTokens(configuration, "Gemini:ApiKeys", "Gemini__ApiKeys", "GEMINI_API_KEYS");
        var fallback = FirstNonWhiteSpace(
            configuration["Gemini:FallbackApiKey"],
            configuration["Gemini__FallbackApiKey"],
            Environment.GetEnvironmentVariable("GEMINI_FALLBACK_API_KEY"));

        var primaryKeys = new[] { primary }
            .Concat(poolTokens)
            .Where(IsUsable)
            .Select(key => key!.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        var rotatedPrimary = new List<string>(primaryKeys.Length);
        if (primaryKeys.Length > 0)
        {
            var start = (int)(unchecked((uint)Interlocked.Increment(ref _roundRobinCounter)) % (uint)primaryKeys.Length);
            for (var index = 0; index < primaryKeys.Length; index++)
            {
                rotatedPrimary.Add(primaryKeys[(start + index) % primaryKeys.Length]);
            }
        }

        string? usableFallback = null;
        if (IsUsable(fallback))
        {
            var trimmedFallback = fallback!.Trim();
            if (!rotatedPrimary.Contains(trimmedFallback, StringComparer.Ordinal))
            {
                usableFallback = trimmedFallback;
            }
        }

        var allKeys = new List<string>(rotatedPrimary.Count + (usableFallback is not null ? 1 : 0));
        allKeys.AddRange(rotatedPrimary);
        if (usableFallback is not null)
        {
            allKeys.Add(usableFallback);
        }

        return new GeminiKeyPool(rotatedPrimary, usableFallback, allKeys, primaryKeys);
    }

    private static IEnumerable<string> ReadPoolTokens(
        IConfiguration configuration,
        string colonKey,
        string underscoreKey,
        string envVarName)
    {
        var tokens = new List<string>();

        void AddDelimited(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                return;
            }

            tokens.AddRange(raw.Split(
                [',', ';', '\n', '\r'],
                StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        }

        void ReadSection(string key)
        {
            var section = configuration.GetSection(key);
            foreach (var child in section.GetChildren())
            {
                AddDelimited(child.Value);
            }

            AddDelimited(section.Value);
        }

        ReadSection(colonKey);
        ReadSection(underscoreKey);
        AddDelimited(Environment.GetEnvironmentVariable(envVarName));

        return tokens;
    }

    private static string? FirstNonWhiteSpace(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                return candidate;
            }
        }

        return null;
    }

    internal static bool IsUsable(string? key) => !ProviderKeyHealthTracker.IsPlaceholderKey(key);
}
