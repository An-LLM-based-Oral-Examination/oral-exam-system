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

internal sealed class ShiftRoomAllocationSlot
{
    public required Guid ShiftId { get; init; }
    public required string RoomLab { get; init; }
    public required int MaxSeats { get; init; }
    public required DateTime StartTime { get; init; }
    public required DateTime EndTime { get; init; }
    public DateTime? GroupStartTime { get; init; }
    public DateTime? GroupEndTime { get; init; }
    public required int AssignedBefore { get; init; }
    public required IReadOnlyList<int> AvailableSeatNumbers { get; init; }
    public required IReadOnlySet<Guid> ExistingExamSetIds { get; init; }

    public int EffectiveCapacity => Math.Min(OfficialExamRules.MaxSeat, MaxSeats);
    public int AvailableCapacity => Math.Min(Math.Max(0, EffectiveCapacity - AssignedBefore), AvailableSeatNumbers.Count);
    public int AssignedNow { get; set; }
    public int TotalAfter => AssignedBefore + AssignedNow;
}

internal sealed record ShiftGroupAllocationPlan(
    DateTime StartTime,
    DateTime EndTime,
    bool IsFinalBalancedShift,
    IReadOnlyList<ShiftRoomAllocationSlot> Rooms);

internal static class OfficialExamSchedulingHelper
{
    public static int ComputeRecommendedRoomCount(int studentCount) =>
        studentCount <= 0
            ? 0
            : (studentCount + OfficialExamRules.DefaultShiftCapacity - 1) / OfficialExamRules.DefaultShiftCapacity;

    public static DateTime NormalizeUtc(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };

    internal static readonly TimeSpan VietnamUtcOffset = TimeSpan.FromHours(7);

    public static DateOnly GetTodayVietnam(TimeProvider? clock = null)
    {
        var utcNow = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        return DateOnly.FromDateTime(NormalizeUtc(utcNow) + VietnamUtcOffset);
    }

    public static async Task<string?> ValidateSemesterOpenForSetupAsync(
        IApplicationDbContext context,
        Guid semesterId,
        Guid courseId,
        CancellationToken cancellationToken,
        TimeProvider? clock = null,
        DateOnly? referenceTodayVn = null)
    {
        var effectiveSemesterId = semesterId;
        if (effectiveSemesterId == Guid.Empty && courseId != Guid.Empty)
        {
            effectiveSemesterId = await context.Courses
                .AsNoTracking()
                .Where(c => c.Id == courseId)
                .Select(c => c.SemesterId)
                .FirstOrDefaultAsync(cancellationToken);
        }

        if (effectiveSemesterId == Guid.Empty)
        {
            return null;
        }

        var semester = await context.Semesters
            .AsNoTracking()
            .Where(s => s.Id == effectiveSemesterId)
            .Select(s => new { s.Code, s.IsActive, s.EndDate })
            .FirstOrDefaultAsync(cancellationToken);

        if (semester is null)
        {
            return null;
        }

        if (!semester.IsActive)
        {
            return $"UNPROCESSABLE: SEMESTER_CLOSED_OR_ENDED: Học kỳ {semester.Code} đã đóng nên không thể thiết lập hoặc thay đổi dữ liệu chuẩn bị thi.";
        }

        var effectiveTodayVn = referenceTodayVn ?? GetTodayVietnam(clock);
        if (semester.EndDate != default && semester.EndDate < effectiveTodayVn)
        {
            return $"UNPROCESSABLE: SEMESTER_CLOSED_OR_ENDED: Học kỳ {semester.Code} đã kết thúc vào ngày {semester.EndDate:dd/MM/yyyy}, không thể thiết lập mới hoặc thay đổi dữ liệu chuẩn bị thi.";
        }

        return null;
    }

    public static string FormatVietnamTimeRange(DateTime startTime, DateTime endTime)
    {
        var startVn = NormalizeUtc(startTime) + VietnamUtcOffset;
        var endVn = NormalizeUtc(endTime) + VietnamUtcOffset;
        return startVn.Date == endVn.Date
            ? $"{startVn:HH:mm}–{endVn:HH:mm} ngày {startVn:dd/MM/yyyy}"
            : $"{startVn:HH:mm dd/MM/yyyy} – {endVn:HH:mm dd/MM/yyyy}";
    }

