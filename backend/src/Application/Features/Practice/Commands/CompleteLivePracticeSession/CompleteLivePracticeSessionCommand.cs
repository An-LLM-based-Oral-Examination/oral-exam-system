using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.Practice.Commands.CompleteLivePracticeSession;

public sealed record LivePracticeTurnDto(
    string Role,
    string Text,
    long TimestampMs);

public sealed record CompleteLivePracticeSessionCommand(
    Guid SessionId,
    Guid StudentId,
    IReadOnlyList<LivePracticeTurnDto> Turns,
    int DurationSeconds,
    int OffTopicStrikes,
    string TerminationReason) : IRequest<Result<CompleteLivePracticeSessionResponse>>;

public sealed record LivePracticeScorecardDetailDto(
    Guid CriterionId,
    string CriterionName,
    decimal Score,
    decimal MaxScore,
    string Comment);

public sealed record CompleteLivePracticeSessionResponse(
    Guid SessionId,
    Guid AnswerId,
    decimal Score,
    decimal ConfidenceScore,
    string Feedback,
    bool IsSuspicious,
    string? SuspiciousReason,
    string TerminationReason,
    int OffTopicStrikes,
    int DurationSeconds,
    IReadOnlyList<LivePracticeScorecardDetailDto> Details);
