using System;
using System.Collections.Generic;
using OralExamination.Application.Features.OfficialExams;

namespace OralExamination.Application.Features.Proctor.DTOs;

public sealed record ProctorSeatItemDto
{
    public int SeatNumber { get; init; }
    public bool IsOccupied { get; init; }
    public Guid? TicketId { get; init; }
    public Guid? StudentId { get; init; }
    public string? StudentCode { get; init; }
    public string? FullName { get; init; }
    public string? IpAddress { get; init; }
    public string? Status { get; init; }
    public bool IsLocked { get; init; }
    public bool IsCheckedIn { get; init; }
    public bool IsSuspended { get; init; }
    public string? SuspensionReason { get; init; }
    public DateTime? CheckedInAt { get; init; }
    public DateTime? ExamStartedAt { get; init; }
    public DateTime? SubmittedAt { get; init; }
    public Guid? ExamSetId { get; init; }
    public string? ExamSetCode { get; init; }
    public string? ExamCode { get; init; }
    public string? DeviceId { get; init; }
    public DateTime? DeviceLockedAt { get; init; }
    public int DeviceUnlockCount { get; init; }
    public int ViolationCount { get; init; }
    public bool HasCheckInPhoto { get; init; }
    public DateTime? CheckInPhotoCapturedAtUtc { get; init; }
    public string DirectCheckInVerificationStatus { get; init; } = OralExamination.Domain.Enums.DirectCheckInVerificationStatus.None;
    public DateTime? DirectCheckInVerificationRequestedAtUtc { get; init; }
    public string? DirectCheckInVerificationReason { get; init; }
    public Guid? DirectCheckInVerificationConfirmedByUserId { get; init; }
    public DateTime? DirectCheckInVerificationConfirmedAtUtc { get; init; }
    public string? DirectCheckInVerificationNote { get; init; }
}

public sealed record ShiftAttendanceMonitorResponseDto
{
    public Guid ShiftId { get; init; }
    public string ShiftName { get; init; } = string.Empty;
    public string RoomLab { get; init; } = string.Empty;
    public string ShiftStatus { get; init; } = string.Empty;
    public DateTime StartTime { get; init; }
    public DateTime EndTime { get; init; }
    public DateTime AttendanceOpensAtUtc { get; init; }
    public DateTime AttendanceClosesAtUtc { get; init; }
    public bool IsAttendanceWindowOpen { get; init; }
    public bool IsAttendanceLocked { get; init; }
    public int TotalSeats { get; init; } = OfficialExamRules.DefaultShiftCapacity;
    public int AssignedTicketsCount { get; init; }
    public int CheckedInCount { get; init; }
    public int WaitingToStartCount { get; init; }
    public int InProgressCount { get; init; }
    public int SubmittedCount { get; init; }
    public int SuspendedCount { get; init; }
    public string CheckInPhotoPolicy { get; init; } = OralExamination.Domain.Enums.CheckInPhotoPolicy.Disabled;
    public int PendingDirectVerificationCount { get; init; }
    public IReadOnlyList<ProctorSeatItemDto> Seats { get; init; } = Array.Empty<ProctorSeatItemDto>();
}

public sealed record TicketProctorActionResponseDto
{
    public Guid TicketId { get; init; }
    public Guid ShiftId { get; init; }
    public Guid StudentId { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public int SeatNumber { get; init; }
    public string? IpAddress { get; init; }
    public string Status { get; init; } = string.Empty;
    public bool IsSuspended { get; init; }
    public string? SuspensionReason { get; init; }
    public DateTime UpdatedAt { get; init; }
}
