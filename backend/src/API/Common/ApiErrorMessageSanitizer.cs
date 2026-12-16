using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace API.Common;

/// <summary>
/// Chuẩn hóa thông điệp lỗi trả về trong ProblemDetails.Detail:
/// tách và bảo toàn mã lỗi máy (UPPER_SNAKE_CASE) trước khi cắt sạch tiền tố nội bộ
/// để giao diện người dùng chỉ nhận câu tiếng Việt rõ ràng.
/// </summary>
public static partial class ApiErrorMessageSanitizer
{
    private static readonly HashSet<string> GenericTransportPrefixes = new(StringComparer.OrdinalIgnoreCase)
    {
        "FORBIDDEN",
        "CONFLICT",
        "NOT_FOUND",
        "BAD_REQUEST",
        "UNPROCESSABLE",
        "VALIDATION",
        "UNAUTHORIZED",
        "INVARIANT",
        "PAYLOAD_TOO_LARGE",
        "UNSUPPORTED_MEDIA_TYPE",
        "GONE",
        "SERVICE_UNAVAILABLE",
        "STORAGE_UNAVAILABLE",
        "UPGRADE_REQUIRED"
    };

    private static readonly string[] InternalStatusPrefixes =
    [
        "FORBIDDEN:",
        "LOCKED:",
        "CONFLICT:",
        "NOT_FOUND:",
        "BAD_REQUEST:",
        "UNPROCESSABLE:",
        "VALIDATION:",
        "UNAUTHORIZED:",
        "INVARIANT:",
        "PAYLOAD_TOO_LARGE:",
        "UNSUPPORTED_MEDIA_TYPE:",
        "QUOTA_EXCEEDED:",
        "SESSION_EXPIRED:",
        "SESSION_TIMEOUT_410:",
        "GONE:",
        "SERVICE_UNAVAILABLE:",
        "STORAGE_UNAVAILABLE:",
        "UPGRADE_REQUIRED:",
        "DEFERRED_GRADING:",
        "INVALID_PASSWORD:",
        "JOIN_DISABLED:",
        "ALREADY_ENROLLED:",
        "SKIPPED:"
    ];

    [GeneratedRegex(@"^([A-Z][A-Z0-9]*_[A-Z0-9_]+)(?:\s*[:\-–—]\s*|\s+)", RegexOptions.CultureInvariant)]
    private static partial Regex LeadingMachineCodeRegex();

    public static (string? ErrorCode, string CleanDetail) ExtractCodeAndCleanDetail(string? rawError)
    {
        if (string.IsNullOrWhiteSpace(rawError))
        {
            return (null, string.Empty);
        }

        var current = rawError.Trim();
        string? extractedCode = null;
        var changed = true;
        while (changed && current.Length > 0)
        {
            changed = false;
            foreach (var prefix in InternalStatusPrefixes)
            {
                if (current.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    var code = prefix.TrimEnd(':');
                    if (!GenericTransportPrefixes.Contains(code))
                    {
                        extractedCode = code;
                    }

                    var next = current[prefix.Length..].TrimStart(' ', ':', '—', '–', '-');
                    if (next.Length > 0)
                    {
                        current = next;
                        changed = true;
                    }
                    break;
                }
            }

            if (changed)
            {
                continue;
            }

            var machineMatch = LeadingMachineCodeRegex().Match(current);
            if (machineMatch.Success && machineMatch.Length < current.Length)
            {
                var candidate = machineMatch.Groups[1].Value;
                if (!GenericTransportPrefixes.Contains(candidate)
                    && machineMatch.Value.IndexOfAny([':', '-', '–', '—']) >= 0)
                {
                    extractedCode = candidate;
                }

                var next = current[machineMatch.Length..].TrimStart(' ', ':', '—', '–', '-');
                if (next.Length > 0)
                {
                    current = next;
                    changed = true;
                }
            }
        }

        return (extractedCode, current);
    }

    public static string CleanDetail(string? rawError) =>
        ExtractCodeAndCleanDetail(rawError).CleanDetail;
}
