using System;
using System.Linq;
using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;

public sealed class DeleteExamShiftCommandHandler(IApplicationDbContext context) : IRequestHandler<DeleteExamShiftCommand, Result>
{
    public async Task<Result> Handle(DeleteExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(context, request.ActorUserId, request.ActorRole,
                UserRole.ExaminationOfficer, cancellationToken)) return Result.Failure(OfficialExamErrors.Forbidden);
        if (request.ShiftId == Guid.Empty) return Result.Failure("Mã ca thi không được để trống.");

        var sessionId = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == request.ShiftId)
            .Select(s => (Guid?)s.SessionId)
            .FirstOrDefaultAsync(cancellationToken);

        if (sessionId.HasValue && sessionId.Value != Guid.Empty)
        {
            return await context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                sessionCt => context.ExecuteShiftMutationAsync(
                    request.ShiftId,
                    true,
                    ct => DeleteLockedAsync(request, ct),
                    sessionCt),
                cancellationToken);
        }

        return await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            true,
            ct => DeleteLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result> DeleteLockedAsync(DeleteExamShiftCommand request, CancellationToken ct)
    {
            var shift = await context.RealExamSessionShifts.FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);
            if (shift is null) return Result.Failure(OfficialExamErrors.ShiftNotFound);
            var sessionInfo = await context.OfficialExamSessions
                .AsNoTracking()
                .Where(s => s.Id == shift.SessionId)
                .Select(s => new { s.Status, s.SemesterId, s.CourseId, s.RequiredSetCount, s.HandedOverAt, s.ExamDistributionMode })
                .FirstOrDefaultAsync(ct);
            if (sessionInfo is not null)
            {
                if (string.Equals(sessionInfo.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(sessionInfo.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể xóa ca thi.");
                }

                var semesterOpenError = await Common.OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                    context,
                    sessionInfo.SemesterId,
                    sessionInfo.CourseId,
                    ct);
                if (semesterOpenError is not null)
                {
                    return Result.Failure(semesterOpenError);
                }
            }

            var conflict = await ShiftMutationGuard.Conflict(
                context,
                shift,
                deleting: true,
                ct,
                allowRevokeUnusedTickets: request.RevokeUnusedTickets,
                allowPastStartWhenUnopened: false);
            if (conflict is not null) return Result.Failure(conflict);

            int? previousRequiredSetCount = null;
            int? updatedRequiredSetCount = null;

            if (sessionInfo is not null && (sessionInfo.HandedOverAt.HasValue || sessionInfo.RequiredSetCount.HasValue))
            {
                var remainingRooms = await ExamPaperRules.ActiveRooms(context, [shift.SessionId])
                    .Where(r => r.ShiftId != shift.Id)
                    .ToListAsync(ct);

                if (sessionInfo.RequiredSetCount is int required)
                {
                    var candidateCount = sessionInfo.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
                        ? await context.OfficialExamCandidates.AsNoTracking().CountAsync(c => c.SessionId == shift.SessionId, ct)
                        : 0;
                    if (remainingRooms.Count > 0)
                    {
                        var maxAllowed = ExamPaperRules.MaxAllowedSets(sessionInfo.ExamDistributionMode, remainingRooms, candidateCount);
                        if (maxAllowed.HasValue && required > maxAllowed.Value)
                        {
                            var hasActiveHandover = sessionInfo.HandedOverAt.HasValue
                                || await context.OfficialExamSessionSets.AsNoTracking()
                                    .AnyAsync(x => x.SessionId == shift.SessionId && x.RevokedAt == null, ct);
                            if (sessionInfo.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                                && !hasActiveHandover
                                && maxAllowed.Value >= 1)
                            {
                                var trackedSession = await context.OfficialExamSessions
                                    .FirstOrDefaultAsync(s => s.Id == shift.SessionId, ct);
                                if (trackedSession is not null)
                                {
                                    previousRequiredSetCount = trackedSession.RequiredSetCount;
                                    trackedSession.RequiredSetCount = maxAllowed.Value;
                                    updatedRequiredSetCount = maxAllowed.Value;
                                    required = maxAllowed.Value;
                                }
                            }
                        }

                        var demand = ExamPaperRules.SetDemand(sessionInfo.ExamDistributionMode, remainingRooms, candidateCount);
                        var requiredMinimum = sessionInfo.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                            ? demand.Minimum
                            : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);
                        if (requiredMinimum > required)
                        {
                            return Result.Failure($"UNPROCESSABLE: Xóa ca thi làm số bộ đề tối thiểu cần thiết ({requiredMinimum}) vượt quá số bộ đề đã yêu cầu ({required}).");
                        }
                    }
                    else if (sessionInfo.HandedOverAt.HasValue)
                    {
                        return Result.Failure("CONFLICT: Không thể xóa ca thi cuối cùng khi kỳ thi đã bàn giao bộ đề.");
                    }
                }
            }

            var revokedTicketCount = 0;
            if (request.RevokeUnusedTickets)
            {
                var unusedTickets = await context.StudentExamTickets
                    .Where(t => t.ShiftId == shift.Id)
                    .ToListAsync(ct);
                revokedTicketCount = unusedTickets.Count;
                if (unusedTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(unusedTickets);
                }
            }

            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = request.ActorUserId,
                Action = revokedTicketCount > 0
                    ? "OFFICIAL_SHIFT_DELETED_WITH_UNUSED_TICKETS"
                    : "OFFICIAL_SHIFT_DELETED",
                EntityName = "real_exam_session_shifts",
                EntityId = shift.Id,
                OldValues = JsonSerializer.Serialize(new
                {
                    shift.SessionId,
                    shift.ShiftName,
                    shift.RoomLab,
                    shift.StartTime,
                    shift.EndTime,
                    RevokedTicketCount = revokedTicketCount
                }),
                NewValues = updatedRequiredSetCount.HasValue
                    ? JsonSerializer.Serialize(new
                    {
                        PreviousRequiredSetCount = previousRequiredSetCount,
                        NewRequiredSetCount = updatedRequiredSetCount
                    })
                    : null,
                CreatedAt = DateTime.UtcNow
            });

            context.RealExamSessionShifts.Remove(shift);
            await context.SaveChangesAsync(ct);
            return Result.Success();
    }
}
