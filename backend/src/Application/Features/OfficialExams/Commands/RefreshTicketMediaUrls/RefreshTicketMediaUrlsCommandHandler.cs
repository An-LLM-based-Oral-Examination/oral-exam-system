using System;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;

/// <summary>
/// Làm mới danh sách Presigned GET URL (TTL = 5 phút) từ Private R2 bucket cho Lobby Pre-Cache / Reconnect trên Kiosk (MF-04 v4.1).
/// </summary>
public sealed class RefreshTicketMediaUrlsCommandHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null,
    TimeProvider? clock = null)
    : IRequestHandler<RefreshTicketMediaUrlsCommand, Result<RefreshTicketMediaUrlsResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<RefreshTicketMediaUrlsResponse>> Handle(
        RefreshTicketMediaUrlsCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId
            || ticket.Student.Role != UserRole.Student
            || !ticket.Student.IsActive)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true, requiresExamAccess: true);
        if (deviceError is not null)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        var isLobbyScheduledTicket = string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.Ordinal);
        if (!isLobbyScheduledTicket && !string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        if (ticket.Shift.StartTime != default && nowUtc < TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime))
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
        }

        if (isLobbyScheduledTicket)
        {
            if (!ticket.Shift.IsExamPublished || !ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
            {
                return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
            }

            if (ticket.Shift.EndTime != default && nowUtc >= TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime))
            {
                return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ShiftClosed);
            }
        }
        else
        {
            var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
            if (shiftWindowError is not null)
            {
                return Result<RefreshTicketMediaUrlsResponse>.Failure(shiftWindowError);
            }

            if (!ticket.Shift.IsExamPublished
                || !string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
            {
                return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
            }
        }

        if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
        {
            return Result<RefreshTicketMediaUrlsResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
        }

        var bundle = await TicketMediaPreCacheHelper.BuildForExamSetAsync(
            context,
            storageService,
            ticket.SessionSet.ExamSetId,
            cancellationToken);

        return Result<RefreshTicketMediaUrlsResponse>.Success(new RefreshTicketMediaUrlsResponse(
            TicketId: ticket.Id,
            ServerUtcNow: nowUtc,
            MediaPreCache: bundle.MediaPreCache));
    }
}
