using FluentAssertions;
using Microsoft.Extensions.Configuration;
using OralExamination.Infrastructure.Services;
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Polly;
using Polly.Retry;
using Xunit;

namespace OralExamination.UnitTests.Services;

public class CloudflareWhisperServiceTests
{
    private readonly IConfiguration _validConfig;

    public CloudflareWhisperServiceTests()
    {
        var inMemorySettings = new Dictionary<string, string?>
        {
            {"Cloudflare:AccountId", "test-account-id-12345"},
            {"Cloudflare:ApiToken", "test-token-abcdef"}
        };

        _validConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(inMemorySettings)
            .Build();
    }

    [Fact(DisplayName = "1. Thiếu thông tin xác thực Cloudflare ném InvalidOperationException")]
    public async Task TranscribeAudioAsync_WithMissingCredentials_ThrowsInvalidOperationException()
    {
        var emptyConfig = new ConfigurationBuilder().Build();
        var httpClient = new HttpClient();
        var service = new CloudflareWhisperService(httpClient, emptyConfig);
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes("some-audio"));

        var act = async () => await service.TranscribeAudioAsync(stream, "test.webm", CancellationToken.None);

        await act.Should().ThrowAsync<InvalidOperationException>()
            .WithMessage("*Cloudflare Credentials for Whisper are missing*");
    }

    [Fact(DisplayName = "2. AudioStream là null trả về chuỗi rỗng và không gửi HTTP request")]
    public async Task TranscribeAudioAsync_WithNullStream_ReturnsEmptyString()
    {
        var handlerCalled = false;
        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            handlerCalled = true;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });
        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig);

        var result = await service.TranscribeAudioAsync(null!, "test.webm", CancellationToken.None);

        result.Should().BeEmpty();
        handlerCalled.Should().BeFalse("Không được gửi HTTP request khi stream là null");
    }

    [Fact(DisplayName = "3. AudioStream seekable có độ dài 0 byte trả về chuỗi rỗng không gửi HTTP request")]
    public async Task TranscribeAudioAsync_WithEmptySeekableStream_ReturnsEmptyString()
    {
        var handlerCalled = false;
        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            handlerCalled = true;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });
        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig);
        using var emptyStream = new MemoryStream();

        var result = await service.TranscribeAudioAsync(emptyStream, "test.webm", CancellationToken.None);

        result.Should().BeEmpty();
        handlerCalled.Should().BeFalse("Không được gửi HTTP request khi stream seekable có độ dài 0");
    }

    [Fact(DisplayName = "4. AudioStream non-seekable rỗng trả về chuỗi rỗng không gửi HTTP request")]
    public async Task TranscribeAudioAsync_WithEmptyNonSeekableStream_ReturnsEmptyString()
    {
        var handlerCalled = false;
        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            handlerCalled = true;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });
        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig);
        using var emptyMs = new MemoryStream();
        using var nonSeekable = new Features.Practice.NonSeekableTestStream(emptyMs);

        var result = await service.TranscribeAudioAsync(nonSeekable, "test.webm", CancellationToken.None);

        result.Should().BeEmpty();
        handlerCalled.Should().BeFalse("Không được gửi HTTP request khi stream non-seekable rỗng");
    }

    [Fact(DisplayName = "5. AudioStream seekable chưa tua về 0 được tự động rewind và gửi dữ liệu thành công")]
    public async Task TranscribeAudioAsync_WithUnrewoundStream_RewindsAndSendsPayload()
    {
        var audioBytes = Encoding.UTF8.GetBytes("raw-audio-binary-data");
        using var stream = new MemoryStream(audioBytes);
        stream.Position = stream.Length; // Position at end

        string? requestBody = null;
        var handler = new MockHttpMessageHandler(async (req, ct) =>
        {
            req.RequestUri!.AbsolutePath.Should().Contain("whisper-large-v3-turbo");
            req.Content!.Headers.ContentType!.MediaType.Should().Be("application/json");
            requestBody = await req.Content.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{\"text\":\"Bóc băng từ stream đã tự động rewind\"}}", Encoding.UTF8, "application/json")
            };
        });
        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig);

        var result = await service.TranscribeAudioAsync(stream, "test.webm", CancellationToken.None);

        result.Should().Be("Bóc băng từ stream đã tự động rewind");
        requestBody.Should().NotBeNull();
        using var document = System.Text.Json.JsonDocument.Parse(requestBody!);
        document.RootElement.GetProperty("language").GetString().Should().Be("vi");
        document.RootElement.GetProperty("task").GetString().Should().Be("transcribe");
        Convert.FromBase64String(document.RootElement.GetProperty("audio").GetString()!).Should().BeEquivalentTo(audioBytes);
    }

    [Fact(DisplayName = "6. Cloudflare trả về HTTP 200 phân tích đúng JSON result.text")]
    public async Task TranscribeAudioAsync_WithValidAudio_ParsesResultText()
    {
        var audioBytes = Encoding.UTF8.GetBytes("valid-audio");
        using var stream = new MemoryStream(audioBytes);

        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            req.Headers.Authorization.Should().NotBeNull();
            req.Headers.Authorization!.Scheme.Should().Be("Bearer");
            req.Headers.Authorization!.Parameter.Should().Be("test-token-abcdef");

            var responseJson = "{\"result\":{\"text\":\"Nguyên lý Dependency Inversion trong Clean Architecture\"}}";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(responseJson, Encoding.UTF8, "application/json")
            });
        });
        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig);

        var result = await service.TranscribeAudioAsync(stream, "speech.webm", CancellationToken.None);

        result.Should().Be("Nguyên lý Dependency Inversion trong Clean Architecture");
    }

    [Fact(DisplayName = "7. Cloudflare trả về lỗi HTTP 500 ném HttpRequestException chi tiết sau khi retry")]
    public async Task TranscribeAudioAsync_WhenCloudflareReturnsError_ThrowsException()
    {
        var audioBytes = Encoding.UTF8.GetBytes("valid-audio");
        using var stream = new MemoryStream(audioBytes);

        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError)
            {
                Content = new StringContent("Cloudflare AI Internal Model Error", Encoding.UTF8, "text/plain")
            });
        });

        var fastPipeline = new Polly.ResiliencePipelineBuilder()
            .AddRetry(new Polly.Retry.RetryStrategyOptions
            {
                MaxRetryAttempts = 2,
                Delay = TimeSpan.FromMilliseconds(5),
                BackoffType = Polly.DelayBackoffType.Constant,
                ShouldHandle = new Polly.PredicateBuilder().Handle<HttpRequestException>()
            })
            .Build();

        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig, fastPipeline);

        var act = async () => await service.TranscribeAudioAsync(stream, "speech.webm", CancellationToken.None);

        await act.Should().ThrowAsync<HttpRequestException>()
            .WithMessage("*Cloudflare Whisper STT failed: InternalServerError*");
    }

    [Fact(DisplayName = "8. Polly tự động retry khi gặp HttpRequestException tạm thời và thành công ở lần thử tiếp theo")]
    public async Task TranscribeAudioAsync_WithTransientNetworkFailure_RetriesAndSucceeds()
    {
        var audioBytes = Encoding.UTF8.GetBytes("valid-audio");
        using var stream = new MemoryStream(audioBytes);
        int callCount = 0;

        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            callCount++;
            if (callCount == 1)
            {
                throw new HttpRequestException("Temporary network glitch");
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{\"text\":\"Thành công sau retry\"}}", Encoding.UTF8, "application/json")
            });
        });

        // Fast retry pipeline for tests (10ms delay)
        var fastPipeline = new Polly.ResiliencePipelineBuilder()
            .AddRetry(new Polly.Retry.RetryStrategyOptions
            {
                MaxRetryAttempts = 3,
                Delay = TimeSpan.FromMilliseconds(10),
                BackoffType = Polly.DelayBackoffType.Constant,
                ShouldHandle = new Polly.PredicateBuilder().Handle<HttpRequestException>()
            })
            .Build();

        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig, fastPipeline);

        var result = await service.TranscribeAudioAsync(stream, "speech.webm", CancellationToken.None);

        result.Should().Be("Thành công sau retry");
        callCount.Should().Be(2, "Lần đầu ném HttpRequestException, lần thứ hai retry thành công");
    }

    [Fact(DisplayName = "9. Polly tự động retry khi Cloudflare trả về HTTP 503 Service Unavailable và thành công ở lần thử tiếp theo")]
    public async Task TranscribeAudioAsync_WhenCloudflareReturns503_RetriesAndSucceeds()
    {
        var audioBytes = Encoding.UTF8.GetBytes("valid-audio");
        using var stream = new MemoryStream(audioBytes);
        int callCount = 0;

        var handler = new MockHttpMessageHandler((req, ct) =>
        {
            callCount++;
            if (callCount == 1)
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)
                {
                    Content = new StringContent("Service Unavailable temporarily", Encoding.UTF8, "text/plain")
                });
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{\"text\":\"Khôi phục sau 503 thành công\"}}", Encoding.UTF8, "application/json")
            });
        });

        var fastPipeline = new Polly.ResiliencePipelineBuilder()
            .AddRetry(new Polly.Retry.RetryStrategyOptions
            {
                MaxRetryAttempts = 3,
                Delay = TimeSpan.FromMilliseconds(10),
                BackoffType = Polly.DelayBackoffType.Constant,
                ShouldHandle = new Polly.PredicateBuilder().Handle<HttpRequestException>()
            })
            .Build();

        var httpClient = new HttpClient(handler);
        var service = new CloudflareWhisperService(httpClient, _validConfig, fastPipeline);

        var result = await service.TranscribeAudioAsync(stream, "speech.webm", CancellationToken.None);

        result.Should().Be("Khôi phục sau 503 thành công");
        callCount.Should().Be(2, "Lần đầu nhận 503 ném HttpRequestException, Polly retry thành công ở lần 2");
    }

    [Fact(DisplayName = "10. Cloudflare trả về schema JSON thay thế hoặc result null được bóc tách an toàn không crash")]
    public async Task TranscribeAudioAsync_WithAlternativeOrNullResultJson_ParsesSafely()
    {
        var audioBytes = Encoding.UTF8.GetBytes("valid-audio");
        using var stream1 = new MemoryStream(audioBytes);
        using var stream2 = new MemoryStream(audioBytes);

        // Case 1: Direct root text property
        var handlerDirectText = new MockHttpMessageHandler((req, ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"text\":\"Bóc băng từ schema text trực tiếp\"}", Encoding.UTF8, "application/json")
            }));

        var service1 = new CloudflareWhisperService(new HttpClient(handlerDirectText), _validConfig);
        var result1 = await service1.TranscribeAudioAsync(stream1, "speech.webm", CancellationToken.None);
        result1.Should().Be("Bóc băng từ schema text trực tiếp");

        // Case 2: Result is null
        var handlerNullResult = new MockHttpMessageHandler((req, ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":null,\"success\":true}", Encoding.UTF8, "application/json")
            }));

        var service2 = new CloudflareWhisperService(new HttpClient(handlerNullResult), _validConfig);
        var result2 = await service2.TranscribeAudioAsync(stream2, "speech.webm", CancellationToken.None);
        result2.Should().BeEmpty("Khi result là null, service trả về chuỗi rỗng an toàn không văng exception");
    }

    [Fact(DisplayName = "11. Môn Tiếng Anh ENTxxx gửi language = en và initial_prompt tiếng Anh sạch không lẫn thuật ngữ SE tiếng Việt")]
    public async Task TranscribeDetailedAsync_WithEnglishLanguageHint_UsesCleanEnglishPrompt()
    {
        var audioBytes = Encoding.UTF8.GetBytes("english-speaking-audio");
        using var stream = new MemoryStream(audioBytes);
        string? capturedBody = null;

        var handler = new MockHttpMessageHandler(async (req, ct) =>
        {
            capturedBody = await req.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{\"text\":\"I usually wake up at six in the morning.\"}}", Encoding.UTF8, "application/json")
            };
        });

        var service = new CloudflareWhisperService(new HttpClient(handler), _validConfig);
        var result = await service.TranscribeDetailedAsync(
            stream,
            "ent.webm",
            "lang:en",
            CancellationToken.None);

        result.Text.Should().Be("I usually wake up at six in the morning.");
        capturedBody.Should().NotBeNull();
        using var document = System.Text.Json.JsonDocument.Parse(capturedBody!);
        document.RootElement.GetProperty("language").GetString().Should().Be("en");
        var prompt = document.RootElement.GetProperty("initial_prompt").GetString()!;
        prompt.Should().StartWith("English vocabulary:");
        prompt.Should().NotContain("Thuật ngữ Kỹ thuật phần mềm");
        prompt.Should().NotContain("Clean Architecture");
        prompt.Should().NotContain("Câu hỏi hiện tại");
    }

    [Fact(DisplayName = "12. Gemini STT nhận lang:en và không chèn bộ từ vựng SE")]
    public async Task EntCourseHint_NeverInjectsSeVocabularyIntoGeminiFallback_OrStrippedWhisperPrompt()
    {
        SeTerminologyNormalizer.BuildCustomVocabularyList("ENT104").Should().BeEmpty();
        SeTerminologyNormalizer.BuildCustomVocabularyList("ENT001 - Describe daily routine").Should().BeEmpty();

        var strippedEntPrompt = SeTerminologyNormalizer.BuildContextualWhisperPrompt(
            "What is ENT104? Daily routine vocabulary and pronunciation");
        strippedEntPrompt.Should().StartWith("English speaking exam vocabulary:");
        strippedEntPrompt.Should().NotContain("Thuật ngữ Kỹ thuật phần mềm");
        strippedEntPrompt.Should().NotContain("Clean Architecture");

        var geminiConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Gemini:ApiKey"] = "test-gemini-key",
                ["Gemini:SttApiUrl"] = "https://generativelanguage.googleapis.com/v1beta/interactions"
            })
            .Build();

        string? capturedGeminiBody = null;
        var geminiHandler = new MockHttpMessageHandler(async (req, ct) =>
        {
            capturedGeminiBody = await req.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"I enjoy jogging every morning.\"}]}}]}",
                    Encoding.UTF8,
                    "application/json")
            };
        });

        var geminiStt = new GeminiSpeechToTextService(new HttpClient(geminiHandler), geminiConfig);
        using var audioStream = new MemoryStream(Encoding.UTF8.GetBytes("english-audio-bytes"));
        var sttResult = await geminiStt.TranscribeDetailedAsync(audioStream, "ent104.webm", "lang:en", CancellationToken.None);

        sttResult.Text.Should().Be("I enjoy jogging every morning.");
        capturedGeminiBody.Should().NotBeNull();
        capturedGeminiBody.Should().NotContain("Clean Architecture");
        capturedGeminiBody.Should().NotContain("OneWayLockInterceptor");
        using var payload = System.Text.Json.JsonDocument.Parse(capturedGeminiBody!);
        var languages = payload.RootElement.GetProperty("generation_config")
            .GetProperty("transcription_config").GetProperty("language_codes");
        languages.EnumerateArray().Select(language => language.GetString()).Should().Equal("en-US");
    }

    [Theory(DisplayName = "13. Mã và tên môn không tự chuyển Whisper sang tiếng Anh khi thiếu lang:en")]
    [InlineData("ENT104 - Tiếng Anh 1")]
    [InlineData("ENT104 - English 1 (Elementary & Listening)")]
    [InlineData("ENT201 - Academic English Communication and Practical Presentation Skills for Software Engineering Students")]
    public async Task TranscribeDetailedAsync_WithEntCourseHintWithoutLanguageMarker_KeepsDefaultLanguage(string courseHint)
    {
        var audioBytes = Encoding.UTF8.GetBytes("english-speaking-audio");
        using var stream = new MemoryStream(audioBytes);
        string? capturedBody = null;

        var handler = new MockHttpMessageHandler(async (req, ct) =>
        {
            capturedBody = await req.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"result\":{\"text\":\"I practice speaking English every day.\"}}", Encoding.UTF8, "application/json")
            };
        });

        var service = new CloudflareWhisperService(new HttpClient(handler), _validConfig);
        var result = await service.TranscribeDetailedAsync(stream, "ent.webm", courseHint, CancellationToken.None);

        result.Text.Should().Be("I practice speaking English every day.");
        capturedBody.Should().NotBeNull();
        using var document = System.Text.Json.JsonDocument.Parse(capturedBody!);
        document.RootElement.GetProperty("language").GetString().Should().Be("vi");
        var prompt = document.RootElement.GetProperty("initial_prompt").GetString()!;
        prompt.Should().Be(SeTerminologyNormalizer.DefaultSeWhisperPrompt);
    }
}

public class MockHttpMessageHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> _handlerFunc;

    public MockHttpMessageHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handlerFunc)
    {
        _handlerFunc = handlerFunc;
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        return _handlerFunc(request, cancellationToken);
    }
}
