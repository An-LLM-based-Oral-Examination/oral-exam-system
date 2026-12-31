using System.Text.Json;

namespace OralExamination.Infrastructure.Services;

public static class GradingModelIdentity
{
    // Read only the provider envelope, never model-generated answer text or URL parameters.
    public static string Read(string json, string property, string? fallback)
    {
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind == JsonValueKind.Object
                    && doc.RootElement.TryGetProperty(property, out var value)
                    && value.ValueKind == JsonValueKind.String
                    && Valid(value.GetString()))
                {
                    return value.GetString()!;
                }
            }
            catch (JsonException)
            {
                // Provider returned truncated or non-JSON error payload; fall back safely.
            }
        }

        return Valid(fallback) ? fallback! : "UNAVAILABLE";
    }

    private static bool Valid(string? name) => name is { Length: > 0 and <= 128 }
        && name.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_' or ':');
}
