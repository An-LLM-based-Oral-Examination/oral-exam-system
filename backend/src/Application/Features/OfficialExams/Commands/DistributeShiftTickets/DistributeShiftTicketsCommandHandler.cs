using System;
using System.Collections.Generic;
using System.Linq;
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

namespace OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;

public sealed class DistributeShiftTicketsCommandHandler(
    IApplicationDbContext context,
    IOfficialExamRandomGenerator? randomGenerator = null)
    : IRequestHandler<DistributeShiftTicketsCommand, Result<DistributeShiftTicketsResponse>>
{
    private readonly IOfficialExamRandomGenerator _randomGenerator =
        randomGenerator ?? CryptoOfficialExamRandomGenerator.Instance;

    public async Task<Result<DistributeShiftTicketsResponse>> Handle(
        DistributeShiftTicketsCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorRole is not null
            && !string.Equals(request.ActorRole, UserRole.ExaminationOfficer, StringComparison.Ordinal))
        {
            return Result<DistributeShiftTicketsResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<DistributeShiftTicketsResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.ShiftId == Guid.Empty)
        {
            return Result<DistributeShiftTicketsResponse>.Failure("Mã ca thi không được để trống.");
        }

        var sessionId = await context.RealExamSessionShifts.AsNoTracking()
            .Where(s => s.Id == request.ShiftId).Select(s => (Guid?)s.SessionId)
            .SingleOrDefaultAsync(cancellationToken);
        if (!sessionId.HasValue)
            return Result<DistributeShiftTicketsResponse>.Failure(OfficialExamErrors.ShiftNotFound);

        return await context.ExecuteOfficialSessionAllocationAsync(sessionId.Value,
            token => context.ExecuteShiftMutationAsync(request.ShiftId, true, DistributeAsync, token), cancellationToken);

        async Task<Result<DistributeShiftTicketsResponse>> DistributeAsync(CancellationToken ct)
        {
            var shift = await context.RealExamSessionShifts
                .Include(s => s.Session)
                .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

            if (shift is null)
            {
                return Result<DistributeShiftTicketsResponse>.Failure(OfficialExamErrors.ShiftNotFound);
            }

            if (string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                || string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<DistributeShiftTicketsResponse>.Failure("CONFLICT: Không thể phát đề cho ca thi đã kết thúc hoặc bị hủy.");
            }

            if (shift.IsExamPublished
                || shift.PublishedAt.HasValue
                || !string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<DistributeShiftTicketsResponse>.Failure(
                    "CONFLICT: Ca thi đã mở đề hoặc đang diễn ra, không thể chạy phát đề lại.");
            }

            if (shift.Session is not null)
            {
                if (string.Equals(shift.Session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(shift.Session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result<DistributeShiftTicketsResponse>.Failure(
                        "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể phát đề cho kỳ thi đã kết thúc hoặc bị hủy.");
                }

                var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                    context,
                    shift.Session.SemesterId,
                    shift.Session.CourseId,
                    ct);
                if (semesterOpenError is not null)
                {
                    return Result<DistributeShiftTicketsResponse>.Failure(semesterOpenError);
                }
            }

            if (shift.EndTime != default && OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime) <= DateTime.UtcNow)
            {
                return Result<DistributeShiftTicketsResponse>.Failure("CONFLICT: Ca thi đã quá giờ kết thúc dự kiến nên không thể phát đề.");
            }

            var tickets = await context.StudentExamTickets
                .Include(t => t.Student)
                .Where(t => t.ShiftId == request.ShiftId)
                .OrderBy(t => t.SeatNumber)
                .ToListAsync(ct);

            if (tickets.Count == 0)
            {
                return Result<DistributeShiftTicketsResponse>.Failure(
                    "CONFLICT: Ca thi chưa có thí sinh nào được phân bổ vé để phát đề.");
            }

            var unsetTickets = tickets
                .Where(t => !t.SessionSetId.HasValue
                    && string.Equals(t.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (unsetTickets.Count == 0)
            {
                return Result<DistributeShiftTicketsResponse>.Success(new DistributeShiftTicketsResponse(
                    shift.Id,
                    0,
                    "Tất cả vé thi trong ca thi đã được gán bộ đề.",
                    Array.Empty<DistributeShiftTicketsItemDto>()));
            }

            var plan = await ExamSetAllocationPlan.LoadAsync(context, shift.SessionId, ct);
            if (!plan.IsValid)
                return Result<DistributeShiftTicketsResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);

            var candidateSessionSets = plan.Reserve(shift.Id, unsetTickets.Count,
                request.AllowRandomShuffle || plan.Shared ? _randomGenerator : null);
            if (candidateSessionSets.Count < unsetTickets.Count)
            {
                return Result<DistributeShiftTicketsResponse>.Failure(
                    $"UNPROCESSABLE: Chưa đủ bộ đề đã bàn giao cho ca thi: cần cấp {(plan.Shared ? 1 : unsetTickets.Count)} bộ đề, hiện chỉ có {candidateSessionSets.Count} bộ đề khả dụng.");
            }

            var distributedItems = new List<DistributeShiftTicketsItemDto>(unsetTickets.Count);
            for (var i = 0; i < unsetTickets.Count; i++)
            {
                var ticket = unsetTickets[i];
                var sessionSet = candidateSessionSets[i];
                ticket.SessionSetId = sessionSet.Id;
                distributedItems.Add(new DistributeShiftTicketsItemDto(
                    ticket.Id,
                    ticket.Student?.StudentCode ?? string.Empty,
                    ticket.SeatNumber,
                    sessionSet.ExamSetId));
            }

            var components = await context.OfficialExamSessions.AsNoTracking()
                .Where(session => session.Id == shift.SessionId)
                .Select(session => new
                {
                    CourseCode = session.Course.Code,
                    SemesterCode = session.Semester != null
                        ? session.Semester.Code
                        : (session.Course.Semester != null ? session.Course.Semester.Code : null),
                    session.ExamAttemptType
                })
                .SingleOrDefaultAsync(ct);

            List<(StudentExamTicket Ticket, string Prefix)>? codeAllocations = null;
            if (components is not null
                && ExamTicketCodeAllocator.TryBuildPrefix(
                    components.CourseCode, components.SemesterCode, shift.ShiftName, components.ExamAttemptType, out var prefix))
            {
                codeAllocations = unsetTickets.Select(ticket => (Ticket: ticket, Prefix: prefix)).ToList();
                await ExamTicketCodeAllocator.AllocateCodesAsync(context, codeAllocations, ct);
            }

            context.AuditLogs.Add(new AuditLog
            {
                UserId = request.ActorUserId,
                Action = "OFFICIAL_SHIFT_TICKETS_DISTRIBUTED",
                EntityName = nameof(RealExamSessionShift),
                EntityId = shift.Id,
                NewValues = JsonSerializer.Serialize(new
                {
                    shiftId = shift.Id,
                    totalDistributed = distributedItems.Count,
                    allowRandomShuffle = request.AllowRandomShuffle,
                    distributed = distributedItems.Select(d => new { d.TicketId, d.SeatNumber, d.ExamSetId }).ToArray()
                }),
                CreatedAt = DateTime.UtcNow
            });

            if (codeAllocations is null)
                await context.SaveChangesAsync(ct);
            else
                await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(context, codeAllocations, ct);
            distributedItems = distributedItems.Select((item, index) =>
                item with { ExamCode = unsetTickets[index].ExamCode }).ToList();

            return Result<DistributeShiftTicketsResponse>.Success(new DistributeShiftTicketsResponse(
                shift.Id,
                distributedItems.Count,
                $"Đã phát đề cho {distributedItems.Count} thí sinh trong phòng.",
                distributedItems));
        }
    }
}
