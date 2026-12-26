using System;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;

public sealed class CreateAudioUploadAuthorizationCommandHandler(
    IApplicationDbContext context,
    IStorageService storageService,
    TimeProvider? clock = null,
    ILogger<CreateAudioUploadAuthorizationCommandHandler>? logger = null)
    : IRequestHandler<CreateAudioUploadAuthorizationCommand, Result<OfficialExamAudioUploadAuthorizationResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<OfficialExamAudioUploadAuthorizationResponse>> Handle(
        CreateAudioUploadAuthorizationCommand request,
        CancellationToken cancellationToken)
    {
        if (request.TicketId == Guid.Empty)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        // Khóa nguyên tử theo TicketId trước khi xóa bản nháp R2 và ghi dấu KIOSK_AUDIO_UPLOAD_AUTHORIZED
        // để triệt tiêu TOCTOU giữa CreateAudioUploadAuthorization và SealOfficialExamAudio.
        var prepResult = await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .AsNoTracking()
                    .Include(x => x.Student)
                    .Include(x => x.Shift)
                    .FirstOrDefaultAsync(x => x.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<string>.Failure(OfficialExamErrors.TicketNotFound);
                }

                if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
                {
                    return Result<string>.Failure(OfficialExamErrors.Forbidden);
                }

                var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true);
                if (deviceError is not null)
                {
                    return Result<string>.Failure(deviceError);
                }

                if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
                {
                    return Result<string>.Failure(OfficialExamErrors.TicketLocked);
                }

                if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<string>.Failure(OfficialExamErrors.TicketNotInProgress);
                }

                var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, request.AtUtc, ticket);
                if (shiftWindowError is not null)
                {
                    return Result<string>.Failure(shiftWindowError);
                }

                if (ticket.ExamDeadlineUtc.HasValue)
                {
                    var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
                        ?? TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value);
                    if (TicketSectionClockHelper.AsUtc(request.AtUtc) > effectiveExamDeadline.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds))
                    {
                        return Result<string>.Failure(OfficialExamErrors.SectionLocked);
                    }
                }

                if (ticket.AudioVerifiedAt.HasValue)
                {
                    return Result<string>.Failure(OfficialExamErrors.AudioAlreadySealed);
                }

                if (string.IsNullOrWhiteSpace(ticket.Student.StudentCode))
                {
                    return Result<string>.Failure(OfficialExamErrors.StudentNotFound);
                }

                var key = OfficialExamAudioObjectKey.Create(
                    ticket.ShiftId,
                    ticket.Id,
                    ticket.SeatNumber,
                    ticket.Student.StudentCode);

                // Cùng lý do như audio từng câu hỏi: key bất biến + presigned PUT kèm If-None-Match: * sẽ trả 412
                // khi object của lần ghi âm trước còn tồn tại, làm lần nộp lại thất bại vì SHA-256 không khớp.
                // Vé chưa có AudioVerifiedAt thì object hiện tại chỉ là bản nháp tạm, xoá trong khóa trước khi cấp URL mới.
                await storageService.DeleteObjectAsync(key, ct);

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId,
                    Action = "KIOSK_AUDIO_UPLOAD_AUTHORIZED",
                    EntityName = "student_exam_tickets",
                    EntityId = ticket.Id,
                    NewValues = JsonSerializer.Serialize(new { objectKey = key }),
                    CreatedAt = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime)
                });
                await context.SaveChangesAsync(ct);

                return Result<string>.Success(key);
            },
            cancellationToken);

        if (!prepResult.IsSuccess)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(prepResult.Error);
        }

        var objectKey = prepResult.Value;
        var expiresIn = TimeSpan.FromMinutes(OfficialExamRules.AudioUploadUrlLifetimeMinutes);
        try
        {
            var upload = string.IsNullOrWhiteSpace(request.ExpectedSha256Base64)
                ? await storageService.CreatePresignedUploadUrlAsync(
                    objectKey,
                    "audio/webm",
                    expiresIn,
                    cancellationToken)
                : await storageService.CreatePresignedUploadUrlAsync(
                    objectKey,
                    "audio/webm",
                    expiresIn,
                    request.ExpectedSha256Base64,
                    cancellationToken);

            return Result<OfficialExamAudioUploadAuthorizationResponse>.Success(new(
                upload.ObjectKey,
                Path.GetFileName(upload.ObjectKey),
                upload.UploadUrl,
                upload.ExpiresAt,
                upload.RequiredHeaders));
        }
        catch (ArgumentException ex)
        {
            logger?.LogWarning(ex, "Không thể cấp liên kết tải lên âm thanh cho vé {TicketId}.", request.TicketId);
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(
                "UNPROCESSABLE: Không thể khởi tạo liên kết tải lên tệp âm thanh. Vui lòng kiểm tra thông tin tệp và thử lại.");
        }
    }
}
