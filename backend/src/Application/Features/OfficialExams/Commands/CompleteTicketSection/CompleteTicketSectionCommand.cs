using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;

public sealed record CompleteTicketSectionCommand(
    Guid ActorUserId,
    Guid TicketId,
    Guid SectionId,
    string Reason,
    bool ConfirmUnanswered,
    string? DeviceId,
    string? KioskSessionToken,
    DateTimeOffset? OfflineCompletedAtUtc = null) : IRequest<Result<CompleteTicketSectionResponse>>;
