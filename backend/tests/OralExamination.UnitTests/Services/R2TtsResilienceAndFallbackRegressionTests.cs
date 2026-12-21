using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using OralExamination.Application.Common.Models;
using OralExamination.Infrastructure.Resilience;
using OralExamination.Infrastructure.Services;
using Xunit;

namespace OralExamination.UnitTests.Services;

[Collection("ResilientTtsCooldown")]
public sealed class R2TtsResilienceAndFallbackRegressionTests
{
    private static IConfiguration BuildConfig(Dictionary<string, string?> values)
    {
        var settings = new Dictionary<string, string?>(values);
        if (!settings.ContainsKey("Gemini:ApiKey") && !settings.ContainsKey("Gemini__ApiKey"))
        {
            settings["Gemini:ApiKey"] = string.Empty;
        }
        if (!settings.ContainsKey("Gemini:FallbackApiKey") && !settings.ContainsKey("Gemini__FallbackApiKey"))
        {
            settings["Gemini:FallbackApiKey"] = string.Empty;
        }
        return new ConfigurationBuilder()
            .AddInMemoryCollection(settings)
            .Build();
    }

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, int, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
    {
        private int _calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => handler(request, Interlocked.Increment(ref _calls), cancellationToken);
    }

    [Fact]
    public async Task GeminiFallback_CatchesHttpRequestExceptionOnInteractions_AndFallsBackToGenerateContentParts1()
    {
        ResilientTextToSpeechService.ResetGeminiTtsCooldown();
        ResilientTextToSpeechService.ResetEdgeCooldown();

        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "gemini-key-1",
            ["Speech:OfficialTtsOnly"] = "true"
        });

        var requestedUrls = new List<string>();
        var mp3Bytes = new byte[] { 0x49, 0x44, 0x33, 0x04, 0x00, 0x01, 0x02 };
        var base64Mp3 = Convert.ToBase64String(mp3Bytes);

        var handler = new StubHttpMessageHandler((req, _, _) =>
        {
            var url = req.RequestUri!.ToString();
            requestedUrls.Add(url);

            if (url.Contains("/interactions", StringComparison.OrdinalIgnoreCase))
            {
                throw new HttpRequestException("Simulated network drop on gemini-3.8-flash-lite-tts", null, HttpStatusCode.InternalServerError);
            }

            var generateContentBody = $$"""
                {
                  "candidates": [
                    {
                      "content": {
                        "parts": [
                          { "text": "Audio output follows:" },
                          { "inlineData": { "mimeType": "audio/mpeg", "data": "{{base64Mp3}}" } }
                        ]
                      }
                    }
                  ]
                }
                """;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(generateContentBody, Encoding.UTF8, "application/json")
            });
        });

        var tts = new ResilientTextToSpeechService(new HttpClient(handler), config);
        var result = await tts.SynthesizeSpeechAsync("Explain clean architecture.", ResilientTextToSpeechService.DefaultEnglishFemaleVoice);

        requestedUrls.Should().HaveCount(2);
        requestedUrls[0].Should().Contain("/v1beta/interactions");
        requestedUrls[1].Should().Contain("gemini-2.5-flash-preview-tts:generateContent");
        result.Provider.Should().Be("GeminiAudioTts");
        result.ContentType.Should().Be("audio/mpeg");
        result.AudioBytes.Should().Equal(mp3Bytes);
    }

    [Fact]
    public async Task TriedGeminiPrimary_DoesNotBlockFinalGeminiFallback_WhenEdgeAndGoogleFail()
    {
        ResilientTextToSpeechService.ResetGeminiTtsCooldown();
        ResilientTextToSpeechService.ResetEdgeCooldown();

        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Gemini:ApiKey"] = "gemini-key-2"
        });

        var geminiAttempts = 0;
        var rawPcm = new byte[] { 0x10, 0x00, 0x20, 0x00, 0x30, 0x00, 0x40, 0x00 };
        var base64Pcm = Convert.ToBase64String(rawPcm);

        var handler = new StubHttpMessageHandler((req, _, _) =>
        {
            var url = req.RequestUri!.ToString();
            if (url.Contains("translate.googleapis.com", StringComparison.OrdinalIgnoreCase))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
            }

            geminiAttempts++;
            // Primary expressive attempt (calls 1..2 for gemini-3.8 + gemini-2.5) fails with 500 (no cooldown)
            if (geminiAttempts <= 2)
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError));
            }

            // Final Gemini fallback attempt after Edge & Google fail must still execute and succeed!
            var json = $"{{\"steps\":[{{\"type\":\"model_output\",\"content\":[{{\"type\":\"audio\",\"mime_type\":\"audio/L16;rate=24000\",\"data\":\"{base64Pcm}\"}}]}}]}}";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            });
        });

        var tts = new ResilientTextToSpeechService(
            new HttpClient(handler),
            config,
            logger: null,
            primaryEdgeSynthOverride: (_, _, _, _) => throw new HttpRequestException("Edge down"));

        var result = await tts.SynthesizeSpeechAsync(
            "Explain SOLID principles.",
            ResilientTextToSpeechService.DefaultEnglishFemaleVoice,
            1.0,
            stylePrompt: "ent_natural_stress",
            preferExpressive: true);

        geminiAttempts.Should().BeGreaterThanOrEqualTo(3);
        result.Provider.Should().Be("GeminiAudioTts");
        result.UsedFallback.Should().BeTrue();
        result.ContentType.Should().Be("audio/wav");
    }

    [Theory]
    [InlineData("audio/mpeg", "audio/mpeg")]
    [InlineData("audio/mp3", "audio/mpeg")]
    [InlineData("audio/ogg; codecs=opus", "audio/ogg")]
    public void NormalizeGeminiAudioOutput_PreservesCompressedNonPcmMimeWithoutFakeWavHeader(
        string inputMime,
        string expectedContentType)
    {
        var payload = new byte[] { 0x01, 0x02, 0x03, 0x04, 0x05 };

        var (bytes, contentType) = ResilientTextToSpeechService.NormalizeGeminiAudioOutput(payload, inputMime);

        contentType.Should().Be(expectedContentType);
        bytes.Should().Equal(payload);
        Encoding.ASCII.GetString(bytes, 0, 4).Should().NotBe("RIFF");
    }

    [Fact]
    public void EdgeWebSocketConstantsAndTimestampFormatting_HaveUpdatedClientVersionAndNoStrayZOnSsmlTimestamp()
    {
        var secMsGecVersion = (string?)typeof(ResilientTextToSpeechService)
            .GetField("EdgeSecMsGecVersion", BindingFlags.NonPublic | BindingFlags.Static)
            ?.GetValue(null);
        var edgeUserAgent = (string?)typeof(ResilientTextToSpeechService)
            .GetField("EdgeUserAgent", BindingFlags.NonPublic | BindingFlags.Static)
            ?.GetValue(null);

        secMsGecVersion.Should().NotBeNullOrWhiteSpace();
        secMsGecVersion.Should().StartWith("1-143.");
        edgeUserAgent.Should().NotBeNullOrWhiteSpace();
        edgeUserAgent.Should().Contain("Edg/143.");

        // Verify source formatting invariant on ssml vs speech.config X-Timestamp
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        string? servicePath = null;
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "src", "Infrastructure", "Services", "ResilientTextToSpeechService.cs");
            if (File.Exists(candidate))
            {
                servicePath = candidate;
                break;
            }
            dir = dir.Parent;
        }

        servicePath.Should().NotBeNull();
        var source = File.ReadAllText(servicePath!);
        source.Should().Contain("GMT+0000 (Coordinated Universal Time)");
        source.Should().Contain("$\"X-Timestamp:{timestamp}\\r\\n\"");
        source.Should().NotContain("X-Timestamp:{timestamp}Z");
    }

    [Theory]
    [InlineData("(Y1):   ")]
    [InlineData("**   **")]
    [InlineData("   ...   ")]
    public async Task SynthesizeSpeechAsync_EmptyOrMarkupOnlyText_ThrowsArgumentExceptionBeforeExternalCalls(string rawText)
    {
        var externalCalled = false;
        var handler = new StubHttpMessageHandler((_, _, _) =>
        {
            externalCalled = true;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });

        var tts = new ResilientTextToSpeechService(
            new HttpClient(handler),
            BuildConfig(new Dictionary<string, string?> { ["Gemini:ApiKey"] = "key" }),
            logger: null,
            primaryEdgeSynthOverride: (_, _, _, _) =>
            {
                externalCalled = true;
                return Task.FromResult(new byte[] { 1, 2, 3 });
            });

        var act = () => tts.SynthesizeSpeechAsync(rawText);
        await act.Should().ThrowAsync<ArgumentException>();
        externalCalled.Should().BeFalse();
    }

    [Theory]
    [InlineData("ENT403", null, true, true)]
    [InlineData("PEN401", null, true, true)]
    [InlineData("ENG102", null, true, false)]
    [InlineData("COM101", "ENT", true, true)]
    [InlineData("COM101", "PEN", true, true)]
    [InlineData("COM101", "ENG", true, false)]
    [InlineData("PRN231", "SE", false, false)]
    [InlineData("ENW492", null, false, false)]
    public void SeTerminologyAndSpeechCourseLanguage_MatchEntPenEngConsistently(
        string courseCode,
        string? programCode,
        bool expectedEnglishTtsHint,
        bool expectedEnglishStt)
    {
        SeTerminologyNormalizer.IsEnglishCourseHint(courseCode, programCode).Should().Be(expectedEnglishTtsHint);
        SpeechCourseLanguage.UsesEnglishStt(programCode, courseCode).Should().Be(expectedEnglishStt);
    }

    [Fact]
    public void SeTerminologyNormalizer_IsEnglishCourseHint_RejectsTwoDigitEnt12()
    {
        SeTerminologyNormalizer.IsEnglishCourseHint("ENT12").Should().BeFalse();
        SeTerminologyNormalizer.IsEnglishCourseHint("ENT12", null).Should().BeFalse();
    }

    [Fact]
    public void AppSettingsJson_BindsNonZeroGeminiTtsAndGoogleTtsResilienceDefaults()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        string? appSettingsPath = null;
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "src", "API", "appsettings.json");
            if (File.Exists(candidate))
            {
                appSettingsPath = candidate;
                break;
            }
            dir = dir.Parent;
        }

        appSettingsPath.Should().NotBeNull();
        var config = new ConfigurationBuilder()
            .AddJsonFile(appSettingsPath!, optional: false)
            .Build();

        config["Resilience:GeminiTts:AttemptTimeoutSeconds"].Should().Be("20");
        config["Resilience:GeminiTts:TotalTimeoutSeconds"].Should().Be("50");
        config["Resilience:GoogleTts:AttemptTimeoutSeconds"].Should().Be("15");
        config["Resilience:GoogleTts:TotalTimeoutSeconds"].Should().Be("30");

        ExternalDependencyResilience.ResolveOuterDefensiveTimeout(config, ExternalDependency.GeminiTts)
            .Should().Be(TimeSpan.FromSeconds(52));
        ExternalDependencyResilience.ResolveOuterDefensiveTimeout(config, ExternalDependency.GoogleTts)
            .Should().Be(TimeSpan.FromSeconds(32));
    }
}
