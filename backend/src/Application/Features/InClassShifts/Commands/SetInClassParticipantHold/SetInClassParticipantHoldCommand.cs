using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Commands.SetInClassParticipantHold;

public sealed record SetInClassParticipantHoldCommand(
    Guid ActorUserId,
    Guid ShiftId,
    Guid StudentId,
    bool IsOnHold,
    string? Reason = null,
    string? IpAddress = null
) : IRequest<Result<InClassParticipantHoldStateDto>>;
