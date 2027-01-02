using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;

public sealed record KioskHeartbeatCommand(
    Guid ActorUserId,
    Guid TicketId,
    string? DeviceId,
    string? KioskSessionToken,
    string? KioskVersion,
    string? RemoteIpAddress,
    int? AudioLevelDb = null,
    bool? IsFullscreen = null,
    int? DisplayCount = null) : IRequest<Result<KioskHeartbeatResponse>>;

public sealed record KioskHeartbeatResponse(
    Guid TicketId,
    Guid ShiftId,
    string TicketStatus,
    string ShiftStatus,
    DateTime ServerUtcNow,
    int RemainingShiftSeconds,
    bool IsLocked,
    bool DeviceUnlockRequired,
    bool ShouldTerminateExam,
    string? Notice,
    DateTime? ExamDeadlineUtc = null,
    int RemainingExamSeconds = 0,
    Guid? ActiveSectionId = null,
    DateTime? ActiveSectionDeadlineUtc = null,
    int ActiveSectionRemainingSeconds = 0,
    IReadOnlyList<KioskSectionStateDto>? SectionStates = null,
    Guid? ActiveSlotId = null,
    DateTime? ActiveSlotDeadlineUtc = null,
    int ActiveSlotRemainingSeconds = 0,
    IReadOnlyList<KioskSlotStateDto>? SlotStates = null,
    bool AllowMultipleDisplays = false,
    bool EnableFocusMonitoring = true,
    bool IsSuspended = false);
