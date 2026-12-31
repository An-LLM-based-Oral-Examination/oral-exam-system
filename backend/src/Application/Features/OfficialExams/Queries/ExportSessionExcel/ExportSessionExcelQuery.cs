using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.ExportSessionExcel;

public sealed record ExportSessionExcelQuery(
    Guid SessionId,
    Guid ActorUserId,
    string? ActorRole = null) : IRequest<Result<ExportShiftFileResponseDto>>;
