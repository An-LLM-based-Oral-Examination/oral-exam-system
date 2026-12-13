using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;

public sealed class CreateAudioUploadAuthorizationCommandHandler(
    IApplicationDbContext context,
    IStorageService storageService)
    : IRequestHandler<CreateAudioUploadAuthorizationCommand, Result<OfficialExamAudioUploadAuthorizationResponse>>
{
    public async Task<Result<OfficialExamAudioUploadAuthorizationResponse>> Handle(
        CreateAudioUploadAuthorizationCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(x => x.Student)
            .Include(x => x.Shift)
            .FirstOrDefaultAsync(x => x.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
        if (deviceError is not null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status) || !ExamShiftWindow.ContainsWithSubmissionGrace(ticket.Shift, request.AtUtc))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
        }

        if (ticket.ExamDeadlineUtc.HasValue)
        {
            var effectiveExamDeadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
                ?? TicketSectionClockHelper.AsUtc(ticket.ExamDeadlineUtc.Value);
            if (TicketSectionClockHelper.AsUtc(request.AtUtc) > effectiveExamDeadline.AddSeconds(OfficialExamRules.SectionSubmissionGraceSeconds))
            {
                return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.SectionLocked);
            }
        }

        if (ticket.AudioVerifiedAt.HasValue)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.AudioAlreadySealed);
        }

        if (string.IsNullOrWhiteSpace(ticket.Student.StudentCode))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.StudentNotFound);
        }

        var objectKey = OfficialExamAudioObjectKey.Create(
            ticket.ShiftId,
            ticket.Id,
            ticket.SeatNumber,
            ticket.Student.StudentCode);

        // Cùng lý do như audio từng câu hỏi: key bất biến + presigned PUT kèm If-None-Match: * sẽ trả 412
        // khi object của lần ghi âm trước còn tồn tại, làm lần nộp lại thất bại vì SHA-256 không khớp.
        // Vé chưa có AudioVerifiedAt thì object hiện tại chỉ là bản nháp tạm, xoá trước khi cấp URL mới.
        await storageService.DeleteObjectAsync(objectKey, cancellationToken);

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
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure($"UNPROCESSABLE: {ex.Message}");
        }
    }
}
