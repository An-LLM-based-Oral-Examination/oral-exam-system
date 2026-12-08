using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetTicketCheckInPhotoUrl;

public sealed record GetTicketCheckInPhotoUrlQuery(
    Guid ActorUserId,
    Guid TicketId) : IRequest<Result<TicketCheckInPhotoUrlResponse>>;
