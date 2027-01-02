using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetNextInClassFollowUp;

public sealed class GetNextInClassFollowUpQueryHandler(
    IApplicationDbContext context,
    IAiGradingService? aiGradingService = null,
    ILogger<GetNextInClassFollowUpQueryHandler>? logger = null,
    IInClassGradingCompletionTracker? gradingCompletionTracker = null,
    IInClassShiftSecurityMonitor? securityMonitor = null)
    : IRequestHandler<GetNextInClassFollowUpQuery, Result<InClassNextFollowUpResponse>>
{
    /// <summary>
    /// Ngân sách chờ GradingQueueWorker chấm xong (bao trùm 1 lượt Gemini ~27s) nhưng vẫn dưới timeout 65s của FE,
    /// để còn chỗ cho nhánh sinh câu phụ dự phòng khi worker kết thúc mà không lưu được kết quả.
    /// </summary>
    public static readonly TimeSpan WorkerGradingWaitBudget = TimeSpan.FromSeconds(30);

    public async Task<Result<InClassNextFollowUpResponse>> Handle(
        GetNextInClassFollowUpQuery request,
        CancellationToken cancellationToken)
    {
        var submission = await context.InClassExamSubmissions
            .AsNoTracking()
            .Include(s => s.Shift)
                .ThenInclude(sh => sh.Class)
                    .ThenInclude(cl => cl.Course)
            .Include(s => s.Shift)
                .ThenInclude(sh => sh.Class)
                    .ThenInclude(cl => cl.CourseOffering)
            .Include(s => s.Question)
                .ThenInclude(q => q!.QuestionType)
            .Include(s => s.ParentSubmission)
            .FirstOrDefaultAsync(
                s => s.Id == request.SubmissionId && s.ShiftId == request.ShiftId && s.StudentId == request.StudentUserId,
                cancellationToken);

        if (submission?.Shift is null)
        {
            return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
        }

        var shift = submission.Shift;
        if (!await InClassShiftAcademicContext.IsOperationalAsync(context, shift.Class, cancellationToken))
        {
            return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.ClassNotFound);
        }

        var questionArchetype = submission.Question?.QuestionType?.ArchetypeCode;
        if (!shift.HasFollowUp ||
            shift.MaxFollowUpQuestions <= 0 ||
            submission.FollowUpIndex >= shift.MaxFollowUpQuestions ||
            submission.QuestionItemId.HasValue ||
            InClassScoreAggregator.DoesArchetypeForbidFollowUp(questionArchetype))
        {
            return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: shift.MaxFollowUpQuestions,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.QuestionId,
                FollowUpPrompt: null));
        }

        int nextFollowUpIndex = submission.FollowUpIndex + 1;

        var utcNow = DateTime.UtcNow;
        var shiftClosed = shift.Status is "CLOSED" or "ENDED" ||
            (InClassShiftLifecycle.IsClosable(shift.Status) && shift.EndTime <= utcNow);
        if (shift.IsLocked ||
            shift.Status == "FINALIZED" ||
            (shiftClosed && !InClassShiftLifecycle.CanAcceptLateAnswer(shift, utcNow)) ||
            (!shiftClosed && shift.Status != "IN_PROGRESS"))
        {
            return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: shift.MaxFollowUpQuestions,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.QuestionId,
                FollowUpPrompt: null));
        }

        var participant = await context.InClassShiftParticipants
            .AsNoTracking()
            .FirstOrDefaultAsync(
                p => p.ShiftId == shift.Id && p.StudentId == request.StudentUserId,
                cancellationToken);

        if (participant is null)
        {
            return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
        }

        if (!shiftClosed && securityMonitor is not null)
        {
            await securityMonitor.EnsureShiftHydratedAsync(context, shift.Id, cancellationToken);
            if (securityMonitor.IsParticipantOnHold(shift.Id, request.StudentUserId, out var holdReason))
            {
                return Result<InClassNextFollowUpResponse>.Failure(
                    InClassShiftErrors.BuildParticipantOnHoldError(holdReason));
            }
        }

        var autoGradedWithoutFollowUp = await TryResolveAutoGradedWithoutFollowUpAsync(
            participant,
            submission,
            shift.MaxFollowUpQuestions,
            cancellationToken);
        if (autoGradedWithoutFollowUp is not null)
        {
            return autoGradedWithoutFollowUp;
        }

        if (participant.FinishedAt.HasValue ||
            string.Equals(participant.Status, "GRADED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(participant.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(participant.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
            (participant.Status == "SUSPENDED" || string.Equals(participant.Status, "ABSENT", StringComparison.OrdinalIgnoreCase)) ||
            (string.Equals(participant.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) &&
             string.IsNullOrWhiteSpace(submission.Transcript)))
        {
            return Result<InClassNextFollowUpResponse>.Failure($"CONFLICT: {InClassShiftErrors.AlreadyParticipated}");
        }

        if (InClassShiftLifecycle.IsPersonalExamAnswerWindowExpired(participant, shift, utcNow))
        {
            return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                HasMoreFollowUp: false,
                FollowUpIndex: submission.FollowUpIndex,
                MaxFollowUpQuestions: shift.MaxFollowUpQuestions,
                ParentSubmissionId: submission.Id,
                QuestionId: submission.QuestionId,
                FollowUpPrompt: null));
        }

        if (string.IsNullOrWhiteSpace(submission.FollowUpPrompt))
        {
            // Nếu GradingQueueWorker đã chấm xong (AI_GRADED/AUDITED) mà không sinh câu phụ -> không gọi LLM lại lần 2.
            if (IsGradedStatus(submission.Status))
            {
                return Result<InClassNextFollowUpResponse>.Success(BuildNoFollowUpResponse(submission, shift.MaxFollowUpQuestions));
            }

            // Chống gọi đôi LLM: bài nộp đã giao cho GradingQueueWorker (chấm + sinh câu phụ trong cùng 1 lượt LLM)
            // thì chờ ngắn có giới hạn để tái sử dụng kết quả worker, tuyệt đối không gọi GradeAnswerAsync song song.
            if (gradingCompletionTracker is not null)
            {
                var waitOutcome = await gradingCompletionTracker.WaitForSettledAsync(
                    submission.Id,
                    WorkerGradingWaitBudget,
                    cancellationToken);

                if (waitOutcome == InClassGradingWaitOutcome.TimedOut)
                {
                    logger?.LogInformation(
                        "Skipping parallel in-class follow-up LLM call because GradingQueueWorker still owns submission {SubmissionId} after {WaitSeconds}s.",
                        submission.Id,
                        WorkerGradingWaitBudget.TotalSeconds);
                    return Result<InClassNextFollowUpResponse>.Success(BuildNoFollowUpResponse(submission, shift.MaxFollowUpQuestions));
                }

                if (waitOutcome is InClassGradingWaitOutcome.Settled or InClassGradingWaitOutcome.NotTracked)
                {
                    // Đọc lại không khóa (AsNoTracking) sau khi worker kết thúc (hoặc vừa hoàn tất trước lúc kiểm tra tracker).
                    var settledSnapshot = await context.InClassExamSubmissions
                        .AsNoTracking()
                        .Where(s => s.Id == submission.Id)
                        .Select(s => new { s.Status, s.FollowUpPrompt })
                        .FirstOrDefaultAsync(cancellationToken);

                    if (settledSnapshot is null)
                    {
                        return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
                    }

                    if (!string.IsNullOrWhiteSpace(settledSnapshot.FollowUpPrompt))
                    {
                        // Tái kiểm tra cửa sổ thi/khóa ca dưới khóa (ShiftId, StudentId) rồi trả đúng câu phụ worker đã lưu.
                        return await PersistOrReuseFollowUpAsync(request, generatedFollowUpPrompt: null, nextFollowUpIndex, cancellationToken);
                    }

                    if (IsGradedStatus(settledSnapshot.Status))
                    {
                        // Worker đã chấm xong và xác định không có câu hỏi phụ (kể cả khi worker vừa nâng participant sang GRADED).
                        return Result<InClassNextFollowUpResponse>.Success(BuildNoFollowUpResponse(submission, shift.MaxFollowUpQuestions));
                    }

                    if (gradingCompletionTracker.IsPending(submission.Id))
                    {
                        // Bài vừa được xếp hàng chấm lại (DLQ replay) trong lúc chờ: worker mới sở hữu, không gọi LLM song song.
                        return Result<InClassNextFollowUpResponse>.Success(BuildNoFollowUpResponse(submission, shift.MaxFollowUpQuestions));
                    }
                }
            }

            var question = await context.PracticeQuestions
                .AsNoTracking()
                .Include(q => q.Course)
                    .ThenInclude(c => c!.AcademicProgram)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r!.Criteria)
                .FirstOrDefaultAsync(q => q.Id == submission.QuestionId, cancellationToken);

            var priorSubmissions = await context.InClassExamSubmissions
                .AsNoTracking()
                .Where(s => s.ShiftId == request.ShiftId && s.StudentId == request.StudentUserId && s.QuestionId == submission.QuestionId)
                .OrderBy(s => s.FollowUpIndex)
                .ToListAsync(cancellationToken);

            var previousFollowUpPrompts = priorSubmissions
                .Select(s => s.FollowUpPrompt)
                .Where(p => !string.IsNullOrWhiteSpace(p))
                .Select(p => p!.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var orderedCriteria = question?.Rubric?.Criteria?
                .OrderBy(c => c.OrderIndex)
                .ToList() ?? new List<RubricCriterion>();

            string? aiFollowUpPrompt = null;

            if (aiGradingService is not null && question is not null && orderedCriteria.Count > 0)
            {
                try
                {
                    var criteriaContext = orderedCriteria
                        .Select(c => new AiGradingCriterion
                        {
                            Id = c.Id.ToString(),
                            Name = c.CriterionName,
                            Description = c.Description ?? string.Empty,
                            MaxScore = c.MaxScore,
                            Weight = c.Weight
                        })
                        .ToList();

                    string? answeredFollowUpPrompt = submission.IsFollowUp
                        ? (!string.IsNullOrWhiteSpace(submission.ParentSubmission?.FollowUpPrompt)
                            ? submission.ParentSubmission!.FollowUpPrompt!.Trim()
                            : previousFollowUpPrompts.LastOrDefault())
                        : null;

                    var aiRequest = new AiGradingRequest
                    {
                        QuestionContent = question.Content,
                        SampleAnswer = question.SampleAnswer ?? string.Empty,
                        CourseCode = question.Course?.Code,
                        AcademicProgramCode = question.Course?.AcademicProgram?.Code,
                        Transcript = submission.Transcript,
                        Criteria = criteriaContext,
                        QuestionImageUrl = question.ImageUrl,
                        QuestionImageDescription = question.ImageDescription,
                        IsFollowUp = submission.IsFollowUp,
                        FollowUpPrompt = answeredFollowUpPrompt,
                        FollowUpIndex = submission.FollowUpIndex,
                        OriginalAnswerTranscript = priorSubmissions.FirstOrDefault(s => !s.IsFollowUp)?.Transcript ?? submission.Transcript,
                        PreviousFollowUpPrompts = previousFollowUpPrompts,
                        ThrowOnTransientFailure = false
                    };

                    var gradingResult = await aiGradingService.GradeAnswerAsync(aiRequest, cancellationToken);
                    if (!gradingResult.IsSuspicious && !string.IsNullOrWhiteSpace(gradingResult.FollowUpPrompt))
                    {
                        var targetCriterion = orderedCriteria.Count > 0
                            ? orderedCriteria[(nextFollowUpIndex - 1) % orderedCriteria.Count]
                            : null;

                        var validatedPrompt = FollowUpPromptBuilder.ResolveFollowUpPrompt(
                            question.Course?.Code,
                            null,
                            gradingResult.FollowUpPrompt,
                            nextFollowUpIndex,
                            targetCriterion?.CriterionName,
                            targetCriterion?.Description,
                            orderedCriteria.Select(c => c.CriterionName),
                            question.Content,
                            question.SampleAnswer,
                            submission.Transcript,
                            priorSubmissions.FirstOrDefault(s => !s.IsFollowUp)?.Transcript ?? submission.Transcript,
                            previousFollowUpPrompts,
                            academicProgramCode: question.Course?.AcademicProgram?.Code);

                        if (!string.IsNullOrWhiteSpace(validatedPrompt))
                        {
                            aiFollowUpPrompt = validatedPrompt;
                        }
                    }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    // Khi LLM gián đoạn tạm thời, không sinh câu mẫu viết sẵn; trả HasMoreFollowUp = false để SV chuyển câu kế tiếp
                    logger?.LogWarning(
                        ex,
                        "AI follow-up generation degraded gracefully for in-class submission {SubmissionId}.",
                        submission.Id);
                }
            }

            if (string.IsNullOrWhiteSpace(aiFollowUpPrompt))
            {
                return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                    HasMoreFollowUp: false,
                    FollowUpIndex: submission.FollowUpIndex,
                    MaxFollowUpQuestions: shift.MaxFollowUpQuestions,
                    ParentSubmissionId: submission.Id,
                    QuestionId: submission.QuestionId,
                    FollowUpPrompt: null));
            }

            return await PersistOrReuseFollowUpAsync(request, aiFollowUpPrompt, nextFollowUpIndex, cancellationToken);
        }

        return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
            HasMoreFollowUp: true,
            FollowUpIndex: nextFollowUpIndex,
            MaxFollowUpQuestions: shift.MaxFollowUpQuestions,
            ParentSubmissionId: submission.Id,
            QuestionId: submission.QuestionId,
            FollowUpPrompt: submission.FollowUpPrompt));
    }

    /// <summary>
    /// Tái kiểm tra toàn bộ trạng thái dưới khóa tuần tự (ShiftId, StudentId), rồi:
    /// (1) trả câu phụ đã lưu sẵn (do GradingQueueWorker hoặc lượt gọi trước), hoặc
    /// (2) lưu câu phụ vừa sinh khi bài chưa được chấm, hoặc (3) trả HasMoreFollowUp = false.
    /// </summary>
    private Task<Result<InClassNextFollowUpResponse>> PersistOrReuseFollowUpAsync(
        GetNextInClassFollowUpQuery request,
        string? generatedFollowUpPrompt,
        int nextFollowUpIndex,
        CancellationToken cancellationToken)
    {
        return context.ExecuteInClassSubmissionAsync(
                request.ShiftId,
                request.StudentUserId,
                async ct =>
                {
                    var latestSubmission = await context.InClassExamSubmissions
                        .Include(s => s.Shift)
                            .ThenInclude(sh => sh.Class)
                                .ThenInclude(cl => cl.Course)
                        .Include(s => s.Shift)
                            .ThenInclude(sh => sh.Class)
                                .ThenInclude(cl => cl.CourseOffering)
                        .FirstOrDefaultAsync(
                            s => s.Id == request.SubmissionId && s.ShiftId == request.ShiftId && s.StudentId == request.StudentUserId,
                            ct);

                    if (latestSubmission?.Shift is null)
                    {
                        return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
                    }

                    if (!await InClassShiftAcademicContext.IsOperationalAsync(context, latestSubmission.Shift.Class, ct))
                    {
                        return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.ClassNotFound);
                    }

                    var lockNow = DateTime.UtcNow;
                    var lockShiftClosed = latestSubmission.Shift.Status is "CLOSED" or "ENDED" ||
                        (InClassShiftLifecycle.IsClosable(latestSubmission.Shift.Status) && latestSubmission.Shift.EndTime <= lockNow);
                    if (latestSubmission.Shift.IsLocked ||
                        latestSubmission.Shift.Status == "FINALIZED" ||
                        (lockShiftClosed && !InClassShiftLifecycle.CanAcceptLateAnswer(latestSubmission.Shift, lockNow)) ||
                        (!lockShiftClosed && latestSubmission.Shift.Status != "IN_PROGRESS"))
                    {
                        return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                            HasMoreFollowUp: false,
                            FollowUpIndex: latestSubmission.FollowUpIndex,
                            MaxFollowUpQuestions: latestSubmission.Shift.MaxFollowUpQuestions,
                            ParentSubmissionId: latestSubmission.Id,
                            QuestionId: latestSubmission.QuestionId,
                            FollowUpPrompt: null));
                    }

                    var latestParticipant = await context.InClassShiftParticipants
                        .AsNoTracking()
                        .FirstOrDefaultAsync(
                            p => p.ShiftId == request.ShiftId && p.StudentId == request.StudentUserId,
                            ct);

                    if (latestParticipant is null)
                    {
                        return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
                    }

                    if (!lockShiftClosed &&
                        securityMonitor is not null &&
                        securityMonitor.IsParticipantOnHold(request.ShiftId, request.StudentUserId, out var lockedHoldReason))
                    {
                        return Result<InClassNextFollowUpResponse>.Failure(
                            InClassShiftErrors.BuildParticipantOnHoldError(lockedHoldReason));
                    }

                    var lockedAutoGradedWithoutFollowUp = await TryResolveAutoGradedWithoutFollowUpAsync(
                        latestParticipant,
                        latestSubmission,
                        latestSubmission.Shift.MaxFollowUpQuestions,
                        ct);
                    if (lockedAutoGradedWithoutFollowUp is not null)
                    {
                        return lockedAutoGradedWithoutFollowUp;
                    }

                    if (latestParticipant.FinishedAt.HasValue ||
                        string.Equals(latestParticipant.Status, "GRADED", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(latestParticipant.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(latestParticipant.Status, "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
                        (latestParticipant.Status == "SUSPENDED" || string.Equals(latestParticipant.Status, "ABSENT", StringComparison.OrdinalIgnoreCase)) ||
                        (string.Equals(latestParticipant.Status, "SUBMITTED", StringComparison.OrdinalIgnoreCase) &&
                         string.IsNullOrWhiteSpace(latestSubmission.Transcript)))
                    {
                        return Result<InClassNextFollowUpResponse>.Failure($"CONFLICT: {InClassShiftErrors.AlreadyParticipated}");
                    }

                    if (InClassShiftLifecycle.IsPersonalExamAnswerWindowExpired(latestParticipant, latestSubmission.Shift, lockNow))
                    {
                        return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                            HasMoreFollowUp: false,
                            FollowUpIndex: latestSubmission.FollowUpIndex,
                            MaxFollowUpQuestions: latestSubmission.Shift.MaxFollowUpQuestions,
                            ParentSubmissionId: latestSubmission.Id,
                            QuestionId: latestSubmission.QuestionId,
                            FollowUpPrompt: null));
                    }

                    if (string.IsNullOrWhiteSpace(latestSubmission.FollowUpPrompt))
                    {
                        if (IsGradedStatus(latestSubmission.Status) || string.IsNullOrWhiteSpace(generatedFollowUpPrompt))
                        {
                            return Result<InClassNextFollowUpResponse>.Success(BuildNoFollowUpResponse(
                                latestSubmission,
                                latestSubmission.Shift.MaxFollowUpQuestions));
                        }

                        latestSubmission.FollowUpPrompt = generatedFollowUpPrompt;
                        await context.SaveChangesAsync(ct);
                    }

                    return Result<InClassNextFollowUpResponse>.Success(new InClassNextFollowUpResponse(
                        HasMoreFollowUp: true,
                        FollowUpIndex: nextFollowUpIndex,
                        MaxFollowUpQuestions: latestSubmission.Shift.MaxFollowUpQuestions,
                        ParentSubmissionId: latestSubmission.Id,
                        QuestionId: latestSubmission.QuestionId,
                        FollowUpPrompt: latestSubmission.FollowUpPrompt));
                },
                cancellationToken);
    }

    /// <summary>
    /// Nhận diện trường hợp GradingQueueWorker đã chấm xong câu chính cuối (không sinh câu phụ) và tự nâng
    /// participant.Status = "GRADED" trong khi sinh viên chưa bấm nộp bài kết thúc (FinishedAt == null).
    /// </summary>
    private static bool IsAutoGradedWithoutFollowUp(
        InClassShiftParticipant participant,
        InClassExamSubmission submission) =>
        !participant.FinishedAt.HasValue &&
        string.Equals(participant.Status, "GRADED", StringComparison.OrdinalIgnoreCase) &&
        string.IsNullOrWhiteSpace(submission.FollowUpPrompt) &&
        IsGradedStatus(submission.Status);

    /// <summary>
    /// Tránh 409 CONFLICT khi participant vừa được worker nâng GRADED (không câu phụ) nhưng snapshot
    /// submission vẫn còn SUBMITTED do TOCTOU giữa hai lần đọc AsNoTracking.
    /// </summary>
    private async Task<Result<InClassNextFollowUpResponse>?> TryResolveAutoGradedWithoutFollowUpAsync(
        InClassShiftParticipant participant,
        InClassExamSubmission submission,
        int maxFollowUpQuestions,
        CancellationToken cancellationToken)
    {
        if (IsAutoGradedWithoutFollowUp(participant, submission))
        {
            return Result<InClassNextFollowUpResponse>.Success(
                BuildNoFollowUpResponse(submission, maxFollowUpQuestions));
        }

        if (participant.FinishedAt.HasValue ||
            !string.Equals(participant.Status, "GRADED", StringComparison.OrdinalIgnoreCase) ||
            !string.IsNullOrWhiteSpace(submission.FollowUpPrompt))
        {
            return null;
        }

        if (gradingCompletionTracker is not null)
        {
            await gradingCompletionTracker.WaitForSettledAsync(
                submission.Id,
                WorkerGradingWaitBudget,
                cancellationToken);
        }

        var freshSnapshot = await context.InClassExamSubmissions
            .AsNoTracking()
            .Where(s => s.Id == submission.Id)
            .Select(s => new { s.Status, s.FollowUpPrompt })
            .FirstOrDefaultAsync(cancellationToken);

        if (freshSnapshot is null)
        {
            return Result<InClassNextFollowUpResponse>.Failure(InClassShiftErrors.SubmissionNotFound);
        }

        if (string.IsNullOrWhiteSpace(freshSnapshot.FollowUpPrompt) && IsGradedStatus(freshSnapshot.Status))
        {
            return Result<InClassNextFollowUpResponse>.Success(
                BuildNoFollowUpResponse(submission, maxFollowUpQuestions));
        }

        return null;
    }

    private static bool IsGradedStatus(string? status) =>
        string.Equals(status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "FINALIZED", StringComparison.OrdinalIgnoreCase);

    private static InClassNextFollowUpResponse BuildNoFollowUpResponse(
        InClassExamSubmission submission,
        int maxFollowUpQuestions) =>
        new(
            HasMoreFollowUp: false,
            FollowUpIndex: submission.FollowUpIndex,
            MaxFollowUpQuestions: maxFollowUpQuestions,
            ParentSubmissionId: submission.Id,
            QuestionId: submission.QuestionId,
            FollowUpPrompt: null);
}
