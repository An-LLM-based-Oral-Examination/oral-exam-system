using System;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

public sealed record ReassignExamShiftStaffRequest(
    Guid ProctorUserId,
    Guid ExaminerUserId,
    string? Reason = null);

public sealed record ReassignExamShiftStaffResponseDto(
    Guid ShiftId,
    Guid ProctorUserId,
    string ProctorName,
    Guid ExaminerUserId,
    string ExaminerName,
    DateTime UpdatedAt);
