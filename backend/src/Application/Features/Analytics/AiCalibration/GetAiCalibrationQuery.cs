using System;
using MediatR;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

public sealed record GetAiCalibrationQuery(
    Guid ActorUserId,
    string? ActorRole,
    Guid? SemesterId = null,
    Guid? CourseId = null,
    string? Scope = null) : IRequest<AiCalibrationResponseDto>;
