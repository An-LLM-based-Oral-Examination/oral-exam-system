using MediatR;
using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;

public sealed class UpdateExamShiftCommandHandler(IApplicationDbContext context) : IRequestHandler<UpdateExamShiftCommand, Result>
{
    public async Task<Result> Handle(UpdateExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(context, request.ActorUserId, request.ActorRole,
                UserRole.ExaminationOfficer, cancellationToken)) return Result.Failure(OfficialExamErrors.Forbidden);
        if (request.ShiftId == Guid.Empty) return Result.Failure("Mã ca thi không được để trống.");
        var startTime = NormalizeUtc(request.StartTime);
        var endTime = NormalizeUtc(request.EndTime);
        return await context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => context.ExecuteShiftMutationAsync(request.ShiftId, isOfficial: true, async ct =>
        {
            var shift = await context.RealExamSessionShifts.FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);
            if (shift is null) return Result.Failure(OfficialExamErrors.ShiftNotFound);
            var maxSeats = request.MaxSeats ?? shift.MaxSeats;
            var validation = await new OpenExamShiftCommandValidator().ValidateAsync(new OpenExamShiftCommand(
                request.ActorUserId, shift.SessionId, request.ShiftName, request.RoomLab, startTime,
                endTime, request.ProctorUserId, request.ExaminerUserId, maxSeats,
                request.CheckInPhotoPolicy ?? shift.CheckInPhotoPolicy,
                request.AllowMultipleDisplays ?? shift.AllowMultipleDisplays,
                request.EnforceUniqueDevice ?? shift.EnforceUniqueDevice,
                request.EnableKeyboardLockdown ?? shift.EnableKeyboardLockdown,
                        request.EnableFocusMonitoring ?? shift.EnableFocusMonitoring), ct);
            if (!validation.IsValid) return Result.Failure(validation.Errors[0].ErrorMessage);
            var conflict = await ShiftMutationGuard.Conflict(context, shift, false, ct, allowPastStartWhenUnopened: true);
            if (conflict is not null) return Result.Failure(conflict);
            if (startTime <= DateTime.UtcNow) return Result.Failure("Giờ bắt đầu mới phải ở trong tương lai.");
            var proctorValid = await context.Users.AnyAsync(u => u.Id == request.ProctorUserId && u.IsActive
                && u.Role == UserRole.Proctor, ct);
            if (!proctorValid) return Result.Failure(OfficialExamErrors.ProctorInvalid);
            var examinerValid = await context.Users.AnyAsync(u => u.Id == request.ExaminerUserId && u.IsActive
                && u.Role == UserRole.Lecturer, ct);
            if (!examinerValid) return Result.Failure("Giảng viên chấm thi phải là giảng viên đang hoạt động.");
            var scheduleConflict = await OfficialExamSchedulingHelper.FindShiftScheduleConflictAsync(
                context,
                request.RoomLab!,
                startTime,
                endTime,
                request.ProctorUserId,
                request.ExaminerUserId,
                excludeShiftId: shift.Id,
                ct);
            if (scheduleConflict is not null) return Result.Failure(scheduleConflict);
            var existingAllocation = await context.StudentExamTickets.AsNoTracking()
                .Where(ticket => ticket.ShiftId == shift.Id)
                .GroupBy(_ => 1)
                .Select(group => new
                {
                    Count = group.Count(),
                    HighestSeat = group.Max(ticket => ticket.SeatNumber)
                })
                .FirstOrDefaultAsync(ct);
            if (existingAllocation is not null &&
                (existingAllocation.Count > maxSeats || existingAllocation.HighestSeat > maxSeats))
                return Result.Failure(ShiftMutationErrors.CapacityBelowAllocation);
            var oldPolicy = new
            {
                shift.CheckInPhotoPolicy,
                shift.AllowMultipleDisplays,
                shift.EnforceUniqueDevice,
                shift.EnableKeyboardLockdown,
                shift.EnableFocusMonitoring,
                shift.PolicyVersion
            };
            shift.ShiftName = request.ShiftName!.Trim();
            shift.RoomLab = request.RoomLab!.Trim();
            shift.MaxSeats = maxSeats;
            shift.StartTime = startTime;
            shift.EndTime = endTime;
            shift.ProctorUserId = request.ProctorUserId;
            shift.ExaminerUserId = request.ExaminerUserId;
            shift.CheckInPhotoPolicy = request.CheckInPhotoPolicy ?? shift.CheckInPhotoPolicy;
            shift.AllowMultipleDisplays = request.AllowMultipleDisplays ?? shift.AllowMultipleDisplays;
            shift.EnforceUniqueDevice = request.EnforceUniqueDevice ?? shift.EnforceUniqueDevice;
            shift.EnableKeyboardLockdown = request.EnableKeyboardLockdown ?? shift.EnableKeyboardLockdown;
            shift.EnableFocusMonitoring = request.EnableFocusMonitoring ?? shift.EnableFocusMonitoring;
            shift.PolicyVersion = Math.Max(1, shift.PolicyVersion);
            var policyChanged = oldPolicy.CheckInPhotoPolicy != shift.CheckInPhotoPolicy
                || oldPolicy.AllowMultipleDisplays != shift.AllowMultipleDisplays
                || oldPolicy.EnforceUniqueDevice != shift.EnforceUniqueDevice
                || oldPolicy.EnableKeyboardLockdown != shift.EnableKeyboardLockdown
                || oldPolicy.EnableFocusMonitoring != shift.EnableFocusMonitoring;
            if (policyChanged)
            {
                context.AuditLogs.Add(new OralExamination.Domain.Entities.AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "UPDATE_OFFICIAL_EXAM_SHIFT_POLICY",
                    EntityName = nameof(OralExamination.Domain.Entities.RealExamSessionShift),
                    EntityId = shift.Id,
                    OldValues = JsonSerializer.Serialize(oldPolicy),
                    NewValues = JsonSerializer.Serialize(new
                    {
                        shift.CheckInPhotoPolicy,
                        shift.AllowMultipleDisplays,
                        shift.EnforceUniqueDevice,
                        shift.EnableKeyboardLockdown,
                        shift.EnableFocusMonitoring,
                        shift.PolicyVersion
                    }),
                    CreatedAt = DateTime.UtcNow
                });
            }
            await context.SaveChangesAsync(ct);
            return Result.Success();
        }, batchCt), cancellationToken);
    }

    private static DateTime NormalizeUtc(DateTime value) => value.Kind == DateTimeKind.Local
        ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc);
}
