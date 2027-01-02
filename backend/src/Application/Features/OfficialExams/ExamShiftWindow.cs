using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams;

/// <summary>
/// Ca thi nhận điểm danh mới khi trạng thái còn scheduled hoặc in_progress
/// và thời điểm gọi nằm trong [StartTime, EndTime), đồng thời cho phép khôi phục/nộp audio
/// trong khoảng ân hạn [StartTime, EndTime + SubmissionGracePeriod].
/// </summary>
public static class ExamShiftWindow
{
    public const string Scheduled = "scheduled";
    public const string InProgress = "in_progress";
    public const string Completed = "completed";
    public const string Cancelled = "cancelled";
    public static readonly TimeSpan PreShiftCheckInLeadTime = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan AttendanceCloseGrace = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan SubmissionGracePeriod = TimeSpan.FromMinutes(2);

    public static bool IsOpenStatus(string? status)
    {
        return string.Equals(status, Scheduled, StringComparison.OrdinalIgnoreCase)
            || string.Equals(status, InProgress, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsActivelyOpened(RealExamSessionShift shift)
    {
        return string.Equals(shift.Status, InProgress, StringComparison.OrdinalIgnoreCase)
            && shift.IsExamPublished;
    }

    /// <summary>
    /// Mốc mở cửa sổ điểm danh cố định: 15 phút trước StartTime.
    /// </summary>
    public static DateTime AttendanceOpensAtUtc(RealExamSessionShift shift)
    {
        var startUtc = AsUtc(shift.StartTime);
        return startUtc <= DateTime.SpecifyKind(DateTime.MinValue, DateTimeKind.Utc) + PreShiftCheckInLeadTime
            ? DateTime.SpecifyKind(DateTime.MinValue, DateTimeKind.Utc)
            : startUtc - PreShiftCheckInLeadTime;
    }

    /// <summary>
    /// Mốc đóng cửa sổ điểm danh cố định (khóa 2 chiều): 10 phút sau StartTime.
    /// </summary>
    public static DateTime AttendanceClosesAtUtc(RealExamSessionShift shift) =>
        AsUtc(shift.StartTime) + AttendanceCloseGrace;

    /// <summary>
    /// Kiểm tra thời điểm gọi có nằm trong cửa sổ điểm danh [StartTime - 15p, StartTime + 10p] (inclusive 2 đầu)
    /// và ca thi còn trạng thái mở hay không.
    /// </summary>
    public static bool IsWithinAttendanceWindow(RealExamSessionShift shift, DateTime atUtc)
    {
        if (!IsOpenStatus(shift.Status))
        {
            return false;
        }

        var at = AsUtc(atUtc);
        return at >= AttendanceOpensAtUtc(shift) && at <= AttendanceClosesAtUtc(shift);
    }

    /// <summary>
    /// Cửa sổ điểm danh / xác minh danh tính / vào Lobby cố định từ 15 phút trước StartTime đến trước EndTime,
    /// tách biệt với quyền đọc đề và quyền bắt đầu làm bài (chỉ mở từ đúng StartTime khi đã mở đề).
    /// </summary>
    public static bool ContainsPreShiftCheckInWindow(RealExamSessionShift shift, DateTime atUtc)
    {
        if (!IsOpenStatus(shift.Status))
        {
            return false;
        }

        var at = AsUtc(atUtc);
        if (shift.EndTime != default && at >= AsUtc(shift.EndTime))
        {
            return false;
        }

        if (shift.StartTime == default)
        {
            return true;
        }

        var earliestCheckIn = AsUtc(shift.StartTime).Subtract(PreShiftCheckInLeadTime);
        return at >= earliestCheckIn;
    }

    public static bool Contains(RealExamSessionShift shift, DateTime atUtc)
    {
        var at = AsUtc(atUtc);
        var end = AsUtc(shift.EndTime);
        if (IsActivelyOpened(shift))
        {
            return at < end;
        }

        var start = AsUtc(shift.StartTime);
        return at >= start && at < end;
    }

    public static DateTime EndFor(StudentExamTicket ticket, RealExamSessionShift? shift = null)
    {
        var resolvedShift = shift ?? ticket.Shift;
        return resolvedShift.EndTime == default ? default : AsUtc(resolvedShift.EndTime);
    }

    public static bool CanReconnect(StudentExamTicket ticket, DateTime atUtc) =>
        ticket.ResumeState is "HOLD" or "RESUME_READY" or "BLOCKED" or "SYNC_ONLY" or "SEALED_SYNC" ||
        (ticket.ResumeState == "ACTIVE" && ticket.ExamStartedAt.HasValue && IsOpenStatus(ticket.Shift.Status)) ||
        ContainsWithSubmissionGrace(ticket.Shift, atUtc, EndFor(ticket));

    public static DateTime MaxEndForShift(RealExamSessionShift shift, IEnumerable<StudentExamTicket> tickets)
    {
        _ = tickets;
        return AsUtc(shift.EndTime);
    }

    public static Task<DateTime> MaxEndForShiftAsync(
        OralExamination.Application.Common.Interfaces.IApplicationDbContext context,
        RealExamSessionShift shift,
        CancellationToken ct)
    {
        _ = context;
        _ = ct;
        return Task.FromResult(AsUtc(shift.EndTime));
    }

    public static bool ContainsWithSubmissionGrace(RealExamSessionShift shift, DateTime atUtc, DateTime? effectiveEnd = null)
    {
        var at = AsUtc(atUtc);
        var endWithGrace = AsUtc(effectiveEnd ?? shift.EndTime).Add(SubmissionGracePeriod);
        if (IsActivelyOpened(shift))
        {
            return at <= endWithGrace;
        }

        var start = AsUtc(shift.StartTime);
        return at >= start && at <= endWithGrace;
    }

    public static bool AcceptsCheckIn(RealExamSessionShift shift, DateTime atUtc)
    {
        return IsOpenStatus(shift.Status) && Contains(shift, atUtc);
    }

    public static string? ValidateActiveSubmissionWindow(RealExamSessionShift shift, DateTime utcNow, StudentExamTicket? ticket = null)
    {
        if (!shift.IsExamPublished)
        {
            return "CONFLICT: Ca thi chưa được mở phát đề.";
        }

        if (string.Equals(shift.Status, Cancelled, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(shift.Status, Completed, StringComparison.OrdinalIgnoreCase))
        {
            return "CONFLICT: Ca thi đã kết thúc hoặc bị hủy, không thể tiếp tục nộp bài.";
        }

        if (!string.Equals(shift.Status, InProgress, StringComparison.OrdinalIgnoreCase))
        {
            return "CONFLICT: Ca thi chưa mở sang trạng thái đang diễn ra (in_progress), không thể thực hiện thao tác làm bài.";
        }

        if (shift.StartTime != default && AsUtc(utcNow) < AsUtc(shift.StartTime) && ticket?.ExamStartedAt is null)
        {
            return OfficialExamErrors.ShiftNotOpen;
        }

        var end = ticket is null ? shift.EndTime : EndFor(ticket, shift);
        if (end != default && AsUtc(utcNow) > AsUtc(end).Add(SubmissionGracePeriod))
        {
            return "CONFLICT: Đã hết thời gian làm bài của ca thi (bao gồm 2 phút ân hạn).";
        }

        return null;
    }

    private static DateTime AsUtc(DateTime value)
    {
        return value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };
    }
}
