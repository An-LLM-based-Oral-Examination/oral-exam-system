using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Proctor.Queries.GetShiftAttendance;

public sealed record GetShiftAttendanceQuery(Guid ShiftId, Guid ActorUserId = default)
    : IRequest<Result<ShiftAttendanceMonitorResponseDto>>;

public sealed class GetShiftAttendanceQueryHandler
    : IRequestHandler<GetShiftAttendanceQuery, Result<ShiftAttendanceMonitorResponseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _clock;

    public GetShiftAttendanceQueryHandler(IApplicationDbContext context, TimeProvider? clock = null)
    {
        _context = context;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<ShiftAttendanceMonitorResponseDto>> Handle(
        GetShiftAttendanceQuery request,
        CancellationToken cancellationToken)
    {
        if (!await ProctorAuthorization.CanAccessShiftAsync(_context, request.ActorUserId, request.ShiftId, true, cancellationToken))
            return Result<ShiftAttendanceMonitorResponseDto>.Failure(ProctorAuthorization.Forbidden);

        var shift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<ShiftAttendanceMonitorResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy ca thi phòng Lab trong hệ thống.");
        }

        var tickets = await _context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.LecturerAudit)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
            .Where(t => t.ShiftId == shift.Id)
            .ToListAsync(cancellationToken);

        var ticketIds = tickets.Select(t => t.Id).ToList();

        var violationCountMap = ticketIds.Count > 0
            ? await _context.ExamAntiCheatLogs
                .AsNoTracking()
                .Where(l =>
                    l.ShiftId == shift.Id
                    && ticketIds.Contains(l.TicketId)
                    && l.EventType != AntiCheatEventType.CameraUnavailableAtCheckIn)
                .GroupBy(l => l.TicketId)
                .Select(g => new { TicketId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.TicketId, x => x.Count, cancellationToken)
            : new Dictionary<Guid, int>();

        var ticketBySeat = tickets
            .GroupBy(t => t.SeatNumber)
            .ToDictionary(g => g.Key, g => g.First());

        var seats = new List<ProctorSeatItemDto>(shift.MaxSeats);
        int checkedInCount = 0;
        int waitingToStartCount = 0;
        int inProgressCount = 0;
        int submittedCount = 0;
        int suspendedCount = 0;
        int pendingDirectVerificationCount = 0;

        for (int seatNumber = 1; seatNumber <= shift.MaxSeats; seatNumber++)
        {
            if (ticketBySeat.TryGetValue(seatNumber, out var ticket))
            {
                var isSuspended = OfficialExamTicketScoreHelper.IsSuspended(ticket);
                var isAbsent = OfficialExamTicketScoreHelper.IsAbsent(ticket);
                var resolvedSuspReason = isSuspended ? ticket.LecturerAudit?.OverrideReason : null;
                var isCheckedIn = !isAbsent
                    && !string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                    && ticket.CheckedInAt != default;

                if (isCheckedIn)
                {
                    checkedInCount++;
                }

                if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase)
                    && ticket.ExamStartedAt.HasValue)
                {
                    inProgressCount++;
                }
                else if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    waitingToStartCount++;
                }

                if (!isAbsent
                    && ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Published or ExamTicketStatus.Locked)
                {
                    submittedCount++;
                }

                if (isSuspended)
                {
                    suspendedCount++;
                }

                if (ticket.DirectCheckInVerificationStatus == DirectCheckInVerificationStatus.Pending)
                {
                    pendingDirectVerificationCount++;
                }

                seats.Add(new ProctorSeatItemDto
                {
                    SeatNumber = seatNumber,
                    IsOccupied = true,
                    TicketId = ticket.Id,
                    StudentId = ticket.StudentId,
                    StudentCode = ticket.Student?.StudentCode,
                    FullName = ticket.Student?.FullName,
                    IpAddress = ticket.IpAddress,
                    Status = ticket.Status,
                    IsLocked = ticket.IsLocked,
                    IsCheckedIn = isCheckedIn,
                    IsSuspended = isSuspended,
                    SuspensionReason = isSuspended ? resolvedSuspReason : null,
                    CheckedInAt = isCheckedIn ? ticket.CheckedInAt : null,
                    ExamStartedAt = ticket.ExamStartedAt,
                    SubmittedAt = ticket.SubmittedAt,
                    ExamSetId = ticket.SessionSet?.ExamSetId,
                    ExamSetCode = ticket.SessionSet?.ExamSet?.SetCode,
                    ExamCode = ticket.ExamCode,
                    DeviceId = ticket.DeviceId,
                    DeviceLockedAt = ticket.DeviceLockedAt,
                    DeviceUnlockCount = ticket.DeviceUnlockCount,
                    ViolationCount = violationCountMap.TryGetValue(ticket.Id, out var vCount) ? vCount : 0,
                    HasCheckInPhoto = !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
                    CheckInPhotoCapturedAtUtc = ticket.CheckInPhotoCapturedAt,
                    DirectCheckInVerificationStatus = ticket.DirectCheckInVerificationStatus,
                    DirectCheckInVerificationRequestedAtUtc = ticket.DirectCheckInVerificationRequestedAt,
                    DirectCheckInVerificationReason = ticket.DirectCheckInVerificationReason,
                    DirectCheckInVerificationConfirmedByUserId = ticket.DirectCheckInVerificationConfirmedBy,
                    DirectCheckInVerificationConfirmedAtUtc = ticket.DirectCheckInVerificationConfirmedAt,
                    DirectCheckInVerificationNote = ticket.DirectCheckInVerificationNote
                });
            }
            else
            {
                seats.Add(new ProctorSeatItemDto
                {
                    SeatNumber = seatNumber,
                    IsOccupied = false
                });
            }
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var attendanceOpensAtUtc = ExamShiftWindow.AttendanceOpensAtUtc(shift);
        var attendanceClosesAtUtc = ExamShiftWindow.AttendanceClosesAtUtc(shift);
        var isAttendanceWindowOpen = shift.StartTime == default
            ? ExamShiftWindow.IsOpenStatus(shift.Status)
            : ExamShiftWindow.IsWithinAttendanceWindow(shift, nowUtc);
        var isAttendanceLocked = !ExamShiftWindow.IsOpenStatus(shift.Status)
            || (shift.StartTime != default && nowUtc > attendanceClosesAtUtc);

        return Result<ShiftAttendanceMonitorResponseDto>.Success(new ShiftAttendanceMonitorResponseDto
        {
            ShiftId = shift.Id,
            ShiftName = shift.ShiftName,
            RoomLab = shift.RoomLab,
            ShiftStatus = shift.Status,
            StartTime = shift.StartTime,
            EndTime = shift.EndTime,
            AttendanceOpensAtUtc = attendanceOpensAtUtc,
            AttendanceClosesAtUtc = attendanceClosesAtUtc,
            IsAttendanceWindowOpen = isAttendanceWindowOpen,
            IsAttendanceLocked = isAttendanceLocked,
            TotalSeats = shift.MaxSeats,
            AssignedTicketsCount = tickets.Count,
            CheckedInCount = checkedInCount,
            WaitingToStartCount = waitingToStartCount,
            InProgressCount = inProgressCount,
            SubmittedCount = submittedCount,
            SuspendedCount = suspendedCount,
            CheckInPhotoPolicy = shift.CheckInPhotoPolicy,
            PendingDirectVerificationCount = pendingDirectVerificationCount,
            Seats = seats
        });
    }
}
