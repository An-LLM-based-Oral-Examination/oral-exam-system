using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;

public sealed record PublishSessionGradesCommand(
    Guid SessionId,
    Guid OfficerUserId) : IRequest<Result<PublishSessionGradesResponseDto>>;
