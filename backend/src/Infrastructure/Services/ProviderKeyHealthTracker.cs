using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading;

namespace OralExamination.Infrastructure.Services;

public sealed partial class ProviderKeyHealthTracker
{
    private readonly record struct ProviderKeyId(string Provider, string Key);
    private readonly record struct ProviderModelId(string Provider, string Model);
    private readonly record struct ProviderKeyModelId(string Provider, string Key, string Model);

    private sealed class RoundRobinCounterBox
    {
        public long Value;
    }

    private readonly TimeProvider _timeProvider;
    private readonly ConcurrentDictionary<ProviderKeyId, byte> _deadKeys = new();
    private readonly ConcurrentDictionary<ProviderKeyModelId, DateTimeOffset> _cooldowns = new();
    private readonly ConcurrentDictionary<ProviderModelId, RoundRobinCounterBox> _roundRobinCounters = new();

    [GeneratedRegex(@"(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,})", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 1000)]
    private static partial Regex ApiKeySecretRegex();

    public ProviderKeyHealthTracker(TimeProvider? timeProvider = null)
    {
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public static string RedactApiKeys(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        return ApiKeySecretRegex().Replace(text, "[REDACTED_KEY]");
    }

    public static bool IsPlaceholderKey(string? key)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            return true;
        }

        var trimmed = key.Trim();
        if (trimmed.Length < 8)
        {
            return true;
        }

        if ((trimmed.StartsWith('<') && trimmed.EndsWith('>'))
            || (trimmed.StartsWith("${", StringComparison.Ordinal) && trimmed.EndsWith('}')))
        {
            return true;
        }

        return trimmed.Contains("placeholder", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("YourActual", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("YOUR_GEMINI", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("YOUR_OPENAI", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("YOUR_API_KEY", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("changeme", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("replace_me", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("replace-me", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("sk-placeholder", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("sk-your-", StringComparison.OrdinalIgnoreCase);
    }

    public void MarkDead(string provider, string key)
    {
        if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(key))
        {
            return;
        }

        _deadKeys.TryAdd(new ProviderKeyId(NormalizeProvider(provider), key.Trim()), 0);
    }

    public bool IsDead(string provider, string key)
    {
        if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(key))
        {
            return true;
        }

        return _deadKeys.ContainsKey(new ProviderKeyId(NormalizeProvider(provider), key.Trim()));
    }

    public void MarkCooldown(string provider, string key, string model, TimeSpan duration)
    {
        if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(key) || duration <= TimeSpan.Zero)
        {
            return;
        }

        var untilUtc = _timeProvider.GetUtcNow().Add(duration);
        var id = new ProviderKeyModelId(NormalizeProvider(provider), key.Trim(), NormalizeModel(model));
        _cooldowns.AddOrUpdate(
            id,
            untilUtc,
            (_, existing) => untilUtc > existing ? untilUtc : existing);
    }

    public bool IsInCooldown(string provider, string key, string? model)
    {
        if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(key))
        {
            return false;
        }

        var id = new ProviderKeyModelId(NormalizeProvider(provider), key.Trim(), NormalizeModel(model));
        if (!_cooldowns.TryGetValue(id, out var untilUtc))
        {
            return false;
        }

        if (_timeProvider.GetUtcNow() < untilUtc)
        {
            return true;
        }

        _cooldowns.TryRemove(new KeyValuePair<ProviderKeyModelId, DateTimeOffset>(id, untilUtc));
        return false;
    }

    public IReadOnlyList<string> GetRoundRobinOrder(
        string provider,
        IReadOnlyList<string>? candidateKeys,
        string? model = null)
    {
        if (string.IsNullOrWhiteSpace(provider) || candidateKeys is null || candidateKeys.Count == 0)
        {
            return Array.Empty<string>();
        }

        var normalizedProvider = NormalizeProvider(provider);
        var normalizedModel = NormalizeModel(model);
        var eligible = new List<string>(candidateKeys.Count);
        var seen = new HashSet<string>(StringComparer.Ordinal);

        foreach (var rawKey in candidateKeys)
        {
            if (IsPlaceholderKey(rawKey))
            {
                continue;
            }

            var key = rawKey.Trim();
            if (!seen.Add(key))
            {
                continue;
            }

            if (_deadKeys.ContainsKey(new ProviderKeyId(normalizedProvider, key)))
            {
                continue;
            }

            if (IsInCooldownInternal(normalizedProvider, key, normalizedModel))
            {
                continue;
            }

            eligible.Add(key);
        }

        if (eligible.Count <= 1)
        {
            return eligible;
        }

        var counterBox = _roundRobinCounters.GetOrAdd(
            new ProviderModelId(normalizedProvider, normalizedModel),
            static _ => new RoundRobinCounterBox());
        var start = (int)((ulong)(Interlocked.Increment(ref counterBox.Value) - 1) % (ulong)eligible.Count);
        if (start == 0)
        {
            return eligible;
        }

        var rotated = new List<string>(eligible.Count);
        for (var i = 0; i < eligible.Count; i++)
        {
            rotated.Add(eligible[(start + i) % eligible.Count]);
        }

        return rotated;
    }

    private bool IsInCooldownInternal(string normalizedProvider, string key, string normalizedModel)
    {
        var id = new ProviderKeyModelId(normalizedProvider, key, normalizedModel);
        if (!_cooldowns.TryGetValue(id, out var untilUtc))
        {
            return false;
        }

        if (_timeProvider.GetUtcNow() < untilUtc)
        {
            return true;
        }

        _cooldowns.TryRemove(new KeyValuePair<ProviderKeyModelId, DateTimeOffset>(id, untilUtc));
        return false;
    }

    private static string NormalizeProvider(string provider) => provider.Trim().ToLowerInvariant();

    private static string NormalizeModel(string? model) =>
        string.IsNullOrWhiteSpace(model) ? string.Empty : model.Trim().ToLowerInvariant();
}