    public static async Task<string?> ValidateShiftWithinSemesterAsync(
        IApplicationDbContext context,
        Guid semesterId,
        DateTime startTimeUtc,
        DateTime endTimeUtc,
        CancellationToken cancellationToken)
    {
        if (semesterId == Guid.Empty)
        {
            return null;
        }

        var semester = await context.Semesters
            .AsNoTracking()
            .Where(s => s.Id == semesterId)
            .Select(s => new { s.Code, s.IsActive, s.StartDate, s.EndDate })
            .FirstOrDefaultAsync(cancellationToken);

        if (semester is null)
        {
            return null;
        }

        if (!semester.IsActive)
        {
            return $"UNPROCESSABLE: SEMESTER_CLOSED_OR_ENDED: Học kỳ {semester.Code} đã đóng nên không thể tạo hoặc thay đổi ca thi.";
        }

        if (semester.StartDate == default || semester.EndDate == default)
        {
            return null;
        }

        var startDateVn = DateOnly.FromDateTime(NormalizeUtc(startTimeUtc) + VietnamUtcOffset);
        var endDateVn = DateOnly.FromDateTime(NormalizeUtc(endTimeUtc) + VietnamUtcOffset);
        if (startDateVn < semester.StartDate || endDateVn > semester.EndDate)
        {
            return $"UNPROCESSABLE: Thời gian ca thi ({FormatVietnamTimeRange(startTimeUtc, endTimeUtc)}) phải nằm trong khoảng thời gian học kỳ {semester.Code} ({semester.StartDate:dd/MM/yyyy} – {semester.EndDate:dd/MM/yyyy}).";
        }

        return null;
    }

    internal sealed record NearbyShiftSchedule(
        Guid Id,
        Guid SessionId,
        string ShiftName,
        string RoomLab,
        DateTime StartTime,
        DateTime EndTime,
        DateTime EffectiveOccupiedEndUtc,
        Guid? ProctorUserId,
        Guid? ExaminerUserId,
        string Status);

    public static async Task<List<NearbyShiftSchedule>> LoadNearbyShiftsAsync(
        IApplicationDbContext context,
        DateTime windowStartUtc,
        DateTime windowEndUtc,
        IReadOnlyCollection<Guid>? excludeShiftIds,
        CancellationToken cancellationToken)
    {
        var compensatedCutoffUtc = windowStartUtc - ExamShiftWindow.SubmissionGracePeriod;

        var shiftsQuery = context.RealExamSessionShifts
            .AsNoTracking()
            .Where(existing =>
                existing.Status.ToLower() != ExamShiftWindow.Cancelled &&
                existing.StartTime < windowEndUtc &&
                (existing.EndTime > windowStartUtc ||
                    (existing.Status.ToLower() != ExamShiftWindow.Completed &&
                     context.StudentExamTickets.Any(t =>
                         t.ShiftId == existing.Id &&
                         t.CompensatedSeconds > 0 &&
                         t.ExamDeadlineUtc != null &&
                         t.ExamDeadlineUtc.Value > compensatedCutoffUtc))));

        if (excludeShiftIds is { Count: > 0 })
        {
            shiftsQuery = shiftsQuery.Where(existing => !excludeShiftIds.Contains(existing.Id));
        }

        var raw = await shiftsQuery
            .Select(existing => new
            {
                existing.Id,
                existing.SessionId,
                existing.ShiftName,
                existing.RoomLab,
                existing.StartTime,
                existing.EndTime,
                existing.ProctorUserId,
                existing.ExaminerUserId,
                existing.Status
            })
            .ToListAsync(cancellationToken);

        var activeIds = raw
            .Where(item => !string.Equals(item.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase))
            .Select(item => item.Id)
            .ToArray();

        var maxCompensatedByShiftId = activeIds.Length == 0
            ? new Dictionary<Guid, DateTime>()
            : (await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => activeIds.Contains(t.ShiftId) && t.CompensatedSeconds > 0 && t.ExamDeadlineUtc != null)
                .GroupBy(t => t.ShiftId)
                .Select(g => new { ShiftId = g.Key, MaxDeadline = g.Max(x => x.ExamDeadlineUtc!.Value) })
                .ToListAsync(cancellationToken))
                .ToDictionary(x => x.ShiftId, x => NormalizeUtc(x.MaxDeadline));

