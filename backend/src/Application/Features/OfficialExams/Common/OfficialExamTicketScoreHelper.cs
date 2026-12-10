using System;
using System.Linq;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class OfficialExamTicketScoreHelper
{
    public static bool IsSuspended(StudentExamTicket ticket) =>
        ticket.LecturerAudit?.OverrideReason?.StartsWith("[SUSPENDED", StringComparison.OrdinalIgnoreCase) == true;

    public static bool IsAbsent(StudentExamTicket ticket) =>
        ticket.LecturerAudit?.OverrideReason?.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase) == true;

    public static bool IsViolationLocked(StudentExamTicket ticket) =>
        ticket.Status == ExamTicketStatus.Locked && !ticket.IsLocked;

    public static bool IsEligibleForAbsentMarking(StudentExamTicket ticket) =>
        ticket.Status == ExamTicketStatus.Scheduled
        && !ticket.IsLocked
        && !ticket.SubmittedAt.HasValue
        && ticket.LecturerAudit is null
        && !ticket.Submissions.Any(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase));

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
            .Where(submission => !string.Equals(submission.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var hasInFlightGradingJob = nonDraftSubmissions.Any(submission =>
            submission.GradingJob is not null
            && (string.Equals(submission.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                || string.Equals(submission.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)));
        if (hasInFlightGradingJob)
        {
            return false;
        }

        if (ticket.LecturerAudit != null)
        {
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
