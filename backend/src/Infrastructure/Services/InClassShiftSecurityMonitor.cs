using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Infrastructure.Services;

/// <summary>
/// Bộ giám sát an ninh ca thi trong lớp (MF-05) chạy Singleton đa luồng an toàn (thread-safe),
/// giới hạn tối đa 200 cảnh báo / ca thi, tự thu hồi bộ nhớ các ca không hoạt động quá 24 giờ,
/// và hỗ trợ khôi phục trạng thái tạm khóa bài làm (Cold-Start Hydration) từ AuditLogs.
/// </summary>
public sealed class InClassShiftSecurityMonitor(TimeProvider? timeProvider = null) : IInClassShiftSecurityMonitor
{
    public const int MaxAlertsPerShift = 200;
    public const int MaxPendingBroadcastsPerShift = 64;
    public const int FocusLossAlertThreshold = 3;
    public const int AwayDurationAlertThresholdSeconds = 10;
    public const int FailedOtpAlertThreshold = 5;
    public const int MaxDeviceIdLength = IInClassShiftSecurityMonitor.MaxDeviceIdLength;
    public const int MaxIpAddressLength = IInClassShiftSecurityMonitor.MaxAuditIpAddressLength;
    public const int MaxHoldReasonLength = 500;

    private static readonly TimeSpan FocusAlertCooldown = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan OtpAlertCooldown = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan ResumeMismatchCooldown = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan ShiftStateTtl = TimeSpan.FromHours(24);

    private readonly TimeProvider _timeProvider = timeProvider ?? TimeProvider.System;
    private readonly ConcurrentDictionary<Guid, ShiftSecurityState> _shifts = new();
    private long _operationCounter;

    public InClassSecurityAlertDto? RecordFocusIncident(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string eventType,
        int clientFocusLossCount,
        int awayDurationSeconds,
        string? ipAddress) =>
        RecordFocusIncident(
            shiftId,
            studentId,
            studentCode,
            studentName,
            eventType,
            clientFocusLossCount,
            awayDurationSeconds,
            ipAddress,
            out _);

