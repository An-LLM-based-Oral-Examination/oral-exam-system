using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.MockExams.Commands.SubmitMockExamSession;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.DeadLetterQueue.Commands.ReplayDlqTask;

public class ReplayDlqTaskCommandHandler : IRequestHandler<ReplayDlqTaskCommand, Result<Unit>>
{
    private readonly IApplicationDbContext _context;
    private readonly IGradingQueueChannel _gradingQueueChannel;
    private readonly IAiGradingService? _aiGradingService;

    public ReplayDlqTaskCommandHandler(
        IApplicationDbContext context,
        IGradingQueueChannel gradingQueueChannel,
        IAiGradingService? aiGradingService = null)
    {
        _context = context;
        _gradingQueueChannel = gradingQueueChannel;
        _aiGradingService = aiGradingService;
    }

    public async Task<Result<Unit>> Handle(ReplayDlqTaskCommand request, CancellationToken cancellationToken)
    {
        var actor = await DlqAuthorization.ActorAsync(_context, request.ActorUserId, request.ActorRole, true, cancellationToken);
        if (actor is null) return Result<Unit>.Failure(DlqAuthorization.Forbidden);

        var dlqItem = await _context.DeadLetterQueues
            .FirstOrDefaultAsync(q => q.Id == request.Id, cancellationToken);

        if (dlqItem == null)
        {
            return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy tác vụ xử lý lại tương ứng.");
        }

        if (!await DlqAuthorization.CanAccessAsync(_context, actor, dlqItem, cancellationToken))
            return Result<Unit>.Failure(DlqAuthorization.Forbidden);

        if (dlqItem.Status == "resolved")
        {
            return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại đã được giải quyết trước đó.");
        }

        var canonicalFlow = DlqAuthorization.Flow(dlqItem);
        var isInClassTask = canonicalFlow == "IN_CLASS_EXAM";
        var isPracticeOrMockTask = canonicalFlow is "PRACTICE" or "MOCK_EXAM";
        var isOfficialTask = canonicalFlow == "OFFICIAL_EXAM";

        if (request.ActorRole != null)
        {
            if (isPracticeOrMockTask && !string.Equals(request.ActorRole, "admin", StringComparison.OrdinalIgnoreCase))
            {
                return Result<Unit>.Failure("FORBIDDEN: Chỉ có Quản trị viên mới có quyền chạy lại tác vụ Luyện tập hoặc Thi thử.");
            }

            if (isOfficialTask && !string.Equals(request.ActorRole, "examination_officer", StringComparison.OrdinalIgnoreCase))
            {
                return Result<Unit>.Failure("FORBIDDEN: Chỉ có Cán bộ Khảo thí mới có quyền chạy lại tác vụ Thi thật.");
            }

            if (isInClassTask &&
                !string.Equals(request.ActorRole, "admin", StringComparison.OrdinalIgnoreCase))
            {
                return Result<Unit>.Failure("FORBIDDEN: Chỉ có Quản trị viên mới có quyền chạy lại tác vụ Ca thi trong lớp.");
            }
        }

        var options = new JsonSerializerOptions
        {
            PropertyNameCaseInsensitive = true
        };

        var now = DateTime.UtcNow;
        var wasAbandoned = string.Equals(dlqItem.Status, "abandoned", StringComparison.OrdinalIgnoreCase);

        if (string.Equals(dlqItem.TaskType, "OfficialExamGrading", StringComparison.OrdinalIgnoreCase))
        {
            OfficialExamGradingTask? officialTask;
            try
            {
                officialTask = JsonSerializer.Deserialize<OfficialExamGradingTask>(dlqItem.PayloadJson, options);
            }
            catch (Exception)
            {
                return Result<Unit>.Failure("Không thể giải mã dữ liệu tác vụ do định dạng không hợp lệ.");
            }

            if (officialTask == null || (officialTask.JobId == Guid.Empty && officialTask.SubmissionId == Guid.Empty))
            {
                return Result<Unit>.Failure("Dữ liệu tác vụ chấm thi chính thức sau khi giải mã không hợp lệ.");
            }

            var lookupJob = await _context.GradingJobs
                .AsNoTracking()
                .FirstOrDefaultAsync(j => j.Id == officialTask.JobId || j.SubmissionId == officialTask.SubmissionId, cancellationToken);

            if (lookupJob == null)
            {
                return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy công việc chấm điểm tương ứng với tác vụ xử lý lại này.");
            }

            var ticketId = await _context.ExamQuestionSubmissions
                .AsNoTracking()
                .Where(s => s.Id == lookupJob.SubmissionId)
                .Select(s => (Guid?)s.TicketId)
                .FirstOrDefaultAsync(cancellationToken);

            async Task<Result<Unit>> ReplayOfficialJobLockedAsync(CancellationToken ct)
            {
                var trackedDlq = await _context.DeadLetterQueues
                    .FirstOrDefaultAsync(q => q.Id == request.Id, ct);
                if (trackedDlq == null)
                {
                    return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy tác vụ xử lý lại tương ứng.");
                }

                if (trackedDlq.Status == "resolved")
                {
                    return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại đã được giải quyết trước đó.");
                }

                var job = await _context.GradingJobs
                    .FirstOrDefaultAsync(j => j.Id == lookupJob.Id, ct);
                if (job == null)
                {
                    return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy công việc chấm điểm tương ứng với tác vụ xử lý lại này.");
                }

                var submission = await _context.ExamQuestionSubmissions
                    .Include(s => s.Ticket)
                        .ThenInclude(t => t!.LecturerAudit)
                    .FirstOrDefaultAsync(s => s.Id == job.SubmissionId, ct)
                    ?? await _context.ExamQuestionSubmissions
                        .FirstOrDefaultAsync(s => s.Id == job.SubmissionId, ct);

                var isTicketLockedOrPublished = submission?.Ticket?.IsLocked == true
                    || submission?.Ticket?.LecturerAudit?.IsLocked == true
                    || submission?.Ticket?.GradesPublishedAt.HasValue == true
                    || string.Equals(submission?.Ticket?.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase);

                if (isTicketLockedOrPublished)
                {
                    trackedDlq.Status = "resolved";
                    trackedDlq.ResolvedAt = now;
                    trackedDlq.NextRetryAt = null;
                    trackedDlq.LastAttemptAt = now;
                    trackedDlq.ResolutionNotes = "Bỏ qua xử lý lại do vé thi đã khóa một chiều hoặc đã công bố điểm.";
                    if (wasAbandoned) trackedDlq.RetryCount = 0;
                    if (request.ActorUserId.HasValue) trackedDlq.ResolvedByUserId = request.ActorUserId.Value;

                    await _context.SaveChangesAsync(ct);
                    return Result<Unit>.Failure("Bỏ qua xử lý lại do vé thi đã khóa một chiều hoặc đã công bố điểm.");
                }

                if (string.Equals(job.Status, "processing", StringComparison.OrdinalIgnoreCase)
                    && (!job.LockedUntil.HasValue || job.LockedUntil.Value > now))
                {
                    return Result<Unit>.Failure(
                        "CONFLICT: Tác vụ chấm điểm đang được hệ thống xử lý, vui lòng chờ hoàn tất trước khi thử lại.");
                }

                var isOfficialSubmissionAlreadyGraded = submission != null &&
                    (string.Equals(submission.GradingStatus, "ai_graded", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(submission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase));

                if (!isOfficialSubmissionAlreadyGraded && job.Status != "completed")
                {
                    job.Status = "pending";
                    job.NextAttemptAt = now;
                    job.LockedUntil = null;
                    if (wasAbandoned || job.AttemptCount >= 5)
                    {
                        job.AttemptCount = 0;
                    }
                    job.UpdatedAt = now;

                    if (submission != null && string.Equals(submission.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase))
                    {
                        var canResumeFromTranscribed = officialTask.ResumeFromTranscribed
                            && !submission.IsSuspicious
                            && !string.IsNullOrWhiteSpace(submission.TranscriptWhisper);
                        submission.GradingStatus = canResumeFromTranscribed ? "transcribed" : "pending";
                    }
                }

                trackedDlq.Status = "resolved";
                trackedDlq.ResolvedAt = now;
                trackedDlq.NextRetryAt = null;
                trackedDlq.LastAttemptAt = now;
                if (wasAbandoned) trackedDlq.RetryCount = 0;
                if (request.ActorUserId.HasValue) trackedDlq.ResolvedByUserId = request.ActorUserId.Value;

                await _context.SaveChangesAsync(ct);
                return Result<Unit>.Success(Unit.Value);
            }

            if (ticketId.HasValue && ticketId.Value != Guid.Empty)
            {
                return await _context.ExecuteTicketDecisionAsync(
                    ticketId.Value,
                    ReplayOfficialJobLockedAsync,
                    cancellationToken);
            }

            return await ReplayOfficialJobLockedAsync(cancellationToken);
        }

        if (canonicalFlow == "MOCK_EXAM")
        {
            Guid sessionId = Guid.Empty;
            Guid studentId = Guid.Empty;
            try
            {
                using var doc = JsonDocument.Parse(dlqItem.PayloadJson);
                var root = doc.RootElement;
                if (root.TryGetProperty("SessionId", out var sidProp) || root.TryGetProperty("sessionId", out sidProp))
                {
                    sidProp.TryGetGuid(out sessionId);
                }
                if (root.TryGetProperty("StudentId", out var stidProp) || root.TryGetProperty("studentId", out stidProp))
                {
                    stidProp.TryGetGuid(out studentId);
                }
            }
            catch (JsonException)
            {
                if (dlqItem.CorrelationId.HasValue)
                {
                    sessionId = dlqItem.CorrelationId.Value;
                }
            }

            if (sessionId == Guid.Empty && dlqItem.CorrelationId.HasValue)
            {
                sessionId = dlqItem.CorrelationId.Value;
            }

            if (sessionId == Guid.Empty)
            {
                return Result<Unit>.Failure("Dữ liệu tác vụ chấm thi thử không chứa mã phiên thi hợp lệ.");
            }

            var session = await _context.MockExamSessions
                .FirstOrDefaultAsync(s => s.Id == sessionId, cancellationToken);

            if (session == null)
            {
                return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy phiên thi thử tương ứng với tác vụ xử lý lại này.");
            }

            if (!string.Equals(session.Status, "graded", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
            {
                session.Status = "submitted";
                session.TotalScore = null;

                if (_aiGradingService != null)
                {
                    // Chuyển DLQ sang pending (và reset RetryCount nếu trước đó bị abandoned) rồi lưu sạch
                    // trước khi kích hoạt chấm lại để SubmitMockExamSession nhận diện hasRetryableDlq hợp lệ.
                    dlqItem.Status = "pending";
                    dlqItem.NextRetryAt = null;
                    dlqItem.LastAttemptAt = now;
                    if (wasAbandoned)
                    {
                        dlqItem.RetryCount = 0;
                    }

                    await _context.SaveChangesAsync(cancellationToken);

                    try
                    {
                        var submitHandler = new SubmitMockExamSessionCommandHandler(_context, _aiGradingService);
                        var submitRes = await submitHandler.Handle(new SubmitMockExamSessionCommand(session.Id, session.StudentId), cancellationToken);
                        if (!submitRes.IsSuccess)
                        {
                            dlqItem.LastAttemptAt = now;
                            dlqItem.ErrorMessage = submitRes.Error;
                            await _context.SaveChangesAsync(cancellationToken);
                            return Result<Unit>.Failure($"Chạy lại chấm thi thử thất bại: {StripInternalPrefix(submitRes.Error)}");
                        }
                    }
                    catch (Exception ex)
                    {
                        dlqItem.LastAttemptAt = now;
                        dlqItem.ErrorMessage = ex.Message;
                        await _context.SaveChangesAsync(cancellationToken);
                        return Result<Unit>.Failure("Chạy lại chấm thi thử thất bại do lỗi hệ thống tạm thời, vui lòng thử lại sau.");
                    }
                }
            }

            dlqItem.Status = "resolved";
            dlqItem.ResolvedAt = now;
            dlqItem.NextRetryAt = null;
            dlqItem.LastAttemptAt = now;
            if (wasAbandoned) dlqItem.RetryCount = 0;
            if (request.ActorUserId.HasValue) dlqItem.ResolvedByUserId = request.ActorUserId.Value;

            await _context.SaveChangesAsync(cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }

        if (isInClassTask)
        {
            var canonicalSubmission = await DlqAuthorization.InClassSubmissionAsync(_context, dlqItem, cancellationToken);
            if (canonicalSubmission is null) return Result<Unit>.Failure(DlqAuthorization.Forbidden);

            if (IsInFlight(dlqItem, now))
            {
                return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại này vừa được đưa lại vào hàng đợi chấm điểm, vui lòng chờ hệ thống xử lý trước khi thử lại.");
            }

            GradingTask? inClassTask = null;
            Guid submissionId = dlqItem.CorrelationId ?? Guid.Empty;

            if (!string.IsNullOrWhiteSpace(dlqItem.PayloadJson))
            {
                try
                {
                    inClassTask = JsonSerializer.Deserialize<GradingTask>(dlqItem.PayloadJson, options);
                    if (inClassTask?.InClassSubmissionId.HasValue == true && inClassTask.InClassSubmissionId.Value != Guid.Empty)
                    {
                        submissionId = inClassTask.InClassSubmissionId.Value;
                    }
                }
                catch (Exception)
                {
                    if (submissionId == Guid.Empty)
                    {
                        return Result<Unit>.Failure("Không thể giải mã dữ liệu tác vụ do định dạng không hợp lệ.");
                    }
                }
            }

            if (submissionId == Guid.Empty)
            {
                return Result<Unit>.Failure("Dữ liệu tác vụ chấm ca thi trong lớp không chứa mã bài nộp hợp lệ.");
            }

            var submission = await _context.InClassExamSubmissions
                .FirstOrDefaultAsync(s => s.Id == submissionId, cancellationToken);

            if (submission == null)
            {
                return Result<Unit>.Failure("NOT_FOUND: Không tìm thấy bài nộp ca thi trong lớp tương ứng với tác vụ xử lý lại này.");
            }

            var shift = await _context.InClassExamShifts
                .AsNoTracking()
                .FirstOrDefaultAsync(sh => sh.Id == submission.ShiftId, cancellationToken);

            var isInClassAlreadyGradedOrLocked = submission.AiScore.HasValue ||
                string.Equals(submission.Status, "AI_GRADED", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(submission.Status, "AUDITED", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(submission.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase) ||
                shift?.IsLocked == true ||
                string.Equals(shift?.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase);

            if (isInClassAlreadyGradedOrLocked)
            {
                dlqItem.Status = "resolved";
                dlqItem.ResolvedAt = now;
                dlqItem.NextRetryAt = null;
                dlqItem.LastAttemptAt = now;
                if (wasAbandoned) dlqItem.RetryCount = 0;
                if (request.ActorUserId.HasValue) dlqItem.ResolvedByUserId = request.ActorUserId.Value;

                await _context.SaveChangesAsync(cancellationToken);
                return Result<Unit>.Success(Unit.Value);
            }

            submission.Status = "SUBMITTED";
            if (wasAbandoned) dlqItem.RetryCount = 0;
            if (request.ActorUserId.HasValue) dlqItem.ResolvedByUserId = request.ActorUserId.Value;
            dlqItem.Status = "pending";
            dlqItem.ResolvedAt = null;
            dlqItem.NextRetryAt = now.AddMinutes(15);
            dlqItem.LastAttemptAt = now;
            dlqItem.CorrelationId ??= submission.Id;

            inClassTask ??= new GradingTask
            {
                AnswerId = submission.Id,
                SessionId = submission.ShiftId,
                QuestionId = submission.QuestionId,
                StudentId = submission.StudentId,
                AnswerText = submission.Transcript ?? string.Empty,
                IsFollowUp = false,
                IsFullSession = false,
                InClassSubmissionId = submission.Id
            };

            // Never enqueue client/payload resource identities after authorizing a different record.
            inClassTask.AnswerId = submission.Id;
            inClassTask.SessionId = submission.ShiftId;
            inClassTask.QuestionId = submission.QuestionId;
            inClassTask.StudentId = submission.StudentId;
            inClassTask.InClassSubmissionId = submission.Id;
            inClassTask.AnswerText = submission.Transcript ?? string.Empty;
            inClassTask.IsFollowUp = submission.IsFollowUp;
            inClassTask.ParentAnswerId = submission.ParentSubmissionId;

            await _context.SaveChangesAsync(cancellationToken);
            await _gradingQueueChannel.EnqueueAsync(inClassTask, cancellationToken);
            return Result<Unit>.Success(Unit.Value);
        }

        if (IsInFlight(dlqItem, now))
        {
            return Result<Unit>.Failure("CONFLICT: Tác vụ xử lý lại này vừa được đưa lại vào hàng đợi chấm điểm, vui lòng chờ hệ thống xử lý trước khi thử lại.");
        }

        GradingTask? gradingTask;
        try
        {
            gradingTask = JsonSerializer.Deserialize<GradingTask>(dlqItem.PayloadJson, options);
        }
        catch (Exception)
        {
            return Result<Unit>.Failure("Không thể giải mã dữ liệu tác vụ do định dạng không hợp lệ.");
        }

        if (gradingTask == null)
        {
            return Result<Unit>.Failure("Dữ liệu tác vụ sau khi giải mã bị rỗng.");
        }

        if (gradingTask.AnswerId != Guid.Empty)
        {
            var answer = await _context.PracticeAnswers
                .FirstOrDefaultAsync(a => a.Id == gradingTask.AnswerId, cancellationToken);
            if (answer != null)
            {
                if (string.Equals(answer.Status, "graded", StringComparison.OrdinalIgnoreCase))
                {
                    dlqItem.Status = "resolved";
                    dlqItem.ResolvedAt = now;
                    dlqItem.NextRetryAt = null;
                    dlqItem.LastAttemptAt = now;
                    if (wasAbandoned) dlqItem.RetryCount = 0;
                    if (request.ActorUserId.HasValue) dlqItem.ResolvedByUserId = request.ActorUserId.Value;
                    await _context.SaveChangesAsync(cancellationToken);
                    return Result<Unit>.Success(Unit.Value);
                }

                answer.Status = "pending";
            }

            dlqItem.CorrelationId ??= gradingTask.AnswerId;
        }

        if (wasAbandoned) dlqItem.RetryCount = 0;
        if (request.ActorUserId.HasValue) dlqItem.ResolvedByUserId = request.ActorUserId.Value;
        dlqItem.Status = "pending";
        dlqItem.ResolvedAt = null;
        dlqItem.NextRetryAt = now.AddMinutes(15);
        dlqItem.LastAttemptAt = now;

        await _context.SaveChangesAsync(cancellationToken);
        await _gradingQueueChannel.EnqueueAsync(gradingTask, cancellationToken);

        return Result<Unit>.Success(Unit.Value);
    }

    private static bool IsInFlight(OralExamination.Domain.Entities.DeadLetterQueue dlqItem, DateTime now) =>
        string.Equals(dlqItem.Status, "pending", StringComparison.OrdinalIgnoreCase) &&
        dlqItem.NextRetryAt.HasValue &&
        dlqItem.NextRetryAt.Value > now &&
        dlqItem.LastAttemptAt.HasValue &&
        dlqItem.LastAttemptAt.Value >= now.AddMinutes(-2);

    private static string StripInternalPrefix(string? error)
    {
        if (string.IsNullOrWhiteSpace(error)) return string.Empty;
        string[] prefixes = ["FORBIDDEN:", "LOCKED:", "CONFLICT:", "NOT_FOUND:", "BAD_REQUEST:", "UNPROCESSABLE:", "VALIDATION:", "DEFERRED_GRADING:"];
        var trimmed = error.Trim();
        foreach (var prefix in prefixes)
        {
            if (trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return trimmed[prefix.Length..].Trim();
            }
        }
        return trimmed;
    }
}
