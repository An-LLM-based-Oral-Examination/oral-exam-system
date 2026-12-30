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
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;

public sealed class PublishSessionGradesCommandHandler(
    IApplicationDbContext context,
    IPdfDigitalSigner? pdfSigner = null,
    TimeProvider? clock = null)
    : IRequestHandler<PublishSessionGradesCommand, Result<PublishSessionGradesResponseDto>>
{
    private readonly IApplicationDbContext _context = context;
    private readonly IPdfDigitalSigner? _pdfSigner = pdfSigner;
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<PublishSessionGradesResponseDto>> Handle(
        PublishSessionGradesCommand request,
        CancellationToken cancellationToken)
    {
        var actor = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.OfficerUserId, cancellationToken);

        if (actor is null)
        {
            return Result<PublishSessionGradesResponseDto>.Failure($"NOT_FOUND: {PublishGradesErrors.ActorNotFound}");
        }

        if (!actor.IsActive || actor.Role != UserRole.ExaminationOfficer)
        {
            return Result<PublishSessionGradesResponseDto>.Failure($"FORBIDDEN: {PublishGradesErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<PublishSessionGradesResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        return await _context.ExecuteOfficialSessionAllocationAsync(
            request.SessionId,
            async sessionCt =>
            {
                var sortedShiftIds = await _context.RealExamSessionShifts
                    .AsNoTracking()
                    .Where(s => s.SessionId == request.SessionId && s.Status.ToLower() != ExamShiftWindow.Cancelled)
                    .OrderBy(s => s.Id)
                    .Select(s => s.Id)
                    .ToListAsync(sessionCt);

                return await ExecuteWithSortedShiftLocksAsync(
                    sortedShiftIds,
                    0,
                    lockedCt => PublishSessionLockedAsync(request, lockedCt),
                    sessionCt);
            },
            cancellationToken);
    }

    private async Task<T> ExecuteWithSortedShiftLocksAsync<T>(
        IReadOnlyList<Guid> sortedShiftIds,
        int index,
        Func<CancellationToken, Task<T>> action,
        CancellationToken ct)
    {
        if (index >= sortedShiftIds.Count)
        {
            return await action(ct);
        }

        return await _context.ExecuteShiftMutationAsync(
            sortedShiftIds[index],
            isOfficial: true,
            innerCt => ExecuteWithSortedShiftLocksAsync(sortedShiftIds, index + 1, action, innerCt),
            ct);
    }

    private async Task<Result<PublishSessionGradesResponseDto>> PublishSessionLockedAsync(
        PublishSessionGradesCommand request,
        CancellationToken ct)
    {
        var session = await _context.OfficialExamSessions
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, ct);

        if (session is null)
        {
            return Result<PublishSessionGradesResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<PublishSessionGradesResponseDto>.Failure(
                "CONFLICT: SESSION_CANCELLED: Đợt thi đã bị hủy, không thể công bố điểm.");
        }

        var shifts = await _context.RealExamSessionShifts
            .Include(s => s.Session)
                .ThenInclude(sess => sess.Course)
                    .ThenInclude(c => c.Semester)
            .Include(s => s.Session)
                .ThenInclude(sess => sess.Semester)
            .Include(s => s.ProctorUser)
            .Include(s => s.ExaminerUser)
            .Where(s => s.SessionId == session.Id && s.Status.ToLower() != ExamShiftWindow.Cancelled)
            .OrderBy(s => s.StartTime)
            .ThenBy(s => s.RoomLab)
            .ToListAsync(ct);

        if (shifts.Count == 0)
        {
            return Result<PublishSessionGradesResponseDto>.Failure(
                "CONFLICT: NO_ACTIVE_SHIFTS: Đợt thi chưa có ca thi hoạt động nào để công bố điểm.");
        }

        var shiftIds = shifts.Select(s => s.Id).ToList();
        var allTickets = await _context.StudentExamTickets
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.LecturerAudit)
            .Include(t => t.Submissions)
                .ThenInclude(submission => submission.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(submission => submission.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(submission => submission.AiEvaluations)
                    .ThenInclude(eval => eval.Details)
                        .ThenInclude(detail => detail.Criterion)
            .Where(t => shiftIds.Contains(t.ShiftId))
            .ToListAsync(ct);

        var ticketsByShift = allTickets
            .GroupBy(t => t.ShiftId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var shiftsToPublish = new List<RealExamSessionShift>(shifts.Count);
        var pending05AByTicket = await OfficialExamReconciliation05AHelper.GetPendingRequiredAuditIdsAsync(
            _context,
            allTickets.Select(t => t.Id).ToList(),
            ct);

        // Atomic all-or-nothing readiness validation across every unpublished active shift in the session
        // (shifts already 100% published early via ConfirmEarlyPartialPublish are skipped without touching their locked rows).
        foreach (var shift in shifts)
        {
            if (!ticketsByShift.TryGetValue(shift.Id, out var tickets) || tickets.Count == 0)
            {
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: NO_TICKETS: Phòng {shift.RoomLab} ({shift.ShiftName}) chưa có vé thi nào để công bố điểm.");
            }

            var isShiftFullyPublished = tickets.All(
                t => t.Status == ExamTicketStatus.Published && t.GradesPublishedAt.HasValue && t.IsLocked);
            if (isShiftFullyPublished)
            {
                continue;
            }

            if (tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue))
            {
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: INCOMPLETE_GRADES: Phòng {shift.RoomLab} ({shift.ShiftName}) đang có trạng thái công bố điểm không đồng nhất.");
            }

            var maxEnd = ExamShiftWindow.MaxEndForShift(shift, tickets);
            var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                    && shift.EndTime != default
                    && nowUtc >= maxEnd.Add(ExamShiftWindow.SubmissionGracePeriod));

            if (!isEnded
                || string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                || string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: SHIFT_NOT_ENDED: Phòng {shift.RoomLab} ({shift.ShiftName}) chưa kết thúc giờ thi.");
            }

            var unresolved05ATickets = tickets.Where(t => pending05AByTicket.ContainsKey(t.Id)).ToList();
            if (unresolved05ATickets.Count > 0)
            {
                var affected = unresolved05ATickets
                    .Select(t => $"{t.Student?.StudentCode ?? t.StudentId.ToString("N")[..8]} ({t.Id})")
                    .ToList();
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: UNRESOLVED_05A_RECONCILIATION — Phòng {shift.RoomLab} ({shift.ShiftName}) còn {unresolved05ATickets.Count} hồ sơ bất thường 05-A chưa đối soát: {string.Join(", ", affected)}.");
            }

            if (tickets.Any(t => !OfficialExamTicketScoreHelper.HasCompleteScore(t)))
            {
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: INCOMPLETE_GRADES: Phòng {shift.RoomLab} ({shift.ShiftName}) còn sinh viên chưa có điểm hoàn chỉnh.");
            }

            if (!shift.GradingFinalizedAt.HasValue || tickets.Any(t => !t.IsLocked))
            {
                return Result<PublishSessionGradesResponseDto>.Failure(
                    $"CONFLICT: GRADING_NOT_FINALIZED: Phòng {shift.RoomLab} ({shift.ShiftName}) chưa hoàn tất hậu kiểm và khóa sổ toàn ca.");
            }

            shiftsToPublish.Add(shift);
        }

        if (shiftsToPublish.Count == 0)
        {
            return Result<PublishSessionGradesResponseDto>.Failure(
                "CONFLICT: ALREADY_PUBLISHED: Toàn bộ các phòng thi hoạt động trong đợt thi này đã được công bố điểm trước đó.");
        }

        var publishedAt = nowUtc;
        var thumbprint = _pdfSigner?.GetActiveCertificateThumbprint();

        var targetTicketIds = shiftsToPublish
            .SelectMany(s => ticketsByShift[s.Id])
            .Select(t => t.Id)
            .ToList();
        var existingNotifiedTicketIds = targetTicketIds.Count == 0
            ? new HashSet<Guid>()
            : (await _context.Notifications.AsNoTracking()
                .Where(n => n.Type == "OFFICIAL_GRADES_PUBLISHED"
                    && n.RelatedEntityName == "student_exam_tickets"
                    && n.RelatedEntityId.HasValue
                    && targetTicketIds.Contains(n.RelatedEntityId.Value))
                .Select(n => n.RelatedEntityId!.Value)
                .ToListAsync(ct))
                .ToHashSet();

        foreach (var shift in shiftsToPublish)
        {
            var tickets = ticketsByShift[shift.Id];
            foreach (var ticket in tickets)
            {
                foreach (var sub in ticket.Submissions.Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase)))
                {
                    if (!sub.FinalScore.HasValue && sub.AiScore.HasValue)
                    {
                        sub.FinalScore = sub.AiScore.Value;
                    }
                }

                ticket.Status = ExamTicketStatus.Published;
                ticket.GradesPublishedAt = publishedAt;
                if (!ticket.IsLocked)
                {
                    ticket.IsLocked = true;
                }

                if (ticket.LecturerAudit is not null && !ticket.LecturerAudit.IsLocked)
                {
                    ticket.LecturerAudit.IsLocked = true;
                }

                if (!existingNotifiedTicketIds.Contains(ticket.Id))
                {
                    _context.Notifications.Add(WorkflowNotificationFactory.Create(
                        ticket.StudentId,
                        "OFFICIAL_GRADES_PUBLISHED",
                        "Đã công bố điểm thi chính thức",
                        $"Điểm thi chính thức phòng {shift.RoomLab} ({shift.ShiftName}) đã được công bố. Vui lòng kiểm tra kết quả trên cổng sinh viên.",
                        relatedEntityName: "student_exam_tickets",
                        relatedEntityId: ticket.Id,
                        metadata: new Dictionary<string, string?>
                        {
                            ["sessionId"] = session.Id.ToString("D"),
                            ["shiftId"] = shift.Id.ToString("D"),
                            ["ticketId"] = ticket.Id.ToString("D")
                        },
                        createdAtUtc: publishedAt));
                }
            }

            shift.Status = "completed";
            shift.StudentExamTickets = tickets;
            var gradeRows = ExamShiftCertificateHashGenerator.BuildGradeRows(shift);
            shift.CertificateHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, gradeRows);
            shift.CertificateThumbprint = thumbprint ?? shift.CertificateThumbprint;
            shift.CertificateSignedAt = publishedAt;
        }

        var sessionCandidateIds = await _context.OfficialExamCandidates
            .AsNoTracking()
            .Where(c => c.SessionId == session.Id)
            .Select(c => c.StudentId)
            .Distinct()
            .ToListAsync(ct);

        var allocatedStudentIds = allTickets.Select(t => t.StudentId).ToHashSet();
        var hasUnallocatedCandidates = sessionCandidateIds.Any(id => !allocatedStudentIds.Contains(id));

        if (!hasUnallocatedCandidates
            && !string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase))
        {
            session.Status = "concluded";
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.OfficerUserId,
            Action = "OFFICIAL_SESSION_GRADES_PUBLISHED",
            EntityName = nameof(OfficialExamSession),
            EntityId = session.Id,
            NewValues = JsonSerializer.Serialize(new
            {
                SessionId = session.Id,
                PublishedShiftCount = shiftsToPublish.Count,
                TotalPublishedTickets = targetTicketIds.Count,
                PublishedAt = publishedAt,
                SessionStatus = session.Status
            }),
            CreatedAt = publishedAt
        });

        await _context.SaveChangesAsync(ct);

        return Result<PublishSessionGradesResponseDto>.Success(
            new PublishSessionGradesResponseDto(
                session.Id,
                shiftsToPublish.Count,
                targetTicketIds.Count,
                publishedAt,
                session.Status,
                $"Đã công bố điểm thành công cho {targetTicketIds.Count} thí sinh trên {shiftsToPublish.Count} phòng thi và kích hoạt khóa một chiều."));
    }
}
