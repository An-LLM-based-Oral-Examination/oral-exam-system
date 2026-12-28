using System.Text.Json;

namespace OralExamination.Infrastructure.Services;

internal static class GradingModelIdentity
{
    // Read only the provider envelope, never model-generated answer text or URL parameters.
    public static string Read(string json, string property, string? fallback)
    {
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.TryGetProperty(property, out var value)
            && value.ValueKind == JsonValueKind.String && Valid(value.GetString()))
            return value.GetString()!;
        return Valid(fallback) ? fallback! : "UNAVAILABLE";
    }

    private static bool Valid(string? name) => name is { Length: > 0 and <= 128 }
        && name.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_' or ':');
}
