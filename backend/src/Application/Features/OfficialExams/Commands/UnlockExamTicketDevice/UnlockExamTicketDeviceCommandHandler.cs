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

        var minReasonLength = request.ForceDeadDeviceReplacement
            ? 15
            : OfficialExamRules.MinUnlockDeviceReasonLength;
        var trimmedReason = request.Reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length < minReasonLength
            || trimmedReason.Length > OfficialExamRules.MaxUnlockDeviceReasonLength)
        {
            return Result<UnlockExamTicketDeviceResponse>.Failure(
                $"UNPROCESSABLE: Lý do mở khóa thiết bị bắt buộc từ {minReasonLength} đến {OfficialExamRules.MaxUnlockDeviceReasonLength} ký tự.");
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
                if (ticket.Shift.EndTime != default
                    && currentUtc >= OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime))
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        OfficialExamErrors.ShiftAlreadyEndedForDeviceSwitch);
                }

                if (!ExamShiftWindow.ContainsPreShiftCheckInWindow(ticket.Shift, currentUtc))
                {
                    return Result<UnlockExamTicketDeviceResponse>.Failure(
                        "CONFLICT: Ca thi chưa mở khung giờ điểm danh hoặc đã kết thúc, không thể mở khóa thiết bị BYOD.");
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

                if (!request.ForceDeadDeviceReplacement)
                {
                    var isInProgressHold = string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase)
                        && string.Equals(ticket.ResumeState, "HOLD", StringComparison.Ordinal);
                    if (ticket.PendingAnswerCount > 0 || isInProgressHold || await RecoveryGate.BlocksTransfer(context, ticket.Id, ct))
                    {
                        return Result<UnlockExamTicketDeviceResponse>.Failure(
                            "CONFLICT: Cần đối soát dữ liệu chưa nhận hoặc sự cố trên máy cũ trước khi đổi thiết bị.");
                    }

                    if (ticket.ExamStartedAt.HasValue && !request.ReconciliationConfirmed)
                    {
                        return Result<UnlockExamTicketDeviceResponse>.Failure(
                            "UNPROCESSABLE: DATA_RECONCILIATION_CONFIRMATION_REQUIRED — Vé thi đã bắt đầu làm bài; Cán bộ Khảo thí bắt buộc xác nhận đã đối soát dữ liệu trên thiết bị cũ trước khi mở khóa đổi máy.");
                    }
                }

                var previousDeviceId = ticket.DeviceId;
                var previousStatus = ticket.Status;
                var previousResumeState = ticket.ResumeState;
                var lostPendingAnswerCount = ticket.PendingAnswerCount;
                var defaultRequireDeviceChange = !string.Equals(previousStatus, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(previousResumeState, "BLOCKED", StringComparison.Ordinal);
                var deviceChangeRequired = request.ForceDeadDeviceReplacement
                    || (request.RequireDeviceChange ?? defaultRequireDeviceChange);
                var latestAntiCheatOccurredAt = await context.ExamAntiCheatLogs
                    .AsNoTracking()
                    .Where(l => l.TicketId == ticket.Id)
                    .Select(l => (DateTime?)l.OccurredAt)
                    .MaxAsync(ct);
                var nowUtc = OfficialExamAntiCheatHelper.ResolveUnlockTimestampUtc(
                    currentUtc,
                    latestAntiCheatOccurredAt);

                var relatedIncidents = await context.OperationalIncidents()
                    .AsNoTracking()
                    .Where(i => i.TicketId == ticket.Id)
                    .OrderByDescending(i => i.ReportedAt)
                    .Select(i => new
                    {
                        id = i.Id,
                        kind = i.Kind,
                        status = i.Status,
                        reportedAtUtc = i.ReportedAt,
                        resolvedAtUtc = i.ResolvedAt
                    })
                    .ToListAsync(ct);

                ticket.DeviceId = null;
                ticket.DeviceLockedAt = null;
                ticket.DeviceSessionTokenHash = null;
                ticket.DeviceUnlockCount += 1;
                ticket.LastDeviceUnlockedBy = request.ActorUserId;
                ticket.LastDeviceUnlockedAt = nowUtc;
                if (string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase))
                {
                    ticket.Status = ExamTicketStatus.InProgress;
                    if (!request.ForceDeadDeviceReplacement && string.Equals(ticket.ResumeState, "BLOCKED", StringComparison.Ordinal))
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

                var deadDeviceReplaced = request.ForceDeadDeviceReplacement;
                var freezeApplied = false;
                var reconciliation05ARequired = false;
                Guid? recoveryIncidentId = null;

                if (request.ForceDeadDeviceReplacement)
                {
                    if (ticket.ExamStartedAt.HasValue)
                    {
                        var effectiveDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
                        var existingSessionIncidents = await context.OperationalIncidents()
                            .Where(i => i.TicketId == ticket.Id
                                && i.Kind == "SESSION_INTERRUPTED"
                                && (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "APPROVED"))
                            .OrderByDescending(i => i.ReportedAt)
                            .ToListAsync(ct);
                        var existingSessionIncident = existingSessionIncidents.FirstOrDefault();
                        var incidentDetectedUtc = existingSessionIncident is { DetectedAt: var detected } && detected != default
                            ? TicketSectionClockHelper.AsUtc(detected)
                            : currentUtc;

                        if (effectiveDeadline.HasValue && effectiveDeadline.Value <= incidentDetectedUtc)
                        {
                            ticket.ResumeState = "SEALED_SYNC";
                            freezeApplied = false;
                            recoveryIncidentId = existingSessionIncident?.Id;

                            foreach (var openSessionIncident in existingSessionIncidents)
                            {
                                openSessionIncident.Status = "RESOLVED";
                                openSessionIncident.ResolvedBy = request.ActorUserId;
                                openSessionIncident.ResolvedAt = currentUtc;
                                openSessionIncident.ConsumedAt = currentUtc;
                                if (string.IsNullOrWhiteSpace(openSessionIncident.Reason))
                                {
                                    openSessionIncident.Reason = trimmedReason;
                                }
                            }
                        }
                        else
                        {
                            if (existingSessionIncident is not null)
                            {
                                existingSessionIncident.Status = "APPROVED";
                                existingSessionIncident.ResolvedBy = request.ActorUserId;
                                existingSessionIncident.ResolvedAt = nowUtc;
                                if (string.IsNullOrWhiteSpace(existingSessionIncident.Reason))
                                {
                                    existingSessionIncident.Reason = trimmedReason;
                                }
                                if (existingSessionIncident.DetectedAt == default)
                                {
                                    existingSessionIncident.DetectedAt = nowUtc;
                                }

                                recoveryIncidentId = existingSessionIncident.Id;

                                var hasCauseAudit = await context.AuditLogs.AsNoTracking()
                                    .AnyAsync(a => a.EntityName == "ExamRecoveryCause" && a.EntityId == existingSessionIncident.Id, ct);
                                if (!hasCauseAudit)
                                {
                                    context.AuditLogs.Add(new AuditLog
                                    {
                                        Id = Guid.NewGuid(),
                                        UserId = request.ActorUserId,
                                        Action = "SYSTEM",
                                        EntityName = "ExamRecoveryCause",
                                        EntityId = existingSessionIncident.Id,
                                        CreatedAt = nowUtc
                                    });
                                }
                            }
                            else
                            {
                                var newIncidentId = Guid.NewGuid();
                                context.ExamRecoveryIncidents.Add(new ExamRecoveryIncident
                                {
                                    Id = newIncidentId,
                                    TicketId = ticket.Id,
                                    Kind = "SESSION_INTERRUPTED",
                                    DetectedAt = nowUtc,
                                    ReportedAt = nowUtc,
                                    Status = "APPROVED",
                                    ResolvedBy = request.ActorUserId,
                                    ResolvedAt = nowUtc,
                                    Reason = trimmedReason
                                });
                                context.AuditLogs.Add(new AuditLog
                                {
                                    Id = Guid.NewGuid(),
                                    UserId = request.ActorUserId,
                                    Action = "SYSTEM",
                                    EntityName = "ExamRecoveryCause",
                                    EntityId = newIncidentId,
                                    CreatedAt = nowUtc
                                });
                                recoveryIncidentId = newIncidentId;
                            }

                            ticket.ResumeState = "RESUME_READY";
                            freezeApplied = true;
                        }
                    }

                    var unresolvedUploadIncidents = await context.OperationalIncidents()
                        .Where(i => i.TicketId == ticket.Id
                            && (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING" || i.Kind == "NO_VALID_RECORDING")
                            && (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "UPLOAD_REJECTED" || i.Status == "LATE_ALLOWED"))
                        .ToListAsync(ct);

                    if (lostPendingAnswerCount > 0 || unresolvedUploadIncidents.Count > 0)
                    {
                        reconciliation05ARequired = true;
                        context.AuditLogs.Add(new AuditLog
                        {
                            Id = Guid.NewGuid(),
                            UserId = request.ActorUserId,
                            Action = "RECONCILIATION_05A_REQUIRED",
                            EntityName = "student_exam_tickets",
                            EntityId = ticket.Id,
                            NewValues = JsonSerializer.Serialize(new
                            {
                                trigger = "DEAD_DEVICE_SWITCH",
                                lostPendingAnswerCount,
                                unresolvedUploadIncidentCount = unresolvedUploadIncidents.Count,
                                previousDeviceId,
                                shiftId = ticket.ShiftId,
                                reason = trimmedReason
                            }),
                            CreatedAt = nowUtc
                        });

                        foreach (var uploadIncident in unresolvedUploadIncidents)
                        {
                            uploadIncident.Status = "RESOLVED";
                            uploadIncident.ResolvedBy = request.ActorUserId;
                            uploadIncident.ResolvedAt = nowUtc;
                            uploadIncident.ConsumedAt = nowUtc;
                        }

                        ticket.PendingAnswerCount = 0;
                    }
                }

                var studentCode = ticket.Student?.StudentCode ?? string.Empty;

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId,
                    Action = "OFFICIAL_TICKET_DEVICE_UNLOCKED",
                    EntityName = "student_exam_tickets",
                    EntityId = ticket.Id,
                    OldValues = JsonSerializer.Serialize(new
                    {
                        deviceId = previousDeviceId,
                        status = previousStatus,
                        resumeState = previousResumeState,
                        pendingAnswerCount = lostPendingAnswerCount,
                        lastSyncAtUtc = ticket.LastSyncAt
                    }),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        actorUserId = request.ActorUserId,
                        unlockedAtUtc = nowUtc,
                        ticketId = ticket.Id,
                        shiftId = ticket.ShiftId,
                        studentCode,
                        seatNumber = ticket.SeatNumber,
                        previousDeviceId,
                        previousStatus,
                        newStatus = ticket.Status,
                        previousResumeState,
                        newResumeState = ticket.ResumeState,
                        examStarted = ticket.ExamStartedAt.HasValue,
                        deviceChangeRequired,
                        forceDeadDeviceReplacement = request.ForceDeadDeviceReplacement,
                        deadDeviceReplaced,
                        freezeApplied,
                        recoveryIncidentId,
                        reconciliation05ARequired,
                        deviceUnlockCount = ticket.DeviceUnlockCount,
                        reason = trimmedReason,
                        dataReconciliationConfirmed = request.ReconciliationConfirmed,
                        reconciliationConfirmed = request.ReconciliationConfirmed,
                        reconciliationNote = trimmedReconciliationNote,
                        reconciliationResult = request.ReconciliationConfirmed ? "CONFIRMED" : "NOT_REQUIRED_PRE_START",
                        pendingAnswerCountAtUnlock = lostPendingAnswerCount,
                        lastSyncAtUtc = ticket.LastSyncAt,
                        relatedIncidentIds = relatedIncidents.Select(i => i.id).ToArray(),
                        relatedIncidents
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
                    trimmedReason,
                    DeadDeviceReplaced: deadDeviceReplaced,
                    FreezeApplied: freezeApplied,
                    Reconciliation05ARequired: reconciliation05ARequired,
                    RecoveryIncidentId: recoveryIncidentId));
            },
            cancellationToken);
    }
}
