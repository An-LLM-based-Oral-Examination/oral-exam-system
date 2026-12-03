using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;

public sealed record CompleteTicketSlotCommand(
    Guid ActorUserId,
    Guid TicketId,
    Guid SlotId,
    string Reason,
    bool ConfirmUnanswered,
    string? DeviceId,
    string? KioskSessionToken) : IRequest<Result<CompleteTicketSlotResponse>>;
