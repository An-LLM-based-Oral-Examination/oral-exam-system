using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;

public sealed record SaveWritingDraftCommand(
    Guid ActorUserId,
    Guid TicketId,
    Guid QuestionId,
    Guid? QuestionItemId,
    string WrittenAnswerText,
    int DraftVersion,
    int TimeSpentSeconds = 0,
    string? ContentHash = null,
    string? DeviceId = null,
    string? KioskSessionToken = null,
    OfflineSeal? Seal = null) : IRequest<Result<SaveWritingDraftResponse>>;
