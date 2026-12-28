using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.RescheduleTicketForMakeup;

public sealed record RescheduleTicketForMakeupCommand(
    Guid ActorUserId,
    string? ActorRole,
    Guid TicketId,
    Guid TargetShiftId,
    string Reason,
    int? SeatNumber = null) : IRequest<Result<RescheduleTicketForMakeupResponse>>;
