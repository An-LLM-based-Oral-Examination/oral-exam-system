using System;
using MediatR;

namespace OralExamination.Application.Features.Analytics.AiCalibration;

public sealed record ExportGoldenCalibrationSetQuery(
    Guid ActorUserId,
    string? ActorRole,
    Guid? SemesterId = null,
    Guid? CourseId = null,
    string? Scope = null,
    int MaxItems = 200) : IRequest<GoldenCalibrationExportDto>;
