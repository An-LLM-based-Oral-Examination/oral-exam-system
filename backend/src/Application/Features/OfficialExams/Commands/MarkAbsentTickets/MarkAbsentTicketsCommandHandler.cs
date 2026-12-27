using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;

public sealed class MarkAbsentTicketsCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<MarkAbsentTicketsCommand, Result<MarkAbsentTicketsResponseDto>>
{
    private const int MaxReasonLength = 450;
    private const string DefaultAbsentReason = "Thí sinh vắng mặt không dự thi trong ca thi chính thức.";
    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<MarkAbsentTicketsResponseDto>> Handle(
        MarkAbsentTicketsCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<MarkAbsentTicketsResponseDto>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<MarkAbsentTicketsResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        var trimmedReason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        if (trimmedReason is { Length: > MaxReasonLength })
        {
            return Result<MarkAbsentTicketsResponseDto>.Failure(
                $"VALIDATION: Lý do chốt vắng thi không được vượt quá {MaxReasonLength} ký tự.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.ExaminationOfficer or UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<MarkAbsentTicketsResponseDto>.Failure(
                "FORBIDDEN: Chỉ Cán bộ Khảo thí, Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền chốt vắng thi.");
        }

        return await context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: true,
            async ct =>
            {
                var shift = await context.RealExamSessionShifts
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift is null)
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
                }

