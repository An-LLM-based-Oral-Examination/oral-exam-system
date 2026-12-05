using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record QuestionUsage(Guid SourceQuestionId, int UsedCount, int MaxUses)
{
    public int RemainingUses => Math.Max(0, MaxUses - UsedCount);
    public bool CanSelect => RemainingUses > 0;
}

public static class ExamReuseRules
{
    public static int Limit(int requiredSets, int percent) =>
        Math.Max(1, (int)Math.Ceiling(requiredSets * (decimal)percent / 100));

    /// <summary>
    /// Đếm số bộ đề trong Ngân hàng môn (OFFICIAL hoặc đang chờ duyệt) đang sử dụng mỗi câu hỏi gốc — dùng cho badge kho đề.
    /// </summary>
    public static async Task<Dictionary<Guid, int>> BankUsageCountsAsync(
        IApplicationDbContext db,
        Guid courseId,
        CancellationToken ct,
        Guid? draftOwnerId = null,
        Guid? excludeDraftId = null)
    {
        var rows = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => x.ExamSet.CourseId == courseId
                && x.ExamSet.IsActive
                && !x.ExamSet.IsSampleSet
                && (x.ExamSet.Status == ExamSetStatus.SubmittedForReview
                    || x.ExamSet.Status == ExamSetStatus.Official
                    || (draftOwnerId != null
                        && x.ExamSet.Status == ExamSetStatus.Draft
                        && x.ExamSet.CreatedBy == draftOwnerId
                        && (excludeDraftId == null || x.ExamSetId != excludeDraftId))))
            .Select(x => new
            {
                Source = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamSetId
            })
            .Distinct()
            .ToListAsync(ct);

