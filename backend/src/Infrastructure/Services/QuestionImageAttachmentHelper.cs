using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Infrastructure.Services;

public sealed record ResolvedQuestionImage(
    string? DataUri,
    string? ExternalHttpsUrl,
    string? MimeType,
    string? Base64Data)
{
    public string? OpenAiImageUrl => DataUri ?? ExternalHttpsUrl;
}

public static class QuestionImageAttachmentHelper
{
    public const int MaxImageBytes = 5 * 1024 * 1024;

    private static readonly HashSet<string> AllowedImageMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/webp",
        "image/gif"
    };

    public static async Task<ResolvedQuestionImage?> ResolveForOpenAiAsync(
        AiGradingRequest request,
        ILogger? logger = null,
        Func<string, CancellationToken, Task<IPAddress[]>>? dnsResolver = null,
        IReadOnlyList<string>? localUploadRoots = null,
        CancellationToken cancellationToken = default)
    {
        if (request is null)
        {
            return null;
        }

        var inline = await ResolveInlineImageAsync(request, logger, localUploadRoots, cancellationToken);
        if (inline.HasValue)
        {
            var dataUri = $"data:{inline.Value.MimeType};base64,{inline.Value.Base64Data}";
            return new ResolvedQuestionImage(dataUri, null, inline.Value.MimeType, inline.Value.Base64Data);
        }

        if (string.IsNullOrWhiteSpace(request.QuestionImageUrl))
        {
            return null;
        }

        var trimmedUrl = request.QuestionImageUrl.Trim();
        if (trimmedUrl.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)
            || IsLocalQuestionUploadPath(trimmedUrl))
        {
            return null;
        }

        var safeHttps = await IsSafeExternalHttpsUrlAsync(trimmedUrl, logger, dnsResolver, cancellationToken);
        if (!safeHttps)
        {
            return null;
        }

        return new ResolvedQuestionImage(null, trimmedUrl, null, null);
    }

    public static async Task<(string MimeType, string Base64Data)?> ResolveInlineImageAsync(
        AiGradingRequest request,
        ILogger? logger = null,
        IReadOnlyList<string>? localUploadRoots = null,
        CancellationToken cancellationToken = default)
    {
        if (request is null)
        {
            return null;
        }

        try
        {
            if (!string.IsNullOrWhiteSpace(request.QuestionImageBase64))
            {
                var parsedBase64 = TryExtractAndValidateBase64Payload(request.QuestionImageBase64, request.QuestionImageMimeType);
                if (parsedBase64.HasValue)
                {
                    return parsedBase64;
                }
            }

            if (string.IsNullOrWhiteSpace(request.QuestionImageUrl))
            {
                return null;
            }

            var trimmedUrl = request.QuestionImageUrl.Trim();
            if (trimmedUrl.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase))
            {
                return TryExtractAndValidateBase64Payload(trimmedUrl, request.QuestionImageMimeType);
            }

            if (!IsLocalQuestionUploadPath(trimmedUrl))
            {
                return null;
            }

            var relativeUnderQuestions = trimmedUrl.TrimStart('/');
            relativeUnderQuestions = relativeUnderQuestions["uploads/questions/".Length..]
                .TrimStart('/', '\\')
                .Replace('/', Path.DirectorySeparatorChar)
                .Replace('\\', Path.DirectorySeparatorChar);

            if (string.IsNullOrWhiteSpace(relativeUnderQuestions))
            {
                return null;
            }

            var candidateRoots = localUploadRoots ?? GetDefaultUploadRoots();
            string? resolvedFullPath = null;
            var pathComparison = OperatingSystem.IsWindows()
                ? StringComparison.OrdinalIgnoreCase
                : StringComparison.Ordinal;

            foreach (var root in candidateRoots)
            {
                if (string.IsNullOrWhiteSpace(root))
                {
                    continue;
                }

                try
                {
                    var fullRoot = Path.GetFullPath(root);
                    var normalizedRoot = fullRoot.EndsWith(Path.DirectorySeparatorChar)
                        ? fullRoot
                        : fullRoot + Path.DirectorySeparatorChar;
                    var candidatePath = Path.GetFullPath(Path.Combine(fullRoot, relativeUnderQuestions));

                    if (candidatePath.StartsWith(normalizedRoot, pathComparison) && File.Exists(candidatePath))
                    {
                        resolvedFullPath = candidatePath;
                        break;
                    }
                }
                catch (Exception ex)
                {
                    logger?.LogDebug(ex, "Skipping inaccessible question image candidate root {Root}.", root);
                }
            }

            if (resolvedFullPath is null)
            {
                return null;
            }

            var fileInfo = new FileInfo(resolvedFullPath);
            if (fileInfo.Length <= 0 || fileInfo.Length > MaxImageBytes)
            {
                return null;
            }

            var ext = Path.GetExtension(resolvedFullPath).ToLowerInvariant();
            var mimeType = ext switch
            {
                ".jpg" or ".jpeg" => "image/jpeg",
                ".webp" => "image/webp",
                ".gif" => "image/gif",
                ".png" => "image/png",
                _ => string.Empty
            };

            if (string.IsNullOrEmpty(mimeType))
            {
                return null;
            }

            var bytes = await File.ReadAllBytesAsync(resolvedFullPath, cancellationToken);
            if (bytes.Length == 0 || bytes.Length > MaxImageBytes)
            {
                return null;
            }

            return (mimeType, Convert.ToBase64String(bytes));
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Failed to resolve inline image payload for question grading.");
            return null;
        }
    }

    public static async Task<bool> IsSafeExternalHttpsUrlAsync(
        string? url,
        ILogger? logger = null,
        Func<string, CancellationToken, Task<IPAddress[]>>? dnsResolver = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return false;
        }

        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri))
        {
            logger?.LogWarning("Rejected malformed question image URL.");
            return false;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            logger?.LogWarning("Rejected non-HTTPS question image URL scheme {Scheme}.", uri.Scheme);
            return false;
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            logger?.LogWarning("Rejected question image URL containing userinfo.");
            return false;
        }

        var host = (string.IsNullOrWhiteSpace(uri.IdnHost) ? uri.Host : uri.IdnHost)
            .Trim()
            .Trim('[', ']')
            .TrimEnd('.');

        if (string.IsNullOrWhiteSpace(host) || IsBlockedHostname(host))
        {
            logger?.LogWarning("Rejected blocked question image host {Host}.", host);
            return false;
        }

        if (IPAddress.TryParse(host, out var literalIp))
        {
            if (!IsPublicIpAddress(literalIp))
            {
                logger?.LogWarning("Rejected non-public literal IP {IpAddress} in question image URL.", literalIp);
                return false;
            }

            return true;
        }

        try
        {
            var resolver = dnsResolver ?? ((h, ct) => Dns.GetHostAddressesAsync(h, ct));
            var addresses = await resolver(host, cancellationToken);
            if (addresses is null || addresses.Length == 0)
            {
                logger?.LogWarning("Rejected question image URL because DNS returned no addresses for {Host}.", host);
                return false;
            }

            foreach (var ip in addresses)
            {
                if (!IsPublicIpAddress(ip))
                {
                    logger?.LogWarning("Rejected question image URL resolving to non-public IP {IpAddress} for host {Host}.", ip, host);
                    return false;
                }
            }

            return true;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Rejected question image URL due to DNS resolution failure for {Host}.", host);
            return false;
        }
    }

    public static bool IsPublicIpAddress(IPAddress? address)
    {
        if (address is null)
        {
            return false;
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }
        else if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var bytes = address.GetAddressBytes();
            var isIpv4Compatible = true;
            for (var i = 0; i < 12; i++)
            {
                if (bytes[i] != 0)
                {
                    isIpv4Compatible = false;
                    break;
                }
            }

            if (isIpv4Compatible)
            {
                var ipv4 = new IPAddress(bytes.AsSpan(12, 4));
                if (ipv4.Equals(IPAddress.Any))
                {
                    return false;
                }

                // ::1 (IPv6 loopback) has bytes[15] == 1; all other ::/96 addresses must also be checked as IPv4.
                if (bytes[15] == 1 && bytes[12] == 0 && bytes[13] == 0 && bytes[14] == 0)
                {
                    return false;
                }

                address = ipv4;
            }
            else if (bytes[0] == 0x00 && bytes[1] == 0x64 && bytes[2] == 0xff && bytes[3] == 0x9b
                && bytes[4] == 0x00 && bytes[5] == 0x00 && bytes[6] == 0x00 && bytes[7] == 0x00
                && bytes[8] == 0x00 && bytes[9] == 0x00 && bytes[10] == 0x00 && bytes[11] == 0x00)
            {
                // NAT64 well-known prefix 64:ff9b::/96
                address = new IPAddress(bytes.AsSpan(12, 4));
            }
        }

        if (IPAddress.IsLoopback(address))
        {
            return false;
        }

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = address.GetAddressBytes();
            if (b[0] == 0) return false;                                     // 0.0.0.0/8
            if (b[0] == 10) return false;                                    // 10.0.0.0/8 (RFC 1918)
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return false;      // 100.64.0.0/10 (CGNAT)
            if (b[0] == 127) return false;                                   // 127.0.0.0/8 (Loopback)
            if (b[0] == 169 && b[1] == 254) return false;                    // 169.254.0.0/16 (Link-local / Cloud metadata)
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return false;       // 172.16.0.0/12 (RFC 1918)
            if (b[0] == 192 && b[1] == 0 && b[2] == 0) return false;         // 192.0.0.0/24
            if (b[0] == 192 && b[1] == 0 && b[2] == 2) return false;         // 192.0.2.0/24 (TEST-NET-1)
            if (b[0] == 192 && b[1] == 168) return false;                    // 192.168.0.0/16 (RFC 1918)
            if (b[0] == 198 && (b[1] == 18 || b[1] == 19)) return false;     // 198.18.0.0/15
            if (b[0] == 198 && b[1] == 51 && b[2] == 100) return false;      // 198.51.100.0/24 (TEST-NET-2)
            if (b[0] == 203 && b[1] == 0 && b[2] == 113) return false;       // 203.0.113.0/24 (TEST-NET-3)
            if (b[0] >= 224) return false;                                   // Multicast & Reserved (224.0.0.0/4+)
            return true;
        }

        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (address.Equals(IPAddress.IPv6Any)
                || address.Equals(IPAddress.IPv6None)
                || address.Equals(IPAddress.IPv6Loopback)
                || address.IsIPv6LinkLocal
                || address.IsIPv6SiteLocal
                || address.IsIPv6Multicast
                || address.IsIPv6UniqueLocal)
            {
                return false;
            }

            var b = address.GetAddressBytes();
            if ((b[0] & 0xfe) == 0xfc) return false;                         // fc00::/7 (ULA)
            if (b[0] == 0xfe && (b[1] & 0xc0) == 0x80) return false;         // fe80::/10 (Link-local)
            if (b[0] == 0xff) return false;                                  // ff00::/8 (Multicast)
            if (b[0] == 0x01 && b[1] == 0x00 && b[2] == 0x00 && b[3] == 0x00
                && b[4] == 0x00 && b[5] == 0x00 && b[6] == 0x00 && b[7] == 0x00)
            {
                return false;                                                // 100::/64 (Discard-only)
            }

            return true;
        }

        return false;
    }

    private static bool IsBlockedHostname(string host)
    {
        return string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".localdomain", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".home.arpa", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsLocalQuestionUploadPath(string path) =>
        path.StartsWith("/uploads/questions/", StringComparison.OrdinalIgnoreCase)
        || path.StartsWith("uploads/questions/", StringComparison.OrdinalIgnoreCase);

    private static (string MimeType, string Base64Data)? TryExtractAndValidateBase64Payload(string rawInput, string? fallbackMimeType)
    {
        var trimmed = rawInput.Trim();
        var mimeType = !string.IsNullOrWhiteSpace(fallbackMimeType) ? fallbackMimeType.Trim() : "image/png";
        var base64Data = trimmed;

        if (trimmed.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
        {
            var commaIndex = trimmed.IndexOf(',');
            if (commaIndex <= 5 || commaIndex >= trimmed.Length - 1)
            {
                return null;
            }

            var header = trimmed.Substring(5, commaIndex - 5);
            if (!header.Contains(";base64", StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }

            var semiIndex = header.IndexOf(';');
            if (semiIndex > 0)
            {
                var headerMime = header.Substring(0, semiIndex).Trim();
                if (!string.IsNullOrWhiteSpace(headerMime))
                {
                    mimeType = headerMime;
                }
            }

            base64Data = trimmed.Substring(commaIndex + 1).Trim();
        }

        if (!AllowedImageMimeTypes.Contains(mimeType))
        {
            return null;
        }

        if (string.Equals(mimeType, "image/jpg", StringComparison.OrdinalIgnoreCase))
        {
            mimeType = "image/jpeg";
        }

        if (string.IsNullOrWhiteSpace(base64Data))
        {
            return null;
        }

        try
        {
            var decoded = Convert.FromBase64String(base64Data);
            if (decoded.Length == 0 || decoded.Length > MaxImageBytes)
            {
                return null;
            }

            return (mimeType.ToLowerInvariant(), Convert.ToBase64String(decoded));
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static IReadOnlyList<string> GetDefaultUploadRoots() =>
    [
        Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "uploads", "questions"),
        Path.Combine(Directory.GetCurrentDirectory(), "src", "API", "wwwroot", "uploads", "questions"),
        Path.Combine(Directory.GetCurrentDirectory(), "backend", "src", "API", "wwwroot", "uploads", "questions"),
        Path.Combine(AppContext.BaseDirectory, "wwwroot", "uploads", "questions"),
        Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "src", "API", "wwwroot", "uploads", "questions"),
        Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "src", "API", "wwwroot", "uploads", "questions"),
        Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "src", "API", "wwwroot", "uploads", "questions")
    ];
}
