using MediatR;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;

public sealed class UpdateExamShiftCommandHandler(IApplicationDbContext context) : IRequestHandler<UpdateExamShiftCommand, Result>
{
    public async Task<Result> Handle(UpdateExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(context, request.ActorUserId, request.ActorRole,
                UserRole.ExaminationOfficer, cancellationToken)) return Result.Failure(OfficialExamErrors.Forbidden);
        if (request.ShiftId == Guid.Empty) return Result.Failure("Mã ca thi không được để trống.");
        var startTime = NormalizeUtc(request.StartTime);
        var endTime = NormalizeUtc(request.EndTime);
        return await context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => context.ExecuteShiftMutationAsync(request.ShiftId, isOfficial: true, async ct =>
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
            var conflict = await ShiftMutationGuard.Conflict(context, shift, false, ct, allowPastStartWhenUnopened: true);
            if (conflict is not null) return Result.Failure(conflict);
            if (!isStartTimeUnchanged && effectiveStartTime <= DateTime.UtcNow)
                return Result.Failure("Giờ bắt đầu mới phải ở trong tương lai. Hãy chọn khung giờ sau thời điểm hiện tại.");
            if (effectiveEndTime <= DateTime.UtcNow)
                return Result.Failure("Giờ kết thúc ca thi phải ở trong tương lai.");
            var sessionInfo = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == shift.SessionId)
                .Select(s => new { s.SemesterId, s.CourseId, s.ExamStructureId, s.RequiredSetCount, s.HandedOverAt, s.ExamDistributionMode })
                .FirstOrDefaultAsync(ct);
            if (sessionInfo is not null)
            {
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
                    context.StudentExamTickets.RemoveRange(evictedTickets);
                    evictedTicketIds = evictedTickets.Select(ticket => ticket.Id).ToArray();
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
            var isExtendingEndOnlyWithPapers = hasPapers
                && scheduleChanged
                && string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                && !shift.IsExamPublished
                && isStartTimeUnchanged
                && effectiveEndTime > oldEndUtc;
            if (scheduleChanged && hasPapers && !isExtendingEndOnlyWithPapers)
                return Result.Failure("CONFLICT: Phòng đã cấp đề, không thể thay đổi khung giờ thi.");

            if ((scheduleChanged || capacityChanged) && sessionInfo?.RequiredSetCount is int required)
            {
                var rooms = await ExamPaperRules.ActiveRooms(context, [shift.SessionId]).ToListAsync(ct);
                var index = rooms.FindIndex(room => room.ShiftId == shift.Id);
                if (index < 0)
                    return Result.Failure(OfficialExamErrors.ShiftNotFound);
                rooms[index] = scheduleChanged
                    ? (hasPapers
                        ? rooms[index] with
                        {
                            MaxSeats = maxSeats,
                            Assigned = effectiveAssignedCount,
                            StartTime = effectiveStartTime,
                            EndTime = effectiveEndTime
                        }
                        : rooms[index] with
                        {
                            MaxSeats = maxSeats,
                            Assigned = effectiveAssignedCount,
                            StartTime = effectiveStartTime,
                            EndTime = effectiveEndTime,
                            OriginalStart = effectiveStartTime,
                            OriginalEnd = effectiveEndTime
                        })
                    : rooms[index] with { MaxSeats = maxSeats, Assigned = effectiveAssignedCount };
                var candidateCount = sessionInfo.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
                    ? await context.OfficialExamCandidates.AsNoTracking()
                        .CountAsync(c => c.SessionId == shift.SessionId, ct)
                    : 0;
                var demand = ExamPaperRules.SetDemand(sessionInfo.ExamDistributionMode, rooms, candidateCount);
                var minimum = sessionInfo.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                    ? demand.Minimum
                    : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);
                if (!scheduleChanged && minimum > required)
                    return Result.Failure(
                        $"UNPROCESSABLE: Sức chứa phòng mới cần ít nhất {minimum} bộ đề, vượt yêu cầu {required} bộ đề.");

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

            if (scheduleChanged && !hasPapers)
            {
                shift.OriginalStartTime = effectiveStartTime;
                shift.OriginalEndTime = effectiveEndTime;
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
                        EndTime = effectiveEndTime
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
        }, batchCt), cancellationToken);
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
