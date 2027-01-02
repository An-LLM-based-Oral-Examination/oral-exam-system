using System;
using System.Linq;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class OfficialExamTicketScoreHelper
{
    public static bool IsScoreTarget(ExamQuestionSubmission submission) =>
        !submission.IsFollowUp || submission.RoleplayResponseMode is null;

    public static bool IsSuspended(StudentExamTicket ticket) =>
        ticket.LecturerAudit?.OverrideReason?.StartsWith("[SUSPENDED", StringComparison.OrdinalIgnoreCase) == true;

    public static bool IsAbsent(StudentExamTicket ticket) =>
        ticket.LecturerAudit?.OverrideReason?.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase) == true;

    public static bool HasPendingPronunciationReview(StudentExamTicket ticket) =>
        !IsAbsentOrSuspended(ticket) && ticket.Submissions.Any(s => s.RequiresPronunciationReview);

    public static bool IsUnconfirmedAiRoleplayOutageSubmission(ExamQuestionSubmission submission) =>
        !string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
        && string.Equals(
            submission.FollowUpGenerationStatus,
            OfficialExamRules.FollowUpStatusSkippedSystemError,
            StringComparison.OrdinalIgnoreCase)
        && !string.Equals(submission.GradingStatus, "audited", StringComparison.OrdinalIgnoreCase);

    public static bool HasPendingAiRoleplayOutageReview(StudentExamTicket ticket) =>
        !ticket.IsLocked
        && !IsAbsentOrSuspended(ticket)
        && (ticket.Submissions ?? Array.Empty<ExamQuestionSubmission>())
            .Any(IsUnconfirmedAiRoleplayOutageSubmission);

    public static bool IsAbsentOrSuspended(StudentExamTicket ticket) =>
        IsAbsent(ticket) || IsSuspended(ticket);

    public static string? ExtractSuspensionReason(StudentExamTicket ticket)
    {
        if (!IsSuspended(ticket))
        {
            return null;
        }

        var raw = ticket.LecturerAudit?.OverrideReason?.Trim();
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var closingBracket = raw.IndexOf(']');
        var cleaned = closingBracket >= 0 && closingBracket + 1 < raw.Length
            ? raw[(closingBracket + 1)..].Trim()
            : raw.Length > "[SUSPENDED]".Length && raw.StartsWith("[SUSPENDED]", StringComparison.OrdinalIgnoreCase)
                ? raw["[SUSPENDED]".Length..].Trim()
                : string.Empty;

        var firstLine = cleaned
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .FirstOrDefault()
            ?.Trim();
        return string.IsNullOrWhiteSpace(firstLine)
            ? "Bài thi đã bị đình chỉ do vi phạm quy chế thi."
            : firstLine;
    }

    public static bool HasUnresolvedFailedSubmission(System.Collections.Generic.IEnumerable<ExamQuestionSubmission> nonDraftSubmissions) =>
        nonDraftSubmissions.Any(submission =>
            string.Equals(submission.GradingStatus, "failed", StringComparison.OrdinalIgnoreCase)
            && !IsValidScore(submission.FinalScore ?? submission.AiScore));

    public static bool IsViolationLocked(StudentExamTicket ticket) =>
        ticket.Status == ExamTicketStatus.Locked && !ticket.IsLocked;

    public static bool IsEligibleForAbsentMarking(StudentExamTicket ticket) =>
        ticket.Status == ExamTicketStatus.Scheduled
        && !ticket.IsLocked
        && !ticket.SubmittedAt.HasValue
        && ticket.LecturerAudit is null
        && !ticket.Submissions.Any(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase));

    internal static bool HasSubstantiveSubmissionContent(ExamQuestionSubmission submission) =>
        submission.HasAnswerEvidence();

    public static int CountSubstantiveAnswers(StudentExamTicket ticket)
    {
        if (ticket.Submissions is null || ticket.Submissions.Count == 0)
        {
            return 0;
        }

        return ticket.Submissions.Count(submission =>
            !string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)
            && HasSubstantiveSubmissionContent(submission));
    }

    /// <summary>
    /// Phân biệt thí sinh đã vào thi / đã chốt nộp bài nhưng không trả lời bất kỳ câu hỏi nào (0 câu có nội dung)
    /// với thí sinh Vắng thi ([ABSENT]), Đình chỉ ([SUSPENDED]), Kiosk tự khóa, hoặc đang còn làm bài.
    /// </summary>
    public static bool HasNoAnswers(StudentExamTicket ticket)
    {
        if (IsAbsent(ticket) || IsSuspended(ticket) || IsViolationLocked(ticket))
        {
            return false;
        }

        var isFinalizedOrSubmitted = ticket.SubmittedAt.HasValue
            || ticket.Status is ExamTicketStatus.Submitted
                or ExamTicketStatus.AiGraded
                or ExamTicketStatus.Audited
                or ExamTicketStatus.Locked
                or ExamTicketStatus.Published;

        if (!isFinalizedOrSubmitted)
        {
            return false;
        }

        // Nếu giảng viên hậu kiểm đã chấm điểm > 0 (ví dụ nghe lại ghi âm nhỏ hơn ngưỡng STT), không gắn nhãn không làm câu nào.
        if (ticket.LecturerAudit is not null && ticket.LecturerAudit.AuditedScore > 0m)
        {
            return false;
        }

        var nonDraftSubmissions = (ticket.Submissions ?? Array.Empty<ExamQuestionSubmission>())
            .Where(submission => !string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        // A scored answer can outlive its recording/transcript. Never label a positive result as a blank paper.
        if (nonDraftSubmissions.Any(s => HasSubstantiveSubmissionContent(s) || (s.FinalScore ?? s.AiScore) > 0m))
        {
            return false;
        }

        // Nếu vé có Master Audio nhưng vẫn đang chờ Whisper STT xử lý xong, chưa gắn nhãn không làm câu nào.
        var hasMasterAudio = !string.IsNullOrWhiteSpace(ticket.AudioObjectKey)
            || !string.IsNullOrWhiteSpace(ticket.AudioR2Url)
            || ticket.AudioVerifiedAt.HasValue;

        if (hasMasterAudio)
        {
            var hasPendingStt = ticket.Status == ExamTicketStatus.Submitted
                || nonDraftSubmissions.Any(submission =>
                    string.Equals(submission.GradingStatus, "pending", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(submission.GradingStatus, "transcribing", StringComparison.OrdinalIgnoreCase)
                    || (submission.GradingJob is not null
                        && (string.Equals(submission.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(submission.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase))));

            if (hasPendingStt)
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Kiểm tra xem vé thi của sinh viên đã có điểm hoàn chỉnh hay chưa.
    /// Có điểm khi:
    /// - Không phải vé bị Kiosk tự khóa do vi phạm chưa có quyết định đình chỉ của Khảo thí (Status == LOCKED &amp;&amp; !IsLocked),
    /// - Không có GradingJob đang pending hoặc processing,
    /// - Đã được giảng viên thẩm định (LecturerAudit có điểm AuditedScore 0..10 và OverrideReason không rỗng), HOẶC
    /// - Đã có bản nộp câu hỏi (khác draft) và 100% bản nộp đều có điểm (FinalScore hoặc AiScore trong 0..10) và trạng thái ai_graded/audited.
    /// </summary>
    public static bool HasCompleteScore(StudentExamTicket ticket)
    {
        if (ticket.Status is not (ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Locked))
        {
            return false;
        }

        if (IsViolationLocked(ticket))
        {
            return false;
        }

        var nonDraftSubmissions = ticket.Submissions
            .Where(IsScoreTarget)
            .Where(submission => !string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var hasInFlightGradingJob = nonDraftSubmissions.Any(submission =>
            submission.GradingJob is not null
            && (string.Equals(submission.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                || string.Equals(submission.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)));
        if (hasInFlightGradingJob || HasPendingPronunciationReview(ticket))
        {
            return false;
        }

        if (ticket.LecturerAudit != null)
        {
            if (!IsAbsentOrSuspended(ticket)
                && nonDraftSubmissions.Count > 0
                && HasUnresolvedFailedSubmission(nonDraftSubmissions))
            {
                return false;
            }

            return IsValidScore(ticket.LecturerAudit.AuditedScore)
                && !string.IsNullOrWhiteSpace(ticket.LecturerAudit.OverrideReason);
        }

        if (nonDraftSubmissions.Any() && nonDraftSubmissions.All(submission =>
                submission.GradingStatus is "ai_graded" or "audited"
                && submission.GradingJob?.Status is null or "completed"
                && IsValidScore(submission.FinalScore ?? submission.AiScore)))
        {
            return true;
        }

        return false;
    }

    public static bool IsValidScore(decimal? score) => score is >= 0m and <= 10m;
}
