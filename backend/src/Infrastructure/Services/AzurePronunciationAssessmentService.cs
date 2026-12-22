using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.CognitiveServices.Speech;
using Microsoft.CognitiveServices.Speech.Audio;
using Microsoft.CognitiveServices.Speech.PronunciationAssessment;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Infrastructure.Services;

/// <summary>
/// Dịch vụ đánh giá phát âm âm học qua Azure AI Speech Pronunciation Assessment (PA1 — Continuous Recognition WebSocket).
/// Fail-safe tuyệt đối: mọi lỗi mạng, 429, hết hạn mức F0 hay lỗi ffmpeg đều log cảnh báo và trả null
/// để fallback êm về luồng chấm 2 model hiện tại.
/// </summary>
public sealed class AzurePronunciationAssessmentService : IPronunciationAssessmentService, IDisposable
{
    public const string ProviderId = "azure_speech";
    public const int MaxInputAudioBytes = 14 * 1024 * 1024;
    public const int MaxPcmOutputBytes = 20 * 1024 * 1024;
    public const int MaxStoredWords = 500;
    public const int PauseThresholdMs = 600;
    private const int MaxTimelineWords = 2000;
    private static readonly TimeSpan PrimaryKeyAuthCooldown = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan WebSocketLifecycleTimeout = TimeSpan.FromSeconds(5);

