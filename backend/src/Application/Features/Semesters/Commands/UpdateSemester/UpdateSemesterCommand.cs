using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.Semesters.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Semesters.Commands.UpdateSemester;

public sealed record UpdateSemesterCommand(
    Guid ActorUserId,
    Guid SemesterId,
    string Code,
    string Name,
    DateOnly StartDate,
    DateOnly EndDate,
    bool IsActive) : IRequest<Result<SemesterItemDto>>;

public sealed class UpdateSemesterCommandHandler
    : IRequestHandler<UpdateSemesterCommand, Result<SemesterItemDto>>
{
    private readonly IApplicationDbContext _context;

    public UpdateSemesterCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<SemesterItemDto>> Handle(
        UpdateSemesterCommand request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Code) || string.IsNullOrWhiteSpace(request.Name))
        {
            return Result<SemesterItemDto>.Failure(
                "VALIDATION: Mã học kỳ và tên học kỳ không được để trống.");
        }

        if (request.EndDate <= request.StartDate)
        {
            return Result<SemesterItemDto>.Failure(
                "VALIDATION: Ngày kết thúc học kỳ bắt buộc phải sau ngày bắt đầu.");
        }

        var normalizedCode = request.Code.Trim().ToUpperInvariant();
        var trimmedName = request.Name.Trim();
        if (normalizedCode.Length > 20)
        {
            return Result<SemesterItemDto>.Failure(
                "VALIDATION: Mã học kỳ không được vượt quá 20 ký tự.");
        }

        if (trimmedName.Length > 100)
        {
            return Result<SemesterItemDto>.Failure(
                "VALIDATION: Tên học kỳ không được vượt quá 100 ký tự.");
        }

        var semester = await _context.Semesters
            .Include(s => s.CourseOfferings)
            .Include(s => s.Courses)
            .Include(s => s.Classes)
            .FirstOrDefaultAsync(s => s.Id == request.SemesterId, cancellationToken);

        if (semester is null)
        {
            return Result<SemesterItemDto>.Failure(
                "NOT_FOUND: Không tìm thấy học kỳ trong hệ thống.");
        }

        var duplicateCode = await _context.Semesters
            .AnyAsync(s => s.Id != semester.Id && s.Code.ToUpper() == normalizedCode, cancellationToken);

        if (duplicateCode)
        {
            return Result<SemesterItemDto>.Failure(
                $"CONFLICT: Mã học kỳ '{normalizedCode}' đã được sử dụng bởi học kỳ khác.");
        }

        var isNarrowingRange = request.StartDate > semester.StartDate || request.EndDate < semester.EndDate;
        if (isNarrowingRange)
        {
            var hasOutOfRangeSession = await _context.OfficialExamSessions
                .AsNoTracking()
                .AnyAsync(
                    s => s.SemesterId == semester.Id &&
                         s.Status.ToLower() != "cancelled" &&
                         (s.ExamDate < request.StartDate || s.ExamDate > request.EndDate),
                    cancellationToken);
            if (hasOutOfRangeSession)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể thu hẹp thời gian học kỳ vì đang có kỳ thi chính thức nằm ngoài khoảng ngày mới.");
            }

            var rangeStartUtc = request.StartDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)
                - OfficialExamSchedulingHelper.VietnamUtcOffset;
            var rangeEndExclusiveUtc = request.EndDate.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)
                - OfficialExamSchedulingHelper.VietnamUtcOffset;

            var hasOutOfRangeOfficialShift = await _context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Session.SemesterId == semester.Id &&
                          sh.Session.Status.ToLower() != "cancelled" &&
                          sh.Status.ToLower() != "cancelled" &&
                          (sh.StartTime < rangeStartUtc || sh.EndTime > rangeEndExclusiveUtc),
                    cancellationToken);
            if (hasOutOfRangeOfficialShift)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể thu hẹp thời gian học kỳ vì đang có ca thi chính thức nằm ngoài khoảng ngày mới.");
            }

            var hasOutOfRangeInClassShift = await _context.InClassExamShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Class.SemesterId == semester.Id &&
                          (sh.StartTime < rangeStartUtc || sh.EndTime > rangeEndExclusiveUtc),
                    cancellationToken);
            if (hasOutOfRangeInClassShift)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể thu hẹp thời gian học kỳ vì đang có ca kiểm tra trên lớp nằm ngoài khoảng ngày mới.");
            }
        }

        if (semester.IsActive && !request.IsActive)
        {
            var hasActiveOfficialShifts = await _context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Session.SemesterId == semester.Id &&
                          sh.Session.Status.ToLower() != "cancelled" &&
                          (sh.Status.ToLower() == "scheduled" || sh.Status.ToLower() == "in_progress"),
                    cancellationToken);
            if (hasActiveOfficialShifts)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi chính thức đang lên lịch hoặc đang diễn ra.");
            }

            var hasUnpublishedCompletedOfficialShifts = await _context.StudentExamTickets
                .AsNoTracking()
                .AnyAsync(
                    t => t.Shift.Session.SemesterId == semester.Id &&
                         t.Shift.Session.Status.ToLower() != "cancelled" &&
                         t.Shift.Status.ToLower() == "completed" &&
                         t.Status != ExamTicketStatus.Published &&
                         t.GradesPublishedAt == null,
                    cancellationToken);
            if (hasUnpublishedCompletedOfficialShifts)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi chính thức đã kết thúc nhưng chưa hoàn tất hậu kiểm và công bố điểm.");
            }

            var hasActiveInClassShifts = await _context.InClassExamShifts
                .AsNoTracking()
                .AnyAsync(
                    sh => sh.Class.SemesterId == semester.Id &&
                          !sh.IsLocked &&
                          (sh.Status.ToUpper() == "SCHEDULED" ||
                           sh.Status.ToUpper() == "IN_PROGRESS" ||
                           sh.Status.ToUpper() == "CLOSED"),
                    cancellationToken);
            if (hasActiveInClassShifts)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn ca kiểm tra trên lớp chưa chốt điểm.");
            }

            var hasOpenAppeals = await _context.AppealRequests
                .AsNoTracking()
                .AnyAsync(
                    a => a.Ticket.Shift.Session.SemesterId == semester.Id &&
                         (a.Status == AppealStatus.SubmittedToExamOffice ||
                          a.Status == AppealStatus.AssignedToLecturer ||
                          a.Status == AppealStatus.RegradedByLecturer),
                    cancellationToken);
            if (hasOpenAppeals)
            {
                return Result<SemesterItemDto>.Failure(
                    "CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn đơn phúc khảo đang chờ xử lý.");
            }
        }

        var oldValues = $"{semester.Code} | {semester.Name} | start={semester.StartDate:yyyy-MM-dd} | end={semester.EndDate:yyyy-MM-dd} | active={semester.IsActive}";
        semester.Code = normalizedCode;
        semester.Name = trimmedName;
        semester.StartDate = request.StartDate;
        semester.EndDate = request.EndDate;
        semester.IsActive = request.IsActive;

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId == Guid.Empty ? null : request.ActorUserId,
            Action = "SEMESTER_UPDATED",
            EntityName = "semesters",
            EntityId = semester.Id,
            OldValues = oldValues,
            NewValues = $"{semester.Code} | {semester.Name} | start={semester.StartDate:yyyy-MM-dd} | end={semester.EndDate:yyyy-MM-dd} | active={semester.IsActive}",
            CreatedAt = DateTime.UtcNow
        });

        await _context.SaveChangesAsync(cancellationToken);

        return Result<SemesterItemDto>.Success(new SemesterItemDto
        {
            Id = semester.Id,
            Code = semester.Code,
            Name = semester.Name,
            StartDate = semester.StartDate,
            EndDate = semester.EndDate,
            IsActive = semester.IsActive,
            CoursesCount = semester.CourseOfferings.Count != 0
                ? semester.CourseOfferings.Count(o => o.IsEnabled)
                : semester.Courses.Count,
            ClassesCount = semester.Classes.Count,
            CreatedAt = semester.CreatedAt
        });
    }
}
