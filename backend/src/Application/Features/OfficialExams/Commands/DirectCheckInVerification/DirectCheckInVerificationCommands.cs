using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;

public sealed record RequestDirectCheckInVerificationCommand(Guid ActorUserId, Guid TicketId, string Reason)
    : IRequest<Result<DirectCheckInVerificationResponse>>;

public sealed class RequestDirectCheckInVerificationCommandHandler(IApplicationDbContext context)
    : IRequestHandler<RequestDirectCheckInVerificationCommand, Result<DirectCheckInVerificationResponse>>
{
    public async Task<Result<DirectCheckInVerificationResponse>> Handle(
        RequestDirectCheckInVerificationCommand request,
        CancellationToken cancellationToken)
    {
        var reason = request.Reason?.Trim() ?? string.Empty;
        if (reason.Length is < 3 or > 500)
            return Result<DirectCheckInVerificationResponse>.Failure("VALIDATION: Lý do không có ảnh phải từ 3 đến 500 ký tự.");

        var shiftId = await context.StudentExamTickets.AsNoTracking()
            .Where(ticket => ticket.Id == request.TicketId)
            .Select(ticket => (Guid?)ticket.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);
        if (!shiftId.HasValue)
            return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.TicketNotFound);

        return await context.ExecuteShiftMutationAsync(shiftId.Value, true, async ct =>
        {
            var ticket = await context.StudentExamTickets.Include(item => item.Shift)
                .FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
            if (ticket is null) return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.TicketNotFound);
            if (ticket.StudentId != request.ActorUserId) return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.Forbidden);
            var nowUtc = DateTime.UtcNow;
            var canRequestBeforeStart = string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                || (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase)
                    && !ticket.ExamStartedAt.HasValue);
            if (!canRequestBeforeStart || ticket.IsLocked || ticket.SubmittedAt.HasValue)
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Chỉ được yêu cầu đối chiếu trước khi bắt đầu bài thi.");
            if (ticket.Shift is null
                || !ticket.Shift.IsExamPublished
                || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)
                || (ticket.Shift.EndTime != default && OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime) <= nowUtc))
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Ca thi chưa mở phát đề, đã kết thúc hoặc đã bị hủy.");
            if (!string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.RequiredWithProctorFallback, StringComparison.Ordinal))
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Ca thi này không cho phép đối chiếu trực tiếp thay ảnh.");
            if (!string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey))
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Vé thi đã có ảnh điểm danh.");

            if (ticket.DirectCheckInVerificationStatus is DirectCheckInVerificationStatus.Pending or DirectCheckInVerificationStatus.Confirmed)
                return Result<DirectCheckInVerificationResponse>.Success(ToResponse(ticket));

            ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.Pending;
            ticket.DirectCheckInVerificationRequestedAt = nowUtc;
            ticket.DirectCheckInVerificationReason = reason;
            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "DIRECT_CHECK_IN_VERIFICATION_REQUESTED",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                NewValues = JsonSerializer.Serialize(new { ticketId = ticket.Id, shiftId = ticket.ShiftId, reason }),
                CreatedAt = nowUtc
            });
            await context.SaveChangesAsync(ct);
            return Result<DirectCheckInVerificationResponse>.Success(ToResponse(ticket));
        }, cancellationToken);
    }

    internal static DirectCheckInVerificationResponse ToResponse(StudentExamTicket ticket) => new(
        ticket.Id,
        ticket.ShiftId,
        ticket.DirectCheckInVerificationStatus,
        ticket.DirectCheckInVerificationReason ?? string.Empty,
        ticket.DirectCheckInVerificationRequestedAt ?? ticket.CheckedInAt,
        ticket.DirectCheckInVerificationConfirmedBy,
        ticket.DirectCheckInVerificationConfirmedAt,
        ticket.DirectCheckInVerificationNote);
}

public sealed record ConfirmDirectCheckInVerificationCommand(Guid ActorUserId, Guid TicketId, string? Note)
    : IRequest<Result<DirectCheckInVerificationResponse>>;

