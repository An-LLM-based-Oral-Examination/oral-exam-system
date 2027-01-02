using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Proctor.Commands.RecordProctorViolation;

public sealed class RecordProctorViolationCommandHandler(
    IApplicationDbContext context,
    IAntiCheatNotifier? notifier = null,
    ILogger<RecordProctorViolationCommandHandler>? logger = null,
    TimeProvider? clock = null)
    : IRequestHandler<RecordProctorViolationCommand, Result<ExamAntiCheatLogDto>>
{
    public async Task<Result<ExamAntiCheatLogDto>> Handle(
        RecordProctorViolationCommand request,
        CancellationToken cancellationToken)
    {
        if (!await ProctorAuthorization.CanAccessShiftAsync(context, request.ActorUserId, request.ShiftId, false, cancellationToken))
            return Result<ExamAntiCheatLogDto>.Failure(ProctorAuthorization.Forbidden);

        if (string.IsNullOrWhiteSpace(request.EventType))
        {
            return Result<ExamAntiCheatLogDto>.Failure("VALIDATION: Loại vi phạm (EventType) không được để trống.");
        }

        var normalizedEventType = request.EventType.Trim().ToUpperInvariant();
        if (!AntiCheatEventType.ProctorAllowed.Contains(normalizedEventType, StringComparer.Ordinal))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                $"VALIDATION: Loại vi phạm '{request.EventType}' không hợp lệ. Chỉ chấp nhận: {string.Join(", ", AntiCheatEventType.ProctorAllowed)}.");
        }

        var normalizedSeverity = string.IsNullOrWhiteSpace(request.Severity)
            ? AntiCheatSeverity.Medium
            : request.Severity.Trim().ToLowerInvariant();
        if (!AntiCheatSeverity.All.Contains(normalizedSeverity, StringComparer.Ordinal))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                $"VALIDATION: Mức độ vi phạm '{request.Severity}' không hợp lệ. Chỉ chấp nhận: {string.Join(", ", AntiCheatSeverity.All)}.");
        }

        if (request.RequestSuspension && (string.IsNullOrWhiteSpace(request.Details) || request.Details.Trim().Length < 5))
            return Result<ExamAntiCheatLogDto>.Failure("VALIDATION: Đề nghị đình chỉ cần nội dung biên bản từ 5 ký tự.");

        if (request.Details is not null && request.Details.Length > 2000)
        {
            return Result<ExamAntiCheatLogDto>.Failure("VALIDATION: Chi tiết vi phạm (Details) tối đa 2000 ký tự.");
        }

        var shiftSnapshot = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == request.ShiftId)
            .Select(s => new { s.Id, s.Status, s.IsExamPublished })
            .FirstOrDefaultAsync(cancellationToken);

        if (shiftSnapshot is null)
        {
            return Result<ExamAntiCheatLogDto>.Failure("NOT_FOUND: Không tìm thấy ca thi trong hệ thống.");
        }

        if (string.Equals(shiftSnapshot.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return Result<ExamAntiCheatLogDto>.Failure("CONFLICT: Ca thi đã bị hủy, không thể ghi nhận vi phạm.");
        }

        if (!shiftSnapshot.IsExamPublished)
        {
            return Result<ExamAntiCheatLogDto>.Failure("CONFLICT: Ca thi chưa được xuất bản đề thi, không thể ghi nhận vi phạm.");
        }

        Guid? resolvedTicketId = null;

        if (request.TicketId.HasValue && request.TicketId.Value != Guid.Empty)
        {
            resolvedTicketId = await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => t.Id == request.TicketId.Value && t.ShiftId == request.ShiftId)
                .Select(t => (Guid?)t.Id)
                .FirstOrDefaultAsync(cancellationToken);
        }
        else if (request.StudentId.HasValue && request.StudentId.Value != Guid.Empty)
        {
            resolvedTicketId = await context.StudentExamTickets
                .AsNoTracking()
                .Where(t => t.StudentId == request.StudentId.Value && t.ShiftId == request.ShiftId)
                .Select(t => (Guid?)t.Id)
                .FirstOrDefaultAsync(cancellationToken);
        }

        if (!resolvedTicketId.HasValue)
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "NOT_FOUND: Không tìm thấy vé thi của thí sinh trong ca thi này.");
        }

        var normalizedClientEventId = string.IsNullOrWhiteSpace(request.ClientEventId)
            ? null
            : request.ClientEventId.Trim();

        var (outcome, shouldNotify) = await context.ExecuteTicketDecisionAsync(
            resolvedTicketId.Value,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(t => t.Student)
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.Shift)
                    .FirstOrDefaultAsync(t => t.Id == resolvedTicketId.Value && t.ShiftId == request.ShiftId, ct);

                if (ticket is null)
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "NOT_FOUND: Không tìm thấy vé thi của thí sinh trong ca thi này."), false);
                }

                if (ticket.Shift?.ProctorUserId != request.ActorUserId)
                    return (Result<ExamAntiCheatLogDto>.Failure(ProctorAuthorization.Forbidden), false);

                if (ticket.Shift is not null)
                {
                    if (string.Equals(ticket.Shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                    {
                        return (Result<ExamAntiCheatLogDto>.Failure(
                            "CONFLICT: Ca thi đã bị hủy, không thể ghi nhận vi phạm."), false);
                    }

                    if (!ticket.Shift.IsExamPublished)
                    {
                        return (Result<ExamAntiCheatLogDto>.Failure(
                            "CONFLICT: Ca thi chưa được xuất bản đề thi, không thể ghi nhận vi phạm."), false);
                    }
                }

                if (ticket.IsLocked
                    || ticket.GradesPublishedAt.HasValue
                    || string.Equals(ticket.Status, ExamTicketStatus.Published, StringComparison.OrdinalIgnoreCase))
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "LOCKED: Vé thi đã được công bố điểm hoặc khóa một chiều, không thể ghi nhận thêm vi phạm."), false);
                }

                if (string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase))
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "CONFLICT: Vé thi đã bị khóa, không thể ghi nhận thêm vi phạm."), false);
                }

                if (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "CONFLICT: Thí sinh chưa điểm danh vào phòng thi (SCHEDULED), không thể ghi nhận vi phạm."), false);
                }

                // Idempotency theo (ticket_id, client_event_id) khớp unique index uq_exam_anti_cheat_logs_ticket_client_event
                if (normalizedClientEventId is not null)
                {
                    var existing = await context.ExamAntiCheatLogs
                        .AsNoTracking()
                        .FirstOrDefaultAsync(
                            l => l.TicketId == ticket.Id && l.ClientEventId == normalizedClientEventId,
                            ct);

                    if (existing is not null)
                    {
                        var requested = await DisciplineReview.Requests(context).AnyAsync(a => a.EntityId == existing.Id, ct);
                        if (requested != request.RequestSuspension)
                            return (Result<ExamAntiCheatLogDto>.Failure("CONFLICT: Mã biên bản đã được dùng cho thao tác khác."), false);
                        var existingBlurCount = await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
                            context,
                            ticket.Id,
                            ticket.LastDeviceUnlockedAt,
                            ct);

                        return (Result<ExamAntiCheatLogDto>.Success(ToDto(existing, ticket, existingBlurCount)), false);
                    }
                }

                var isWindowBlur = string.Equals(
                    normalizedEventType,
                    AntiCheatEventType.WindowBlur,
                    StringComparison.Ordinal);

                var previousCount = isWindowBlur
                    ? await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
                        context,
                        ticket.Id,
                        ticket.LastDeviceUnlockedAt,
                        ct)
                    : await context.ExamAntiCheatLogs
                        .CountAsync(l => l.TicketId == ticket.Id && l.EventType == normalizedEventType, ct);

                var violationCount = previousCount + 1;

                var effectiveSeverity = normalizedSeverity;

                if (violationCount >= OfficialExamRules.ProctorSeverityEscalationThreshold)
                {
                    effectiveSeverity = AntiCheatSeverity.Critical;
                }

                var logId = Guid.NewGuid();
                var resolvedClientEventId = normalizedClientEventId ?? logId.ToString("D");
                var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
                var occurredAtUtc = OfficialExamAntiCheatHelper.NormalizePostUnlockOccurredAtUtc(
                    now,
                    ticket.LastDeviceUnlockedAt);

                var log = new ExamAntiCheatLog
                {
                    Id = logId,
                    TicketId = ticket.Id,
                    ShiftId = request.ShiftId,
                    StudentId = ticket.StudentId,
                    EventType = normalizedEventType,
                    Severity = effectiveSeverity,
                    Details = request.Details?.Trim() ?? string.Empty,
                    ClientEventId = resolvedClientEventId,
                    ViolationCount = violationCount,
                    OccurredAt = occurredAtUtc
                };

                if (request.RequestSuspension)
                {
                    if (!await DisciplineReview.EligibleTickets(context, now).AnyAsync(t => t.Id == ticket.Id, ct))
                        return (Result<ExamAntiCheatLogDto>.Failure("CONFLICT: Vé thi không đủ điều kiện đề nghị đình chỉ."), false);

                    DisciplineReview.Record(context, log.Id, request.ActorUserId, DisciplineReview.Requested, null, now);
                }

                context.ExamAntiCheatLogs.Add(log);

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId == Guid.Empty ? null : request.ActorUserId,
                    Action = "PROCTOR_VIOLATION_RECORDED",
                    EntityName = "exam_anti_cheat_logs",
                    EntityId = log.Id,
                    NewValues = $"shiftId={request.ShiftId};ticketId={ticket.Id};eventType={log.EventType};severity={log.Severity};details={log.Details}",
                    CreatedAt = occurredAtUtc
                });

                await context.SaveChangesAsync(ct);

                var blurCount = await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
                    context,
                    ticket.Id,
                    ticket.LastDeviceUnlockedAt,
                    ct);

                return (Result<ExamAntiCheatLogDto>.Success(ToDto(log, ticket, blurCount)), true);
            },
            cancellationToken);

        if (shouldNotify && outcome.IsSuccess && notifier is not null)
        {
            try
            {
                await notifier.NotifyAntiCheatEventAsync(outcome.Value, cancellationToken);
            }
            catch (Exception ex)
            {
                // Thông báo realtime thất bại không làm hỏng lưu vết DB
                logger?.LogWarning(
                    ex,
                    "Không thể phát thông báo realtime vi phạm Giám thị cho ShiftId={ShiftId}, TicketId={TicketId}, EventType={EventType}.",
                    request.ShiftId,
                    resolvedTicketId.Value,
                    normalizedEventType);
            }
        }

        return outcome;
    }

    private static ExamAntiCheatLogDto ToDto(ExamAntiCheatLog log, StudentExamTicket ticket, int blurCount) => new()
    {
        Id = log.Id,
        ClientEventId = log.ClientEventId ?? log.Id.ToString("D"),
        TicketId = log.TicketId,
        ShiftId = log.ShiftId,
        StudentId = log.StudentId,
        StudentCode = ticket.Student?.StudentCode ?? string.Empty,
        StudentName = ticket.Student?.FullName ?? string.Empty,
        EventType = log.EventType,
        Severity = log.Severity,
        Details = log.Details,
        ViolationCount = log.ViolationCount,
        IsLocked = ticket.IsLocked || string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.Ordinal),
        MaxViolations = OfficialExamRules.MaxAllowedWindowBlurs,
        LockThreshold = OfficialExamRules.WindowBlurLockThreshold,
        RemainingStrikes = Math.Max(0, OfficialExamRules.WindowBlurLockThreshold - blurCount),
        OccurredAt = log.OccurredAt
    };
}
