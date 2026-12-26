using System;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Anti-cheat details are supplied by clients and must not expose credential-like text
/// in persisted logs, API responses, or realtime notifications.
/// </summary>
public static class AntiCheatDetailRedactor
{
    private static readonly string[] SensitiveMarkers =
    {
        "password", "passwd", "pwd=", "pwd:", "secret", "token",
        "authorization", "bearer", "api_key", "api-key", "apikey"
    };

    public const string RedactedValue = "[REDACTED_SENSITIVE_DETAILS]";

    public static string? Redact(string? details)
    {
        if (string.IsNullOrEmpty(details))
        {
            return details;
        }

        foreach (var marker in SensitiveMarkers)
        {
            if (details.Contains(marker, StringComparison.OrdinalIgnoreCase))
            {
                return RedactedValue;
            }
        }

        return details;
    }
}
