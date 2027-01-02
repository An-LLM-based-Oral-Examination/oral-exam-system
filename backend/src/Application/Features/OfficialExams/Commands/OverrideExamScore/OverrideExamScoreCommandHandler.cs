using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;

/// <summary>
/// Handler xử lý giảng viên hậu kiểm và ghi đè điểm AI trên Evidence Panel (MF-04 / BE-4.4b).
/// </summary>
public sealed class ConfirmTicketAuditCommandHandler(IApplicationDbContext context)
    : IRequestHandler<ConfirmTicketAuditCommand, Result<OverrideExamScoreResponseDto>>
{
    public Task<Result<OverrideExamScoreResponseDto>> Handle(
        ConfirmTicketAuditCommand request,
        CancellationToken cancellationToken) =>
        new OverrideExamScoreCommandHandler(context).HandleConfirmationAsync(request, cancellationToken);
}

public sealed class OverrideExamScoreCommandHandler
    : IRequestHandler<OverrideExamScoreCommand, Result<OverrideExamScoreResponseDto>>
{
    private const string DefaultAuditConfirmationReason =
        "[CONFIRMED] Giám khảo đã kiểm tra và xác nhận kết quả hậu kiểm bài thi.";

    private readonly IApplicationDbContext _context;

    public OverrideExamScoreCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    private sealed record AuditScoreMutationInput(
        Guid ActorUserId,
        Guid TicketId,
        decimal? ExplicitAuditedScore,
        string? OverrideReason,
        IReadOnlyList<OverrideCriterionScoreDto>? CriterionDetails,
        Guid? SubmissionId,
        bool IsAuditConfirmation,
        IReadOnlyList<Guid>? AcceptedPronunciationIds);

    public Task<Result<OverrideExamScoreResponseDto>> Handle(
        OverrideExamScoreCommand request,
        CancellationToken cancellationToken)
    {
        var explicitScore = request.IsAuditConfirmation
            ? (request.OptionalAuditedScore ?? request.AuditedScore)
            : request.AuditedScore;

        return ExecuteCoreAsync(
            new AuditScoreMutationInput(
                request.ActorUserId,
                request.TicketId,
                explicitScore,
                request.OverrideReason,
                request.CriterionDetails,
                request.SubmissionId,
                request.IsAuditConfirmation,
                request.AcceptedPronunciationIds),
            cancellationToken);
    }

    internal Task<Result<OverrideExamScoreResponseDto>> HandleConfirmationAsync(
        ConfirmTicketAuditCommand request,
        CancellationToken cancellationToken)
    {
        return ExecuteCoreAsync(
            new AuditScoreMutationInput(
                request.ActorUserId,
                request.TicketId,
                request.AuditedScore,
                request.OverrideReason,
                request.CriterionDetails,
                request.SubmissionId,
                IsAuditConfirmation: true,
                request.AcceptedPronunciationIds),
            cancellationToken);
    }

    private async Task<Result<OverrideExamScoreResponseDto>> ExecuteCoreAsync(
        AuditScoreMutationInput request,
        CancellationToken cancellationToken)
    {
        var actor = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);

        if (actor is null || !actor.IsActive ||
            actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "FORBIDDEN: Chỉ giảng viên hoặc Trưởng bộ môn đang hoạt động mới có quyền hậu kiểm và chỉnh sửa điểm.");
        }

        if (request.ExplicitAuditedScore.HasValue
            && (request.ExplicitAuditedScore.Value < 0.0m || request.ExplicitAuditedScore.Value > 10.0m))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "VALIDATION: Điểm hậu kiểm phải nằm trong thang điểm từ 0.0 đến 10.0.");
        }

        if (!request.IsAuditConfirmation)
        {
            if (!request.ExplicitAuditedScore.HasValue)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "VALIDATION: Điểm hậu kiểm phải nằm trong thang điểm từ 0.0 đến 10.0.");
            }

            if (string.IsNullOrWhiteSpace(request.OverrideReason) || request.OverrideReason.Trim().Length < 10)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "VALIDATION: Bắt buộc nhập lý do ghi đè điểm (override_reason) tối thiểu 10 ký tự.");
            }
        }

        var shiftId = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue)
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "NOT_FOUND: Vé thi không tồn tại trong hệ thống.");
        }

        return await _context.ExecuteShiftMutationAsync(
            shiftId.Value,
            isOfficial: true,
            ct => HandleLockedAsync(request, actor.Id, ct),
            cancellationToken);
    }

    private async Task<Result<OverrideExamScoreResponseDto>> HandleLockedAsync(
        AuditScoreMutationInput request,
        Guid actorId,
        CancellationToken cancellationToken)
    {
        var ticket = await _context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.LecturerAudit)
                .ThenInclude(a => a!.Details)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "NOT_FOUND: Vé thi không tồn tại trong hệ thống.");
        }

        if (!await OfficialExamAuthorization.CanOverrideOrLockTicketAsync(_context, actorId, ticket, cancellationToken))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền hậu kiểm và chỉnh sửa điểm.");
        }

        // Phân biệt rõ: vé bị Kiosk auto-lock do WINDOW_BLUR > 3 (Status == LOCKED nhưng IsLocked == false && GradesPublishedAt == null)
        // VẪN cho Giám khảo/TBM hậu kiểm (gán 0đ hoặc chấm bài đã làm) để tránh deadlock PublishGrades cả ca thi.
        // Chỉ khóa cứng One-Way Lock khi đã IsLocked == true, LecturerAudit.IsLocked == true, đã công bố GradesPublishedAt hoặc Status == PUBLISHED.
        if (ticket.IsLocked ||
            (ticket.LecturerAudit?.IsLocked ?? false) ||
            ticket.GradesPublishedAt.HasValue ||
            ticket.Status == ExamTicketStatus.Published)
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "LOCKED: Điểm thi đã được công bố và khóa một chiều (One-Way Lock). Mọi chỉnh sửa điểm sau công bố phải thực hiện qua luồng phúc khảo.");
        }

        if (OfficialExamTicketScoreHelper.IsSuspended(ticket))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "CONFLICT: Vé thi đang ở trạng thái bị Cán bộ Khảo thí đình chỉ ([SUSPENDED]). Giảng viên không được ghi đè điểm; Khảo thí phải gỡ đình chỉ trước nếu cần chấm lại.");
        }

        if (OfficialExamTicketScoreHelper.IsAbsent(ticket))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "CONFLICT: Vé thi đã được chốt vắng thi ([ABSENT]). Không thể ghi đè điểm trực tiếp trên phiếu vắng.");
        }

        var shift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, cancellationToken);

        if (OfficialExamTicketScoreHelper.IsViolationLocked(ticket))
        {
            if (shift is not null
                && ExamShiftWindow.IsOpenStatus(shift.Status)
                && ExamShiftWindow.ContainsWithSubmissionGrace(shift, DateTime.UtcNow, ExamShiftWindow.EndFor(ticket, shift)))
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "CONFLICT: Ca thi đang diễn ra và vé thi đang bị Kiosk tự khóa do vi phạm. Vui lòng để Cán bộ Khảo thí mở khóa thiết bị hoặc đình chỉ thi trước khi hậu kiểm.");
            }
        }

        if (shift is not null)
        {
            if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "CONFLICT: Ca thi đã bị hủy, không thể hậu kiểm hoặc chỉnh sửa điểm.");
            }

            if (string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "CONFLICT: Ca thi chưa diễn ra, không thể hậu kiểm hoặc chỉnh sửa điểm.");
            }

            var effectiveShiftEnd = ExamShiftWindow.EndFor(ticket, shift);
            if (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                && effectiveShiftEnd != default
                && DateTime.UtcNow < NormalizeUtc(effectiveShiftEnd).Add(ExamShiftWindow.SubmissionGracePeriod))
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "CONFLICT: Ca thi chưa kết thúc (bao gồm thời gian ân hạn nộp bài), không thể hậu kiểm hoặc chỉnh sửa điểm.");
            }
        }

        if (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
            || string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase))
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "CONFLICT: Không thể hậu kiểm hoặc chỉnh sửa điểm khi thí sinh chưa nộp bài thi.");
        }

        var nonDraftSubmissions = ticket.Submissions
            .Where(OfficialExamTicketScoreHelper.IsScoreTarget)
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var hasInFlightGradingJob = nonDraftSubmissions.Any(s =>
            s.GradingJob is not null
            && (string.Equals(s.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                || string.Equals(s.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)));
        if (hasInFlightGradingJob)
        {
            return Result<OverrideExamScoreResponseDto>.Failure(
                "CONFLICT: Không thể hậu kiểm hoặc chỉnh sửa điểm khi bài thi vẫn còn câu hỏi đang trong hàng đợi chấm điểm AI (pending/processing).");
        }

        var examSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?.ToList();
        decimal originalAiScore = ticket.LecturerAudit?.OriginalAiScore
            ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(
                ticket.Submissions,
                examSetQuestions,
                treatEmptyAsZero: true)
            ?? 0.00m;

        ExamQuestionSubmission? targetSubmission = null;
        if (request.SubmissionId.HasValue && request.SubmissionId.Value != Guid.Empty)
        {
            targetSubmission = ticket.Submissions.FirstOrDefault(s => s.Id == request.SubmissionId.Value);
            if (targetSubmission is null)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "NOT_FOUND: Bài nộp câu hỏi (SubmissionId) không tồn tại hoặc không thuộc vé thi này.");
            }

            if (!OfficialExamTicketScoreHelper.IsScoreTarget(targetSubmission))
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "VALIDATION: Hãy chấm toàn hội thoại trên bản nộp gốc.");

            if (string.Equals(targetSubmission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "CONFLICT: Không thể hậu kiểm hoặc ghi đè điểm trên bản nháp tự luận (draft) chưa được nộp chính thức.");
            }
        }

        if (targetSubmission is not null
            && request.IsAuditConfirmation
            && targetSubmission.RequiresPronunciationReview)
        {
            var acceptedTargetPronunciation = request.AcceptedPronunciationIds is { Count: > 0 }
                && request.AcceptedPronunciationIds.Contains(targetSubmission.Id);
            if (!acceptedTargetPronunciation)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "UNPROCESSABLE: Giảng viên cần xác nhận phát âm từng từ trước khi lưu xác nhận hậu kiểm bài nộp này.");
            }
        }

        if (targetSubmission is null && OfficialExamTicketScoreHelper.HasPendingPronunciationReview(ticket))
        {
            var pendingPronSubs = nonDraftSubmissions.Where(s => s.RequiresPronunciationReview).ToList();
            var hasPendingDraftPron = ticket.Submissions.Any(s =>
                string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
                && s.RequiresPronunciationReview);

            if (request.AcceptedPronunciationIds is not { Count: > 0 }
                || pendingPronSubs.Count == 0
                || hasPendingDraftPron)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "UNPROCESSABLE: Giảng viên cần xác nhận phát âm từng từ trước khi ghi đè điểm toàn vé.");
            }

            var acceptedSet = request.AcceptedPronunciationIds
                .Where(id => id != Guid.Empty)
                .ToHashSet();

            var allCoveredAndValid = pendingPronSubs.All(s =>
                acceptedSet.Contains(s.Id)
                && (request.ExplicitAuditedScore.HasValue
                    || OfficialExamTicketScoreHelper.IsValidScore(ResolveSubmissionBaselineScore(s))));

            if (!allCoveredAndValid)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "UNPROCESSABLE: Giảng viên cần xác nhận phát âm từng từ trước khi ghi đè điểm toàn vé.");
            }
        }

        var baselineCurrentScore = ResolveBaselineCurrentScore(ticket, targetSubmission, nonDraftSubmissions, examSetQuestions);
        decimal resolvedRawAuditedScore;
        if (request.ExplicitAuditedScore.HasValue)
        {
            resolvedRawAuditedScore = request.ExplicitAuditedScore.Value;
        }
        else
        {
            if (!baselineCurrentScore.HasValue)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "UNPROCESSABLE: Bài thi chưa có điểm chấm AI hợp lệ; vui lòng nhập điểm hậu kiểm cụ thể (0.0–10.0).");
            }

            resolvedRawAuditedScore = baselineCurrentScore.Value;
        }

        var roundedAuditedScore = Math.Round(resolvedRawAuditedScore, 2, MidpointRounding.AwayFromZero);
        var hasScoreChanged = !baselineCurrentScore.HasValue
            || Math.Abs(roundedAuditedScore - baselineCurrentScore.Value) > 0.005m;

        string trimmedReason;
        if (!request.IsAuditConfirmation)
        {
            trimmedReason = request.OverrideReason!.Trim();
        }
        else if (hasScoreChanged)
        {
            if (string.IsNullOrWhiteSpace(request.OverrideReason) || request.OverrideReason.Trim().Length < 10)
            {
                return Result<OverrideExamScoreResponseDto>.Failure(
                    "VALIDATION: Bắt buộc nhập lý do chỉnh sửa điểm tối thiểu 10 ký tự khi thay đổi điểm số.");
            }

            trimmedReason = request.OverrideReason.Trim();
        }
        else
        {
            trimmedReason = string.IsNullOrWhiteSpace(request.OverrideReason)
                ? DefaultAuditConfirmationReason
                : request.OverrideReason.Trim();
        }

        if (request.CriterionDetails is { Count: > 0 })
        {
            var nonDraftById = nonDraftSubmissions.ToDictionary(s => s.Id);
            var fallbackSubIdForValidation = targetSubmission is not null
                ? targetSubmission.Id
                : (nonDraftSubmissions.Count == 1 ? nonDraftSubmissions[0].Id : (Guid?)null);

            foreach (var detail in request.CriterionDetails)
            {
                if (detail.CriterionId == Guid.Empty)
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        "VALIDATION: Mã tiêu chí chấm điểm (CriterionId) không hợp lệ.");
                }

                if (detail.AuditedScore < 0.0m || detail.AuditedScore > 10.0m)
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        "VALIDATION: Điểm hậu kiểm từng tiêu chí phải nằm trong khoảng từ 0.0 đến 10.0.");
                }

                if (detail.AiScore.HasValue && (detail.AiScore.Value < 0.0m || detail.AiScore.Value > 10.0m))
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        "VALIDATION: Điểm AI của tiêu chí phải nằm trong khoảng từ 0.0 đến 10.0.");
                }

                if (detail.SubmissionId.HasValue)
                {
                    if (detail.SubmissionId.Value == Guid.Empty || !nonDraftById.ContainsKey(detail.SubmissionId.Value))
                    {
                        return Result<OverrideExamScoreResponseDto>.Failure(
                            "VALIDATION: Mã bài nộp (SubmissionId) trong chi tiết tiêu chí không tồn tại hoặc không thuộc vé thi này.");
                    }

                    if (targetSubmission is not null && detail.SubmissionId.Value != targetSubmission.Id)
                    {
                        return Result<OverrideExamScoreResponseDto>.Failure(
                            "VALIDATION: Mã bài nộp (SubmissionId) trong chi tiết tiêu chí không khớp với bài nộp đang hậu kiểm.");
                    }
                }
            }

            var scopedQuestionIds = (targetSubmission is not null
                    ? new[] { targetSubmission.ExamQuestionId }
                    : nonDraftSubmissions.Select(s => s.ExamQuestionId))
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();

            var criteriaByQuestionId = new Dictionary<Guid, Dictionary<Guid, RubricCriterion>>();
            var allScopedCriteriaById = new Dictionary<Guid, RubricCriterion>();

            if (scopedQuestionIds.Count > 0)
            {
                var scopedQuestions = await _context.ExamQuestions
                    .AsNoTracking()
                    .Include(q => q.Rubric)
                        .ThenInclude(r => r.Criteria)
                    .Where(q => scopedQuestionIds.Contains(q.Id))
                    .ToListAsync(cancellationToken);

                // A time-based conversation is graded with the assigned Slot's rubric, including
                // when the lecturer has to score manually after a provider outage.
                var conversations = nonDraftSubmissions.Where(s => s.RoleplayResponseMode is not null &&
                    scopedQuestionIds.Contains(s.ExamQuestionId)).Select(s => s.ExamQuestionId).ToHashSet();
                var conversationRubrics = new Dictionary<Guid, Guid?>();
                if (conversations.Count > 0 && ticket.SessionSet is not null)
                    conversationRubrics = await _context.ExamSetQuestions.AsNoTracking()
                        .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId && conversations.Contains(q.ExamQuestionId)
                            && q.StructureSlot != null)
                        .Select(q => new { q.ExamQuestionId, RubricId = q.StructureSlot!.RubricId ?? q.StructureSlot!.Section.RubricId })
                        .ToDictionaryAsync(q => q.ExamQuestionId, q => q.RubricId, cancellationToken);
                var rubricIds = conversationRubrics.Values.OfType<Guid>().Distinct().ToArray();
                var slotCriteria = new List<RubricCriterion>();
                if (rubricIds.Length > 0)
                    slotCriteria = await _context.RubricCriteria.AsNoTracking()
                        .Where(c => rubricIds.Contains(c.RubricId)).ToListAsync(cancellationToken);

                foreach (var q in scopedQuestions)
                {
                    var criteria = conversationRubrics.GetValueOrDefault(q.Id) is Guid rubricId
                        ? slotCriteria.Where(c => c.RubricId == rubricId).ToList()
                        : q.Rubric?.Criteria;
                    if (criteria is { Count: > 0 })
                    {
                        var map = criteria.ToDictionary(c => c.Id);
                        criteriaByQuestionId[q.Id] = map;
                        foreach (var c in criteria)
                        {
                            allScopedCriteriaById[c.Id] = c;
                        }
                    }
                }
            }

            var requestedCriterionIds = request.CriterionDetails.Select(d => d.CriterionId).Distinct().ToList();
            var dbCriteriaById = await _context.RubricCriteria
                .AsNoTracking()
                .Where(c => requestedCriterionIds.Contains(c.Id))
                .ToDictionaryAsync(c => c.Id, cancellationToken);

            foreach (var detail in request.CriterionDetails)
            {
                var effectiveSubId = detail.SubmissionId ?? fallbackSubIdForValidation;
                RubricCriterion? matchedCriterion = null;

                if (effectiveSubId.HasValue
                    && nonDraftById.TryGetValue(effectiveSubId.Value, out var detailSub)
                    && criteriaByQuestionId.TryGetValue(detailSub.ExamQuestionId, out var questionCriteria))
                {
                    if (!questionCriteria.TryGetValue(detail.CriterionId, out matchedCriterion))
                    {
                        return Result<OverrideExamScoreResponseDto>.Failure(
                            $"VALIDATION: Tiêu chí '{detail.CriterionId}' không thuộc Rubric của câu hỏi đang hậu kiểm.");
                    }
                }
                else if (allScopedCriteriaById.Count > 0)
                {
                    if (!allScopedCriteriaById.TryGetValue(detail.CriterionId, out matchedCriterion))
                    {
                        return Result<OverrideExamScoreResponseDto>.Failure(
                            $"VALIDATION: Tiêu chí '{detail.CriterionId}' không thuộc Rubric của bài thi đang hậu kiểm.");
                    }
                }
                else if (dbCriteriaById.TryGetValue(detail.CriterionId, out var fallbackCriterion))
                {
                    matchedCriterion = fallbackCriterion;
                }
                else
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        $"VALIDATION: Tiêu chí '{detail.CriterionId}' không tồn tại trong hệ thống.");
                }

                if (detail.AuditedScore > matchedCriterion.MaxScore)
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        $"VALIDATION: Điểm hậu kiểm ({detail.AuditedScore:F2}) của tiêu chí '{matchedCriterion.CriterionName}' vượt quá điểm tối đa ({matchedCriterion.MaxScore:F2}).");
                }
            }

            var deduplicatedForSum = request.CriterionDetails
                .GroupBy(d => (SubmissionId: d.SubmissionId ?? fallbackSubIdForValidation, d.CriterionId))
                .Select(g => g.Last())
                .ToList();
            var groupedBySubmission = deduplicatedForSum
                .GroupBy(d => d.SubmissionId ?? fallbackSubIdForValidation)
                .ToList();
            if (groupedBySubmission.Count == 1)
            {
                var criterionSum = groupedBySubmission[0].Sum(d => d.AuditedScore);
                if (Math.Abs(criterionSum - resolvedRawAuditedScore) > 0.05m)
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        $"VALIDATION: Tổng điểm các tiêu chí chi tiết ({criterionSum:F2}) không khớp với điểm hậu kiểm ({resolvedRawAuditedScore:F2}, sai số cho phép <= 0.05).");
                }
            }
            else if (groupedBySubmission.Count > 1)
            {
                var groupEntries = groupedBySubmission
                    .Select(g => (SubmissionId: g.Key, Sum: g.Sum(d => d.AuditedScore)))
                    .ToList();
                if (groupEntries.Any(entry => entry.Sum > 10.05m))
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        "VALIDATION: Tổng điểm các tiêu chí của một câu hỏi vượt quá thang điểm 10.00.");
                }

                var expectedGroupScore = ComputeExpectedMultiSubmissionScore(
                    groupEntries,
                    nonDraftById,
                    examSetQuestions);
                if (Math.Abs(expectedGroupScore - resolvedRawAuditedScore) > 0.05m)
                {
                    return Result<OverrideExamScoreResponseDto>.Failure(
                        $"VALIDATION: Tổng điểm trọng số các tiêu chí chi tiết ({expectedGroupScore:F2}) không khớp với điểm hậu kiểm ({resolvedRawAuditedScore:F2}, sai số cho phép <= 0.05).");
                }
            }
        }

        var preserveWeightedSubScores = request.IsAuditConfirmation && targetSubmission is null && !hasScoreChanged;

        if (targetSubmission is not null)
        {
            targetSubmission.RequiresPronunciationReview = false;
            targetSubmission.FinalScore = roundedAuditedScore;
            targetSubmission.GradingStatus = "audited";

            // Đồng bộ các câu phụ (follow-up) con đã từng bị ghi đè/hậu kiểm trước đó hoặc đang treo cờ SKIPPED_SYSTEM_ERROR
            // để OfficialExamScoreAggregator không bị giá trị cũ kéo lệch và gỡ chốt chờ xác nhận outage của câu AI_ROLEPLAY nhiều lượt.
            if (!targetSubmission.IsFollowUp)
            {
                foreach (var followUp in nonDraftSubmissions.Where(s =>
                    s.IsFollowUp
                    && s.ExamQuestionId == targetSubmission.ExamQuestionId
                    && s.QuestionItemId == targetSubmission.QuestionItemId))
                {
                    var wasFollowUpOverridden = string.Equals(followUp.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase)
                        || (followUp.FinalScore.HasValue && followUp.AiScore.HasValue && followUp.FinalScore.Value != followUp.AiScore.Value)
                        || (followUp.FinalScore.HasValue && !followUp.AiScore.HasValue);
                    if (wasFollowUpOverridden || OfficialExamTicketScoreHelper.IsUnconfirmedAiRoleplayOutageSubmission(followUp))
                    {
                        if (request.IsAuditConfirmation && !hasScoreChanged)
                        {
                            followUp.FinalScore ??= ResolveSubmissionBaselineScore(followUp) ?? roundedAuditedScore;
                        }
                        else
                        {
                            followUp.FinalScore = roundedAuditedScore;
                        }

                        followUp.GradingStatus = "audited";
                    }
                }
            }
            else
            {
                foreach (var sameSlotTurn in nonDraftSubmissions.Where(s =>
                    s.Id != targetSubmission.Id
                    && s.ExamQuestionId == targetSubmission.ExamQuestionId
                    && s.QuestionItemId == targetSubmission.QuestionItemId
                    && OfficialExamTicketScoreHelper.IsUnconfirmedAiRoleplayOutageSubmission(s)))
                {
                    sameSlotTurn.FinalScore ??= ResolveSubmissionBaselineScore(sameSlotTurn) ?? roundedAuditedScore;
                    sameSlotTurn.GradingStatus = "audited";
                }
            }

            foreach (var sibling in nonDraftSubmissions.Where(s =>
                s.Id != targetSubmission.Id
                && !s.RequiresPronunciationReview
                && !OfficialExamTicketScoreHelper.IsUnconfirmedAiRoleplayOutageSubmission(s)))
            {
                sibling.FinalScore ??= ResolveSubmissionBaselineScore(sibling);
            }
        }
        else if (preserveWeightedSubScores)
        {
            foreach (var submission in nonDraftSubmissions)
            {
                submission.RequiresPronunciationReview = false;
                submission.FinalScore ??= ResolveSubmissionBaselineScore(submission);
                submission.GradingStatus = "audited";
            }
        }
        else
        {
            foreach (var submission in nonDraftSubmissions)
            {
                // Chỉ chạy sau khi đã xác minh đủ AcceptedPronunciationIds ở bước tiền kiểm;
                // gỡ cờ duyệt từng từ để vé không kẹt ở HasPendingPronunciationReview khi khóa vé/chốt ca/công bố.
                submission.RequiresPronunciationReview = false;
                submission.FinalScore = roundedAuditedScore;
                submission.GradingStatus = "audited";
            }
        }

        // An outage on a child turn is acknowledged with the root, without a separate score.
        foreach (var child in ticket.Submissions.Where(s =>
                     !OfficialExamTicketScoreHelper.IsScoreTarget(s) &&
                     OfficialExamTicketScoreHelper.IsUnconfirmedAiRoleplayOutageSubmission(s) &&
                     (targetSubmission == null || (s.ExamQuestionId == targetSubmission.ExamQuestionId &&
                         s.QuestionItemId == targetSubmission.QuestionItemId))))
            child.GradingStatus = "audited";

        var effectiveTicketAuditedScore = roundedAuditedScore;
        if (targetSubmission is not null || (preserveWeightedSubScores && nonDraftSubmissions.Count > 0))
        {
            effectiveTicketAuditedScore = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                    ticket.Submissions,
                    examSetQuestions,
                    treatEmptyAsZero: true)
                ?? roundedAuditedScore;
        }

        var now = DateTime.UtcNow;
        var audit = ticket.LecturerAudit;

        if (audit is null)
        {
            audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = actorId,
                OriginalAiScore = originalAiScore,
                AuditedScore = effectiveTicketAuditedScore,
                OverrideReason = trimmedReason,
                IsLocked = false,
                AuditedAt = now
            };
            _context.LecturerAudits.Add(audit);
        }
        else
        {
            audit.LecturerId = actorId;
            audit.AuditedScore = effectiveTicketAuditedScore;
            audit.OverrideReason = trimmedReason;
            audit.AuditedAt = now;
        }

        if (request.CriterionDetails is { Count: > 0 })
        {
            if (audit.Details.Count > 0)
            {
                if (request.SubmissionId.HasValue && request.SubmissionId.Value != Guid.Empty && nonDraftSubmissions.Count > 1)
                {
                    var staleDetails = audit.Details
                        .Where(d => d.SubmissionId == request.SubmissionId.Value || d.SubmissionId is null)
                        .ToList();
                    if (staleDetails.Count > 0)
                    {
                        _context.LecturerAuditDetails.RemoveRange(staleDetails);
                        foreach (var stale in staleDetails)
                        {
                            audit.Details.Remove(stale);
                        }
                    }
                }
                else
                {
                    _context.LecturerAuditDetails.RemoveRange(audit.Details);
                    audit.Details.Clear();
                }
            }

            var fallbackSubmissionId = request.SubmissionId.HasValue && request.SubmissionId.Value != Guid.Empty
                ? request.SubmissionId.Value
                : (nonDraftSubmissions.Count == 1 ? nonDraftSubmissions.First().Id : (Guid?)null);

            var deduplicatedDetails = request.CriterionDetails
                .GroupBy(d => (SubmissionId: d.SubmissionId ?? fallbackSubmissionId, d.CriterionId))
                .Select(g => g.Last())
                .ToList();

            foreach (var detail in deduplicatedDetails)
            {
                var resolvedComment = !string.IsNullOrWhiteSpace(detail.LecturerComment)
                    ? detail.LecturerComment.Trim()
                    : (!string.IsNullOrWhiteSpace(detail.Comment) ? detail.Comment.Trim() : null);

                var detailEntity = new LecturerAuditDetail
                {
                    Id = Guid.NewGuid(),
                    AuditId = audit.Id,
                    CriterionId = detail.CriterionId,
                    SubmissionId = detail.SubmissionId ?? fallbackSubmissionId,
                    AiScore = detail.AiScore ?? 0m,
                    AuditedScore = Math.Round(detail.AuditedScore, 2, MidpointRounding.AwayFromZero),
                    LecturerComment = resolvedComment
                };
                audit.Details.Add(detailEntity);
                _context.LecturerAuditDetails.Add(detailEntity);
            }
        }

        // Chỉ nâng trạng thái vé từ Kiosk auto-lock (LOCKED && !IsLocked) hoặc SUBMITTED (bài lỗi AI/DLQ)
        // sang AUDITED khi override toàn vé HOẶC 100% submission non-draft khác đã có điểm hợp lệ và không còn failed/đang chấm.
        // Vé vẫn giữ IsLocked = false cho tới khi xác nhận từng bài hoặc chốt điểm toàn ca.
        var isWholeTicketOverride = targetSubmission is null;
        var allNonDraftSubmissionsScored = nonDraftSubmissions.All(s =>
            !string.Equals(s.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
            && OfficialExamTicketScoreHelper.IsValidScore(ResolveSubmissionBaselineScore(s))
            && (s.GradingJob is null
                || (!string.Equals(s.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(s.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase))));

        if (((request.IsAuditConfirmation && ticket.Status == ExamTicketStatus.AiGraded)
                || (ticket.Status == ExamTicketStatus.Locked && !ticket.IsLocked)
                || ticket.Status == ExamTicketStatus.Submitted)
            && (isWholeTicketOverride
                || (allNonDraftSubmissionsScored
                    && !OfficialExamTicketScoreHelper.HasPendingPronunciationReview(ticket)
                    && !OfficialExamTicketScoreHelper.HasPendingAiRoleplayOutageReview(ticket))))
        {
            ticket.Status = ExamTicketStatus.Audited;
        }
        // Other adjustments preserve the ticket status until individual confirmation.

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actorId,
            Action = "OVERRIDE_SCORE",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = originalAiScore.ToString("F2"),
            NewValues = $"{effectiveTicketAuditedScore:F2} | {trimmedReason}",
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        return Result<OverrideExamScoreResponseDto>.Success(new OverrideExamScoreResponseDto
        {
            AuditId = audit.Id,
            TicketId = ticket.Id,
            LecturerId = actorId,
            OriginalAiScore = audit.OriginalAiScore,
            AuditedScore = audit.AuditedScore,
            OverrideReason = audit.OverrideReason,
            TicketStatus = ticket.Status,
            IsLocked = ticket.IsLocked,
            AuditedAt = audit.AuditedAt
        });
    }

    private static decimal? ResolveSubmissionBaselineScore(ExamQuestionSubmission submission) =>
        submission.FinalScore
        ?? submission.AiScore
        ?? submission.AiEvaluations?
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault()
            ?.TotalScore;

    private static decimal? ResolveBaselineCurrentScore(
        StudentExamTicket ticket,
        ExamQuestionSubmission? targetSubmission,
        IReadOnlyList<ExamQuestionSubmission> nonDraftSubmissions,
        IReadOnlyList<ExamSetQuestion>? examSetQuestions)
    {
        if (targetSubmission is not null)
        {
            if (string.Equals(targetSubmission.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
                && !targetSubmission.FinalScore.HasValue)
            {
                return null;
            }

            var subScore = ResolveSubmissionBaselineScore(targetSubmission);
            return OfficialExamTicketScoreHelper.IsValidScore(subScore)
                ? Math.Round(subScore!.Value, 2, MidpointRounding.AwayFromZero)
                : null;
        }

        if (ticket.LecturerAudit is not null
            && OfficialExamTicketScoreHelper.IsValidScore(ticket.LecturerAudit.AuditedScore)
            && (nonDraftSubmissions.Count == 0
                || !OfficialExamTicketScoreHelper.HasUnresolvedFailedSubmission(nonDraftSubmissions)))
        {
            return Math.Round(ticket.LecturerAudit.AuditedScore, 2, MidpointRounding.AwayFromZero);
        }

        var hasAllValidSubmissionScores = nonDraftSubmissions.Count > 0
            && nonDraftSubmissions.All(s =>
                !string.Equals(s.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
                && OfficialExamTicketScoreHelper.IsValidScore(ResolveSubmissionBaselineScore(s)));

        if (!hasAllValidSubmissionScores)
        {
            return null;
        }

        var weightedCurrent = OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                ticket.Submissions,
                examSetQuestions,
                treatEmptyAsZero: true)
            ?? OfficialExamScoreAggregator.ComputeWeightedTicketAiScore(
                ticket.Submissions,
                examSetQuestions,
                treatEmptyAsZero: true);

        return OfficialExamTicketScoreHelper.IsValidScore(weightedCurrent)
            ? Math.Round(weightedCurrent!.Value, 2, MidpointRounding.AwayFromZero)
            : null;
    }

    private static decimal ComputeExpectedMultiSubmissionScore(
        IReadOnlyList<(Guid? SubmissionId, decimal Sum)> groupEntries,
        IReadOnlyDictionary<Guid, ExamQuestionSubmission> nonDraftById,
        IReadOnlyList<ExamSetQuestion>? examSetQuestions)
    {
        if (examSetQuestions is { Count: > 0 })
        {
            var slotByQuestionId = examSetQuestions
                .GroupBy(esq => esq.ExamQuestionId)
                .ToDictionary(g => g.Key, g => g.First());

            var totalWeight = 0m;
            var weightedSum = 0m;
            var allWeighted = true;

            foreach (var entry in groupEntries)
            {
                if (!entry.SubmissionId.HasValue
                    || !nonDraftById.TryGetValue(entry.SubmissionId.Value, out var sub)
                    || !slotByQuestionId.TryGetValue(sub.ExamQuestionId, out var esq)
                    || esq.StructureSlot is not { MaxPoints: > 0m })
                {
                    allWeighted = false;
                    break;
                }

                var effectiveWeight = esq.StructureSlot.MaxPoints;
                if (sub.QuestionItemId.HasValue && esq.ExamQuestion?.Items is { Count: > 0 } items)
                {
                    var item = items.FirstOrDefault(i => i.Id == sub.QuestionItemId.Value);
                    var totalInternalWeight = items.Sum(i => i.InternalWeight > 0m ? i.InternalWeight : 1m);
                    if (item is not null && totalInternalWeight > 0m)
                    {
                        var itemWeight = item.InternalWeight > 0m ? item.InternalWeight : 1m;
                        effectiveWeight = esq.StructureSlot.MaxPoints * (itemWeight / totalInternalWeight);
                    }
                }

                totalWeight += effectiveWeight;
                weightedSum += entry.Sum * effectiveWeight;
            }

            if (allWeighted && totalWeight > 0m)
            {
                return weightedSum / totalWeight;
            }
        }

        return groupEntries.Average(entry => entry.Sum);
    }

    private static DateTime NormalizeUtc(DateTime value) =>
        value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };
}
