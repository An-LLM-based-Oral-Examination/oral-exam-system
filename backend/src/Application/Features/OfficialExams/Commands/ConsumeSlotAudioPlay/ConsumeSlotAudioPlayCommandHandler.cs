using System;
using System.Data.Common;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;

/// <summary>
/// Tiêu thụ nguyên tử 1 lượt nghe Audio cho một Vị trí câu hỏi (Slot) trên Kiosk MF-04 v4.1.
/// Khóa ExecuteTicketDecisionAsync(ticketId) + SQL nguyên tử UPDATE ticket_slot_states
/// WHERE audio_play_count &lt; max_audio_plays (fallback InMemory trong cùng khóa).
/// </summary>
public sealed class ConsumeSlotAudioPlayCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<ConsumeSlotAudioPlayCommand, Result<ConsumeSlotAudioPlayResponse>>
{
    private const string AudioPlayAuditAction = "KIOSK_SLOT_AUDIO_PLAY_CONSUMED";
    private const string AudioPlayAuditEntityName = "ticket_slot_states";
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ConsumeSlotAudioPlayResponse>> Handle(
        ConsumeSlotAudioPlayCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (request.SlotId == Guid.Empty)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SlotNotFound);
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<ConsumeSlotAudioPlayResponse>> HandleLockedAsync(
        ConsumeSlotAudioPlayCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId
            || ticket.Student.Role != UserRole.Student
            || !ticket.Student.IsActive)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true, requiresExamAccess: true);
        if (deviceError is not null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
        if (shiftWindowError is not null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(shiftWindowError);
        }

        if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
        }

        var examSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.ExamQuestion)
                .ThenInclude(q => q.Items)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.Section)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.QuestionType)
            .AsSplitQuery()
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.StructureSlotId == request.SlotId,
                cancellationToken);

        if (examSetQuestion is null || examSetQuestion.StructureSlot is null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SlotNotFound);
        }

        var slot = examSetQuestion.StructureSlot;

        var resolvedArchetype = slot.QuestionType?.ArchetypeCode;
        var resolvedTypeCode = slot.QuestionType?.Code;
        var isAudioPromptOral = string.Equals(resolvedArchetype, QuestionArchetype.AudioPromptOral, StringComparison.OrdinalIgnoreCase)
            || string.Equals(resolvedTypeCode, "AUDIO_QA", StringComparison.OrdinalIgnoreCase);
        var hasQuestionAudio = !string.IsNullOrWhiteSpace(examSetQuestion.ExamQuestion?.AudioObjectKey);
        var hasItemTtsAudio = examSetQuestion.ExamQuestion?.Items?.Any(i => !string.IsNullOrWhiteSpace(i.PromptTtsAudioKey)) == true;
        if (!hasQuestionAudio && !hasItemTtsAudio && !isAudioPromptOral)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SlotAudioNotConfigured);
        }

        var effectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            : null;

        var sectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
            ticket.SectionStates,
            slot.SectionId,
            nowUtc,
            OfficialExamRules.SectionSubmissionGraceSeconds,
            effectiveExamDeadline);
        if (sectionError is not null)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(sectionError);
        }

        var sectionState = ticket.SectionStates.FirstOrDefault(s => s.SectionId == slot.SectionId);
        var slotState = ticket.SlotStates.FirstOrDefault(s => s.SlotId == request.SlotId);
        if (slotState is null && slot.Section?.HasStrictSlotTimers == true)
        {
            var blueprintSections = await context.ExamStructureSections
                .AsNoTracking()
                .Include(sec => sec.Slots)
                .Where(sec => sec.StructureId == ticket.SessionSet.StructureId)
                .OrderBy(sec => sec.OrderIndex)
                .ToListAsync(cancellationToken);

            var orderedSectionStates = ticket.SectionStates
                .OrderBy(s => s.SectionOrderIndex)
                .ToList();
            var allSlotStates = ticket.SlotStates.ToList();

            if (orderedSectionStates.Count > 0
                && blueprintSections.Count > 0
                && TicketSlotClockHelper.EnsureSlotStatesForSections(
                    ticket.Id,
                    orderedSectionStates,
                    blueprintSections,
                    allSlotStates,
                    nowUtc,
                    added => context.TicketSlotStates.Add(added)))
            {
                await context.SaveChangesAsync(cancellationToken);
            }

            slotState = allSlotStates.FirstOrDefault(s => s.SlotId == request.SlotId);
            if (slotState is null)
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SlotLocked);
            }
        }

        if (slotState is not null)
        {
            var reservationId = OfflineAudioCommandHandler.ReservationId(slotState.Id);
            if (await context.AuditLogs.AsNoTracking().AnyAsync(a => a.Id == reservationId, cancellationToken))
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(OfflineAudioCommandHandler.Conflict);
            }

            var slotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
                slotState,
                nowUtc,
                OfficialExamRules.SlotSubmissionGraceSeconds);
            if (slotError is not null)
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(slotError);
            }

            if (!slotState.AllocatedSeconds.HasValue
                && string.Equals(slotState.Status, TicketSlotStatus.NotStarted, StringComparison.Ordinal))
            {
                slotState.Status = TicketSlotStatus.InProgress;
                slotState.StartedAt = sectionState?.StartedAt ?? nowUtc;
                await context.SaveChangesAsync(cancellationToken);
            }
        }
        else
        {
            // Tuyệt đối không lazy-create AllocatedSeconds = null trên Section bật đồng hồ Slot cứng.
            if (slot.Section is not { HasStrictSlotTimers: false })
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SlotLocked);
            }

            if (sectionState is null)
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.SectionLocked);
            }

            slotState = new TicketSlotState
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                SectionStateId = sectionState.Id,
                SlotId = slot.Id,
                SlotOrderInSection = slot.SlotOrderInSection,
                Status = TicketSlotStatus.InProgress,
                AllocatedSeconds = null,
                CarryOverSeconds = 0,
                StartedAt = sectionState.StartedAt ?? nowUtc,
                DeadlineUtc = null,
                UnusedSecondsCarriedOut = 0,
                AudioPlayCount = 0,
                MaxAudioPlays = slot.MaxAudioPlays,
                LastAudioPlayedAt = null
            };
            context.TicketSlotStates.Add(slotState);
            await context.SaveChangesAsync(cancellationToken);
        }

        // Bỏ khóa chờ đếm ngược chuẩn bị (prepSeconds) để thí sinh có thể bấm nghe Audio ngay trong quỹ giờ của Part.
        // Khóa ExecuteTicketDecisionAsync bao trùm cả bước kiểm tra biên nhận idempotency và ghi AuditLog.
        // Vẫn tái kiểm tra thiết bị, quyền sở hữu và đồng hồ phía trên ngay cả khi client retry.
        AuditLog? receipt = null;
        if (request.ClientAttemptId is Guid attemptId && attemptId != Guid.Empty)
        {
            var key = Encoding.UTF8.GetBytes($"slot-audio:{ticket.Id:N}:{request.SlotId:N}:{attemptId:N}");
            var receiptId = new Guid(SHA256.HashData(key).AsSpan(0, 16));
            if (await context.AuditLogs.AsNoTracking().AnyAsync(
                a => a.Id == receiptId && a.Action == AudioPlayAuditAction && a.EntityId == slotState.Id,
                cancellationToken))
            {
                var current = await context.TicketSlotStates.AsNoTracking()
                    .SingleAsync(s => s.Id == slotState.Id, cancellationToken);
                return Success(current);
            }

            receipt = new AuditLog
            {
                Id = receiptId,
                Action = AudioPlayAuditAction,
                UserId = request.ActorUserId,
                EntityName = AudioPlayAuditEntityName,
                EntityId = slotState.Id,
                CreatedAt = nowUtc,
                NewValues = JsonSerializer.Serialize(new
                {
                    ticketId = request.TicketId,
                    slotId = request.SlotId,
                    slotStateId = slotState.Id,
                    clientAttemptId = attemptId.ToString("D")
                })
            };
        }

        // Nhánh PostgreSQL relational: chạy SQL nguyên tử chống race condition
        if (context is DbContext dbContext
            && dbContext.Database.CurrentTransaction is IInfrastructure<DbTransaction> txInfra
            && txInfra.Instance is { Connection: { } connection } dbTransaction)
        {
            await using var cmd = connection.CreateCommand();
            cmd.Transaction = dbTransaction;
            cmd.CommandText = """
                UPDATE ticket_slot_states
                SET audio_play_count = audio_play_count + 1,
                    last_audio_played_at = @now
                WHERE ticket_id = @tid
                  AND slot_id = @sid
                  AND (max_audio_plays IS NULL OR audio_play_count < max_audio_plays)
                """;
            AddParameter(cmd, "@now", nowUtc);
            AddParameter(cmd, "@tid", ticket.Id);
            AddParameter(cmd, "@sid", request.SlotId);

            var affectedRows = await cmd.ExecuteNonQueryAsync(cancellationToken);
            dbContext.Entry(slotState).State = EntityState.Detached;

            if (affectedRows == 0)
            {
                return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.AudioPlayLimitExceeded);
            }

            var updated = await context.TicketSlotStates
                .AsNoTracking()
                .SingleAsync(s => s.TicketId == ticket.Id && s.SlotId == request.SlotId, cancellationToken);

            if (receipt is not null)
            {
                context.AuditLogs.Add(receipt);
                await context.SaveChangesAsync(cancellationToken);
            }

            return Success(updated);
        }
        // Nhánh InMemory fallback (trong cùng khóa ExecuteTicketDecisionAsync)
        if (slotState.MaxAudioPlays.HasValue && slotState.AudioPlayCount >= slotState.MaxAudioPlays.Value)
        {
            return Result<ConsumeSlotAudioPlayResponse>.Failure(OfficialExamErrors.AudioPlayLimitExceeded);
        }

        slotState.AudioPlayCount += 1;
        slotState.LastAudioPlayedAt = nowUtc;
        if (receipt is not null)
        {
            context.AuditLogs.Add(receipt);
        }
        await context.SaveChangesAsync(cancellationToken);
        return Success(slotState);
    }

    private static Result<ConsumeSlotAudioPlayResponse> Success(TicketSlotState state)
    {
        return Result<ConsumeSlotAudioPlayResponse>.Success(new ConsumeSlotAudioPlayResponse(
            TicketId: state.TicketId,
            SlotId: state.SlotId,
            AudioPlayCount: state.AudioPlayCount,
            MaxAudioPlays: state.MaxAudioPlays,
            RemainingAudioPlays: state.MaxAudioPlays.HasValue
                ? Math.Max(0, state.MaxAudioPlays.Value - state.AudioPlayCount)
                : null,
            LastAudioPlayedAt: state.LastAudioPlayedAt));
    }
    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }
}
