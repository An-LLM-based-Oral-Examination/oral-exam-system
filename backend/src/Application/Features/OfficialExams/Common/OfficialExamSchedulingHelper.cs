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

    public static bool IsPreStartEditableShift(RealExamSessionShift? shift, DateTime nowUtc)
    {
        if (shift is null)
        {
            return false;
        }

        if (!string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (shift.IsExamPublished || shift.PublishedAt.HasValue)
        {
            return false;
        }

        var normalizedNow = NormalizeUtc(nowUtc);
        if (shift.EndTime != default && NormalizeUtc(shift.EndTime) <= normalizedNow)
        {
            return false;
        }

        if (shift.StartTime != default && NormalizeUtc(shift.StartTime) <= normalizedNow)
        {
            return false;
        }

        return true;
    }

    public static string? ValidatePreStartEditableShift(
        RealExamSessionShift shift,
        DateTime nowUtc,
        string roomContextLabel = "Phòng thi")
    {
        if (!ExamShiftWindow.IsOpenStatus(shift.Status))
        {
            return $"CONFLICT: {roomContextLabel} đã kết thúc hoặc bị hủy, không thể thao tác danh sách vé thi.";
        }

        var normalizedNow = NormalizeUtc(nowUtc);
        if (shift.EndTime != default && NormalizeUtc(shift.EndTime) <= normalizedNow)
        {
            return $"CONFLICT: {roomContextLabel} đã quá giờ kết thúc dự kiến, không thể thao tác danh sách vé thi.";
        }

        if (shift.IsExamPublished
            || shift.PublishedAt.HasValue
            || !string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
        {
            return $"CONFLICT: SHIFT_LOCKED_AFTER_START_OR_PUBLISH: {roomContextLabel} đã mở đề hoặc đang diễn ra, không thể thêm, chuyển, đổi ghế hoặc xóa vé thí sinh.";
        }

        if (shift.StartTime != default && NormalizeUtc(shift.StartTime) <= normalizedNow)
        {
            return $"CONFLICT: SHIFT_LOCKED_AFTER_START_OR_PUBLISH: {roomContextLabel} đã bước vào giờ bắt đầu thi nên đã khóa danh sách phòng. Nếu phòng chưa thi, vui lòng dời giờ bắt đầu sang tương lai trước.";
        }

        return null;
    }

    internal sealed record StudentBusyExamWindow(
        Guid TicketId,
        Guid StudentId,
        string StudentCode,
        Guid SessionId,
        string CourseCode,
        Guid ShiftId,
        string ShiftName,
        string RoomLab,
        DateTime StartTimeUtc,
        DateTime EffectiveEndUtc);

    public static async Task<Dictionary<Guid, List<StudentBusyExamWindow>>> LoadStudentsBusyWindowsAsync(
        IApplicationDbContext context,
        IReadOnlyCollection<Guid> studentIds,
        Guid excludeSessionId,
        DateTime windowStartUtc,
        DateTime windowEndUtc,
        Guid? excludeTicketId,
        CancellationToken cancellationToken)
    {
        var result = new Dictionary<Guid, List<StudentBusyExamWindow>>();
        if (studentIds.Count == 0 || windowEndUtc <= windowStartUtc)
        {
            return result;
        }

        var normalizedStart = NormalizeUtc(windowStartUtc);
        var normalizedEnd = NormalizeUtc(windowEndUtc);
        var distinctIds = studentIds.Where(id => id != Guid.Empty).Distinct().ToList();
        if (distinctIds.Count == 0)
        {
            return result;
        }

        var query = context.StudentExamTickets
            .AsNoTracking()
            .Where(t =>
                distinctIds.Contains(t.StudentId)
                && t.Shift.SessionId != excludeSessionId
                && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled
                && t.Shift.Session.Status.ToLower() != "cancelled"
                && t.Shift.StartTime < normalizedEnd
                && t.Shift.EndTime > normalizedStart);

        if (excludeTicketId.HasValue && excludeTicketId.Value != Guid.Empty)
        {
            var excluded = excludeTicketId.Value;
            query = query.Where(t => t.Id != excluded);
        }

        var rows = await query
            .Select(t => new
            {
                t.Id,
                t.StudentId,
                StudentCode = t.Student != null ? t.Student.StudentCode : null,
                t.Shift.SessionId,
                CourseCode = t.Shift.Session.Course != null ? t.Shift.Session.Course.Code : null,
                t.ShiftId,
                t.Shift.ShiftName,
                t.Shift.RoomLab,
                t.Shift.StartTime,
                t.Shift.EndTime,
                t.CompensatedSeconds,
                t.ExamDeadlineUtc
            })
            .ToListAsync(cancellationToken);

        foreach (var row in rows)
        {
            var startUtc = NormalizeUtc(row.StartTime);
            var endUtc = NormalizeUtc(row.EndTime);

            if (!(startUtc < normalizedEnd && normalizedStart < endUtc))
            {
                continue;
            }

            if (!result.TryGetValue(row.StudentId, out var list))
            {
                list = [];
                result[row.StudentId] = list;
            }

            list.Add(new StudentBusyExamWindow(
                row.Id,
                row.StudentId,
                string.IsNullOrWhiteSpace(row.StudentCode) ? row.StudentId.ToString("N")[..8].ToUpperInvariant() : row.StudentCode.Trim(),
                row.SessionId,
                string.IsNullOrWhiteSpace(row.CourseCode) ? "môn khác" : row.CourseCode.Trim(),
                row.ShiftId,
                row.ShiftName,
                row.RoomLab,
                startUtc,
                endUtc));
        }

        return result;
    }

    public static async Task<string?> FindStudentScheduleConflictAsync(
        IApplicationDbContext context,
        Guid studentId,
        Guid currentSessionId,
        DateTime startTimeUtc,
        DateTime endTimeUtc,
        Guid? excludeTicketId,
        CancellationToken cancellationToken)
    {
        if (studentId == Guid.Empty || startTimeUtc == default || endTimeUtc == default)
        {
            return null;
        }

        var busyMap = await LoadStudentsBusyWindowsAsync(
            context,
            [studentId],
            currentSessionId,
            startTimeUtc,
            endTimeUtc,
            excludeTicketId,
            cancellationToken);

        if (!busyMap.TryGetValue(studentId, out var conflicts) || conflicts.Count == 0)
        {
            return null;
        }

        var first = conflicts
            .OrderBy(c => c.StartTimeUtc)
            .First();
        var window = FormatVietnamTimeRange(first.StartTimeUtc, first.EffectiveEndUtc);
        return $"CONFLICT: STUDENT_SHIFT_TIME_CONFLICT: Sinh viên '{first.StudentCode}' đã có lịch thi môn {first.CourseCode} tại {first.RoomLab} ({first.ShiftName}, {window}) trùng khung giờ với phòng thi này.";
    }

    public static bool TryMatchCapacitatedBuckets(
        int constrainedItemCount,
        IReadOnlyList<int> bucketCapacities,
        Func<int, IReadOnlyList<int>> getOrderedValidBucketsForItem,
        out List<int>[] matchedItemsByBucket,
        out int failedItemIndex)
    {
        var bucketCount = bucketCapacities.Count;
        matchedItemsByBucket = new List<int>[bucketCount];
        for (var b = 0; b < bucketCount; b++)
        {
            matchedItemsByBucket[b] = [];
        }

        var localMatches = matchedItemsByBucket;
        bool TryAugment(int itemIdx, bool[] visitedBuckets)
        {
            var validBuckets = getOrderedValidBucketsForItem(itemIdx);
            for (var i = 0; i < validBuckets.Count; i++)
            {
                var bucketIdx = validBuckets[i];
                if (localMatches[bucketIdx].Count < bucketCapacities[bucketIdx])
                {
                    localMatches[bucketIdx].Add(itemIdx);
                    return true;
                }
            }

            for (var i = 0; i < validBuckets.Count; i++)
            {
                var bucketIdx = validBuckets[i];
                if (visitedBuckets[bucketIdx] || bucketCapacities[bucketIdx] <= 0)
                {
                    continue;
                }

                visitedBuckets[bucketIdx] = true;
                for (var slot = 0; slot < localMatches[bucketIdx].Count; slot++)
                {
                    var occupant = localMatches[bucketIdx][slot];
                    if (TryAugment(occupant, visitedBuckets))
                    {
                        localMatches[bucketIdx][slot] = itemIdx;
                        return true;
                    }
                }
            }

            return false;
        }

        for (var itemIdx = 0; itemIdx < constrainedItemCount; itemIdx++)
        {
            var visited = new bool[bucketCount];
            if (!TryAugment(itemIdx, visited))
            {
                failedItemIndex = itemIdx;
                return false;
            }
        }

        failedItemIndex = -1;
        return true;
    }

    public static (List<ShiftGroupAllocationPlan>? GroupPlans, List<Guid>? OrderedStudents, string? ConflictError)
        AllocateAcrossShiftGroupsWithBusyWindows(
            IReadOnlyList<ShiftRoomAllocationSlot> candidateRooms,
            IReadOnlyList<Guid> shuffledStudents,
            IReadOnlyDictionary<Guid, List<StudentBusyExamWindow>> busyByStudentId,
            IReadOnlyDictionary<Guid, string>? studentCodeById = null)
    {
        if (shuffledStudents.Count == 0 || busyByStudentId.Count == 0)
        {
            var defaultPlans = AllocateAcrossShiftGroups(candidateRooms, shuffledStudents.Count);
            return (defaultPlans, shuffledStudents.ToList(), null);
        }

        var groupedRooms = candidateRooms
            .GroupBy(room => (
                StartTime: room.GroupStartTime ?? room.StartTime,
                EndTime: room.GroupEndTime ?? room.EndTime))
            .OrderBy(group => group.Key.StartTime)
            .ThenBy(group => group.Key.EndTime)
            .Select(group => (
                StartTime: group.Key.StartTime,
                EndTime: group.Key.EndTime,
                StartUtc: group.Key.StartTime == default ? default : NormalizeUtc(group.Key.StartTime),
                EndUtc: group.Key.EndTime == default ? default : NormalizeUtc(group.Key.EndTime),
                Rooms: group
                    .OrderBy(room => room.RoomLab, StringComparer.OrdinalIgnoreCase)
                    .ThenBy(room => room.ShiftId)
                    .ToList()))
            .ToList();

        var groupCapacities = groupedRooms
            .Select(g => g.Rooms.Sum(r => r.AvailableCapacity))
            .ToArray();

        static bool Overlaps(DateTime aStart, DateTime aEnd, DateTime bStart, DateTime bEnd) =>
            aStart != default && aEnd != default && aStart < bEnd && bStart < aEnd;

        var constrained = new List<(Guid StudentId, int ShuffleRank, List<int> ValidGroups)>();
        var unconstrained = new List<Guid>(shuffledStudents.Count);

        for (var rank = 0; rank < shuffledStudents.Count; rank++)
        {
            var studentId = shuffledStudents[rank];
            if (!busyByStudentId.TryGetValue(studentId, out var busyList) || busyList.Count == 0)
            {
                unconstrained.Add(studentId);
                continue;
            }

            var validGroups = new List<int>(groupedRooms.Count);
            var blockedAtLeastOneAvailableGroup = false;
            for (var g = 0; g < groupedRooms.Count; g++)
            {
                if (groupCapacities[g] <= 0)
                {
                    continue;
                }

                var hasOverlap = busyList.Any(b => Overlaps(groupedRooms[g].StartUtc, groupedRooms[g].EndUtc, b.StartTimeUtc, b.EffectiveEndUtc));
                if (hasOverlap)
                {
                    blockedAtLeastOneAvailableGroup = true;
                }
                else
                {
                    validGroups.Add(g);
                }
            }

            if (!blockedAtLeastOneAvailableGroup)
            {
                unconstrained.Add(studentId);
            }
            else
            {
                constrained.Add((studentId, rank, validGroups));
            }
        }

        if (constrained.Count == 0)
        {
            var defaultPlans = AllocateAcrossShiftGroups(candidateRooms, shuffledStudents.Count);
            return (defaultPlans, shuffledStudents.ToList(), null);
        }

        constrained = constrained
            .OrderBy(c => c.ValidGroups.Count)
            .ThenBy(c => c.ShuffleRank)
            .ToList();

        if (!TryMatchCapacitatedBuckets(
                constrained.Count,
                groupCapacities,
                idx => constrained[idx].ValidGroups,
                out var matchedByGroup,
                out var failedIdx))
        {
            var failedStudentId = constrained[failedIdx].StudentId;
            var studentLabel = studentCodeById is not null
                && studentCodeById.TryGetValue(failedStudentId, out var knownCode)
                && !string.IsNullOrWhiteSpace(knownCode)
                    ? knownCode
                    : (busyByStudentId.TryGetValue(failedStudentId, out var bList) && bList.Count > 0
                        ? bList[0].StudentCode
                        : failedStudentId.ToString("N")[..8].ToUpperInvariant());
            var conflictDetail = busyByStudentId.TryGetValue(failedStudentId, out var conflicts) && conflicts.Count > 0
                ? $" (trùng lịch thi môn {conflicts[0].CourseCode} tại {conflicts[0].RoomLab}, {FormatVietnamTimeRange(conflicts[0].StartTimeUtc, conflicts[0].EffectiveEndUtc)})"
                : string.Empty;
            return (
                null,
                null,
                $"CONFLICT: STUDENT_SHIFT_TIME_CONFLICT: Không thể chia phòng tự động vì thí sinh '{studentLabel}' không còn đủ ghế ở các ca không trùng giờ thi{conflictDetail}. Vui lòng mở thêm ca thi ở khung giờ khác.");
        }

        var studentsPerGroup = new List<Guid>[groupedRooms.Count];
        for (var g = 0; g < groupedRooms.Count; g++)
        {
            studentsPerGroup[g] = matchedByGroup[g]
                .OrderBy(idx => constrained[idx].ShuffleRank)
                .Select(idx => constrained[idx].StudentId)
                .ToList();
        }

        var unconstrainedCursor = 0;
        for (var g = 0; g < groupedRooms.Count && unconstrainedCursor < unconstrained.Count; g++)
        {
            while (studentsPerGroup[g].Count < groupCapacities[g] && unconstrainedCursor < unconstrained.Count)
            {
                studentsPerGroup[g].Add(unconstrained[unconstrainedCursor++]);
            }
        }

        var lastNonEmptyGroup = -1;
        for (var g = groupedRooms.Count - 1; g >= 0; g--)
        {
            if (studentsPerGroup[g].Count > 0)
            {
                lastNonEmptyGroup = g;
                break;
            }
        }

        var plans = new List<ShiftGroupAllocationPlan>(groupedRooms.Count);
        var orderedStudents = new List<Guid>(shuffledStudents.Count);

        for (var g = 0; g < groupedRooms.Count; g++)
        {
            var group = groupedRooms[g];
            var countInGroup = studentsPerGroup[g].Count;
            foreach (var room in group.Rooms)
            {
                room.AssignedNow = 0;
            }

            if (countInGroup <= 0)
            {
                plans.Add(new ShiftGroupAllocationPlan(group.StartTime, group.EndTime, false, group.Rooms));
                continue;
            }

            var isFinalGroup = g == lastNonEmptyGroup;
            if (countInGroup >= groupCapacities[g] && !isFinalGroup)
            {
                foreach (var room in group.Rooms)
                {
                    room.AssignedNow = room.AvailableCapacity;
                }
            }
            else
            {
                DistributeBalancedWaterFilling(group.Rooms, countInGroup);
            }

            plans.Add(new ShiftGroupAllocationPlan(
                group.StartTime,
                group.EndTime,
                isFinalGroup || countInGroup < groupCapacities[g],
                group.Rooms));
            orderedStudents.AddRange(studentsPerGroup[g]);
        }

        return (plans, orderedStudents, null);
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
        var shiftsQuery = context.RealExamSessionShifts
            .AsNoTracking()
            .Where(existing =>
                existing.Status.ToLower() != ExamShiftWindow.Cancelled &&
                existing.StartTime < windowEndUtc &&
                existing.EndTime > windowStartUtc);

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

        return raw.Select(item =>
        {
            var startUtc = NormalizeUtc(item.StartTime);
            var endUtc = NormalizeUtc(item.EndTime);

            return new NearbyShiftSchedule(
                item.Id,
                item.SessionId,
                item.ShiftName,
                item.RoomLab,
                startUtc,
                endUtc,
                endUtc,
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
