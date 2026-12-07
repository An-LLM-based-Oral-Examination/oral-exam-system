using System;
using System.IO;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.UploadTicketCheckInPhoto;

public sealed record UploadTicketCheckInPhotoCommand(
    Guid ActorUserId,
    Guid TicketId,
    Stream PhotoStream,
    long FileSizeBytes,
    string? DeviceId = null,
    string? KioskSessionToken = null,
    string? KioskVersion = null) : IRequest<Result<UploadTicketCheckInPhotoResponse>>;
