using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Services;

[Collection("ResilientTtsCooldown")]
public sealed class RoleplayProviderResilienceTests
{
    private sealed class Stub(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            return Task.FromResult(respond(request));
        }
    }

    private static HttpClient AudioClient() => new(new Stub(_ => new HttpResponseMessage(HttpStatusCode.OK)
    {
        Content = new ByteArrayContent([0x49, 0x44, 0x33, 1, 2])
    }));

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Dialogue_503_DefersRetryToTurnAndChoosesHealthyModel(bool handlerThrows)
    {
        var models = new List<string>();
        using var client = new HttpClient(new Stub(request =>
        {
            Assert.True(request.Options.TryGetValue(ExternalDependencyHttpHandler.BypassRetryOptionKey, out var bypass) && bypass);
            models.Add(request.RequestUri!.AbsolutePath);
            if (models.Count == 1)
            {
                if (handlerThrows) throw new HttpRequestException("Unavailable", null, HttpStatusCode.ServiceUnavailable);
                return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
            }
            const string text = """{"text":"How can I help?","speakSlowly":false}""";
            var content = new { parts = new[] { new { text } } };
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new
                {
                    candidates = new[] { new { content, finishReason = "STOP" } }
                }))
            };
        }));
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "test-key",
            ["Gemini:ApiUrl"] = "https://example.invalid/v1beta/models/test-primary:generateContent",
            ["Gemini:FastModel"] = "test-backup"
        }).Build();
        var service = new GeminiAiGradingService(client, config);
        var error = await Assert.ThrowsAsync<HttpRequestException>(() =>
            service.ReplyAsync("Shop", [], "Hi", CancellationToken.None));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, error.StatusCode);
        Assert.Single(models);
        var reply = await service.ReplyAsync("Shop", [], "Hi", CancellationToken.None);
        Assert.Equal("How can I help?", reply.Text);
        Assert.Equal(2, models.Count);
        Assert.Contains("test-primary", models[0]);
        Assert.Contains("test-backup", models[1]);
    }

    [Fact]
    public async Task Edge_Forbidden_DoesNotReopenWhenEarlierRequestSucceeds()
    {
        ResilientTextToSpeechService.ResetEdgeCooldown();
        var earlier = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        using var client = AudioClient();
        var service = new ResilientTextToSpeechService(client, new ConfigurationBuilder().Build(), null,
            (_, _, _, _) => ++calls == 1 ? earlier.Task
                : throw new HttpRequestException("Access denied", null, HttpStatusCode.Forbidden),
            enableCooldownForCustom: true);
        try
        {
            var first = service.SynthesizeSpeechAsync("Good morning.");
            var second = await service.SynthesizeSpeechAsync("Good afternoon.");
            Assert.True(second.UsedFallback);
            earlier.SetResult([1, 2, 3]);
            Assert.False((await first).UsedFallback);
            Assert.True(ResilientTextToSpeechService.EdgeCooldownUntilUtc > DateTimeOffset.UtcNow.AddMinutes(9));
            Assert.True((await service.SynthesizeSpeechAsync("Good evening.")).UsedFallback);
            Assert.Equal(2, calls);
        }
        finally
        {
            earlier.TrySetCanceled();
            ResilientTextToSpeechService.ResetEdgeCooldown();
        }
    }

    [Fact]
    public async Task Edge_OnlyOneProbeAfterCooldown_OtherRequestsUseFallbackImmediately()
    {
        ResilientTextToSpeechService.SetEdgeCooldown(TimeSpan.FromSeconds(-1));
        var probe = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        using var client = AudioClient();
        var service = new ResilientTextToSpeechService(client, new ConfigurationBuilder().Build(), null,
            (_, _, _, _) => ++calls == 1 ? probe.Task : Task.FromResult<byte[]>([4, 5, 6]),
            enableCooldownForCustom: true);
        try
        {
            var first = service.SynthesizeSpeechAsync("Welcome.");
            var second = await service.SynthesizeSpeechAsync("How can I help?");
            Assert.True(second.UsedFallback);
            Assert.Equal(1, calls);
            probe.SetResult([1, 2, 3]);
            Assert.False((await first).UsedFallback);
            Assert.False((await service.SynthesizeSpeechAsync("Goodbye.")).UsedFallback);
            Assert.Equal(2, calls);
        }
        finally
        {
            probe.TrySetCanceled();
            ResilientTextToSpeechService.ResetEdgeCooldown();
        }
    }
}
