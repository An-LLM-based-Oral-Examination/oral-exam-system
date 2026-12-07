using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;

public sealed class FinalizeShiftGradingCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<FinalizeShiftGradingCommand, Result<FinalizeShiftGradingResponseDto>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<FinalizeShiftGradingResponseDto>> Handle(
        FinalizeShiftGradingCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<FinalizeShiftGradingResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
        }

        return await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: true,
            async ct =>
            {
                var shift = await context.RealExamSessionShifts
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift is null)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
                }

                if (!await OfficialExamAuthorization.CanAuditShiftAsync(context, actor.Id, shift, ct))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt điểm toàn ca.");
                }

                if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Không thể chốt điểm cho ca thi đã bị hủy.");
                }

                var now = _clock.GetUtcNow().UtcDateTime;
                var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                    || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase) && now >= shift.EndTime);

                if (!isEnded)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Không thể chốt điểm khi ca thi chưa kết thúc.");
                }

                var tickets = await context.StudentExamTickets
                    .AsSplitQuery()
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.SectionStates)
                    .Include(t => t.SlotStates)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.GradingJob)
                    .Where(t => t.ShiftId == shift.Id)
                    .ToListAsync(ct);

                if (tickets.Count == 0)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Ca thi không có vé thi nào để chốt điểm.");
                }

                if (tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue))
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        "CONFLICT: Ca thi đã được công bố điểm trước đó.");
                }

                var incompleteCount = tickets.Count(t => !t.IsLocked && !OfficialExamTicketScoreHelper.HasCompleteScore(t));
                if (incompleteCount > 0)
                {
                    return Result<FinalizeShiftGradingResponseDto>.Failure(
                        $"CONFLICT: Còn {incompleteCount} thí sinh chưa có điểm hoàn chỉnh (hoặc vắng thi chưa chốt / vé bị khóa Kiosk chưa xử lý). Vui lòng hoàn tất trước khi chốt điểm toàn ca.");
                }

                var alreadyFinalizedCount = tickets.Count(t => t.IsLocked);
                var finalizedCount = 0;

                foreach (var ticket in tickets.Where(t => !t.IsLocked))
                {
                    foreach (var submission in ticket.Submissions.Where(s =>
                        !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                    {
                        submission.FinalScore ??= submission.AiScore;
                    }

                    if (ticket.SectionStates.Count > 0)
                    {
                        TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                            ticket.SectionStates,
                            now,
                            SectionCompletionReason.TicketLocked);
                    }

                    if (ticket.SlotStates.Count > 0)
                    {
                        TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                            ticket.SlotStates,
                            now,
                            SlotCompletionReason.TicketLocked);
                    }

                    ticket.IsLocked = true;
                    ticket.Status = ExamTicketStatus.Locked;

                    if (ticket.LecturerAudit is not null && !ticket.LecturerAudit.IsLocked)
                    {
                        ticket.LecturerAudit.IsLocked = true;
                    }

                    finalizedCount++;
                }

                if (finalizedCount > 0)
                {
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actor.Id,
                        Action = "SHIFT_GRADING_FINALIZED",
                        EntityName = "real_exam_session_shifts",
                        EntityId = shift.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            finalizedCount,
                            alreadyFinalizedCount,
                            totalTickets = tickets.Count
                        }),
                        CreatedAt = now
                    });

                    await context.SaveChangesAsync(ct);
                }

                var message = finalizedCount > 0
                    ? $"Đã chốt điểm thành công cho {finalizedCount} vé thi ({tickets.Count}/{tickets.Count} đã khóa niêm phong). Phòng Khảo thí hiện có thể công bố điểm."
                    : $"Toàn bộ {tickets.Count}/{tickets.Count} vé thi trong ca đã được chốt điểm trước đó.";

                return Result<FinalizeShiftGradingResponseDto>.Success(
                    new FinalizeShiftGradingResponseDto(
                        shift.Id,
                        finalizedCount,
                        alreadyFinalizedCount,
                        tickets.Count,
                        now,
                        message));
            },
            cancellationToken);
    }
}
