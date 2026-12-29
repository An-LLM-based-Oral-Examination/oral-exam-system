using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;

public sealed class AutoAllocateSessionStudentsCommandHandler(
    IApplicationDbContext context,
    IOfficialExamRandomGenerator? randomGenerator = null,
    TimeProvider? clock = null)
    : IRequestHandler<AutoAllocateSessionStudentsCommand, Result<AutoAllocateSessionStudentsResponse>>
{
    private readonly IOfficialExamRandomGenerator _randomGenerator =
        randomGenerator ?? CryptoOfficialExamRandomGenerator.Instance;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<AutoAllocateSessionStudentsResponse>> Handle(
        AutoAllocateSessionStudentsCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (request.ShiftIds is not null && request.ShiftIds.Any(id => id == Guid.Empty))
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure("BAD_REQUEST: Danh sách phòng thi được chọn chứa mã không hợp lệ.");
        }

        return await context.ExecuteOfficialSessionAllocationAsync(
            request.SessionId,
            ct => AllocateLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<AutoAllocateSessionStudentsResponse>> AllocateLockedAsync(
        AutoAllocateSessionStudentsCommand request,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(item => item.Id == request.SessionId)
            .Select(item => new
            {
                item.Id,
                item.CourseId,
                CourseCode = item.Course.Code,
                SemesterCode = item.Semester != null
                    ? item.Semester.Code
                    : (item.Course.Semester != null ? item.Course.Semester.Code : null),
                item.ExamAttemptType,
                item.ExamDistributionMode,
                item.RequiredSetCount,
                item.ExamStructureId,
                item.Status,
                ResolvedSemesterId = item.SemesterId != Guid.Empty ? item.SemesterId : item.Course.SemesterId
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (session is null)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var normalizedSessionStatus = session.Status?.Trim().ToLowerInvariant() ?? "scheduled";
        if (normalizedSessionStatus is "concluded" or "cancelled")
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể phân bổ sinh viên cho kỳ thi đã kết thúc hoặc đã hủy.");
        }

        if (normalizedSessionStatus is "grading" or "auditing")
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(
                "CONFLICT: Không thể phân bổ sinh viên cho kỳ thi đang trong giai đoạn chấm/hậu kiểm.");
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            session.ResolvedSemesterId,
            session.CourseId,
            cancellationToken,
            _clock);
        if (semesterOpenError is not null)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(semesterOpenError);
        }

        var candidates = await context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == session.Id)
            .Select(c => new { c.Id, c.StudentId })
            .ToListAsync(cancellationToken);
        var candidateStudentIds = candidates.Select(c => c.StudentId).Distinct().ToList();
        var activeUsers = candidateStudentIds.Count == 0
            ? []
            : await context.Users
                .AsNoTracking()
                .Where(u => candidateStudentIds.Contains(u.Id) && u.IsActive && u.Role == UserRole.Student)
                .Select(u => new { u.Id, StudentCode = u.StudentCode ?? string.Empty })
                .ToListAsync(cancellationToken);
        var activeStudentIdSet = activeUsers.Select(u => u.Id).ToHashSet();
        var studentCodeById = activeUsers.ToDictionary(u => u.Id, u => u.StudentCode);
        var activeCandidates = candidates.Where(c => activeStudentIdSet.Contains(c.StudentId)).ToList();
        var candidateIdByStudentId = activeCandidates.ToDictionary(c => c.StudentId, c => c.Id);
        var eligibleStudentIds = activeCandidates.Select(c => c.StudentId).Distinct().ToList();

        if (eligibleStudentIds.Count == 0)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(
                "UNPROCESSABLE: Đợt thi chưa có thí sinh nào trong danh sách dự thi. Vui lòng nhập hoặc thêm thí sinh ở Bước 1 trước khi chia phòng.");
        }

        var allActiveSessionShifts = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(shift => shift.SessionId == session.Id && shift.Status.ToLower() != ExamShiftWindow.Cancelled)
            .OrderBy(shift => shift.StartTime)
            .ThenBy(shift => shift.EndTime)
            .ThenBy(shift => shift.RoomLab)
            .ToListAsync(cancellationToken);

        var allActiveShiftIds = allActiveSessionShifts.Select(shift => shift.Id).ToList();
        var existingSessionTickets = allActiveShiftIds.Count == 0
            ? []
            : await context.StudentExamTickets
                .AsNoTracking()
                .Where(ticket => allActiveShiftIds.Contains(ticket.ShiftId))
                .Select(ticket => new
                {
                    ticket.ShiftId,
                    ticket.StudentId,
                    ticket.SeatNumber,
                    ticket.SessionSetId
                })
                .ToListAsync(cancellationToken);

        var alreadyAllocatedStudentSet = existingSessionTickets
            .Select(ticket => ticket.StudentId)
            .ToHashSet();

        var totalEligibleStudents = eligibleStudentIds.Count;
        var previouslyAllocatedCount = eligibleStudentIds.Count(alreadyAllocatedStudentSet.Contains);
        var unallocatedStudents = eligibleStudentIds
            .Where(studentId => !alreadyAllocatedStudentSet.Contains(studentId))
            .ToList();

        if (unallocatedStudents.Count == 0)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(
                "UNPROCESSABLE: Toàn bộ thí sinh trong danh sách dự thi đã được phân bổ phòng thi.");
        }

        var allocationNowUtc = _clock.GetUtcNow().UtcDateTime;
        var targetShiftsResult = FilterTargetShifts(allActiveSessionShifts, request.ShiftIds, allocationNowUtc);
        if (!targetShiftsResult.IsSuccess)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(targetShiftsResult.Error);
        }

        var targetShifts = targetShiftsResult.Value;
        var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
            context,
            session.Id,
            session.ExamStructureId,
            cancellationToken);
        var scheduledTargetShifts = targetShifts
            .Where(shift => shift.StartTime != default && shift.EndTime != default)
            .ToList();
        if (blueprintMinutes.HasValue)
        {
            var tooShortShift = scheduledTargetShifts.FirstOrDefault(shift =>
                (shift.EndTime - shift.StartTime).TotalMinutes < blueprintMinutes.Value);
            if (tooShortShift is not null)
            {
                return Result<AutoAllocateSessionStudentsResponse>.Failure(
                    ExamPaperRules.BuildShortShiftDurationError(
                        (tooShortShift.EndTime - tooShortShift.StartTime).TotalMinutes,
                        blueprintMinutes.Value));
            }
        }

        var bufferWarning = await ExamPaperRules.ResolveTightShiftBufferWarningAsync(
            context,
            session.Id,
            blueprintMinutes,
            session.CourseId,
            scheduledTargetShifts.Select(shift => (shift.EndTime - shift.StartTime).TotalMinutes),
            cancellationToken);

        var ticketsByShift = existingSessionTickets
            .GroupBy(ticket => ticket.ShiftId)
            .ToDictionary(group => group.Key, group => group.ToList());

        var roomSlots = new List<ShiftRoomAllocationSlot>(targetShifts.Count);
        foreach (var shift in targetShifts)
        {
            var effectiveMaxSeats = Math.Min(OfficialExamRules.MaxSeat, shift.MaxSeats);
            var roomTickets = ticketsByShift.GetValueOrDefault(shift.Id);
            var occupiedSeats = roomTickets is null
                ? new HashSet<int>()
                : roomTickets.Select(item => item.SeatNumber).ToHashSet();
            var usedSessionSetIds = roomTickets is null
                ? new HashSet<Guid>()
                : roomTickets.Where(item => item.SessionSetId.HasValue).Select(item => item.SessionSetId!.Value).ToHashSet();

            var availableSeats = Enumerable.Range(1, effectiveMaxSeats)
                .Where(seat => !occupiedSeats.Contains(seat))
                .ToList();

            roomSlots.Add(new ShiftRoomAllocationSlot
            {
                ShiftId = shift.Id,
                RoomLab = shift.RoomLab,
                MaxSeats = shift.MaxSeats,
                StartTime = shift.StartTime,
                EndTime = shift.EndTime,
                GroupStartTime = shift.OriginalStartTime ?? shift.StartTime,
                GroupEndTime = shift.OriginalEndTime ?? shift.EndTime,
                AssignedBefore = roomTickets?.Count ?? 0,
                AvailableSeatNumbers = availableSeats,
                ExistingExamSetIds = usedSessionSetIds
            });
        }

        var totalAvailableSeats = roomSlots.Sum(slot => slot.AvailableCapacity);
        if (roomSlots.Count == 0 || totalAvailableSeats < unallocatedStudents.Count)
        {
            var missingSeats = unallocatedStudents.Count - totalAvailableSeats;
            var neededRooms = OfficialExamSchedulingHelper.ComputeRecommendedRoomCount(missingSeats);
            return Result<AutoAllocateSessionStudentsResponse>.Failure(
                $"UNPROCESSABLE: Tổng số ghế trống khả dụng ({totalAvailableSeats} ghế) không đủ để xếp {unallocatedStudents.Count} sinh viên chưa có phòng (thiếu {missingSeats} ghế, cần mở thêm tối thiểu {neededRooms} phòng chuẩn tối đa {OfficialExamRules.DefaultShiftCapacity} SV/phòng).");
        }

        OfficialExamSchedulingHelper.ShuffleInPlace(unallocatedStudents, _randomGenerator);

        var candidateSlotsWithTime = roomSlots
            .Where(slot => slot.AvailableCapacity > 0
                && (slot.GroupStartTime ?? slot.StartTime) != default
                && (slot.GroupEndTime ?? slot.EndTime) != default)
            .ToList();
        var busyByStudentId = new Dictionary<Guid, List<OfficialExamSchedulingHelper.StudentBusyExamWindow>>();
        if (unallocatedStudents.Count > 0 && candidateSlotsWithTime.Count > 0)
        {
            var minWindowStartUtc = candidateSlotsWithTime.Min(s => OfficialExamSchedulingHelper.NormalizeUtc(s.GroupStartTime ?? s.StartTime));
            var maxWindowEndUtc = candidateSlotsWithTime.Max(s => OfficialExamSchedulingHelper.NormalizeUtc(s.GroupEndTime ?? s.EndTime));
            busyByStudentId = await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                context,
                unallocatedStudents,
                session.Id,
                minWindowStartUtc,
                maxWindowEndUtc,
                excludeTicketId: null,
                cancellationToken);
        }

        var (resolvedPlans, orderedStudents, conflictError) = OfficialExamSchedulingHelper.AllocateAcrossShiftGroupsWithBusyWindows(
            roomSlots,
            unallocatedStudents,
            busyByStudentId,
            studentCodeById);
        if (conflictError is not null)
        {
            return Result<AutoAllocateSessionStudentsResponse>.Failure(conflictError);
        }

        var groupPlans = resolvedPlans!;
        unallocatedStudents = orderedStudents!;

        if (request.AssignHandedOverExamSets)
        {
            var shortage = await ExamSetAllocationPlan.CheckDemandAsync(context, session.Id,
                session.ExamDistributionMode, session.RequiredSetCount,
                groupPlans.SelectMany(group => group.Rooms).ToDictionary(room => room.ShiftId, room => room.AssignedNow),
                cancellationToken);
            if (shortage != null) return Result<AutoAllocateSessionStudentsResponse>.Failure(shortage);
        }

        var plannedByRoom = new Dictionary<Guid, List<Guid>>();
        if (request.AssignHandedOverExamSets)
        {
            var plan = await ExamSetAllocationPlan.LoadAsync(context, session.Id, cancellationToken);
            if (!plan.IsValid)
                return Result<AutoAllocateSessionStudentsResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);

            foreach (var room in groupPlans.SelectMany(group => group.Rooms).Where(room => room.AssignedNow > 0))
            {
                var available = plan.Reserve(room.ShiftId, room.AssignedNow, _randomGenerator);
                if (available.Count < room.AssignedNow)
                {
                    return Result<AutoAllocateSessionStudentsResponse>.Failure(
                        $"UNPROCESSABLE: Phòng '{room.RoomLab}' cần {(plan.Shared ? 1 : room.AssignedNow)} bộ đề, nhưng hiện chỉ có {available.Count} bộ đề đã bàn giao khả dụng. Hãy yêu cầu Trưởng Bộ môn bàn giao thêm đề hoặc tắt tùy chọn phát đề ngay.");
                }
                plannedByRoom[room.ShiftId] = available.Select(s => s.Id).ToList();
            }
        }

        if (!request.DryRun)
        {
            var nowUtc = _clock.GetUtcNow().UtcDateTime;
            var newTickets = new List<StudentExamTicket>(unallocatedStudents.Count);
            var codeAllocations = new List<(StudentExamTicket Ticket, string Prefix)>(unallocatedStudents.Count);
            var shiftNameById = allActiveSessionShifts.ToDictionary(shift => shift.Id, shift => shift.ShiftName);
            var studentCursor = 0;

            foreach (var group in groupPlans)
            {
                foreach (var room in group.Rooms)
                {
                    if (room.AssignedNow <= 0)
                    {
                        continue;
                    }

                    plannedByRoom.TryGetValue(room.ShiftId, out var shuffledRoomSessionSets);

                    for (var index = 0; index < room.AssignedNow; index++)
                    {
                        var studentId = unallocatedStudents[studentCursor++];
                        var seatNumber = room.AvailableSeatNumbers[index];
                        var sessionSetId = shuffledRoomSessionSets is not null ? shuffledRoomSessionSets[index] : (Guid?)null;

                        var ticket = new StudentExamTicket
                        {
                            Id = Guid.NewGuid(),
                            ShiftId = room.ShiftId,
                            StudentId = studentId,
                            CandidateId = candidateIdByStudentId[studentId],
                            SessionSetId = sessionSetId,
                            SeatNumber = seatNumber,
                            IpAddress = null,
                            Status = ExamTicketStatus.Scheduled,
                            StudentAcknowledgementStatus = StudentAcknowledgementStatus.Pending,
                            IsLocked = false,
                            CheckedInAt = nowUtc
                        };
                        newTickets.Add(ticket);
                        if (sessionSetId.HasValue
                            && ExamTicketCodeAllocator.TryBuildPrefix(
                                session.CourseCode, session.SemesterCode, shiftNameById[room.ShiftId], session.ExamAttemptType, out var prefix))
                        {
                            codeAllocations.Add((ticket, prefix));
                        }
                    }
                }
            }

            if (codeAllocations.Count > 0)
            {
                await ExamTicketCodeAllocator.AllocateCodesAsync(context, codeAllocations, cancellationToken);
            }
            context.StudentExamTickets.AddRange(newTickets);
            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "OFFICIAL_SESSION_STUDENTS_AUTO_ALLOCATED",
                EntityName = nameof(OfficialExamSession),
                EntityId = session.Id,
                NewValues = JsonSerializer.Serialize(new
                {
                    sessionId = session.Id,
                    newlyAllocatedCount = newTickets.Count,
                    assignHandedOverExamSets = request.AssignHandedOverExamSets,
                    rooms = groupPlans
                        .SelectMany(group => group.Rooms)
                        .Where(room => room.AssignedNow > 0)
                        .Select(room => new { room.ShiftId, room.RoomLab, room.AssignedBefore, room.AssignedNow, room.TotalAfter })
                        .ToArray()
                }),
                CreatedAt = nowUtc
            });

            if (codeAllocations.Count > 0)
                await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(context, codeAllocations, cancellationToken);
            else
                await context.SaveChangesAsync(cancellationToken);
        }

        var responseGroups = groupPlans
            .Select(group => new AutoAllocatedShiftGroupDto(
                group.StartTime,
                group.EndTime,
                group.IsFinalBalancedShift,
                group.Rooms.Sum(room => room.AssignedNow),
                group.Rooms
                    .Select(room => new AutoAllocatedRoomDto(
                        room.ShiftId,
                        room.RoomLab,
                        Math.Min(OfficialExamRules.MaxSeat, room.MaxSeats),
                        room.AssignedBefore,
                        room.AssignedNow,
                        room.TotalAfter))
                    .ToList()))
            .ToList();

        return Result<AutoAllocateSessionStudentsResponse>.Success(new AutoAllocateSessionStudentsResponse(
            session.Id,
            request.DryRun,
            totalEligibleStudents,
            previouslyAllocatedCount,
            unallocatedStudents.Count,
            responseGroups,
            BufferWarning: bufferWarning));
    }

    private static Result<List<RealExamSessionShift>> FilterTargetShifts(
        IReadOnlyList<RealExamSessionShift> allActiveSessionShifts,
        IReadOnlyList<Guid>? requestedShiftIds,
        DateTime nowUtc)
    {
        if (requestedShiftIds is null || requestedShiftIds.Count == 0)
        {
            var eligibleShifts = allActiveSessionShifts
                .Where(shift => OfficialExamSchedulingHelper.IsPreStartEditableShift(shift, nowUtc))
                .ToList();
            return Result<List<RealExamSessionShift>>.Success(eligibleShifts);
        }

        var requestedSet = requestedShiftIds.ToHashSet();
        var shiftMap = allActiveSessionShifts.ToDictionary(shift => shift.Id);

        foreach (var shiftId in requestedSet)
        {
            if (!shiftMap.TryGetValue(shiftId, out var found))
            {
                return Result<List<RealExamSessionShift>>.Failure(
                    $"NOT_FOUND: Ca thi '{shiftId}' không tồn tại hoặc không thuộc kỳ thi này.");
            }

            var lockError = OfficialExamSchedulingHelper.ValidatePreStartEditableShift(
                found,
                nowUtc,
                $"Phòng thi '{found.RoomLab}'");
            if (lockError is not null)
            {
                return Result<List<RealExamSessionShift>>.Failure(lockError);
            }
        }

        var filtered = allActiveSessionShifts
            .Where(shift => requestedSet.Contains(shift.Id))
            .ToList();
        return Result<List<RealExamSessionShift>>.Success(filtered);
    }
}
