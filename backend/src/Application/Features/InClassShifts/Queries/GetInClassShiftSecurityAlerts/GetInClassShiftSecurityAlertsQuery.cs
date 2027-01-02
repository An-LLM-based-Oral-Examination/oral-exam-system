using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSecurityAlerts;

public sealed record GetInClassShiftSecurityAlertsQuery(
    Guid ActorUserId,
    Guid ShiftId
) : IRequest<Result<IReadOnlyList<InClassSecurityAlertDto>>>;
