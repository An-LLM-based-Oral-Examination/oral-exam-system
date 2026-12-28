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

namespace OralExamination.Application.Features.OfficialExams.Commands.UnpublishExamShift;

public sealed class UnpublishExamShiftCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<UnpublishExamShiftCommand, Result<UnpublishExamShiftResponse>>
{
    private readonly IApplicationDbContext _context = context;
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<UnpublishExamShiftResponse>> Handle(
        UnpublishExamShiftCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                _context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result<UnpublishExamShiftResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<UnpublishExamShiftResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var sessionId = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == request.ShiftId)
            .Select(s => (Guid?)s.SessionId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!sessionId.HasValue)
        {
            return Result<UnpublishExamShiftResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        if (sessionId.Value != Guid.Empty)
        {
            return await _context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                sessionCt => _context.ExecuteShiftMutationAsync(
                    request.ShiftId,
                    isOfficial: true,
                    ct => UnpublishLockedAsync(request, ct),
                    sessionCt),
                cancellationToken);
        }

        return await _context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: true,
            ct => UnpublishLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<UnpublishExamShiftResponse>> UnpublishLockedAsync(
        UnpublishExamShiftCommand request,
        CancellationToken cancellationToken)
    {
        var shift = await _context.RealExamSessionShifts
            .Include(s => s.Session)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<UnpublishExamShiftResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        if (shift.Session is not null)
        {
            if (string.Equals(shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                || string.Equals(shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
            {
                return Result<UnpublishExamShiftResponse>.Failure(
                    "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy, không thể thu hồi mở đề.");
            }

            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                _context,
                shift.Session.SemesterId,
                shift.Session.CourseId,
                cancellationToken,
                _clock);
            if (semesterOpenError is not null)
            {
                return Result<UnpublishExamShiftResponse>.Failure(semesterOpenError);
            }
        }

        if (!shift.IsExamPublished)
        {
            return Result<UnpublishExamShiftResponse>.Failure(
                "CONFLICT: SHIFT_NOT_PUBLISHED: Ca thi chưa mở đề nên không thể thu hồi.");
        }

        if (!string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
        {
            return Result<UnpublishExamShiftResponse>.Failure(
                "CONFLICT: SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS: Chỉ có thể thu hồi mở đề khi ca thi đang ở trạng thái Đã lên lịch (SCHEDULED).");
        }

        var ticketsQuery = _context.StudentExamTickets.Where(t => t.ShiftId == shift.Id);
        var hasSubmissions = await _context.ExamQuestionSubmissions
            .AsNoTracking()
            .AnyAsync(s => ticketsQuery.Any(t => t.Id == s.TicketId), cancellationToken);
        var hasAntiCheatLogs = await _context.ExamAntiCheatLogs
            .AsNoTracking()
            .AnyAsync(l => l.ShiftId == shift.Id || ticketsQuery.Any(t => t.Id == l.TicketId), cancellationToken);
        var hasProtectedTicketActivity = await ShiftMutationGuard.HasProtectedTicketActivityAsync(
            _context,
            ticketsQuery,
            cancellationToken);

        if (hasSubmissions || hasAntiCheatLogs || hasProtectedTicketActivity)
        {
            return Result<UnpublishExamShiftResponse>.Failure(
                "CONFLICT: SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS: Đã có thí sinh điểm danh, gắn thiết bị hoặc phát sinh dữ liệu thi nên không thể thu hồi mở đề.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var oldValues = JsonSerializer.Serialize(new
        {
            shift.IsExamPublished,
            shift.PublishedAt
        });

        shift.IsExamPublished = false;
        shift.PublishedAt = null;

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_SHIFT_UNPUBLISHED",
            EntityName = "real_exam_session_shifts",
            EntityId = shift.Id,
            OldValues = oldValues,
            NewValues = JsonSerializer.Serialize(new
            {
                shift.IsExamPublished,
                shift.PublishedAt
            }),
            CreatedAt = nowUtc
        });

        await _context.SaveChangesAsync(cancellationToken);

        return Result<UnpublishExamShiftResponse>.Success(
            new UnpublishExamShiftResponse(
                true,
                shift.Id,
                false,
                "Đã thu hồi trạng thái mở đề thi thành công."));
    }
}
