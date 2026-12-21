using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;

/// <summary>
/// Handler xử lý trích xuất danh sách bằng chứng hậu kiểm (Evidence Panel) cho ca thi phòng Lab.
/// </summary>
public sealed class GetAuditEvidenceQueryHandler : IRequestHandler<GetAuditEvidenceQuery, Result<List<AuditEvidenceItemDto>>>
{
    private readonly IApplicationDbContext _context;
    private readonly IStorageService? _storageService;
    private readonly IPronunciationAssessmentService? _pronunciationService;

    public GetAuditEvidenceQueryHandler(
        IApplicationDbContext context,
        IStorageService? storageService = null,
        IPronunciationAssessmentService? pronunciationService = null)
    {
        _context = context;
        _storageService = storageService;
        _pronunciationService = pronunciationService;
    }

    public async Task<Result<List<AuditEvidenceItemDto>>> Handle(GetAuditEvidenceQuery request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<List<AuditEvidenceItemDto>>.Failure(
                "FORBIDDEN: Không xác định được danh tính người truy xuất bằng chứng hậu kiểm.");
        }

        var actor = await _context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.ExaminationOfficer or UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<List<AuditEvidenceItemDto>>.Failure(
                "FORBIDDEN: Bạn không có quyền truy xuất bằng chứng hậu kiểm của ca thi này.");
        }

        var shift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result<List<AuditEvidenceItemDto>>.Failure("Ca thi không tồn tại trong hệ thống.");
        }

        if (!await OfficialExamAuthorization.CanAuditShiftAsync(_context, actor.Id, shift, cancellationToken))
        {
            return Result<List<AuditEvidenceItemDto>>.Failure(
                "FORBIDDEN: Bạn không phải Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn học này.");
        }

        var tickets = await _context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Student)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.Section)
                                .ThenInclude(sec => sec!.Rubric)
                                    .ThenInclude(r => r!.Criteria)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.Rubric)
                                .ThenInclude(r => r!.Criteria)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
                            .ThenInclude(sl => sl!.QuestionType)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.ExamQuestion)
                            .ThenInclude(q => q.Items)
            .Include(t => t.LecturerAudit)
                .ThenInclude(a => a!.Details)
                    .ThenInclude(d => d.Criterion)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.QuestionItem)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.GradingJob)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.PronunciationAssessment)
            .Include(t => t.Submissions)
                .ThenInclude(s => s.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .Include(t => t.AntiCheatLogs)
            .Where(t => t.ShiftId == request.ShiftId)
            .OrderBy(t => t.SeatNumber)
            .ToListAsync(cancellationToken);

        var questionIds = tickets
            .SelectMany(t => t.Submissions)
            .Select(s => s.ExamQuestionId)
            .Concat(tickets
                .SelectMany(t => t.SessionSet?.ExamSet?.ExamSetQuestions ?? Array.Empty<ExamSetQuestion>())
                .Select(esq => esq.ExamQuestionId))
            .Distinct()
            .ToList();

        var questionMap = questionIds.Count > 0
            ? await _context.ExamQuestions
                .AsNoTracking()
                .AsSplitQuery()
                .Include(q => q.QuestionType)
                .Include(q => q.Items)
                .Include(q => q.Rubric)
                    .ThenInclude(r => r.Criteria)
                .Where(q => questionIds.Contains(q.Id))
                .ToDictionaryAsync(q => q.Id, cancellationToken)
            : new Dictionary<Guid, ExamQuestion>();

        // Individual grade locks count as reviews. Bulk finalization only locks scores.
        var lockedIds = tickets.Where(t => t.IsLocked).Select(t => t.Id).ToList();
        var reviewedIds = lockedIds.Count == 0
            ? new HashSet<Guid>()
            : (await _context.AuditLogs
                .AsNoTracking()
                .Where(log => log.Action == "LOCK_TICKET_GRADE" && log.EntityId.HasValue
                    && lockedIds.Contains(log.EntityId.Value))
                .Select(log => log.EntityId!.Value)
                .ToListAsync(cancellationToken)).ToHashSet();

        var approvedMissing = (await MissingAnswerScores.Approved(_context)
            .Where(a => a.Ticket.ShiftId == request.ShiftId).ToListAsync(cancellationToken))
            .ToLookup(a => a.TicketId);
        var pronunciationEnabled = false;
        if (_pronunciationService is not null)
        {
            var courseInfo = await _context.RealExamSessionShifts
                .AsNoTracking()
                .Where(s => s.Id == request.ShiftId)
                .Select(s => new
                {
                    CourseCode = s.Session != null && s.Session.Course != null ? s.Session.Course.Code : null,
                    ProgramCode = s.Session != null && s.Session.Course != null && s.Session.Course.AcademicProgram != null
                        ? s.Session.Course.AcademicProgram.Code
                        : null
                })
                .FirstOrDefaultAsync(cancellationToken);
            pronunciationEnabled = _pronunciationService.IsEnabledForCourse(courseInfo?.CourseCode, courseInfo?.ProgramCode)
                || (!string.IsNullOrWhiteSpace(courseInfo?.CourseCode)
                    && _pronunciationService.IsEnabledForCourse(courseInfo.CourseCode))
                || (!string.IsNullOrWhiteSpace(courseInfo?.ProgramCode)
                    && _pronunciationService.IsEnabledForCourse(courseInfo.ProgramCode));
        }

        var items = new List<AuditEvidenceItemDto>(tickets.Count);
        foreach (var ticket in tickets)
        {
            var item = await AuditEvidenceItemBuilder.BuildAsync(
                ticket, questionMap, _storageService, cancellationToken, approvedMissing[ticket.Id], pronunciationEnabled);
            item.IsManuallyReviewed = reviewedIds.Contains(ticket.Id);
            items.Add(item);
        }

        return Result<List<AuditEvidenceItemDto>>.Success(items);
    }
}
