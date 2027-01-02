using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;

public sealed partial class UploadTicketCheckInPhotoCommandHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null,
    TimeProvider? clock = null,
    ILogger<UploadTicketCheckInPhotoCommandHandler>? logger = null,
    KioskSecurityOptions? kioskSecurityOptions = null)
    : IRequestHandler<UploadTicketCheckInPhotoCommand, Result<UploadTicketCheckInPhotoResponse>>
{
    public const int MaxPhotoBytes = 1_048_576;
    public static readonly TimeSpan PresignedUrlTtl = TimeSpan.FromMinutes(5);

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly ILogger<UploadTicketCheckInPhotoCommandHandler> _logger =
        logger ?? NullLogger<UploadTicketCheckInPhotoCommandHandler>.Instance;
    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();

    [GeneratedRegex("[^A-Za-z0-9_-]", RegexOptions.CultureInvariant)]
    private static partial Regex SafeStudentCodeCharacters();

    public async Task<Result<UploadTicketCheckInPhotoResponse>> Handle(
        UploadTicketCheckInPhotoCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "FORBIDDEN: TICKET_ACCESS_DENIED — Không xác định được danh tính thí sinh.");
        }

        if (_kioskSecurityOptions.EnforceMinimumVersion
            && !KioskVersionPolicy.IsSupported(request.KioskVersion, _kioskSecurityOptions.MinimumSupportedVersion))
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion));
        }

        if (request.PhotoStream is null || request.FileSizeBytes <= 0)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "BAD_REQUEST: CHECK_IN_PHOTO_REQUIRED — Không tìm thấy tệp ảnh xác thực hoặc tệp rỗng.");
        }

        if (request.FileSizeBytes > MaxPhotoBytes)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "PAYLOAD_TOO_LARGE: PAYLOAD_TOO_LARGE — Ảnh xác thực vượt quá dung lượng tối đa 1 MB.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role != UserRole.Student)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "FORBIDDEN: TICKET_ACCESS_DENIED — Chỉ thí sinh đang hoạt động mới được tải ảnh xác thực điểm danh.");
        }

        var snapshotTicket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (snapshotTicket is null)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                $"NOT_FOUND: TICKET_NOT_FOUND — {OfficialExamErrors.TicketNotFound}");
        }

        var precheckError = await ValidateTicketEligibilityAsync(
            snapshotTicket,
            actor.Id,
            request.DeviceId,
            request.KioskSessionToken,
            cancellationToken);
        if (precheckError is not null)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(precheckError);
        }

        var (bytes, readError) = await ReadBoundedBytesAsync(request.PhotoStream, cancellationToken);
        if (readError is not null)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(readError);
        }

        if (!TryDetectAllowedImageFormat(bytes!, out var extension, out var contentType))
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "UNSUPPORTED_MEDIA_TYPE: UNSUPPORTED_IMAGE_MEDIA_TYPE — Chỉ chấp nhận ảnh định dạng JPEG hoặc WebP hợp lệ.");
        }

        if (storageService is null)
        {
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "STORAGE_UNAVAILABLE: STORAGE_UNAVAILABLE — Dịch vụ lưu trữ R2 chưa được cấu hình.");
        }

        var sha256 = Convert.ToHexString(SHA256.HashData(bytes!)).ToLowerInvariant();
        var safeStudentCode = SanitizeStudentCode(snapshotTicket.Student?.StudentCode);
        var uploadId = Guid.NewGuid().ToString("N");
        var objectKey = $"official-exams/shifts/{snapshotTicket.ShiftId:D}/check-in/{snapshotTicket.SeatNumber:D2}_{safeStudentCode}_{snapshotTicket.Id:N}_{uploadId}.{extension}";

        var uploadedToStorage = false;
        StoragePresignedDownloadResult presigned;
        try
        {
            using var uploadStream = new MemoryStream(bytes!, writable: false);
            await storageService.UploadFileAsync(uploadStream, objectKey, contentType);
            uploadedToStorage = true;
            presigned = await storageService.CreatePresignedDownloadUrlAsync(objectKey, PresignedUrlTtl, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            if (uploadedToStorage)
            {
                await TryDeleteBestEffortAsync(objectKey, cancellationToken);
            }

            _logger.LogError(
                ex,
                "Không thể tải ảnh điểm danh cho TicketId={TicketId}, ObjectKey={ObjectKey} lên kho lưu trữ R2.",
                request.TicketId,
                objectKey);
            return Result<UploadTicketCheckInPhotoResponse>.Failure(
                "STORAGE_UNAVAILABLE: STORAGE_UNAVAILABLE — Dịch vụ lưu trữ R2 tạm thời không khả dụng.");
        }

        var capturedAtUtc = _clock.GetUtcNow().UtcDateTime;
        string? previousObjectKey = null;
        var shouldCleanupUploadedKey = false;

        Result<UploadTicketCheckInPhotoResponse> persistResult;
        try
        {
            persistResult = await context.ExecuteTicketDecisionAsync(
                request.TicketId,
                async ct =>
                {
                    var ticket = await context.StudentExamTickets
                        .Include(t => t.Shift)
                        .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                    if (ticket is null)
                    {
                        shouldCleanupUploadedKey = true;
                        return Result<UploadTicketCheckInPhotoResponse>.Failure(
                            $"NOT_FOUND: TICKET_NOT_FOUND — {OfficialExamErrors.TicketNotFound}");
                    }

                    var lockedCheckError = await ValidateTicketEligibilityAsync(
                        ticket,
                        actor.Id,
                        request.DeviceId,
                        request.KioskSessionToken,
                        ct);
                    if (lockedCheckError is not null)
                    {
                        shouldCleanupUploadedKey = true;
                        return Result<UploadTicketCheckInPhotoResponse>.Failure(lockedCheckError);
                    }

                    previousObjectKey = ticket.CheckInPhotoObjectKey;
                    ticket.CheckInPhotoObjectKey = objectKey;
                    ticket.CheckInPhotoSha256 = sha256;
                    ticket.CheckInPhotoCapturedAt = capturedAtUtc;
                    if (string.Equals(ticket.DirectCheckInVerificationStatus, DirectCheckInVerificationStatus.Pending, StringComparison.Ordinal))
                    {
                        ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.None;
                        ticket.DirectCheckInVerificationRequestedAt = null;
                        ticket.DirectCheckInVerificationReason = null;
                    }

                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actor.Id,
                        Action = "TICKET_CHECK_IN_PHOTO_CAPTURED",
                        EntityName = "student_exam_tickets",
                        EntityId = ticket.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            ticketId = ticket.Id,
                            sha256,
                            capturedAtUtc,
                            contentType,
                            sizeBytes = bytes!.LongLength
                        }),
                        CreatedAt = capturedAtUtc
                    });

                    await context.SaveChangesAsync(ct);

                    return Result<UploadTicketCheckInPhotoResponse>.Success(
                        new UploadTicketCheckInPhotoResponse(
                            TicketId: ticket.Id,
                            HasCheckInPhoto: true,
                            CapturedAtUtc: capturedAtUtc,
                            Sha256: sha256,
                            PreviewUrl: presigned.DownloadUrl,
                            PreviewExpiresAtUtc: presigned.ExpiresAt,
                            ContentType: contentType,
                            SizeBytes: bytes!.LongLength));
                },
                cancellationToken);
        }
        catch
        {
            await TryDeleteBestEffortAsync(objectKey, CancellationToken.None);
            throw;
        }

        if (shouldCleanupUploadedKey || !persistResult.IsSuccess)
        {
            await TryDeleteBestEffortAsync(objectKey, cancellationToken);
        }
        else if (!string.IsNullOrWhiteSpace(previousObjectKey)
            && !string.Equals(previousObjectKey, objectKey, StringComparison.Ordinal))
        {
            await TryDeleteBestEffortAsync(previousObjectKey, cancellationToken);
        }

        return persistResult;
    }

    private async Task<string?> ValidateTicketEligibilityAsync(
        StudentExamTicket ticket,
        Guid actorId,
        string? deviceId,
        string? kioskSessionToken,
        CancellationToken cancellationToken)
    {
        if (ticket.StudentId != actorId)
        {
            return "FORBIDDEN: TICKET_ACCESS_DENIED — Bạn không có quyền tải ảnh điểm danh cho vé thi của thí sinh khác.";
        }

        if (ticket.Shift is not null)
        {
            if (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
            {
                return "CONFLICT: SHIFT_CLOSED — Ca thi đã kết thúc hoặc bị hủy, không thể tải ảnh xác thực điểm danh.";
            }

            var nowUtc = _clock.GetUtcNow().UtcDateTime;
            if (ticket.Shift.EndTime != default && nowUtc >= OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime))
            {
                return "CONFLICT: SHIFT_CLOSED — Ca thi đã quá giờ kết thúc, không thể tải ảnh xác thực điểm danh.";
            }

            if (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
            {
                if (ticket.Shift.StartTime != default)
                {
                    if (nowUtc < ExamShiftWindow.AttendanceOpensAtUtc(ticket.Shift))
                    {
                        return OfficialExamErrors.AttendanceWindowNotOpen;
                    }

                    if (nowUtc > ExamShiftWindow.AttendanceClosesAtUtc(ticket.Shift))
                    {
                        return OfficialExamErrors.AttendanceWindowClosed;
                    }
                }
            }
            else
            {
                if (ticket.Shift.StartTime != default && nowUtc < ExamShiftWindow.AttendanceOpensAtUtc(ticket.Shift))
                {
                    return OfficialExamErrors.AttendanceWindowNotOpen;
                }

                if (!ExamShiftWindow.ContainsPreShiftCheckInWindow(ticket.Shift, nowUtc))
                {
                    return "CONFLICT: SHIFT_NOT_OPEN — Ca thi chưa tới giờ mở điểm danh (từ 15 phút trước giờ bắt đầu), không thể tải ảnh xác thực điểm danh.";
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(ticket.DeviceId) || !string.IsNullOrWhiteSpace(deviceId))
        {
            var hasNormalizedDeviceId = OfficialExamDeviceGuard.TryNormalizeDeviceId(deviceId, out var normalizedDeviceId);
            if (string.IsNullOrWhiteSpace(ticket.DeviceId)
                && hasNormalizedDeviceId
                && await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
                    context, ticket, normalizedDeviceId, isSealedRetry: false, cancellationToken))
            {
                return OfficialExamErrors.DeviceMismatch;
            }

            var isPreCheckBeforeDeviceLock = string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase)
                && string.IsNullOrWhiteSpace(ticket.DeviceId);

            var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                ticket,
                deviceId,
                kioskSessionToken,
                requireSessionToken: !isPreCheckBeforeDeviceLock && !string.IsNullOrWhiteSpace(ticket.DeviceSessionTokenHash),
                requireBoundDevice: false,
                allowUnlockedPendingRebind: true);
            if (deviceError is not null)
            {
                return deviceError;
            }

            if (string.IsNullOrWhiteSpace(ticket.DeviceId) && hasNormalizedDeviceId)
            {
                var deviceInUse = await OfficialExamDeviceBindingPolicy.HasConflictingBindingAsync(
                    context, ticket, normalizedDeviceId, cancellationToken);
                if (deviceInUse)
                {
                    return OfficialExamErrors.DeviceInUseOtherTicket;
                }
            }
        }

        if (ticket.IsLocked
            || ticket.Status is not (ExamTicketStatus.Scheduled or ExamTicketStatus.InProgress))
        {
            return "CONFLICT: TICKET_CHECK_IN_PHOTO_LOCKED — Vé thi đã nộp bài hoặc bị khóa, không thể tải ảnh xác thực điểm danh.";
        }

        if (ticket.ExamStartedAt.HasValue
            && !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey))
        {
            return "CONFLICT: TICKET_CHECK_IN_PHOTO_LOCKED — Bài thi đã bắt đầu và ảnh xác thực điểm danh gốc đã được niêm phong, không thể ghi đè.";
        }

        return null;
    }

    private static async Task<(byte[]? Bytes, string? Error)> ReadBoundedBytesAsync(
        Stream stream,
        CancellationToken cancellationToken)
    {
        if (stream.CanSeek)
        {
            stream.Position = 0;
        }

        using var memoryStream = new MemoryStream();
        var buffer = new byte[81920];
        var totalRead = 0;
        const int maxBytesToRead = MaxPhotoBytes + 1;

        while (totalRead < maxBytesToRead)
        {
            var remaining = Math.Min(buffer.Length, maxBytesToRead - totalRead);
            var read = await stream.ReadAsync(buffer.AsMemory(0, remaining), cancellationToken);
            if (read == 0)
            {
                break;
            }

            memoryStream.Write(buffer, 0, read);
            totalRead += read;
        }

        if (totalRead == 0)
        {
            return (null, "BAD_REQUEST: CHECK_IN_PHOTO_REQUIRED — Không tìm thấy tệp ảnh xác thực hoặc tệp rỗng.");
        }

        if (totalRead > MaxPhotoBytes)
        {
            return (null, "PAYLOAD_TOO_LARGE: PAYLOAD_TOO_LARGE — Ảnh xác thực vượt quá dung lượng tối đa 1 MB.");
        }

        return (memoryStream.ToArray(), null);
    }

    internal static bool TryDetectAllowedImageFormat(
        byte[] bytes,
        out string extension,
        out string contentType)
    {
        if (bytes.Length >= 3
            && bytes[0] == 0xFF
            && bytes[1] == 0xD8
            && bytes[2] == 0xFF)
        {
            extension = "jpg";
            contentType = "image/jpeg";
            return true;
        }

        if (bytes.Length >= 12
            && bytes[0] == 0x52
            && bytes[1] == 0x49
            && bytes[2] == 0x46
            && bytes[3] == 0x46
            && bytes[8] == 0x57
            && bytes[9] == 0x45
            && bytes[10] == 0x42
            && bytes[11] == 0x50)
        {
            extension = "webp";
            contentType = "image/webp";
            return true;
        }

        extension = string.Empty;
        contentType = string.Empty;
        return false;
    }

    private static string SanitizeStudentCode(string? rawStudentCode)
    {
        if (string.IsNullOrWhiteSpace(rawStudentCode))
        {
            return "UNKNOWN";
        }

        var sanitized = SafeStudentCodeCharacters().Replace(rawStudentCode.Trim(), string.Empty);
        return string.IsNullOrWhiteSpace(sanitized) ? "UNKNOWN" : sanitized;
    }

    private async Task TryDeleteBestEffortAsync(string objectKey, CancellationToken cancellationToken)
    {
        if (storageService is null)
        {
            return;
        }

        try
        {
            await storageService.DeleteObjectAsync(objectKey, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(
                ex,
                "Không thể dọn đối tượng ảnh điểm danh cũ {ObjectKey} trên kho lưu trữ R2 (best-effort).",
                objectKey);
        }
    }
}
