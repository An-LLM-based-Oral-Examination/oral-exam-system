using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.ExportSessionExcel;

public sealed class ExportSessionExcelQueryHandler(
    IApplicationDbContext context,
    IExamGradeReportExporter exporter,
    TimeProvider? clock = null)
    : IRequestHandler<ExportSessionExcelQuery, Result<ExportShiftFileResponseDto>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ExportShiftFileResponseDto>> Handle(
        ExportSessionExcelQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ExportShiftFileResponseDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người xuất báo cáo bảng điểm.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null
            || actor.Role is not (UserRole.ExaminationOfficer or UserRole.DepartmentHead or UserRole.Admin)
            || (!string.IsNullOrWhiteSpace(request.ActorRole)
                && !string.Equals(actor.Role, request.ActorRole.Trim(), StringComparison.OrdinalIgnoreCase)))
        {
            return Result<ExportShiftFileResponseDto>.Failure(
                "FORBIDDEN: Bạn không có quyền xuất báo cáo tổng hợp bảng điểm toàn đợt thi.");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<ExportShiftFileResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var session = await context.OfficialExamSessions
            .AsNoTracking()
            .Include(s => s.Course)
                .ThenInclude(c => c.Semester)
            .Include(s => s.Semester)
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<ExportShiftFileResponseDto>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase)
            && !await OfficialExamAuthorization.OwnsAcademicCourseAsync(
                context, session.CourseId, actor.Id, cancellationToken))
        {
            return Result<ExportShiftFileResponseDto>.Failure(
                "FORBIDDEN: Bạn không phải Trưởng bộ môn phụ trách môn học của đợt thi này.");
        }

        var shifts = await OfficialExamReportQuery.LoadSessionShiftsAsync(context, session.Id, cancellationToken);
        if (shifts.Count == 0 || !shifts.All(OfficialExamReportQuery.IsPublishedAndLocked))
        {
            return Result<ExportShiftFileResponseDto>.Failure(
                "CONFLICT: SESSION_NOT_FULLY_PUBLISHED: Đợt thi chưa có ca thi hoạt động hoặc chưa công bố và khóa điểm toàn bộ các ca thi.");
        }

        var rows = new List<SessionShiftGradeRowDto>();
        var rowIndex = 1;
        foreach (var shift in shifts)
        {
            var orderedTickets = shift.StudentExamTickets
                .OrderBy(t => t.SeatNumber)
                .ThenBy(t => t.Id)
                .ToList();
            var shiftRows = ExamShiftCertificateHashGenerator.BuildGradeRows(shift);
            var proctorName = shift.ProctorUser?.FullName ?? "Chưa phân công";
            var examinerName = shift.ExaminerUser?.FullName ?? "Chưa phân công";

            for (var i = 0; i < shiftRows.Count; i++)
            {
                var gradeRow = shiftRows[i];
                var ticket = i < orderedTickets.Count ? orderedTickets[i] : null;
                var absenceOrSuspension = ticket is null
                    ? string.Empty
                    : OfficialExamTicketScoreHelper.IsAbsent(ticket)
                        ? "Vắng thi"
                        : OfficialExamTicketScoreHelper.IsSuspended(ticket)
                            ? "Đình chỉ"
                            : string.Empty;

                rows.Add(new SessionShiftGradeRowDto
                {
                    Index = rowIndex++,
                    ShiftName = shift.ShiftName,
                    RoomLab = shift.RoomLab,
                    SeatNumber = gradeRow.SeatNumber,
                    StudentCode = gradeRow.StudentCode,
                    FullName = gradeRow.FullName,
                    ExamCode = ticket?.ExamCode ?? string.Empty,
                    AiScore = gradeRow.AiScore,
                    FinalScore = gradeRow.FinalScore,
                    TicketStatus = gradeRow.TicketStatus,
                    AbsenceOrSuspension = absenceOrSuspension,
                    ProctorName = proctorName,
                    ExaminerName = examinerName,
                    OverrideReason = gradeRow.OverrideReason
                });
            }
        }

        var courseCode = session.Course?.Code ?? "N/A";
        var courseName = session.Course?.Name ?? "N/A";
        var semesterCode = session.Semester?.Code ?? session.Course?.Semester?.Code ?? "N/A";
        var attemptType = string.IsNullOrWhiteSpace(session.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : session.ExamAttemptType;

        var report = new OfficialExamSessionGradeReport(
            session.Id,
            semesterCode,
            courseCode,
            courseName,
            session.Title,
            attemptType,
            session.ExamDate,
            shifts.Count,
            rows.Count,
            _clock.GetUtcNow().UtcDateTime,
            rows);

        return Result<ExportShiftFileResponseDto>.Success(new ExportShiftFileResponseDto
        {
            FileContents = exporter.ExportSessionExcel(report),
            ContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            FileName = $"BangDiem_{Sanitize(courseCode)}_{Sanitize(attemptType)}_{session.Id.ToString("N")[..8]}.xlsx"
        });
    }

    private static string Sanitize(string value)
    {
        var result = new StringBuilder(value.Length);
        foreach (var character in value.Trim())
        {
            result.Append(char.IsLetterOrDigit(character) || character is '-' or '_' ? character : '_');
        }

        return result.Length == 0 ? "Report" : result.ToString();
    }
}
