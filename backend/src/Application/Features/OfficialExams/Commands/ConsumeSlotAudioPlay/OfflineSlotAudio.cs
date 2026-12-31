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

namespace OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;

public sealed record OfflineAudioPlay(Guid SlotId, int AudioPlayCount);
public sealed record OfflineAudioRequest(Guid LeaseId, IReadOnlyList<OfflineAudioPlay> Plays);
public sealed record OfflineAudioCounter(Guid SlotId, int AudioPlayCount, int MaxAudioPlays, int RemainingAudioPlays);
public sealed record OfflineAudioResponse(Guid TicketId, Guid LeaseId, IReadOnlyList<OfflineAudioCounter> Slots);
public sealed record OfflineAudioCommand(
    Guid ActorUserId, Guid TicketId, OfflineAudioRequest Request, string? DeviceId, string? KioskSessionToken)
    : IRequest<Result<OfflineAudioResponse>>;

/// <summary>
/// Reserve the remaining finite quota once for a device journal, without advancing clocks or counting plays.
/// A non-empty report only reconciles absolute counters. It never grants a lease or reopens a closed slot.
/// Both operations serialize against online consumes and device changes on the same ticket.
/// </summary>
public sealed class OfflineAudioCommandHandler(IApplicationDbContext context, TimeProvider? clock = null)
    : IRequestHandler<OfflineAudioCommand, Result<OfflineAudioResponse>>
{
    internal const string Conflict = "CONFLICT: AUDIO_LEASE_CONFLICT";
    private const string Reserved = "KIOSK_SLOT_AUDIO_RESERVED";
    private const string Reconciled = "KIOSK_SLOT_AUDIO_RECONCILED";
    private const string Invalid = "BAD_REQUEST: INVALID_AUDIO_REPORT";

    // Stable primary key per slot state. A new session token does not reset the allowance.
    internal static Guid ReservationId(Guid stateId) =>
        new(SHA256.HashData(Encoding.UTF8.GetBytes($"offline-slot-audio:{stateId:N}")).AsSpan(0, 16));

    public Task<Result<OfflineAudioResponse>> Handle(OfflineAudioCommand command, CancellationToken cancellationToken)
    {
        var request = command.Request;
        if (command.ActorUserId == Guid.Empty || command.TicketId == Guid.Empty ||
            request.LeaseId == Guid.Empty || request.Plays is null ||
            request.Plays.Any(p => p is null || p.SlotId == Guid.Empty || p.AudioPlayCount < 0) ||
            request.Plays.DistinctBy(p => p.SlotId).Count() != request.Plays.Count)
        {
            return Task.FromResult(Result<OfflineAudioResponse>.Failure(Invalid));
        }

        return context.ExecuteTicketDecisionAsync(command.TicketId, ct => HandleLockedAsync(command, ct), cancellationToken);
    }

    private async Task<Result<OfflineAudioResponse>> HandleLockedAsync(OfflineAudioCommand command, CancellationToken ct)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Student).Include(t => t.Shift).Include(t => t.SessionSet)
            .Include(t => t.SlotStates).Include(t => t.SectionStates).AsSplitQuery()
            .SingleOrDefaultAsync(t => t.Id == command.TicketId, ct);
        if (ticket is null)
            return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.TicketNotFound);
        if (ticket.StudentId != command.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
            return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.Forbidden);

        var request = command.Request;
        var reserve = request.Plays.Count == 0;
        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket, command.DeviceId,
            command.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true,
            allowRecovery: !reserve, requiresExamAccess: reserve);
        if (deviceError is not null)
            return Result<OfflineAudioResponse>.Failure(deviceError);
        // OneWayLockInterceptor also protects the slot counters of a finalized ticket.
        if (ticket.IsLocked || ticket.Status == ExamTicketStatus.Locked)
            return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.TicketLocked);
        if (ticket.Status != ExamTicketStatus.InProgress &&
            (reserve || ticket.Status is not (ExamTicketStatus.Submitted or ExamTicketStatus.AiGraded)))
            return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        if (ticket.SessionSet is null)
            return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);

        var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
        if (reserve)
        {
            if (ticket.Shift is null)
                return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.ShiftNotFound);
            var error = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, now, ticket);
            if (error is not null)
                return Result<OfflineAudioResponse>.Failure(error);
            if (TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift) is not DateTime end || now >= end)
                return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.ShiftClosed);
        }

        var audioSlots = await context.ExamSetQuestions.AsNoTracking()
            .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId && q.StructureSlotId != null
                        && !string.IsNullOrWhiteSpace(q.ExamQuestion.AudioObjectKey))
            .Select(q => q.StructureSlotId).ToListAsync(ct);
        var slots = ticket.SlotStates.Where(s => s.MaxAudioPlays is > 0 && audioSlots.Contains(s.SlotId))
            .ToDictionary(s => s.SlotId);
        var keys = slots.Values.Select(s => ReservationId(s.Id)).ToArray();
        var reservations = await context.AuditLogs.AsNoTracking()
            .Where(a => keys.Contains(a.Id) && a.Action == Reserved)
            .ToDictionaryAsync(a => a.Id, ct);
        var owner = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{ticket.Id:N}:{ticket.DeviceId}:{request.LeaseId:N}")));

        // Validate the whole batch before modifying tracked entities. Never return another journal's allowance.
        foreach (var receipt in reservations.Values)
        {
            using var json = JsonDocument.Parse(receipt.NewValues!);
            if (json.RootElement.GetProperty("owner").GetString() != owner)
                return Result<OfflineAudioResponse>.Failure(Conflict);
        }
        foreach (var play in request.Plays)
        {
            if (!slots.TryGetValue(play.SlotId, out var slot))
                return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.SlotNotFound);
            if (!reservations.ContainsKey(ReservationId(slot.Id)))
                return Result<OfflineAudioResponse>.Failure(Conflict);
            if (play.AudioPlayCount > slot.MaxAudioPlays)
                return Result<OfflineAudioResponse>.Failure(OfficialExamErrors.AudioPlayLimitExceeded);
        }

        AuditLog Audit(TicketSlotState slot, string action, int count) => new()
        {
            Id = action == Reserved ? ReservationId(slot.Id) : Guid.NewGuid(),
            Action = action, UserId = command.ActorUserId, EntityName = "ticket_slot_states",
            EntityId = slot.Id, CreatedAt = now,
            NewValues = JsonSerializer.Serialize(new { ticketId = ticket.Id, slotId = slot.SlotId, owner, count })
        };

        var counters = new List<OfflineAudioCounter>();
        foreach (var slot in slots.Values)
        {
            var id = ReservationId(slot.Id);
            if (!reservations.ContainsKey(id))
            {
                if (!reserve || !CanReserve(slot, ticket, now)) continue;
                context.AuditLogs.Add(Audit(slot, Reserved, slot.AudioPlayCount));
            }
            var play = request.Plays.FirstOrDefault(p => p.SlotId == slot.SlotId);
            if (play is not null && play.AudioPlayCount > slot.AudioPlayCount)
            {
                slot.AudioPlayCount = play.AudioPlayCount;
                slot.LastAudioPlayedAt = now;
                context.AuditLogs.Add(Audit(slot, Reconciled, slot.AudioPlayCount));
            }
            var limit = slot.MaxAudioPlays!.Value;
            counters.Add(new(slot.SlotId, slot.AudioPlayCount, limit, Math.Max(0, limit - slot.AudioPlayCount)));
        }
        await context.SaveChangesAsync(ct);
        return Result<OfflineAudioResponse>.Success(new(ticket.Id, request.LeaseId, counters));
    }

    private static bool CanReserve(TicketSlotState slot, StudentExamTicket ticket, DateTime now) =>
        slot.Status is TicketSlotStatus.InProgress or TicketSlotStatus.NotStarted &&
        (slot.DeadlineUtc == null || slot.DeadlineUtc > now) &&
        ticket.SectionStates.Any(s => s.Id == slot.SectionStateId &&
            s.Status is TicketSectionStatus.InProgress or TicketSectionStatus.NotStarted &&
            (s.DeadlineUtc == null || s.DeadlineUtc > now));
}