    public InClassSecurityAlertDto? RecordFocusIncident(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string eventType,
        int clientFocusLossCount,
        int awayDurationSeconds,
        string? ipAddress,
        out int effectiveOccurrenceCount)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty)
        {
            effectiveOccurrenceCount = 0;
            return null;
        }

        var now = GetUtcNow();
        var shiftState = GetOrCreateShiftState(shiftId, now);
        var sanitizedClientCount = Math.Clamp(clientFocusLossCount, 0, 999);
        var sanitizedAwaySeconds = Math.Clamp(awayDurationSeconds, 0, 86_400);
        var normalizedIp = NormalizeIpAddress(ipAddress);

        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            var participant = shiftState.GetOrCreateParticipant(studentId);
            var effectiveCount = Math.Max(participant.FocusLossCount + 1, sanitizedClientCount);
            participant.FocusLossCount = effectiveCount;
            effectiveOccurrenceCount = effectiveCount;

            var exceedsCount = effectiveCount >= FocusLossAlertThreshold;
            var exceedsDuration = sanitizedAwaySeconds > AwayDurationAlertThresholdSeconds;
            if (!exceedsCount && !exceedsDuration)
            {
                return null;
            }

            var isFirstLongAway = exceedsDuration && !participant.HasTriggeredLongAwayAlert;
            if (!isFirstLongAway &&
                participant.LastFocusAlertAtUtc.HasValue &&
                now - participant.LastFocusAlertAtUtc.Value < FocusAlertCooldown)
            {
                return null;
            }

            if (exceedsDuration)
            {
                participant.HasTriggeredLongAwayAlert = true;
            }

            participant.LastFocusAlertAtUtc = now;

            var severity = effectiveCount >= 5 || sanitizedAwaySeconds >= 30 ? "high" : "warning";
            var studentLabel = FormatStudentLabel(studentCode, studentName);
            var message = exceedsCount && exceedsDuration
                ? $"Sinh viên {studentLabel} đã chuyển tab / mất tiêu điểm {effectiveCount} lần (rời màn hình {sanitizedAwaySeconds} giây)."
                : exceedsDuration
                    ? $"Sinh viên {studentLabel} rời màn hình làm bài {sanitizedAwaySeconds} giây (vượt ngưỡng {AwayDurationAlertThresholdSeconds} giây)."
                    : $"Sinh viên {studentLabel} đã chuyển tab / mất tiêu điểm {effectiveCount} lần.";

            var alert = new InClassSecurityAlertDto(
                AlertId: Guid.NewGuid(),
                ShiftId: shiftId,
                StudentId: studentId,
                StudentCode: NormalizeOptionalText(studentCode, 64),
                StudentName: NormalizeOptionalText(studentName, 160),
                AlertType: "FOCUS_LOSS",
                Severity: severity,
                Message: message,
                OccurrenceCount: effectiveCount,
                AwayDurationSeconds: sanitizedAwaySeconds > 0 ? sanitizedAwaySeconds : null,
                DeviceId: participant.InitialDeviceId,
                IpAddress: normalizedIp,
                OccurredAtUtc: now);

            shiftState.AddAlert(alert, queueForBroadcast: false);
            return alert;
        }
    }

    public InClassSecurityAlertDto? RecordFailedOtpAttempt(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string? ipAddress)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty)
        {
            return null;
        }

        var now = GetUtcNow();
        var shiftState = GetOrCreateShiftState(shiftId, now);
        var normalizedIp = NormalizeIpAddress(ipAddress);

        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            var participant = shiftState.GetOrCreateParticipant(studentId);
            participant.FailedOtpCount++;
            var failedCount = participant.FailedOtpCount;

            if (failedCount < FailedOtpAlertThreshold)
            {
                return null;
            }

            if (failedCount > FailedOtpAlertThreshold)
            {
                var reachedMilestone = failedCount % FailedOtpAlertThreshold == 0;
                var cooldownElapsed = !participant.LastOtpAlertAtUtc.HasValue ||
                    now - participant.LastOtpAlertAtUtc.Value >= OtpAlertCooldown;
                if (!reachedMilestone && !cooldownElapsed)
                {
                    return null;
                }
            }

            participant.LastOtpAlertAtUtc = now;
            var studentLabel = FormatStudentLabel(studentCode, studentName);
            var message = $"Sinh viên {studentLabel} nhập sai mã OTP liên tiếp {failedCount} lần.";

            var alert = new InClassSecurityAlertDto(
                AlertId: Guid.NewGuid(),
                ShiftId: shiftId,
                StudentId: studentId,
                StudentCode: NormalizeOptionalText(studentCode, 64),
                StudentName: NormalizeOptionalText(studentName, 160),
                AlertType: "OTP_BRUTE_FORCE",
                Severity: "high",
                Message: message,
                OccurrenceCount: failedCount,
                AwayDurationSeconds: null,
                DeviceId: null,
                IpAddress: normalizedIp,
                OccurredAtUtc: now);

            shiftState.AddAlert(alert, queueForBroadcast: true);
            return alert;
        }
    }

    public void ResetFailedOtpAttempts(Guid shiftId, Guid studentId)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty)
        {
            return;
        }

        if (!_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return;
        }

        lock (shiftState.SyncRoot)
        {
            if (shiftState.Participants.TryGetValue(studentId, out var participant))
            {
                participant.FailedOtpCount = 0;
                participant.LastOtpAlertAtUtc = null;
            }
        }
    }

    public bool RecordOrVerifyDeviceOnEnter(
        Guid shiftId,
        Guid studentId,
        string? deviceId,
        string? ipAddress)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty)
        {
            return false;
        }

        var normalizedDeviceId = NormalizeDeviceId(deviceId);
        var normalizedIp = NormalizeIpAddress(ipAddress);
        if (string.IsNullOrWhiteSpace(normalizedDeviceId) && string.IsNullOrWhiteSpace(normalizedIp))
        {
            return false;
        }

        var now = GetUtcNow();
        var shiftState = GetOrCreateShiftState(shiftId, now);

        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            var participant = shiftState.GetOrCreateParticipant(studentId);
            if (!string.IsNullOrWhiteSpace(normalizedDeviceId) &&
                string.IsNullOrWhiteSpace(participant.InitialDeviceId))
            {
                participant.InitialDeviceId = normalizedDeviceId;
                participant.InitialIpAddress = normalizedIp;
                participant.BoundAtUtc = now;
                return true;
            }

            if (string.IsNullOrWhiteSpace(participant.InitialIpAddress) &&
                !string.IsNullOrWhiteSpace(normalizedIp))
            {
                participant.InitialIpAddress = normalizedIp;
            }

            return false;
        }
    }

    public InClassSecurityAlertDto? VerifyDeviceOnResume(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string? deviceId,
        string? ipAddress)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty)
        {
            return null;
        }

        if (!_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return null;
        }

        var now = GetUtcNow();
        var normalizedDeviceId = NormalizeDeviceId(deviceId);
        var normalizedIp = NormalizeIpAddress(ipAddress);

        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            if (!shiftState.Participants.TryGetValue(studentId, out var participant) ||
                string.IsNullOrWhiteSpace(participant.InitialDeviceId))
            {
                return null;
            }

            if (!string.IsNullOrWhiteSpace(normalizedDeviceId) &&
                string.Equals(participant.InitialDeviceId, normalizedDeviceId, StringComparison.Ordinal))
            {
                return null;
            }

            var signature = $"{normalizedDeviceId ?? "<missing>"}|{normalizedIp ?? "<unknown>"}";
            if (participant.LastResumeMismatchAtUtc.HasValue &&
                string.Equals(participant.LastResumeMismatchSignature, signature, StringComparison.Ordinal) &&
                now - participant.LastResumeMismatchAtUtc.Value < ResumeMismatchCooldown)
            {
                return null;
            }

            participant.ResumeMismatchCount++;
            participant.LastResumeMismatchAtUtc = now;
            participant.LastResumeMismatchSignature = signature;

            var studentLabel = FormatStudentLabel(studentCode, studentName);
            var deviceDescription = string.IsNullOrWhiteSpace(normalizedDeviceId)
                ? $"không gửi mã thiết bị (thiết bị ban đầu: {participant.InitialDeviceId})"
                : $"thiết bị khác ({normalizedDeviceId}, thiết bị ban đầu: {participant.InitialDeviceId})";
            var ipDescription = !string.IsNullOrWhiteSpace(normalizedIp)
                ? (!string.IsNullOrWhiteSpace(participant.InitialIpAddress) &&
                   !string.Equals(participant.InitialIpAddress, normalizedIp, StringComparison.Ordinal)
                    ? $" — IP hiện tại {normalizedIp} (IP lúc vào ca: {participant.InitialIpAddress})"
                    : $" — IP kiểm toán {normalizedIp}")
                : string.Empty;

            var message = $"Sinh viên {studentLabel} vào lại ca thi (/resume) từ {deviceDescription}{ipDescription}. Vui lòng xác minh trực tiếp tại lớp.";

            var alert = new InClassSecurityAlertDto(
                AlertId: Guid.NewGuid(),
                ShiftId: shiftId,
                StudentId: studentId,
                StudentCode: NormalizeOptionalText(studentCode, 64),
                StudentName: NormalizeOptionalText(studentName, 160),
                AlertType: "RESUME_DEVICE_MISMATCH",
                Severity: "high",
                Message: message,
                OccurrenceCount: participant.ResumeMismatchCount,
                AwayDurationSeconds: null,
                DeviceId: normalizedDeviceId,
                IpAddress: normalizedIp,
                OccurredAtUtc: now);

            shiftState.AddAlert(alert, queueForBroadcast: true);
            return alert;
        }
    }

    public InClassParticipantHoldStateDto SetParticipantHold(
        Guid shiftId,
        Guid studentId,
        bool isOnHold,
        string? reason,
        Guid actorUserId)
    {
        var now = GetUtcNow();
        var shiftState = GetOrCreateShiftState(shiftId, now);
        var normalizedReason = isOnHold ? NormalizeOptionalText(reason, MaxHoldReasonLength) : null;

        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            var participant = shiftState.GetOrCreateParticipant(studentId);
            var state = new InClassParticipantHoldStateDto(
                ShiftId: shiftId,
                StudentId: studentId,
                IsOnHold: isOnHold,
                Reason: normalizedReason,
                UpdatedByUserId: actorUserId != Guid.Empty ? actorUserId : null,
                UpdatedAtUtc: now);
            participant.HoldState = state;
            participant.HoldModifiedInProcess = true;
            return state;
        }
    }

    public InClassParticipantHoldStateDto? GetParticipantHold(Guid shiftId, Guid studentId)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return null;
        }

        lock (shiftState.SyncRoot)
        {
            return shiftState.Participants.TryGetValue(studentId, out var participant)
                ? participant.HoldState
                : null;
        }
    }

    public bool IsParticipantOnHold(Guid shiftId, Guid studentId, out string? reason)
    {
        reason = null;
        if (shiftId == Guid.Empty || studentId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return false;
        }

        lock (shiftState.SyncRoot)
        {
            if (shiftState.Participants.TryGetValue(studentId, out var participant) &&
                participant.HoldState is { IsOnHold: true } holdState)
            {
                reason = holdState.Reason;
                return true;
            }

            return false;
        }
    }

    public IReadOnlyList<InClassParticipantHoldStateDto> GetHeldParticipants(Guid shiftId)
    {
        if (shiftId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return Array.Empty<InClassParticipantHoldStateDto>();
        }

        lock (shiftState.SyncRoot)
        {
            return shiftState.Participants.Values
                .Where(p => p.HoldState is { IsOnHold: true })
                .Select(p => p.HoldState!)
                .OrderByDescending(h => h.UpdatedAtUtc)
                .ToList();
        }
    }

    public void ClearShiftHolds(Guid shiftId)
    {
        if (shiftId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return;
        }

        var now = GetUtcNow();
        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            foreach (var (studentId, participant) in shiftState.Participants)
            {
                if (participant.HoldState is { IsOnHold: true })
                {
                    participant.HoldState = new InClassParticipantHoldStateDto(
                        ShiftId: shiftId,
                        StudentId: studentId,
                        IsOnHold: false,
                        Reason: null,
                        UpdatedByUserId: null,
                        UpdatedAtUtc: now);
                }

                participant.HoldModifiedInProcess = true;
            }
        }
    }

    public void ClearParticipantHold(Guid shiftId, Guid studentId)
    {
        if (shiftId == Guid.Empty || studentId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return;
        }

        var now = GetUtcNow();
        lock (shiftState.SyncRoot)
        {
            shiftState.LastTouchedAtUtc = now;
            if (shiftState.Participants.TryGetValue(studentId, out var participant))
            {
                if (participant.HoldState is { IsOnHold: true })
                {
                    participant.HoldState = new InClassParticipantHoldStateDto(
                        ShiftId: shiftId,
                        StudentId: studentId,
                        IsOnHold: false,
                        Reason: null,
                        UpdatedByUserId: null,
                        UpdatedAtUtc: now);
                }

                participant.HoldModifiedInProcess = true;
            }
        }
    }

    public IReadOnlyList<InClassSecurityAlertDto> GetAlerts(Guid shiftId)
    {
        if (shiftId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return Array.Empty<InClassSecurityAlertDto>();
        }

        lock (shiftState.SyncRoot)
        {
            if (shiftState.Alerts.Count == 0)
            {
                return Array.Empty<InClassSecurityAlertDto>();
            }

            return shiftState.Alerts
                .OrderByDescending(a => a.OccurredAtUtc)
                .ToList();
        }
    }

    public IReadOnlyList<InClassSecurityAlertDto> DrainPendingBroadcastAlerts(Guid shiftId)
    {
        if (shiftId == Guid.Empty || !_shifts.TryGetValue(shiftId, out var shiftState))
        {
            return Array.Empty<InClassSecurityAlertDto>();
        }

        lock (shiftState.SyncRoot)
        {
            if (shiftState.PendingBroadcasts.Count == 0)
            {
                return Array.Empty<InClassSecurityAlertDto>();
            }

            var drained = shiftState.PendingBroadcasts.ToList();
            shiftState.PendingBroadcasts.Clear();
            return drained;
        }
    }

    public async Task EnsureShiftHydratedAsync(
        IApplicationDbContext context,
        Guid shiftId,
        CancellationToken cancellationToken = default)
    {
        if (context is null || shiftId == Guid.Empty)
        {
            return;
        }

        var now = GetUtcNow();
        var shiftState = GetOrCreateShiftState(shiftId, now);
        if (shiftState.IsHydrated)
        {
            return;
        }

        await shiftState.HydrationGate.WaitAsync(cancellationToken);
        try
        {
            if (shiftState.IsHydrated)
            {
                return;
            }

            var shiftMeta = await context.InClassExamShifts
                .AsNoTracking()
                .Where(s => s.Id == shiftId)
                .Select(s => new { s.Status, s.IsLocked })
                .FirstOrDefaultAsync(cancellationToken);

            if (shiftMeta is null)
            {
                shiftState.IsHydrated = true;
                return;
            }

            var participants = await context.InClassShiftParticipants
                .AsNoTracking()
                .Where(p => p.ShiftId == shiftId)
                .Select(p => new
                {
                    p.Id,
                    p.StudentId,
                    p.Status,
                    p.FinishedAt,
                    StudentCode = p.Student != null ? p.Student.StudentCode : null,
                    StudentName = p.Student != null ? p.Student.FullName : null
                })
                .ToListAsync(cancellationToken);

            var participantMetaByStudentId = participants
                .GroupBy(p => p.StudentId)
                .ToDictionary(g => g.Key, g => g.First());

            var shiftAuditLogs = await context.AuditLogs
                .AsNoTracking()
                .Where(a => a.EntityName == "in_class_exam_shifts" &&
                            a.EntityId == shiftId &&
                            (a.Action == "IN_CLASS_DEVICE_BOUND" ||
                             a.Action == "IN_CLASS_FOCUS_ALERT" ||
                             a.Action == "IN_CLASS_OTP_BRUTE_FORCE_ALERT" ||
                             a.Action == "IN_CLASS_RESUME_DEVICE_ALERT"))
                .OrderBy(a => a.CreatedAt)
                .Select(a => new { a.Id, a.Action, a.UserId, a.NewValues, a.IpAddress, a.CreatedAt })
                .ToListAsync(cancellationToken);

            if (shiftAuditLogs.Count > 0)
            {
                lock (shiftState.SyncRoot)
                {
                    shiftState.LastTouchedAtUtc = now;
                    var existingAlertIds = shiftState.Alerts.Select(a => a.AlertId).ToHashSet();
                    var hydratedAlerts = new List<InClassSecurityAlertDto>();

                    foreach (var log in shiftAuditLogs)
                    {
                        var parsedPayload = ParseShiftSecurityAuditJson(log.NewValues);
                        var studentId = parsedPayload.StudentId ?? log.UserId ?? Guid.Empty;
                        if (studentId == Guid.Empty)
                        {
                            continue;
                        }

                        var participantState = shiftState.GetOrCreateParticipant(studentId);
                        var normalizedLogIp = NormalizeIpAddress(parsedPayload.IpAddress ?? log.IpAddress);

                        if (string.Equals(log.Action, "IN_CLASS_DEVICE_BOUND", StringComparison.Ordinal))
                        {
                            var boundDevice = NormalizeDeviceId(parsedPayload.DeviceId);
                            if (!string.IsNullOrWhiteSpace(boundDevice) &&
                                string.IsNullOrWhiteSpace(participantState.InitialDeviceId))
                            {
                                participantState.InitialDeviceId = boundDevice;
                                participantState.InitialIpAddress = normalizedLogIp;
                                participantState.BoundAtUtc = log.CreatedAt;
                            }
                            else if (string.IsNullOrWhiteSpace(participantState.InitialIpAddress) &&
                                     !string.IsNullOrWhiteSpace(normalizedLogIp))
                            {
                                participantState.InitialIpAddress = normalizedLogIp;
                            }

                            continue;
                        }

                        participantMetaByStudentId.TryGetValue(studentId, out var meta);
                        var studentCode = NormalizeOptionalText(parsedPayload.StudentCode ?? meta?.StudentCode, 64);
                        var studentName = NormalizeOptionalText(parsedPayload.StudentName ?? meta?.StudentName, 160);
                        var occurrenceCount = Math.Max(1, parsedPayload.OccurrenceCount);
                        var alertType = log.Action switch
                        {
                            "IN_CLASS_FOCUS_ALERT" => "FOCUS_LOSS",
                            "IN_CLASS_OTP_BRUTE_FORCE_ALERT" => "OTP_BRUTE_FORCE",
                            "IN_CLASS_RESUME_DEVICE_ALERT" => "RESUME_DEVICE_MISMATCH",
                            _ => null
                        };

                        if (alertType is null)
                        {
                            continue;
                        }

                        if (alertType == "FOCUS_LOSS")
                        {
                            participantState.FocusLossCount = Math.Max(participantState.FocusLossCount, occurrenceCount);
                            if (parsedPayload.AwayDurationSeconds is > AwayDurationAlertThresholdSeconds)
                            {
                                participantState.HasTriggeredLongAwayAlert = true;
                            }
                        }
                        else if (alertType == "RESUME_DEVICE_MISMATCH")
                        {
                            participantState.ResumeMismatchCount = Math.Max(participantState.ResumeMismatchCount, occurrenceCount);
                        }

                        var alertId = parsedPayload.AlertId != Guid.Empty ? parsedPayload.AlertId : log.Id;
                        if (!existingAlertIds.Add(alertId))
                        {
                            continue;
                        }

                        var severity = !string.IsNullOrWhiteSpace(parsedPayload.Severity)
                            ? parsedPayload.Severity
                            : (alertType == "FOCUS_LOSS" &&
                               occurrenceCount < 5 &&
                               (parsedPayload.AwayDurationSeconds ?? 0) < 30
                                ? "warning"
                                : "high");
                        var message = !string.IsNullOrWhiteSpace(parsedPayload.Message)
                            ? parsedPayload.Message
                            : BuildFallbackHydratedMessage(
                                alertType,
                                studentCode,
                                studentName,
                                occurrenceCount,
                                parsedPayload.AwayDurationSeconds,
                                NormalizeDeviceId(parsedPayload.DeviceId),
                                participantState.InitialDeviceId,
                                normalizedLogIp);

                        hydratedAlerts.Add(new InClassSecurityAlertDto(
                            AlertId: alertId,
                            ShiftId: shiftId,
                            StudentId: studentId,
                            StudentCode: studentCode,
                            StudentName: studentName,
                            AlertType: alertType,
                            Severity: severity,
                            Message: message,
                            OccurrenceCount: occurrenceCount,
                            AwayDurationSeconds: parsedPayload.AwayDurationSeconds,
                            DeviceId: NormalizeDeviceId(parsedPayload.DeviceId) ?? participantState.InitialDeviceId,
                            IpAddress: normalizedLogIp,
                            OccurredAtUtc: log.CreatedAt));
                    }

                    if (hydratedAlerts.Count > 0)
                    {
                        var combined = shiftState.Alerts
                            .Concat(hydratedAlerts)
                            .OrderByDescending(a => a.OccurredAtUtc)
                            .Take(MaxAlertsPerShift)
                            .ToList();
                        shiftState.Alerts.Clear();
                        foreach (var item in combined)
                        {
                            shiftState.Alerts.AddLast(item);
                        }
                    }
                }
            }

            if (shiftMeta.IsLocked ||
                !string.Equals(shiftMeta.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
            {
                shiftState.IsHydrated = true;
                return;
            }

            var activeParticipants = participants
                .Where(p => !p.FinishedAt.HasValue && IsHoldEligibleStatus(p.Status))
                .ToList();

            if (activeParticipants.Count == 0)
            {
                shiftState.IsHydrated = true;
                return;
            }

            var studentByParticipantId = activeParticipants.ToDictionary(p => p.Id, p => p.StudentId);
            var participantIds = studentByParticipantId.Keys.ToList();

            var holdLogs = await context.AuditLogs
                .AsNoTracking()
                .Where(a => a.EntityName == "in_class_shift_participants" &&
                            a.EntityId.HasValue &&
                            participantIds.Contains(a.EntityId.Value) &&
                            (a.Action == "IN_CLASS_PARTICIPANT_HELD" || a.Action == "IN_CLASS_PARTICIPANT_UNHELD"))
                .OrderBy(a => a.CreatedAt)
                .Select(a => new { a.EntityId, a.Action, a.NewValues, a.UserId, a.CreatedAt })
                .ToListAsync(cancellationToken);

            if (holdLogs.Count > 0)
            {
                lock (shiftState.SyncRoot)
                {
                    shiftState.LastTouchedAtUtc = now;
                    foreach (var log in holdLogs)
                    {
                        if (!log.EntityId.HasValue ||
                            !studentByParticipantId.TryGetValue(log.EntityId.Value, out var studentId))
                        {
                            continue;
                        }

                        var participantState = shiftState.GetOrCreateParticipant(studentId);
                        if (participantState.HoldModifiedInProcess)
                        {
                            continue;
                        }

                        var isOnHold = string.Equals(log.Action, "IN_CLASS_PARTICIPANT_HELD", StringComparison.Ordinal);
                        var reason = isOnHold ? ExtractReasonFromAuditJson(log.NewValues) : null;
                        participantState.HoldState = new InClassParticipantHoldStateDto(
                            ShiftId: shiftId,
                            StudentId: studentId,
                            IsOnHold: isOnHold,
                            Reason: reason,
                            UpdatedByUserId: log.UserId,
                            UpdatedAtUtc: log.CreatedAt);
                    }
                }
            }

            shiftState.IsHydrated = true;
        }
        finally
        {
            shiftState.HydrationGate.Release();
        }
    }

    private sealed record HydratedAuditPayload(
        Guid AlertId,
        Guid? StudentId,
        string? StudentCode,
        string? StudentName,
        string? Severity,
        string? Message,
        int OccurrenceCount,
        int? AwayDurationSeconds,
        string? DeviceId,
        string? IpAddress);

    private static HydratedAuditPayload ParseShiftSecurityAuditJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new HydratedAuditPayload(Guid.Empty, null, null, null, null, null, 1, null, null, null);
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return new HydratedAuditPayload(Guid.Empty, null, null, null, null, null, 1, null, null, null);
            }

            Guid alertId = Guid.Empty;
            Guid? studentId = null;
            string? studentCode = null;
            string? studentName = null;
            string? severity = null;
            string? message = null;
            var occurrenceCount = 1;
            int? awaySeconds = null;
            string? deviceId = null;
            string? ipAddress = null;

            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                if (string.Equals(prop.Name, "alertId", StringComparison.OrdinalIgnoreCase) &&
                    prop.Value.ValueKind == JsonValueKind.String &&
                    Guid.TryParse(prop.Value.GetString(), out var parsedAlertId))
                {
                    alertId = parsedAlertId;
                }
                else if (string.Equals(prop.Name, "studentId", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String &&
                         Guid.TryParse(prop.Value.GetString(), out var parsedStudentId))
                {
                    studentId = parsedStudentId;
                }
                else if (string.Equals(prop.Name, "studentCode", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    studentCode = prop.Value.GetString();
                }
                else if (string.Equals(prop.Name, "studentName", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    studentName = prop.Value.GetString();
                }
                else if (string.Equals(prop.Name, "severity", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    severity = NormalizeOptionalText(prop.Value.GetString(), 16);
                }
                else if (string.Equals(prop.Name, "message", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    message = NormalizeOptionalText(prop.Value.GetString(), 600);
                }
                else if ((string.Equals(prop.Name, "occurrenceCount", StringComparison.OrdinalIgnoreCase) ||
                          string.Equals(prop.Name, "failedCount", StringComparison.OrdinalIgnoreCase)) &&
                         prop.Value.ValueKind == JsonValueKind.Number &&
                         prop.Value.TryGetInt32(out var parsedCount))
                {
                    occurrenceCount = Math.Max(1, parsedCount);
                }
                else if (string.Equals(prop.Name, "awayDurationSeconds", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.Number &&
                         prop.Value.TryGetInt32(out var parsedAway) &&
                         parsedAway > 0)
                {
                    awaySeconds = parsedAway;
                }
                else if (string.Equals(prop.Name, "deviceId", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    deviceId = prop.Value.GetString();
                }
                else if (string.Equals(prop.Name, "ipAddress", StringComparison.OrdinalIgnoreCase) &&
                         prop.Value.ValueKind == JsonValueKind.String)
                {
                    ipAddress = prop.Value.GetString();
                }
            }

            return new HydratedAuditPayload(
                alertId,
                studentId,
                studentCode,
                studentName,
                severity,
                message,
                occurrenceCount,
                awaySeconds,
                deviceId,
                ipAddress);
        }
        catch (JsonException)
        {
            return new HydratedAuditPayload(Guid.Empty, null, null, null, null, null, 1, null, null, null);
        }
    }

    private static string BuildFallbackHydratedMessage(
        string alertType,
        string? studentCode,
        string? studentName,
        int occurrenceCount,
        int? awayDurationSeconds,
        string? deviceId,
        string? initialDeviceId,
        string? ipAddress)
    {
        var label = FormatStudentLabel(studentCode, studentName);
        if (alertType == "OTP_BRUTE_FORCE")
        {
            return $"Sinh viên {label} nhập sai mã OTP liên tiếp {occurrenceCount} lần.";
        }

        if (alertType == "RESUME_DEVICE_MISMATCH")
        {
            var devDesc = string.IsNullOrWhiteSpace(deviceId)
                ? "không gửi mã thiết bị"
                : $"thiết bị khác ({deviceId}{(string.IsNullOrWhiteSpace(initialDeviceId) ? string.Empty : $", thiết bị ban đầu: {initialDeviceId}")})";
            var ipDesc = string.IsNullOrWhiteSpace(ipAddress) ? string.Empty : $" — IP kiểm toán {ipAddress}";
            return $"Sinh viên {label} vào lại ca thi (/resume) từ {devDesc}{ipDesc}. Vui lòng xác minh trực tiếp tại lớp.";
        }

        if (awayDurationSeconds is > AwayDurationAlertThresholdSeconds)
        {
            return $"Sinh viên {label} rời màn hình làm bài {awayDurationSeconds.Value} giây (lần {occurrenceCount}).";
        }

        return $"Sinh viên {label} đã chuyển tab / mất tiêu điểm {occurrenceCount} lần.";
    }

    private DateTime GetUtcNow() => _timeProvider.GetUtcNow().UtcDateTime;

    private ShiftSecurityState GetOrCreateShiftState(Guid shiftId, DateTime nowUtc)
    {
        if (Interlocked.Increment(ref _operationCounter) % 64 == 0)
        {
            PruneStaleShifts(nowUtc);
        }

        return _shifts.GetOrAdd(shiftId, _ => new ShiftSecurityState(nowUtc));
    }

    private void PruneStaleShifts(DateTime nowUtc)
    {
        var cutoff = nowUtc - ShiftStateTtl;
        foreach (var (shiftId, state) in _shifts)
        {
            DateTime lastTouched;
            lock (state.SyncRoot)
            {
                lastTouched = state.LastTouchedAtUtc;
            }

            if (lastTouched < cutoff && _shifts.TryRemove(shiftId, out var removed))
            {
                removed.HydrationGate.Dispose();
            }
        }
    }

    private static bool IsHoldEligibleStatus(string? status) =>
        string.Equals(status, "JOINED", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase);

    private static string? ExtractReasonFromAuditJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (string.Equals(prop.Name, "reason", StringComparison.OrdinalIgnoreCase) &&
                        prop.Value.ValueKind == JsonValueKind.String)
                    {
                        return NormalizeOptionalText(prop.Value.GetString(), MaxHoldReasonLength);
                    }
                }
            }
        }
        catch (JsonException)
        {
            return null;
        }

        return null;
    }

    private static string? NormalizeDeviceId(string? deviceId) =>
        NormalizeOptionalText(deviceId, MaxDeviceIdLength);

    private static string? NormalizeIpAddress(string? ipAddress) =>
        NormalizeOptionalText(ipAddress, MaxIpAddressLength);

    private static string? NormalizeOptionalText(string? raw, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    private static string FormatStudentLabel(string? studentCode, string? studentName)
    {
        var cleanCode = NormalizeOptionalText(studentCode, 64);
        var cleanName = NormalizeOptionalText(studentName, 160);
        if (!string.IsNullOrWhiteSpace(cleanName) && !string.IsNullOrWhiteSpace(cleanCode))
        {
            return $"{cleanName} ({cleanCode})";
        }

        if (!string.IsNullOrWhiteSpace(cleanName))
        {
            return cleanName;
        }

        if (!string.IsNullOrWhiteSpace(cleanCode))
        {
            return cleanCode;
        }

        return "chưa rõ mã SV";
    }

    private sealed class ShiftSecurityState(DateTime createdAtUtc)
    {
        public object SyncRoot { get; } = new();
        public SemaphoreSlim HydrationGate { get; } = new(1, 1);
        public volatile bool IsHydrated;
        public DateTime LastTouchedAtUtc { get; set; } = createdAtUtc;
        public Dictionary<Guid, ParticipantSecurityState> Participants { get; } = new();
        public LinkedList<InClassSecurityAlertDto> Alerts { get; } = new();
        public Queue<InClassSecurityAlertDto> PendingBroadcasts { get; } = new();

        public ParticipantSecurityState GetOrCreateParticipant(Guid studentId)
        {
            if (!Participants.TryGetValue(studentId, out var state))
            {
                state = new ParticipantSecurityState();
                Participants[studentId] = state;
            }

            return state;
        }

        public void AddAlert(InClassSecurityAlertDto alert, bool queueForBroadcast)
        {
            Alerts.AddFirst(alert);
            while (Alerts.Count > MaxAlertsPerShift)
            {
                Alerts.RemoveLast();
            }

            if (queueForBroadcast)
            {
                while (PendingBroadcasts.Count >= MaxPendingBroadcastsPerShift)
                {
                    PendingBroadcasts.Dequeue();
                }

                PendingBroadcasts.Enqueue(alert);
            }
        }
    }

    private sealed class ParticipantSecurityState
    {
        public int FocusLossCount { get; set; }
        public bool HasTriggeredLongAwayAlert { get; set; }
        public DateTime? LastFocusAlertAtUtc { get; set; }

        public int FailedOtpCount { get; set; }
        public DateTime? LastOtpAlertAtUtc { get; set; }

        public string? InitialDeviceId { get; set; }
        public string? InitialIpAddress { get; set; }
        public DateTime? BoundAtUtc { get; set; }
        public int ResumeMismatchCount { get; set; }
        public DateTime? LastResumeMismatchAtUtc { get; set; }
        public string? LastResumeMismatchSignature { get; set; }

        public InClassParticipantHoldStateDto? HoldState { get; set; }
        public bool HoldModifiedInProcess { get; set; }
    }
}
