using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class ExamSimilarityRules
{
    public static string Band(decimal percent) => percent >= 80 ? "VERY_HIGH" : percent >= 70 ? "HIGH" : percent >= 50 ? "MODERATE" : "LOW";

    internal static string? NormalizeAudioObjectKey(string? audioObjectKey) =>
        string.IsNullOrWhiteSpace(audioObjectKey)
            ? null
            : audioObjectKey.Trim().ToLowerInvariant();

    internal static string? BuildAudioFingerprintToken(string? normalizedAudioObjectKey)
    {
        if (string.IsNullOrWhiteSpace(normalizedAudioObjectKey))
        {
            return null;
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"audio-key:{normalizedAudioObjectKey}"));
        return Convert.ToHexString(hash[..8]).ToLowerInvariant();
    }

    internal static string BuildPromptText(
        string? content,
        IEnumerable<string?>? itemPrompts,
        string? normalizedAudioObjectKey)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(content))
        {
            parts.Add(content.Trim());
        }

        if (itemPrompts is not null)
        {
            foreach (var prompt in itemPrompts)
            {
                if (!string.IsNullOrWhiteSpace(prompt))
                {
                    parts.Add(prompt.Trim());
                }
            }
        }

        var audioToken = BuildAudioFingerprintToken(normalizedAudioObjectKey);
        if (!string.IsNullOrWhiteSpace(audioToken))
        {
            parts.Add(audioToken);
        }

        return string.Join(' ', parts);
    }

    internal static string BuildAnswerText(
        string? sampleAnswer,
        IEnumerable<string?>? itemExpectedAnswers)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(sampleAnswer))
        {
            parts.Add(sampleAnswer.Trim());
        }

        if (itemExpectedAnswers is not null)
        {
            foreach (var expected in itemExpectedAnswers)
            {
                if (!string.IsNullOrWhiteSpace(expected))
                {
                    parts.Add(expected.Trim());
                }
            }
        }

        return string.Join(' ', parts);
    }

    internal static string BuildComparisonText(
        string? title,
        string? content,
        IEnumerable<(string? PromptText, string? ExpectedAnswer)>? items,
        string? normalizedAudioObjectKey,
        string? sampleAnswer = null)
    {
        var parts = new List<string>();
        var baseText = TrigramSimilarityCalculator.ComposeQuestionText(title, content);
        if (!string.IsNullOrWhiteSpace(baseText))
        {
            parts.Add(baseText);
        }

        if (!string.IsNullOrWhiteSpace(sampleAnswer))
        {
            parts.Add(sampleAnswer.Trim());
        }

        if (items is not null)
        {
            foreach (var (promptText, expectedAnswer) in items)
            {
                if (!string.IsNullOrWhiteSpace(promptText))
                {
                    parts.Add(promptText.Trim());
                }

                if (!string.IsNullOrWhiteSpace(expectedAnswer))
                {
                    parts.Add(expectedAnswer.Trim());
                }
            }
        }

        var audioToken = BuildAudioFingerprintToken(normalizedAudioObjectKey);
        if (!string.IsNullOrWhiteSpace(audioToken))
        {
            parts.Add(audioToken);
        }

        return string.Join(' ', parts);
    }

    internal static string BuildText(ExamQuestion question)
    {
        var orderedItems = question.Items
            .OrderBy(i => i.OrderIndex)
            .ThenBy(i => i.Id)
            .Select(i => ((string?)i.PromptText, i.ExpectedAnswer));
        return BuildComparisonText(
            question.Title,
            question.Content,
            orderedItems,
            NormalizeAudioObjectKey(question.AudioObjectKey),
            question.SampleAnswer);
    }

    public static async Task<PaperSimilarityReport> Report(IApplicationDbContext db, Guid id, CancellationToken ct)
    {
        var paper = await db.ExamSets.AsNoTracking()
            .Include(x => x.ExamSetQuestions)
                .ThenInclude(x => x.ExamQuestion)
                    .ThenInclude(q => q.Items)
            .AsSplitQuery()
            .SingleAsync(x => x.Id == id, ct);

        var current = paper.ExamSetQuestions
            .OrderBy(x => x.OrderIndex).ThenBy(x => x.ExamQuestionId)
            .Select(q =>
            {
                var orderedItems = q.ExamQuestion.Items
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .ToList();
                var normalizedAudioKey = NormalizeAudioObjectKey(q.ExamQuestion.AudioObjectKey);
                var promptText = BuildPromptText(
                    q.ExamQuestion.Content,
                    orderedItems.Select(i => i.PromptText),
                    normalizedAudioKey);
                var answerText = BuildAnswerText(
                    q.ExamQuestion.SampleAnswer,
                    orderedItems.Select(i => i.ExpectedAnswer));

                return new
                {
                    q.ExamQuestionId,
                    q.OrderIndex,
                    Source = q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId,
                    Grams = TrigramSimilarityCalculator.ExtractTrigrams(promptText),
                    AnswerText = answerText,
                    NormalizedAudioKey = normalizedAudioKey
                };
            }).ToList();

        var empty = new PaperSimilarityReport(id, 0, current.Select(q => new PaperQuestionSimilarity(q.ExamQuestionId, q.OrderIndex, 0, Band(0), [])).ToList());
        if (current.Count == 0) return empty;

        var latestSessionBySet = (await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => ss.ExamSet.CourseId == paper.CourseId && ss.RevokedAt == null && ss.Session.Status != "cancelled")
            .Select(ss => new
            {
                ss.ExamSetId,
                ss.SessionId,
                SessionTitle = ss.Session.Title,
                SemesterCode = ss.Semester.Code,
                ss.HandedOverAt
            })
            .ToListAsync(ct))
            .GroupBy(x => x.ExamSetId)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.HandedOverAt).First());

        var comparisons = await db.ExamSetQuestions.AsNoTracking()
            .Where(x => x.ExamSetId != id
                && x.ExamSet.CourseId == paper.CourseId
                && x.ExamSet.IsActive
                && x.ExamSet.Status == ExamSetStatus.Official)
            .Select(x => new
            {
                Source = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamQuestionId,
                x.OrderIndex,
                x.ExamSetId,
                x.ExamSet.SetCode,
                x.ExamQuestion.Title,
                x.ExamQuestion.Content,
                x.ExamQuestion.SampleAnswer,
                x.ExamQuestion.AudioObjectKey,
                Items = x.ExamQuestion.Items
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .Select(i => new { i.PromptText, i.ExpectedAnswer })
                    .ToList()
            })
            .ToListAsync(ct);

        var indexed = comparisons.Select(x =>
        {
            var normalizedAudioKey = NormalizeAudioObjectKey(x.AudioObjectKey);
            var promptText = BuildPromptText(
                x.Content,
                x.Items.Select(i => i.PromptText),
                normalizedAudioKey);
            var answerText = BuildAnswerText(
                x.SampleAnswer,
                x.Items.Select(i => i.ExpectedAnswer));
            return new
            {
                Row = x,
                Grams = TrigramSimilarityCalculator.ExtractTrigrams(promptText),
                AnswerText = answerText,
                NormalizedAudioKey = normalizedAudioKey
            };
        }).ToList();
        var answerGrams = new Dictionary<Guid, HashSet<string>>();

        PaperSimilarityReport? best = null;
        decimal bestScore = -1;
        foreach (var group in indexed.GroupBy(x => x.Row.ExamSetId).OrderBy(x => x.First().Row.SetCode, StringComparer.Ordinal).ThenBy(x => x.Key))
        {
            ct.ThrowIfCancellationRequested();
            var other = group.OrderBy(x => x.Row.OrderIndex).ThenBy(x => x.Row.ExamQuestionId).ToList();
            var size = Math.Max(current.Count, other.Count);
            var weights = new decimal[size, size];
            for (var i = 0; i < current.Count; i++)
            for (var j = 0; j < other.Count; j++)
                weights[i, j] = QuestionPercent(current[i].Grams, other[j].Grams,
                    () => Answer(current[i].ExamQuestionId, current[i].AnswerText),
                    () => Answer(other[j].Row.ExamQuestionId, other[j].AnswerText),
                    current[i].NormalizedAudioKey,
                    other[j].NormalizedAudioKey);

            var assignment = MaximumWeightMatching(weights, ct);
            var score = Enumerable.Range(0, size).Sum(i => weights[i, assignment[i]]) / size;
            if (score <= bestScore) continue;

            var first = other[0].Row;
            latestSessionBySet.TryGetValue(first.ExamSetId, out var sessionInfo);
            var sessionId = sessionInfo?.SessionId ?? Guid.Empty;
            var sessionTitle = sessionInfo?.SessionTitle ?? "Ngân hàng Bộ Đề";
            var semesterCode = sessionInfo?.SemesterCode ?? "BANK";

            var questions = current.Select((q, i) =>
            {
                var j = assignment[i];
                if (j >= other.Count) return new PaperQuestionSimilarity(q.ExamQuestionId, q.OrderIndex, 0, Band(0), []);
                var row = other[j].Row;
                var percent = weights[i, j];
                return new PaperQuestionSimilarity(q.ExamQuestionId, q.OrderIndex, percent, Band(percent),
                    [new(row.ExamQuestionId, row.ExamSetId, row.SetCode, sessionTitle, semesterCode,
                        row.Title, row.Content, percent, q.Source == row.Source, row.OrderIndex)]);
            }).ToList();

            best = new(id, Math.Round(score, 1, MidpointRounding.AwayFromZero), questions,
                new(first.ExamSetId, first.SetCode, sessionId, sessionTitle, semesterCode, other.Count));
            bestScore = score;
        }

        return best ?? empty;

        HashSet<string> Answer(Guid questionId, string? text)
        {
            if (!answerGrams.TryGetValue(questionId, out var grams))
                answerGrams[questionId] = grams = TrigramSimilarityCalculator.ExtractTrigrams(text);
            return grams;
        }
    }

    private static decimal QuestionPercent(
        IReadOnlySet<string> left,
        IReadOnlySet<string> right,
        Func<IReadOnlySet<string>> leftAnswer,
        Func<IReadOnlySet<string>> rightAnswer,
        string? leftAudioKey,
        string? rightAudioKey)
    {
        if (leftAudioKey is not null && string.Equals(leftAudioKey, rightAudioKey, StringComparison.Ordinal))
            return 100.0m;

        var content = TrigramSimilarityCalculator.CalculateSimilarity(left, right);
        if (content < 0.50m || content >= 0.80m)
            return TrigramSimilarityCalculator.ToSimilarityPercent(content);
        var a = leftAnswer(); var b = rightAnswer();
        if (a.Count == 0 || b.Count == 0)
            return TrigramSimilarityCalculator.ToSimilarityPercent(content);
        return TrigramSimilarityCalculator.ToSimilarityPercent(
            content * 0.70m + TrigramSimilarityCalculator.CalculateSimilarity(a, b) * 0.30m);
    }

    private static int[] MaximumWeightMatching(decimal[,] weights, CancellationToken ct)
    {
        var n = weights.GetLength(0);
        var u = new decimal[n + 1]; var v = new decimal[n + 1];
        var p = new int[n + 1]; var way = new int[n + 1];
        for (var i = 1; i <= n; i++)
        {
            ct.ThrowIfCancellationRequested();
            p[0] = i;
            var j0 = 0;
            var min = Enumerable.Repeat(decimal.MaxValue, n + 1).ToArray();
            var used = new bool[n + 1];
            do
            {
                used[j0] = true;
                var i0 = p[j0]; var delta = decimal.MaxValue; var j1 = 0;
                for (var j = 1; j <= n; j++)
                {
                    if (used[j]) continue;
                    var cost = -weights[i0 - 1, j - 1] - u[i0] - v[j];
                    if (cost < min[j]) { min[j] = cost; way[j] = j0; }
                    if (min[j] < delta) { delta = min[j]; j1 = j; }
                }
                for (var j = 0; j <= n; j++)
                    if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
                    else if (j > 0) min[j] -= delta;
                j0 = j1;
            } while (p[j0] != 0);
            do { var j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0 != 0);
        }
        var result = new int[n];
        for (var j = 1; j <= n; j++) result[p[j] - 1] = j - 1;
        return result;
    }
}
