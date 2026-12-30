using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;

/// <summary>
/// Handler xử lý công bố điểm toàn bộ ca thi phòng Lab (MF-04).
/// BẮT BUỘC tuân thủ Hard Gate: 100% sinh viên trong ca thi phải có điểm hoàn chỉnh
/// trước khi kích hoạt khóa điểm một chiều One-Way Lock.
/// </summary>
public sealed class PublishGradesCommandHandler : IRequestHandler<PublishGradesCommand, Result<PublishGradesResponseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IPdfDigitalSigner? _pdfSigner;
    private readonly TimeProvider _clock;

    public PublishGradesCommandHandler(
        IApplicationDbContext context,
        IPdfDigitalSigner? pdfSigner = null,
        TimeProvider? clock = null)
    {
        _context = context;
        _pdfSigner = pdfSigner;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<PublishGradesResponseDto>> Handle(PublishGradesCommand request, CancellationToken cancellationToken)
    {
        // 1. Only the active examination officer may publish school-wide official grades.
        var lecturer = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.LecturerId, cancellationToken);

        if (lecturer == null)
        {
            return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.ActorNotFound);
        }

        if (!lecturer.IsActive || lecturer.Role != UserRole.ExaminationOfficer)
        {
            return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.Forbidden);
        }

        // 2..6. Giữ đúng thứ tự khóa 1 chiều Session -> Shift để đồng bộ hóa chốt kết thúc kỳ thi (concluded)
        // với các thao tác phân bổ/mở ca đồng thời và chống race với Giám khảo hậu kiểm / khóa vé / đình chỉ.
        var sessionId = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == request.ShiftId)
            .Select(s => (Guid?)s.SessionId)
            .FirstOrDefaultAsync(cancellationToken);

        if (sessionId.HasValue && sessionId.Value != Guid.Empty)
        {
            return await _context.ExecuteOfficialSessionAllocationAsync(
                sessionId.Value,
                sessionCt => _context.ExecuteShiftMutationAsync(
                    request.ShiftId,
                    isOfficial: true,
                    ct => PublishLockedAsync(request, ct),
                    sessionCt),
                cancellationToken);
        }

        return await _context.ExecuteShiftMutationAsync(
            request.ShiftId,
            isOfficial: true,
            ct => PublishLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<PublishGradesResponseDto>> PublishLockedAsync(
        PublishGradesCommand request,
        CancellationToken ct)
    {
        // 2. Kiểm tra ca thi tồn tại
                var shift = await _context.RealExamSessionShifts
                    .FirstOrDefaultAsync(s => s.Id == request.ShiftId, ct);

                if (shift == null)
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.ShiftNotFound);
                }

                // 3. Lấy toàn bộ vé thi của ca thi
                var tickets = await _context.StudentExamTickets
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
                    .Where(t => t.ShiftId == request.ShiftId)
                    .ToListAsync(ct);

                if (!tickets.Any())
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.NoTickets);
                }

                var nowUtc = _clock.GetUtcNow().UtcDateTime;
                var maxEnd = ExamShiftWindow.MaxEndForShift(shift, tickets);
                var isEnded = string.Equals(shift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase)
                    || (string.Equals(shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                        && shift.EndTime != default
                        && nowUtc >= maxEnd.Add(ExamShiftWindow.SubmissionGracePeriod));

                if (!isEnded
                    || string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)
                    || string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.ShiftNotEnded);
                }

                // 4. Kiểm tra ca thi đã được công bố điểm từ trước chưa
                // (Không chặn chỉ vì tickets.All(t => t.IsLocked) do Giám khảo khóa tay qua LockExamTicket trước khi Khảo thí công bố).
                if (tickets.Any(t => t.Status == ExamTicketStatus.Published || t.GradesPublishedAt.HasValue))
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.AlreadyPublished);
                }

                var pending05AByTicket = await OfficialExamReconciliation05AHelper.GetPendingRequiredAuditIdsAsync(
                    _context,
                    tickets.Select(t => t.Id).ToList(),
                    ct);
                if (pending05AByTicket.Count > 0)
                {
                    var affected = tickets
                        .Where(t => pending05AByTicket.ContainsKey(t.Id))
                        .Select(t => $"{t.Student?.StudentCode ?? t.StudentId.ToString("N")[..8]} ({t.Id})")
                        .ToList();
                    return Result<PublishGradesResponseDto>.Failure(
                        $"CONFLICT: UNRESOLVED_05A_RECONCILIATION — Không thể công bố điểm vì còn {pending05AByTicket.Count} hồ sơ bất thường 05-A chưa đối soát: {string.Join(", ", affected)}.");
                }

                // 5. CHỐT CHẶN 100%: Toàn bộ sinh viên trong ca thi bắt buộc phải có điểm hoàn chỉnh
                var unscoredTickets = tickets.Where(t => !OfficialExamTicketScoreHelper.HasCompleteScore(t)).ToList();
                if (unscoredTickets.Any())
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.IncompleteGrades);
                }

                // 5b. CHỐT CHẶN BẮT BUỘC: Locking the last ticket does not constitute a shift handoff.
                if (!shift.GradingFinalizedAt.HasValue || tickets.Any(t => !t.IsLocked))
                {
                    return Result<PublishGradesResponseDto>.Failure(PublishGradesErrors.GradingNotFinalized);
                }

                // 5c. KT-07: Cảnh báo sớm nếu cùng đợt thi còn phòng/ca khác chưa kết thúc giờ thi mà chưa có xác nhận công bố sớm.
                if (shift.SessionId != Guid.Empty && !request.ConfirmEarlyPartialPublish)
                {
                    var otherShifts = await _context.RealExamSessionShifts
                        .AsNoTracking()
                        .Where(s => s.SessionId == shift.SessionId
                            && s.Id != shift.Id
                            && s.Status.ToLower() != ExamShiftWindow.Cancelled)
                        .Select(s => new
                        {
                            s.Status,
                            s.EndTime
                        })
                        .ToListAsync(ct);

                    foreach (var otherShift in otherShifts)
                    {
                        if (string.Equals(otherShift.Status, ExamShiftWindow.Completed, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        var otherMaxEnd = TicketSectionClockHelper.AsUtc(otherShift.EndTime);

                        var isOtherEnded = string.Equals(otherShift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                            && otherShift.EndTime != default
                            && nowUtc >= otherMaxEnd.Add(ExamShiftWindow.SubmissionGracePeriod);

                        if (!isOtherEnded)
                        {
                            return Result<PublishGradesResponseDto>.Failure(
                                "CONFLICT: EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED: Đợt thi vẫn còn ca/phòng khác chưa kết thúc giờ thi. Vui lòng xác nhận nếu muốn công bố sớm riêng phòng này.");
                        }
                    }
                }

                // 6. Kích hoạt One-Way Lock & nâng cấp tất cả vé (kể cả vé đã khóa tay LOCKED chưa công bố) sang PUBLISHED
                var publishedAt = nowUtc;

                foreach (var ticket in tickets)
                {
                    // Đồng bộ điểm FinalScore nếu còn để trống nhưng đã có AiScore (bỏ qua bản nháp draft)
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

                    if (ticket.LecturerAudit != null && !ticket.LecturerAudit.IsLocked)
                    {
                        ticket.LecturerAudit.IsLocked = true;
                    }
                }

                shift.Status = "completed";
                shift.StudentExamTickets = tickets;
                var gradeRows = ExamShiftCertificateHashGenerator.BuildGradeRows(shift);
                shift.CertificateHash = ExamShiftCertificateHashGenerator.ComputeCertificateHash(shift, gradeRows);
                shift.CertificateThumbprint = _pdfSigner?.GetActiveCertificateThumbprint() ?? shift.CertificateThumbprint;
                shift.CertificateSignedAt = publishedAt;

                var ticketIds = tickets.Select(t => t.Id).ToList();
                var existingNotifiedTicketIds = ticketIds.Count == 0
                    ? new HashSet<Guid>()
                    : (await _context.Notifications.AsNoTracking()
                        .Where(n => n.Type == "OFFICIAL_GRADES_PUBLISHED"
                            && n.RelatedEntityName == "student_exam_tickets"
                            && n.RelatedEntityId.HasValue
                            && ticketIds.Contains(n.RelatedEntityId.Value))
                        .Select(n => n.RelatedEntityId!.Value)
                        .ToListAsync(ct))
                        .ToHashSet();

                foreach (var ticket in tickets)
                {
                    if (existingNotifiedTicketIds.Contains(ticket.Id))
                    {
                        continue;
                    }

                    _context.Notifications.Add(WorkflowNotificationFactory.Create(
                        ticket.StudentId,
                        "OFFICIAL_GRADES_PUBLISHED",
                        "Đã công bố điểm thi chính thức",
                        $"Điểm thi chính thức phòng {shift.RoomLab} ({shift.ShiftName}) đã được công bố. Vui lòng kiểm tra kết quả trên cổng sinh viên.",
                        relatedEntityName: "student_exam_tickets",
                        relatedEntityId: ticket.Id,
                        metadata: new Dictionary<string, string?>
                        {
                            ["sessionId"] = shift.SessionId.ToString("D"),
                            ["shiftId"] = shift.Id.ToString("D"),
                            ["ticketId"] = ticket.Id.ToString("D")
                        },
                        createdAtUtc: publishedAt));
                }

                if (shift.SessionId != Guid.Empty)
                {
                    var otherNonCancelledShiftIds = await _context.RealExamSessionShifts
                        .AsNoTracking()
                        .Where(s => s.SessionId == shift.SessionId
                            && s.Id != shift.Id
                            && s.Status.ToLower() != ExamShiftWindow.Cancelled)
                        .Select(s => s.Id)
                        .ToListAsync(ct);

                    var allOtherShiftsPublished = true;
                    if (otherNonCancelledShiftIds.Count > 0)
                    {
                        var publishedOtherShiftIds = await _context.StudentExamTickets
                            .AsNoTracking()
                            .Where(t => otherNonCancelledShiftIds.Contains(t.ShiftId)
                                && (t.Status == ExamTicketStatus.Published || t.GradesPublishedAt != null))
                            .Select(t => t.ShiftId)
                            .Distinct()
                            .ToListAsync(ct);

                        allOtherShiftsPublished = publishedOtherShiftIds.Count == otherNonCancelledShiftIds.Count;
                    }

                    var hasUnallocatedCandidates = false;
                    if (allOtherShiftsPublished)
                    {
                        var sessionCandidateStudentIds = await _context.OfficialExamCandidates
                            .AsNoTracking()
                            .Where(c => c.SessionId == shift.SessionId)
                            .Select(c => c.StudentId)
                            .Distinct()
                            .ToListAsync(ct);

                        if (sessionCandidateStudentIds.Count > 0)
                        {
                            var activeShiftIds = otherNonCancelledShiftIds.Append(shift.Id).ToList();
                            var allocatedStudentIds = (await _context.StudentExamTickets
                                .AsNoTracking()
                                .Where(t => activeShiftIds.Contains(t.ShiftId))
                                .Select(t => t.StudentId)
                                .Distinct()
                                .ToListAsync(ct))
                                .ToHashSet();

                            hasUnallocatedCandidates = sessionCandidateStudentIds.Any(id => !allocatedStudentIds.Contains(id));
                        }
                    }

                    if (allOtherShiftsPublished && !hasUnallocatedCandidates)
                    {
                        var session = await _context.OfficialExamSessions
                            .FirstOrDefaultAsync(s => s.Id == shift.SessionId, ct);
                        if (session is not null
                            && !string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase)
                            && !string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase))
                        {
                            session.Status = "concluded";
                        }
                    }
                }

                await _context.SaveChangesAsync(ct);

                var response = new PublishGradesResponseDto
                {
                    ShiftId = shift.Id,
                    TotalPublished = tickets.Count,
                    PublishedAt = publishedAt,
                    Message = $"Đã công bố điểm thành công cho toàn bộ {tickets.Count}/{tickets.Count} sinh viên trong ca thi và kích hoạt khóa một chiều (One-Way Lock)."
                };

                return Result<PublishGradesResponseDto>.Success(response);
    }
}
