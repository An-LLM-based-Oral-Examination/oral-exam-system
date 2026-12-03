using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record TicketMediaPreCacheBundle(
    IReadOnlyList<KioskMediaPreCacheItemDto> MediaPreCache,
    IReadOnlyDictionary<Guid, StoragePresignedDownloadResult> QuestionAudioUrls,
    IReadOnlyDictionary<Guid, StoragePresignedDownloadResult> ItemTtsAudioUrls)
{
    public static readonly TicketMediaPreCacheBundle Empty = new(
        [],
        new Dictionary<Guid, StoragePresignedDownloadResult>(),
        new Dictionary<Guid, StoragePresignedDownloadResult>());
}

/// <summary>
/// Cấp Presigned GET URL ngắn hạn (TTL = 5 phút) từ Private R2 bucket cho Lobby Kiosk Pre-Cache &amp; Refresh (MF-04 v4.1).
/// Tuyệt đối không tạo/lưu public URL cho audio đề thi và chỉ ký các key nằm đúng namespace môn học của câu hỏi (Defense-in-Depth chống IDOR R2).
/// </summary>
public static class TicketMediaPreCacheHelper
{
    public const string StimulusAudioKind = "STIMULUS_AUDIO";
    public const string ItemTtsAudioKind = "ITEM_TTS_AUDIO";

    public static bool IsCourseScopedQuestionAudioKey(string? objectKey, Guid courseId) =>
        QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(objectKey?.Trim(), courseId);

    public static async Task<TicketMediaPreCacheBundle> BuildFromExamSetQuestionsAsync(
        IStorageService? storageService,
        IReadOnlyList<ExamSetQuestion> examSetQuestions,
        CancellationToken cancellationToken)
    {
        if (storageService is null || examSetQuestions.Count == 0)
        {
            return TicketMediaPreCacheBundle.Empty;
        }

        var expiresIn = TimeSpan.FromMinutes(OfficialExamRules.KioskMediaPreCacheUrlLifetimeMinutes);
        var mediaItems = new List<KioskMediaPreCacheItemDto>();
        var questionUrls = new Dictionary<Guid, StoragePresignedDownloadResult>();
        var itemUrls = new Dictionary<Guid, StoragePresignedDownloadResult>();

        foreach (var esq in examSetQuestions.OrderBy(q => q.OrderIndex))
        {
            var question = esq.ExamQuestion;
            if (question is null)
            {
                continue;
            }

            if (!string.IsNullOrWhiteSpace(question.AudioObjectKey))
            {
                var objectKey = question.AudioObjectKey.Trim();
                if (IsCourseScopedQuestionAudioKey(objectKey, question.CourseId))
                {
                    var signed = await storageService.CreatePresignedDownloadUrlAsync(objectKey, expiresIn, cancellationToken);
                    questionUrls[question.Id] = signed;
                    mediaItems.Add(new KioskMediaPreCacheItemDto(
                        QuestionId: question.Id,
                        QuestionItemId: null,
                        MediaKind: StimulusAudioKind,
                        ObjectKey: signed.ObjectKey,
                        DownloadUrl: signed.DownloadUrl,
                        ExpiresAt: signed.ExpiresAt));
                }
            }

            if (question.Items is { Count: > 0 })
            {
                foreach (var item in question.Items.OrderBy(i => i.OrderIndex))
                {
                    if (string.IsNullOrWhiteSpace(item.PromptTtsAudioKey))
                    {
                        continue;
                    }

                    var ttsKey = item.PromptTtsAudioKey.Trim();
                    if (!IsCourseScopedQuestionAudioKey(ttsKey, question.CourseId))
                    {
                        continue;
                    }

                    var signed = await storageService.CreatePresignedDownloadUrlAsync(ttsKey, expiresIn, cancellationToken);
                    itemUrls[item.Id] = signed;
                    mediaItems.Add(new KioskMediaPreCacheItemDto(
                        QuestionId: question.Id,
                        QuestionItemId: item.Id,
                        MediaKind: ItemTtsAudioKind,
                        ObjectKey: signed.ObjectKey,
                        DownloadUrl: signed.DownloadUrl,
                        ExpiresAt: signed.ExpiresAt));
                }
            }
        }

        return new TicketMediaPreCacheBundle(mediaItems, questionUrls, itemUrls);
    }

    public static async Task<TicketMediaPreCacheBundle> BuildForExamSetAsync(
        IApplicationDbContext context,
        IStorageService? storageService,
        Guid examSetId,
        CancellationToken cancellationToken)
    {
        if (storageService is null || examSetId == Guid.Empty)
        {
            return TicketMediaPreCacheBundle.Empty;
        }

        var examSetQuestions = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.ExamQuestion)
                .ThenInclude(q => q.Items)
            .AsSplitQuery()
            .Where(esq => esq.ExamSetId == examSetId && esq.ExamQuestion != null)
            .OrderBy(esq => esq.OrderIndex)
            .ToListAsync(cancellationToken);

        return await BuildFromExamSetQuestionsAsync(storageService, examSetQuestions, cancellationToken);
    }
}
