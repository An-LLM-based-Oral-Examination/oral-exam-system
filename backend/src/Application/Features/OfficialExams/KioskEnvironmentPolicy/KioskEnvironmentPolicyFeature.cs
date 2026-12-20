using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;

public sealed record KioskEnvironmentPolicyResponse(
    Guid ShiftId,
    bool AllowMultipleDisplays,
    bool EnforceUniqueDevice,
    bool EnableKeyboardLockdown,
    string CheckInPhotoPolicy,
    int PolicyVersion,
    bool EnableFocusMonitoring = true);

public sealed record GetKioskEnvironmentPolicyQuery(Guid ShiftId)
    : IRequest<Result<KioskEnvironmentPolicyResponse>>;

public sealed record UpdateKioskEnvironmentPolicyCommand(
    Guid ActorUserId,
    Guid ShiftId,
    bool AllowMultipleDisplays,
    string? IpAddress,
    bool? EnableFocusMonitoring = null)
    : IRequest<Result<KioskEnvironmentPolicyResponse>>;

public sealed class GetKioskEnvironmentPolicyQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetKioskEnvironmentPolicyQuery, Result<KioskEnvironmentPolicyResponse>>
{
    public async Task<Result<KioskEnvironmentPolicyResponse>> Handle(
        GetKioskEnvironmentPolicyQuery request,
        CancellationToken cancellationToken)
    {
        var policy = request.ShiftId == Guid.Empty
            ? null
            : await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(shift => shift.Id == request.ShiftId)
                .Select(shift => new KioskEnvironmentPolicyResponse(
                    shift.Id,
                    shift.AllowMultipleDisplays,
                    shift.EnforceUniqueDevice,
                    shift.EnableKeyboardLockdown,
                    shift.CheckInPhotoPolicy,
                    shift.PolicyVersion, shift.EnableFocusMonitoring))
                .SingleOrDefaultAsync(cancellationToken);

        return policy is null
            ? Result<KioskEnvironmentPolicyResponse>.Failure(OfficialExamErrors.ShiftNotFound)
            : Result<KioskEnvironmentPolicyResponse>.Success(policy);
    }
}

public sealed class UpdateKioskEnvironmentPolicyCommandHandler(IApplicationDbContext context)
    : IRequestHandler<UpdateKioskEnvironmentPolicyCommand, Result<KioskEnvironmentPolicyResponse>>
{
    public async Task<Result<KioskEnvironmentPolicyResponse>> Handle(
        UpdateKioskEnvironmentPolicyCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<KioskEnvironmentPolicyResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        return await context.ExecuteShiftMutationAsync(request.ShiftId, isOfficial: true, async ct =>
        {
            var shift = request.ShiftId == Guid.Empty
                ? null
                : await context.RealExamSessionShifts
                    .SingleOrDefaultAsync(item => item.Id == request.ShiftId, ct);
            if (shift is null)
            {
                return Result<KioskEnvironmentPolicyResponse>.Failure(OfficialExamErrors.ShiftNotFound);
            }

            var conflict = await ShiftMutationGuard.Conflict(
                context, shift, deleting: false, ct, allowPastStartWhenUnopened: true);
            if (conflict is not null)
            {
                return Result<KioskEnvironmentPolicyResponse>.Failure(conflict);
            }

            var oldValue = shift.AllowMultipleDisplays;
            var oldFocusMonitoring = shift.EnableFocusMonitoring;
            var oldPolicyVersion = shift.PolicyVersion;
            var newFocusMonitoring = request.EnableFocusMonitoring ?? shift.EnableFocusMonitoring;
            var policyChanged = oldValue != request.AllowMultipleDisplays
                || oldFocusMonitoring != newFocusMonitoring;
            var now = DateTime.UtcNow;
            shift.AllowMultipleDisplays = request.AllowMultipleDisplays;
            shift.EnableFocusMonitoring = newFocusMonitoring;
            shift.PolicyVersion = policyChanged
                ? Math.Max(1, shift.PolicyVersion) + 1
                : Math.Max(1, shift.PolicyVersion);

            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "UPDATE_KIOSK_ENVIRONMENT_POLICY",
                EntityName = nameof(RealExamSessionShift),
                EntityId = request.ShiftId,
                OldValues = JsonSerializer.Serialize(new
                {
                    allowMultipleDisplays = oldValue,
                    enableFocusMonitoring = oldFocusMonitoring,
                    policyVersion = oldPolicyVersion
                }),
                NewValues = JsonSerializer.Serialize(new
                {
                    allowMultipleDisplays = request.AllowMultipleDisplays,
                    enableFocusMonitoring = shift.EnableFocusMonitoring,
                    policyVersion = shift.PolicyVersion
                }),
                IpAddress = request.IpAddress,
                CreatedAt = now
            });

            await context.SaveChangesAsync(ct);
            return Result<KioskEnvironmentPolicyResponse>.Success(new KioskEnvironmentPolicyResponse(
                shift.Id,
                shift.AllowMultipleDisplays,
                shift.EnforceUniqueDevice,
                shift.EnableKeyboardLockdown,
                shift.CheckInPhotoPolicy,
                shift.PolicyVersion, shift.EnableFocusMonitoring));
        }, cancellationToken);
    }
}
