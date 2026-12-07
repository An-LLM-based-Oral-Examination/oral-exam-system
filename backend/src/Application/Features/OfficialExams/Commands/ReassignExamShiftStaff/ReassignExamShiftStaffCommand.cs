using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;

public sealed record ReassignExamShiftStaffCommand(
    Guid ActorUserId,
    string? ActorRole,
    Guid ShiftId,
    Guid ProctorUserId,
    Guid ExaminerUserId,
    string? Reason = null) : IRequest<Result<ReassignExamShiftStaffResponseDto>>;
