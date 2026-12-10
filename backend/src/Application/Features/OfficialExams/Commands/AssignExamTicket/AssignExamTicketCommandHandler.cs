using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;

public sealed class AssignExamTicketCommandHandler : IRequestHandler<AssignExamTicketCommand, Result<ExamTicketResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly IValidator<AssignExamTicketCommand> _validator;

    public AssignExamTicketCommandHandler(
        IApplicationDbContext context,
        IValidator<AssignExamTicketCommand> validator)
    {
        _context = context;
        _validator = validator;
    }

    public async Task<Result<ExamTicketResponse>> Handle(AssignExamTicketCommand request, CancellationToken cancellationToken)
    {
        var sessionId = request.ShiftId != Guid.Empty
            ? await _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == request.ShiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        if (sessionId.HasValue && sessionId.Value != Guid.Empty)
        {
            return await _context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                ct => HandleLockedAsync(request, ct),
                cancellationToken);
        }

        return await _context.ExecuteShiftMutationAsync(
            request.ShiftId,
            true,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<ExamTicketResponse>> HandleLockedAsync(AssignExamTicketCommand request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<ExamTicketResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var actor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.ExaminationOfficer)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var shift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Include(s => s.Session)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);
        if (shift is null)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        if (string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
            || string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Không thể gán vé cho ca thi đã kết thúc hoặc bị hủy.");
        }

        if (shift.Session is not null
            && (string.Equals(shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase)))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Không thể gán vé cho kỳ thi đã kết thúc hoặc bị hủy.");
        }

        if (request.SeatNumber > shift.MaxSeats)
        {
            return Result<ExamTicketResponse>.Failure(
                $"Số ghế phải nằm trong khoảng {OfficialExamRules.MinSeat} đến {shift.MaxSeats} của ca thi.");
        }

        var assignedTicketCount = await _context.StudentExamTickets.CountAsync(
            ticket => ticket.ShiftId == request.ShiftId, cancellationToken);
        if (assignedTicketCount >= shift.MaxSeats)
        {
            return Result<ExamTicketResponse>.Failure("CONFLICT: Ca thi đã đủ số lượng vé theo sức chứa được cấu hình.");
        }

        User? student = null;
        if (request.StudentId != Guid.Empty)
        {
            student = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.StudentId, cancellationToken);
        }
        else if (!string.IsNullOrWhiteSpace(request.StudentCode))
        {
            var normalizedCode = request.StudentCode.Trim().ToUpperInvariant();
            student = await _context.Users.AsNoTracking().FirstOrDefaultAsync(
                user => user.StudentCode != null && user.StudentCode.ToUpper() == normalizedCode,
                cancellationToken);
        }

        if (student is null || !student.IsActive || student.Role != UserRole.Student)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.StudentNotFound);
        }

        var seatTaken = await _context.StudentExamTickets.AnyAsync(
            ticket => ticket.ShiftId == request.ShiftId && ticket.SeatNumber == request.SeatNumber,
            cancellationToken);
        if (seatTaken)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.SeatTaken);
        }

        var studentAssigned = await _context.StudentExamTickets.AnyAsync(
            ticket => ticket.ShiftId == request.ShiftId && ticket.StudentId == student.Id,
            cancellationToken);
        if (studentAssigned)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.StudentAlreadyAssigned);
        }

        var otherActiveShiftIds = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.SessionId == shift.SessionId && s.Id != shift.Id && s.Status.ToLower() != ExamShiftWindow.Cancelled)
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);
        if (otherActiveShiftIds.Count > 0 && await _context.StudentExamTickets.AsNoTracking().AnyAsync(
            ticket => otherActiveShiftIds.Contains(ticket.ShiftId) && ticket.StudentId == student.Id,
            cancellationToken))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Sinh viên đã được gán vé ở một ca thi khác trong cùng kỳ thi.");
        }

        var resolvedSessionSet = await TryResolveHandedOverSessionSetAsync(_context, shift, cancellationToken);
        if (resolvedSessionSet is null)
        {
            if (!request.AllowWithoutExamSet)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"UNPROCESSABLE: {OfficialExamErrors.NoAvailableExamSet} Vui lòng yêu cầu Trưởng bộ môn bàn giao thêm bộ đề (HANDED_OVER).");
            }

            if (shift.IsExamPublished || string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Ca thi đã mở đề hoặc đang diễn ra, bắt buộc phải có bộ đề đã bàn giao để xếp thí sinh.");
            }
        }
        else if ((shift.IsExamPublished || string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
            && shift.StartTime != default
            && shift.EndTime != default)
        {
            var structureDurationMinutes = resolvedSessionSet.Structure?.DurationMinutes
                ?? await _context.ExamStructures
                    .AsNoTracking()
                    .Where(es => es.Id == resolvedSessionSet.StructureId)
                    .Select(es => (int?)es.DurationMinutes)
                    .FirstOrDefaultAsync(cancellationToken);
            var shiftDurationMinutes = (shift.EndTime - shift.StartTime).TotalMinutes;
            if (structureDurationMinutes.HasValue
                && structureDurationMinutes.Value > 0
                && shiftDurationMinutes < structureDurationMinutes.Value)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) ngắn hơn thời lượng Khung đề thi ({structureDurationMinutes.Value} phút).");
            }
        }

        string? ipAddress = null;
        if (!string.IsNullOrWhiteSpace(request.IpAddress))
        {
            WorkstationAddress.TryNormalize(request.IpAddress, out ipAddress);
        }

        var candidate = await OfficialExamHandedOverSetResolver.EnsureCandidateAsync(
            _context,
            shift.SessionId,
            student.Id,
            request.ActorUserId,
            cancellationToken);

        var ticket = new StudentExamTicket
        {
            ShiftId = request.ShiftId,
            StudentId = student.Id,
            CandidateId = candidate.Id,
            SessionSetId = resolvedSessionSet?.Id,
            SeatNumber = request.SeatNumber,
            IpAddress = ipAddress,
            Status = ExamTicketStatus.Scheduled,
            IsLocked = false,
            CheckedInAt = DateTime.UtcNow
        };
        (StudentExamTicket Ticket, string Prefix)[]? codeAllocations = null;
        if (resolvedSessionSet is not null)
        {
            var codeComponents = await _context.OfficialExamSessions.AsNoTracking()
                .Where(session => session.Id == shift.SessionId)
                .Select(session => new
                {
                    CourseCode = session.Course.Code,
                    SemesterCode = session.Semester != null
                        ? session.Semester.Code
                        : (session.Course.Semester != null ? session.Course.Semester.Code : null),
                    session.ExamAttemptType
                })
                .SingleOrDefaultAsync(cancellationToken);
            if (codeComponents is not null
                && ExamTicketCodeAllocator.TryBuildPrefix(
                    codeComponents.CourseCode, codeComponents.SemesterCode, shift.ShiftName, codeComponents.ExamAttemptType, out var prefix))
            {
                codeAllocations = [(ticket, prefix)];
                await ExamTicketCodeAllocator.AllocateCodesAsync(_context, codeAllocations, cancellationToken);
            }
        }
        _context.StudentExamTickets.Add(ticket);
        try
        {
            if (codeAllocations is null)
                await _context.SaveChangesAsync(cancellationToken);
            else
                await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(_context, codeAllocations, cancellationToken);
        }
        catch (DbUpdateException)
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Thí sinh hoặc số ghế vừa được cập nhật đồng thời. Vui lòng tải lại danh sách và thử lại.");
        }

        return Result<ExamTicketResponse>.Success(
            ToResponse(ticket, resolvedSessionSet?.ExamSetId, resolvedSessionSet?.ExamSet?.SetCode));
    }

    internal static async Task<OfficialExamSessionSet?> TryResolveHandedOverSessionSetAsync(
        IApplicationDbContext context,
        RealExamSessionShift? shift,
        CancellationToken cancellationToken)
    {
        if (shift is null)
        {
            return null;
        }

        var activeSessionSets = await OfficialExamHandedOverSetResolver.GetActiveSessionSetsAsync(
            context,
            shift.SessionId,
            cancellationToken);
        if (activeSessionSets.Count == 0)
        {
            return null;
        }

        var assignedSessionSetIds = (await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id && t.SessionSetId.HasValue)
            .Select(t => t.SessionSetId!.Value)
            .ToListAsync(cancellationToken))
            .ToHashSet();

        return activeSessionSets.FirstOrDefault(ss => !assignedSessionSetIds.Contains(ss.Id));
    }

    internal static ExamTicketResponse ToResponse(
        StudentExamTicket ticket,
        Guid? examSetId = null,
        string? examSetCode = null,
        string? checkInPhotoPolicy = null)
    {
        var resolvedCheckInPhotoPolicy = checkInPhotoPolicy
            ?? ticket.Shift?.CheckInPhotoPolicy
            ?? CheckInPhotoPolicy.Disabled;

        return new ExamTicketResponse(
            ticket.Id,
            ticket.ShiftId,
            ticket.StudentId,
            ticket.SeatNumber,
            ticket.IpAddress,
            ticket.Status,
            ticket.CheckedInAt,
            examSetId ?? ticket.SessionSet?.ExamSetId,
            examSetCode ?? ticket.SessionSet?.ExamSet?.SetCode,
            ticket.DeviceId,
            ticket.DeviceLockedAt,
            ticket.DeviceUnlockCount,
            null,
            ticket.SessionSetId,
            ticket.CandidateId,
            ticket.ExamStartedAt,
            ticket.ExamDeadlineUtc,
            ExamCode: ticket.ExamCode,
            HasCheckInPhoto: !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey),
            CheckInPhotoCapturedAtUtc: ticket.CheckInPhotoCapturedAt,
            RequireCheckInPhoto: !string.Equals(resolvedCheckInPhotoPolicy, CheckInPhotoPolicy.Disabled, StringComparison.Ordinal),
            CheckInPhotoPolicy: resolvedCheckInPhotoPolicy,
            DirectCheckInVerificationStatus: ticket.DirectCheckInVerificationStatus,
            DirectCheckInVerificationRequestedAtUtc: ticket.DirectCheckInVerificationRequestedAt,
            DirectCheckInVerificationConfirmedAtUtc: ticket.DirectCheckInVerificationConfirmedAt);
    }
}
