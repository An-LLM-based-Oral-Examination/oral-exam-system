using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class OfficialExamReportQuery
{
    public static Task<RealExamSessionShift?> LoadShiftAsync(
        IApplicationDbContext context,
        Guid shiftId,
        CancellationToken cancellationToken) =>
        context.RealExamSessionShifts
            .AsNoTracking()
            .AsSplitQuery()
            .Include(shift => shift.Session)
                .ThenInclude(session => session.Course)
                    .ThenInclude(course => course.Semester)
            .Include(shift => shift.Session)
                .ThenInclude(session => session.Semester)
            .Include(shift => shift.ProctorUser)
            .Include(shift => shift.ExaminerUser)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Student)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.SessionSet)
                    .ThenInclude(ss => ss!.ExamSet)
                        .ThenInclude(es => es.ExamSetQuestions)
                            .ThenInclude(esq => esq.StructureSlot)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.SessionSet)
                    .ThenInclude(ss => ss!.ExamSet)
                        .ThenInclude(es => es.ExamSetQuestions)
                            .ThenInclude(esq => esq.ExamQuestion)
                                .ThenInclude(q => q.Items)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.LecturerAudit)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.QuestionItem)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.GradingJob)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.AiEvaluations)
                        .ThenInclude(e => e.Details)
                            .ThenInclude(d => d.Criterion)
            .FirstOrDefaultAsync(shift => shift.Id == shiftId, cancellationToken);

    public static Task<List<RealExamSessionShift>> LoadSessionShiftsAsync(
        IApplicationDbContext context,
        Guid sessionId,
        CancellationToken cancellationToken) =>
        context.RealExamSessionShifts
            .AsNoTracking()
            .AsSplitQuery()
            .Include(shift => shift.Session)
                .ThenInclude(session => session.Course)
                    .ThenInclude(course => course.Semester)
            .Include(shift => shift.Session)
                .ThenInclude(session => session.Semester)
            .Include(shift => shift.ProctorUser)
            .Include(shift => shift.ExaminerUser)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Student)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.SessionSet)
                    .ThenInclude(ss => ss!.ExamSet)
                        .ThenInclude(es => es.ExamSetQuestions)
                            .ThenInclude(esq => esq.StructureSlot)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.SessionSet)
                    .ThenInclude(ss => ss!.ExamSet)
                        .ThenInclude(es => es.ExamSetQuestions)
                            .ThenInclude(esq => esq.ExamQuestion)
                                .ThenInclude(q => q.Items)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.LecturerAudit)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.QuestionItem)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.GradingJob)
            .Include(shift => shift.StudentExamTickets)
                .ThenInclude(ticket => ticket.Submissions)
                    .ThenInclude(submission => submission.AiEvaluations)
                        .ThenInclude(e => e.Details)
                            .ThenInclude(d => d.Criterion)
            .Where(shift => shift.SessionId == sessionId && shift.Status.ToLower() != ExamShiftWindow.Cancelled)
            .OrderBy(shift => shift.StartTime)
            .ThenBy(shift => shift.RoomLab)
            .ToListAsync(cancellationToken);

    public static bool IsPublishedAndLocked(RealExamSessionShift shift) =>
        shift.StudentExamTickets.Count > 0
        && shift.StudentExamTickets.All(ticket =>
            ticket.IsLocked
            && ticket.GradesPublishedAt.HasValue
            && ticket.Status is ExamTicketStatus.Published or ExamTicketStatus.Locked);
}
