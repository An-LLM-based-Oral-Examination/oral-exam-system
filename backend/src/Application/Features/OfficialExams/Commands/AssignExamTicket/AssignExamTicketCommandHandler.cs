using System.Text.Json;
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
    private readonly TimeProvider _clock;

    public AssignExamTicketCommandHandler(
        IApplicationDbContext context,
        IValidator<AssignExamTicketCommand> validator,
        TimeProvider? clock = null)
    {
        _context = context;
        _validator = validator;
        _clock = clock ?? TimeProvider.System;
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
                async sessionCt =>
                {
                    var existingOtherShiftId = await ResolveExistingOtherShiftIdAsync(request, sessionId.Value, sessionCt);
                    return await LockShiftsAndHandleAsync(request, existingOtherShiftId, sessionCt);
                },
                cancellationToken);
        }

        return await _context.ExecuteShiftMutationAsync(
            request.ShiftId,
            true,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Guid?> ResolveExistingOtherShiftIdAsync(
        AssignExamTicketCommand request,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var studentId = request.StudentId;
        if (studentId == Guid.Empty && !string.IsNullOrWhiteSpace(request.StudentCode))
        {
            var normalizedCode = request.StudentCode.Trim().ToUpperInvariant();
            studentId = await _context.Users.AsNoTracking()
                .Where(u => u.StudentCode != null && u.StudentCode.ToUpper() == normalizedCode)
                .Select(u => u.Id)
                .FirstOrDefaultAsync(cancellationToken);
        }

        if (studentId == Guid.Empty)
        {
            return null;
        }

        return await _context.StudentExamTickets.AsNoTracking()
            .Where(t => t.StudentId == studentId
                && t.ShiftId != request.ShiftId
                && t.Shift.SessionId == sessionId
                && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);
    }

    private Task<Result<ExamTicketResponse>> LockShiftsAndHandleAsync(
        AssignExamTicketCommand request,
        Guid? otherShiftId,
        CancellationToken cancellationToken)
    {
        if (!otherShiftId.HasValue || otherShiftId.Value == Guid.Empty || otherShiftId.Value == request.ShiftId)
        {
            return _context.ExecuteShiftMutationAsync(
                request.ShiftId,
                true,
                ct => HandleLockedAsync(request, ct),
                cancellationToken);
        }

        var firstShiftId = request.ShiftId.CompareTo(otherShiftId.Value) <= 0 ? request.ShiftId : otherShiftId.Value;
        var secondShiftId = firstShiftId == request.ShiftId ? otherShiftId.Value : request.ShiftId;

        return _context.ExecuteShiftMutationAsync(
            firstShiftId,
            true,
            ct1 => _context.ExecuteShiftMutationAsync(
                secondShiftId,
                true,
                ct2 => HandleLockedAsync(request, ct2),
                ct1),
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

        if (shift.Session is not null)
        {
            if (string.Equals(shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể gán vé cho kỳ thi đã kết thúc hoặc bị hủy.");
            }

            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                _context,
                shift.Session.SemesterId,
                shift.Session.CourseId,
                cancellationToken,
                _clock);
            if (semesterOpenError is not null)
            {
                return Result<ExamTicketResponse>.Failure(semesterOpenError);
            }
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var targetShiftLockError = OfficialExamSchedulingHelper.ValidatePreStartEditableShift(shift, nowUtc, "Ca thi đích");
        if (targetShiftLockError is not null)
        {
            return Result<ExamTicketResponse>.Failure(targetShiftLockError);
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

        string? ipAddress = null;
        if (!string.IsNullOrWhiteSpace(request.IpAddress))
        {
            WorkstationAddress.TryNormalize(request.IpAddress, out ipAddress);
        }

        var requirePaperForTarget = shift.IsExamPublished
            || string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            || !request.AllowWithoutExamSet;

        var existingOtherTicket = await _context.StudentExamTickets
            .Include(t => t.Shift)
            .Include(t => t.LecturerAudit)
            .FirstOrDefaultAsync(t =>
                t.StudentId == student.Id
                && t.ShiftId != shift.Id
                && t.Shift.SessionId == shift.SessionId
                && t.Shift.Status.ToLower() != ExamShiftWindow.Cancelled,
                cancellationToken);

        if (existingOtherTicket is not null)
        {
            var sourceShift = existingOtherTicket.Shift;
            var sourceShiftLockError = OfficialExamSchedulingHelper.ValidatePreStartEditableShift(
                sourceShift,
                nowUtc,
                $"Phòng thi hiện tại '{sourceShift.RoomLab}'");
            if (sourceShiftLockError is not null)
            {
                return Result<ExamTicketResponse>.Failure(sourceShiftLockError);
            }

            var sourceTicketQuery = _context.StudentExamTickets.Where(t => t.Id == existingOtherTicket.Id);
            var hasProtectedActivity = existingOtherTicket.IsLocked
                || existingOtherTicket.GradesPublishedAt.HasValue
                || existingOtherTicket.Status != ExamTicketStatus.Scheduled
                || existingOtherTicket.ExamStartedAt.HasValue
                || existingOtherTicket.DeviceId != null
                || await _context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(s => s.TicketId == existingOtherTicket.Id, cancellationToken)
                || await _context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(l => l.TicketId == existingOtherTicket.Id, cancellationToken)
                || await ShiftMutationGuard.HasProtectedTicketActivityAsync(_context, sourceTicketQuery, cancellationToken);

            if (hasProtectedActivity)
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Sinh viên đã được gán vé và đã có hoạt động thi hoặc ca thi nguồn đã đóng ở một phòng khác trong cùng kỳ thi.");
            }

            var moveScheduleConflict = await OfficialExamSchedulingHelper.FindStudentScheduleConflictAsync(
                _context,
                student.Id,
                shift.SessionId,
                shift.StartTime,
                shift.EndTime,
                excludeTicketId: existingOtherTicket.Id,
                cancellationToken);
            if (moveScheduleConflict is not null)
            {
                return Result<ExamTicketResponse>.Failure(moveScheduleConflict);
            }

            if (shift.Session is not null)
            {
                var moveShortage = await ExamSetAllocationPlan.CheckDemandAsync(_context, shift.SessionId,
                    shift.Session.ExamDistributionMode, shift.Session.RequiredSetCount,
                    new Dictionary<Guid, int>
                    {
                        [shift.Id] = 1,
                        [sourceShift.Id] = -1
                    },
                    cancellationToken);
                if (moveShortage != null)
                {
                    return Result<ExamTicketResponse>.Failure(moveShortage);
                }
            }

            var movePlan = await ExamSetAllocationPlan.LoadAsync(
                _context,
                shift.SessionId,
                cancellationToken,
                excludeTicketId: existingOtherTicket.Id);
            if (!movePlan.IsValid)
            {
                return Result<ExamTicketResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);
            }

            var reservedForMove = movePlan.Reserve(shift.Id, 1, preferredSet: existingOtherTicket.SessionSetId).SingleOrDefault();
            if (reservedForMove is null && requirePaperForTarget)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"UNPROCESSABLE: {OfficialExamErrors.NoAvailableExamSet} Vui lòng yêu cầu Trưởng Bộ môn bàn giao thêm bộ đề cho đợt thi.");
            }

            var oldValues = JsonSerializer.Serialize(new
            {
                existingOtherTicket.ShiftId,
                RoomLab = sourceShift.RoomLab,
                existingOtherTicket.SeatNumber,
                existingOtherTicket.SessionSetId,
                existingOtherTicket.ExamCode
            });

            existingOtherTicket.ShiftId = shift.Id;
            existingOtherTicket.SeatNumber = request.SeatNumber;
            if (!string.IsNullOrWhiteSpace(ipAddress))
            {
                existingOtherTicket.IpAddress = ipAddress;
            }
            existingOtherTicket.SessionSetId = reservedForMove?.Id;

            (StudentExamTicket Ticket, string Prefix)[]? moveCodeAllocations = null;
            if (reservedForMove is null)
            {
                existingOtherTicket.ClearExamCodeForUnassignedPaper();
            }
            else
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
                    moveCodeAllocations = [(existingOtherTicket, prefix)];
                    await ExamTicketCodeAllocator.AllocateCodesAsync(_context, moveCodeAllocations, cancellationToken);
                }
            }

            var normalizedReason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
            string SerializeMoveNewValues() => JsonSerializer.Serialize(new
            {
                existingOtherTicket.ShiftId,
                RoomLab = shift.RoomLab,
                existingOtherTicket.SeatNumber,
                existingOtherTicket.SessionSetId,
                existingOtherTicket.ExamCode,
                Reason = normalizedReason
            });

            var moveAudit = new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = request.ActorUserId,
                Action = "OFFICIAL_EXAM_TICKET_UPDATED",
                EntityName = "student_exam_tickets",
                EntityId = existingOtherTicket.Id,
                OldValues = oldValues,
                NewValues = SerializeMoveNewValues(),
                CreatedAt = nowUtc
            };
            _context.AuditLogs.Add(moveAudit);

            try
            {
                if (moveCodeAllocations is null)
                    await _context.SaveChangesAsync(cancellationToken);
                else
                    await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(
                        _context,
                        moveCodeAllocations,
                        cancellationToken,
                        onCodesReallocated: () => moveAudit.NewValues = SerializeMoveNewValues());
            }
            catch (DbUpdateException ex) when (IsUniqueViolation(ex))
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Thí sinh hoặc số ghế vừa được cập nhật đồng thời. Vui lòng tải lại danh sách và thử lại.");
            }

            return Result<ExamTicketResponse>.Success(
                ToResponse(
                    existingOtherTicket,
                    reservedForMove?.ExamSetId,
                    reservedForMove?.ExamSet?.SetCode,
                    shift.CheckInPhotoPolicy));
        }

        var studentScheduleConflict = await OfficialExamSchedulingHelper.FindStudentScheduleConflictAsync(
            _context,
            student.Id,
            shift.SessionId,
            shift.StartTime,
            shift.EndTime,
            excludeTicketId: null,
            cancellationToken);
        if (studentScheduleConflict is not null)
        {
            return Result<ExamTicketResponse>.Failure(studentScheduleConflict);
        }

        if (shift.Session is not null)
        {
            var shortage = await ExamSetAllocationPlan.CheckDemandAsync(_context, shift.SessionId,
                shift.Session.ExamDistributionMode, shift.Session.RequiredSetCount,
                new Dictionary<Guid, int> { [shift.Id] = 1 }, cancellationToken);
            if (shortage != null) return Result<ExamTicketResponse>.Failure(shortage);
        }
        var (resolvedSessionSet, distributionError) = await TryResolveHandedOverSessionSetWithValidationAsync(_context, shift, cancellationToken);
        if (distributionError is not null)
        {
            return Result<ExamTicketResponse>.Failure(distributionError);
        }

        if (resolvedSessionSet is null && requirePaperForTarget)
        {
            return Result<ExamTicketResponse>.Failure(
                $"UNPROCESSABLE: {OfficialExamErrors.NoAvailableExamSet} Vui lòng yêu cầu Trưởng Bộ môn bàn giao thêm bộ đề cho đợt thi.");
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
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Thí sinh hoặc số ghế vừa được cập nhật đồng thời. Vui lòng tải lại danh sách và thử lại.");
        }

        return Result<ExamTicketResponse>.Success(
            ToResponse(ticket, resolvedSessionSet?.ExamSetId, resolvedSessionSet?.ExamSet?.SetCode));
    }

    private static bool IsUniqueViolation(DbUpdateException exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is System.Data.Common.DbException dbEx
                && string.Equals(dbEx.SqlState, "23505", StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    internal static async Task<OfficialExamSessionSet?> TryResolveHandedOverSessionSetAsync(
        IApplicationDbContext context,
        RealExamSessionShift? shift,
        CancellationToken cancellationToken)
    {
        var (set, _) = await TryResolveHandedOverSessionSetWithValidationAsync(context, shift, cancellationToken);
        return set;
    }

    internal static async Task<(OfficialExamSessionSet? Set, string? Error)> TryResolveHandedOverSessionSetWithValidationAsync(
        IApplicationDbContext context,
        RealExamSessionShift? shift,
        CancellationToken cancellationToken)
    {
        if (shift is null)
        {
            return (null, null);
        }

        var plan = await ExamSetAllocationPlan.LoadAsync(context, shift.SessionId, cancellationToken);
        if (!plan.IsValid)
        {
            return (null, ExamSetAllocationPlan.InvalidDistribution);
        }

        return (plan.Reserve(shift.Id, 1).SingleOrDefault(), null);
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
            DirectCheckInVerificationConfirmedAtUtc: ticket.DirectCheckInVerificationConfirmedAt,
            StorageNamespace: TicketConfiguration.StorageNamespace(ticket));
    }
}
