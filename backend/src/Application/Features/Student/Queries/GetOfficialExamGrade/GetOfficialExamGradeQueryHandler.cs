using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Student.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Student.Queries.GetOfficialExamGrade;

/// <summary>
/// Handler truy xuất kết quả điểm thi thật chính thức và Scorecard chi tiết theo CLO/Rubric cho sinh viên trên Student Portal (MF-04).
/// Bảo mật: tuyệt đối KHÔNG trả ExpectedAnswer / ScoringNotes của ExamQuestionItems sang màn sinh viên.
/// </summary>
public sealed class GetOfficialExamGradeQueryHandler(IApplicationDbContext context, AppealWindowOptions? window = null, TimeProvider? clock = null)
    : IRequestHandler<GetOfficialExamGradeQuery, Result<StudentOfficialExamGradeDto>>
{
    private readonly IApplicationDbContext _context = context;

    public async Task<Result<StudentOfficialExamGradeDto>> Handle(
        GetOfficialExamGradeQuery request,
        CancellationToken cancellationToken)
    {
        var ticket = await _context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.Section)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.QuestionType)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.Shift)
                .ThenInclude(s => s.Session)
                    .ThenInclude(ss => ss.Course)
            .Include(t => t.Shift)
                .ThenInclude(s => s.Session)
                    .ThenInclude(ss => ss.CreatedByUser)
            .Include(t => t.LecturerAudit)
                .ThenInclude(la => la!.Lecturer)
            .Include(t => t.Submissions).ThenInclude(sub => sub.PronunciationAssessment)
            .Include(t => t.Submissions).ThenInclude(sub => sub.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(sub => sub.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(sub => sub.AiEvaluations)
                    .ThenInclude(ev => ev.Details)
                        .ThenInclude(d => d.Criterion)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken)
            ?? await _context.StudentExamTickets
                .AsNoTracking()
                .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<StudentOfficialExamGradeDto>.Failure("NOT_FOUND: Vé thi không tồn tại trong hệ thống.");
        }

        if (ticket.StudentId != request.StudentId)
        {
            return Result<StudentOfficialExamGradeDto>.Failure("FORBIDDEN: Bạn không có quyền xem điểm vé thi của sinh viên khác.");
        }

        bool isPublishedOrLocked = AppealWindowPolicy.IsPublished(ticket);

        if (!isPublishedOrLocked)
        {
            return Result<StudentOfficialExamGradeDto>.Failure("UNPROCESSABLE: Điểm ca thi này chưa được Phòng Khảo thí công bố.");
        }

        var orderedExamSetQuestions = ticket.SessionSet?.ExamSet?.ExamSetQuestions?
            .OrderBy(q => q.OrderIndex)
            .ToList() ?? [];

        var nonDraftSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var decisions = await MissingAnswerScores.Approved(_context)
            .Where(a => a.TicketId == ticket.Id).ToListAsync(cancellationToken);
        nonDraftSubmissions.AddRange(MissingAnswerScores.Project(decisions));

        var questionIds = nonDraftSubmissions
            .Select(s => s.ExamQuestionId)
            .Concat(orderedExamSetQuestions.Select(esq => esq.ExamQuestionId))
            .Distinct()
            .ToList();

        var questionMap = questionIds.Count > 0
            ? await _context.ExamQuestions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Where(q => questionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, cancellationToken)
            : new Dictionary<Guid, ExamQuestion>();

        foreach (var assigned in orderedExamSetQuestions)
        {
            if (assigned.ExamQuestion is not null)
                questionMap.TryAdd(assigned.ExamQuestionId, assigned.ExamQuestion);
        }

        decimal? totalScore = ticket.LecturerAudit?.AuditedScore
            ?? OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(
                nonDraftSubmissions,
                orderedExamSetQuestions,
                questionMap,
                treatEmptyAsZero: true);

        static string[]? PronunciationHints(ExamQuestionSubmission? submission) =>
            AuditEvidenceItemBuilder.BuildPronunciationAssessmentDto(submission?.PronunciationAssessment)?.Words
                .Where(w => !string.IsNullOrWhiteSpace(w.Word) && (w.SuspectedMissingEnding ||
                    w.ErrorType is "Mispronunciation" or "Omission"))
                .Select(w => w.Word + " · " + (w.SuspectedMissingEnding ? "Có thể thiếu âm cuối" :
                    w.ErrorType == "Omission" ? "Chưa nghe rõ từ này" : "Cần luyện lại phát âm"))
                .Distinct().Take(10).ToArray();

        var subsByQuestionId = nonDraftSubmissions
            .GroupBy(s => s.ExamQuestionId)
            .ToDictionary(g => g.Key, g => g.OrderBy(s => s.FollowUpIndex).ThenBy(s => s.SubmittedAt).ToList());

        var detailedScorecard = new List<StudentOfficialExamQuestionScorecardDto>();
        var questionCount = Math.Max(orderedExamSetQuestions.Count, subsByQuestionId.Count);
        decimal? equalPoints = questionCount > 0 && (orderedExamSetQuestions.Count == 0
            || orderedExamSetQuestions.Any(q => q.StructureSlot is not { MaxPoints: > 0m }))
            ? 10m / questionCount : null;

        void AppendQuestionScorecards(
            Guid examQuestionId,
            List<ExamQuestionSubmission>? questionSubs,
            ExamStructureSlot? slot)
        {
            var questionPoints = equalPoints ?? slot?.MaxPoints;
            questionMap.TryGetValue(examQuestionId, out var loadedQuestion);
            var examQuestion = loadedQuestion ?? questionSubs?.Select(s => s.ExamQuestion).FirstOrDefault(q => q is not null);
            var resolvedQuestionType = slot?.QuestionType ?? examQuestion?.QuestionType ?? loadedQuestion?.QuestionType;
            var resolvedArchetypeCode = resolvedQuestionType?.ArchetypeCode;
            var reviewConfig = KioskQuestionPresentation.ReviewConfig(examQuestion, slot, resolvedArchetypeCode);
            var resolvedGradingMode = slot?.GradingMode
                ?? (resolvedArchetypeCode is not null
                    ? QuestionArchetype.GetDefaultGradingMode(resolvedArchetypeCode)
                    : null);

            StudentRoleplayTurnDto[]? RoleplayTurns(IEnumerable<ExamQuestionSubmission> submissions)
            {
                if (resolvedArchetypeCode != QuestionArchetype.AiRoleplay) return null;
                // Each follow-up can reference the previous turn rather than the initial answer.
                return submissions.Where(s => s.IsFollowUp)
                    .OrderBy(s => s.FollowUpIndex)
                    .ThenBy(s => s.SubmittedAt)
                    .Select(s => new StudentRoleplayTurnDto(s.FollowUpIndex, s.FollowUpPrompt, s.TranscriptWhisper))
                    .ToArray();
            }

            var resolvedItems = examQuestion?.Items is { Count: > 0 }
                ? examQuestion.Items.OrderBy(i => i.OrderIndex).ThenBy(i => i.Id).ToList()
                : (questionSubs?
                    .Where(s => s.QuestionItem is not null)
                    .Select(s => s.QuestionItem!)
                    .GroupBy(i => i.Id)
                    .Select(g => g.First())
                    .OrderBy(i => i.OrderIndex)
                    .ThenBy(i => i.Id)
                    .ToList() ?? []);

            if (resolvedItems.Count > 0)
            {
                var totalWeight = resolvedItems.Sum(i => i.InternalWeight > 0m ? i.InternalWeight : 1.00m);
                var subsByItemId = (questionSubs ?? [])
                    .Where(s => s.QuestionItemId.HasValue)
                    .GroupBy(s => s.QuestionItemId!.Value)
                    .ToDictionary(g => g.Key, g => g.OrderBy(s => s.FollowUpIndex).ThenBy(s => s.SubmittedAt).ToList());

                foreach (var item in resolvedItems)
                {
                    subsByItemId.TryGetValue(item.Id, out var itemSubs);
                    var itemMain = itemSubs?.FirstOrDefault(s => !s.IsFollowUp && s.FollowUpIndex == 0)
                        ?? itemSubs?.FirstOrDefault(s => !s.IsFollowUp);
                    var itemFollowUps = itemSubs is null
                        ? (IReadOnlyList<ExamQuestionSubmission>)Array.Empty<ExamQuestionSubmission>()
                        : itemSubs
                            .Where(s => itemMain is null || s.Id != itemMain.Id)
                            .OrderBy(s => s.FollowUpIndex)
                            .ThenBy(s => s.SubmittedAt)
                            .ToList();

                    var primarySub = itemMain ?? itemFollowUps.FirstOrDefault();
                    var latestEval = primarySub?.AiEvaluations
                        .OrderByDescending(e => e.EvaluatedAt)
                        .FirstOrDefault();

                    var criteriaScores = latestEval?.Details
                        .Select(d => new StudentOfficialExamCriterionScoreDto(
                            d.Criterion?.CriterionName ?? "Tiêu chí đánh giá",
                            d.Score,
                            d.Criterion?.MaxScore ?? 10m,
                            d.Comment))
                        .ToList() ?? new List<StudentOfficialExamCriterionScoreDto>();

                    var rawItemScore = primarySub is not null
                        ? OfficialExamScoreAggregator.ComputeSubItemEffectiveScore(itemMain, itemFollowUps, useFinalScore: true)
                        : 0m;
                    var itemScore = Math.Clamp(
                        Math.Round(rawItemScore, 2, MidpointRounding.AwayFromZero),
                        0m,
                        10m);

                    var itemWeight = item.InternalWeight > 0m ? item.InternalWeight : 1.00m;
                    decimal? itemEffectiveMaxPoints = questionPoints is > 0m && totalWeight > 0m
                        ? Math.Round(questionPoints.Value * itemWeight / totalWeight, 2, MidpointRounding.AwayFromZero)
                        : null;
                    decimal? itemWeightedScore = questionPoints is > 0m && totalWeight > 0m
                        ? OfficialExamScoreAggregator.ComputeWeightedQuestionScore(rawItemScore, questionPoints * itemWeight / totalWeight)
                        : null;

                    detailedScorecard.Add(new StudentOfficialExamQuestionScorecardDto(
                        examQuestionId,
                        itemScore,
                        criteriaScores,
                        latestEval?.Feedback,
                        null,
                        null,
                        examQuestion?.Title,
                        examQuestion?.Content,
                        examQuestion?.ImageUrl,
                        examQuestion?.ImageDescription,
                        resolvedArchetypeCode == QuestionArchetype.AiRoleplay ? itemMain?.TranscriptWhisper : primarySub?.TranscriptWhisper,
                        primarySub is not null ? ticket.LecturerAudit?.OverrideReason : null,
                        slot?.Section?.OrderIndex,
                        slot?.Section?.Title,
                        questionPoints,
                        itemWeightedScore,
                        slot?.SlotOrderInSection,
                        resolvedQuestionType?.Code,
                        resolvedQuestionType?.Name,
                        resolvedArchetypeCode,
                        resolvedGradingMode,
                        item.Id,
                        item.OrderIndex,
                        item.PromptText,
                        item.InternalWeight,
                        primarySub?.WrittenAnswerText,
                        itemMain?.Id == Guid.Empty ? null : itemMain?.Id,
                        itemEffectiveMaxPoints, reviewConfig, PronunciationHints(primarySub), RoleplayTurns(itemFollowUps)));
                }

                return;
            }

            if (questionSubs is { Count: > 0 })
            {
                var main = questionSubs.FirstOrDefault(s => !s.IsFollowUp && s.FollowUpIndex == 0)
                    ?? questionSubs.FirstOrDefault(s => !s.IsFollowUp);
                var followUps = questionSubs
                    .Where(s => main is null || s.Id != main.Id)
                    .OrderBy(s => s.FollowUpIndex)
                    .ThenBy(s => s.SubmittedAt)
                    .ToList();

                var sub = main ?? followUps[0];
                var latestEval = sub.AiEvaluations
                    .OrderByDescending(e => e.EvaluatedAt)
                    .FirstOrDefault();

                var criteriaScores = latestEval?.Details
                    .Select(d => new StudentOfficialExamCriterionScoreDto(
                        d.Criterion?.CriterionName ?? "Tiêu chí đánh giá",
                        d.Score,
                        d.Criterion?.MaxScore ?? 10m,
                        d.Comment))
                    .ToList() ?? new List<StudentOfficialExamCriterionScoreDto>();

                var questionScore = OfficialExamScoreAggregator.ComputeQuestionEffectiveScore(
                    main,
                    followUps,
                    useFinalScore: true);

                detailedScorecard.Add(new StudentOfficialExamQuestionScorecardDto(
                    sub.ExamQuestionId,
                    questionScore,
                    criteriaScores,
                    latestEval?.Feedback,
                    null,
                    null,
                    examQuestion?.Title,
                    examQuestion?.Content,
                    examQuestion?.ImageUrl,
                    examQuestion?.ImageDescription,
                    resolvedArchetypeCode == QuestionArchetype.AiRoleplay ? main?.TranscriptWhisper : sub.TranscriptWhisper,
                    ticket.LecturerAudit?.OverrideReason,
                    slot?.Section?.OrderIndex,
                    slot?.Section?.Title,
                    questionPoints,
                    questionPoints is > 0m
                        ? OfficialExamScoreAggregator.ComputeWeightedQuestionScore(questionScore, questionPoints)
                        : null,
                    slot?.SlotOrderInSection,
                    resolvedQuestionType?.Code,
                    resolvedQuestionType?.Name,
                    resolvedArchetypeCode,
                    resolvedGradingMode,
                    sub.QuestionItemId,
                    sub.QuestionItem?.OrderIndex,
                    sub.QuestionItem?.PromptText,
                    sub.QuestionItem?.InternalWeight,
                    sub.WrittenAnswerText,
                    main?.Id == Guid.Empty ? null : main?.Id,
                    questionPoints.HasValue ? Math.Round(questionPoints.Value, 2, MidpointRounding.AwayFromZero) : null, reviewConfig, PronunciationHints(sub), RoleplayTurns(followUps)));
                return;
            }

            detailedScorecard.Add(new StudentOfficialExamQuestionScorecardDto(
                examQuestionId,
                0m,
                new List<StudentOfficialExamCriterionScoreDto>(),
                null,
                null,
                null,
                examQuestion?.Title,
                examQuestion?.Content,
                examQuestion?.ImageUrl,
                examQuestion?.ImageDescription,
                null,
                null,
                slot?.Section?.OrderIndex,
                slot?.Section?.Title,
                questionPoints,
                questionPoints is > 0m
                    ? OfficialExamScoreAggregator.ComputeWeightedQuestionScore(0m, questionPoints)
                    : null,
                slot?.SlotOrderInSection,
                resolvedQuestionType?.Code,
                resolvedQuestionType?.Name,
                resolvedArchetypeCode,
                resolvedGradingMode,
                null,
                null,
                null,
                null,
                null,
                null,
                questionPoints.HasValue ? Math.Round(questionPoints.Value, 2, MidpointRounding.AwayFromZero) : null, reviewConfig));
        }

        if (orderedExamSetQuestions.Count > 0)
        {
            var coveredQuestionIds = new HashSet<Guid>();
            foreach (var esq in orderedExamSetQuestions)
            {
                coveredQuestionIds.Add(esq.ExamQuestionId);
                subsByQuestionId.TryGetValue(esq.ExamQuestionId, out var qSubs);
                AppendQuestionScorecards(esq.ExamQuestionId, qSubs, esq.StructureSlot);
            }

            foreach (var extra in subsByQuestionId
                .Where(kv => !coveredQuestionIds.Contains(kv.Key))
                .OrderBy(kv => kv.Value.Min(s => s.SubmittedAt)))
            {
                AppendQuestionScorecards(extra.Key, extra.Value, null);
            }
        }
        else
        {
            foreach (var group in subsByQuestionId.OrderBy(kv => kv.Value.Min(s => s.SubmittedAt)))
            {
                AppendQuestionScorecards(group.Key, group.Value, null);
            }
        }

        var publishedAt = ticket.GradesPublishedAt;
        var hours = (window ?? new AppealWindowOptions()).Hours;
        var restriction = AppealWindowPolicy.Restriction(ticket, (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime, hours);
        var ticketAppeals = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.TicketId == ticket.Id && a.Status != AppealStatus.Cancelled)
            .Select(a => new { a.SubmissionId, a.TargetQuestionId, a.TargetItemId, a.Status })
            .ToListAsync(cancellationToken);
        var hasOpenAppeal = ticketAppeals.Any(a =>
            a.Status == AppealStatus.SubmittedToExamOffice ||
            a.Status == AppealStatus.AssignedToLecturer ||
            a.Status == AppealStatus.RegradedByLecturer);
        var resolvedAppeals = ticketAppeals
            .Where(a => a.Status == AppealStatus.Approved || a.Status == AppealStatus.Rejected)
            .ToList();
        var hasResolvedWholeTicketAppeal = resolvedAppeals.Any(a =>
            !a.SubmissionId.HasValue && !a.TargetQuestionId.HasValue);
        var hasResolvedScopedAppeal = resolvedAppeals.Any(a =>
            a.SubmissionId.HasValue || a.TargetQuestionId.HasValue);

        var hasAnyUnresolvedScope = false;
        if (!AppealWindowPolicy.WholeTicketOnly(ticket) && !hasResolvedWholeTicketAppeal)
        {
            var realMainSubmissions = ticket.Submissions
                .Where(s => !s.IsFollowUp
                    && s.Id != Guid.Empty
                    && !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                .ToList();

            var resolvedSubmissionIds = resolvedAppeals
                .Where(a => a.SubmissionId.HasValue)
                .Select(a => a.SubmissionId!.Value)
                .ToHashSet();

            if (realMainSubmissions.Any(s => !resolvedSubmissionIds.Contains(s.Id)))
            {
                hasAnyUnresolvedScope = true;
            }
            else
            {
                var submittedKeys = realMainSubmissions
                    .Select(s => (s.ExamQuestionId, s.QuestionItemId))
                    .ToHashSet();
                var resolvedTargetKeys = resolvedAppeals
                    .Where(a => !a.SubmissionId.HasValue && a.TargetQuestionId.HasValue)
                    .Select(a => (a.TargetQuestionId!.Value, a.TargetItemId))
                    .ToHashSet();

                foreach (var esq in orderedExamSetQuestions)
                {
                    var examQuestion = esq.ExamQuestion ?? questionMap.GetValueOrDefault(esq.ExamQuestionId);
                    if (examQuestion is null)
                    {
                        continue;
                    }

                    if (examQuestion.Items is { Count: > 0 })
                    {
                        if (examQuestion.Items.Any(item =>
                            !submittedKeys.Contains((esq.ExamQuestionId, (Guid?)item.Id))
                            && !resolvedTargetKeys.Contains((esq.ExamQuestionId, (Guid?)item.Id))))
                        {
                            hasAnyUnresolvedScope = true;
                            break;
                        }
                    }
                    else if (!submittedKeys.Contains((esq.ExamQuestionId, (Guid?)null))
                        && !resolvedTargetKeys.Contains((esq.ExamQuestionId, (Guid?)null)))
                    {
                        hasAnyUnresolvedScope = true;
                        break;
                    }
                }
            }
        }

        var canSubmitWholeTicketAppeal = !hasResolvedWholeTicketAppeal && !hasResolvedScopedAppeal;
        var hasRemainingAppealScope = canSubmitWholeTicketAppeal || hasAnyUnresolvedScope;

        if (hasOpenAppeal)
        {
            restriction = "Đang có đơn phúc khảo được xử lý.";
        }
        else if (restriction is null && hasResolvedWholeTicketAppeal)
        {
            restriction = "Đơn phúc khảo toàn bài thi đã có quyết định xử lý nên không thể gửi lại.";
        }
        else if (restriction is null && !hasRemainingAppealScope)
        {
            restriction = "Tất cả các phạm vi câu hỏi trong bài thi đã có quyết định phúc khảo nên không thể gửi thêm đơn mới.";
        }

        var hasAppeal = ticketAppeals.Count > 0;
        var canAcknowledge = publishedAt.HasValue && !hasAppeal &&
            !ticket.StudentAcknowledgementStatus.Equals("ACKNOWLEDGED", StringComparison.OrdinalIgnoreCase);

        var publishedBy = ticket.Shift?.Session?.CreatedByUser?.Email
            ?? ticket.Shift?.Session?.CreatedByUser?.FullName
            ?? ticket.LecturerAudit?.Lecturer?.Email
            ?? ticket.LecturerAudit?.Lecturer?.FullName;

        return Result<StudentOfficialExamGradeDto>.Success(new StudentOfficialExamGradeDto
        {
            TicketId = ticket.Id,
            StudentCode = ticket.Student?.StudentCode ?? string.Empty,
            FullName = ticket.Student?.FullName ?? string.Empty,
            CourseCode = ticket.Shift?.Session?.Course?.Code ?? string.Empty,
            Status = ticket.Status,
            IsLocked = ticket.IsLocked,
            IsAbsent = OfficialExamTicketScoreHelper.IsAbsent(ticket),
            IsSuspended = OfficialExamTicketScoreHelper.IsSuspended(ticket),
            HasNoAnswers = OfficialExamTicketScoreHelper.HasNoAnswers(ticket),
            SuspensionReason = OfficialExamTicketScoreHelper.ExtractSuspensionReason(ticket),
            TotalScore = totalScore,
            PublishedAt = publishedAt,
            PublishedBy = publishedBy,
            StudentAcknowledgementStatus = ticket.StudentAcknowledgementStatus ?? "PENDING",
            DetailedScorecard = detailedScorecard,
            InternalAppeal = new StudentInternalAppealInfoDto(
                restriction == null,
                restriction ?? "Bạn có thể gửi phúc khảo trước thời điểm hết hạn.",
                (int)Math.Ceiling(hours / 24d),
                "/api/v1/appeals",
                publishedAt?.AddHours(hours),
                canAcknowledge,
                AppealWindowPolicy.WholeTicketOnly(ticket))
        });
    }
}
