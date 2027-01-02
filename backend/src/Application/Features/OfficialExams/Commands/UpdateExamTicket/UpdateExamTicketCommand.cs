using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;

/// <summary>
/// Cán bộ Khảo thí đổi số ghế hoặc chuyển phòng cho vé thi chưa điểm danh trước khi mở ca.
/// </summary>
public sealed record UpdateExamTicketCommand(
    Guid ActorUserId,
    string? ActorRole,
    Guid TicketId,
    Guid? TargetShiftId,
    int? SeatNumber,
    string? Reason = null) : IRequest<Result<ExamTicketResponse>>;
