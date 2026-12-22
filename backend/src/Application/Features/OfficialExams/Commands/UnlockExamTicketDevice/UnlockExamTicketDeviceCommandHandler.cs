using System;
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

namespace OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;

public sealed class UnlockExamTicketDeviceCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<UnlockExamTicketDeviceCommand, Result<UnlockExamTicketDeviceResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<UnlockExamTicketDeviceResponse>> Handle(
        UnlockExamTicketDeviceCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<UnlockExamTicketDeviceResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<UnlockExamTicketDeviceResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var trimmedReason = request.Reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length < OfficialExamRules.MinUnlockDeviceReasonLength
            || trimmedReason.Length > OfficialExamRules.MaxUnlockDeviceReasonLength)
        {
            return Result<UnlockExamTicketDeviceResponse>.Failure(
                $"UNPROCESSABLE: Lý do mở khóa thiết bị bắt buộc từ {OfficialExamRules.MinUnlockDeviceReasonLength} đến {OfficialExamRules.MaxUnlockDeviceReasonLength} ký tự.");
        }

        var trimmedReconciliationNote = string.IsNullOrWhiteSpace(request.ReconciliationNote)
            ? null
            : request.ReconciliationNote.Trim();
        if (trimmedReconciliationNote is { Length: > OfficialExamRules.MaxUnlockDeviceReasonLength })
        {
            return Result<UnlockExamTicketDeviceResponse>.Failure(
                $"UNPROCESSABLE: Ghi chú đối soát dữ liệu tối đa {OfficialExamRules.MaxUnlockDeviceReasonLength} ký tự.");
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(t => t.Student)
                    .Include(t => t.Shift)
                    .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
                }

                if (ticket.Shift is null || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        "CONFLICT: Ca thi đã kết thúc hoặc bị hủy, không thể mở khóa thiết bị BYOD.");
                }

                var currentUtc = _clock.GetUtcNow().UtcDateTime;
                if (!ExamShiftWindow.ContainsPreShiftCheckInWindow(ticket.Shift, currentUtc)
                    && !ExamShiftWindow.ContainsWithSubmissionGrace(ticket.Shift, currentUtc, ExamShiftWindow.EndFor(ticket)))
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        "CONFLICT: Ca thi không còn trong khung giờ mở hoặc đã quá 2 phút ân hạn, không thể mở khóa thiết bị BYOD.");
                }

                if (ticket.IsLocked
                    || ticket.GradesPublishedAt.HasValue
                    || ticket.SubmittedAt.HasValue
                    || ticket.Status is ExamTicketStatus.Submitted
                        or ExamTicketStatus.AiGraded
                        or ExamTicketStatus.Audited
                        or ExamTicketStatus.Published)
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        "CONFLICT: Không thể mở khóa thiết bị cho vé thi đã nộp bài, đã khóa niêm phong hoặc đã công bố điểm.");
                }

                if (string.IsNullOrWhiteSpace(ticket.DeviceId))
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        "CONFLICT: Vé thi hiện chưa được gắn với thiết bị BYOD nào.");
                }

                if (ticket.PendingAnswerCount > 0 || await RecoveryGate.BlocksTransfer(context, ticket.Id, ct))
                    return Result<UnlockExamTicketDeviceResponse>.Failure("CONFLICT: Cần đối soát dữ liệu chưa nhận hoặc sự cố trên máy cũ trước khi đổi thiết bị.");
                var previousDeviceId = ticket.DeviceId;
                var previousStatus = ticket.Status;
                var latestAntiCheatOccurredAt = await context.ExamAntiCheatLogs
                    .AsNoTracking()
                    .Where(l => l.TicketId == ticket.Id)
                    .Select(l => (DateTime?)l.OccurredAt)
                    .MaxAsync(ct);
                var nowUtc = OfficialExamAntiCheatHelper.ResolveUnlockTimestampUtc(
                    currentUtc,
                    latestAntiCheatOccurredAt);

                ticket.DeviceId = null;
                ticket.DeviceLockedAt = null;
                ticket.DeviceSessionTokenHash = null;
                ticket.DeviceUnlockCount += 1;
                ticket.LastDeviceUnlockedBy = request.ActorUserId;
                ticket.LastDeviceUnlockedAt = nowUtc;
                if (string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase))
                {
                    ticket.Status = ExamTicketStatus.InProgress;
                    if (string.Equals(ticket.ResumeState, "BLOCKED", StringComparison.Ordinal))
                    {
                        ticket.ResumeState = "HOLD";
                    }
                }

                var openChallenges = await context.KioskEmergencyExitChallenges
                    .Where(c => c.TicketId == ticket.Id && c.ConsumedAt == null && c.RevokedAt == null)
                    .ToListAsync(ct);
                foreach (var challenge in openChallenges)
                {
                    challenge.RevokedAt = nowUtc;
                }

                var studentCode = ticket.Student?.StudentCode ?? string.Empty;

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId,
                    Action = "OFFICIAL_TICKET_DEVICE_UNLOCKED",
                    EntityName = "student_exam_tickets",
                    EntityId = ticket.Id,
                    OldValues = JsonSerializer.Serialize(new { deviceId = previousDeviceId, status = previousStatus }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        ticketId = ticket.Id,
                        shiftId = ticket.ShiftId,
                        studentCode,
                        seatNumber = ticket.SeatNumber,
                        previousDeviceId,
                        previousStatus,
                        newStatus = ticket.Status,
                        deviceUnlockCount = ticket.DeviceUnlockCount,
                        reason = trimmedReason,
                        reconciliationConfirmed = request.ReconciliationConfirmed,
                        reconciliationNote = trimmedReconciliationNote
                    }),
                    CreatedAt = nowUtc
                });

                await context.SaveChangesAsync(ct);

                return Result<UnlockExamTicketDeviceResponse>.Success(new UnlockExamTicketDeviceResponse(
                    ticket.Id,
                    ticket.ShiftId,
                    studentCode,
                    ticket.SeatNumber,
                    previousDeviceId,
                    ticket.DeviceUnlockCount,
                    request.ActorUserId,
                    nowUtc,
                    trimmedReason));
            },
            cancellationToken);
    }
}
