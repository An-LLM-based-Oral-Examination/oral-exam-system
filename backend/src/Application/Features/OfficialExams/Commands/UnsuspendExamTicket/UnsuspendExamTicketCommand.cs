using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;

public sealed record UnsuspendExamTicketCommand(
    Guid ActorUserId,
    Guid TicketId,
    string Reason,
    bool ReopenForExam = false) : IRequest<Result<UnsuspendExamTicketResponseDto>>;
