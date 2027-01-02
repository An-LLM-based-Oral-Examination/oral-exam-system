using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Commands.NextQuestion;
using OralExamination.Application.Features.Practice.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Practice.Common;

internal static partial class PracticeQuestionDtoHelper
{
    private static readonly TimeSpan PreviewUrlTtl = TimeSpan.FromMinutes(5);

    [GeneratedRegex(@"^[A-Za-z0-9._-]+\.(?:webm|mp3|wav|ogg|m4a|flac)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SafeCourseAudioFileNameRegex();

    public static bool IsPart4Archetype(string? archetypeCode) =>
        archetypeCode is QuestionArchetype.OralReproduction
            or QuestionArchetype.AiRoleplay
            or QuestionArchetype.AudioPromptOral;

    public static List<Guid> ParseSelectedQuestionTypeIds(string? json)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Trim() == "[]")
        {
            return [];
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<List<Guid>>(json);
            if (parsed is null || parsed.Count == 0)
            {
                return [];
            }

            return parsed.Where(id => id != Guid.Empty).Distinct().ToList();
        }
        catch (JsonException)
        {
            return [];
        }
    }

    public static string SerializeSelectedQuestionTypeIds(IEnumerable<Guid>? ids)
    {
        var list = (ids ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        return JsonSerializer.Serialize(list);
    }

    public static bool IsValidCourseScopedPrivateAudioKey(string? objectKey, Guid courseId)
    {
        if (courseId == Guid.Empty || string.IsNullOrWhiteSpace(objectKey))
        {
            return false;
        }

        var trimmed = objectKey.Trim();
        if (trimmed.Length > 512
            || trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("..", StringComparison.Ordinal))
        {
            return false;
        }

        var expectedPrefix = $"exam-media/questions/{courseId:D}/";
        if (!trimmed.StartsWith(expectedPrefix, StringComparison.Ordinal))
        {
            return false;
        }

        var fileNameSegment = trimmed[expectedPrefix.Length..];
        return SafeCourseAudioFileNameRegex().IsMatch(fileNameSegment);
    }

    public static async Task<string?> TryCreateAudioPreviewUrlAsync(
        IStorageService? storageService,
        Guid courseId,
        string? audioObjectKey,
        CancellationToken cancellationToken)
    {
        if (storageService is null || !IsValidCourseScopedPrivateAudioKey(audioObjectKey, courseId))
        {
            return null;
        }

        try
        {
            var presigned = await storageService.CreatePresignedDownloadUrlAsync(
                audioObjectKey!.Trim(),
                PreviewUrlTtl,
                cancellationToken);
            return presigned.DownloadUrl;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }

    public static List<PracticeStudentQuestionItemDto> BuildStudentItems(ICollection<PracticeQuestionItem>? items) =>
        (items ?? [])
            .OrderBy(i => i.OrderIndex)
            .Select(i => new PracticeStudentQuestionItemDto(
                i.Id,
                i.OrderIndex,
                i.PromptText,
                i.InternalWeight))
            .ToList();

    public static async Task<PracticeQuestionDto> ToPracticeQuestionDtoAsync(
        PracticeQuestion question,
        IStorageService? storageService,
        CancellationToken cancellationToken)
    {
        var criteria = question.Rubric is not null
            ? question.Rubric.Criteria.OrderBy(c => c.OrderIndex).Select(c => c.CriterionName ?? string.Empty).ToList()
            : new List<string>();
        var audioPreviewUrl = await TryCreateAudioPreviewUrlAsync(
            storageService,
            question.CourseId,
            question.AudioObjectKey,
            cancellationToken);

        return new PracticeQuestionDto(
            question.Id,
            question.Content,
            criteria,
            question.ImageUrl,
            question.ImageDescription,
            question.QuestionTypeId,
            question.QuestionType?.Code,
            question.QuestionType?.Name,
            question.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard,
            audioPreviewUrl,
            question.AuthoringConfigJson,
            BuildStudentItems(question.Items));
    }

    public static async Task<NextQuestionDto> ToNextQuestionDtoAsync(
        PracticeQuestion question,
        int questionOrder,
        IStorageService? storageService,
        CancellationToken cancellationToken)
    {
        var criteria = question.Rubric is not null
            ? question.Rubric.Criteria.OrderBy(c => c.OrderIndex).Select(c => c.CriterionName ?? string.Empty).ToList()
            : new List<string>();
        var audioPreviewUrl = await TryCreateAudioPreviewUrlAsync(
            storageService,
            question.CourseId,
            question.AudioObjectKey,
            cancellationToken);

        return new NextQuestionDto
        {
            Id = question.Id,
            Content = question.Content,
            Difficulty = question.Difficulty,
            QuestionOrder = questionOrder,
            RubricCriteria = criteria,
            ImageUrl = question.ImageUrl,
            ImageDescription = question.ImageDescription,
            QuestionTypeId = question.QuestionTypeId,
            QuestionTypeCode = question.QuestionType?.Code,
            QuestionTypeName = question.QuestionType?.Name,
            ArchetypeCode = question.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard,
            AudioPreviewUrl = audioPreviewUrl,
            AuthoringConfigJson = question.AuthoringConfigJson,
            Items = BuildStudentItems(question.Items)
        };
    }

    public static (string ResolvedModality, string? Error) ResolveAndValidateSubmissionModalityAndItem(
        PracticeQuestion question,
        Guid? questionItemId,
        string? rawInputModality,
        string? answerText,
        Guid studentId,
        string? courseExamInputMode,
        bool allowEmptySkippedText = false,
        bool allowClozePerItem = false)
    {
        var archetype = question.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;
        if (IsPart4Archetype(archetype))
        {
            return (string.Empty,
                "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong Kho Luyện tập.");
        }

        string? normalizedRequestedModality = null;
        if (!string.IsNullOrWhiteSpace(rawInputModality))
        {
            var candidate = rawInputModality.Trim().ToUpperInvariant();
            if (candidate is not ("VOICE" or "TEXT"))
            {
                return (string.Empty,
                    "VALIDATION: INVALID_INPUT_MODALITY: Phương thức trả lời (inputModality) chỉ chấp nhận 'VOICE' hoặc 'TEXT'.");
            }

            normalizedRequestedModality = candidate;
        }

        var isStimulusMultiOral = string.Equals(
            archetype,
            QuestionArchetype.StimulusMultiOral,
            StringComparison.OrdinalIgnoreCase);
        var isOralCloze = string.Equals(
            archetype,
            QuestionArchetype.OralClozeReadAloud,
            StringComparison.OrdinalIgnoreCase);

        if (questionItemId.HasValue)
        {
            if (!isStimulusMultiOral && !(allowClozePerItem && isOralCloze))
            {
                return (string.Empty,
                    "UNPROCESSABLE: INVALID_QUESTION_ITEM: Dạng câu hỏi này không hỗ trợ nộp theo từng câu hỏi con (questionItemId).");
            }

            if (questionItemId.Value == Guid.Empty ||
                question.Items is null ||
                !question.Items.Any(i => i.Id == questionItemId.Value))
            {
                return (string.Empty,
                    "UNPROCESSABLE: INVALID_QUESTION_ITEM: Mã câu hỏi con (questionItemId) không tồn tại hoặc không thuộc câu hỏi này.");
            }
        }

        var hasItems = question.Items is { Count: > 0 };

        if (string.Equals(archetype, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
        {
            var resolved = normalizedRequestedModality ?? "VOICE";
            if (resolved == "TEXT")
            {
                if (!allowEmptySkippedText && string.IsNullOrWhiteSpace(answerText))
                {
                    return (string.Empty,
                        "VALIDATION: Nội dung câu trả lời văn bản không được để trống.");
                }

                return ("TEXT", null);
            }

            if (CourseLearningPolicyHelper.IsVoiceOnly(courseExamInputMode) &&
                !string.IsNullOrWhiteSpace(answerText) &&
                !TranscriptHelper.IsVerifiedServerTranscript(answerText, studentId))
            {
                return (string.Empty,
                    "VOICE_ONLY_MODE: Môn học này cấu hình chỉ thu giọng nói (VoiceOnly), không cho phép nhập hoặc chỉnh sửa văn bản thủ công.");
            }

            return ("VOICE", null);
        }

        if (string.Equals(archetype, QuestionArchetype.StimulusMultiOral, StringComparison.OrdinalIgnoreCase))
        {
            if (normalizedRequestedModality == "TEXT")
            {
                return (string.Empty,
                    "VOICE_ONLY_MODE: Dạng bài nói theo ngữ liệu (STIMULUS_MULTI_ORAL) bắt buộc trả lời bằng giọng nói (VOICE), không cho phép nhập văn bản (TEXT).");
            }

            if (hasItems && !questionItemId.HasValue)
            {
                return (string.Empty,
                    "UNPROCESSABLE: INVALID_QUESTION_ITEM: Câu hỏi ngữ liệu nhiều ý (STIMULUS_MULTI_ORAL) bắt buộc chỉ định questionItemId hợp lệ.");
            }

            if (CourseLearningPolicyHelper.IsVoiceOnly(courseExamInputMode) &&
                !string.IsNullOrWhiteSpace(answerText) &&
                !TranscriptHelper.IsVerifiedServerTranscript(answerText, studentId))
            {
                return (string.Empty,
                    "VOICE_ONLY_MODE: Môn học này cấu hình chỉ thu giọng nói (VoiceOnly), không cho phép nhập hoặc chỉnh sửa văn bản thủ công.");
            }

            return ("VOICE", null);
        }

        if (string.Equals(archetype, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
        {
            if (normalizedRequestedModality == "VOICE")
            {
                return (string.Empty,
                    "UNPROCESSABLE: INVALID_INPUT_MODALITY: Dạng bài viết (TEXT_WRITING) chỉ chấp nhận phương thức nhập văn bản (TEXT).");
            }

            if (!allowEmptySkippedText && string.IsNullOrWhiteSpace(answerText))
            {
                return (string.Empty,
                    "VALIDATION: Nội dung bài viết không được để trống.");
            }

            return ("TEXT", null);
        }

        // ORAL_STANDARD / SE questions: preserve 100% existing VoiceOnly & TranscriptHelper behavior
        var defaultModality = normalizedRequestedModality ?? "VOICE";
        if (CourseLearningPolicyHelper.IsVoiceOnly(courseExamInputMode) &&
            (defaultModality == "TEXT" ||
             (!string.IsNullOrWhiteSpace(answerText) && !TranscriptHelper.IsVerifiedServerTranscript(answerText, studentId))))
        {
            return (string.Empty,
                "VOICE_ONLY_MODE: Môn học này cấu hình chỉ thu giọng nói (VoiceOnly), không cho phép nhập hoặc chỉnh sửa văn bản thủ công.");
        }

        return (defaultModality, null);
    }
}
