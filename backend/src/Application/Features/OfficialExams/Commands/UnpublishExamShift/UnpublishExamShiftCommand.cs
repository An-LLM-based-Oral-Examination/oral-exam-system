using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.UnpublishExamShift;

public sealed record UnpublishExamShiftCommand(
    Guid ShiftId,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<UnpublishExamShiftResponse>>;
