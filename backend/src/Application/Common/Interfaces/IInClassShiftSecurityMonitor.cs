using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Common.Interfaces;

/// <summary>
/// Dịch vụ giám sát an ninh theo thời gian thực và quản lý tạm khóa bài làm sinh viên
/// cho Ca thi trong lớp (MF-05), không phát sinh Migration DB và hỗ trợ khôi phục trạng thái
/// giữ bài (Cold-Start Hydration) từ bảng AuditLogs khi tiến trình khởi động lại.
/// </summary>
public interface IInClassShiftSecurityMonitor
{
    public const int MaxDeviceIdLength = 128;
    public const int MaxAuditIpAddressLength = 45;

    public static string? SanitizeAuditIpAddress(string? ipAddress)
    {
        if (string.IsNullOrWhiteSpace(ipAddress))
        {
            return null;
        }

        var trimmed = ipAddress.Trim();
        return trimmed.Length <= MaxAuditIpAddressLength
            ? trimmed
            : trimmed[..MaxAuditIpAddressLength];
    }

    public static string? SanitizeDeviceId(string? deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId))
        {
            return null;
        }

        var trimmed = deviceId.Trim();
        return trimmed.Length <= MaxDeviceIdLength
            ? trimmed
            : trimmed[..MaxDeviceIdLength];
    }

    InClassSecurityAlertDto? RecordFocusIncident(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string eventType,
        int clientFocusLossCount,
        int awayDurationSeconds,
        string? ipAddress);

    InClassSecurityAlertDto? RecordFocusIncident(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string eventType,
        int clientFocusLossCount,
        int awayDurationSeconds,
        string? ipAddress,
        out int effectiveOccurrenceCount);

    InClassSecurityAlertDto? RecordFailedOtpAttempt(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string? ipAddress);

    void ResetFailedOtpAttempts(Guid shiftId, Guid studentId);

    bool RecordOrVerifyDeviceOnEnter(
        Guid shiftId,
        Guid studentId,
        string? deviceId,
        string? ipAddress);

    InClassSecurityAlertDto? VerifyDeviceOnResume(
        Guid shiftId,
        Guid studentId,
        string? studentCode,
        string? studentName,
        string? deviceId,
        string? ipAddress);

    InClassParticipantHoldStateDto SetParticipantHold(
        Guid shiftId,
        Guid studentId,
        bool isOnHold,
        string? reason,
        Guid actorUserId);

    InClassParticipantHoldStateDto? GetParticipantHold(Guid shiftId, Guid studentId);

    bool IsParticipantOnHold(Guid shiftId, Guid studentId, out string? reason);

    IReadOnlyList<InClassParticipantHoldStateDto> GetHeldParticipants(Guid shiftId);

    void ClearShiftHolds(Guid shiftId);

    void ClearParticipantHold(Guid shiftId, Guid studentId);

    IReadOnlyList<InClassSecurityAlertDto> GetAlerts(Guid shiftId);

    IReadOnlyList<InClassSecurityAlertDto> DrainPendingBroadcastAlerts(Guid shiftId);

    Task EnsureShiftHydratedAsync(
        IApplicationDbContext context,
        Guid shiftId,
        CancellationToken cancellationToken = default);
}
