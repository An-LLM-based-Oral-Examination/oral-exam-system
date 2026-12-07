using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;

public sealed record KioskEnvironmentPolicyResponse(Guid ShiftId, bool AllowMultipleDisplays);

public sealed record GetKioskEnvironmentPolicyQuery(Guid ShiftId)
    : IRequest<Result<KioskEnvironmentPolicyResponse>>;

public sealed record UpdateKioskEnvironmentPolicyCommand(
    Guid ActorUserId,
    Guid ShiftId,
    bool AllowMultipleDisplays,
    string? IpAddress)
    : IRequest<Result<KioskEnvironmentPolicyResponse>>;

public static class KioskEnvironmentPolicyKeys
{
    public static string ForShift(Guid shiftId) => $"OfficialExam:{shiftId:N}:AllowMultipleDisplays";

    public static bool Parse(string? value) => bool.TryParse(value, out var parsed) && parsed;
}

public sealed class GetKioskEnvironmentPolicyQueryHandler(IApplicationDbContext context)
    : IRequestHandler<GetKioskEnvironmentPolicyQuery, Result<KioskEnvironmentPolicyResponse>>
{
    public async Task<Result<KioskEnvironmentPolicyResponse>> Handle(
        GetKioskEnvironmentPolicyQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ShiftId == Guid.Empty || !await context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(shift => shift.Id == request.ShiftId, cancellationToken))
        {
            return Result<KioskEnvironmentPolicyResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var value = await context.SystemConfigs
            .AsNoTracking()
            .Where(config => config.Key == KioskEnvironmentPolicyKeys.ForShift(request.ShiftId))
            .Select(config => config.Value)
            .SingleOrDefaultAsync(cancellationToken);

        return Result<KioskEnvironmentPolicyResponse>.Success(
            new KioskEnvironmentPolicyResponse(request.ShiftId, KioskEnvironmentPolicyKeys.Parse(value)));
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

        if (request.ShiftId == Guid.Empty || !await context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(shift => shift.Id == request.ShiftId, cancellationToken))
        {
            return Result<KioskEnvironmentPolicyResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var key = KioskEnvironmentPolicyKeys.ForShift(request.ShiftId);
        var config = await context.SystemConfigs.SingleOrDefaultAsync(item => item.Key == key, cancellationToken);
        var oldValue = KioskEnvironmentPolicyKeys.Parse(config?.Value);
        var newValue = request.AllowMultipleDisplays.ToString();
        var now = DateTime.UtcNow;

        if (config is null)
        {
            config = new SystemConfig
            {
                Key = key,
                Value = newValue,
                Description = "Cho phép nhiều màn hình cho đúng ca thi Kiosk; mặc định tắt.",
                UpdatedAt = now
            };
            context.SystemConfigs.Add(config);
        }
        else
        {
            config.Value = newValue;
            config.UpdatedAt = now;
        }

        context.AuditLogs.Add(new AuditLog
        {
            UserId = request.ActorUserId,
            Action = "UPDATE_KIOSK_ENVIRONMENT_POLICY",
            EntityName = "RealExamSessionShift",
            EntityId = request.ShiftId,
            OldValues = JsonSerializer.Serialize(new { allowMultipleDisplays = oldValue }),
            NewValues = JsonSerializer.Serialize(new { allowMultipleDisplays = request.AllowMultipleDisplays }),
            IpAddress = request.IpAddress,
            CreatedAt = now
        });

        await context.SaveChangesAsync(cancellationToken);
        return Result<KioskEnvironmentPolicyResponse>.Success(
            new KioskEnvironmentPolicyResponse(request.ShiftId, request.AllowMultipleDisplays));
    }
}