                if (!await OfficialExamAuthorization.CanAuditShiftAsync(context, actor.Id, shift, ct))
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure(
                        "FORBIDDEN: Bạn không phải Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học này.");
                }

                if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure(
                        "CONFLICT: Không thể chốt vắng thi cho ca thi đã bị hủy.");
                }

                var now = _clock.GetUtcNow().UtcDateTime;
                var maxEnd = await ExamShiftWindow.MaxEndForShiftAsync(context, shift, ct);
                var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                    || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                        && shift.EndTime != default
                        && now >= maxEnd.Add(ExamShiftWindow.SubmissionGracePeriod));

                if (!isEnded)
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure(
                        "CONFLICT: Chỉ có thể chốt vắng thi sau khi ca thi đã kết thúc.");
                }

                if (await RecoveryGate.BlocksClose(context, shift.Id, ct, now))
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure(
                        "CONFLICT: Ca thi vẫn còn sự cố khôi phục hoặc bài thi đang đồng bộ chưa xử lý xong, chưa thể chốt vắng thi.");
                }

                var closeResult = new ShiftCloseFinalizationResult(0, 0);
                var statusUpdatedToCompleted = false;
                if (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    closeResult = await OfficialExamShiftCloseHelper.FinalizeInProgressTicketsAsync(
                        context,
                        shift.Id,
                        actor.Id,
                        now,
                        ct);
                    shift.Status = ExamShiftWindow.Completed;
                    statusUpdatedToCompleted = true;
                }

                var tickets = await context.StudentExamTickets
                    .AsSplitQuery()
                    .Include(t => t.Student)
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.GradingJob)
                    .Where(t => t.ShiftId == shift.Id)
                    .OrderBy(t => t.SeatNumber)
                    .ToListAsync(ct);

                if (tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue))
                {
                    return Result<MarkAbsentTicketsResponseDto>.Failure(
                        "CONFLICT: Ca thi đã được công bố điểm, không thể chốt vắng thi.");
                }

                var absentTickets = tickets
                    .Where(OfficialExamTicketScoreHelper.IsEligibleForAbsentMarking)
                    .ToList();
                var unlockedExistingAbsentTickets = tickets
                    .Where(t => !t.IsLocked && OfficialExamTicketScoreHelper.IsAbsent(t))
                    .ToList();

                var allAbsentTicketIdSet = absentTickets
                    .Concat(unlockedExistingAbsentTickets)
                    .Select(t => t.Id)
                    .ToHashSet();
                var allNonAbsentTicketsLocked = tickets
                    .Where(t => !allAbsentTicketIdSet.Contains(t.Id))
                    .All(t => t.IsLocked);
                var shouldSealAbsentTicketsNow = string.Equals(actor.Role, UserRole.ExaminationOfficer, StringComparison.OrdinalIgnoreCase)
                    || shift.GradingFinalizedAt.HasValue
                    || allNonAbsentTicketsLocked;

                if (absentTickets.Count == 0 && (!shouldSealAbsentTicketsNow || unlockedExistingAbsentTickets.Count == 0))
                {
                    if (statusUpdatedToCompleted || closeResult.AutoSubmittedCount > 0 || closeResult.DemotedToScheduledCount > 0)
                    {
                        await context.SaveChangesAsync(ct);
                    }

                    return Result<MarkAbsentTicketsResponseDto>.Success(
                        new MarkAbsentTicketsResponseDto(
                            shift.Id,
                            0,
                            Array.Empty<string>(),
                            now,
                            "Không có thí sinh vắng thi nào cần chốt điểm 0."));
                }

                var reasonBody = string.IsNullOrWhiteSpace(trimmedReason) ? DefaultAbsentReason : trimmedReason;
                var formattedReason = reasonBody.StartsWith("[ABSENT]", StringComparison.OrdinalIgnoreCase)
                    ? reasonBody
                    : $"[ABSENT] {reasonBody}";

                var markedCodes = new List<string>(absentTickets.Count + unlockedExistingAbsentTickets.Count);

                foreach (var ticket in absentTickets)
                {
                    ticket.Status = shouldSealAbsentTicketsNow ? ExamTicketStatus.Locked : ExamTicketStatus.Audited;
                    ticket.SubmittedAt = now;
                    if (shouldSealAbsentTicketsNow)
                    {
                        ticket.IsLocked = true;
                    }

                    var audit = new LecturerAudit
                    {
                        Id = Guid.NewGuid(),
                        TicketId = ticket.Id,
                        LecturerId = actor.Id,
                        OriginalAiScore = 0.00m,
                        AuditedScore = 0.00m,
                        OverrideReason = formattedReason,
                        IsLocked = shouldSealAbsentTicketsNow,
                        AuditedAt = now
                    };

                    context.LecturerAudits.Add(audit);
                    ticket.LecturerAudit = audit;
                    markedCodes.Add(ticket.Student?.StudentCode ?? ticket.StudentId.ToString("D"));
                }

                if (shouldSealAbsentTicketsNow)
                {
                    foreach (var existingAbsent in unlockedExistingAbsentTickets)
                    {
                        existingAbsent.IsLocked = true;
                        existingAbsent.Status = ExamTicketStatus.Locked;
                        if (existingAbsent.LecturerAudit is not null)
                        {
                            existingAbsent.LecturerAudit.IsLocked = true;
                        }
                        markedCodes.Add(existingAbsent.Student?.StudentCode ?? existingAbsent.StudentId.ToString("D"));
                    }
                }

                if (shouldSealAbsentTicketsNow
                    && !shift.GradingFinalizedAt.HasValue
                    && tickets.Count > 0
                    && tickets.All(t => t.IsLocked)
                    && tickets.All(OfficialExamTicketScoreHelper.HasCompleteScore)
                    && !tickets.Any(OfficialExamTicketScoreHelper.HasPendingAiRoleplayOutageReview))
                {
                    shift.GradingFinalizedAt = now;
                }

                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actor.Id,
                    Action = "OFFICIAL_SHIFT_ABSENT_MARKED",
                    EntityName = "real_exam_session_shifts",
                    EntityId = shift.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        markedCount = markedCodes.Count,
                        studentCodes = markedCodes,
                        sealedLocked = shouldSealAbsentTicketsNow,
                        reason = formattedReason
                    }, AuditJsonOptions),
                    CreatedAt = now
                });

                await context.SaveChangesAsync(ct);

                return Result<MarkAbsentTicketsResponseDto>.Success(
                    new MarkAbsentTicketsResponseDto(
                        shift.Id,
                        markedCodes.Count,
                        markedCodes,
                        now,
                        $"Đã chốt vắng thi (0.00 điểm) cho {markedCodes.Count} thí sinh."));
            },
            cancellationToken);
    }
}
