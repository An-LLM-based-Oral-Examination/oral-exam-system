using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record BusyScheduleShiftDto(
    Guid ShiftId,
    Guid SessionId,
    Guid CourseId,
    string CourseCode,
    string ShiftName,
    string RoomLab,
    DateTime StartTime,
    DateTime EndTime,
    Guid? ProctorUserId,
    Guid? ExaminerUserId);

public sealed record ReorganizeRoomOverrideDto(
    Guid ShiftId,
    string? RoomLab = null,
    Guid? ProctorUserId = null,
    Guid? ExaminerUserId = null);

public sealed class ReorganizeSessionShiftsRequest
{
    public string Operation { get; set; } = string.Empty;
    public bool DryRun { get; set; }
    public List<Guid> SourceShiftIds { get; set; } = [];
    public string? TargetShiftGroupName { get; set; }
    public DateTime? TargetStartTime { get; set; }
    public DateTime? TargetEndTime { get; set; }
    public List<ReorganizeRoomOverrideDto>? RoomOverrides { get; set; }
    public string? DissolveStudentMode { get; set; }
    public List<Guid>? RecipientShiftIds { get; set; }
    public int? ExpandRecipientMaxSeatsUpTo { get; set; }
    public string? CancelReason { get; set; }
    public bool RenumberPreOpenShifts { get; set; }
}

public sealed record ReorganizeShiftConflictDto(
    Guid ShiftId,
    string Field,
    string Message,
    string? SuggestedRoomLab = null,
    Guid? SuggestedProctorUserId = null,
    Guid? SuggestedExaminerUserId = null);

public sealed record ReorganizeRoomPreviewDto(
    Guid ShiftId,
    string ShiftName,
    string RoomLab,
    DateTime StartTime,
    DateTime EndTime,
    int MaxSeatsBefore,
    int MaxSeatsAfter,
    int AssignedBefore,
    int AssignedAfter,
    string Action);

public sealed record ReorganizeSessionShiftsResponse(
    Guid SessionId,
    string Operation,
    bool DryRun,
    int AffectedShiftCount,
    int MovedStudentCount,
    int ReturnedToWaitingCount,
    int ClearedDraftPaperTicketCount,
    int CancelledInsteadOfDeletedCount,
    int DeletedShiftCount,
    bool RequiresAdditionalExamSets,
    int? CurrentRequiredSetCount,
    int MinimumRequiredSetCount,
    List<ReorganizeShiftConflictDto> Conflicts,
    List<ReorganizeRoomPreviewDto> RoomPreviews,
    string? BufferWarning = null);
