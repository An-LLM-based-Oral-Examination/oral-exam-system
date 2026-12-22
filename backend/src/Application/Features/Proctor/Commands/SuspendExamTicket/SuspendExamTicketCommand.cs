using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Proctor.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Proctor.Commands.SuspendExamTicket;

public sealed record SuspendExamTicketCommand(
    Guid ActorUserId,
    Guid TicketId,
    string Reason,
    int? BlurViolationCount = null,
    Guid? ReviewLogId = null) : IRequest<Result<TicketProctorActionResponseDto>>;

public sealed class SuspendExamTicketCommandHandler
    : IRequestHandler<SuspendExamTicketCommand, Result<TicketProctorActionResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public SuspendExamTicketCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<TicketProctorActionResponseDto>> Handle(
        SuspendExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        if (!await ProctorAuthorization.CanSuspendAsync(_context, request.ActorUserId, cancellationToken))
            return Result<TicketProctorActionResponseDto>.Failure(ProctorAuthorization.Forbidden);

        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 10)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "VALIDATION: Lý do đình chỉ thi Kiosk phải có tối thiểu 10 ký tự.");
        }

        var shiftId = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy vé thi trong hệ thống.");
        }

        return await _context.ExecuteShiftMutationAsync(
            shiftId.Value,
            isOfficial: true,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<TicketProctorActionResponseDto>> HandleLockedAsync(
        SuspendExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        var ticket = await _context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy vé thi trong hệ thống.");
        }

        var shift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == ticket.ShiftId)
            .Select(s => new { s.Status, s.IsExamPublished })
            .FirstOrDefaultAsync(cancellationToken);

        if (shift is not null)
        {
            if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    "CONFLICT: Ca thi đã bị hủy, không thể đình chỉ vé thi này.");
            }

            if (!shift.IsExamPublished
                || string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<TicketProctorActionResponseDto>.Failure(
                    "CONFLICT: Ca thi chưa mở hoặc chưa xuất bản đề thi, không thể đình chỉ vé thi này.");
            }
        }

        // Cho phép Khảo thí đình chỉ & gán 0đ cả vé bị Kiosk auto-lock do vi phạm (Status == LOCKED, IsLocked == false, chưa công bố)
        // để mở lối thoát cho PublishGrades cả ca thi; chỉ chặn khi đã One-Way Lock hoặc công bố điểm.
        if (ticket.IsLocked
            || (ticket.LecturerAudit?.IsLocked ?? false)
            || ticket.GradesPublishedAt.HasValue
            || ticket.Status == ExamTicketStatus.Published)
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "LOCKED: Điểm thi đã được công bố và khóa một chiều, không thể đình chỉ vé thi này.");
        }

        if (OfficialExamTicketScoreHelper.IsAbsent(ticket))
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "CONFLICT: Vé thi đã được chốt vắng thi ([ABSENT]), không thể ghi đè sang trạng thái đình chỉ vi phạm.");
        }

        if (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
        {
            return Result<TicketProctorActionResponseDto>.Failure(
                "CONFLICT: Thí sinh chưa điểm danh vào thi (SCHEDULED), không thể đình chỉ vi phạm; hãy chốt vắng thi sau khi đóng ca.");
        }

        // Read under the shift/ticket locks so a dismissed request cannot suspend a ticket.
        var pending = await DisciplineReview.Pending(_context).Where(l => l.TicketId == ticket.Id)
            .Select(l => l.Id).ToListAsync(cancellationToken);
        if (request.ReviewLogId is Guid reviewId && !pending.Contains(reviewId))
            return Result<TicketProctorActionResponseDto>.Failure("INCIDENT_NOT_OPEN");

        var now = DateTime.UtcNow;
        var trimmedReason = request.Reason.Trim();
        var formattedReason = request.BlurViolationCount.HasValue
            ? $"[SUSPENDED - Blur={request.BlurViolationCount.Value}] {trimmedReason}"
            : $"[SUSPENDED] {trimmedReason}";

        var oldStatus = ticket.Status;
        ticket.Status = ExamTicketStatus.Audited;
        ticket.SubmittedAt ??= now;

        foreach (var submission in ticket.Submissions.Where(s =>
            !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
        {
            submission.RequiresPronunciationReview = false;
            submission.FinalScore = 0.00m;
            submission.GradingStatus = "audited";
            submission.IsSuspicious = true;
            submission.SuspiciousReason = formattedReason;

            if (submission.GradingJob is not null
                && (string.Equals(submission.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(submission.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)))
            {
                submission.GradingJob.Status = "completed";
                submission.GradingJob.LockedUntil = null;
                submission.GradingJob.CompletedAt ??= now;
                submission.GradingJob.LastError = "TICKET_SUSPENDED";
                submission.GradingJob.UpdatedAt = now;
            }
        }

        if (ticket.LecturerAudit is null)
        {
            var audit = new LecturerAudit
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                LecturerId = request.ActorUserId,
                OriginalAiScore = 0.00m,
                AuditedScore = 0.00m,
                OverrideReason = formattedReason,
                IsLocked = false,
                AuditedAt = now
            };
            _context.LecturerAudits.Add(audit);
        }
        else
        {
            ticket.LecturerAudit.LecturerId = request.ActorUserId;
            ticket.LecturerAudit.AuditedScore = 0.00m;
            ticket.LecturerAudit.OverrideReason = formattedReason;
            ticket.LecturerAudit.AuditedAt = now;
        }

        await RecordingPolicy.SealPendingAsync(_context, ticket.Id, null, now, cancellationToken);

        if (ticket.SectionStates.Count > 0)
        {
            TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                ticket.SectionStates,
                now,
                SectionCompletionReason.TicketLocked);
        }

        if (ticket.SlotStates.Count > 0)
        {
            TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                ticket.SlotStates,
                now,
                SlotCompletionReason.TicketLocked);
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId == Guid.Empty ? null : request.ActorUserId,
            Action = "KIOSK_TICKET_SUSPENDED",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = $"status={oldStatus}",
            NewValues = formattedReason,
            CreatedAt = now
        });

        foreach (var logId in pending)
            DisciplineReview.Record(_context, logId, request.ActorUserId, DisciplineReview.Granted, trimmedReason, now);

        var openRecoveryIncidents = await _context.ExamRecoveryIncidents
            .Where(i => i.TicketId == ticket.Id
                && (i.Status == "OPEN" || i.Status == "FORWARDED" || i.Status == "APPROVED" || i.Status == "LATE_ALLOWED"))
            .ToListAsync(cancellationToken);

        if (openRecoveryIncidents.Count > 0)
        {
            const string autoCloseReason = "Tự động đóng do đình chỉ vé thi";
            var autoCloseDecisionJson = JsonSerializer.Serialize(new RecoveryDecision("RESOLVE", autoCloseReason));
            foreach (var incident in openRecoveryIncidents)
            {
                incident.Status = "RESOLVED";
                incident.ResolvedBy = request.ActorUserId;
                incident.ResolvedAt = now;
                incident.Reason = autoCloseReason;
                _context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId == Guid.Empty ? null : request.ActorUserId,
                    Action = "RESOLVE",
                    EntityName = "exam_recovery_incidents",
                    EntityId = incident.Id,
                    NewValues = autoCloseDecisionJson,
                    CreatedAt = now
                });
            }
        }

        await _context.SaveChangesAsync(cancellationToken);

        return Result<TicketProctorActionResponseDto>.Success(new TicketProctorActionResponseDto
        {
            TicketId = ticket.Id,
            ShiftId = ticket.ShiftId,
            StudentId = ticket.StudentId,
            StudentCode = ticket.Student?.StudentCode ?? string.Empty,
            FullName = ticket.Student?.FullName ?? string.Empty,
            SeatNumber = ticket.SeatNumber,
            IpAddress = ticket.IpAddress,
            Status = ticket.Status,
            IsSuspended = true,
            SuspensionReason = formattedReason,
            UpdatedAt = now
        });
    }
}
