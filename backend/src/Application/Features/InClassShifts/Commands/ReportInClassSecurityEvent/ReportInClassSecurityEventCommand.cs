using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;

namespace OralExamination.Application.Features.InClassShifts.Commands.ReportInClassSecurityEvent;

public sealed record ReportInClassSecurityEventCommand(
    Guid StudentId,
    Guid ShiftId,
    string EventType = "FOCUS_LOSS",
    int FocusLossCount = 1,
    int AwayDurationSeconds = 0,
    string? IpAddress = null
) : IRequest<Result<ReportInClassSecurityEventResponse>>;
