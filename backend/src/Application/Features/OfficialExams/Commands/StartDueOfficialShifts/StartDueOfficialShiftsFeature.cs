using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.StartDueOfficialShifts;

public sealed record StartDueOfficialShiftsCommand : IRequest<int>;

public sealed class StartDueOfficialShiftsCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null,
    ILogger<StartDueOfficialShiftsCommandHandler>? logger = null)
    : IRequestHandler<StartDueOfficialShiftsCommand, int>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<int> Handle(
        StartDueOfficialShiftsCommand request,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var candidateShiftIds = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Status == ExamShiftWindow.Scheduled
                && s.IsExamPublished
                && s.ProctorUserId.HasValue
                && s.ExaminerUserId.HasValue
                && s.StartTime != default
                && s.EndTime != default
                && s.StartTime <= nowUtc
                && s.EndTime > nowUtc
                && (s.Session == null || (s.Session.Status != "cancelled" && s.Session.Status != "concluded")))
            .OrderBy(s => s.StartTime)
            .Select(s => s.Id)
            .ToListAsync(cancellationToken);

        if (candidateShiftIds.Count == 0)
        {
            return 0;
        }

        var startedCount = 0;
        foreach (var shiftId in candidateShiftIds)
        {
            try
            {
                var started = await context.ExecuteShiftMutationAsync(shiftId, true, async ct =>
                {
                    var shift = await context.RealExamSessionShifts
                        .FirstOrDefaultAsync(s => s.Id == shiftId, ct);

                    if (shift is null
                        || !string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                        || !shift.IsExamPublished
                        || !shift.ProctorUserId.HasValue
                        || !shift.ExaminerUserId.HasValue
                        || shift.StartTime == default
                        || shift.EndTime == default)
                    {
                        return false;
                    }

                    var sessionStatus = await context.OfficialExamSessions
                        .AsNoTracking()
                        .Where(s => s.Id == shift.SessionId)
                        .Select(s => s.Status)
                        .FirstOrDefaultAsync(ct);

                    if (string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(sessionStatus, "concluded", StringComparison.OrdinalIgnoreCase))
                    {
                        return false;
                    }

                    var proctorActive = await context.Users
                        .AsNoTracking()
                        .AnyAsync(
                            u => u.Id == shift.ProctorUserId.Value
                                && u.IsActive
                                && (u.Role == UserRole.Proctor || u.Role == UserRole.Lecturer),
                            ct);
                    if (!proctorActive)
                    {
                        return false;
                    }

                    var examinerActive = await context.Users
                        .AsNoTracking()
                        .AnyAsync(
                            u => u.Id == shift.ExaminerUserId.Value
                                && u.IsActive
                                && u.Role == UserRole.Lecturer,
                            ct);
                    if (!examinerActive)
                    {
                        return false;
                    }

                    var lockNowUtc = _clock.GetUtcNow().UtcDateTime;
                    var startUtc = OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime);
                    var endUtc = OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime);
                    if (lockNowUtc < startUtc || lockNowUtc >= endUtc)
                    {
                        return false;
                    }

                    var ticketStats = await context.StudentExamTickets
                        .AsNoTracking()
                        .Where(t => t.ShiftId == shift.Id)
                        .GroupBy(_ => 1)
                        .Select(g => new
                        {
                            Total = g.Count(),
                            WithExamSet = g.Count(t => t.SessionSetId.HasValue)
                        })
                        .FirstOrDefaultAsync(ct);

                    if (ticketStats is null || ticketStats.Total == 0 || ticketStats.WithExamSet < ticketStats.Total)
                    {
                        return false;
                    }

                    var oldStatus = shift.Status;
                    shift.Status = ExamShiftWindow.InProgress;
                    context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = null,
                        Action = "OFFICIAL_EXAM_SHIFT_AUTO_STARTED",
                        EntityName = "real_exam_session_shifts",
                        EntityId = shift.Id,
                        OldValues = JsonSerializer.Serialize(new
                        {
                            status = oldStatus,
                            startTime = shift.StartTime
                        }),
                        NewValues = JsonSerializer.Serialize(new
                        {
                            status = shift.Status,
                            ticketCount = ticketStats.Total
                        }),
                        CreatedAt = lockNowUtc
                    });

                    await context.SaveChangesAsync(ct);
                    return true;
                }, cancellationToken);

                if (started)
                {
                    startedCount++;
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger?.LogError(
                    ex,
                    "Không thể tự động bắt đầu ca thi chính thức đến giờ {ShiftId}. Tiếp tục xử lý các ca còn lại.",
                    shiftId);
            }
        }

        return startedCount;
    }
}
