using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.InClassShifts.Commands.ReportInClassSecurityEvent;

public sealed class ReportInClassSecurityEventCommandHandler(
    IApplicationDbContext context,
    IInClassShiftSecurityMonitor securityMonitor)
    : IRequestHandler<ReportInClassSecurityEventCommand, Result<ReportInClassSecurityEventResponse>>
{
    public async Task<Result<ReportInClassSecurityEventResponse>> Handle(
        ReportInClassSecurityEventCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ShiftId == Guid.Empty)
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        if (request.StudentId == Guid.Empty)
        {
            return Result<ReportInClassSecurityEventResponse>.Failure($"FORBIDDEN: {InClassShiftErrors.StudentNotEnrolled}");
        }

        var shift = await context.InClassExamShifts
            .Include(s => s.Class)
                .ThenInclude(c => c.Course)
            .Include(s => s.Class)
                .ThenInclude(c => c.CourseOffering)
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ShiftNotFound);
        }

        if (!await InClassShiftAcademicContext.IsOperationalAsync(context, shift.Class, cancellationToken))
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ClassNotFound);
        }

        if (InClassShiftLifecycle.TryCloseIfDue(shift, DateTime.UtcNow))
        {
            await context.SaveChangesAsync(cancellationToken);
            securityMonitor.ClearShiftHolds(shift.Id);
        }

        if (shift.IsLocked || string.Equals(shift.Status, "FINALIZED", StringComparison.OrdinalIgnoreCase))
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ShiftLocked);
        }

        if (shift.Status is "CLOSED" or "ENDED")
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ShiftClosed);
        }

        if (!string.Equals(shift.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase))
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(InClassShiftErrors.ShiftNotOpen);
        }

        var participant = await context.InClassShiftParticipants
            .AsNoTracking()
            .Include(p => p.Student)
            .FirstOrDefaultAsync(
                p => p.ShiftId == shift.Id && p.StudentId == request.StudentId,
                cancellationToken);

        if (participant is null)
        {
            return Result<ReportInClassSecurityEventResponse>.Failure(
                $"NOT_FOUND: {InClassShiftErrors.ParticipantNotFound}");
        }

        var isActiveParticipant = !participant.FinishedAt.HasValue &&
            (string.Equals(participant.Status, "JOINED", StringComparison.OrdinalIgnoreCase) ||
             string.Equals(participant.Status, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase));

        if (!isActiveParticipant)
        {
            return Result<ReportInClassSecurityEventResponse>.Success(
                new ReportInClassSecurityEventResponse(
                    Recorded: false,
                    AlertTriggered: false,
                    OccurrenceCount: 0,
                    Alert: null));
        }

        var normalizedEventType = string.IsNullOrWhiteSpace(request.EventType)
            ? "FOCUS_LOSS"
            : request.EventType.Trim().ToUpperInvariant();

        await securityMonitor.EnsureShiftHydratedAsync(context, shift.Id, cancellationToken);

        // Chỉ phát cảnh báo cho Giảng viên theo dõi tại lớp, tuyệt đối KHÔNG tự động khóa bài làm của sinh viên.
        var alert = securityMonitor.RecordFocusIncident(
            shift.Id,
            request.StudentId,
            participant.Student?.StudentCode,
            participant.Student?.FullName,
            normalizedEventType,
            request.FocusLossCount,
            request.AwayDurationSeconds,
            request.IpAddress,
            out var effectiveCount);

        if (alert is not null)
        {
            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = request.StudentId,
                Action = "IN_CLASS_FOCUS_ALERT",
                EntityName = "in_class_exam_shifts",
                EntityId = shift.Id,
                NewValues = JsonSerializer.Serialize(new
                {
                    alertId = alert.AlertId,
                    studentId = request.StudentId,
                    studentCode = alert.StudentCode,
                    studentName = alert.StudentName,
                    severity = alert.Severity,
                    message = alert.Message,
                    eventType = normalizedEventType,
                    occurrenceCount = alert.OccurrenceCount,
                    awayDurationSeconds = alert.AwayDurationSeconds
                }),
                IpAddress = alert.IpAddress,
                CreatedAt = alert.OccurredAtUtc
            });
            await context.SaveChangesAsync(cancellationToken);
        }

        return Result<ReportInClassSecurityEventResponse>.Success(
            new ReportInClassSecurityEventResponse(
                Recorded: true,
                AlertTriggered: alert is not null,
                OccurrenceCount: effectiveCount,
                Alert: alert));
    }
}
