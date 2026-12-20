using System;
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
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Proctor.Commands.UpdateTicketAttendance;

public sealed record UpdateTicketAttendanceCommand(
    Guid ActorUserId,
    Guid TicketId,
    bool IsPresent = true,
    string? IpAddress = null,
    string? Note = null,
    int? SeatNumber = null,
    Guid? ExpectedShiftId = null) : IRequest<Result<TicketProctorActionResponseDto>>;

public sealed class UpdateTicketAttendanceCommandHandler
    : IRequestHandler<UpdateTicketAttendanceCommand, Result<TicketProctorActionResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public UpdateTicketAttendanceCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<TicketProctorActionResponseDto>> Handle(
        UpdateTicketAttendanceCommand request,
        CancellationToken cancellationToken)
    {
        var isActiveProctor = request.ActorUserId != Guid.Empty && await _context.Users
            .AsNoTracking()
            .AnyAsync(u => u.Id == request.ActorUserId && u.IsActive && u.Role == UserRole.Proctor, cancellationToken);

        if (!isActiveProctor)
        {
            return Result<TicketProctorActionResponseDto>.Failure(ProctorAuthorization.Forbidden);
        }

        var shiftId = await _context.StudentExamTickets.AsNoTracking()
            .Where(ticket => ticket.Id == request.TicketId)
            .Select(ticket => (Guid?)ticket.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy vé thi trong hệ thống.");
        }

        if ((request.ExpectedShiftId.HasValue && request.ExpectedShiftId.Value != shiftId.Value)
            || !await ProctorAuthorization.CanAccessShiftAsync(_context, request.ActorUserId, shiftId.Value, false, cancellationToken))
        {
            return Result<TicketProctorActionResponseDto>.Failure(ProctorAuthorization.Forbidden);
        }

        return await _context.ExecuteShiftMutationAsync(shiftId.Value, true,
            ct => HandleLockedAsync(request, ct), cancellationToken);
    }

    private async Task<Result<TicketProctorActionResponseDto>> HandleLockedAsync(
        UpdateTicketAttendanceCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await _context.StudentExamTickets
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
            return Result<TicketProctorActionResponseDto>.Failure("NOT_FOUND: Không tìm thấy vé thi trong hệ thống.");

        if ((request.ExpectedShiftId.HasValue && request.ExpectedShiftId != ticket.ShiftId)
            || !await ProctorAuthorization.CanAccessShiftAsync(_context, request.ActorUserId, ticket.ShiftId, false, cancellationToken))
            return Result<TicketProctorActionResponseDto>.Failure(ProctorAuthorization.Forbidden);

        if (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "CONFLICT: Ca thi đã kết thúc hoặc bị hủy, không thể cập nhật điểm danh hoặc đổi ghế.");
        }

        if (ticket.IsLocked || ticket.Status is ExamTicketStatus.Published or ExamTicketStatus.Locked)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "LOCKED: Vé thi đã được công bố điểm và khóa một chiều, không thể thay đổi trạng thái điểm danh.");
        }

        if (ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "CONFLICT: Sinh viên đã nộp bài thi, không thể hoàn tác trạng thái điểm danh.");
        }

        if (!request.IsPresent)
        {
            var hasClockOrSubmissionArtifacts = ticket.DeviceUnlockCount > 0
                || ticket.ExamStartedAt.HasValue
                || ticket.SubmittedAt.HasValue
                || ticket.ExamDeadlineUtc.HasValue
                || await _context.TicketSectionStates.AsNoTracking().AnyAsync(s => s.TicketId == ticket.Id, cancellationToken)
                || await _context.TicketSlotStates.AsNoTracking().AnyAsync(s => s.TicketId == ticket.Id, cancellationToken)
                || await _context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(s => s.TicketId == ticket.Id, cancellationToken);

            if (hasClockOrSubmissionArtifacts)
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    "CONFLICT: Vé thi đã khởi chạy đồng hồ làm bài, đã từng mở khóa thiết bị BYOD hoặc đã phát sinh dữ liệu bài thi, không thể hoàn tác điểm danh về trạng thái vắng mặt.");
            }
        }

        if (request.SeatNumber.HasValue)
        {
            if (request.SeatNumber.Value < OfficialExamRules.MinSeat || request.SeatNumber.Value > ticket.Shift.MaxSeats)
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    $"VALIDATION: Số ghế phải nằm trong khoảng {OfficialExamRules.MinSeat} đến {ticket.Shift.MaxSeats} của ca thi.");
            }

            if (request.SeatNumber.Value != ticket.SeatNumber)
            {
                var hasSubmissions = await _context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .AnyAsync(s => s.TicketId == ticket.Id, cancellationToken);

                if (!string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.Ordinal)
                    || !string.IsNullOrWhiteSpace(ticket.DeviceId)
                    || !string.IsNullOrWhiteSpace(ticket.AudioObjectKey)
                    || hasSubmissions)
                {
                    return Result<TicketProctorActionResponseDto>.Failure(
                        "CONFLICT: Không thể thay đổi số ghế sau khi thí sinh đã vào thi, đã gắn thiết bị BYOD hoặc đã phát sinh dữ liệu bài thi/audio.");
                }
            }

            var isSeatTaken = await _context.StudentExamTickets.AsNoTracking().AnyAsync(t => t.ShiftId == ticket.ShiftId && t.Id != ticket.Id && t.SeatNumber == request.SeatNumber.Value, cancellationToken);
            if (isSeatTaken)
            {
                return Result<TicketProctorActionResponseDto>.Failure("CONFLICT: Số ghế này đã được gán cho một sinh viên khác trong cùng ca thi.");
            }
        }

        var now = DateTime.UtcNow;

        if (request.IsPresent)
        {
            if (!ticket.Shift.IsExamPublished)
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    "CONFLICT: Ca thi chưa được phòng Khảo thí xuất bản đề thi (is_exam_published = false), không thể điểm danh vào thi.");
            }

            if (!ticket.SessionSetId.HasValue)
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    "CONFLICT: Vé thi chưa được gán bộ đề thi (ExamSet), không thể điểm danh vào thi.");
            }

            if (ticket.Shift.StartTime != default)
            {
                var earliestAttendanceUtc = OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.StartTime).AddMinutes(-30);
                if (now < earliestAttendanceUtc)
                {
                    return Result<TicketProctorActionResponseDto>.Failure(
                        "CONFLICT: Chưa đến khung giờ mở điểm danh (chỉ được điểm danh từ 30 phút trước giờ bắt đầu ca thi).");
                }
            }

            if (ticket.Shift.EndTime != default)
            {
                var shiftEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime);
                if (now > shiftEndUtc)
                {
                    return Result<TicketProctorActionResponseDto>.Failure(
                        "CONFLICT: Ca thi đã qua thời điểm kết thúc, không thể điểm danh thí sinh vào thi.");
                }
            }
        }

        var oldStatus = ticket.Status;

        if (request.SeatNumber.HasValue)
        {
            ticket.SeatNumber = request.SeatNumber.Value;
        }

        ticket.Status = request.IsPresent ? ExamTicketStatus.InProgress : ExamTicketStatus.Scheduled;
        if (request.IsPresent)
        {
            ticket.CheckedInAt = now;
        }
        else
        {
            ticket.DeviceId = null;
            ticket.DeviceLockedAt = null;
            ticket.DeviceSessionTokenHash = null;
            ticket.CheckInPhotoObjectKey = null;
            ticket.CheckInPhotoSha256 = null;
            ticket.CheckInPhotoCapturedAt = null;
            ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.None;
            ticket.DirectCheckInVerificationRequestedAt = null;
            ticket.DirectCheckInVerificationReason = null;
            ticket.DirectCheckInVerificationConfirmedAt = null;
            ticket.DirectCheckInVerificationConfirmedBy = null;
            ticket.DirectCheckInVerificationNote = null;

            var openChallenges = await _context.KioskEmergencyExitChallenges
                .Where(c => c.TicketId == ticket.Id && c.ConsumedAt == null && c.RevokedAt == null)
                .ToListAsync(cancellationToken);
            foreach (var challenge in openChallenges)
            {
                challenge.RevokedAt = now;
            }
        }

        // Cam kết Bất biến & Điều Cấm Kỵ 14: Giám thị (Proctor) KHÔNG ĐƯỢC PHÉP sửa IP máy trạm và KHÔNG CÓ QUYỀN mở ca thi

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId == Guid.Empty ? null : request.ActorUserId,
            Action = "PROCTOR_ATTENDANCE_UPDATED",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = $"status={oldStatus}",
            NewValues = $"status={ticket.Status};seat_number={ticket.SeatNumber}" + (string.IsNullOrWhiteSpace(request.Note) ? string.Empty : $" | {request.Note.Trim()}"),
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        return Result<TicketProctorActionResponseDto>.Success(new TicketProctorActionResponseDto
        {
            TicketId = ticket.Id,
            ShiftId = ticket.ShiftId,
            StudentId = ticket.StudentId,
            StudentCode = ticket.Student?.StudentCode ?? string.Empty,
            FullName = ticket.Student?.FullName ?? string.Empty,
            SeatNumber = ticket.SeatNumber,
            IpAddress = ticket.IpAddress,
            Status = ticket.Status,
            IsSuspended = false,
            UpdatedAt = now
        });
    }
}
