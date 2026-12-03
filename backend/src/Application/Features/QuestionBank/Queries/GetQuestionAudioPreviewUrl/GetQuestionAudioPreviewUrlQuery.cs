using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;

namespace OralExamination.Application.Features.QuestionBank.Queries.GetQuestionAudioPreviewUrl;

public sealed record GetQuestionAudioPreviewUrlQuery(
    Guid QuestionId,
    Guid? ItemId,
    Guid ActorUserId,
    string? ActorRole
) : IRequest<Result<QuestionAudioPreviewUrlResponseDto>>;
