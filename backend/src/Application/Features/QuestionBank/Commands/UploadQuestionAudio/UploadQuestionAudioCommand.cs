using System;
using System.IO;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;

namespace OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;

public sealed record UploadQuestionAudioCommand(
    Stream FileStream,
    string FileName,
    string ContentType,
    long FileSizeBytes,
    Guid? CourseId = null,
    Guid ActorUserId = default,
    string? ActorRole = null
) : IRequest<Result<UploadQuestionAudioResponseDto>>;
