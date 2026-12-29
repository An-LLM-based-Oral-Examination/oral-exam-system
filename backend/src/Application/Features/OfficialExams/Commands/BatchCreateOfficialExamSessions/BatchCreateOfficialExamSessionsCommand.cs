using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.BatchCreateOfficialExamSessions;

public sealed record BatchCreateOfficialExamSessionsCommand(
    Guid ActorUserId,
    Guid SemesterId,
    DateOnly ExamDate,
    string? ExamInputMode = null,
    int TranscriptBufferSeconds = 60,
    bool SkipExisting = false,
    IReadOnlyList<BatchCreateOfficialExamSessionCourseItemDto>? Courses = null,
    string? ExamAttemptType = null)
    : IRequest<Result<BatchCreateOfficialExamSessionsResponse>>;
