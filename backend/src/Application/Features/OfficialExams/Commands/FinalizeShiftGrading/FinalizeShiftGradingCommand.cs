using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;

public sealed record FinalizeShiftGradingCommand(
    Guid ActorUserId,
    Guid ShiftId) : IRequest<Result<FinalizeShiftGradingResponseDto>>;
