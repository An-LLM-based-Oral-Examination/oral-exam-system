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
    /// Đếm số lần dùng câu hỏi trong riêng 1 đợt thi (sessionId).
    /// </summary>
    public static async Task<Dictionary<Guid, int>> SessionOnlyCountsAsync(
        IApplicationDbContext db,
        Guid sessionId,
        CancellationToken ct,
        Guid? draftOwnerId = null,
        Guid? excludeDraftId = null)
    {
        var sessionStatus = await db.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => s.Status)
            .FirstOrDefaultAsync(ct);

        if (sessionStatus is null || string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return [];
        }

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
                && (((handedOverSetIds.Contains(x.ExamSetId)
                        || (x.ExamSet.AssignmentId.HasValue && sessionAssignmentIds.Contains(x.ExamSet.AssignmentId.Value)))
                     && (x.ExamSet.Status == ExamSetStatus.SubmittedForReview || x.ExamSet.Status == ExamSetStatus.Official))
                    || (draftOwnerId != null
                        && x.ExamSet.AssignmentId.HasValue
                        && sessionAssignmentIds.Contains(x.ExamSet.AssignmentId.Value)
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

    // FE and RE cannot share a source, regardless of handover order or remaining quota.
    internal static async Task<HashSet<Guid>> OppositeAttemptSourcesAsync(
        IApplicationDbContext db, OfficialExamSession session, CancellationToken ct)
    {
        var opposite = session.ExamAttemptType == OfficialExamAttemptType.RetakeExam
            ? OfficialExamAttemptType.FinalExam : OfficialExamAttemptType.RetakeExam;
        var handedSets = db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => ss.CourseId == session.CourseId && ss.SemesterId == session.SemesterId
                && ss.RevokedAt == null && ss.Session.Status.ToLower() != "cancelled"
                && ss.Session.ExamAttemptType == opposite)
            .Select(ss => ss.ExamSetId);
        var sources = await db.ExamSetQuestions.AsNoTracking()
            .Where(q => handedSets.Contains(q.ExamSetId))
            .Select(q => q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId)
            .Distinct().ToListAsync(ct);
        return sources.ToHashSet();
    }

    internal static string AttemptConflict(OfficialExamSession session) =>
        session.ExamAttemptType == OfficialExamAttemptType.RetakeExam
            ? "Câu hỏi đã được bàn giao cho FE cùng môn trong học kỳ này, không thể dùng cho RE."
            : "Câu hỏi đã được bàn giao cho RE cùng môn trong học kỳ này, không thể dùng cho FE.";

    internal static async Task<string?> ValidateAttemptAsync(
        IApplicationDbContext db, OfficialExamSession session, IEnumerable<ExamSet> papers, CancellationToken ct)
    {
        var blocked = await OppositeAttemptSourcesAsync(db, session, ct);
        foreach (var paper in papers)
        {
            var conflict = paper.ExamSetQuestions.FirstOrDefault(q =>
                blocked.Contains(q.SourceQuestionId ?? q.ExamQuestion?.OriginQuestionId ?? q.ExamQuestionId));
            if (conflict is not null)
                return $"CONFLICT: FE_RE_QUESTION_CONFLICT: Đề {paper.SetCode}, câu {conflict.OrderIndex}. {AttemptConflict(session)}";
        }
        return null;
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
            if (session is null
                || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var conflict = await ValidateAttemptAsync(db, session, group, ct);
            if (conflict is not null) return conflict;
            if (!session.RequiredSetCount.HasValue) continue;

            var sessionCounts = await SessionOnlyCountsAsync(db, session.Id, ct);
            var sessionLimit = Limit(session.RequiredSetCount.Value, session.ReusePercent);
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
                var sessionUsed = sessionCounts.GetValueOrDefault(addition.Key);
                if (sessionUsed + addition.Count() > sessionLimit)
                {
                    return $"CONFLICT: REUSE_PERCENT_EXCEEDED: Câu '{addition.First().Title}' có trong các bộ đề đang gửi: {string.Join(", ", addition.Select(x => x.SetCode).OrderBy(x => x, StringComparer.Ordinal))}. Đã dùng {sessionUsed}/{sessionLimit} đề trong đợt thi; gửi thêm {addition.Count()} đề sẽ vượt giới hạn.";
                }
            }
        }

        return null;
    }

    public static async Task<string?> ValidateHandOverReuseAsync(
        IApplicationDbContext db,
        OfficialExamSession session,
        IReadOnlyCollection<Guid> candidateExamSetIds,
        CancellationToken ct)
    {
        var setIds = await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => ss.SessionId == session.Id && ss.RevokedAt == null)
            .Select(ss => ss.ExamSetId).ToListAsync(ct);
        var combinedIds = setIds.Concat(candidateExamSetIds).Distinct().ToList();
        var rows = await db.ExamSetQuestions.AsNoTracking()
            .Where(q => combinedIds.Contains(q.ExamSetId))
            .Select(q => new
            {
                Source = q.SourceQuestionId ?? q.ExamQuestion.OriginQuestionId ?? q.ExamQuestionId,
                q.ExamSetId, q.ExamSet.SetCode, q.OrderIndex, q.ExamQuestion.Title
            }).ToListAsync(ct);

        var blocked = await OppositeAttemptSourcesAsync(db, session, ct);
        var conflict = rows.FirstOrDefault(q => candidateExamSetIds.Contains(q.ExamSetId) && blocked.Contains(q.Source));
        if (conflict is not null)
            return $"UNPROCESSABLE: FE_RE_QUESTION_CONFLICT: Đề {conflict.SetCode}, câu {conflict.OrderIndex}. {AttemptConflict(session)}";

        var limit = Limit(session.RequiredSetCount ?? combinedIds.Count, session.ReusePercent);
        var violation = rows.DistinctBy(q => (q.Source, q.ExamSetId))
            .GroupBy(q => q.Source).FirstOrDefault(g => g.Count() > limit);
        if (violation is null) return null;

        var codes = string.Join(", ", violation.Select(q => q.SetCode).OrderBy(c => c, StringComparer.Ordinal));
        return $"UNPROCESSABLE: REUSE_PERCENT_EXCEEDED: Câu '{violation.First().Title}' xuất hiện trong {violation.Count()} bộ đề ({codes}), vượt giới hạn {limit} bộ đề của đợt thi.";
    }
}
