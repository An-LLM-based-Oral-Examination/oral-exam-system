using MediatR;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;

public sealed class UpdateExamShiftCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null) : IRequestHandler<UpdateExamShiftCommand, Result>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result> Handle(UpdateExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(context, request.ActorUserId, request.ActorRole,
                UserRole.ExaminationOfficer, cancellationToken)) return Result.Failure(OfficialExamErrors.Forbidden);
        if (request.ShiftId == Guid.Empty) return Result.Failure("Mã ca thi không được để trống.");
        var startTime = NormalizeUtc(request.StartTime);
        var endTime = NormalizeUtc(request.EndTime);
        return await context.ExecuteOfficialShiftScheduleBatchAsync(async batchCt =>
        {
            var sessionId = await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == request.ShiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(batchCt);

            if (sessionId.HasValue && sessionId.Value != Guid.Empty)
            {
                return await context.ExecuteOfficialSessionAllocationAsync(
                    sessionId.Value,
                    async allocCt =>
                    {
                        var shiftIdsToLock = await ResolveShiftIdsToLockAsync(request.ShiftId, startTime, endTime, allocCt);
                        return await ExecuteShiftMutationsInOrderAsync(
                            shiftIdsToLock,
                            0,
                            ct => ExecuteUpdateAsync(request, startTime, endTime, ct),
                            allocCt);
                    },
                    batchCt);
            }

            var fallbackShiftIds = await ResolveShiftIdsToLockAsync(request.ShiftId, startTime, endTime, batchCt);
            return await ExecuteShiftMutationsInOrderAsync(
                fallbackShiftIds,
                0,
                ct => ExecuteUpdateAsync(request, startTime, endTime, ct),
                batchCt);
        }, cancellationToken);
    }

    private async Task<List<Guid>> ResolveShiftIdsToLockAsync(
        Guid primaryShiftId,
        DateTime requestedStartTimeUtc,
        DateTime requestedEndTimeUtc,
        CancellationToken ct)
    {
        var primary = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == primaryShiftId)
            .Select(s => new
            {
                s.Id,
                s.SessionId,
                s.Status,
                s.StartTime,
                s.EndTime,
                s.OriginalStartTime,
                s.OriginalEndTime,
                DistributionMode = s.Session.ExamDistributionMode
            })
            .FirstOrDefaultAsync(ct);

        if (primary is null
            || primary.DistributionMode != ExamDistributionModes.SharedPerShift
            || !string.Equals(primary.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
        {
            return [primaryShiftId];
        }

        var existingStartUtc = OfficialExamSchedulingHelper.NormalizeUtc(primary.StartTime);
        var existingEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(primary.EndTime);
        var startChanged = !IsUnchangedStartTime(requestedStartTimeUtc, existingStartUtc);
        var endChanged = !IsUnchangedStartTime(requestedEndTimeUtc, existingEndUtc);
        if (!startChanged && !endChanged)
        {
            return [primaryShiftId];
        }

        var oldGroupStart = OfficialExamSchedulingHelper.NormalizeUtc(primary.OriginalStartTime ?? primary.StartTime);
        var oldGroupEnd = OfficialExamSchedulingHelper.NormalizeUtc(primary.OriginalEndTime ?? primary.EndTime);
        var sessionShifts = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.SessionId == primary.SessionId
                && s.Status.ToLower() != ExamShiftWindow.Cancelled)
            .Select(s => new { s.Id, s.StartTime, s.EndTime, s.OriginalStartTime, s.OriginalEndTime })
            .ToListAsync(ct);

        var orderedIds = sessionShifts
            .Where(s => s.Id == primaryShiftId
                || (OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalStartTime ?? s.StartTime) == oldGroupStart
                    && OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalEndTime ?? s.EndTime) == oldGroupEnd))
            .Select(s => s.Id)
            .Distinct()
            .OrderBy(id => id)
            .ToList();

        if (startChanged)
        {
            var groupHasPapers = orderedIds.Count > 0 && await context.StudentExamTickets
                .AsNoTracking()
                .AnyAsync(t => orderedIds.Contains(t.ShiftId) && t.SessionSetId.HasValue, ct);
            if (!groupHasPapers)
            {
                return [primaryShiftId];
            }
        }

        return orderedIds.Count > 0 ? orderedIds : [primaryShiftId];
    }

    private Task<Result> ExecuteShiftMutationsInOrderAsync(
        IReadOnlyList<Guid> orderedShiftIds,
        int index,
        Func<CancellationToken, Task<Result>> mutation,
        CancellationToken ct) =>
        index >= orderedShiftIds.Count
            ? mutation(ct)
            : context.ExecuteShiftMutationAsync(
                orderedShiftIds[index],
                isOfficial: true,
                innerCt => ExecuteShiftMutationsInOrderAsync(orderedShiftIds, index + 1, mutation, innerCt),
                ct);

    private async Task<Result> ExecuteUpdateAsync(
        UpdateExamShiftCommand request,
        DateTime startTime,
        DateTime endTime,
        CancellationToken ct)
    {
            var shift = await context.RealExamSessionShifts.FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);
            if (shift is null) return Result.Failure(OfficialExamErrors.ShiftNotFound);
            var existingStartUtc = OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime);
            var oldEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime);
            var isStartTimeUnchanged = IsUnchangedStartTime(startTime, existingStartUtc);
            var isEndTimeUnchanged = IsUnchangedStartTime(endTime, oldEndUtc);
            var effectiveStartTime = isStartTimeUnchanged ? existingStartUtc : startTime;
            var effectiveEndTime = isEndTimeUnchanged ? oldEndUtc : endTime;
            var scheduleChanged = !isStartTimeUnchanged || !isEndTimeUnchanged;
            var maxSeats = request.MaxSeats ?? shift.MaxSeats;
            var validation = await new OpenExamShiftCommandValidator().ValidateAsync(new OpenExamShiftCommand(
                request.ActorUserId, shift.SessionId, request.ShiftName, request.RoomLab, effectiveStartTime,
                effectiveEndTime, request.ProctorUserId, request.ExaminerUserId, maxSeats,
                request.CheckInPhotoPolicy ?? shift.CheckInPhotoPolicy,
                request.AllowMultipleDisplays ?? shift.AllowMultipleDisplays,
                request.EnforceUniqueDevice ?? shift.EnforceUniqueDevice,
                request.EnableKeyboardLockdown ?? shift.EnableKeyboardLockdown,
                request.EnableFocusMonitoring ?? shift.EnableFocusMonitoring), ct);
            if (!validation.IsValid) return Result.Failure(validation.Errors[0].ErrorMessage);
            var nowUtc = _clock.GetUtcNow().UtcDateTime;
            var conflict = await ShiftMutationGuard.Conflict(context, shift, false, ct, allowPastStartWhenUnopened: true, nowUtc: nowUtc);
            if (conflict is not null) return Result.Failure(conflict);
            if (existingStartUtc <= nowUtc && isStartTimeUnchanged)
                return Result.Failure("CONFLICT: SHIFT_LOCKED_AFTER_START_OR_PUBLISH: Ca thi đã qua giờ bắt đầu dự kiến nên chỉ có thể dời sang khung giờ mới trong tương lai hoặc hủy ca.");
            if (!isStartTimeUnchanged && effectiveStartTime <= nowUtc)
                return Result.Failure("Giờ bắt đầu mới phải ở trong tương lai. Hãy chọn khung giờ sau thời điểm hiện tại.");
            if (effectiveEndTime <= nowUtc)
                return Result.Failure("Giờ kết thúc ca thi phải ở trong tương lai.");
            var sessionInfo = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == shift.SessionId)
                .Select(s => new { s.Status, s.SemesterId, s.CourseId, s.ExamStructureId, s.RequiredSetCount, s.HandedOverAt, s.ExamDistributionMode })
                .FirstOrDefaultAsync(ct);
            int? blueprintMinutes = null;
            if (sessionInfo is not null)
            {
                if (string.Equals(sessionInfo.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(sessionInfo.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể chỉnh sửa ca thi.");
                }

                var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                    context,
                    sessionInfo.SemesterId,
                    sessionInfo.CourseId,
                    ct,
                    _clock);
                if (semesterOpenError is not null)
                    return Result.Failure(semesterOpenError);

                var semesterWindowError = await OfficialExamSchedulingHelper.ValidateShiftWithinSemesterAsync(
                    context,
                    sessionInfo.SemesterId,
                    effectiveStartTime,
                    effectiveEndTime,
                    ct);
                if (semesterWindowError is not null)
                    return Result.Failure(semesterWindowError);

                if (scheduleChanged)
                {
                    var shiftDurationMinutes = (effectiveEndTime - effectiveStartTime).TotalMinutes;
                    if (shiftDurationMinutes < OfficialExamRules.MinShiftDurationMinutes)
                    {
                        return Result.Failure(
                            $"UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) phải tối thiểu {OfficialExamRules.MinShiftDurationMinutes} phút.");
                    }

                    blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
                        context,
                        shift.SessionId,
                        sessionInfo.ExamStructureId,
                        ct);
                    if (blueprintMinutes.HasValue && shiftDurationMinutes < blueprintMinutes.Value)
                    {
                        return Result.Failure(
                            ExamPaperRules.BuildShortShiftDurationError(shiftDurationMinutes, blueprintMinutes.Value));
                    }
                }
            }
            var proctorValid = await context.Users.AnyAsync(u => u.Id == request.ProctorUserId && u.IsActive
                && (u.Role == UserRole.Proctor || u.Role == UserRole.Lecturer), ct);
            if (!proctorValid) return Result.Failure(OfficialExamErrors.ProctorInvalid);
            var examinerValid = await context.Users.AnyAsync(u => u.Id == request.ExaminerUserId && u.IsActive
                && u.Role == UserRole.Lecturer, ct);
            if (!examinerValid) return Result.Failure("Giảng viên chấm thi phải là giảng viên đang hoạt động.");
            var sessionScope = await context.OfficialExamSessions.AsNoTracking()
                .Where(s => s.Id == shift.SessionId)
                .Select(s => new { s.CourseId, s.SemesterId })
                .FirstOrDefaultAsync(ct);
            if (sessionScope is not null
                && !await OfficialExamStaffRules.IsExaminerEligibleForCourseAsync(
                    context,
                    sessionScope.CourseId,
                    sessionScope.SemesterId != Guid.Empty ? sessionScope.SemesterId : null,
                    request.ExaminerUserId,
                    ct))
            {
                return Result.Failure(
                    "UNPROCESSABLE: Giám khảo chấm thi phải là Giảng viên thuộc bộ môn của môn thi này.");
            }
            var roomChanged = !string.Equals(shift.RoomLab?.Trim(), request.RoomLab?.Trim(), StringComparison.OrdinalIgnoreCase);
            var proctorChanged = shift.ProctorUserId != request.ProctorUserId;
            var scheduleConflict = await OfficialExamSchedulingHelper.FindShiftScheduleConflictAsync(
                context,
                request.RoomLab!,
                effectiveStartTime,
                effectiveEndTime,
                request.ProctorUserId,
                request.ExaminerUserId,
                excludeShiftId: shift.Id,
                ct,
                enforceRoomTurnaroundGap: scheduleChanged || roomChanged,
                enforceProctorTurnaroundGap: scheduleChanged || proctorChanged);
            if (scheduleConflict is not null) return Result.Failure(scheduleConflict);
            if (scheduleChanged)
            {
                var shiftStudentIds = await context.StudentExamTickets
                    .AsNoTracking()
                    .Where(t => t.ShiftId == shift.Id)
                    .Select(t => t.StudentId)
                    .Distinct()
                    .ToListAsync(ct);
                if (shiftStudentIds.Count > 0)
                {
                    var studentBusyMap = await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                        context,
                        shiftStudentIds,
                        shift.SessionId,
                        effectiveStartTime,
                        effectiveEndTime,
                        excludeTicketId: null,
                        ct);
                    if (studentBusyMap.Count > 0)
                    {
                        var firstBusy = studentBusyMap.Values.SelectMany(x => x).OrderBy(x => x.StartTimeUtc).First();
                        var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(firstBusy.StartTimeUtc, firstBusy.EffectiveEndUtc);
                        return Result.Failure(
                            $"CONFLICT: STUDENT_SHIFT_TIME_CONFLICT: Không thể dời lịch phòng thi vì thí sinh '{firstBusy.StudentCode}' đã có lịch thi môn {firstBusy.CourseCode} tại {firstBusy.RoomLab} ({window}) trùng khung giờ mới.");
                    }
                }
            }

            var existingAllocation = await context.StudentExamTickets.AsNoTracking()
                .Where(ticket => ticket.ShiftId == shift.Id)
                .GroupBy(_ => 1)
                .Select(group => new
                {
                    Count = group.Count(),
                    HasPapers = group.Any(ticket => ticket.SessionSetId.HasValue),
                    HighestSeat = group.Max(ticket => ticket.SeatNumber)
                })
                .FirstOrDefaultAsync(ct);
            var oldMaxSeats = shift.MaxSeats;
            var effectiveAssignedCount = existingAllocation?.Count ?? 0;
            var hasPapers = existingAllocation?.HasPapers == true;
            var evictedTicketIds = Array.Empty<Guid>();
            var compactedTicketIds = Array.Empty<Guid>();

            if (existingAllocation is not null &&
                (existingAllocation.Count > maxSeats || existingAllocation.HighestSeat > maxSeats))
            {
                if (!request.EvictOverflowToWaitingList)
                    return Result.Failure(ShiftMutationErrors.CapacityBelowAllocation);

                var shiftTickets = await context.StudentExamTickets
                    .Where(ticket => ticket.ShiftId == shift.Id)
                    .OrderByDescending(ticket => ticket.SeatNumber)
                    .ThenByDescending(ticket => ticket.Id)
                    .ToListAsync(ct);

                var overflowCount = Math.Max(0, shiftTickets.Count - maxSeats);
                var evictedTickets = overflowCount > 0 ? shiftTickets.Take(overflowCount).ToList() : [];
                var survivingTickets = shiftTickets.Skip(overflowCount).OrderBy(ticket => ticket.SeatNumber).ToList();

                if (evictedTickets.Count > 0)
                {
                    var evictedTicketIdList = evictedTickets.Select(ticket => ticket.Id).ToList();
                    context.StudentExamTickets.RemoveRange(evictedTickets);
                    evictedTicketIds = evictedTicketIdList.ToArray();
                }

                var occupiedValidSeats = survivingTickets
                    .Where(ticket => ticket.SeatNumber <= maxSeats)
                    .Select(ticket => ticket.SeatNumber)
                    .ToHashSet();
                var displacedSurviving = survivingTickets
                    .Where(ticket => ticket.SeatNumber > maxSeats)
                    .ToList();
                if (displacedSurviving.Count > 0)
                {
                    var freeSeats = new List<int>(maxSeats);
                    for (var candidateSeat = OfficialExamRules.MinSeat; candidateSeat <= maxSeats; candidateSeat++)
                    {
                        if (!occupiedValidSeats.Contains(candidateSeat))
                        {
                            freeSeats.Add(candidateSeat);
                        }
                    }

                    for (var idx = 0; idx < displacedSurviving.Count; idx++)
                    {
                        displacedSurviving[idx].SeatNumber = freeSeats[idx];
                    }

                    compactedTicketIds = displacedSurviving.Select(ticket => ticket.Id).ToArray();
                }

                effectiveAssignedCount = survivingTickets.Count;
                hasPapers = survivingTickets.Any(ticket => ticket.SessionSetId.HasValue);
            }

            var oldPolicy = new
            {
                shift.CheckInPhotoPolicy,
                shift.AllowMultipleDisplays,
                shift.EnforceUniqueDevice,
                shift.EnableKeyboardLockdown,
                shift.EnableFocusMonitoring,
                shift.PolicyVersion
            };
            var oldStartUtc = existingStartUtc;
            var capacityChanged = maxSeats != shift.MaxSeats;
            var isUnopenedScheduledShift = string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                && !shift.IsExamPublished
                && !shift.PublishedAt.HasValue;
            if (scheduleChanged && hasPapers && !isUnopenedScheduledShift)
                return Result.Failure("CONFLICT: Phòng đã mở đề hoặc đã diễn ra, không thể thay đổi khung giờ thi.");

            var canEvaluateSharedGroupSync = sessionInfo?.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                && scheduleChanged
                && isUnopenedScheduledShift;
            var shouldSyncSharedGroupSchedule = false;
            var clearedDraftPaperTicketCount = 0;
            var syncedSiblings = new List<(OralExamination.Domain.Entities.RealExamSessionShift Shift, DateTime OldStartUtc, DateTime OldEndUtc, DateTime TargetStartUtc)>();
            if (canEvaluateSharedGroupSync)
            {
                var oldGroupStart = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalStartTime ?? shift.StartTime);
                var oldGroupEnd = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalEndTime ?? shift.EndTime);
                var allOtherActiveShifts = await context.RealExamSessionShifts
                    .Where(s => s.SessionId == shift.SessionId
                        && s.Id != shift.Id
                        && s.Status.ToLower() != ExamShiftWindow.Cancelled)
                    .ToListAsync(ct);

                var candidateSiblings = allOtherActiveShifts
                    .Where(s =>
                        OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalStartTime ?? s.StartTime) == oldGroupStart
                        && OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalEndTime ?? s.EndTime) == oldGroupEnd)
                    .ToList();

                var candidateSiblingIdSet = candidateSiblings.Select(s => s.Id).ToHashSet();
                var groupHasPapers = hasPapers
                    || (candidateSiblingIdSet.Count > 0
                        && await context.StudentExamTickets.AsNoTracking()
                            .AnyAsync(t => candidateSiblingIdSet.Contains(t.ShiftId) && t.SessionSetId.HasValue, ct));

                shouldSyncSharedGroupSchedule = isStartTimeUnchanged || groupHasPapers;
                if (shouldSyncSharedGroupSchedule)
                {
                    var collidingTargetGroupIds = allOtherActiveShifts
                        .Where(s => !candidateSiblingIdSet.Contains(s.Id)
                            && OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalStartTime ?? s.StartTime) == effectiveStartTime
                            && OfficialExamSchedulingHelper.NormalizeUtc(s.OriginalEndTime ?? s.EndTime) == effectiveEndTime)
                        .Select(s => s.Id)
                        .ToList();

                    if (collidingTargetGroupIds.Count > 0)
                    {
                        var currentGroupIds = candidateSiblingIdSet.Append(shift.Id).ToList();
                        var currentSetIds = await context.StudentExamTickets.AsNoTracking()
                            .Where(t => currentGroupIds.Contains(t.ShiftId) && t.SessionSetId.HasValue)
                            .Select(t => t.SessionSet!.ExamSetId)
                            .Distinct()
                            .ToListAsync(ct);
                        var targetSetIds = await context.StudentExamTickets.AsNoTracking()
                            .Where(t => collidingTargetGroupIds.Contains(t.ShiftId) && t.SessionSetId.HasValue)
                            .Select(t => t.SessionSet!.ExamSetId)
                            .Distinct()
                            .ToListAsync(ct);

                        if (currentSetIds.Count > 0 && targetSetIds.Count > 0
                            && currentSetIds.Concat(targetSetIds).Distinct().Count() > 1)
                        {
                            return Result.Failure(
                                "CONFLICT: Khung giờ đích đã có một nhóm ca khác đang gắn bộ đề khác. Hãy dùng chức năng Gộp phòng vào ca thi để đồng bộ lại bộ đề.");
                        }
                    }

                    foreach (var sibling in candidateSiblings)
                    {
                        if (!string.Equals(sibling.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                            || sibling.IsExamPublished
                            || sibling.PublishedAt.HasValue
                            || sibling.GradingFinalizedAt.HasValue)
                        {
                            return Result.Failure(
                                $"CONFLICT: Phòng '{sibling.RoomLab}' cùng ca thi đã công bố đề, đã chốt chấm hoặc đã bắt đầu, không thể đồng bộ khung giờ thi.");
                        }

                        var siblingGuardConflict = await ShiftMutationGuard.Conflict(
                            context,
                            sibling,
                            deleting: false,
                            ct,
                            allowPastStartWhenUnopened: true);
                        if (siblingGuardConflict is not null)
                        {
                            return Result.Failure(siblingGuardConflict);
                        }

                        var siblingOldStartUtc = OfficialExamSchedulingHelper.NormalizeUtc(sibling.StartTime);
                        var siblingOldEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(sibling.EndTime);
                        var siblingTargetStartUtc = isStartTimeUnchanged ? siblingOldStartUtc : effectiveStartTime;

                        var siblingDurationMinutes = (effectiveEndTime - siblingTargetStartUtc).TotalMinutes;
                        if (siblingDurationMinutes < OfficialExamRules.MinShiftDurationMinutes)
                        {
                            return Result.Failure(
                                $"UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT: Độ dài phòng '{sibling.RoomLab}' ({(int)Math.Floor(siblingDurationMinutes)} phút) phải tối thiểu {OfficialExamRules.MinShiftDurationMinutes} phút.");
                        }

                        if (blueprintMinutes.HasValue && siblingDurationMinutes < blueprintMinutes.Value)
                        {
                            return Result.Failure(
                                ExamPaperRules.BuildShortShiftDurationError(siblingDurationMinutes, blueprintMinutes.Value));
                        }

                        if (sessionInfo is not null)
                        {
                            var siblingSemesterErr = await OfficialExamSchedulingHelper.ValidateShiftWithinSemesterAsync(
                                context,
                                sessionInfo.SemesterId,
                                siblingTargetStartUtc,
                                effectiveEndTime,
                                ct);
                            if (siblingSemesterErr is not null)
                                return Result.Failure(siblingSemesterErr);
                        }

                        var targetRoomLab = request.RoomLab!.Trim();
                        if (string.Equals(sibling.RoomLab.Trim(), targetRoomLab, StringComparison.OrdinalIgnoreCase))
                        {
                            return Result.Failure(
                                $"CONFLICT: Phòng thi '{targetRoomLab}' đã có ca '{sibling.ShiftName}' trong cùng khung giờ. Vui lòng chọn phòng khác.");
                        }

                        if (sibling.ProctorUserId.HasValue && sibling.ProctorUserId.Value == request.ProctorUserId)
                        {
                            return Result.Failure(
                                $"CONFLICT: Giám thị được chọn đang coi ca '{sibling.ShiftName}' tại {sibling.RoomLab} trong cùng khung giờ. Vui lòng chọn Giám thị khác.");
                        }

                        var siblingConflict = await OfficialExamSchedulingHelper.FindShiftScheduleConflictAsync(
                            context,
                            sibling.RoomLab,
                            siblingTargetStartUtc,
                            effectiveEndTime,
                            sibling.ProctorUserId,
                            sibling.ExaminerUserId,
                            excludeShiftId: sibling.Id,
                            ct,
                            enforceRoomTurnaroundGap: true,
                            enforceProctorTurnaroundGap: true);
                        if (siblingConflict is not null)
                            return Result.Failure(siblingConflict);

                        var siblingStudentIds = await context.StudentExamTickets
                            .AsNoTracking()
                            .Where(t => t.ShiftId == sibling.Id)
                            .Select(t => t.StudentId)
                            .Distinct()
                            .ToListAsync(ct);
                        if (siblingStudentIds.Count > 0)
                        {
                            var siblingBusyMap = await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                                context,
                                siblingStudentIds,
                                shift.SessionId,
                                siblingTargetStartUtc,
                                effectiveEndTime,
                                excludeTicketId: null,
                                ct);
                            if (siblingBusyMap.Count > 0)
                            {
                                var firstBusy = siblingBusyMap.Values.SelectMany(x => x).OrderBy(x => x.StartTimeUtc).First();
                                var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(firstBusy.StartTimeUtc, firstBusy.EffectiveEndUtc);
                                return Result.Failure(
                                    $"CONFLICT: STUDENT_SHIFT_TIME_CONFLICT: Không thể đồng bộ dời lịch phòng '{sibling.RoomLab}' vì thí sinh '{firstBusy.StudentCode}' đã có lịch thi môn {firstBusy.CourseCode} tại {firstBusy.RoomLab} ({window}) trùng khung giờ mới.");
                            }
                        }

                        syncedSiblings.Add((sibling, siblingOldStartUtc, siblingOldEndUtc, siblingTargetStartUtc));
                    }
                }
            }
            else if (!isStartTimeUnchanged && hasPapers && isUnopenedScheduledShift
                && sessionInfo?.ExamDistributionMode == ExamDistributionModes.UniquePerStudent)
            {
                var shiftExamSetIds = await context.StudentExamTickets.AsNoTracking()
                    .Where(t => t.ShiftId == shift.Id && t.SessionSetId.HasValue)
                    .Select(t => t.SessionSet!.ExamSetId)
                    .Distinct()
                    .ToListAsync(ct);

                if (shiftExamSetIds.Count > 0)
                {
                    var otherRoomSetRows = await context.StudentExamTickets.AsNoTracking()
                        .Where(t => t.ShiftId != shift.Id
                            && t.Shift.SessionId == shift.SessionId
                            && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled
                            && t.SessionSetId.HasValue
                            && shiftExamSetIds.Contains(t.SessionSet!.ExamSetId))
                        .Select(t => new
                        {
                            GroupStart = t.Shift.OriginalStartTime ?? t.Shift.StartTime,
                            GroupEnd = t.Shift.OriginalEndTime ?? t.Shift.EndTime
                        })
                        .ToListAsync(ct);

                    var hasCrossWindowPaperOverlap = otherRoomSetRows.Any(r =>
                        OfficialExamSchedulingHelper.NormalizeUtc(r.GroupStart) != effectiveStartTime
                        || OfficialExamSchedulingHelper.NormalizeUtc(r.GroupEnd) != effectiveEndTime);

                    if (hasCrossWindowPaperOverlap)
                    {
                        var draftTicketsToReset = await context.StudentExamTickets
                            .Where(t => t.ShiftId == shift.Id && (t.SessionSetId.HasValue || t.ExamCode != null))
                            .ToListAsync(ct);
                        foreach (var draftTicket in draftTicketsToReset)
                        {
                            draftTicket.SessionSetId = null;
                            draftTicket.SessionSet = null;
                            draftTicket.ClearExamCodeForUnassignedPaper();
                        }

                        clearedDraftPaperTicketCount = draftTicketsToReset.Count;
                        hasPapers = false;
                    }
                }
            }

            if ((scheduleChanged || capacityChanged) && sessionInfo?.RequiredSetCount is int required)
            {
                var rooms = await ExamPaperRules.ActiveRooms(context, [shift.SessionId]).ToListAsync(ct);
                var index = rooms.FindIndex(room => room.ShiftId == shift.Id);
                if (index < 0)
                    return Result.Failure(OfficialExamErrors.ShiftNotFound);
                var targetOriginalStart = isStartTimeUnchanged
                    ? OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalStartTime ?? existingStartUtc)
                    : effectiveStartTime;
                var targetOriginalEnd = shouldSyncSharedGroupSchedule || !isStartTimeUnchanged
                    ? effectiveEndTime
                    : OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalEndTime ?? oldEndUtc);
                rooms[index] = scheduleChanged
                    ? rooms[index] with
                    {
                        MaxSeats = maxSeats,
                        Assigned = effectiveAssignedCount,
                        StartTime = effectiveStartTime,
                        EndTime = effectiveEndTime,
                        OriginalStart = targetOriginalStart,
                        OriginalEnd = targetOriginalEnd
                    }
                    : rooms[index] with { MaxSeats = maxSeats, Assigned = effectiveAssignedCount };
                if (shouldSyncSharedGroupSchedule && syncedSiblings.Count > 0)
                {
                    var syncedByShiftId = syncedSiblings.ToDictionary(x => x.Shift.Id);
                    for (var i = 0; i < rooms.Count; i++)
                    {
                        if (syncedByShiftId.TryGetValue(rooms[i].ShiftId, out var syncedSibling))
                        {
                            rooms[i] = rooms[i] with
                            {
                                StartTime = syncedSibling.TargetStartUtc,
                                EndTime = effectiveEndTime,
                                OriginalStart = isStartTimeUnchanged
                                    ? OfficialExamSchedulingHelper.NormalizeUtc(syncedSibling.Shift.OriginalStartTime ?? syncedSibling.OldStartUtc)
                                    : syncedSibling.TargetStartUtc,
                                OriginalEnd = effectiveEndTime
                            };
                        }
                    }
                }
                var candidateCount = sessionInfo.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
                    ? await context.OfficialExamCandidates.AsNoTracking()
                        .CountAsync(c => c.SessionId == shift.SessionId, ct)
                    : 0;
                var demand = ExamPaperRules.SetDemand(sessionInfo.ExamDistributionMode, rooms, candidateCount);
                var minimum = sessionInfo.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                    ? demand.Minimum
                    : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);
                if (minimum > required)
                    return Result.Failure(
                        $"UNPROCESSABLE: Phân bổ này cần ít nhất {minimum} bộ đề, vượt yêu cầu {required} bộ đề.");

                var maxAllowed = ExamPaperRules.MaxAllowedSets(sessionInfo.ExamDistributionMode, rooms, candidateCount);
                if (maxAllowed.HasValue && required > maxAllowed.Value)
                {
                    var hasActiveHandover = sessionInfo.HandedOverAt.HasValue
                        || await context.OfficialExamSessionSets.AsNoTracking()
                            .AnyAsync(x => x.SessionId == shift.SessionId && x.RevokedAt == null, ct);
                    if (sessionInfo.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                        && !hasActiveHandover
                        && maxAllowed.Value >= 1)
                    {
                        var trackedSession = await context.OfficialExamSessions
                            .FirstOrDefaultAsync(s => s.Id == shift.SessionId, ct);
                        if (trackedSession is not null)
                        {
                            trackedSession.RequiredSetCount = maxAllowed.Value;
                        }
                    }
                }
            }

            if (shouldSyncSharedGroupSchedule)
            {
                shift.OriginalStartTime = isStartTimeUnchanged
                    ? (shift.OriginalStartTime ?? existingStartUtc)
                    : effectiveStartTime;
                shift.OriginalEndTime = effectiveEndTime;
                foreach (var (sibling, siblingOldStartUtc, siblingOldEndUtc, siblingTargetStartUtc) in syncedSiblings)
                {
                    sibling.OriginalStartTime = isStartTimeUnchanged
                        ? (sibling.OriginalStartTime ?? siblingOldStartUtc)
                        : siblingTargetStartUtc;
                    sibling.OriginalEndTime = effectiveEndTime;
                    sibling.StartTime = siblingTargetStartUtc;
                    sibling.EndTime = effectiveEndTime;
                    context.AuditLogs.Add(new OralExamination.Domain.Entities.AuditLog
                    {
                        UserId = request.ActorUserId,
                        Action = "UPDATE_OFFICIAL_EXAM_SHIFT_SCHEDULE",
                        EntityName = nameof(OralExamination.Domain.Entities.RealExamSessionShift),
                        EntityId = sibling.Id,
                        OldValues = JsonSerializer.Serialize(new
                        {
                            StartTime = siblingOldStartUtc,
                            EndTime = siblingOldEndUtc
                        }),
                        NewValues = JsonSerializer.Serialize(new
                        {
                            StartTime = siblingTargetStartUtc,
                            EndTime = effectiveEndTime
                        }),
                        CreatedAt = DateTime.UtcNow
                    });
                }
            }
            else if (scheduleChanged)
            {
                if (!isStartTimeUnchanged)
                {
                    shift.OriginalStartTime = effectiveStartTime;
                    shift.OriginalEndTime = effectiveEndTime;
                }
                else
                {
                    shift.OriginalStartTime ??= existingStartUtc;
                    shift.OriginalEndTime ??= oldEndUtc;
                }
            }
            shift.ShiftName = request.ShiftName!.Trim();
            shift.RoomLab = request.RoomLab!.Trim();
            shift.MaxSeats = maxSeats;
            shift.StartTime = effectiveStartTime;
            shift.EndTime = effectiveEndTime;
            shift.ProctorUserId = request.ProctorUserId;
            shift.ExaminerUserId = request.ExaminerUserId;
            shift.CheckInPhotoPolicy = request.CheckInPhotoPolicy ?? shift.CheckInPhotoPolicy;
            shift.AllowMultipleDisplays = request.AllowMultipleDisplays ?? shift.AllowMultipleDisplays;
            shift.EnforceUniqueDevice = request.EnforceUniqueDevice ?? shift.EnforceUniqueDevice;
            shift.EnableKeyboardLockdown = request.EnableKeyboardLockdown ?? shift.EnableKeyboardLockdown;
            shift.EnableFocusMonitoring = request.EnableFocusMonitoring ?? shift.EnableFocusMonitoring;
            var policyChanged = oldPolicy.CheckInPhotoPolicy != shift.CheckInPhotoPolicy
                || oldPolicy.AllowMultipleDisplays != shift.AllowMultipleDisplays
                || oldPolicy.EnforceUniqueDevice != shift.EnforceUniqueDevice
                || oldPolicy.EnableKeyboardLockdown != shift.EnableKeyboardLockdown
                || oldPolicy.EnableFocusMonitoring != shift.EnableFocusMonitoring;
            shift.PolicyVersion = policyChanged
                ? Math.Max(1, shift.PolicyVersion) + 1
                : Math.Max(1, shift.PolicyVersion);
            if (scheduleChanged)
            {
                context.AuditLogs.Add(new OralExamination.Domain.Entities.AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "UPDATE_OFFICIAL_EXAM_SHIFT_SCHEDULE",
                    EntityName = nameof(OralExamination.Domain.Entities.RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(new
                    {
                        StartTime = oldStartUtc,
                        EndTime = oldEndUtc
                    }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        StartTime = effectiveStartTime,
                        EndTime = effectiveEndTime,
                        clearedDraftPaperTicketCount
                    }),
                    CreatedAt = DateTime.UtcNow
                });
            }
            if (policyChanged)
            {
                context.AuditLogs.Add(new OralExamination.Domain.Entities.AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "UPDATE_OFFICIAL_EXAM_SHIFT_POLICY",
                    EntityName = nameof(OralExamination.Domain.Entities.RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(oldPolicy),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        shift.CheckInPhotoPolicy,
                        shift.AllowMultipleDisplays,
                        shift.EnforceUniqueDevice,
                        shift.EnableKeyboardLockdown,
                        shift.EnableFocusMonitoring,
                        shift.PolicyVersion
                    }),
                    CreatedAt = DateTime.UtcNow
                });
            }
            if (evictedTicketIds.Length > 0 || compactedTicketIds.Length > 0)
            {
                context.AuditLogs.Add(new OralExamination.Domain.Entities.AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "UPDATE_OFFICIAL_EXAM_SHIFT_CAPACITY_EVICTED",
                    EntityName = nameof(OralExamination.Domain.Entities.RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(new
                    {
                        MaxSeats = oldMaxSeats,
                        AssignedBefore = existingAllocation?.Count ?? 0
                    }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        MaxSeats = maxSeats,
                        AssignedAfter = effectiveAssignedCount,
                        evictedTicketCount = evictedTicketIds.Length,
                        evictedTicketIds,
                        compactedTicketCount = compactedTicketIds.Length,
                        compactedTicketIds
                    }),
                    CreatedAt = DateTime.UtcNow
                });
            }
            await context.SaveChangesAsync(ct);
            return Result.Success();
    }

    private static DateTime NormalizeUtc(DateTime value) => value.Kind == DateTimeKind.Local
        ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc);

    private static bool IsUnchangedStartTime(DateTime requestedUtc, DateTime existingUtc)
    {
        if (Math.Abs((requestedUtc - existingUtc).TotalSeconds) < 1)
        {
            return true;
        }

        return requestedUtc.Second == 0
            && requestedUtc.Millisecond == 0
            && requestedUtc.Ticks % TimeSpan.TicksPerMinute == 0
            && requestedUtc.Year == existingUtc.Year
            && requestedUtc.Month == existingUtc.Month
            && requestedUtc.Day == existingUtc.Day
            && requestedUtc.Hour == existingUtc.Hour
            && requestedUtc.Minute == existingUtc.Minute;
    }
}
