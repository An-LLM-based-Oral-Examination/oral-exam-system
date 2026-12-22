using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;

public static class ShiftReorganizeOperations
{
    public const string SplitToNewShift = "SPLIT_TO_NEW_SHIFT";
    public const string MergeIntoShift = "MERGE_INTO_SHIFT";
    public const string DissolveShifts = "DISSOLVE_SHIFTS";
}

public static class DissolveStudentModes
{
    public const string RedistributeToShifts = "REDISTRIBUTE_TO_SHIFTS";
    public const string ReturnToWaitingList = "RETURN_TO_WAITING_LIST";
}

public static class ReorganizePreviewActions
{
    public const string Moved = "MOVED";
    public const string Recipient = "RECIPIENT";
    public const string Deleted = "DELETED";
    public const string Cancelled = "CANCELLED";
}

public sealed record ReorganizeSessionShiftsCommand(
    Guid ActorUserId,
    string? ActorRole,
    Guid SessionId,
    string Operation,
    bool DryRun,
    IReadOnlyList<Guid> SourceShiftIds,
    string? TargetShiftGroupName = null,
    DateTime? TargetStartTime = null,
    DateTime? TargetEndTime = null,
    IReadOnlyList<ReorganizeRoomOverrideDto>? RoomOverrides = null,
    string? DissolveStudentMode = null,
    IReadOnlyList<Guid>? RecipientShiftIds = null,
    int? ExpandRecipientMaxSeatsUpTo = null,
    string? CancelReason = null,
    bool RenumberPreOpenShifts = false) : IRequest<Result<ReorganizeSessionShiftsResponse>>;
