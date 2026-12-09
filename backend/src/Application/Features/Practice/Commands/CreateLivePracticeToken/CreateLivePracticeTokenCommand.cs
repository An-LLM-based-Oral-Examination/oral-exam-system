using System;
using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.Practice.Commands.CreateLivePracticeToken;

public sealed record CreateLivePracticeTokenCommand(
    Guid StudentId,
    Guid CourseId,
    string? Difficulty = null,
    string? Persona = null) : IRequest<Result<CreateLivePracticeTokenResponse>>;

public sealed record CreateLivePracticeTokenResponse(
    Guid SessionId,
    Guid QuestionId,
    string QuestionTitle,
    string QuestionContent,
    string? CloCode,
    string CourseCode,
    string Persona,
    string EphemeralToken,
    string Model,
    DateTime ExpiresAtUtc,
    int MaxDurationSeconds,
    int IdleTimeoutSeconds,
    int MaxOffTopicStrikes,
    int RemainingSessionsTodayForCourse);
