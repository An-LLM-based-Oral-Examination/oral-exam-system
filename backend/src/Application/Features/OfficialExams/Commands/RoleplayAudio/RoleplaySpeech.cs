using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;

public static class RoleplaySpeech
{
    private const int MaxBytes = 4 * 1024 * 1024;
    private const string EnglishVoice = "en-US-JennyNeural";

    private static string Prefix(Guid ticketId, Guid submissionId) =>
        $"official-exams/{ticketId:D}/roleplay/{submissionId:D}";

    internal static async Task QueueUnusedAsync(IApplicationDbContext db, Guid ticketId, Guid submissionId,
        string? key, DateTime now, CancellationToken ct)
    {
        if (GetContentType(ticketId, submissionId, key) is null) return;
        if (await db.ExamQuestionSubmissions.AsNoTracking().AnyAsync(s =>
                s.TicketId == ticketId && (s.AudioObjectKey == key || s.GeneratedFollowUpAudioObjectKey == key), ct)) return;
        if (await db.PendingRecordingDeletions.AnyAsync(p => p.ObjectKey == key, ct)) return;
        db.PendingRecordingDeletions.Add(new PendingRecordingDeletion
        {
            Id = Guid.NewGuid(), ObjectKey = key!, DeleteAfterUtc = now
        });
        await db.SaveChangesAsync(ct);
    }

    public static async Task<string> SynthesizeAsync(ITextToSpeechService tts, IStorageService storage,
        Guid ticketId, Guid submissionId, string text, bool slow, CancellationToken ct,
        Action? onSynthesisRetry = null, int retryAttempt = 0)
    {
        if (retryAttempt is < 0 or > 2) throw new ArgumentOutOfRangeException(nameof(retryAttempt));
        for (var attempt = 0; ; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
            budget.CancelAfter(TimeSpan.FromSeconds(5));
            SpeechSynthesisResult speech;
            string extension;
            try
            {
                speech = await tts.SynthesizeSpeechAsync(text, EnglishVoice, slow ? 0.8 : 1.0, budget.Token)
                    .WaitAsync(budget.Token);
                extension = speech.ContentType switch
                {
                    "audio/mpeg" or "audio/mp3" => "mp3",
                    "audio/wav" or "audio/x-wav" => "wav",
                    _ => throw new InvalidDataException("Unsupported speech format.")
                };
                if (speech.AudioBytes.Length is 0 or > MaxBytes)
                    throw new InvalidDataException("Invalid speech size.");
            }
            catch (Exception ex) when (attempt == 0 && !ct.IsCancellationRequested &&
                ex is OperationCanceledException or TimeoutException or HttpRequestException or IOException
                    or InvalidDataException or InvalidOperationException)
            {
                onSynthesisRetry?.Invoke();
                continue;
            }

            // Upload only the validated rendering. A storage failure must not generate a new reply.
            // An upload may outlive WaitAsync. Its eventual completion or deletion must
            // never overwrite or remove the clip published by a newer attempt.
            var suffix = retryAttempt == 0 ? "" : $"-retry-{retryAttempt}";
            var key = $"{Prefix(ticketId, submissionId)}{suffix}.{extension}";
            using var stream = new MemoryStream(speech.AudioBytes, writable: false);
            await storage.UploadFileAsync(stream, key, speech.ContentType).WaitAsync(TimeSpan.FromSeconds(4), ct);
            return key;
        }
    }

    internal static string? GetContentType(Guid ticketId, Guid submissionId, string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) return null;
        var prefix = Prefix(ticketId, submissionId);
        if (!key.StartsWith(prefix, StringComparison.Ordinal)) return null;
        return key[prefix.Length..] switch
        {
            ".mp3" or "-retry-1.mp3" or "-retry-2.mp3" => "audio/mpeg",
            ".wav" or "-retry-1.wav" or "-retry-2.wav" => "audio/wav",
            _ => null
        };
    }

    internal static async Task<(string AudioBase64, string ContentType)> ReadAsync(
        IStorageService storage, Guid ticketId, Guid submissionId, string key, CancellationToken ct)
    {
        var type = GetContentType(ticketId, submissionId, key)
            ?? throw new InvalidDataException("Invalid speech reference.");
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(TimeSpan.FromSeconds(5));
        await using var stream = await storage.OpenReadStreamAsync(key, budget.Token).WaitAsync(budget.Token);
        using var bytes = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(buffer.AsMemory(), budget.Token)) > 0)
        {
            if (bytes.Length + read > MaxBytes) throw new InvalidDataException("Invalid speech size.");
            bytes.Write(buffer, 0, read);
        }
        if (bytes.Length == 0) throw new InvalidDataException("Empty speech.");
        return (Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length), type);
    }
}
