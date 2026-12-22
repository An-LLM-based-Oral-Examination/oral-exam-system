using System;
using System.Collections.Generic;
using Microsoft.Extensions.Configuration;

namespace OralExamination.Infrastructure.Services;

public sealed class DualModelGradingOptions
{
    public static readonly string[] DefaultGeminiFallbackModels =
    [
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite",
        "gemini-flash-lite-latest"
    ];

    public bool Enabled { get; set; } = false;
    public bool EnableFeedbackSynthesizer { get; set; } = true;
    public string GeminiPrimaryModel { get; set; } = "gemini-3.8-flash";
    public string GeminiThinkingLevel { get; set; } = "medium";
    public int GeminiMaxOutputTokens { get; set; } = 6144;
    public string[] GeminiFallbackModels { get; set; } = [];
    public string SynthesizerGeminiModel { get; set; } = "gemini-3.5-flash-lite";
    public string SynthesizerOpenAiModel { get; set; } = "gpt-4.1-mini";
    public string? FeedbackModel { get; set; }
    public bool PreferOpenAiSynthesizer { get; set; } = false;
    public int SynthesizerTimeoutSeconds { get; set; } = 15;
    public int AttemptTimeoutSeconds { get; set; } = 35;
    public int TotalTimeoutSeconds { get; set; } = 75;
    public decimal RandomQaSampleRate { get; set; } = 0.05m;

    public string GetNormalizedGeminiThinkingLevel() => NormalizeThinkingLevel(GeminiThinkingLevel);

    public int GetClampedGeminiMaxOutputTokens() => Math.Clamp(GeminiMaxOutputTokens, 512, 65536);

    internal static string NormalizeThinkingLevel(string? level)
    {
        if (string.IsNullOrWhiteSpace(level))
        {
            return "medium";
        }

        return level.Trim().ToLowerInvariant() switch
        {
            "minimal" => "minimal",
            "low" => "low",
            "medium" => "medium",
            "high" => "high",
            _ => "medium"
        };
    }

    public decimal GetClampedRandomQaSampleRate() => Math.Clamp(RandomQaSampleRate, 0.0m, 1.0m);

    public int GetClampedSynthesizerTimeoutSeconds() => Math.Clamp(SynthesizerTimeoutSeconds, 1, 60);

    public int GetClampedAttemptTimeoutSeconds() => Math.Clamp(AttemptTimeoutSeconds, 5, 120);

    public int GetClampedTotalTimeoutSeconds() => Math.Clamp(TotalTimeoutSeconds, 10, 300);

    public IReadOnlyList<string> GetGeminiModelCandidates() => GetGeminiModelCandidates(configuration: null);

    public IReadOnlyList<string> GetGeminiModelCandidates(IConfiguration? configuration)
    {
        var candidates = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void AddModel(string? model)
        {
            if (string.IsNullOrWhiteSpace(model))
            {
                return;
            }

            foreach (var part in model.Split([',', ';', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!string.IsNullOrWhiteSpace(part) && seen.Add(part))
                {
                    candidates.Add(part);
                }
            }
        }

        var isPrimaryDefault = string.IsNullOrWhiteSpace(GeminiPrimaryModel)
            || string.Equals(GeminiPrimaryModel.Trim(), "gemini-3.8-flash", StringComparison.OrdinalIgnoreCase);
        var envModelOverride = configuration is null
            ? null
            : configuration["AiGrading:DualModel:GeminiModel"] ?? configuration["AiGrading__DualModel__GeminiModel"];

        var primary = isPrimaryDefault && !string.IsNullOrWhiteSpace(envModelOverride)
            ? envModelOverride.Trim()
            : (string.IsNullOrWhiteSpace(GeminiPrimaryModel) ? "gemini-3.8-flash" : GeminiPrimaryModel.Trim());
        AddModel(primary);

        var hasFallbacks = false;
        if (configuration is not null)
        {
            var section = configuration.GetSection("AiGrading:DualModel:GeminiFallbackModels");
            if (!string.IsNullOrWhiteSpace(section.Value))
            {
                hasFallbacks = true;
                AddModel(section.Value);
            }
            else
            {
                foreach (var child in section.GetChildren())
                {
                    if (!string.IsNullOrWhiteSpace(child.Value))
                    {
                        hasFallbacks = true;
                        AddModel(child.Value);
                    }
                }
            }
        }

        if (!hasFallbacks && GeminiFallbackModels is { Length: > 0 })
        {
            foreach (var fallback in GeminiFallbackModels)
            {
                if (!string.IsNullOrWhiteSpace(fallback))
                {
                    hasFallbacks = true;
                    AddModel(fallback);
                }
            }
        }

        if (!hasFallbacks)
        {
            foreach (var fallback in DefaultGeminiFallbackModels)
            {
                AddModel(fallback);
            }
        }

        return candidates;
    }
}
