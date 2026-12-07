using System;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record UnsuspendExamTicketRequest(
    string Reason,
    bool ReopenForExam = false);

public sealed record UnsuspendExamTicketResponseDto(
    Guid TicketId,
    Guid ShiftId,
    string StudentCode,
    string FullName,
    int SeatNumber,
    string PreviousStatus,
    string NewStatus,
    bool ReopenedForExam,
    int RequeuedGradingJobs,
    DateTime UpdatedAt,
    string Message);
