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
    /// Đếm số lần dùng câu hỏi trong riêng 1 đợt thi (sessionId) — dùng cùng Counts cấp học kỳ để không pha loãng trần từng đợt.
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

    /// <summary>
    /// Đếm số lần dùng câu hỏi xuyên suốt tất cả các đợt thi không bị hủy (FE + RE) trong cùng (CourseId, SemesterId)
    /// qua official_exam_session_sets & assignments; bản nháp Draft cục bộ chỉ tính trong chính sessionId đang soạn.
    /// </summary>
    public static async Task<Dictionary<Guid, int>> Counts(
        IApplicationDbContext db,
        Guid sessionId,
        CancellationToken ct,
        Guid? draftOwnerId = null,
        Guid? excludeDraftId = null)
    {
        var sessionInfo = await db.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == sessionId)
            .Select(s => new { s.Id, s.CourseId, s.SemesterId, s.Status })
            .FirstOrDefaultAsync(ct);

        if (sessionInfo is null || string.Equals(sessionInfo.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return [];
        }

        var semesterSessionIds = await db.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.CourseId == sessionInfo.CourseId
                && s.SemesterId == sessionInfo.SemesterId
                && s.Status.ToLower() != "cancelled")
            .Select(s => s.Id)
            .ToListAsync(ct);

        if (!semesterSessionIds.Contains(sessionId))
        {
            semesterSessionIds.Add(sessionId);
        }

        var handedOverSetIds = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => semesterSessionIds.Contains(ss.SessionId) && ss.RevokedAt == null)
            .Select(ss => ss.ExamSetId)
            .ToListAsync(ct);

        var semesterAssignmentIds = await db.ExamAuthoringAssignments
            .AsNoTracking()
            .Where(a => a.SessionId.HasValue && semesterSessionIds.Contains(a.SessionId.Value))
            .Select(a => a.Id)
            .ToListAsync(ct);

        var currentSessionAssignmentIds = draftOwnerId is null
            ? []
            : await db.ExamAuthoringAssignments
                .AsNoTracking()
                .Where(a => a.SessionId == sessionId)
                .Select(a => a.Id)
                .ToListAsync(ct);

        var rows = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => x.ExamSet.IsActive
                && (((handedOverSetIds.Contains(x.ExamSetId)
                        || (x.ExamSet.AssignmentId.HasValue && semesterAssignmentIds.Contains(x.ExamSet.AssignmentId.Value)))
                     && (x.ExamSet.Status == ExamSetStatus.SubmittedForReview || x.ExamSet.Status == ExamSetStatus.Official))
                    || (draftOwnerId != null
                        && x.ExamSet.AssignmentId.HasValue
                        && currentSessionAssignmentIds.Contains(x.ExamSet.AssignmentId.Value)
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
                || !session.RequiredSetCount.HasValue
                || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var sessionCounts = await SessionOnlyCountsAsync(db, session.Id, ct);
            var sessionLimit = Limit(session.RequiredSetCount.Value, session.ReusePercent);
            var semesterCounts = await Counts(db, session.Id, ct);
            var semesterSetDenominator = await GetEffectiveSemesterSetDenominatorAsync(db, session, [], ct);
            var semesterLimit = Limit(Math.Max(session.RequiredSetCount.Value, semesterSetDenominator), session.ReusePercent);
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

                var semesterUsed = semesterCounts.GetValueOrDefault(addition.Key);
                if (semesterUsed + addition.Count() > semesterLimit)
                {
                    return $"CONFLICT: REUSE_PERCENT_EXCEEDED: Câu '{addition.First().Title}' có trong các bộ đề đang gửi: {string.Join(", ", addition.Select(x => x.SetCode).OrderBy(x => x, StringComparer.Ordinal))}. Đã dùng {semesterUsed}/{semesterLimit} đề xuyên suốt học kỳ (FE + RE); gửi thêm {addition.Count()} đề sẽ vượt giới hạn.";
                }
            }
        }

        return null;
    }

    /// <summary>
    /// Tầng 2 (Bàn giao từ Ngân hàng vào Kỳ thi): Kiểm tra ngưỡng ReusePercent xuyên suốt FE + RE trong cùng (CourseId, SemesterId).
    /// </summary>
    public static async Task<string?> ValidateHandOverReuseAsync(
        IApplicationDbContext db,
        OfficialExamSession session,
        IReadOnlyCollection<Guid> candidateExamSetIds,
        CancellationToken ct)
    {
        var existingSessionSetIds = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => ss.SessionId == session.Id && ss.RevokedAt == null)
            .Select(ss => ss.ExamSetId)
            .ToListAsync(ct);

        var existingSemesterSetIds = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => ss.CourseId == session.CourseId
                && ss.SemesterId == session.SemesterId
                && ss.RevokedAt == null
                && ss.Session.Status.ToLower() != "cancelled")
            .Select(ss => ss.ExamSetId)
            .ToListAsync(ct);

        var sessionCombinedSetIds = existingSessionSetIds
            .Concat(candidateExamSetIds)
            .Distinct()
            .ToList();
        var semesterCombinedSetIds = existingSemesterSetIds
            .Concat(candidateExamSetIds)
            .Distinct()
            .ToList();
        if (semesterCombinedSetIds.Count <= 1)
        {
            return null;
        }

        var rows = await db.ExamSetQuestions
            .AsNoTracking()
            .Where(x => semesterCombinedSetIds.Contains(x.ExamSetId))
            .Select(x => new
            {
                Source = x.SourceQuestionId ?? x.ExamQuestion.OriginQuestionId ?? x.ExamQuestionId,
                x.ExamSetId,
                x.ExamSet.SetCode,
                x.ExamQuestion.Title
            })
            .ToListAsync(ct);

        var distinctRows = rows.DistinctBy(x => (x.Source, x.ExamSetId)).ToList();

        if (sessionCombinedSetIds.Count > 1)
        {
            var sessionSetLookup = sessionCombinedSetIds.ToHashSet();
            var sessionDenominator = Math.Max(session.RequiredSetCount ?? sessionCombinedSetIds.Count, sessionCombinedSetIds.Count);
            var sessionLimit = Limit(sessionDenominator, session.ReusePercent);
            var sessionViolation = distinctRows
                .Where(x => sessionSetLookup.Contains(x.ExamSetId))
                .GroupBy(x => x.Source)
                .FirstOrDefault(g => g.Count() > sessionLimit);
            if (sessionViolation is not null)
            {
                var setCodes = string.Join(", ", sessionViolation.Select(x => x.SetCode).Distinct().OrderBy(c => c, StringComparer.Ordinal));
                return $"UNPROCESSABLE: REUSE_PERCENT_EXCEEDED: Câu '{sessionViolation.First().Title}' xuất hiện ở {sessionViolation.Count()}/{sessionLimit} bộ đề bàn giao của đợt thi ({setCodes}), vượt quá tỷ lệ trùng lặp cho phép {session.ReusePercent}% của kỳ thi.";
            }
        }

        var candidateSetLookup = candidateExamSetIds.ToHashSet();
        var semesterDenominator = await GetEffectiveSemesterSetDenominatorAsync(db, session, candidateExamSetIds, ct);
        var semesterLimit = Limit(Math.Max(session.RequiredSetCount ?? semesterCombinedSetIds.Count, semesterDenominator), session.ReusePercent);
        var semesterViolation = candidateSetLookup.Count == 0
            ? null
            : distinctRows
                .GroupBy(x => x.Source)
                .Where(g => g.Any(x => candidateSetLookup.Contains(x.ExamSetId)))
                .FirstOrDefault(g => g.Count() > semesterLimit);

        if (semesterViolation is null)
        {
            return null;
        }

        var semesterSetCodes = string.Join(", ", semesterViolation.Select(x => x.SetCode).Distinct().OrderBy(c => c, StringComparer.Ordinal));
        return $"UNPROCESSABLE: REUSE_PERCENT_EXCEEDED: Câu '{semesterViolation.First().Title}' xuất hiện ở {semesterViolation.Count()}/{semesterLimit} bộ đề bàn giao xuyên suốt học kỳ ({semesterSetCodes}), vượt quá tỷ lệ trùng lặp cho phép {session.ReusePercent}% của kỳ thi.";
    }

    internal static async Task<string?> CheckRetakeExamLockForFeQuestionsAsync(
        IApplicationDbContext db,
        Guid courseId,
        IReadOnlyCollection<Guid> questionIds,
        Guid? examSetId,
        CancellationToken ct)
    {
        var feSemesterIds = new HashSet<Guid>();
        var inspectedSetIds = new HashSet<Guid>();
        if (examSetId.HasValue && examSetId.Value != Guid.Empty)
        {
            inspectedSetIds.Add(examSetId.Value);
            var setAssignmentFeSemesters = await db.ExamSets
                .AsNoTracking()
                .Where(es => es.Id == examSetId.Value
                    && es.CourseId == courseId
                    && es.IsActive
                    && es.Assignment != null
                    && es.Assignment.Session != null
                    && es.Assignment.Session.Status.ToLower() != "cancelled"
                    && es.Assignment.Session.ExamAttemptType == OfficialExamAttemptType.FinalExam)
                .Select(es => es.Assignment!.Session!.SemesterId)
                .ToListAsync(ct);
            feSemesterIds.UnionWith(setAssignmentFeSemesters);
        }

        if (questionIds.Count > 0)
        {
            var matchedSets = await db.ExamSetQuestions
                .AsNoTracking()
                .Where(esq => esq.ExamSet.CourseId == courseId
                    && (questionIds.Contains(esq.ExamQuestionId)
                        || (esq.SourceQuestionId.HasValue && questionIds.Contains(esq.SourceQuestionId.Value))
                        || (esq.ExamQuestion.OriginQuestionId.HasValue && questionIds.Contains(esq.ExamQuestion.OriginQuestionId.Value))))
                .Select(esq => new
                {
                    esq.ExamSetId,
                    esq.ExamSet.IsActive,
                    AssignmentSemesterId = esq.ExamSet.Assignment != null && esq.ExamSet.Assignment.Session != null
                        && esq.ExamSet.Assignment.Session.Status.ToLower() != "cancelled"
                        && esq.ExamSet.Assignment.Session.ExamAttemptType == OfficialExamAttemptType.FinalExam
                        ? (Guid?)esq.ExamSet.Assignment.Session.SemesterId
                        : null
                })
                .ToListAsync(ct);

            foreach (var row in matchedSets)
            {
                inspectedSetIds.Add(row.ExamSetId);
                if (row.IsActive && row.AssignmentSemesterId.HasValue)
                {
                    feSemesterIds.Add(row.AssignmentSemesterId.Value);
                }
            }
        }

        if (inspectedSetIds.Count > 0)
        {
            var handedOverFeSemesters = await db.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => inspectedSetIds.Contains(ss.ExamSetId)
                    && ss.CourseId == courseId
                    && ss.RevokedAt == null
                    && ss.Session.Status.ToLower() != "cancelled"
                    && ss.Session.ExamAttemptType == OfficialExamAttemptType.FinalExam)
                .Select(ss => ss.SemesterId)
                .Distinct()
                .ToListAsync(ct);
            feSemesterIds.UnionWith(handedOverFeSemesters);
        }

        if (feSemesterIds.Count == 0)
        {
            return null;
        }

        var hasActiveRetakeSession = await db.OfficialExamSessions
            .AsNoTracking()
            .AnyAsync(s => s.CourseId == courseId
                && feSemesterIds.Contains(s.SemesterId)
                && s.ExamAttemptType == OfficialExamAttemptType.RetakeExam
                && s.Status.ToLower() != "concluded"
                && s.Status.ToLower() != "cancelled",
                ct);

        return hasActiveRetakeSession
            ? "CONFLICT: RE_NOT_FINISHED: Không thể đưa câu hỏi kỳ FE vào ngân hàng chung khi kỳ thi lại (RE) cùng môn trong học kỳ chưa kết thúc."
            : null;
    }

    public static async Task<int> GetEffectiveSemesterSetDenominatorAsync(
        IApplicationDbContext db,
        OfficialExamSession session,
        IReadOnlyCollection<Guid> candidateExamSetIds,
        CancellationToken ct,
        int? overrideSessionRequiredSetCount = null)
    {
        var semesterSessions = await db.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.CourseId == session.CourseId
                && s.SemesterId == session.SemesterId
                && s.Status.ToLower() != "cancelled")
            .Select(s => new { s.Id, s.RequiredSetCount })
            .ToListAsync(ct);

        var effectiveCurrentRequired = overrideSessionRequiredSetCount ?? session.RequiredSetCount ?? 0;
        if (semesterSessions.Count == 0)
        {
            return Math.Max(effectiveCurrentRequired, candidateExamSetIds.Count);
        }

        var sessionIds = semesterSessions.Select(s => s.Id).ToList();
        var activeSetsBySession = await db.OfficialExamSessionSets
            .AsNoTracking()
            .Where(ss => sessionIds.Contains(ss.SessionId) && ss.RevokedAt == null)
            .Select(ss => new { ss.SessionId, ss.ExamSetId })
            .ToListAsync(ct);

        var setsLookup = activeSetsBySession
            .GroupBy(x => x.SessionId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.ExamSetId).ToHashSet());

        var total = 0;
        foreach (var s in semesterSessions)
        {
            var existingCount = setsLookup.TryGetValue(s.Id, out var existingIds) ? existingIds.Count : 0;
            var projectedCount = s.Id == session.Id && candidateExamSetIds.Count > 0
                ? (existingIds is not null
                    ? existingIds.Concat(candidateExamSetIds).Distinct().Count()
                    : candidateExamSetIds.Distinct().Count())
                : existingCount;

            var required = s.Id == session.Id
                ? effectiveCurrentRequired
                : s.RequiredSetCount ?? 0;

            total += Math.Max(required, projectedCount);
        }

        var totalUniqueSets = activeSetsBySession.Select(x => x.ExamSetId)
            .Concat(candidateExamSetIds)
            .Distinct()
            .Count();

        return Math.Max(total, totalUniqueSets);
    }
}
