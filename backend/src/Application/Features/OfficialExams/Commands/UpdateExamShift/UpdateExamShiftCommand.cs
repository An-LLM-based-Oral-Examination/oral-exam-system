using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;

public sealed record UpdateExamShiftCommand(Guid ActorUserId, string? ActorRole, Guid ShiftId,
    string? ShiftName, string? RoomLab, DateTime StartTime, DateTime EndTime,
    Guid ProctorUserId, Guid ExaminerUserId,
    int? MaxSeats = null,
    string? CheckInPhotoPolicy = null,
    bool? AllowMultipleDisplays = null,
    bool? EnforceUniqueDevice = null,
    bool? EnableKeyboardLockdown = null,
    bool? EnableFocusMonitoring = null,
    bool EvictOverflowToWaitingList = false) : IRequest<Result>;
