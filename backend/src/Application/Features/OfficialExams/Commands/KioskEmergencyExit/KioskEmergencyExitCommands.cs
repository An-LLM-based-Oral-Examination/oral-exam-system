using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.KioskEmergencyExit;

public sealed record IssueKioskEmergencyExitChallengeCommand(Guid ActorUserId, Guid TicketId, string? Reason)
    : IRequest<Result<IssueKioskEmergencyExitChallengeResponse>>;

public sealed record IssueKioskEmergencyExitChallengeResponse(
    Guid ChallengeId,
    Guid TicketId,
    string Challenge,
    DateTime ExpiresAtUtc);

public sealed record ConsumeKioskEmergencyExitChallengeCommand(
    Guid ActorUserId,
    Guid TicketId,
    string? DeviceId,
    string? KioskSessionToken,
    string? Challenge)
    : IRequest<Result<ConsumeKioskEmergencyExitChallengeResponse>>;

public sealed record ConsumeKioskEmergencyExitChallengeResponse(
    Guid TicketId,
    bool ExitAuthorized,
    DateTime ConsumedAtUtc);

public sealed class IssueKioskEmergencyExitChallengeCommandHandler(
    IApplicationDbContext context,
    KioskSecurityOptions? options = null,
    TimeProvider? clock = null)
    : IRequestHandler<IssueKioskEmergencyExitChallengeCommand, Result<IssueKioskEmergencyExitChallengeResponse>>
{
    private readonly KioskSecurityOptions _options = options ?? new KioskSecurityOptions();
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<IssueKioskEmergencyExitChallengeResponse>> Handle(
        IssueKioskEmergencyExitChallengeCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
            return Result<IssueKioskEmergencyExitChallengeResponse>.Failure("FORBIDDEN: Chỉ Cán bộ Khảo thí được cấp quyền thoát Kiosk khẩn cấp.");

        var reason = request.Reason?.Trim() ?? string.Empty;
        if (reason.Length is < 10 or > 500)
            return Result<IssueKioskEmergencyExitChallengeResponse>.Failure("UNPROCESSABLE: Lý do thoát khẩn cấp bắt buộc từ 10 đến 500 ký tự.");

        return await context.ExecuteTicketDecisionAsync(request.TicketId, async ct =>
        {
            var ticket = await context.StudentExamTickets.FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
            if (ticket is null)
                return Result<IssueKioskEmergencyExitChallengeResponse>.Failure("NOT_FOUND: Vé thi không tồn tại.");
            if (string.IsNullOrWhiteSpace(ticket.DeviceId) || string.IsNullOrWhiteSpace(ticket.DeviceSessionTokenHash))
                return Result<IssueKioskEmergencyExitChallengeResponse>.Failure("CONFLICT: Vé thi chưa có phiên Kiosk đang hoạt động.");
            if (ticket.SubmittedAt.HasValue || ticket.Status is ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Published)
                return Result<IssueKioskEmergencyExitChallengeResponse>.Failure("CONFLICT: Bài thi đã kết thúc; không cần cấp quyền thoát khẩn cấp.");

            var now = _clock.GetUtcNow().UtcDateTime;
            var previous = await context.KioskEmergencyExitChallenges
                .Where(item => item.TicketId == ticket.Id && item.ConsumedAt == null && item.RevokedAt == null)
                .ToListAsync(ct);
            foreach (var item in previous) item.RevokedAt = now;

            var challenge = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            var entity = new KioskEmergencyExitChallenge
            {
                TicketId = ticket.Id,
                IssuedBy = request.ActorUserId,
                DeviceId = ticket.DeviceId,
                KioskSessionTokenHash = ticket.DeviceSessionTokenHash,
                ChallengeHash = Hash(challenge),
                Reason = reason,
                CreatedAt = now,
                ExpiresAt = now.AddSeconds(_options.EmergencyExitLifetimeSeconds)
            };
            context.KioskEmergencyExitChallenges.Add(entity);
            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                NewValues = JsonSerializer.Serialize(new { entity.Id, entity.ExpiresAt, reason }),
                CreatedAt = now
            });
            await context.SaveChangesAsync(ct);
            return Result<IssueKioskEmergencyExitChallengeResponse>.Success(
                new(entity.Id, ticket.Id, challenge, entity.ExpiresAt));
        }, cancellationToken);
    }

    internal static string Hash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value.Trim().ToUpperInvariant()))).ToLowerInvariant();
}

public sealed class ConsumeKioskEmergencyExitChallengeCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<ConsumeKioskEmergencyExitChallengeCommand, Result<ConsumeKioskEmergencyExitChallengeResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ConsumeKioskEmergencyExitChallengeResponse>> Handle(
        ConsumeKioskEmergencyExitChallengeCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.Challenge))
            return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("BAD_REQUEST: Thiếu challenge thoát khẩn cấp.");

        return await context.ExecuteTicketDecisionAsync(request.TicketId, async ct =>
        {
            var ticket = await context.StudentExamTickets.FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
            if (ticket is null) return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("NOT_FOUND: Vé thi không tồn tại.");
            if (ticket.StudentId != request.ActorUserId) return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("FORBIDDEN: Không được phép thoát phiên thi này.");

            var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
            if (deviceError is not null) return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure(deviceError);

            var hash = IssueKioskEmergencyExitChallengeCommandHandler.Hash(request.Challenge);
            var challenge = await context.KioskEmergencyExitChallenges
                .FirstOrDefaultAsync(item => item.TicketId == ticket.Id && item.ChallengeHash == hash, ct);
            var now = _clock.GetUtcNow().UtcDateTime;
            if (challenge is null || challenge.ConsumedAt.HasValue || challenge.RevokedAt.HasValue || challenge.ExpiresAt <= now)
                return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("FORBIDDEN: Challenge thoát khẩn cấp không hợp lệ, đã dùng hoặc đã hết hạn.");
            if (!string.Equals(challenge.DeviceId, ticket.DeviceId, StringComparison.Ordinal))
                return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("FORBIDDEN: Challenge không thuộc thiết bị Kiosk hiện tại.");

            if (!OfficialExamDeviceGuard.VerifySessionToken(request.KioskSessionToken, challenge.KioskSessionTokenHash))
                return Result<ConsumeKioskEmergencyExitChallengeResponse>.Failure("FORBIDDEN: Challenge thoát khẩn cấp không thuộc phiên Kiosk hiện tại.");

            challenge.ConsumedAt = now;
            challenge.ConsumedBy = request.ActorUserId;
            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED",
                EntityName = "student_exam_tickets",
                EntityId = ticket.Id,
                NewValues = JsonSerializer.Serialize(new { challenge.Id, challenge.IssuedBy, consumedAt = now }),
                CreatedAt = now
            });
            await context.SaveChangesAsync(ct);
            return Result<ConsumeKioskEmergencyExitChallengeResponse>.Success(new(ticket.Id, true, now));
        }, cancellationToken);
    }
}
