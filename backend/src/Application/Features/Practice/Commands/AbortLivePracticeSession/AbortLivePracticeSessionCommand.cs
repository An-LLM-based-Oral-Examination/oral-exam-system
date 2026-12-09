using System;
using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.Practice.Commands.AbortLivePracticeSession;

public sealed record AbortLivePracticeSessionCommand(
    Guid SessionId,
    Guid StudentId,
    string? Reason,
    bool HadAnyUserTurn) : IRequest<Result<AbortLivePracticeSessionResponse>>;

public sealed record AbortLivePracticeSessionResponse(
    Guid SessionId,
    string Status,
    bool QuotaRefunded,
    int RemainingSessionsTodayForCourse);
