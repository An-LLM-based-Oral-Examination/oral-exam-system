using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.InClassShifts.Commands.SetInClassParticipantHold;

public sealed class SetInClassParticipantHoldCommandHandler(
    IApplicationDbContext context,
    IInClassShiftSecurityMonitor securityMonitor)
    : IRequestHandler<SetInClassParticipantHoldCommand, Result<InClassParticipantHoldStateDto>>
{
    public Task<Result<InClassParticipantHoldStateDto>> Handle(
        SetInClassParticipantHoldCommand request,
        CancellationToken cancellationToken) =>
        context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: false,
            async ct =>
            {
                if (request.ActorUserId == Guid.Empty)
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.LecturerNotAuthorized);
                }

                var actor = await context.Users
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, ct);

                if (actor is null || !actor.IsActive || actor.Role != UserRole.Lecturer)
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.LecturerNotAuthorized);
                }

                var shift = await context.InClassExamShifts
                    .Include(s => s.Class)
                        .ThenInclude(c => c.Course)
                    .Include(s => s.Class)
                        .ThenInclude(c => c.CourseOffering)
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift is null)
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.ShiftNotFound);
                }

                if (shift.Class.LecturerId != actor.Id)
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.LecturerNotAuthorized);
                }

                if (!await InClassShiftAcademicContext.IsOperationalAsync(context, shift.Class, ct))
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.ClassNotFound);
                }

                if (InClassShiftLifecycle.TryCloseIfDue(shift, DateTime.UtcNow))
                {
                    await context.SaveChangesAsync(ct);
                    securityMonitor.ClearShiftHolds(shift.Id);
                }

                if (shift.IsLocked || string.Equals(shift.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase))
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(InClassShiftErrors.ShiftLocked);
                }

                if (request.IsOnHold && !string.Equals(shift.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
                {
                    return shift.Status is "CLOSED" or "ENDED"
                        ? Result<InClassParticipantHoldStateDto>.Failure("CONFLICT: Ca thi đã đóng, không thể tạm khóa bài làm.")
                        : Result<InClassParticipantHoldStateDto>.Failure("CONFLICT: Ca thi chưa mở, không thể tạm khóa bài làm.");
                }

                var participant = await context.InClassShiftParticipants
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        p => p.ShiftId == shift.Id && p.StudentId == request.StudentId,
                        ct);

                if (participant is null)
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(
                        $"NOT_FOUND: {InClassShiftErrors.ParticipantNotFound}");
                }

                if (participant.Status == "SUSPENDED")
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(
                        "CONFLICT: Không thể thay đổi trạng thái tạm khóa của sinh viên đã bị đình chỉ.");
                }

                if (request.IsOnHold &&
                    (participant.FinishedAt.HasValue ||
                     EnterInClassShiftCommandHandler.IsCompletedParticipation(participant.Status)))
                {
                    return Result<InClassParticipantHoldStateDto>.Failure(
                        "CONFLICT: Sinh viên đã hoàn tất nộp bài hoặc vắng mặt, không thể tạm khóa.");
                }

                await securityMonitor.EnsureShiftHydratedAsync(context, shift.Id, ct);

                var holdState = securityMonitor.SetParticipantHold(
                    shift.Id,
                    request.StudentId,
                    request.IsOnHold,
                    request.Reason,
                    actor.Id);

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actor.Id,
                    Action = request.IsOnHold ? "IN_CLASS_PARTICIPANT_HELD" : "IN_CLASS_PARTICIPANT_UNHELD",
                    EntityName = "in_class_shift_participants",
                    EntityId = participant.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        shiftId = shift.Id,
                        studentId = request.StudentId,
                        isOnHold = request.IsOnHold,
                        reason = holdState.Reason
                    }),
                    IpAddress = IInClassShiftSecurityMonitor.SanitizeAuditIpAddress(request.IpAddress),
                    CreatedAt = holdState.UpdatedAtUtc
                });

                await context.SaveChangesAsync(ct);
                return Result<InClassParticipantHoldStateDto>.Success(holdState);
            },
            cancellationToken);
}
