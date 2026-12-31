using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.QuestionBank;

public static class QuestionAuthoringV4Validator
{
    public const int MaxAuthoringConfigJsonBytes = 8 * 1024;
    public const int MaxSubItemsPerQuestion = 20;
    public const int MaxAudioObjectKeyLength = 500;

    private static readonly Regex CourseAudioFileNameRegex = new(
        @"\A[0-9a-fA-F]{32}\.(webm|mp3|wav|ogg|m4a|flac)\z",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(500));

    public static bool IsCourseScopedQuestionAudioKey(string? objectKey, Guid courseId)
    {
        if (courseId == Guid.Empty || string.IsNullOrEmpty(objectKey) || objectKey.Length > MaxAudioObjectKeyLength)
        {
            return false;
        }

        var expectedPrefix = $"exam-media/questions/{courseId:D}/";
        if (!objectKey.StartsWith(expectedPrefix, StringComparison.Ordinal))
        {
            return false;
        }

        var fileNameSegment = objectKey[expectedPrefix.Length..];
        try
        {
            return CourseAudioFileNameRegex.IsMatch(fileNameSegment);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    public static (string? NormalizedKey, string? ErrorCode, string? ErrorMessage) ValidateAudioObjectKey(string? rawKey, Guid courseId)
    {
        if (string.IsNullOrWhiteSpace(rawKey))
        {
            return (null, null, null);
        }

        var trimmed = rawKey.Trim();
        if (!IsCourseScopedQuestionAudioKey(trimmed, courseId))
        {
            return (null,
                "INVALID_AUDIO_OBJECT_KEY",
                "Khóa tệp âm thanh (audioObjectKey) không hợp lệ: chỉ chấp nhận object key R2 riêng tư thuộc đúng môn học theo định dạng exam-media/questions/{courseId}/{32-hex}.{webm|mp3|wav|ogg|m4a|flac}.");
        }

        return (trimmed, null, null);
    }

    public static (string? NormalizedJson, string? ErrorCode, string? ErrorMessage) ValidateAuthoringConfigJson(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return (null, null, null);
        }

        var trimmed = rawJson.Trim();
        if (Encoding.UTF8.GetByteCount(trimmed) > MaxAuthoringConfigJsonBytes)
        {
            return (null,
                "INVALID_AUTHORING_CONFIG_JSON",
                "Cấu hình authoringConfigJson vượt quá giới hạn tối đa 8 KB.");
        }

        try
        {
            using var doc = JsonDocument.Parse(trimmed);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null,
                    "INVALID_AUTHORING_CONFIG_JSON",
                    "Cấu hình authoringConfigJson phải là đối tượng JSON hợp lệ.");
            }
        }
        catch (JsonException)
        {
            return (null,
                "INVALID_AUTHORING_CONFIG_JSON",
                "Cấu hình authoringConfigJson không đúng cú pháp JSON hợp lệ.");
        }

        return (trimmed, null, null);
    }

    public static (List<ExamQuestionItem> Items, string? ErrorCode, string? ErrorMessage) ValidateAndBuildItems(
        Guid examQuestionId,
        Guid courseId,
        IReadOnlyList<ExamQuestionItemInput>? inputs)
    {
        if (inputs is null || inputs.Count == 0)
        {
            return ([], null, null);
        }

        if (inputs.Count > MaxSubItemsPerQuestion)
        {
            return ([],
                "INVALID_QUESTION_ITEMS",
                $"Mỗi câu hỏi chỉ được phép có tối đa {MaxSubItemsPerQuestion} câu hỏi con.");
        }

        var seenOrders = new HashSet<int>();
        var built = new List<ExamQuestionItem>(inputs.Count);

        foreach (var input in inputs)
        {
            if (input is null)
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    "Danh sách câu hỏi con không được chứa phần tử null.");
            }

            if (input.OrderIndex < 1)
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    "Thứ tự câu hỏi con (orderIndex) phải lớn hơn hoặc bằng 1.");
            }

            if (!seenOrders.Add(input.OrderIndex))
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    $"Thứ tự câu hỏi con (orderIndex = {input.OrderIndex}) bị trùng lặp trong cùng câu hỏi.");
            }

            if (string.IsNullOrWhiteSpace(input.PromptText))
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    $"Nội dung câu hỏi con (promptText) tại orderIndex = {input.OrderIndex} không được để trống.");
            }

            var weight = input.InternalWeight ?? 1.00m;
            if (weight <= 0m || weight > 999.99m || !RubricNormalization.HasValidScorePrecision(weight))
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    $"Trọng số câu hỏi con (internalWeight) tại orderIndex = {input.OrderIndex} phải > 0, <= 999.99 và tối đa 2 chữ số thập phân.");
            }

            var (ttsKey, ttsErrCode, _) = ValidateAudioObjectKey(input.PromptTtsAudioKey, courseId);
            if (ttsErrCode is not null)
            {
                return ([],
                    "INVALID_QUESTION_ITEMS",
                    $"Khóa audio TTS (promptTtsAudioKey) tại orderIndex = {input.OrderIndex} không hợp lệ hoặc không thuộc môn học này.");
            }

            built.Add(new ExamQuestionItem
            {
                Id = Guid.NewGuid(),
                ExamQuestionId = examQuestionId,
                OrderIndex = input.OrderIndex,
                PromptText = input.PromptText.Trim(),
                ExpectedAnswer = string.IsNullOrWhiteSpace(input.ExpectedAnswer) ? null : input.ExpectedAnswer.Trim(),
                ScoringNotes = string.IsNullOrWhiteSpace(input.ScoringNotes) ? null : input.ScoringNotes.Trim(),
                InternalWeight = Math.Round(weight, 2, MidpointRounding.AwayFromZero),
                PromptTtsAudioKey = ttsKey
            });
        }

        return (built.OrderBy(i => i.OrderIndex).ToList(), null, null);
    }
}
