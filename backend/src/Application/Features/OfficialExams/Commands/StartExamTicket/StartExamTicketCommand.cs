using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;

public sealed record StartExamTicketCommand(
    Guid ActorUserId,
    Guid TicketId,
    DateTime AtUtc,
    string? DeviceId,
    string? KioskSessionToken) : IRequest<Result<StartExamTicketResponse>>;

public sealed record StartExamTicketResponse(
    Guid TicketId,
    DateTime ExamStartedAt,
    DateTime? ExamDeadlineUtc,
    Guid? ActiveSectionId,
    Guid? ActiveSlotId,
    DateTime? ActiveSlotDeadlineUtc,
    bool AutoSubmittedOnTimeout);

public sealed class StartExamTicketCommandHandler(
    IApplicationDbContext context)
    : IRequestHandler<StartExamTicketCommand, Result<StartExamTicketResponse>>
{
    public async Task<Result<StartExamTicketResponse>> Handle(
        StartExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        var actorIsStudent = request.ActorUserId != Guid.Empty && await context.Users
            .AsNoTracking()
            .AnyAsync(user => user.Id == request.ActorUserId && user.IsActive && user.Role == UserRole.Student, cancellationToken);
        if (!actorIsStudent)
        {
            return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(item => item.Shift)
                    .FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
                if (ticket is null)
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.TicketNotFound);
                }
                if (ticket.StudentId != request.ActorUserId)
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
                }
                if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<StartExamTicketResponse>.Failure(
                        "CONFLICT: PROCTOR_ATTENDANCE_REQUIRED — Giám thị chưa điểm danh cho vé thi này.");
                }
                if (!ticket.Shift.IsExamPublished
                    || !string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
                }

                var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    ticket,
                    request.DeviceId,
                    request.KioskSessionToken,
                    requireSessionToken: true,
                    requireBoundDevice: true);
                if (deviceError is not null)
                {
                    return Result<StartExamTicketResponse>.Failure(deviceError);
                }

                var nowUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
                var outcome = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                    context,
                    ticket,
                    ticket.Shift,
                    nowUtc,
                    ct);
                var activeSlot = outcome.SlotStates?.FirstOrDefault(slot => slot.SlotId == outcome.ActiveSlotId);

                return Result<StartExamTicketResponse>.Success(new StartExamTicketResponse(
                    ticket.Id,
                    ticket.ExamStartedAt ?? nowUtc,
                    ticket.ExamDeadlineUtc,
                    outcome.ActiveSectionId,
                    activeSlot?.SlotId,
                    activeSlot?.DeadlineUtc,
                    outcome.AutoSubmittedOnTimeout));
            },
            cancellationToken);
    }
}