    private static readonly HashSet<string> ShortEndingExemptWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "this", "thus", "plus", "class", "stress", "less", "pass", "mass",
        "glass", "grass", "cross", "across", "boss", "loss", "dress", "press",
        "guess", "address", "success", "access", "discuss", "express", "process", "progress",
        "business", "fitness", "illness", "witness", "focus", "campus", "status", "bonus",
        "virus", "minus", "genius", "famous", "serious", "various", "nervous", "obvious",
        "previous", "curious", "dangerous", "basis", "crisis", "analysis", "thesis", "news",
        "physics", "series", "species", "always", "perhaps", "besides", "towards", "afterwards",
        "need", "speed", "hundred", "seed", "feed", "bleed", "breed", "reed", "weed",
        "creed", "greed", "steed", "bed", "red", "shed", "sled", "wed", "shred"
    };

    private static readonly HashSet<string> EndingConsonantPhonemes = new(StringComparer.OrdinalIgnoreCase)
    {
        "s", "z", "t", "d"
    };

    private static readonly HashSet<string> SuffixVowelPhonemes = new(StringComparer.OrdinalIgnoreCase)
    {
        "ih", "ax"
    };

    private readonly AzureSpeechOptions _options;
    private readonly ILogger<AzurePronunciationAssessmentService> _logger;
    private readonly SemaphoreSlim _concurrencyGate;
    private readonly SemaphoreSlim _ffmpegGate;
    private readonly TimeProvider _timeProvider;
    private long _primaryKeyCooldownUntilUtcTicks;

    public AzurePronunciationAssessmentService(
        IOptions<AzureSpeechOptions> options,
        ILogger<AzurePronunciationAssessmentService>? logger = null,
        TimeProvider? timeProvider = null)
    {
        _options = options?.Value ?? new AzureSpeechOptions();
        _logger = logger ?? NullLogger<AzurePronunciationAssessmentService>.Instance;
        _timeProvider = timeProvider ?? TimeProvider.System;
        var maxConcurrency = _options.GetClampedMaxConcurrency();
        _concurrencyGate = new SemaphoreSlim(maxConcurrency, maxConcurrency);
        _ffmpegGate = new SemaphoreSlim(2, 2);
    }

    public bool IsEnabledForCourse(string? courseCode) =>
        IsEnabledForCourse(courseCode, academicProgramCode: null);

    public bool IsEnabledForCourse(string? courseCode, string? academicProgramCode)
    {
        if (!_options.Enabled || _options.GetCandidateEndpoints().Length == 0)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(courseCode) && string.IsNullOrWhiteSpace(academicProgramCode))
        {
            return false;
        }

        var prefixes = _options.EnabledCoursePrefixes is { Length: > 0 }
            ? _options.EnabledCoursePrefixes
            : ["ENT", "PEN"];

        static bool MatchesPrefix(string? value, string[] configuredPrefixes)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return false;
            }

            var normalized = value.Trim();
            if (configuredPrefixes.Any(prefix =>
                    !string.IsNullOrWhiteSpace(prefix)
                    && normalized.StartsWith(prefix.Trim(), StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }

            return normalized.StartsWith("ENG", StringComparison.OrdinalIgnoreCase);
        }

        return MatchesPrefix(academicProgramCode, prefixes)
            || MatchesPrefix(courseCode, prefixes);
    }

    public async Task<PronunciationAssessmentSnapshot?> AssessAsync(
        PronunciationAssessmentRequest request,
        CancellationToken cancellationToken = default)
    {
        var outcome = await AssessDetailedAsync(request, cancellationToken);
        return outcome.Snapshot;
    }

    public async Task<PronunciationAssessmentOutcome> AssessDetailedAsync(
        PronunciationAssessmentRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || !IsEnabledForCourse(request.CourseCode, request.AcademicProgramCode))
        {
            return new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NotEnabled);
        }

        if (request.AudioBytes is null || request.AudioBytes.Length == 0)
        {
            return new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech);
        }

        if (request.AudioBytes.Length > MaxInputAudioBytes)
        {
            _logger.LogWarning(
                "Azure Speech skipped for {FileName}: audio size {SizeBytes} exceeds {MaxBytes}-byte cap.",
                request.FileName,
                request.AudioBytes.Length,
                MaxInputAudioBytes);
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                $"{PronunciationAssessmentStatuses.OversizedAudioMarker} Dung lượng file âm thanh vượt quá giới hạn 14MB của Azure Speech.");
        }

        var endpoints = _options.GetCandidateEndpoints();
        if (endpoints.Length == 0)
        {
            return new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NotEnabled);
        }

        var timeoutSeconds = _options.GetClampedTimeoutSeconds();
        var ffmpegTimeoutSeconds = Math.Min(timeoutSeconds, 20);
        var queueWaitSeconds = Math.Min(160, Math.Max(90, timeoutSeconds * 6));

        byte[]? pcmBytes;
        var ffmpegAcquired = false;
        try
        {
            using var ffmpegQueueCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            ffmpegQueueCts.CancelAfter(TimeSpan.FromSeconds(Math.Min(queueWaitSeconds, 60)));
            await _ffmpegGate.WaitAsync(ffmpegQueueCts.Token);
            ffmpegAcquired = true;

            using var ffmpegTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            ffmpegTimeoutCts.CancelAfter(TimeSpan.FromSeconds(ffmpegTimeoutSeconds));
            pcmBytes = await ConvertAudioToPcm16kMonoAsync(
                request.AudioBytes,
                _options.FfmpegPath,
                ffmpegTimeoutCts.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            _logger.LogWarning(
                "Azure Speech ffmpeg conversion timed out after {TimeoutSeconds}s for {FileName}; falling back to dual-model grading.",
                ffmpegTimeoutSeconds,
                request.FileName);
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Quá thời gian giải mã tệp âm thanh để phân tích phát âm.");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Azure Speech ffmpeg conversion failed for {FileName}; falling back to dual-model grading.",
                request.FileName);
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Không thể giải mã tệp âm thanh cho dịch vụ chấm phát âm.");
        }
        finally
        {
            if (ffmpegAcquired)
            {
                _ffmpegGate.Release();
            }
        }

        if (pcmBytes is null || pcmBytes.Length == 0)
        {
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Giải mã âm thanh cho dịch vụ chấm phát âm không tạo ra dữ liệu PCM hợp lệ.");
        }

        var isCloze = string.Equals(
            request.QuestionArchetype,
            QuestionArchetype.OralClozeReadAloud,
            StringComparison.OrdinalIgnoreCase);

        string referenceText = string.Empty;
        var assessmentMode = "UNSCRIPTED";
        var filterClozeOrdinalFillers = false;

        if (isCloze && request.IsIndividualWord && !string.IsNullOrWhiteSpace(request.ReferenceText))
        {
            // A standalone prompt can itself be a number or a short word such as "I".
            referenceText = request.ReferenceText.Trim();
            assessmentMode = "SCRIPTED";
            // Thí sinh có thể đọc "one ... word" hoặc ngập ngừng; Azure sẽ gắn Insertion cho các âm này nên cần lọc như luồng đoạn văn.
            filterClozeOrdinalFillers = true;
        }
        else if (isCloze)
        {
            var scriptedRef = ClozeTargetWordsExtractor.BuildScriptedReferenceText(
                request.ReferenceText,
                out var targetWords);
            if (!string.IsNullOrWhiteSpace(scriptedRef))
            {
                referenceText = scriptedRef;
                assessmentMode = "SCRIPTED";
                filterClozeOrdinalFillers = targetWords.Count > 0;
            }
        }

        var locale = string.IsNullOrWhiteSpace(_options.Locale) ? "en-US" : _options.Locale.Trim();
        var primaryKey = endpoints[0].Key;
        var endpointByKey = endpoints.ToDictionary(e => e.Key, e => e.Region, StringComparer.Ordinal);
        var orderedKeys = GetOrderedCandidateKeys(endpoints.Select(e => e.Key).ToArray());
        var effectiveAttemptTimeoutSeconds = request.IsIndividualWord
            ? Math.Min(timeoutSeconds, 12)
            : timeoutSeconds;

        using var queueWaitCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        queueWaitCts.CancelAfter(TimeSpan.FromSeconds(queueWaitSeconds));

        var acquired = false;
        try
        {
            await _concurrencyGate.WaitAsync(queueWaitCts.Token);
            acquired = true;

            for (var keyIdx = 0; keyIdx < orderedKeys.Length; keyIdx++)
            {
                var activeKey = orderedKeys[keyIdx];
                var activeRegion = endpointByKey[activeKey];
                using var attemptTimeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                attemptTimeoutCts.CancelAfter(TimeSpan.FromSeconds(effectiveAttemptTimeoutSeconds));

                List<string> segments;
                bool hadRecognitionError;
                bool retryWithSecondaryKey;
                bool authFailed;
                try
                {
                    (segments, hadRecognitionError, retryWithSecondaryKey, authFailed) = await RecognizeContinuousWithAzureAsync(
                        pcmBytes,
                        activeKey,
                        activeRegion,
                        locale,
                        referenceText,
                        enableMiscue: assessmentMode == "SCRIPTED",
                        attemptTimeoutCts.Token);
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && attemptTimeoutCts.IsCancellationRequested)
                {
                    if (keyIdx + 1 < orderedKeys.Length)
                    {
                        _logger.LogWarning(
                            "Azure Speech key attempt #{Attempt} timed out after {TimeoutSeconds}s on region {Region} for {FileName}; retrying with backup key.",
                            keyIdx + 1,
                            effectiveAttemptTimeoutSeconds,
                            activeRegion,
                            request.FileName);
                        continue;
                    }

                    _logger.LogWarning(
                        "Azure Speech pronunciation assessment timed out after {TimeoutSeconds}s on region {Region} for {FileName}; falling back to dual-model grading.",
                        effectiveAttemptTimeoutSeconds,
                        activeRegion,
                        request.FileName);
                    return new PronunciationAssessmentOutcome(
                        null,
                        PronunciationAssessmentFailureKind.ServiceError,
                        "Dịch vụ chấm phát âm Azure quá thời gian phản hồi.");
                }

                if ((authFailed || retryWithSecondaryKey) && string.Equals(activeKey, primaryKey, StringComparison.Ordinal))
                {
                    MarkPrimaryKeyAuthCooldown();
                }

                if (hadRecognitionError)
                {
                    if (retryWithSecondaryKey && keyIdx + 1 < orderedKeys.Length)
                    {
                        _logger.LogWarning(
                            "Azure Speech key attempt #{Attempt} failed ({Reason}) on region {Region}; retrying with backup key.",
                            keyIdx + 1,
                            authFailed ? "auth" : "429/rate-limit",
                            activeRegion);
                        continue;
                    }

                    // Hủy bỏ mọi segment cắt cụt khi có lỗi giữa chừng để không lưu snapshot nửa chừng.
                    return new PronunciationAssessmentOutcome(
                        null,
                        PronunciationAssessmentFailureKind.ServiceError,
                        authFailed
                            ? "Dịch vụ chấm phát âm Azure lỗi xác thực khóa kết nối."
                            : "Dịch vụ chấm phát âm Azure tạm thời quá tải hoặc gián đoạn kết nối.");
                }

                if (string.Equals(activeKey, primaryKey, StringComparison.Ordinal))
                {
                    ClearPrimaryKeyAuthCooldown();
                }

                var usableSegments = SelectUsableSegments(segments, hadRecognitionError);
                if (usableSegments.Count == 0)
                {
                    return new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech);
                }

                var parsedSnapshot = ParseContinuousJsonResults(
                    usableSegments,
                    assessmentMode,
                    locale,
                    filterClozeOrdinalFillers,
                    _timeProvider.GetUtcNow().UtcDateTime);
                return parsedSnapshot is not null
                    ? new PronunciationAssessmentOutcome(parsedSnapshot, PronunciationAssessmentFailureKind.None)
                    : new PronunciationAssessmentOutcome(null, PronunciationAssessmentFailureKind.NoSpeech);
            }

            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Dịch vụ chấm phát âm Azure không khả dụng.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            if (!acquired)
            {
                _logger.LogWarning(
                    "Azure Speech concurrency queue wait timed out after {QueueWaitSeconds}s for {FileName}; falling back to dual-model grading.",
                    queueWaitSeconds,
                    request.FileName);
            }
            else
            {
                _logger.LogWarning(
                    "Azure Speech pronunciation assessment timed out after {TimeoutSeconds}s for {FileName}; falling back to dual-model grading.",
                    effectiveAttemptTimeoutSeconds,
                    request.FileName);
            }
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                !acquired
                    ? "Hàng đợi chấm phát âm Azure tạm thời quá tải khi nhiều bài nộp cùng lúc."
                    : "Dịch vụ chấm phát âm Azure quá thời gian phản hồi.");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "Azure Speech pronunciation assessment failed for {FileName}; falling back to dual-model grading.",
                request.FileName);
            return new PronunciationAssessmentOutcome(
                null,
                PronunciationAssessmentFailureKind.ServiceError,
                "Dịch vụ chấm phát âm Azure gặp sự cố kỹ thuật.");
        }
        finally
        {
            if (acquired)
            {
                _concurrencyGate.Release();
            }
        }
    }

    private async Task<byte[]?> ConvertAudioToPcm16kMonoAsync(
        byte[] inputAudioBytes,
        string? configuredFfmpegPath,
        CancellationToken cancellationToken)
    {
        var ffmpegExecutable = string.IsNullOrWhiteSpace(configuredFfmpegPath)
            ? "ffmpeg"
            : configuredFfmpegPath.Trim();

        using var process = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = ffmpegExecutable,
                Arguments = "-hide_banner -loglevel error -i pipe:0 -ac 1 -ar 16000 -f s16le -acodec pcm_s16le pipe:1",
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            }
        };

        try
        {
            if (!process.Start())
            {
                _logger.LogWarning("Could not start ffmpeg process ({FfmpegPath}) for Azure Speech conversion.", ffmpegExecutable);
                return null;
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to launch ffmpeg ({FfmpegPath}) for Azure Speech conversion.", ffmpegExecutable);
            return null;
        }

        try
        {
            using var ffmpegCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            var ffmpegToken = ffmpegCts.Token;

            var writeTask = Task.Run(async () =>
            {
                try
                {
                    await process.StandardInput.BaseStream.WriteAsync(inputAudioBytes, ffmpegToken);
                    await process.StandardInput.BaseStream.FlushAsync(ffmpegToken);
                }
                catch (IOException)
                {
                    // ffmpeg closed stdin early on invalid/corrupted input; handled via exit code.
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    // Terminated early because stdout exceeded PCM memory cap.
                }
                finally
                {
                    try
                    {
                        process.StandardInput.Close();
                    }
                    catch
                    {
                        // Ignore stream close errors during teardown.
                    }
                }
            }, CancellationToken.None);

            var readOutputTask = ReadStreamWithCapAsync(
                process.StandardOutput.BaseStream,
                MaxPcmOutputBytes,
                () =>
                {
                    ffmpegCts.Cancel();
                    try
                    {
                        if (!process.HasExited)
                        {
                            process.Kill(entireProcessTree: true);
                        }
                    }
                    catch
                    {
                        // Process may have exited concurrently.
                    }
                },
                ffmpegToken);
            var readErrorTask = ReadErrorSafeAsync(process.StandardError, ffmpegToken);

            await Task.WhenAll(writeTask, readOutputTask, readErrorTask);
            if (!process.HasExited)
            {
                await process.WaitForExitAsync(cancellationToken);
            }

            var (pcmBytes, exceededCap) = await readOutputTask;
            var stderr = await readErrorTask;

            if (exceededCap)
            {
                _logger.LogWarning("ffmpeg PCM output exceeded {MaxBytes}-byte cap; skipping Azure Speech.", MaxPcmOutputBytes);
                return null;
            }

            if (process.ExitCode != 0 || pcmBytes is null || pcmBytes.Length == 0)
            {
                _logger.LogWarning(
                    "ffmpeg conversion failed (ExitCode={ExitCode}, Bytes={Bytes}): {Stderr}",
                    process.ExitCode,
                    pcmBytes?.Length ?? 0,
                    TruncateForLog(stderr, 240));
                return null;
            }

            return pcmBytes;
        }
        finally
        {
            try
            {
                if (!process.HasExited)
                {
                    process.Kill(entireProcessTree: true);
                }
            }
            catch
            {
                // Best-effort cleanup of ffmpeg child process.
            }
        }
    }

    public string[] GetOrderedCandidateKeys(string[] candidateKeys)
    {
        if (candidateKeys is null || candidateKeys.Length <= 1)
        {
            return candidateKeys ?? [];
        }

        var cooldownUntilTicks = Interlocked.Read(ref _primaryKeyCooldownUntilUtcTicks);
        if (cooldownUntilTicks > _timeProvider.GetUtcNow().UtcTicks)
        {
            var reordered = new string[candidateKeys.Length];
            reordered[0] = candidateKeys[1];
            reordered[1] = candidateKeys[0];
            for (var i = 2; i < candidateKeys.Length; i++)
            {
                reordered[i] = candidateKeys[i];
            }

            return reordered;
        }

        return candidateKeys;
    }

    public void MarkPrimaryKeyAuthCooldown()
    {
        var untilTicks = _timeProvider.GetUtcNow().Add(PrimaryKeyAuthCooldown).UtcTicks;
        Interlocked.Exchange(ref _primaryKeyCooldownUntilUtcTicks, untilTicks);
    }

    public void ClearPrimaryKeyAuthCooldown()
    {
        Interlocked.Exchange(ref _primaryKeyCooldownUntilUtcTicks, 0L);
    }

    public static (bool HadRecognitionError, bool RetryWithSecondaryKey, bool AuthFailed) ClassifyCancellationError(
        CancellationReason reason,
        CancellationErrorCode errorCode,
        string? errorDetails)
    {
        if (reason != CancellationReason.Error)
        {
            return (false, false, false);
        }

        var authFailed = errorCode == CancellationErrorCode.AuthenticationFailure
            || errorCode == CancellationErrorCode.Forbidden
            || (errorCode == CancellationErrorCode.ConnectionFailure
                && !string.IsNullOrWhiteSpace(errorDetails)
                && errorDetails.Contains("403", StringComparison.OrdinalIgnoreCase));
        var isRateLimited = !string.IsNullOrWhiteSpace(errorDetails)
            && (errorDetails.Contains("TooManyRequests", StringComparison.OrdinalIgnoreCase)
                || errorDetails.Contains("429", StringComparison.OrdinalIgnoreCase)
                || errorDetails.Contains("Quota", StringComparison.OrdinalIgnoreCase));

        return (true, authFailed || isRateLimited, authFailed);
    }

    public static IReadOnlyList<string> SelectUsableSegments(
        IReadOnlyList<string>? rawSegments,
        bool hadRecognitionError)
    {
        if (hadRecognitionError || rawSegments is null || rawSegments.Count == 0)
        {
            return [];
        }

        return rawSegments;
    }

    private async Task<(List<string> RawJsonSegments, bool HadRecognitionError, bool RetryWithSecondaryKey, bool AuthFailed)> RecognizeContinuousWithAzureAsync(
        byte[] pcmBytes,
        string subscriptionKey,
        string region,
        string locale,
        string referenceText,
        bool enableMiscue,
        CancellationToken cancellationToken)
    {
        var speechConfig = SpeechConfig.FromSubscription(subscriptionKey, region);
        speechConfig.SpeechRecognitionLanguage = locale;

        using var pushStream = AudioInputStream.CreatePushStream(
            AudioStreamFormat.GetWaveFormatPCM(16000, 16, 1));
        using var audioConfig = AudioConfig.FromStreamInput(pushStream);
        using var recognizer = new SpeechRecognizer(speechConfig, audioConfig);

        var paConfig = new PronunciationAssessmentConfig(
            referenceText,
            GradingSystem.HundredMark,
            Granularity.Phoneme,
            enableMiscue);

        if (string.Equals(locale, "en-US", StringComparison.OrdinalIgnoreCase))
        {
            paConfig.EnableProsodyAssessment();
        }

        paConfig.ApplyTo(recognizer);

        var rawSegments = new List<string>();
        var segmentsLock = new object();
        var doneTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var hadRecognitionError = false;
        var retryWithSecondaryKey = false;
        var authFailed = false;

        recognizer.Recognized += (_, e) =>
        {
            if (e.Result.Reason == ResultReason.RecognizedSpeech)
            {
                var json = e.Result.Properties.GetProperty(PropertyId.SpeechServiceResponse_JsonResult);
                if (!string.IsNullOrWhiteSpace(json))
                {
                    lock (segmentsLock)
                    {
                        rawSegments.Add(json);
                    }
                }
            }
        };

        recognizer.Canceled += (_, e) =>
        {
            var classification = ClassifyCancellationError(e.Reason, e.ErrorCode, e.ErrorDetails);
            if (classification.HadRecognitionError)
            {
                lock (segmentsLock)
                {
                    hadRecognitionError = true;
                    retryWithSecondaryKey = retryWithSecondaryKey || classification.RetryWithSecondaryKey;
                    authFailed = authFailed || classification.AuthFailed;
                }

                _logger.LogWarning(
                    "Azure Speech recognition canceled (Region={Region}, ErrorCode={ErrorCode}, Details={Details}).",
                    region,
                    e.ErrorCode,
                    TruncateForLog(e.ErrorDetails, 240));
            }

            doneTcs.TrySetResult(true);
        };

        recognizer.SessionStopped += (_, _) =>
        {
            doneTcs.TrySetResult(true);
        };

        using var reg = cancellationToken.Register(() => doneTcs.TrySetCanceled(cancellationToken));

        var recognitionStarted = false;
        try
        {
            await recognizer.StartContinuousRecognitionAsync()
                .WaitAsync(WebSocketLifecycleTimeout, cancellationToken)
                .ConfigureAwait(false);
            recognitionStarted = true;

            const int chunkSize = 32000; // 1s of 16kHz 16-bit mono PCM
            var chunkBuffer = new byte[chunkSize];
            for (var offset = 0; offset < pcmBytes.Length; offset += chunkSize)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var count = Math.Min(chunkSize, pcmBytes.Length - offset);
                Buffer.BlockCopy(pcmBytes, offset, chunkBuffer, 0, count);
                pushStream.Write(chunkBuffer, count);
            }

            pushStream.Close();
            await doneTcs.Task.ConfigureAwait(false);
        }
        finally
        {
            if (recognitionStarted)
            {
                try
                {
                    await recognizer.StopContinuousRecognitionAsync()
                        .WaitAsync(WebSocketLifecycleTimeout)
                        .ConfigureAwait(false);
                }
                catch (TimeoutException)
                {
                    _logger.LogWarning(
                        "Azure Speech StopContinuousRecognitionAsync timed out after {TimeoutSeconds}s during teardown; releasing concurrency gate.",
                        WebSocketLifecycleTimeout.TotalSeconds);
                }
                catch
                {
                    // Ignore stop errors during teardown.
                }
            }
        }

        lock (segmentsLock)
        {
            if (hadRecognitionError)
            {
                rawSegments.Clear();
            }

            return (rawSegments, hadRecognitionError, retryWithSecondaryKey, authFailed);
        }
    }

    /// <summary>
    /// Tổng hợp nhiều segment JSON từ Azure Continuous Recognition thành 1 PronunciationAssessmentSnapshot chuẩn 3NF.
    /// Được tách static internal/public để unit test thuần không cần gọi mạng.
    /// </summary>
    public static PronunciationAssessmentSnapshot? ParseContinuousJsonResults(
        IReadOnlyList<string> rawJsonSegments,
        string assessmentMode,
        string locale,
        bool filterClozeOrdinalFillers,
        DateTime assessedAtUtc)
    {
        if (rawJsonSegments is null || rawJsonSegments.Count == 0)
        {
            return null;
        }

        var normalizedMode = string.Equals(assessmentMode, "SCRIPTED", StringComparison.OrdinalIgnoreCase)
            ? "SCRIPTED"
            : "UNSCRIPTED";

        var allWords = new List<PronunciationWordDetail>();
        var spokenTimeline = new List<(int OffsetMs, int DurationMs)>();
        var segmentFluencyScores = new List<(decimal Score, int Weight)>();
        var segmentProsodyScores = new List<(decimal Score, int Weight)>();
        var segmentCompletenessScores = new List<(decimal Score, int Weight)>();
        var segmentAccuracyScores = new List<(decimal Score, int Weight)>();
        var segmentPronScores = new List<(decimal Score, int Weight)>();

        foreach (var rawJson in rawJsonSegments)
        {
            if (string.IsNullOrWhiteSpace(rawJson))
            {
                continue;
            }

            try
            {
                using var doc = JsonDocument.Parse(rawJson);
                if (!TryGetProperty(doc.RootElement, "NBest", out var nbest)
                    || nbest.ValueKind != JsonValueKind.Array
                    || nbest.GetArrayLength() == 0)
                {
                    continue;
                }

                var best = nbest[0];
                var segmentWordCount = 0;

                if (TryGetProperty(best, "Words", out var wordsEl) && wordsEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var wEl in wordsEl.EnumerateArray())
                    {
                        var wordText = TryGetString(wEl, "Word") ?? string.Empty;
                        if (string.IsNullOrWhiteSpace(wordText))
                        {
                            continue;
                        }

                        var offsetTicks = TryGetInt64(wEl, "Offset") ?? 0L;
                        var durationTicks = TryGetInt64(wEl, "Duration") ?? 0L;
                        var offsetMs = (int)Math.Clamp(offsetTicks / 10_000L, 0L, int.MaxValue);
                        var durationMs = (int)Math.Clamp(durationTicks / 10_000L, 0L, int.MaxValue);

                        decimal wordAccuracy = 0m;
                        var errorType = "None";
                        if (TryGetProperty(wEl, "PronunciationAssessment", out var wordPa) && wordPa.ValueKind == JsonValueKind.Object)
                        {
                            wordAccuracy = ClampScore(TryGetDecimal(wordPa, "AccuracyScore") ?? 0m);
                            errorType = TryGetString(wordPa, "ErrorType") ?? "None";
                        }

                        if (!string.Equals(errorType, "Omission", StringComparison.OrdinalIgnoreCase)
                            && durationMs > 0
                            && spokenTimeline.Count < MaxTimelineWords)
                        {
                            spokenTimeline.Add((offsetMs, durationMs));
                        }

                        if (filterClozeOrdinalFillers
                            && string.Equals(errorType, "Insertion", StringComparison.OrdinalIgnoreCase)
                            && ClozeTargetWordsExtractor.IsOrdinalIndexFiller(wordText))
                        {
                            continue;
                        }

                        var allPhonemes = new List<(string Phoneme, decimal Accuracy)>();
                        if (TryGetProperty(wEl, "Phonemes", out var phEl) && phEl.ValueKind == JsonValueKind.Array)
                        {
                            foreach (var p in phEl.EnumerateArray())
                            {
                                var phName = TryGetString(p, "Phoneme");
                                if (string.IsNullOrWhiteSpace(phName))
                                {
                                    continue;
                                }

                                decimal phAcc = 0m;
                                if (TryGetProperty(p, "PronunciationAssessment", out var phPa) && phPa.ValueKind == JsonValueKind.Object)
                                {
                                    phAcc = ClampScore(TryGetDecimal(phPa, "AccuracyScore") ?? 0m);
                                }

                                allPhonemes.Add((phName.Trim(), phAcc));
                            }
                        }

                        var suspectedMissingEnding = DetectSuspectedMissingEnding(wordText, errorType, allPhonemes, wordAccuracy);
                        var phonemeIssues = allPhonemes
                            .Where(p => p.Accuracy < 75m)
                            .OrderBy(p => p.Accuracy)
                            .Take(3)
                            .Select(p => new PronunciationPhonemeIssue(p.Phoneme, p.Accuracy))
                            .ToList();

                        if (allWords.Count < MaxStoredWords)
                        {
                            allWords.Add(new PronunciationWordDetail(
                                Word: wordText.Trim(),
                                OffsetMs: offsetMs,
                                DurationMs: durationMs,
                                AccuracyScore: wordAccuracy,
                                ErrorType: errorType,
                                PhonemeIssues: phonemeIssues.Count > 0 ? phonemeIssues : null,
                                SuspectedMissingEnding: suspectedMissingEnding));
                        }

                        segmentWordCount++;
                    }
                }

                var weight = Math.Max(1, segmentWordCount);
                if (TryGetProperty(best, "PronunciationAssessment", out var segPa) && segPa.ValueKind == JsonValueKind.Object)
                {
                    if (TryGetDecimal(segPa, "AccuracyScore") is decimal acc)
                        segmentAccuracyScores.Add((ClampScore(acc), weight));
                    if (TryGetDecimal(segPa, "FluencyScore") is decimal flu)
                        segmentFluencyScores.Add((ClampScore(flu), weight));
                    if (TryGetDecimal(segPa, "ProsodyScore") is decimal pro)
                        segmentProsodyScores.Add((ClampScore(pro), weight));
                    if (TryGetDecimal(segPa, "CompletenessScore") is decimal comp)
                        segmentCompletenessScores.Add((ClampScore(comp), weight));
                    if (TryGetDecimal(segPa, "PronScore") is decimal pron)
                        segmentPronScores.Add((ClampScore(pron), weight));
                }
            }
            catch (JsonException)
            {
                // Ignore malformed segment and continue aggregating valid segments.
            }
        }

        if (allWords.Count == 0 && segmentPronScores.Count == 0 && segmentAccuracyScores.Count == 0)
        {
            return null;
        }

        var scoredTargetWords = allWords
            .Where(w => !string.Equals(w.ErrorType, "Insertion", StringComparison.OrdinalIgnoreCase))
            .ToList();

        decimal accuracyScore;
        if (filterClozeOrdinalFillers && scoredTargetWords.Count > 0)
        {
            accuracyScore = Round2(scoredTargetWords.Average(w =>
                string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase) ? 0m : w.AccuracyScore));
        }
        else
        {
            accuracyScore = ComputeWeightedAverage(segmentAccuracyScores)
                ?? (scoredTargetWords.Count > 0
                    ? Round2(scoredTargetWords.Average(w => w.AccuracyScore))
                    : 0m);
        }

        var fluencyScore = ComputeWeightedAverage(segmentFluencyScores) ?? accuracyScore;
        var prosodyScore = ComputeWeightedAverage(segmentProsodyScores);

        decimal? completenessScore = null;
        if (normalizedMode == "SCRIPTED")
        {
            if (filterClozeOrdinalFillers && scoredTargetWords.Count > 0)
            {
                var presentCount = scoredTargetWords.Count(w =>
                    !string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase));
                completenessScore = Round2(Math.Clamp((decimal)presentCount * 100m / scoredTargetWords.Count, 0m, 100m));
            }
            else
            {
                completenessScore = ComputeWeightedAverage(segmentCompletenessScores);
            }
        }

        decimal pronunciationScore;
        if (filterClozeOrdinalFillers && completenessScore.HasValue)
        {
            pronunciationScore = prosodyScore.HasValue
                ? Round2((0.50m * accuracyScore) + (0.25m * completenessScore.Value) + (0.15m * fluencyScore) + (0.10m * prosodyScore.Value))
                : Round2((0.55m * accuracyScore) + (0.30m * completenessScore.Value) + (0.15m * fluencyScore));
        }
        else
        {
            pronunciationScore = ComputeWeightedAverage(segmentPronScores)
                ?? (prosodyScore.HasValue
                    ? Round2((0.40m * accuracyScore) + (0.30m * fluencyScore) + (0.30m * prosodyScore.Value))
                    : Round2((0.60m * accuracyScore) + (0.40m * fluencyScore)));
        }

        pronunciationScore = ClampScore(pronunciationScore);

        var orderedTimeline = spokenTimeline
            .OrderBy(w => w.OffsetMs)
            .ToList();

        var pauseCount = 0;
        for (var i = 1; i < orderedTimeline.Count; i++)
        {
            var prevEnd = orderedTimeline[i - 1].OffsetMs + orderedTimeline[i - 1].DurationMs;
            var gap = orderedTimeline[i].OffsetMs - prevEnd;
            if (gap >= PauseThresholdMs)
            {
                pauseCount++;
            }
        }

        decimal? speechRateWpm = null;
        if (orderedTimeline.Count >= 2)
        {
            var firstStart = orderedTimeline[0].OffsetMs;
            var lastEnd = orderedTimeline[^1].OffsetMs + orderedTimeline[^1].DurationMs;
            var spanMs = lastEnd - firstStart;
            if (spanMs >= 1000)
            {
                speechRateWpm = Math.Round((decimal)orderedTimeline.Count * 60_000m / spanMs, 2, MidpointRounding.AwayFromZero);
            }
        }

        var omissionCount = allWords.Count(w =>
            string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase));
        var mispronouncedWordCount = allWords.Count(w =>
            !string.Equals(w.ErrorType, "Omission", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(w.ErrorType, "Insertion", StringComparison.OrdinalIgnoreCase)
            && (string.Equals(w.ErrorType, "Mispronunciation", StringComparison.OrdinalIgnoreCase)
                || w.AccuracyScore < 60m));

        return new PronunciationAssessmentSnapshot(
            Provider: ProviderId,
            AssessmentMode: normalizedMode,
            Locale: string.IsNullOrWhiteSpace(locale) ? "en-US" : locale.Trim(),
            AccuracyScore: ClampScore(accuracyScore),
            FluencyScore: ClampScore(fluencyScore),
            ProsodyScore: prosodyScore.HasValue ? ClampScore(prosodyScore.Value) : null,
            CompletenessScore: completenessScore.HasValue ? ClampScore(completenessScore.Value) : null,
            PronunciationScore: pronunciationScore,
            SpeechRateWpm: speechRateWpm,
            PauseCount: pauseCount,
            MispronouncedWordCount: mispronouncedWordCount,
            OmissionCount: omissionCount,
            Words: allWords,
            AssessedAtUtc: assessedAtUtc);
    }

    public static bool DetectSuspectedMissingEnding(
        string word,
        string errorType,
        IReadOnlyList<(string Phoneme, decimal Accuracy)> phonemes,
        decimal? wordAccuracy = null)
    {
        if (string.IsNullOrWhiteSpace(word)
            || string.Equals(errorType, "Omission", StringComparison.OrdinalIgnoreCase)
            || phonemes is null
            || phonemes.Count < 2)
        {
            return false;
        }

        var normalized = word.Trim().TrimEnd('.', ',', '!', '?', ';', ':').ToLowerInvariant();
        if (normalized.Length < 4 || ShortEndingExemptWords.Contains(normalized))
        {
            return false;
        }

        var endsWithEd = normalized.EndsWith("ed", StringComparison.Ordinal);
        var endsWithEs = !endsWithEd && normalized.EndsWith("es", StringComparison.Ordinal);
        var endsWithS = !endsWithEd && !endsWithEs && normalized.EndsWith('s');
        if (!endsWithEd && !endsWithEs && !endsWithS)
        {
            return false;
        }

        var finalPhoneme = phonemes[^1];
        if (!EndingConsonantPhonemes.Contains(finalPhoneme.Phoneme))
        {
            return false;
        }

        var matchesSuffixConsonant = endsWithEd
            ? string.Equals(finalPhoneme.Phoneme, "d", StringComparison.OrdinalIgnoreCase)
                || string.Equals(finalPhoneme.Phoneme, "t", StringComparison.OrdinalIgnoreCase)
            : string.Equals(finalPhoneme.Phoneme, "s", StringComparison.OrdinalIgnoreCase)
                || string.Equals(finalPhoneme.Phoneme, "z", StringComparison.OrdinalIgnoreCase);
        if (!matchesSuffixConsonant)
        {
            return false;
        }

        var isTwoPhonemeSuffix = phonemes.Count >= 3
            && (endsWithEs || endsWithEd)
            && SuffixVowelPhonemes.Contains(phonemes[^2].Phoneme);

        var stemCount = isTwoPhonemeSuffix ? phonemes.Count - 2 : phonemes.Count - 1;
        var stemAverage = phonemes.Take(stemCount).Average(p => p.Accuracy);
        var suffixAccuracy = isTwoPhonemeSuffix
            ? Math.Min(finalPhoneme.Accuracy, (phonemes[^2].Accuracy + finalPhoneme.Accuracy) / 2m)
            : finalPhoneme.Accuracy;

        if (stemAverage >= 65m && suffixAccuracy < 55m)
        {
            return true;
        }

        var overallWordAccuracy = wordAccuracy ?? phonemes.Average(p => p.Accuracy);
        return overallWordAccuracy < 75m && finalPhoneme.Accuracy < 45m;
    }

    private static decimal? ComputeWeightedAverage(IReadOnlyList<(decimal Score, int Weight)> items)
    {
        if (items.Count == 0)
        {
            return null;
        }

        decimal weightedSum = 0m;
        int totalWeight = 0;
        foreach (var (score, weight) in items)
        {
            weightedSum += score * weight;
            totalWeight += weight;
        }

        return totalWeight > 0 ? Round2(weightedSum / totalWeight) : null;
    }

    private static decimal ClampScore(decimal value) =>
        Math.Clamp(Round2(value), 0m, 100m);

    private static decimal Round2(decimal value) =>
        Math.Round(value, 2, MidpointRounding.AwayFromZero);

    private static async Task<string> ReadErrorSafeAsync(StreamReader reader, CancellationToken cancellationToken)
    {
        try
        {
            return await reader.ReadToEndAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            return string.Empty;
        }
        catch (IOException)
        {
            return string.Empty;
        }
    }

    private static async Task<(byte[]? Bytes, bool ExceededCap)> ReadStreamWithCapAsync(
        Stream stream,
        int maxBytes,
        Action onCapExceeded,
        CancellationToken cancellationToken)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[16384];
        var total = 0;
        while (true)
        {
            var read = await stream.ReadAsync(buffer, cancellationToken);
            if (read == 0)
            {
                break;
            }

            total += read;
            if (total > maxBytes)
            {
                onCapExceeded();
                return (null, true);
            }

            ms.Write(buffer, 0, read);
        }

        return (ms.ToArray(), false);
    }

    private static bool TryGetProperty(JsonElement element, string name, out JsonElement value)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in element.EnumerateObject())
            {
                if (string.Equals(prop.Name, name, StringComparison.OrdinalIgnoreCase))
                {
                    value = prop.Value;
                    return true;
                }
            }
        }

        value = default;
        return false;
    }

    private static string? TryGetString(JsonElement element, string name) =>
        TryGetProperty(element, name, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString()
            : null;

    private static long? TryGetInt64(JsonElement element, string name)
    {
        if (!TryGetProperty(element, name, out var val) || val.ValueKind != JsonValueKind.Number)
        {
            return null;
        }

        return val.TryGetInt64(out var result) ? result : null;
    }

    private static decimal? TryGetDecimal(JsonElement element, string name)
    {
        if (!TryGetProperty(element, name, out var val) || val.ValueKind != JsonValueKind.Number)
        {
            return null;
        }

        return val.TryGetDecimal(out var result)
            ? result
            : (decimal.TryParse(val.GetRawText(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) ? parsed : null);
    }

    private static string TruncateForLog(string? text, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var trimmed = text.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    public void Dispose()
    {
        _concurrencyGate.Dispose();
        _ffmpegGate.Dispose();
    }
}
