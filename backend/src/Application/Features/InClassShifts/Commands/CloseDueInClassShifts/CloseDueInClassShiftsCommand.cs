using System;
using System.Collections.Generic;
using MediatR;

namespace OralExamination.Application.Features.InClassShifts.Commands.CloseDueInClassShifts;

public sealed record ClosedInClassShiftSummary(
    Guid Id,
    string ShiftName,
    string Status,
    DateTime ClosedAtUtc);

public sealed record CloseDueInClassShiftsCommand(
    List<ClosedInClassShiftSummary>? ClosedShiftsSink = null) : IRequest<int>;
