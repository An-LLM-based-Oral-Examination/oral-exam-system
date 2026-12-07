using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record MarkAbsentTicketsRequest(
    string? Reason = null);

public sealed record MarkAbsentTicketsResponseDto(
    Guid ShiftId,
    int MarkedCount,
    IReadOnlyList<string> MarkedStudentCodes,
    DateTime UpdatedAt,
    string Message);
