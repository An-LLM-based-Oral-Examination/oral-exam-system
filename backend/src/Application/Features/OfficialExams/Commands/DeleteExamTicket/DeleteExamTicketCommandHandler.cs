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
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;

public sealed class DeleteExamTicketCommandHandler(IApplicationDbContext context)
    : IRequestHandler<DeleteExamTicketCommand, Result>
{
    public async Task<Result> Handle(DeleteExamTicketCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var ticketMeta = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => new { t.ShiftId, SessionId = (Guid?)t.Shift.SessionId })
            .FirstOrDefaultAsync(cancellationToken);

        if (ticketMeta is null)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticketMeta.SessionId.HasValue && ticketMeta.SessionId.Value != Guid.Empty)
        {
            return await context.ExecuteOfficialSessionAllocationAsync(
                ticketMeta.SessionId.Value,
                sessionCt => context.ExecuteShiftMutationAsync(
                    ticketMeta.ShiftId,
                    isOfficial: true,
                    ct => HandleLockedAsync(request, ct),
                    sessionCt),
                cancellationToken);
        }

        return await context.ExecuteShiftMutationAsync(
            ticketMeta.ShiftId,
            isOfficial: true,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result> HandleLockedAsync(
        DeleteExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Shift)
                .ThenInclude(s => s.Session)
            .Include(t => t.LecturerAudit)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticket.IsLocked
            || ticket.GradesPublishedAt.HasValue
            || ticket.Status is ExamTicketStatus.Published or ExamTicketStatus.Locked)
        {
            return Result.Failure("LOCKED: Vé thi đã bị khóa hoặc đã công bố điểm, không thể xóa.");
        }

        if (ticket.Shift.Session is not null)
        {
            if (string.Equals(ticket.Shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(ticket.Shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                return Result.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy, không thể gỡ thí sinh khỏi phòng.");
            }

            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                context,
                ticket.Shift.Session.SemesterId,
                ticket.Shift.Session.CourseId,
                cancellationToken);
            if (semesterOpenError is not null)
            {
                return Result.Failure(semesterOpenError);
            }
        }

        if (ticket.Shift.IsExamPublished
            || ticket.Shift.PublishedAt.HasValue
            || !string.Equals(ticket.Shift.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
            || OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime) <= DateTime.UtcNow)
        {
            return Result.Failure("CONFLICT: Ca thi đã mở đề, đã quá giờ kết thúc hoặc không còn ở trạng thái Đã lên lịch nên không thể gỡ thí sinh khỏi phòng.");
        }

        if (await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(s => s.TicketId == ticket.Id, cancellationToken))
        {
            return Result.Failure("CONFLICT: Vé thi đã có dữ liệu bài nộp câu hỏi, không thể xóa.");
        }

        if (await context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(l => l.TicketId == ticket.Id, cancellationToken))
        {
            return Result.Failure("CONFLICT: Vé thi đã có nhật ký giám sát an ninh, không thể xóa.");
        }

        var singleTicketQuery = context.StudentExamTickets.Where(t => t.Id == ticket.Id);
        if (await ShiftMutationGuard.HasProtectedTicketActivityAsync(context, singleTicketQuery, cancellationToken))
        {
            return Result.Failure(
                "CONFLICT: Vé thi đã được điểm danh, gắn thiết bị, có ảnh xác minh, yêu cầu thoát khẩn cấp, đơn phúc khảo, nộp bài hoặc hậu kiểm, không thể xóa.");
        }

        if (await ShiftMutationGuard.HasMakeupAuditHistoryAsync(context, singleTicketQuery, cancellationToken))
        {
            return Result.Failure(ShiftMutationGuard.MakeupAuditDeleteBlockedError);
        }

        var oldValues = JsonSerializer.Serialize(new
        {
            ticket.Id,
            ticket.ShiftId,
            ticket.StudentId,
            ticket.SeatNumber,
            ticket.SessionSetId,
            ticket.Status
        });

        context.StudentExamTickets.Remove(ticket);
        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_TICKET_DELETED",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = oldValues,
            CreatedAt = DateTime.UtcNow
        });

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