        return raw.Select(item =>
        {
            var startUtc = NormalizeUtc(item.StartTime);
            var endUtc = NormalizeUtc(item.EndTime);
            var effectiveEndUtc = endUtc;
            if (maxCompensatedByShiftId.TryGetValue(item.Id, out var maxDeadline) && maxDeadline > endUtc)
            {
                var occupiedWithGrace = maxDeadline + ExamShiftWindow.SubmissionGracePeriod;
                if (occupiedWithGrace > effectiveEndUtc)
                {
                    effectiveEndUtc = occupiedWithGrace;
                }
            }

            return new NearbyShiftSchedule(
                item.Id,
                item.SessionId,
                item.ShiftName,
                item.RoomLab,
                startUtc,
                endUtc,
                effectiveEndUtc,
                item.ProctorUserId,
                item.ExaminerUserId,
                item.Status);
        }).ToList();
    }

    public static async Task<string?> FindShiftScheduleConflictAsync(
        IApplicationDbContext context,
        string roomLab,
        DateTime startTimeUtc,
        DateTime endTimeUtc,
        Guid? proctorUserId,
        Guid? examinerUserId,
        Guid? excludeShiftId,
        CancellationToken cancellationToken,
        bool enforceRoomTurnaroundGap = true,
        bool enforceProctorTurnaroundGap = true)
    {
        _ = examinerUserId; // Giám khảo chấm hậu kiểm sau ca thi nên không bị chặn đè giờ hay khoảng đệm với ca khác.
        var normalizedRoom = roomLab.Trim();
        var enforceAnyTurnaroundGap = enforceRoomTurnaroundGap || enforceProctorTurnaroundGap;
        var turnaroundBuffer = enforceAnyTurnaroundGap
            ? TimeSpan.FromMinutes(OfficialExamRules.MinShiftTurnaroundMinutes)
            : TimeSpan.Zero;
        var windowStartUtc = startTimeUtc - turnaroundBuffer;
        var windowEndUtc = endTimeUtc + turnaroundBuffer;

        var nearbyShifts = await LoadNearbyShiftsAsync(
            context,
            windowStartUtc,
            windowEndUtc,
            excludeShiftId.HasValue ? [excludeShiftId.Value] : null,
            cancellationToken);

        foreach (var existing in nearbyShifts)
        {
            if (!(existing.StartTime < endTimeUtc && existing.EffectiveOccupiedEndUtc > startTimeUtc))
            {
                continue;
            }

            var window = FormatVietnamTimeRange(existing.StartTime, existing.EffectiveOccupiedEndUtc);
            if (string.Equals(existing.RoomLab?.Trim(), normalizedRoom, StringComparison.OrdinalIgnoreCase))
            {
                return $"CONFLICT: Phòng thi '{normalizedRoom}' đã có ca '{existing.ShiftName}' ({window}). Vui lòng chọn phòng khác hoặc đổi khung giờ.";
            }

            if (proctorUserId.HasValue && existing.ProctorUserId == proctorUserId.Value)
            {
                var proctorName = await ResolveUserFullNameAsync(context, proctorUserId.Value, cancellationToken);
                var label = string.IsNullOrWhiteSpace(proctorName) ? "Giám thị được chọn" : $"Giám thị '{proctorName}'";
                return $"CONFLICT: {label} đang coi ca '{existing.ShiftName}' tại {existing.RoomLab} ({window}). Vui lòng chọn Giám thị khác hoặc đổi khung giờ.";
            }
        }

        if (enforceAnyTurnaroundGap)
        {
            foreach (var existing in nearbyShifts)
            {
                if (existing.StartTime < endTimeUtc && existing.EffectiveOccupiedEndUtc > startTimeUtc)
                {
                    continue;
                }

                if (!(existing.StartTime < windowEndUtc && existing.EffectiveOccupiedEndUtc > windowStartUtc))
                {
                    continue;
                }

                var window = FormatVietnamTimeRange(existing.StartTime, existing.EffectiveOccupiedEndUtc);
                if (enforceRoomTurnaroundGap
                    && string.Equals(existing.RoomLab?.Trim(), normalizedRoom, StringComparison.OrdinalIgnoreCase))
                {
                    return $"CONFLICT: Phòng thi '{normalizedRoom}' cần cách ca '{existing.ShiftName}' ({window}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca và điểm danh.";
                }

                if (enforceProctorTurnaroundGap
                    && proctorUserId.HasValue
                    && existing.ProctorUserId == proctorUserId.Value)
                {
                    var proctorName = await ResolveUserFullNameAsync(context, proctorUserId.Value, cancellationToken);
                    var label = string.IsNullOrWhiteSpace(proctorName) ? "Giám thị được chọn" : $"Giám thị '{proctorName}'";
                    return $"CONFLICT: {label} cần cách ca '{existing.ShiftName}' tại {existing.RoomLab} ({window}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca.";
                }
            }
        }

        return null;
    }

    public static async Task<string?> FindStaffScheduleConflictAsync(
        IApplicationDbContext context,
        DateTime startTimeUtc,
        DateTime endTimeUtc,
        Guid? proctorUserId,
        Guid? examinerUserId,
        Guid? excludeShiftId,
        CancellationToken cancellationToken,
        bool enforceTurnaroundGap = true)
    {
        _ = examinerUserId; // Giám khảo chấm hậu kiểm sau ca thi nên không bị chặn đè giờ hay khoảng đệm với ca khác.
        if (!proctorUserId.HasValue)
        {
            return null;
        }

        var turnaroundBuffer = enforceTurnaroundGap
            ? TimeSpan.FromMinutes(OfficialExamRules.MinShiftTurnaroundMinutes)
            : TimeSpan.Zero;
        var windowStartUtc = startTimeUtc - turnaroundBuffer;
        var windowEndUtc = endTimeUtc + turnaroundBuffer;

        var nearbyShifts = await LoadNearbyShiftsAsync(
            context,
            windowStartUtc,
            windowEndUtc,
            excludeShiftId.HasValue ? [excludeShiftId.Value] : null,
            cancellationToken);

        foreach (var existing in nearbyShifts)
        {
            if (!(existing.StartTime < endTimeUtc && existing.EffectiveOccupiedEndUtc > startTimeUtc))
            {
                continue;
            }

            if (existing.ProctorUserId == proctorUserId.Value)
            {
                var window = FormatVietnamTimeRange(existing.StartTime, existing.EffectiveOccupiedEndUtc);
                var proctorName = await ResolveUserFullNameAsync(context, proctorUserId.Value, cancellationToken);
                var label = string.IsNullOrWhiteSpace(proctorName) ? "Giám thị được chọn" : $"Giám thị '{proctorName}'";
                return $"CONFLICT: {label} đang coi ca '{existing.ShiftName}' tại {existing.RoomLab} ({window}). Vui lòng chọn Giám thị khác.";
            }
        }

        if (enforceTurnaroundGap)
        {
            foreach (var existing in nearbyShifts)
            {
                if (existing.StartTime < endTimeUtc && existing.EffectiveOccupiedEndUtc > startTimeUtc)
                {
                    continue;
                }

                if (!(existing.StartTime < windowEndUtc && existing.EffectiveOccupiedEndUtc > windowStartUtc))
                {
                    continue;
                }

                if (existing.ProctorUserId == proctorUserId.Value)
                {
                    var window = FormatVietnamTimeRange(existing.StartTime, existing.EffectiveOccupiedEndUtc);
                    var proctorName = await ResolveUserFullNameAsync(context, proctorUserId.Value, cancellationToken);
                    var label = string.IsNullOrWhiteSpace(proctorName) ? "Giám thị được chọn" : $"Giám thị '{proctorName}'";
                    return $"CONFLICT: {label} cần cách ca '{existing.ShiftName}' tại {existing.RoomLab} ({window}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca.";
                }
            }
        }

        return null;
    }

    private static Task<string?> ResolveUserFullNameAsync(
        IApplicationDbContext context,
        Guid userId,
        CancellationToken cancellationToken) =>
        context.Users
            .AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => u.FullName)
            .FirstOrDefaultAsync(cancellationToken);

    public static async Task<List<Course>> GetEligibleCoursesForSemesterAsync(
        IApplicationDbContext context,
        Guid semesterId,
        CancellationToken cancellationToken)
    {
        return await context.Courses
            .Include(course => course.AcademicProgram)
            .AsNoTracking()
            .Where(course => course.IsActive &&
                (course.CourseOfferings.Any(offering => offering.SemesterId == semesterId && offering.IsEnabled)
                 || (course.SemesterId == semesterId
                     && !course.CourseOfferings.Any(offering => offering.SemesterId == semesterId && !offering.IsEnabled))))
            .OrderBy(course => course.Code)
            .ToListAsync(cancellationToken);
    }

    public static async Task<List<Guid>> GetEligibleEnrolledStudentIdsAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid semesterId,
        CancellationToken cancellationToken)
    {
        return await context.ClassEnrollments
            .AsNoTracking()
            .Where(enrollment =>
                enrollment.Status == "enrolled"
                && enrollment.Student.IsActive
                && enrollment.Student.Role == UserRole.Student
                && enrollment.Class.IsActive
                && enrollment.Class.CourseId == courseId
                && enrollment.Class.SemesterId == semesterId
                && enrollment.Class.Course.IsActive
                && (enrollment.Class.CourseOffering == null || enrollment.Class.CourseOffering.IsEnabled))
            .Select(enrollment => enrollment.StudentId)
            .Distinct()
            .OrderBy(studentId => studentId)
            .ToListAsync(cancellationToken);
    }

    public static async Task<List<Guid>> GetImportedCandidateStudentIdsAsync(
        IApplicationDbContext context,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var candidateStudentIds = await context.OfficialExamCandidates
            .AsNoTracking()
            .Where(candidate => candidate.SessionId == sessionId)
            .Select(candidate => candidate.StudentId)
            .Distinct()
            .ToListAsync(cancellationToken);

        if (candidateStudentIds.Count == 0)
        {
            return [];
        }

        return await context.Users
            .AsNoTracking()
            .Where(user =>
                candidateStudentIds.Contains(user.Id)
                && user.IsActive
                && user.Role == UserRole.Student)
            .Select(user => user.Id)
            .OrderBy(studentId => studentId)
            .ToListAsync(cancellationToken);
    }

    public static void ShuffleInPlace<T>(IList<T> items, IOfficialExamRandomGenerator randomGenerator)
    {
        for (var i = items.Count - 1; i > 0; i--)
        {
            var swapIndex = randomGenerator.NextInt32(i + 1);
            (items[i], items[swapIndex]) = (items[swapIndex], items[i]);
        }
    }

    /// <summary>
    /// Phân bổ sinh viên vào các ca theo thứ tự khung giờ tăng dần:
    /// - Các ca trước ca cuối nhận sinh viên: lấp đầy tối đa sức chứa MaxSeats của phòng (mặc định 24, tối đa 40).
    /// - Ca cuối cùng nhận sinh viên (remaining &lt;= tổng ghế trống của ca): chia cân bằng đều theo Water-Filling
    ///   (tại mỗi bước cấp +1 SV cho phòng còn ghế trống có tổng sĩ số AssignedBefore + AssignedNow nhỏ nhất),
    ///   đảm bảo chênh lệch giữa các phòng trong ca cuối &lt;= 1 SV khi trống đồng đều và không bao giờ vượt trần MaxSeats.
    /// </summary>
    public static List<ShiftGroupAllocationPlan> AllocateAcrossShiftGroups(
        IEnumerable<ShiftRoomAllocationSlot> candidateRooms,
        int totalStudentsToAllocate)
    {
        var groupedShifts = candidateRooms
            .GroupBy(room => (
                StartTime: room.GroupStartTime ?? room.StartTime,
                EndTime: room.GroupEndTime ?? room.EndTime))
            .OrderBy(group => group.Key.StartTime)
            .ThenBy(group => group.Key.EndTime)
            .ToList();

        var remaining = totalStudentsToAllocate;
        var plans = new List<ShiftGroupAllocationPlan>(groupedShifts.Count);

        foreach (var group in groupedShifts)
        {
            var orderedRooms = group
                .OrderBy(room => room.RoomLab, StringComparer.OrdinalIgnoreCase)
                .ThenBy(room => room.ShiftId)
                .ToList();

            var groupAvailableCapacity = orderedRooms.Sum(room => room.AvailableCapacity);
            if (remaining <= 0 || groupAvailableCapacity <= 0)
            {
                plans.Add(new ShiftGroupAllocationPlan(group.Key.StartTime, group.Key.EndTime, false, orderedRooms));
                continue;
            }

            if (remaining > groupAvailableCapacity)
            {
                foreach (var room in orderedRooms)
                {
                    room.AssignedNow = room.AvailableCapacity;
                }

                remaining -= groupAvailableCapacity;
                plans.Add(new ShiftGroupAllocationPlan(group.Key.StartTime, group.Key.EndTime, false, orderedRooms));
                continue;
            }

            DistributeBalancedWaterFilling(orderedRooms, remaining);
            remaining = 0;
            plans.Add(new ShiftGroupAllocationPlan(group.Key.StartTime, group.Key.EndTime, true, orderedRooms));
        }

        return plans;
    }

    private static void DistributeBalancedWaterFilling(IReadOnlyList<ShiftRoomAllocationSlot> rooms, int countToAssign)
    {
        for (var step = 0; step < countToAssign; step++)
        {
            ShiftRoomAllocationSlot? bestRoom = null;
            for (var index = 0; index < rooms.Count; index++)
            {
                var candidate = rooms[index];
                if (candidate.AssignedNow >= candidate.AvailableCapacity)
                {
                    continue;
                }

                if (bestRoom is null || candidate.TotalAfter < bestRoom.TotalAfter)
                {
                    bestRoom = candidate;
                }
            }

            if (bestRoom is not null)
            {
                bestRoom.AssignedNow++;
            }
        }
    }
}
