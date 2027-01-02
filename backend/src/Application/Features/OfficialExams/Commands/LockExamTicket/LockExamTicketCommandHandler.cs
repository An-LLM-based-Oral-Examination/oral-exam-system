using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;

/// <summary>
/// Handler thực thi khóa một chiều (One-Way Lock) điểm cho một vé thi cụ thể trên Evidence Panel (MF-04 / R2.1).
/// </summary>
public sealed class LockExamTicketCommandHandler
    : IRequestHandler<LockExamTicketCommand, Result<LockExamTicketResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public LockExamTicketCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<LockExamTicketResponseDto>> Handle(
        LockExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<LockExamTicketResponseDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người thực hiện thao tác.");
        }

        var actor = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId && u.IsActive, cancellationToken);

        if (actor is null)
        {
            return Result<LockExamTicketResponseDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người thực hiện thao tác.");
        }

        if (actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<LockExamTicketResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giảng viên hoặc Trưởng Bộ Môn mới có quyền khóa điểm bài thi.");
        }

        var shiftId = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => (Guid?)t.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!shiftId.HasValue)
        {
            return Result<LockExamTicketResponseDto>.Failure(
                "NOT_FOUND: Không tìm thấy vé thi.");
        }

        return await _context.ExecuteShiftMutationAsync(
            shiftId.Value,
            isOfficial: true,
            async ct =>
            {
                var ticket = await _context.StudentExamTickets
                    .Include(t => t.LecturerAudit)
                    .Include(t => t.SectionStates)
                    .Include(t => t.SlotStates)
                    .Include(t => t.Submissions)
                        .ThenInclude(s => s.GradingJob)
                    .AsSplitQuery()
                    .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "NOT_FOUND: Không tìm thấy vé thi.");
                }

                if (!await OfficialExamAuthorization.CanOverrideOrLockTicketAsync(_context, actor.Id, ticket, ct))
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "FORBIDDEN: Chỉ Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học mới có quyền khóa điểm bài thi.");
                }

                var now = DateTime.UtcNow;

                if (ticket.IsLocked)
                {
                    return Result<LockExamTicketResponseDto>.Success(
                        new LockExamTicketResponseDto(
                            ticket.Id,
                            true,
                            now,
                            ticket.Status,
                            "Điểm bài thi đã được khóa một chiều trước đó."));
                }

                var shift = await _context.RealExamSessionShifts
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, ct);
                if (shift is not null)
                {
                    if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<LockExamTicketResponseDto>.Failure(
                            "CONFLICT: Ca thi đã bị hủy, không thể khóa điểm bài thi.");
                    }

                    if (string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<LockExamTicketResponseDto>.Failure(
                            "CONFLICT: Ca thi chưa diễn ra, không thể khóa điểm bài thi.");
                    }

                    var effectiveShiftEnd = ExamShiftWindow.EndFor(ticket, shift);
                    if (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                        && effectiveShiftEnd != default
                        && now < NormalizeUtc(effectiveShiftEnd).Add(ExamShiftWindow.SubmissionGracePeriod))
                    {
                        return Result<LockExamTicketResponseDto>.Failure(
                            "CONFLICT: Ca thi chưa kết thúc (bao gồm thời gian ân hạn nộp bài), không thể khóa điểm bài thi.");
                    }
                }

                if (await OfficialExamReconciliation05AHelper.HasPendingForTicketAsync(_context, ticket.Id, ct))
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        OfficialExamErrors.Unresolved05AReconciliation);
                }

                // Chặn rửa vé vi phạm Kiosk (Status == LOCKED, IsLocked == false) sang khóa điểm tay (IsLocked == true),
                // tránh vô hiệu hóa SuspendExamTicket của Khảo thí và lách chốt chặn UT-DEF-001 tại PublishGrades.
                if (ticket.Status == ExamTicketStatus.Locked)
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "CONFLICT: Vé thi đang bị khóa do vi phạm quy chế Kiosk và chưa được xử lý. Cần quyết định đình chỉ hoặc hậu kiểm trước khi khóa điểm.");
                }

                if (ticket.Status is not (ExamTicketStatus.AiGraded or ExamTicketStatus.Audited or ExamTicketStatus.Published))
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "UNPROCESSABLE: Không thể khóa điểm khi bài thi chưa hoàn tất chấm điểm hoặc hậu kiểm.");
                }

                var nonDraftSubmissions = ticket.Submissions
                    .Where(OfficialExamTicketScoreHelper.IsScoreTarget)
                    .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                    .ToList();

                if (ticket.Submissions.Any(s => s.RoleplayResponseMode != null &&
                    OfficialExamTicketScoreHelper.IsUnconfirmedAiRoleplayOutageSubmission(s)))
                    return Result<LockExamTicketResponseDto>.Failure(
                        "UNPROCESSABLE: Giảng viên cần xác nhận điểm hội thoại gặp sự cố trước khi khóa.");

                var hasInFlightGradingJob = nonDraftSubmissions.Any(s =>
                    s.GradingJob is not null
                    && (string.Equals(s.GradingJob.Status, "pending", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(s.GradingJob.Status, "processing", StringComparison.OrdinalIgnoreCase)));
                if (hasInFlightGradingJob)
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "CONFLICT: Không thể khóa điểm khi bài thi vẫn còn câu hỏi đang trong hàng đợi chấm điểm AI (pending/processing).");
                }

                var pendingWords = ticket.Submissions.Where(s => s.RequiresPronunciationReview).ToList();
                var accepted = (request.AcceptedPronunciationIds ?? Array.Empty<Guid>()).ToHashSet();
                if (OfficialExamTicketScoreHelper.HasPendingPronunciationReview(ticket) &&
                    (!accepted.SetEquals(pendingWords.Select(s => s.Id)) ||
                     pendingWords.Any(s => !nonDraftSubmissions.Contains(s) ||
                         (s.FinalScore ?? s.AiScore) is not (>= 0m and <= 10m))))
                    return Result<LockExamTicketResponseDto>.Failure(
                        "UNPROCESSABLE: Hãy tải lại bài và xác nhận các từ cần kiểm tra phát âm đã có điểm.");

                var hasValidScore = ticket.LecturerAudit != null
                    ? (!OfficialExamTicketScoreHelper.IsAbsentOrSuspended(ticket)
                        && nonDraftSubmissions.Count > 0
                        && OfficialExamTicketScoreHelper.HasUnresolvedFailedSubmission(nonDraftSubmissions)
                        ? false
                        : (ticket.LecturerAudit.AuditedScore is >= 0m and <= 10m
                            && !string.IsNullOrWhiteSpace(ticket.LecturerAudit.OverrideReason)))
                    : (nonDraftSubmissions.Count > 0
                        && nonDraftSubmissions.All(s =>
                            s.GradingStatus is "ai_graded" or "audited"
                            && s.GradingJob?.Status is null or "completed"
                            && (s.FinalScore ?? s.AiScore) is >= 0m and <= 10m));

                if (!hasValidScore)
                {
                    return Result<LockExamTicketResponseDto>.Failure(
                        "UNPROCESSABLE: Không thể khóa điểm khi bài thi chưa có điểm chấm đầy đủ.");
                }

                foreach (var submission in nonDraftSubmissions)
                {
                    submission.FinalScore ??= submission.AiScore;
                    if (accepted.Contains(submission.Id)) submission.RequiresPronunciationReview = false;
                }

                // Niêm phong lượt ghi âm đã chọn trước khi khóa một chiều: bản thừa vào hàng đợi xóa R2 trong CÙNG SaveChanges
                // (OneWayLockInterceptor kiểm tra IsLocked đã lưu trong CSDL nên bước này chưa bị chặn).
                await RecordingPolicy.SealPendingAsync(_context, ticket.Id, null, now, ct);

                TicketSectionClockHelper.CloseOpenSectionsOnFinalize(
                    ticket.SectionStates,
                    now,
                    SectionCompletionReason.TicketLocked);
                TicketSlotClockHelper.CloseOpenSlotsOnFinalize(
                    ticket.SlotStates,
                    now,
                    SlotCompletionReason.TicketLocked);

                ticket.IsLocked = true;

                if (ticket.Status != ExamTicketStatus.Published)
                {
                    ticket.Status = ExamTicketStatus.Locked;
                }

                if (ticket.LecturerAudit != null && !ticket.LecturerAudit.IsLocked)
                {
                    ticket.LecturerAudit.IsLocked = true;
                }

                _context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = actor.Id,
                    Action = "LOCK_TICKET_GRADE",
                    EntityName = "student_exam_tickets",
                    EntityId = ticket.Id,
                    NewValues = pendingWords.Count > 0 && accepted.Count > 0
                        ? "is_locked=true;accepted_pronunciation=" + string.Join(",", pendingWords.Select(s => s.Id))
                        : "is_locked=true",
                    CreatedAt = now
                });

                await _context.SaveChangesAsync(ct);

                return Result<LockExamTicketResponseDto>.Success(
                    new LockExamTicketResponseDto(
                        ticket.Id,
                        true,
                        now,
                        ticket.Status,
                        "Điểm bài thi đã được khóa một chiều thành công. Hồ sơ khảo thí đã được niêm phong vĩnh viễn (chỉ mở đường cập nhật điểm khi có quyết định phân công chấm lại phúc khảo từ Phòng Khảo thí)."));
            },
            cancellationToken);
    }

    private static DateTime NormalizeUtc(DateTime value) =>
        value.Kind switch
        {
            DateTimeKind.Utc => value,
            DateTimeKind.Local => value.ToUniversalTime(),
            _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
        };
}