public sealed class ConfirmDirectCheckInVerificationCommandHandler(IApplicationDbContext context)
    : IRequestHandler<ConfirmDirectCheckInVerificationCommand, Result<DirectCheckInVerificationResponse>>
{
    public async Task<Result<DirectCheckInVerificationResponse>> Handle(
        ConfirmDirectCheckInVerificationCommand request,
        CancellationToken cancellationToken)
    {
        var note = request.Note?.Trim();
        if (note?.Length > 500)
            return Result<DirectCheckInVerificationResponse>.Failure("VALIDATION: Ghi chú không được vượt quá 500 ký tự.");

        var shiftId = await context.StudentExamTickets.AsNoTracking()
            .Where(ticket => ticket.Id == request.TicketId)
            .Select(ticket => (Guid?)ticket.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);
        if (!shiftId.HasValue)
            return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.TicketNotFound);

        return await context.ExecuteShiftMutationAsync(shiftId.Value, true, async ct =>
        {
            var ticket = await context.StudentExamTickets.Include(item => item.Shift)
                .FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
            if (ticket is null) return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.TicketNotFound);

            var actorIsAssignedProctor = await context.Users.AsNoTracking().AnyAsync(user =>
                user.Id == request.ActorUserId && user.IsActive
                && (user.Role == UserRole.Proctor || user.Role == UserRole.Lecturer)
                && ticket.Shift.ProctorUserId == user.Id, ct);
            if (!actorIsAssignedProctor)
                return Result<DirectCheckInVerificationResponse>.Failure(OfficialExamErrors.Forbidden);

            var nowUtc = DateTime.UtcNow;
            if (ticket.Shift is null
                || !ticket.Shift.IsExamPublished
                || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status)
                || (ticket.Shift.EndTime != default && OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime) <= nowUtc))
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Ca thi chưa xuất bản, đã kết thúc hoặc đã bị hủy, không thể xác nhận đối chiếu trực tiếp.");

            if (ticket.IsLocked
                || ticket.GradesPublishedAt.HasValue
                || string.Equals(ticket.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase))
                return Result<DirectCheckInVerificationResponse>.Failure("LOCKED: Vé thi đã được công bố điểm hoặc khóa một chiều, không thể xác nhận đối chiếu trực tiếp.");

            var isEligibleTicketForConfirm = !ticket.SubmittedAt.HasValue
                && (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase));
            if (!isEligibleTicketForConfirm)
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Vé thi đã nộp bài hoặc không còn ở trạng thái hợp lệ để xác nhận đối chiếu trực tiếp.");

            if (!string.Equals(ticket.DirectCheckInVerificationStatus, DirectCheckInVerificationStatus.Pending, StringComparison.Ordinal))
            {
                if (ticket.DirectCheckInVerificationStatus == DirectCheckInVerificationStatus.Confirmed
                    && ticket.DirectCheckInVerificationConfirmedBy == request.ActorUserId)
                    return Result<DirectCheckInVerificationResponse>.Success(RequestDirectCheckInVerificationCommandHandler.ToResponse(ticket));
                return Result<DirectCheckInVerificationResponse>.Failure("CONFLICT: Vé thi không có yêu cầu đối chiếu trực tiếp đang chờ.");
            }

            ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.Confirmed;
            ticket.DirectCheckInVerificationConfirmedBy = request.ActorUserId;
            ticket.DirectCheckInVerificationConfirmedAt = nowUtc;
            ticket.DirectCheckInVerificationNote = string.IsNullOrWhiteSpace(note) ? null : note;
            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "DIRECT_CHECK_IN_VERIFICATION_CONFIRMED",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                NewValues = JsonSerializer.Serialize(new
                {
                    ticketId = ticket.Id,
                    shiftId = ticket.ShiftId,
                    reason = ticket.DirectCheckInVerificationReason,
                    confirmedBy = request.ActorUserId,
                    confirmedAtUtc = nowUtc,
                    note = ticket.DirectCheckInVerificationNote
                }),
                CreatedAt = nowUtc
            });
            await context.SaveChangesAsync(ct);
            return Result<DirectCheckInVerificationResponse>.Success(RequestDirectCheckInVerificationCommandHandler.ToResponse(ticket));
        }, cancellationToken);
    }
}
