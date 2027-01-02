using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Common;

public static class WebCloze
{
    // Authoring may store the actual target in PromptText.
    public static List<PracticeStudentQuestionItemDto> Mask(string? archetype, List<PracticeStudentQuestionItemDto> items) =>
        archetype == QuestionArchetype.OralClozeReadAloud
            ? items.Select(i => i with { PromptText = $"Đọc từ ở ô {i.OrderIndex}" }).ToList()
            : items;

    public static bool Valid(byte[]? data) => data is { Length: >= 256 and <= 1048576 }
        && (data.AsSpan().StartsWith(new byte[] { 0x1a, 0x45, 0xdf, 0xa3 })
            || data.AsSpan().StartsWith("OggS"u8) || data.AsSpan().StartsWith("RIFF"u8)
            || data.AsSpan(4).StartsWith("ftyp"u8));

    public static string FileName(byte[] data) => data[0] switch
    {
        0x1a => "word.webm", (byte)'O' => "word.ogg", (byte)'R' => "word.wav", _ => "word.mp4"
    };

    public static async Task<(decimal Score, string Feedback, string CotTrace, bool Review)> GradeAsync(
        PracticeQuestion question, PracticeQuestionItem? item, string? transcript, string? modality,
        byte[]? audio, string? course, string? groups, IPronunciationAssessmentService? service, CancellationToken ct)
    {
        if (item is null || audio is null)
        {
            var legacy = ClozeAnswerGradingHelper.Evaluate(question, item, transcript, modality);
            return (legacy.Score, legacy.Feedback, legacy.CotTrace, false);
        }
        var rule = SlotPresentationRules.ReadGroups(groups)?.FirstOrDefault(g => g.Code == "CLOZE")
            ?? new ItemGroupRule("CLOZE", "Điền từ", 1, 1);
        var word = item.ExpectedAnswer.Trim();
        PronunciationAssessmentSnapshot? snapshot = null;
        string? failure = null;
        if (service?.IsEnabledForCourse(course) == true)
        {
            try
            {
                var assessment = await service.AssessDetailedAsync(new(audio, FileName(audio), course,
                    QuestionArchetype.OralClozeReadAloud, word, true), ct);
                snapshot = assessment.Snapshot;
                failure = assessment.FailureReason;
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                failure = "Không đánh giá được phát âm.";
            }
        }
        var reading = WordReadingPolicy.Evaluate(word, item.OrderIndex, transcript, null, rule, snapshot);
        var (review, feedback) = WordReadingPolicy.EvaluateAutoApproval(reading, rule, snapshot, failure, word);
        var message = $"Ô {item.OrderIndex} · {word} — {reading.Feedback}";
        if (snapshot is not null) message += $" Phát âm: {snapshot.PronunciationScore:0.#}/100.";
        if (review) message += " Cần nghe lại để xác nhận.";
        return (reading.ContentScore ?? 0m, message, feedback, review);
    }
}
