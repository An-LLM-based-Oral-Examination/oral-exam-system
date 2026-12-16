using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;

public sealed record OpenExamShiftCommand(
    Guid ActorUserId,
    Guid SessionId,
    string? ShiftName,
    string? RoomLab,
    DateTime StartTime,
    DateTime EndTime,
    Guid ProctorUserId,
    Guid ExaminerUserId,
    int MaxSeats = OfficialExamRules.DefaultShiftCapacity,
    string CheckInPhotoPolicy = OralExamination.Domain.Enums.CheckInPhotoPolicy.RequiredWithProctorFallback,
    bool AllowMultipleDisplays = false,
    bool EnforceUniqueDevice = true,
    bool EnableKeyboardLockdown = true,
    bool EnableFocusMonitoring = true) : IRequest<Result<ExamShiftResponse>>;
