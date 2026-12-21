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

                var tickets = await context.StudentExamTickets
                    .AsSplitQuery()
                    .Include(t => t.Student)
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.Submissions)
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

                if (absentTickets.Count == 0)
                {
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

                var markedCodes = new List<string>(absentTickets.Count);

                foreach (var ticket in absentTickets)
                {
                    ticket.Status = ExamTicketStatus.Audited;
                    ticket.SubmittedAt = now;

                    var audit = new LecturerAudit
                    {
                        Id = Guid.NewGuid(),
                        TicketId = ticket.Id,
                        LecturerId = actor.Id,
                        OriginalAiScore = 0.00m,
                        AuditedScore = 0.00m,
                        OverrideReason = formattedReason,
                        IsLocked = false,
                        AuditedAt = now
                    };

                    context.LecturerAudits.Add(audit);
                    ticket.LecturerAudit = audit;
                    markedCodes.Add(ticket.Student?.StudentCode ?? ticket.StudentId.ToString("D"));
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
                        markedCount = absentTickets.Count,
                        studentCodes = markedCodes,
                        reason = formattedReason
                    }, AuditJsonOptions),
                    CreatedAt = now
                });

                await context.SaveChangesAsync(ct);

                return Result<MarkAbsentTicketsResponseDto>.Success(
                    new MarkAbsentTicketsResponseDto(
                        shift.Id,
                        absentTickets.Count,
                        markedCodes,
                        now,
                        $"Đã chốt vắng thi (0.00 điểm) cho {absentTickets.Count} thí sinh."));
            },
            cancellationToken);
    }
}
