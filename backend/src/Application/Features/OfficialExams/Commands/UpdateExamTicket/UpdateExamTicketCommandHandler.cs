using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;

public sealed class UpdateExamTicketCommandHandler : IRequestHandler<UpdateExamTicketCommand, Result<ExamTicketResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _clock;

    public UpdateExamTicketCommandHandler(
        IApplicationDbContext context,
        TimeProvider? clock = null)
    {
        _context = context;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<ExamTicketResponse>> Handle(
        UpdateExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                _context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result<ExamTicketResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (request.TargetShiftId.HasValue && request.TargetShiftId.Value == Guid.Empty)
        {
            return Result<ExamTicketResponse>.Failure("VALIDATION: Mã phòng thi đích không hợp lệ.");
        }

        if (!request.TargetShiftId.HasValue && !request.SeatNumber.HasValue)
        {
            return Result<ExamTicketResponse>.Failure(
                "VALIDATION: Vui lòng nhập số ghế mới hoặc chọn phòng đích cần chuyển.");
        }

        if (request.SeatNumber.HasValue && request.SeatNumber.Value < OfficialExamRules.MinSeat)
        {
            return Result<ExamTicketResponse>.Failure(
                $"VALIDATION: Số ghế phải lớn hơn hoặc bằng {OfficialExamRules.MinSeat}.");
        }

        var sessionId = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.Shift.SessionId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!sessionId.HasValue || sessionId.Value == Guid.Empty)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        try
        {
            return await _context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                ct => HandleSessionLockedAsync(request, sessionId.Value, ct),
                cancellationToken);
        }
        catch (DbUpdateException)
        {
            if (_context is DbContext dbContext)
            {
                dbContext.ChangeTracker.Clear();
            }

            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Vị trí ghế hoặc phòng thi vừa được cập nhật đồng thời. Vui lòng tải lại danh sách và thử lại.");
        }
    }

    private async Task<Result<ExamTicketResponse>> HandleSessionLockedAsync(
        UpdateExamTicketCommand request,
        Guid lockedSessionId,
        CancellationToken cancellationToken)
    {
        var currentShiftId = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!currentShiftId.HasValue || currentShiftId.Value == Guid.Empty)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var targetShiftId = request.TargetShiftId ?? currentShiftId.Value;
        var isRoomChange = targetShiftId != currentShiftId.Value;

        if (isRoomChange)
        {
            var targetSessionId = await _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == targetShiftId)
                .Select(s => (Guid?)s.SessionId)
                .FirstOrDefaultAsync(cancellationToken);

            if (!targetSessionId.HasValue)
            {
                return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
            }

            if (targetSessionId.Value != lockedSessionId)
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Chỉ được chuyển thí sinh giữa các phòng trong cùng đợt thi.");
            }
        }

        // Khóa thêm hàng ca thi + toàn bộ vé thi trong phòng nguồn/đích theo thứ tự Guid tăng dần
        // (tái sử dụng transaction đang mở của ExecuteOfficialSessionAllocationAsync) để đồng bộ hoàn toàn
        // với PublishExamShift, UpdateExamShift, DistributeShiftTickets, DeleteExamTicket và CheckInExamTicket.
        if (!isRoomChange)
        {
            return await _context.ExecuteShiftMutationAsync(
                currentShiftId.Value,
                isOfficial: true,
                ct => HandleFullyLockedAsync(request, lockedSessionId, targetShiftId, ct),
                cancellationToken);
        }

        var firstShiftId = currentShiftId.Value.CompareTo(targetShiftId) <= 0 ? currentShiftId.Value : targetShiftId;
        var secondShiftId = firstShiftId == currentShiftId.Value ? targetShiftId : currentShiftId.Value;

        return await _context.ExecuteShiftMutationAsync(
            firstShiftId,
            isOfficial: true,
            ct1 => _context.ExecuteShiftMutationAsync(
                secondShiftId,
                isOfficial: true,
                ct2 => HandleFullyLockedAsync(request, lockedSessionId, targetShiftId, ct2),
                ct1),
            cancellationToken);
    }

    private async Task<Result<ExamTicketResponse>> HandleFullyLockedAsync(
        UpdateExamTicketCommand request,
        Guid lockedSessionId,
        Guid targetShiftId,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var ticket = await _context.StudentExamTickets
            .Include(t => t.LecturerAudit)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticket.IsLocked
            || ticket.GradesPublishedAt.HasValue
            || ticket.Status is ExamTicketStatus.Published or ExamTicketStatus.Locked)
        {
            return Result<ExamTicketResponse>.Failure("LOCKED: Vé thi đã bị khóa hoặc đã công bố điểm, không thể chỉnh sửa.");
        }

        var sourceShift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, cancellationToken);
        if (sourceShift is null)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        if (sourceShift.SessionId != lockedSessionId)
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Vé thi vừa thay đổi đợt thi đồng thời. Vui lòng tải lại và thử lại.");
        }

        var session = await _context.OfficialExamSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == sourceShift.SessionId, cancellationToken);
        if (session is null)
        {
            return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy, không thể đổi ghế hoặc chuyển phòng.");
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            _context,
            session.SemesterId,
            session.CourseId,
            cancellationToken,
            _clock);
        if (semesterOpenError is not null)
        {
            return Result<ExamTicketResponse>.Failure(semesterOpenError);
        }

        var isRoomChange = targetShiftId != sourceShift.Id;

        if (!isRoomChange
            && (sourceShift.IsExamPublished
                || sourceShift.PublishedAt.HasValue
                || !string.Equals(sourceShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                || OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.EndTime) <= nowUtc))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Phòng thi hiện tại đã mở đề, đã quá giờ kết thúc hoặc không còn ở trạng thái chưa mở ca, không thể đổi ghế.");
        }

        if (isRoomChange
            && (!ExamShiftWindow.IsOpenStatus(sourceShift.Status)
                || OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.EndTime) <= nowUtc))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Phòng thi hiện tại đã kết thúc, đã hủy hoặc đã quá giờ thi, không thể chuyển thí sinh sang phòng khác.");
        }

        if (await _context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(s => s.TicketId == ticket.Id, cancellationToken))
        {
            return Result<ExamTicketResponse>.Failure("CONFLICT: Vé thi đã có dữ liệu bài nộp câu hỏi, không thể chỉnh sửa.");
        }

        if (await _context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(l => l.TicketId == ticket.Id, cancellationToken))
        {
            return Result<ExamTicketResponse>.Failure("CONFLICT: Vé thi đã có nhật ký giám sát an ninh, không thể chỉnh sửa.");
        }

        var singleTicketQuery = _context.StudentExamTickets.Where(t => t.Id == ticket.Id);
        if (await ShiftMutationGuard.HasProtectedTicketActivityAsync(_context, singleTicketQuery, cancellationToken))
        {
            return Result<ExamTicketResponse>.Failure(
                "CONFLICT: Vé thi đã được điểm danh, gắn thiết bị, có ảnh xác minh, yêu cầu thoát khẩn cấp, đơn phúc khảo, nộp bài hoặc hậu kiểm, không thể chỉnh sửa.");
        }

        RealExamSessionShift targetShift;
        if (isRoomChange)
        {
            var loadedTarget = await _context.RealExamSessionShifts
                .AsNoTracking()
                .Include(s => s.Session)
                .FirstOrDefaultAsync(s => s.Id == targetShiftId, cancellationToken);

            if (loadedTarget is null)
            {
                return Result<ExamTicketResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
            }

            if (loadedTarget.SessionId != sourceShift.SessionId)
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Chỉ được chuyển thí sinh giữa các phòng trong cùng đợt thi.");
            }

            if (!ExamShiftWindow.IsOpenStatus(loadedTarget.Status)
                || OfficialExamSchedulingHelper.NormalizeUtc(loadedTarget.EndTime) <= nowUtc)
            {
                return Result<ExamTicketResponse>.Failure(
                    "CONFLICT: Phòng thi đích đã kết thúc, đã hủy hoặc đã quá giờ thi, không thể chuyển thí sinh sang.");
            }

            var targetHasDuplicateStudent = await _context.StudentExamTickets
                .AsNoTracking()
                .AnyAsync(t => t.ShiftId == loadedTarget.Id && t.StudentId == ticket.StudentId && t.Id != ticket.Id, cancellationToken);
            if (targetHasDuplicateStudent)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"CONFLICT: Sinh viên đã có vé thi tại phòng {loadedTarget.RoomLab}.");
            }

            var demandError = await ExamSetAllocationPlan.CheckDemandAsync(
                _context,
                sourceShift.SessionId,
                session.ExamDistributionMode,
                session.RequiredSetCount,
                new System.Collections.Generic.Dictionary<Guid, int>
                {
                    [loadedTarget.Id] = 1,
                    [sourceShift.Id] = -1
                },
                cancellationToken);
            if (demandError is not null)
            {
                return Result<ExamTicketResponse>.Failure(demandError);
            }

            targetShift = loadedTarget;
        }
        else
        {
            targetShift = sourceShift;
        }

        var occupiedSeatsInTarget = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == targetShift.Id && t.Id != ticket.Id)
            .Select(t => t.SeatNumber)
            .ToListAsync(cancellationToken);

        if (isRoomChange && occupiedSeatsInTarget.Count >= targetShift.MaxSeats)
        {
            return Result<ExamTicketResponse>.Failure(
                $"CONFLICT: Phòng {targetShift.RoomLab} đã đủ sức chứa tối đa ({targetShift.MaxSeats} ghế).");
        }

        int resolvedSeatNumber;
        if (request.SeatNumber.HasValue)
        {
            resolvedSeatNumber = request.SeatNumber.Value;
            if (resolvedSeatNumber < OfficialExamRules.MinSeat || resolvedSeatNumber > targetShift.MaxSeats)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"VALIDATION: Số ghế phải nằm trong khoảng {OfficialExamRules.MinSeat} đến {targetShift.MaxSeats} của phòng {targetShift.RoomLab}.");
            }

            if (occupiedSeatsInTarget.Contains(resolvedSeatNumber))
            {
                return Result<ExamTicketResponse>.Failure(
                    $"CONFLICT: Số ghế #{resolvedSeatNumber} tại phòng {targetShift.RoomLab} đã có thí sinh khác.");
            }
        }
        else if (isRoomChange)
        {
            var occupiedSet = occupiedSeatsInTarget.ToHashSet();
            resolvedSeatNumber = 0;
            for (var candidateSeat = OfficialExamRules.MinSeat; candidateSeat <= targetShift.MaxSeats; candidateSeat++)
            {
                if (!occupiedSet.Contains(candidateSeat))
                {
                    resolvedSeatNumber = candidateSeat;
                    break;
                }
            }

            if (resolvedSeatNumber == 0)
            {
                return Result<ExamTicketResponse>.Failure(
                    $"CONFLICT: Phòng {targetShift.RoomLab} không còn ghế trống.");
            }
        }
        else
        {
            return Result<ExamTicketResponse>.Failure(
                "VALIDATION: Vui lòng nhập số ghế mới hoặc chọn phòng đích cần chuyển.");
        }

        if (!isRoomChange && resolvedSeatNumber == ticket.SeatNumber)
        {
            return Result<ExamTicketResponse>.Success(
                AssignExamTicketCommandHandler.ToResponse(
                    ticket,
                    checkInPhotoPolicy: sourceShift.CheckInPhotoPolicy));
        }

        var oldValues = JsonSerializer.Serialize(new
        {
            ticket.ShiftId,
            RoomLab = sourceShift.RoomLab,
            ticket.SeatNumber,
            ticket.SessionSetId,
            ticket.ExamCode
        });

        Guid? resolvedSessionSetId = ticket.SessionSetId;
        Guid? resolvedExamSetId = null;
        string? resolvedExamSetCode = null;
        if (resolvedSessionSetId.HasValue)
        {
            var currentSetMeta = await _context.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => ss.Id == resolvedSessionSetId.Value)
                .Select(ss => new { ss.ExamSetId, SetCode = ss.ExamSet != null ? ss.ExamSet.SetCode : null })
                .FirstOrDefaultAsync(cancellationToken);
            resolvedExamSetId = currentSetMeta?.ExamSetId;
            resolvedExamSetCode = currentSetMeta?.SetCode;
        }

        if (isRoomChange)
        {
            var bothUnpublishedDrafts = !sourceShift.IsExamPublished
                && !sourceShift.PublishedAt.HasValue
                && string.Equals(sourceShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                && !targetShift.IsExamPublished
                && !targetShift.PublishedAt.HasValue
                && string.Equals(targetShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase);

            if (bothUnpublishedDrafts)
            {
                if (ticket.SessionSetId.HasValue)
                {
                    var hasPaperConflict = await HasDraftPaperConflictInTargetAsync(
                        session,
                        sourceShift,
                        targetShift,
                        ticket,
                        cancellationToken);
                    if (hasPaperConflict)
                    {
                        resolvedSessionSetId = null;
                        resolvedExamSetId = null;
                        resolvedExamSetCode = null;
                    }
                }
            }
            else
            {
                var canKeepExisting = ticket.SessionSetId.HasValue
                    && !await HasDraftPaperConflictInTargetAsync(
                        session,
                        sourceShift,
                        targetShift,
                        ticket,
                        cancellationToken);

                if (!canKeepExisting)
                {
                    var plan = await ExamSetAllocationPlan.LoadAsync(
                        _context,
                        session.Id,
                        cancellationToken,
                        excludeTicketId: ticket.Id);
                    if (!plan.IsValid)
                    {
                        return Result<ExamTicketResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);
                    }

                    var reserved = plan.Reserve(targetShift.Id, 1);
                    if (reserved.Count > 0)
                    {
                        resolvedSessionSetId = reserved[0].Id;
                        resolvedExamSetId = reserved[0].ExamSetId;
                        resolvedExamSetCode = reserved[0].ExamSet?.SetCode;
                    }
                    else if (targetShift.IsExamPublished
                        || string.Equals(targetShift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<ExamTicketResponse>.Failure(
                            $"UNPROCESSABLE: {OfficialExamErrors.NoAvailableExamSet}");
                    }
                    else
                    {
                        resolvedSessionSetId = null;
                        resolvedExamSetId = null;
                        resolvedExamSetCode = null;
                    }
                }
            }
        }

        ticket.ShiftId = targetShift.Id;
        ticket.SeatNumber = resolvedSeatNumber;
        ticket.SessionSetId = resolvedSessionSetId;

        (StudentExamTicket Ticket, string Prefix)[]? codeAllocations = null;
        if (isRoomChange && !resolvedSessionSetId.HasValue)
        {
            ticket.ClearExamCodeForUnassignedPaper();
        }
        else if (isRoomChange)
        {
            var codeComponents = await _context.OfficialExamSessions.AsNoTracking()
                .Where(item => item.Id == session.Id)
                .Select(item => new
                {
                    CourseCode = item.Course.Code,
                    SemesterCode = item.Semester != null
                        ? item.Semester.Code
                        : (item.Course.Semester != null ? item.Course.Semester.Code : null),
                    item.ExamAttemptType
                })
                .SingleOrDefaultAsync(cancellationToken);
            if (codeComponents is not null
                && ExamTicketCodeAllocator.TryBuildPrefix(
                    codeComponents.CourseCode, codeComponents.SemesterCode, targetShift.ShiftName, codeComponents.ExamAttemptType, out var prefix))
            {
                codeAllocations = [(ticket, prefix)];
                await ExamTicketCodeAllocator.AllocateCodesAsync(_context, codeAllocations, cancellationToken);
            }
        }

        var normalizedReason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        string SerializeNewValues() => JsonSerializer.Serialize(new
        {
            ticket.ShiftId,
            RoomLab = targetShift.RoomLab,
            ticket.SeatNumber,
            ticket.SessionSetId,
            ticket.ExamCode,
            Reason = normalizedReason
        });

        var auditLog = new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_TICKET_UPDATED",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = oldValues,
            NewValues = SerializeNewValues(),
            CreatedAt = nowUtc
        };
        _context.AuditLogs.Add(auditLog);

        if (codeAllocations is null)
            await _context.SaveChangesAsync(cancellationToken);
        else
            await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(
                _context,
                codeAllocations,
                cancellationToken,
                onCodesReallocated: () => auditLog.NewValues = SerializeNewValues());

        return Result<ExamTicketResponse>.Success(
            AssignExamTicketCommandHandler.ToResponse(
                ticket,
                resolvedExamSetId,
                resolvedExamSetCode,
                targetShift.CheckInPhotoPolicy));
    }

    private async Task<bool> HasDraftPaperConflictInTargetAsync(
        OfficialExamSession session,
        RealExamSessionShift sourceShift,
        RealExamSessionShift targetShift,
        StudentExamTicket movingTicket,
        CancellationToken cancellationToken)
    {
        if (!movingTicket.SessionSetId.HasValue)
        {
            return false;
        }

        var sessionSetMeta = await _context.OfficialExamSessionSets
            .AsNoTracking()
            .Where(item => item.Id == movingTicket.SessionSetId.Value)
            .Select(item => new { item.Id, item.SessionId, item.ExamSetId, item.RevokedAt })
            .FirstOrDefaultAsync(cancellationToken);

        if (sessionSetMeta is null || sessionSetMeta.SessionId != session.Id || sessionSetMeta.RevokedAt.HasValue)
        {
            return true;
        }

        var sourceSlot = (
            Start: OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.OriginalStartTime ?? sourceShift.StartTime),
            End: OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.OriginalEndTime ?? sourceShift.EndTime));
        var targetSlot = (
            Start: OfficialExamSchedulingHelper.NormalizeUtc(targetShift.OriginalStartTime ?? targetShift.StartTime),
            End: OfficialExamSchedulingHelper.NormalizeUtc(targetShift.OriginalEndTime ?? targetShift.EndTime));

        var mode = session.ExamDistributionMode;
        if (sourceSlot != targetSlot && mode != ExamDistributionModes.Legacy)
        {
            return true;
        }

        var otherAssignedTickets = await (
            from otherTicket in _context.StudentExamTickets.AsNoTracking()
            join shift in _context.RealExamSessionShifts.AsNoTracking() on otherTicket.ShiftId equals shift.Id
            join sessionSet in _context.OfficialExamSessionSets.AsNoTracking() on otherTicket.SessionSetId equals sessionSet.Id
            where shift.SessionId == session.Id
                  && otherTicket.Id != movingTicket.Id
                  && otherTicket.SessionSetId != null
            select new
            {
                otherTicket.ShiftId,
                otherTicket.SessionSetId,
                sessionSet.ExamSetId,
                SlotStart = shift.OriginalStartTime ?? shift.StartTime,
                SlotEnd = shift.OriginalEndTime ?? shift.EndTime
            })
            .ToListAsync(cancellationToken);

        if (mode == ExamDistributionModes.Legacy)
        {
            return otherAssignedTickets.Any(other =>
                other.ShiftId == targetShift.Id
                && (other.SessionSetId == sessionSetMeta.Id || other.ExamSetId == sessionSetMeta.ExamSetId));
        }

        foreach (var other in otherAssignedTickets)
        {
            var otherSlot = (
                Start: OfficialExamSchedulingHelper.NormalizeUtc(other.SlotStart),
                End: OfficialExamSchedulingHelper.NormalizeUtc(other.SlotEnd));

            if (otherSlot == targetSlot)
            {
                if (mode == ExamDistributionModes.SharedPerShift && other.ExamSetId != sessionSetMeta.ExamSetId)
                {
                    return true;
                }

                if (mode != ExamDistributionModes.SharedPerShift
                    && other.ShiftId == targetShift.Id
                    && other.ExamSetId == sessionSetMeta.ExamSetId)
                {
                    return true;
                }
            }
            else if (other.ExamSetId == sessionSetMeta.ExamSetId)
            {
                return true;
            }
        }

        return false;
    }
}
