using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;

namespace OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;

public sealed record GenerateQuestionsFromCloCommand(
    Guid CourseId,
    Guid RequesterUserId,
    List<string>? SelectedCloCodes = null,
    List<string>? Topics = null,
    int NumberOfQuestions = 1,
    string? UsageScope = null,
    List<string>? TargetBloomLevels = null,
    DifficultyDistributionDto? DifficultyDistribution = null,
    string? TargetBank = null,
    Guid? QuestionTypeId = null,
    string? CefrLevel = null,
    int? SubItemCount = null,
    string? SourcePassage = null,
    string? AudioObjectKey = null,
    string? VerifiedTranscript = null,
    string? ImageObjectKey = null
) : IRequest<Result<GenerateQuestionsFromCloResponseDto>>;
