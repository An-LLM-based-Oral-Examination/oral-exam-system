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
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;

public sealed class LogAntiCheatEventCommandHandler(
    IApplicationDbContext context,
    IAntiCheatNotifier? notifier = null,
    ILogger<LogAntiCheatEventCommandHandler>? logger = null)
    : IRequestHandler<LogAntiCheatEventCommand, Result<ExamAntiCheatLogDto>>
{
    public async Task<Result<ExamAntiCheatLogDto>> Handle(LogAntiCheatEventCommand request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người gửi sự kiện an ninh phòng thi.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.Student or UserRole.Proctor or UserRole.Lecturer or UserRole.DepartmentHead or UserRole.ExaminationOfficer))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "FORBIDDEN: Bạn không có quyền ghi nhận sự kiện an ninh phòng thi.");
        }

        if (actor.Role == UserRole.Student && request.StudentId != actor.Id)
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "FORBIDDEN: Sinh viên chỉ được gửi sự kiện an ninh cho chính vé thi của mình.");
        }

        var normalizedEventType = request.EventType?.Trim() ?? string.Empty;
        if (!AntiCheatEventType.All.Contains(normalizedEventType, StringComparer.Ordinal))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                $"BAD_REQUEST: EventType không hợp lệ. Cho phép: {string.Join(", ", AntiCheatEventType.All)}");
        }

        if (string.Equals(normalizedEventType, AntiCheatEventType.WindowBlur, StringComparison.Ordinal)
            && !string.Equals(actor.Role, UserRole.Student, StringComparison.Ordinal))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "FORBIDDEN: Sự kiện WINDOW_BLUR chỉ được ghi nhận tự động từ ứng dụng Kiosk của thí sinh; giám thị và cán bộ không được ghi sự kiện này để tránh sai lệch bộ đếm khóa tự động.");
        }

        var normalizedSeverity = string.IsNullOrWhiteSpace(request.Severity)
            ? string.Empty
            : request.Severity.Trim();
        if (!AntiCheatSeverity.All.Contains(normalizedSeverity, StringComparer.Ordinal))
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                $"BAD_REQUEST: Severity không hợp lệ. Cho phép: {string.Join(", ", AntiCheatSeverity.All)}");
        }

        if (request.Details is not null && request.Details.Length > 2000)
        {
            return Result<ExamAntiCheatLogDto>.Failure(
                "VALIDATION: Chi tiết sự kiện an ninh (Details) không được vượt quá 2000 ký tự.");
        }

        var normalizedClientEventId = string.IsNullOrWhiteSpace(request.ClientEventId)
            ? null
            : request.ClientEventId.Trim();

        var (outcome, shouldNotify) = await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var isCameraUnavailableAtCheckIn = string.Equals(
                    normalizedEventType,
                    AntiCheatEventType.CameraUnavailableAtCheckIn,
                    StringComparison.Ordinal);

                var ticket = await context.StudentExamTickets
                    .Include(t => t.Student)
                    .FirstOrDefaultAsync(
                        t => t.Id == request.TicketId
                            && t.StudentId == request.StudentId
                            && ((isCameraUnavailableAtCheckIn && request.ShiftId == Guid.Empty) || t.ShiftId == request.ShiftId),
                        ct);

                if (ticket is null)
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "NOT_FOUND: Vé thi không hợp lệ hoặc thông tin thí sinh không khớp ca thi."), false);
                }

                var shift = await context.RealExamSessionShifts
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, ct);

                var isAuthorized = actor.Role switch
                {
                    UserRole.Student => ticket.StudentId == actor.Id,
                    UserRole.ExaminationOfficer => true,
                    UserRole.Proctor => shift is not null && shift.ProctorUserId == actor.Id,
                    UserRole.Lecturer => shift is not null && shift.ProctorUserId == actor.Id,
                    UserRole.DepartmentHead => shift is not null
                        && await OfficialExamAuthorization.OwnsShiftCourseAsync(context, shift, actor.Id, ct),
                    _ => false
                };

                if (!isAuthorized)
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "FORBIDDEN: Bạn không có quyền ghi nhận sự kiện an ninh cho vé thi hoặc ca thi này."), false);
                }

                if (shift is not null
                    && string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "CONFLICT: Ca thi đã bị hủy, không thể ghi thêm sự kiện giám sát."), false);
                }

                if (ticket.IsLocked
                    || ticket.GradesPublishedAt.HasValue
                    || ticket.Status is ExamTicketStatus.Submitted
                        or ExamTicketStatus.AiGraded
                        or ExamTicketStatus.Audited
                        or ExamTicketStatus.Published)
                {
                    return (Result<ExamAntiCheatLogDto>.Failure(
                        "CONFLICT: Vé thi đã kết thúc hoặc đã khóa, không thể ghi thêm sự kiện giám sát."), false);
                }

                if (actor.Role == UserRole.Student)
                {
                    var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                        ticket,
                        request.DeviceId,
                        request.KioskSessionToken,
                        requireSessionToken: !string.IsNullOrWhiteSpace(ticket.DeviceSessionTokenHash),
                        requireBoundDevice: !isCameraUnavailableAtCheckIn,
                        allowUnlockedPendingRebind: isCameraUnavailableAtCheckIn);
                    if (deviceError is not null)
                    {
                        return (Result<ExamAntiCheatLogDto>.Failure(deviceError), false);
                    }
                }

                // The shift policy is authoritative, including events queued by older clients.
                if (normalizedEventType is AntiCheatEventType.WindowBlur or AntiCheatEventType.FullscreenExit
                    && shift?.EnableFocusMonitoring == false)
                {
                    return (Result<ExamAntiCheatLogDto>.Success(new ExamAntiCheatLogDto
                    {
                        TicketId = ticket.Id, ShiftId = ticket.ShiftId, StudentId = ticket.StudentId,
                        EventType = normalizedEventType, Severity = normalizedSeverity,
                        ClientEventId = normalizedClientEventId ?? string.Empty,
                        IgnoredByPolicy = true, IsLocked = ticket.IsLocked || ticket.Status == ExamTicketStatus.Locked,
                        RemainingStrikes = OfficialExamRules.WindowBlurLockThreshold,
                        OccurredAt = DateTime.UtcNow
                    }), false);
                }

                // Idempotency cho offline queue drain từ Kiosk
                if (normalizedClientEventId is not null)
                {
                    var existing = await context.ExamAntiCheatLogs
                        .AsNoTracking()
                        .FirstOrDefaultAsync(
                            l => l.TicketId == ticket.Id && l.ClientEventId == normalizedClientEventId,
                            ct);

                    if (existing is not null)
                    {
                        var existingBlurCount = await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
                            context,
                            ticket.Id,
                            ticket.LastDeviceUnlockedAt,
                            ct);

                        int? violationCountOverride = null;
                        if (string.Equals(existing.EventType, AntiCheatEventType.WindowBlur, StringComparison.Ordinal)
                            && ticket.LastDeviceUnlockedAt.HasValue
                            && OfficialExamAntiCheatHelper.TruncateToPostgresMicrosecond(existing.OccurredAt)
                                <= OfficialExamAntiCheatHelper.TruncateToPostgresMicrosecond(ticket.LastDeviceUnlockedAt.Value))
                        {
                            violationCountOverride = existingBlurCount;
                        }

                        return (Result<ExamAntiCheatLogDto>.Success(
                            ToDto(existing, ticket, existingBlurCount, violationCountOverride)), false);
                    }
                }

                var isWindowBlur = string.Equals(
                    normalizedEventType,
                    AntiCheatEventType.WindowBlur,
                    StringComparison.Ordinal);

                var previousCount = isWindowBlur
                    ? await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
                        context,
                        request.TicketId,
                        ticket.LastDeviceUnlockedAt,
                        ct)
                    : await context.ExamAntiCheatLogs
                        .CountAsync(l => l.TicketId == request.TicketId && l.EventType == normalizedEventType, ct);

                var violationCount = previousCount + 1;

                // A running background service is advisory evidence, not proof of a remote session.
                // Keep it warning-only even if the client submits critical or observations repeat.
                var isRemoteToolBackground = normalizedEventType == AntiCheatEventType.RemoteToolBackground;
                var effectiveSeverity = isCameraUnavailableAtCheckIn || isRemoteToolBackground
                    ? AntiCheatSeverity.Low
                    : normalizedSeverity;

                if (!isCameraUnavailableAtCheckIn
                    && !isRemoteToolBackground
                    && ((isWindowBlur
                            && violationCount >= OfficialExamRules.WindowBlurLockThreshold)
                        || (!isWindowBlur && violationCount >= 3)
                        || IsCriticalByodEvent(normalizedEventType)))
                {
                    effectiveSeverity = AntiCheatSeverity.Critical;
                }

                var now = OfficialExamAntiCheatHelper.NormalizePostUnlockOccurredAtUtc(
                    DateTime.UtcNow,
                    ticket.LastDeviceUnlockedAt);
                var logId = Guid.NewGuid();
                var log = new ExamAntiCheatLog
                {
                    Id = logId,
                    TicketId = request.TicketId,
                    ShiftId = ticket.ShiftId,
                    StudentId = request.StudentId,
                    EventType = normalizedEventType,
                    Severity = effectiveSeverity,
                    Details = AntiCheatDetailRedactor.Redact(request.Details),
                    ClientEventId = normalizedClientEventId ?? logId.ToString("D"),
                    ViolationCount = violationCount,
                    OccurredAt = now
                };

                context.ExamAntiCheatLogs.Add(log);

                // Server-authoritative: lần WINDOW_BLUR thứ tư (WindowBlurLockThreshold = 4, sau 3 lần cảnh báo) hoặc tín hiệu môi trường nghiêm trọng
                // từ Kiosk sinh viên sẽ tự động khóa tạm vé LOCKED.
                // Cố tình GIỮ NGUYÊN ticket_section_states & ticket_slot_states (không đóng sang COMPLETED/TICKET_LOCKED) vì đây là khóa tạm thời
                // trên máy BYOD: khi Khảo thí mở khóa (UnlockExamTicketDevice) và thí sinh check-in lại, server sẽ tự fast-forward 2 tầng (Section -> Slot)
                // theo đồng hồ thực tế mà bảo toàn AudioPlayCount và WrittenAnswerText thay vì đóng trắng toàn bộ bài thi. Mọi thao tác đều bị chặn bởi ticket.Status == LOCKED.
                // Điều Cấm Kỵ 14: Proctor chỉ ghi biên bản vi phạm, TUYỆT ĐỐI không được kích hoạt khóa/đình chỉ vé thi.
                var shouldAutoLock = actor.Role == UserRole.Student
                    && !isCameraUnavailableAtCheckIn
                    && !isRemoteToolBackground
                    && ((isWindowBlur && violationCount >= OfficialExamRules.WindowBlurLockThreshold)
                        || IsCriticalByodEvent(normalizedEventType));
                if (shouldAutoLock
                    && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    ticket.Status = ExamTicketStatus.Locked;
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actor.Id,
                        Action = isWindowBlur
                            ? "TICKET_AUTO_LOCKED_BLUR_VIOLATION"
                            : "TICKET_AUTO_LOCKED_CRITICAL_ENVIRONMENT",
                        EntityName = "student_exam_tickets",
                        EntityId = ticket.Id,
                        OldValues = ExamTicketStatus.InProgress,
                        NewValues = isWindowBlur
                            ? $"status={ExamTicketStatus.Locked};blurCount={violationCount}"
                            : $"status={ExamTicketStatus.Locked};eventType={normalizedEventType}",
                        CreatedAt = now
                    });
                }

                await context.SaveChangesAsync(ct);

                var blurCount = isWindowBlur
                    ? violationCount
                    : await OfficialExamAntiCheatHelper.CountActiveWindowBlursAsync(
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
                // Thông báo realtime thất bại không làm hỏng transaction ghi log kiểm toán
                logger?.LogWarning(
                    ex,
                    "Không thể phát thông báo realtime anti-cheat cho TicketId={TicketId}, ShiftId={ShiftId}, EventType={EventType}.",
                    request.TicketId,
                    request.ShiftId,
                    normalizedEventType);
            }
        }

        return outcome;
    }

    private static bool IsCriticalByodEvent(string eventType) =>
        eventType is AntiCheatEventType.VmDetected
            or AntiCheatEventType.RemoteControl
            or AntiCheatEventType.DeviceDisconnection
            or AntiCheatEventType.AudioTamper;

    private static ExamAntiCheatLogDto ToDto(
        ExamAntiCheatLog log,
        StudentExamTicket ticket,
        int blurCount,
        int? violationCountOverride = null)
    {
        var isLocked = ticket.IsLocked || string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.Ordinal);
        return new ExamAntiCheatLogDto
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
            Details = AntiCheatDetailRedactor.Redact(log.Details),
            ViolationCount = violationCountOverride ?? log.ViolationCount,
            IsLocked = isLocked,
            MaxViolations = OfficialExamRules.MaxAllowedWindowBlurs,
            LockThreshold = OfficialExamRules.WindowBlurLockThreshold,
            RemainingStrikes = Math.Max(0, OfficialExamRules.WindowBlurLockThreshold - blurCount),
            OccurredAt = log.OccurredAt
        };
    }
}
