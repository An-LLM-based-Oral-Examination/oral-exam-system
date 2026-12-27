using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class PaperBankRules
{
    public static async Task<List<BankPromotionCandidate>> Candidates(IApplicationDbContext db, Guid paperId, CancellationToken ct)
    {
        var paper = await db.ExamSets.AsNoTracking()
            .Include(x => x.ExamSetQuestions)
                .ThenInclude(x => x.ExamQuestion)
                    .ThenInclude(q => q.Items)
            .AsSplitQuery()
            .SingleAsync(x => x.Id == paperId, ct);
        if (paper.Status is not (ExamSetStatus.Official or ExamSetStatus.HandedOver)) return [];
        var bank = await db.ExamQuestions.AsNoTracking()
            .Where(x => x.CourseId == paper.CourseId && !x.IsPaperCopy && x.IsActive && !x.IsDeleted &&
                x.ApprovalStatus == ApprovalStatus.Approved && (x.BankCurationStatus == BankCurationStatus.BankReady || x.BankCurationStatus == BankCurationStatus.CuratedIntoBank))
            .Select(x => new
            {
                x.Id,
                x.OriginQuestionId,
                x.Title,
                x.Content,
                x.AudioObjectKey,
                Items = x.Items
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .Select(i => new { i.PromptText, i.ExpectedAnswer })
                    .ToList()
            })
            .ToListAsync(ct);
        var pendingPeers = await db.ExamQuestions.AsNoTracking()
            .Where(x => x.CourseId == paper.CourseId && !x.IsPaperCopy && !x.IsDeleted &&
                x.BankCurationStatus == BankCurationStatus.PendingCuration && x.ApprovalStatus != ApprovalStatus.Rejected)
            .Select(x => new
            {
                x.Id,
                x.OriginQuestionId,
                x.Title,
                x.Content,
                x.AudioObjectKey,
                Items = x.Items
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .Select(i => new { i.PromptText, i.ExpectedAnswer })
                    .ToList()
            })
            .ToListAsync(ct);
        var comparisonPool = bank.Concat(pendingPeers)
            .Select(x =>
            {
                var normalizedAudioKey = ExamSimilarityRules.NormalizeAudioObjectKey(x.AudioObjectKey);
                var text = ExamSimilarityRules.BuildComparisonText(
                    x.Title,
                    x.Content,
                    x.Items.Select(i => ((string?)i.PromptText, i.ExpectedAnswer)),
                    normalizedAudioKey);
                return new
                {
                    Row = x,
                    CanonicalId = x.OriginQuestionId ?? x.Id,
                    NormalizedAudioKey = normalizedAudioKey,
                    Grams = TrigramSimilarityCalculator.ExtractTrigrams(text)
                };
            })
            .ToList();
        var result = new List<BankPromotionCandidate>();
        foreach (var q in paper.ExamSetQuestions.Where(x => !x.IsBankQuestion))
        {
            var source = q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId;
            // Also exclude a previously published or already-curated source (including in-place curated entries later deactivated).
            if (bank.Any(x => (x.OriginQuestionId ?? x.Id) == source) || await db.ExamQuestions.AsNoTracking().AnyAsync(x =>
                    x.OriginQuestionId == source
                    || (x.Id == source && (
                        x.BankCurationStatus == BankCurationStatus.ExcludedFromBank
                        || x.BankCurationStatus == BankCurationStatus.CuratedIntoBank
                        || x.CuratedAt != null)), ct)) continue;
            var candidateAudioKey = ExamSimilarityRules.NormalizeAudioObjectKey(q.ExamQuestion.AudioObjectKey);
            var candidateText = ExamSimilarityRules.BuildComparisonText(
                q.ExamQuestion.Title,
                q.ExamQuestion.Content,
                q.ExamQuestion.Items
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .Select(i => ((string?)i.PromptText, i.ExpectedAnswer)),
                candidateAudioKey);
            var grams = TrigramSimilarityCalculator.ExtractTrigrams(candidateText);
            var match = comparisonPool
                .Where(x => x.Row.Id != source && x.CanonicalId != source)
                .Select(x =>
                {
                    var similarity = candidateAudioKey is not null && string.Equals(candidateAudioKey, x.NormalizedAudioKey, StringComparison.Ordinal)
                        ? 1.0m
                        : TrigramSimilarityCalculator.CalculateSimilarity(grams, x.Grams);
                    return new
                    {
                        x.Row,
                        Percent = TrigramSimilarityCalculator.ToSimilarityPercent(similarity)
                    };
                })
                .OrderByDescending(x => x.Percent).ThenBy(x => x.Row.Id).FirstOrDefault();
            var percent = match?.Percent ?? 0;
            result.Add(new(q.ExamQuestionId, source, q.ExamQuestion.Title, percent, ExamSimilarityRules.Band(percent),
                percent >= 80 ? "DO_NOT_ADD_RECOMMENDED" : percent >= 70 ? "PREFER_EXISTING" : percent >= 50 ? "REVIEW_MATCH" : "CAN_ADD",
                match?.Row.Id, match?.Row.Title, match?.Row.Content));
        }
        return result;
    }
}
