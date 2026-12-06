using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;

public sealed record GetShiftOverviewQuery(
    Guid ShiftId,
    Guid ActorUserId,
    string? ActorRole = null) : IRequest<Result<ShiftOverviewDto>>;
