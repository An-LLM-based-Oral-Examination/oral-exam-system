using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetTicketCheckInPhotoUrl;

public sealed class GetTicketCheckInPhotoUrlQueryHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null,
    ILogger<GetTicketCheckInPhotoUrlQueryHandler>? logger = null)
    : IRequestHandler<GetTicketCheckInPhotoUrlQuery, Result<TicketCheckInPhotoUrlResponse>>
{
    public static readonly TimeSpan PresignedUrlTtl = TimeSpan.FromMinutes(5);

    private readonly ILogger<GetTicketCheckInPhotoUrlQueryHandler> _logger =
        logger ?? NullLogger<GetTicketCheckInPhotoUrlQueryHandler>.Instance;

    public async Task<Result<TicketCheckInPhotoUrlResponse>> Handle(
        GetTicketCheckInPhotoUrlQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "FORBIDDEN: TICKET_ACCESS_DENIED — Không xác định được danh tính người truy xuất ảnh xác thực điểm danh.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null
            || actor.Role is not (UserRole.Student
                or UserRole.Proctor
                or UserRole.ExaminationOfficer
                or UserRole.Lecturer))
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "FORBIDDEN: TICKET_ACCESS_DENIED — Bạn không có quyền truy xuất ảnh xác thực điểm danh của vé thi này.");
        }

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Shift)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                $"NOT_FOUND: TICKET_NOT_FOUND — {OfficialExamErrors.TicketNotFound}");
        }

        var authorized = actor.Role switch
        {
            UserRole.Student => ticket.StudentId == actor.Id,
            UserRole.Proctor => ticket.Shift is not null && ticket.Shift.ProctorUserId == actor.Id,
            UserRole.ExaminationOfficer => true,
            UserRole.Lecturer => (ticket.Shift is not null
                    && (ticket.Shift.ExaminerUserId == actor.Id || ticket.Shift.ProctorUserId == actor.Id))
                || await context.AppealRequests
                    .AsNoTracking()
                    .AnyAsync(
                        a => a.TicketId == ticket.Id
                            && a.AssignedTo == actor.Id
                            && (a.Status == AppealStatus.AssignedToLecturer
                                || a.Status == AppealStatus.RegradedByLecturer
                                || a.Status == AppealStatus.Approved
                                || a.Status == AppealStatus.Rejected),
                        cancellationToken),
            _ => false
        };

        if (!authorized)
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "FORBIDDEN: TICKET_ACCESS_DENIED — Bạn không có quyền xem ảnh xác thực điểm danh của thí sinh này.");
        }

        if (string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey))
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "NOT_FOUND: CHECK_IN_PHOTO_NOT_FOUND — Vé thi chưa có ảnh xác thực điểm danh.");
        }

        if (storageService is null)
        {
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "STORAGE_UNAVAILABLE: STORAGE_UNAVAILABLE — Dịch vụ lưu trữ R2 chưa được cấu hình.");
        }

        try
        {
            var presigned = await storageService.CreatePresignedDownloadUrlAsync(
                ticket.CheckInPhotoObjectKey,
                PresignedUrlTtl,
                cancellationToken);

            return Result<TicketCheckInPhotoUrlResponse>.Success(
                new TicketCheckInPhotoUrlResponse(
                    TicketId: ticket.Id,
                    PreviewUrl: presigned.DownloadUrl,
                    ExpiresAtUtc: presigned.ExpiresAt,
                    CapturedAtUtc: ticket.CheckInPhotoCapturedAt,
                    Sha256: ticket.CheckInPhotoSha256));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(
                ex,
                "Không thể tạo liên kết presigned GET cho ảnh điểm danh TicketId={TicketId}, ObjectKey={ObjectKey}.",
                ticket.Id,
                ticket.CheckInPhotoObjectKey);
            return Result<TicketCheckInPhotoUrlResponse>.Failure(
                "STORAGE_UNAVAILABLE: STORAGE_UNAVAILABLE — Dịch vụ lưu trữ R2 tạm thời không khả dụng.");
        }
    }
}
