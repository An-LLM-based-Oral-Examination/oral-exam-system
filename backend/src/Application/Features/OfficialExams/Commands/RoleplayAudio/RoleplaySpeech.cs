using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;

public static class RoleplaySpeech
{
    private const int MaxBytes = 4 * 1024 * 1024;
    private const string EnglishVoice = "en-US-JennyNeural";

    private static string Prefix(Guid ticketId, Guid submissionId) =>
        $"official-exams/{ticketId:D}/roleplay/{submissionId:D}";

    public static async Task<string> SynthesizeAsync(ITextToSpeechService tts, IStorageService storage,
        Guid ticketId, Guid submissionId, string text, bool slow, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
            budget.CancelAfter(TimeSpan.FromSeconds(5));
            SpeechSynthesisResult speech;
            try
            {
                speech = await tts.SynthesizeSpeechAsync(text, EnglishVoice, slow ? 0.8 : 1.0, budget.Token)
                    .WaitAsync(budget.Token);
            }
            catch (Exception ex) when (attempt == 0 && !ct.IsCancellationRequested &&
                ex is OperationCanceledException or TimeoutException or HttpRequestException or IOException)
            {
                continue;
            }

            var extension = speech.ContentType switch
            {
                "audio/mpeg" or "audio/mp3" => "mp3",
                "audio/wav" or "audio/x-wav" => "wav",
                _ => throw new InvalidDataException("Unsupported speech format.")
            };
            if (speech.AudioBytes.Length is 0 or > MaxBytes)
                throw new InvalidDataException("Invalid speech size.");
            var key = $"{Prefix(ticketId, submissionId)}.{extension}";
            using var stream = new MemoryStream(speech.AudioBytes, writable: false);
            await storage.UploadFileAsync(stream, key, speech.ContentType).WaitAsync(TimeSpan.FromSeconds(4), ct);
            return key;
        }
    }

    internal static async Task<(string AudioBase64, string ContentType)> ReadAsync(
        IStorageService storage, Guid ticketId, Guid submissionId, string key, CancellationToken ct)
    {
        var prefix = Prefix(ticketId, submissionId);
        var type = key == $"{prefix}.mp3" ? "audio/mpeg" : key == $"{prefix}.wav" ? "audio/wav" :
            throw new InvalidDataException("Invalid speech reference.");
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
