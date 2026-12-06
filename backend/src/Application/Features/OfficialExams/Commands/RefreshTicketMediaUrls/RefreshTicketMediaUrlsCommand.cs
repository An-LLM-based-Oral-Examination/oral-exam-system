using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;

public sealed record RefreshTicketMediaUrlsCommand(
    Guid ActorUserId,
    Guid TicketId,
    string? DeviceId = null,
    string? KioskSessionToken = null) : IRequest<Result<RefreshTicketMediaUrlsResponse>>;
