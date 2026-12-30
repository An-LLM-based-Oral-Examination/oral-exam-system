using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank;

internal static class PracticeQuestionAuthoringHelper
{
    public static bool IsPart4Archetype(string? archetypeCode) =>
        archetypeCode is QuestionArchetype.OralReproduction
            or QuestionArchetype.AiRoleplay
            or QuestionArchetype.AudioPromptOral;

    public static async Task<(CourseQuestionType? QuestionType, string? Error)> ValidateAndResolvePracticeTypeAsync(
        IApplicationDbContext context,
        Guid courseId,
        bool isEnglishCourse,
        Guid? questionTypeId,
        Guid? cloId,
        CancellationToken cancellationToken)
    {
        if (questionTypeId == Guid.Empty)
        {
            return (null, "VALIDATION: INVALID_QUESTION_TYPE: QuestionTypeId không được là Guid.Empty.");
        }

        if (questionTypeId.HasValue)
        {
            var questionType = await context.CourseQuestionTypes
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    qt => qt.Id == questionTypeId.Value && qt.CourseId == courseId && qt.IsActive,
                    cancellationToken);

            if (questionType is null)
            {
                return (null, "VALIDATION: INVALID_QUESTION_TYPE: Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }

            if (IsPart4Archetype(questionType.ArchetypeCode))
            {
                return (null, "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong Kho Luyện tập.");
            }

            return (questionType, null);
        }

        if (isEnglishCourse)
        {
            return (null, "VALIDATION: QUESTION_TYPE_REQUIRED: Môn Tiếng Anh bắt buộc phải chọn Loại câu hỏi (Part 1–2–3) cho câu hỏi thuộc Kho Luyện tập.");
        }

        if (!cloId.HasValue || cloId.Value == Guid.Empty)
        {
            return (null, "VALIDATION: Câu hỏi bắt buộc phải gắn với một CLO đang hoạt động hoặc Loại câu hỏi của môn học.");
        }

        return (null, null);
    }

    public static (string? NormalizedAudioKey, string? NormalizedConfigJson, string? Error) ValidateAudioAndConfig(
        CourseQuestionType? questionType,
        Guid courseId,
        string? rawAudioObjectKey,
        string? rawAuthoringConfigJson)
    {
        string? normalizedAudioKey = null;
        if (!string.IsNullOrWhiteSpace(rawAudioObjectKey))
        {
            var trimmed = rawAudioObjectKey.Trim();
            if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                || trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return (null, null,
                    "VALIDATION: INVALID_AUDIO_OBJECT_KEY: Không chấp nhận đường dẫn URL công khai; chỉ chấp nhận khóa R2 riêng tư exam-media/questions/{courseId}/{32-hex}.{ext}.");
            }

            var (audioKey, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(trimmed, courseId);
            if (audioErrCode is not null)
            {
                return (null, null, $"VALIDATION: {audioErrCode}: {audioErrMsg}");
            }

            normalizedAudioKey = audioKey;
        }

        var isListeningType = questionType is not null
            && questionType.ArchetypeCode == QuestionArchetype.StimulusMultiOral
            && GenerateQuestionsFromCloCommandHandler.IsListeningQuestionType(questionType);

        if (isListeningType && string.IsNullOrWhiteSpace(normalizedAudioKey))
        {
            return (null, null,
                "VALIDATION: STIMULUS_AUDIO_REQUIRED: Câu hỏi Nghe (LISTENING_SPEAKING) bắt buộc phải đính kèm tệp âm thanh ngữ liệu (audioObjectKey) trong kho R2 riêng tư.");
        }

        var (configJson, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(rawAuthoringConfigJson);
        if (configErrCode is not null)
        {
            return (null, null, $"VALIDATION: {configErrCode}: {configErrMsg}");
        }

        return (normalizedAudioKey, configJson, null);
    }

    public static (List<PracticeQuestionItem> Items, string? EffectiveSampleAnswer, string? Error) ValidateAndBuildPracticeItems(
        Guid practiceQuestionId,
        CourseQuestionType? questionType,
        string? rawSampleAnswer,
        bool hasFollowUp,
        IReadOnlyList<ExamQuestionItemInput>? inputs,
        bool requireCompleteSampleAnswer = false)
    {
        var archetype = questionType?.ArchetypeCode;
        if (QuestionArchetype.ForbidsFollowUp(archetype) && hasFollowUp)
        {
            return ([], null,
                $"VALIDATION: ARCHETYPE_FOLLOW_UP_FORBIDDEN: Dạng bài {archetype} không hỗ trợ câu hỏi phụ (hasFollowUp bắt buộc là false).");
        }

        if (inputs is { Count: > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion })
        {
            return ([], null,
                $"VALIDATION: INVALID_QUESTION_ITEMS: Mỗi câu hỏi chỉ được phép có tối đa {QuestionAuthoringV4Validator.MaxSubItemsPerQuestion} câu hỏi con.");
        }

        var seenOrders = new HashSet<int>();
        var built = new List<PracticeQuestionItem>(inputs?.Count ?? 0);
        var now = DateTime.UtcNow;

        if (inputs is { Count: > 0 })
        {
            foreach (var input in inputs)
            {
                if (input is null)
                {
                    return ([], null, "VALIDATION: INVALID_QUESTION_ITEMS: Danh sách câu hỏi con không được chứa phần tử null.");
                }

                if (input.OrderIndex < 1)
                {
                    return ([], null, "VALIDATION: INVALID_QUESTION_ITEMS: Thứ tự câu hỏi con (orderIndex) phải lớn hơn hoặc bằng 1.");
                }

                if (!seenOrders.Add(input.OrderIndex))
                {
                    return ([], null, $"VALIDATION: INVALID_QUESTION_ITEMS: Thứ tự câu hỏi con (orderIndex = {input.OrderIndex}) bị trùng lặp.");
                }

                if (string.IsNullOrWhiteSpace(input.PromptText))
                {
                    return ([], null, $"VALIDATION: INVALID_QUESTION_ITEMS: Nội dung câu hỏi con (promptText) tại orderIndex = {input.OrderIndex} không được để trống.");
                }

                if (string.IsNullOrWhiteSpace(input.ExpectedAnswer))
                {
                    return ([], null, $"VALIDATION: INVALID_QUESTION_ITEMS: Đáp án chuẩn (expectedAnswer) tại orderIndex = {input.OrderIndex} không được để trống.");
                }

                var weight = input.InternalWeight ?? 1.0000m;
                if (weight <= 0m || weight > 999.9999m || decimal.Round(weight, 4) != weight)
                {
                    return ([], null, $"VALIDATION: INVALID_QUESTION_ITEMS: Trọng số câu hỏi con (internalWeight) tại orderIndex = {input.OrderIndex} phải > 0, <= 999.9999 và tối đa 4 chữ số thập phân.");
                }

                built.Add(new PracticeQuestionItem
                {
                    Id = Guid.NewGuid(),
                    PracticeQuestionId = practiceQuestionId,
                    OrderIndex = input.OrderIndex,
                    PromptText = input.PromptText.Trim(),
                    ExpectedAnswer = input.ExpectedAnswer.Trim(),
                    ScoringNotes = string.IsNullOrWhiteSpace(input.ScoringNotes) ? null : input.ScoringNotes.Trim(),
                    InternalWeight = Math.Round(weight, 4, MidpointRounding.AwayFromZero),
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }

            built = built.OrderBy(i => i.OrderIndex).ToList();
        }

        var effectiveSampleAnswer = rawSampleAnswer;

        if (archetype == QuestionArchetype.OralClozeReadAloud)
        {
            if (built.Count != 5 || built.Select((item, idx) => item.OrderIndex != idx + 1).Any(bad => bad))
            {
                return ([], null,
                    "VALIDATION: INVALID_QUESTION_ITEMS: Câu hỏi Part 1 Cloze (ORAL_CLOZE_READ_ALOUD) bắt buộc có đúng 5 câu hỏi con đánh số liên tiếp từ 1 đến 5.");
            }

            if (string.IsNullOrWhiteSpace(effectiveSampleAnswer))
            {
                if (requireCompleteSampleAnswer)
                {
                    return ([], null,
                        "VALIDATION: INVALID_CLOZE_KEY: Câu hỏi Part 1 Cloze bắt buộc có SampleAnswer chứa khối [Key: (1) ..., (5) ...] khớp 5 câu hỏi con.");
                }

                effectiveSampleAnswer = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
                    null,
                    built.Select(i => i.ExpectedAnswer));
            }
            else
            {
                var extractedWords = ClozeTargetWordsExtractor.ExtractTargetWords(effectiveSampleAnswer);
                if (extractedWords.Count != built.Count ||
                    !extractedWords.Zip(built, (w, item) => string.Equals(w.Trim(), item.ExpectedAnswer.Trim(), StringComparison.OrdinalIgnoreCase)).All(ok => ok))
                {
                    return ([], null,
                        "VALIDATION: INVALID_CLOZE_KEY: SampleAnswer của câu hỏi Part 1 Cloze phải chứa khối [Key: (1) ..., (5) ...] khớp chính xác thứ tự 5 đáp án của items[].");
                }
            }
        }
        else if (archetype == QuestionArchetype.StimulusMultiOral)
        {
            if (built.Count == 0)
            {
                return ([], null,
                    "VALIDATION: INVALID_QUESTION_ITEMS: Câu hỏi ngữ liệu nhiều ý (STIMULUS_MULTI_ORAL) bắt buộc phải có ít nhất 1 câu hỏi con trong items[].");
            }
        }

        return (built, effectiveSampleAnswer, null);
    }

    public static string? ValidatePersistedPracticeQuestionBeforeApprove(PracticeQuestion pq)
    {
        if (pq.QuestionType is not null && IsPart4Archetype(pq.QuestionType.ArchetypeCode))
        {
            return "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 không được phép phê duyệt vào Kho Luyện tập.";
        }

        if (pq.QuestionType is not null)
        {
            var (_, _, audioConfigErr) = ValidateAudioAndConfig(
                pq.QuestionType,
                pq.CourseId,
                pq.AudioObjectKey,
                pq.AuthoringConfigJson);
            if (audioConfigErr is not null)
            {
                return audioConfigErr;
            }

            if (QuestionArchetype.ForbidsFollowUp(pq.QuestionType.ArchetypeCode) && pq.HasFollowUp)
            {
                return $"VALIDATION: ARCHETYPE_FOLLOW_UP_FORBIDDEN: Dạng bài {pq.QuestionType.ArchetypeCode} không hỗ trợ câu hỏi phụ.";
            }

            var orderedItems = (pq.Items ?? []).OrderBy(i => i.OrderIndex).ToList();
            if (pq.QuestionType.ArchetypeCode == QuestionArchetype.OralClozeReadAloud)
            {
                if (orderedItems.Count != 5 || orderedItems.Where((item, idx) => item.OrderIndex != idx + 1).Any())
                {
                    return "VALIDATION: INVALID_QUESTION_ITEMS: Câu hỏi Part 1 Cloze bắt buộc có đúng 5 câu hỏi con đánh số 1..5.";
                }

                var extractedWords = ClozeTargetWordsExtractor.ExtractTargetWords(pq.SampleAnswer);
                if (extractedWords.Count != 5 ||
                    !extractedWords.Zip(orderedItems, (w, item) => string.Equals(w.Trim(), item.ExpectedAnswer.Trim(), StringComparison.OrdinalIgnoreCase)).All(ok => ok))
                {
                    return "VALIDATION: INVALID_CLOZE_KEY: SampleAnswer của câu hỏi Part 1 Cloze phải chứa [Key: ...] khớp 5 đáp án con.";
                }
            }
            else if (pq.QuestionType.ArchetypeCode == QuestionArchetype.StimulusMultiOral && orderedItems.Count == 0)
            {
                return "VALIDATION: INVALID_QUESTION_ITEMS: Câu hỏi STIMULUS_MULTI_ORAL bắt buộc có ít nhất 1 câu hỏi con.";
            }
        }

        return null;
    }
}
