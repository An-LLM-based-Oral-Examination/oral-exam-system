using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Common;
using OralExamination.Application.Features.MockExams.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.MockExams.Queries.ResumeMockExamSession;

/// <summary>
/// Handler khôi phục đề + đáp án đã nộp của ca thi thử in_progress.
/// </summary>
public sealed class ResumeMockExamSessionQueryHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null
) : IRequestHandler<ResumeMockExamSessionQuery, Result<ResumeMockExamResponse>>
{
    public async Task<Result<ResumeMockExamResponse>> Handle(
        ResumeMockExamSessionQuery request,
        CancellationToken cancellationToken)
    {
        var lockedOutcome = await context.ExecuteMockExamGradingAsync(request.SessionId, async lockCt =>
        {
            var session = await context.MockExamSessions
                .Include(s => s.Course)
                    .ThenInclude(c => c.AcademicProgram)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.Question!)
                        .ThenInclude(q => q.Clo)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.Question!)
                        .ThenInclude(q => q.QuestionType)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.Question!)
                        .ThenInclude(q => q.Items)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.Question!)
                        .ThenInclude(q => q.Rubric!)
                            .ThenInclude(r => r.Criteria)
                .Include(s => s.Answers)
                    .ThenInclude(a => a.QuestionItem)
                .AsSplitQuery()
                .FirstOrDefaultAsync(s => s.Id == request.SessionId, lockCt);

            if (session is null)
            {
                return (Session: (MockExamSession?)null, BaseDurationMinutes: 0, Error: "NOT_FOUND: Không tìm thấy thông tin ca thi thử.");
            }

            if (session.StudentId != request.StudentId)
            {
                return (Session: (MockExamSession?)null, BaseDurationMinutes: 0, Error: "FORBIDDEN: Bạn không có quyền truy cập ca thi này.");
            }

            if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
            {
                return (Session: (MockExamSession?)null, BaseDurationMinutes: 0, Error: "CONFLICT: Ca thi này đã kết thúc, không thể tiếp tục làm bài.");
            }

            var nowUtc = DateTime.UtcNow;
            var baseDurationMinutes = await MockExamClockHelper.ResolveBaseDurationMinutesAsync(context, session, lockCt);
            var mutated = false;

            if (session.PausedAt is DateTime pausedAt)
            {
                session.ExpiresAt = MockExamClockHelper.ComputeClampedResumeExpiresAt(session, pausedAt, nowUtc, baseDurationMinutes);
                session.PausedAt = null;
                mutated = true;
            }

            if (session.ExpiresAt <= nowUtc)
            {
                // Hết giờ sạch sau khi kẹp trần tối đa MaxPauseExtensionMinutes (15 phút):
                // đóng ca thi an toàn thay vì mở lại vô hạn.
                session.PausedAt = null;
                session.SubmittedAt ??= session.ExpiresAt;
                var hasAnyAnswer = session.Answers.Any(a => !string.IsNullOrWhiteSpace(a.AnswerText));
                if (hasAnyAnswer)
                {
                    session.Status = "submitted";
                }
                else
                {
                    session.Status = "graded";
                    session.TotalScore ??= 0.0m;
                }

                try
                {
                    await context.SaveChangesAsync(lockCt);
                }
                catch (DbUpdateConcurrencyException)
                {
                    await context.MockExamSessions.Entry(session).ReloadAsync(lockCt);
                }

                return (
                    Session: (MockExamSession?)null,
                    BaseDurationMinutes: baseDurationMinutes,
                    Error: $"SESSION_EXPIRED: Ca thi đã hết thời gian làm bài (vượt quá giới hạn cộng bù tạm dừng tối đa {MockExamClockHelper.MaxPauseExtensionMinutes} phút).");
            }

            if (mutated)
            {
                try
                {
                    await context.SaveChangesAsync(lockCt);
                }
                catch (DbUpdateConcurrencyException)
                {
                    await context.MockExamSessions.Entry(session).ReloadAsync(lockCt);
                    if (session.PausedAt != null || !string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
                    {
                        return (Session: (MockExamSession?)null, BaseDurationMinutes: baseDurationMinutes, Error: "CONFLICT: Trạng thái ca thi đã thay đổi. Vui lòng thử lại.");
                    }
                }
            }

            return (Session: (MockExamSession?)session, BaseDurationMinutes: baseDurationMinutes, Error: (string?)null);
        }, cancellationToken);

        if (lockedOutcome.Error is not null || lockedOutcome.Session is null)
        {
            return Result<ResumeMockExamResponse>.Failure(lockedOutcome.Error ?? "CONFLICT: Không thể khôi phục ca thi.");
        }

        var session = lockedOutcome.Session;

        var orderedAnswers = MockExamAnswerOrdering.OrderAnswers(session.Answers);

        var mainAnswers = orderedAnswers.Where(a => !a.IsFollowUp).ToList();

        var resolvedStructure = await MockExamTwoTierHelper.ResolveSessionMockStructureAsync(
            context,
            session,
            cancellationToken);
        var isTwoTier = resolvedStructure is not null
            && MockExamTwoTierHelper.IsTwoTierBlueprint(session.Course, resolvedStructure);

        var questionDtos = await MockExamTwoTierHelper.BuildQuestionDtosAsync(
            mainAnswers,
            storageService,
            session.CourseId,
            cancellationToken);

        var sectionDtos = isTwoTier
            ? await MockExamTwoTierHelper.BuildSectionsDtoAsync(
                resolvedStructure!,
                orderedAnswers,
                storageService,
                session.CourseId,
                cancellationToken)
            : null;

        var answeredDtos = orderedAnswers
            .Where(a =>
                !string.IsNullOrWhiteSpace(a.AnswerText)
                && (a.Status is "answered" or "graded"))
            .Select(a => new MockExamStoredAnswerDto(
                AnswerId: a.Id,
                QuestionId: a.QuestionId,
                Transcript: a.AnswerText ?? string.Empty,
                TimeTakenSeconds: a.TimeTakenSeconds,
                Status: a.Status,
                AnsweredAt: a.AnsweredAt,
                IsFollowUp: a.IsFollowUp,
                ParentAnswerId: a.ParentAnswerId,
                PromptText: a.PromptText,
                QuestionItemId: a.QuestionItemId,
                InputModality: a.InputModality
            ))
            .ToList();

        var course = session.Course;
        var maxFollowUps = session.HasFollowUp
            ? (course is not null && course.MaxFollowUpQuestions > 0 ? Math.Clamp(course.MaxFollowUpQuestions, 1, 5) : 2)
            : 0;
        MockExamActiveFollowUpDto? activeFollowUp = null;
        if (session.HasFollowUp)
        {
            var pendingFollowUp = orderedAnswers.FirstOrDefault(a =>
                a.IsFollowUp
                && (a.Status == "pending" || string.IsNullOrWhiteSpace(a.AnswerText)));

            if (pendingFollowUp is not null && pendingFollowUp.ParentAnswerId is Guid parentId)
            {
                var followUpIndex = orderedAnswers.Count(a =>
                    a.IsFollowUp
                    && a.ParentAnswerId == parentId
                    && (a.Id == pendingFollowUp.Id
                        || (!string.IsNullOrWhiteSpace(a.AnswerText) && a.Status is "answered" or "graded")
                        || a.AnsweredAt <= pendingFollowUp.AnsweredAt));

                var parentMain = orderedAnswers.FirstOrDefault(a => a.Id == parentId);
                var criteriaNames = parentMain?.Question?.Rubric?.Criteria?
                    .OrderBy(c => c.OrderIndex)
                    .Select(c => c.CriterionName)
                    .ToList();
                var answeredFollowUps = orderedAnswers
                    .Where(a => a.IsFollowUp
                                && a.ParentAnswerId == parentId
                                && a.Id != pendingFollowUp.Id
                                && !string.IsNullOrWhiteSpace(a.AnswerText))
                    .ToList();
                var latestAnsweredInThread = answeredFollowUps.LastOrDefault(f => !string.IsNullOrWhiteSpace(f.AnswerText))?.AnswerText
                    ?? parentMain?.AnswerText;
                var previousPrompts = orderedAnswers
                    .Where(a => a.IsFollowUp && a.ParentAnswerId == parentId && a.Id != pendingFollowUp.Id && !string.IsNullOrWhiteSpace(a.PromptText))
                    .Select(a => a.PromptText!.Trim())
                    .ToList();

                var resolvedPrompt = !string.IsNullOrWhiteSpace(pendingFollowUp.PromptText)
                    ? pendingFollowUp.PromptText!.Trim()
                    : FollowUpPromptBuilder.ResolveFollowUpPrompt(
                        courseCode: course?.Code,
                        questionFollowUpPrompt: null,
                        aiGeneratedFollowUpPrompt: null,
                        followUpSequence: Math.Max(1, followUpIndex),
                        weakestCriterionName: null,
                        weakestCriterionDescription: null,
                        criterionNames: criteriaNames,
                        questionContent: parentMain?.Question?.Content ?? parentMain?.Question?.Title ?? string.Empty,
                        sampleAnswer: parentMain?.Question?.SampleAnswer,
                        studentTranscript: latestAnsweredInThread,
                        originalAnswerTranscript: parentMain?.AnswerText,
                        previousFollowUpPrompts: previousPrompts);

                if (string.IsNullOrWhiteSpace(resolvedPrompt))
                {
                    var isEnglishCourse = FollowUpPromptBuilder.IsEnglishCourse(course?.Code, criteriaNames);
                    resolvedPrompt = isEnglishCourse
                        ? "Could you elaborate further and provide a concrete real-life example to support your answer?"
                        : "Hãy làm rõ hơn luận điểm kỹ thuật và ví dụ thực tế liên quan đến câu trả lời của bạn.";
                }

                activeFollowUp = new MockExamActiveFollowUpDto(
                    AnswerId: pendingFollowUp.Id,
                    QuestionId: pendingFollowUp.QuestionId,
                    ParentAnswerId: parentId,
                    Prompt: resolvedPrompt,
                    FollowUpIndex: Math.Max(1, followUpIndex),
                    MaxFollowUps: maxFollowUps
                );
            }
        }

        int maxDailyQuota;
        if (course is not null && course.MaxMockExamsPerDay > 0)
        {
            maxDailyQuota = course.MaxMockExamsPerDay;
        }
        else
        {
            var sysQuotaStr = await context.SystemConfigs
                .AsNoTracking()
                .Where(c => c.Key == "max_mock_exams_per_day" || c.Key == "MaxMockExamsPerDay")
                .Select(c => c.Value)
                .FirstOrDefaultAsync(cancellationToken);
            maxDailyQuota = int.TryParse(sysQuotaStr, out var parsedSysQuota) && parsedSysQuota > 0
                ? parsedSysQuota
                : 3;
        }

        var todayVn = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7));
        var quota = await context.MockExamQuotas
            .AsNoTracking()
            .FirstOrDefaultAsync(
                q => q.StudentId == request.StudentId
                     && q.CourseId == session.CourseId
                     && q.QuotaDate == todayVn,
                cancellationToken);

        var sysBufferStr = await context.SystemConfigs
            .AsNoTracking()
            .Where(c => c.Key == "TranscriptBufferSeconds")
            .Select(c => c.Value)
            .FirstOrDefaultAsync(cancellationToken);

        var transcriptBufferSeconds = CourseLearningPolicyHelper.ResolveTranscriptBufferSeconds(
            course?.TranscriptBufferSeconds,
            sysBufferStr);

        var usedQuota = quota?.UsedCount ?? 0;
        var remainingQuota = Math.Max(0, maxDailyQuota - usedQuota);
        // Bảo toàn thời lượng gốc của đề thi, không phình sai do cộng dồn nhiều lần tạm dừng (pause/resume).
        var durationMinutes = lockedOutcome.BaseDurationMinutes;
        var serverNowUtc = DateTime.UtcNow;
        var remainingSeconds = Math.Max(0, (int)Math.Ceiling((session.ExpiresAt - serverNowUtc).TotalSeconds));

        var response = new ResumeMockExamResponse(
            SessionId: session.Id,
            CourseId: session.CourseId,
            CourseCode: course?.Code ?? string.Empty,
            CourseName: course?.Name ?? string.Empty,
            HasFollowUp: session.HasFollowUp,
            DurationMinutes: durationMinutes,
            StartedAt: session.StartedAt,
            ExpiresAt: session.ExpiresAt,
            UsedQuota: usedQuota,
            RemainingQuota: remainingQuota,
            MaxDailyQuota: maxDailyQuota,
            Questions: questionDtos,
            Answers: answeredDtos,
            ActiveFollowUp: activeFollowUp,
            TranscriptBufferSeconds: transcriptBufferSeconds,
            MaxFollowUps: maxFollowUps,
            ServerNowUtc: serverNowUtc,
            RemainingSeconds: remainingSeconds,
            EnglishStt: SpeechCourseLanguage.UsesEnglishStt(course?.AcademicProgram?.Code, course?.Code),
            ExamInputMode: CourseLearningPolicyHelper.NormalizeExamInputMode(course?.ExamInputMode),
            Sections: sectionDtos
        );

        return Result<ResumeMockExamResponse>.Success(response);
    }
}