        return rows.GroupBy(x => x.Source).ToDictionary(x => x.Key, x => x.Count());
    }

    /// <summary>
    /// Đếm số lần dùng câu hỏi trong tập bộ đề gắn với 1 kỳ thi cụ thể (qua official_exam_session_sets & assignments của kỳ).
    /// </summary>
    public static async Task<Dictionary<Guid, int>> Counts(
        IApplicationDbContext db,
        Guid sessionId,
        CancellationToken ct,
        Guid? draftOwnerId = null,
        Guid? excludeDraftId = null)
    {
        var handedOverSetIds = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => ss.SessionId == sessionId && ss.RevokedAt == null)
            .Select(ss => ss.ExamSetId)
            .ToListAsync(ct);

        var sessionAssignmentIds = await db.ExamAuthoringAssignments
            .AsNoTracking()
            .Where(a => a.SessionId == sessionId)
            .Select(a => a.Id)
            .ToListAsync(ct);

        var rows = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => x.ExamSet.IsActive
                && !x.ExamSet.IsSampleSet
                && (handedOverSetIds.Contains(x.ExamSetId)
                    || (x.ExamSet.AssignmentId.HasValue && sessionAssignmentIds.Contains(x.ExamSet.AssignmentId.Value)))
                && (x.ExamSet.Status == ExamSetStatus.SubmittedForReview
                    || x.ExamSet.Status == ExamSetStatus.Official
                    || (draftOwnerId != null
                        && x.ExamSet.Status == ExamSetStatus.Draft
                        && x.ExamSet.CreatedBy == draftOwnerId
                        && (excludeDraftId == null || x.ExamSetId != excludeDraftId))))
            .Select(x => new
            {
                Source = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamSetId
            })
            .Distinct()
            .ToListAsync(ct);

        return rows.GroupBy(x => x.Source).ToDictionary(x => x.Key, x => x.Count());
    }

    /// <summary>
    /// Tầng 1 (Nộp duyệt bộ đề): Kiểm tra nhãn vàng <= 70% với bộ đề chờ duyệt của GV khác cùng Blueprint
    /// và (nếu phân công gắn kỳ) kiểm tra giới hạn trùng câu của kỳ thi.
    /// </summary>
    public static async Task<string?> ValidateSubmission(IApplicationDbContext db, IReadOnlyList<ExamSet> papers, CancellationToken ct)
    {
        if (papers.Count == 0)
        {
            return null;
        }

        // 1. Luật nhãn vàng <= 70% giữa các giảng viên cùng soạn trên cùng StructureId
        foreach (var paper in papers)
        {
            var paperSourceIds = paper.ExamSetQuestions
                .Select(q => q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId)
                .Distinct()
                .ToList();
            if (paperSourceIds.Count == 0)
            {
                continue;
            }

            var otherPendingIds = (await db.ExamSetQuestions
                .AsNoTracking()
                .Where(esq =>
                    esq.ExamSet.StructureId == paper.StructureId
                    && esq.ExamSetId != paper.Id
                    && esq.ExamSet.IsActive
                    && !esq.ExamSet.IsSampleSet
                    && esq.ExamSet.Status == ExamSetStatus.SubmittedForReview
                    && esq.ExamSet.CreatedBy.HasValue
                    && paper.CreatedBy.HasValue
                    && esq.ExamSet.CreatedBy.Value != paper.CreatedBy.Value)
                .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId)
                .Distinct()
                .ToListAsync(ct))
                .ToHashSet();

            var yellowCount = paperSourceIds.Count(otherPendingIds.Contains);
            var yellowRatio = (decimal)yellowCount / paperSourceIds.Count;
            if (yellowRatio > 0.70m)
            {
                var ratioPercent = Math.Round(yellowRatio * 100m, 1, MidpointRounding.AwayFromZero);
                return $"UNPROCESSABLE: YELLOW_OVERLAP_THRESHOLD_EXCEEDED: Tỷ lệ câu hỏi trùng chờ duyệt với giảng viên khác là {ratioPercent:0.#}% ({yellowCount}/{paperSourceIds.Count}), vượt quá ngưỡng tối đa 70%. Vui lòng thay thế câu hỏi trước khi nộp duyệt.";
            }
        }

        // 2. Nếu phân công gắn với kỳ thi cụ thể -> kiểm tra thêm ReusePercent của kỳ thi
        var assignmentIds = papers
            .Where(p => p.AssignmentId.HasValue)
            .Select(p => p.AssignmentId!.Value)
            .Distinct()
            .ToList();
        if (assignmentIds.Count == 0)
        {
            return null;
        }

        var assignmentSessions = await db.ExamAuthoringAssignments
            .AsNoTracking()
            .Where(a => assignmentIds.Contains(a.Id) && a.SessionId.HasValue)
            .Select(a => new { a.Id, SessionId = a.SessionId!.Value })
            .ToDictionaryAsync(x => x.Id, x => x.SessionId, ct);

        foreach (var group in papers
            .Where(p => p.AssignmentId.HasValue && assignmentSessions.ContainsKey(p.AssignmentId.Value))
            .GroupBy(p => assignmentSessions[p.AssignmentId!.Value]))
        {
            var session = await db.OfficialExamSessions
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.Id == group.Key, ct);
            if (session is null || !session.RequiredSetCount.HasValue)
            {
                continue;
            }

            var counts = await Counts(db, session.Id, ct);
            var limit = Limit(session.RequiredSetCount.Value, session.ReusePercent);
            var additions = group
                .SelectMany(p => p.ExamSetQuestions.Select(q => new
                {
                    Source = q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId,
                    p.Id,
                    p.SetCode,
                    q.ExamQuestion.Title
                }))
                .DistinctBy(x => (x.Source, x.Id))
                .GroupBy(x => x.Source);

            foreach (var addition in additions)
            {
                if (counts.GetValueOrDefault(addition.Key) + addition.Count() > limit)
                {
                    return $"CONFLICT: REUSE_PERCENT_EXCEEDED: Câu '{addition.First().Title}' có trong các bộ đề đang gửi: {string.Join(", ", addition.Select(x => x.SetCode).OrderBy(x => x, StringComparer.Ordinal))}. Đã dùng {counts.GetValueOrDefault(addition.Key)}/{limit} đề; gửi thêm {addition.Count()} đề sẽ vượt giới hạn.";
                }
            }
        }

        return null;
    }

    /// <summary>
    /// Tầng 2 (Bàn giao từ Ngân hàng vào Kỳ thi): Kiểm tra ngưỡng ReusePercent trên toàn tập N bộ đề bàn giao của kỳ thi.
    /// </summary>
    public static async Task<string?> ValidateHandOverReuseAsync(
        IApplicationDbContext db,
        OfficialExamSession session,
        IReadOnlyCollection<Guid> candidateExamSetIds,
        CancellationToken ct)
    {
        var existingActiveSetIds = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => ss.SessionId == session.Id && ss.RevokedAt == null)
            .Select(ss => ss.ExamSetId)
            .ToListAsync(ct);

        var combinedSetIds = existingActiveSetIds
            .Concat(candidateExamSetIds)
            .Distinct()
            .ToList();
        if (combinedSetIds.Count <= 1)
        {
            return null;
        }

        var denominator = Math.Max(session.RequiredSetCount ?? combinedSetIds.Count, combinedSetIds.Count);
        var limit = Limit(denominator, session.ReusePercent);

        var rows = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => combinedSetIds.Contains(x.ExamSetId))
            .Select(x => new
            {
                Source = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamSetId,
                x.ExamSet.SetCode,
                x.ExamQuestion.Title
            })
            .ToListAsync(ct);

        var violations = rows
            .DistinctBy(x => (x.Source, x.ExamSetId))
            .GroupBy(x => x.Source)
            .Where(g => g.Count() > limit)
            .ToList();

        if (violations.Count == 0)
        {
            return null;
        }

        var first = violations[0];
        var setCodes = string.Join(", ", first.Select(x => x.SetCode).Distinct().OrderBy(c => c, StringComparer.Ordinal));
        return $"UNPROCESSABLE: REUSE_PERCENT_EXCEEDED: Câu '{first.First().Title}' xuất hiện ở {first.Count()}/{limit} bộ đề bàn giao ({setCodes}), vượt quá tỷ lệ trùng lặp cho phép {session.ReusePercent}% của kỳ thi.";
    }
}
