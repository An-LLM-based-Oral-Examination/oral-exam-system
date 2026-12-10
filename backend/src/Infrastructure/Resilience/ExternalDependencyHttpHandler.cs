using System.Net;
using OralExamination.Infrastructure.Services;

namespace OralExamination.Infrastructure.Resilience;

/// <summary>Replays buffered provider requests, never a disposed or already-sent HttpRequestMessage.</summary>
public sealed class ExternalDependencyHttpHandler(
    ExternalDependencyResilience resilience,
    ExternalDependency dependency) : DelegatingHandler
{
    public static readonly HttpRequestOptionsKey<ExternalDependency> DependencyOptionKey =
        new("OralExamination.ExternalDependency");

    public static readonly HttpRequestOptionsKey<bool> BypassRetryOptionKey =
        new("OralExamination.BypassRetry");

    public static ExternalDependency ResolveDependency(ExternalDependency defaultDependency, Uri? requestUri)
    {
        var host = requestUri?.Host;
        if (string.IsNullOrWhiteSpace(host))
        {
            return defaultDependency;
        }

        if (string.Equals(host, "translate.googleapis.com", StringComparison.OrdinalIgnoreCase))
        {
            return ExternalDependency.GoogleTts;
        }

        var path = requestUri?.AbsolutePath ?? string.Empty;
        if (defaultDependency is ExternalDependency.GoogleTts or ExternalDependency.GeminiTts
            || path.Contains("-tts:", StringComparison.OrdinalIgnoreCase)
            || path.Contains("-tts/", StringComparison.OrdinalIgnoreCase))
        {
            return ExternalDependency.GeminiTts;
        }

        if (defaultDependency == ExternalDependency.GeminiStt)
        {
            return ExternalDependency.GeminiStt;
        }

        if (defaultDependency == ExternalDependency.GeminiLive
            || path.Contains("/auth_tokens", StringComparison.OrdinalIgnoreCase))
        {
            return ExternalDependency.GeminiLive;
        }

        if (string.Equals(host, "generativelanguage.googleapis.com", StringComparison.OrdinalIgnoreCase))
        {
            return ExternalDependency.Gemini;
        }

        if (defaultDependency != ExternalDependency.Whisper &&
            string.Equals(host, "api.cloudflare.com", StringComparison.OrdinalIgnoreCase))
        {
            return ExternalDependency.CloudflareAi;
        }

        return defaultDependency;
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? null : await request.Content.ReadAsByteArrayAsync(cancellationToken);
        // Route strictly by explicit request option or target host/service so Google Translate TTS, Gemini Preview TTS (including custom proxy hosts), or Cloudflare Llama failures never trip the primary Gemini grading circuit.
        var selected = request.Options.TryGetValue(DependencyOptionKey, out var explicitDependency)
            ? explicitDependency
            : ResolveDependency(dependency, request.RequestUri);
        var bypassRetry = request.Options.TryGetValue(BypassRetryOptionKey, out var shouldBypass) && shouldBypass;
        return await resilience.ExecuteAsync(selected, async ct =>
        {
            using var replay = new HttpRequestMessage(request.Method, request.RequestUri)
            {
                Version = request.Version,
                VersionPolicy = request.VersionPolicy
            };
            foreach (var header in request.Headers) replay.Headers.TryAddWithoutValidation(header.Key, header.Value);
            if (body is not null)
            {
                replay.Content = new ByteArrayContent(body);
                foreach (var header in request.Content!.Headers)
                    replay.Content.Headers.TryAddWithoutValidation(header.Key, header.Value);
            }
            var response = await base.SendAsync(replay, ct);
            resilience.RecordHttpResponse(selected, response.StatusCode);
            try
            {
                if (selected == ExternalDependency.OpenAi && response.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    var bodyBytes = await response.Content.ReadAsByteArrayAsync(ct);
                    var bodyText = System.Text.Encoding.UTF8.GetString(bodyBytes);
                    if (bodyText.Contains("insufficient_quota", StringComparison.OrdinalIgnoreCase)
                        || bodyText.Contains("billing_hard_limit_reached", StringComparison.OrdinalIgnoreCase))
                    {
                        return response;
                    }

                    var redactedBody = ProviderKeyHealthTracker.RedactApiKeys(bodyText);
                    var snippet = redactedBody.Length > 300 ? redactedBody[..300] : redactedBody;
                    throw new HttpRequestException(
                        $"Dependency {selected} returned HTTP {(int)response.StatusCode}: {snippet}",
                        null,
                        response.StatusCode);
                }

                if (ExternalDependencyResilience.IsTransientStatus(response.StatusCode))
                    throw new HttpRequestException($"Dependency {selected} returned HTTP {(int)response.StatusCode}.", null, response.StatusCode);
                // Include the response body in the timeout budget, not only connection/response headers.
                await response.Content.ReadAsByteArrayAsync(ct);
                return response;
            }
            catch
            {
                response.Dispose();
                throw;
            }
        }, cancellationToken, retry: !bypassRetry);
    }
}
