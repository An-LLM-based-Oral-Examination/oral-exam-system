using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;

namespace OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;

public sealed record TranscribeStimulusAudioCommand(
    Guid CourseId,
    Guid ActorUserId,
    string ActorRole,
    string AudioObjectKey
) : IRequest<Result<TranscribeStimulusAudioResponseDto>>;
