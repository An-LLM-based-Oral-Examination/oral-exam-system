using System;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record FinalizeShiftGradingResponseDto(
    Guid ShiftId,
    int FinalizedCount,
    int AlreadyFinalizedCount,
    int TotalTickets,
    DateTime FinalizedAt,
    string Message);
