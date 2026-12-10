using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;

public sealed record MarkAbsentTicketsCommand(
    Guid ActorUserId,
    Guid ShiftId,
    string? Reason = null) : IRequest<Result<MarkAbsentTicketsResponseDto>>;
