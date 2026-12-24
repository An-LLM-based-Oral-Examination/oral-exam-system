namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record UpdateExamShiftRequest(string? ShiftName, string? RoomLab, DateTime StartTime,
    DateTime EndTime, Guid ProctorUserId, Guid ExaminerUserId,
    int? MaxSeats = null,
    string? CheckInPhotoPolicy = null,
    bool? AllowMultipleDisplays = null,
    bool? EnforceUniqueDevice = null,
    bool? EnableKeyboardLockdown = null,
    bool? EnableFocusMonitoring = null,
    bool EvictOverflowToWaitingList = false);
