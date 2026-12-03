using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;

public sealed record ConsumeSlotAudioPlayCommand(
    Guid ActorUserId,
    Guid TicketId,
    Guid SlotId,
    Guid? ClientAttemptId = null,
    string? DeviceId = null,
    string? KioskSessionToken = null) : IRequest<Result<ConsumeSlotAudioPlayResponse>>;
