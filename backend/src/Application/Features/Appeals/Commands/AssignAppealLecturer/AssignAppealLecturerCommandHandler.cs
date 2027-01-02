using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Commands.AssignAppealLecturer;

public sealed class AssignAppealLecturerCommandHandler
    : IRequestHandler<AssignAppealLecturerCommand, Result<AppealResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public AssignAppealLecturerCommandHandler(IApplicationDbContext context) => _context = context;

    public async Task<Result<AppealResponseDto>> Handle(
        AssignAppealLecturerCommand request,
        CancellationToken cancellationToken)
    {
        var existingAssignedTo = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.Id == request.AppealId)
            .Select(a => a.AssignedTo)
            .FirstOrDefaultAsync(cancellationToken);

        var lockLecturerIds = existingAssignedTo.HasValue
            && existingAssignedTo.Value != Guid.Empty
            && existingAssignedTo.Value != request.LecturerId
            ? new[] { request.LecturerId, existingAssignedTo.Value }
            : new[] { request.LecturerId };

        return await _context.ExecuteAppealAssignmentAsync(
            [request.AppealId],
            lockLecturerIds,
            ct => HandleSerialized(request, ct),
            cancellationToken);
    }

    private async Task<Result<AppealResponseDto>> HandleSerialized(
        AssignAppealLecturerCommand request,
        CancellationToken cancellationToken)
    {
        var assigner = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.AssignerId, cancellationToken);
        if (assigner is null || !assigner.IsActive || assigner.Role != UserRole.ExaminationOfficer)
        {
            return Result<AppealResponseDto>.Failure(AppealAuthorization.Forbidden);
        }

        var lecturer = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.LecturerId, cancellationToken);
        if (lecturer is null)
        {
            return Result<AppealResponseDto>.Failure("NOT_FOUND: Không tìm thấy giảng viên được phân công trong hệ thống.");
        }

        if (!lecturer.IsActive || lecturer.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<AppealResponseDto>.Failure("UNPROCESSABLE: Người dùng được phân công không hoạt động hoặc không có vai trò giảng viên.");
        }

        var appeal = await _context.AppealRequests
            .Include(a => a.Session).ThenInclude(s => s!.Course)
            .Include(a => a.Ticket).ThenInclude(t => t.Shift).ThenInclude(s => s.Session).ThenInclude(sess => sess!.Course)
            .Include(a => a.Ticket).ThenInclude(t => t.LecturerAudit)
            .Include(a => a.Student)
            .FirstOrDefaultAsync(a => a.Id == request.AppealId, cancellationToken);
        if (appeal is null)
        {
            return Result<AppealResponseDto>.Failure("NOT_FOUND: Đơn phúc khảo không tồn tại trong hệ thống.");
        }

        if (appeal.Status is not (AppealStatus.SubmittedToExamOffice or AppealStatus.AssignedToLecturer))
        {
            return Result<AppealResponseDto>.Failure(
                "CONFLICT: Chỉ đơn phúc khảo đang chờ phân công hoặc đang chờ giảng viên chấm lại mới được phân công hoặc đổi giảng viên.");
        }

        var isReassignment = appeal.Status == AppealStatus.AssignedToLecturer;
        if (isReassignment && appeal.AssignedTo == lecturer.Id)
        {
            return Result<AppealResponseDto>.Failure(
                "CONFLICT: Đơn phúc khảo đã được phân công cho giảng viên hiện tại.");
        }

        // Ràng buộc độc lập: Giảng viên chấm lại không được trùng Giám khảo ca thi (shift.ExaminerUserId)
        // hoặc Giảng viên đã trực tiếp hậu kiểm/ghi đè điểm bài thi (ticket.LecturerAudit.LecturerId).
        if ((appeal.Ticket?.Shift?.ExaminerUserId.HasValue == true &&
             appeal.Ticket.Shift.ExaminerUserId.Value == lecturer.Id) ||
            (appeal.Ticket?.LecturerAudit != null &&
             appeal.Ticket.LecturerAudit.LecturerId == lecturer.Id))
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Giảng viên được phân công chấm lại không được trùng với Giám khảo hoặc Giảng viên hậu kiểm ban đầu của bài thi này.");
        }

        var session = appeal.Ticket?.Shift?.Session ?? appeal.Session;
        var courseId = session?.CourseId ?? Guid.Empty;
        var semesterId = AppealWorkflowEffects.ResolveEffectiveSemesterId(session);
        if (!semesterId.HasValue && courseId != Guid.Empty && session?.Course is null)
        {
            var fallbackCourseSemesterId = await _context.Courses.AsNoTracking()
                .Where(c => c.Id == courseId)
                .Select(c => (Guid?)c.SemesterId)
                .FirstOrDefaultAsync(cancellationToken);
            if (fallbackCourseSemesterId.HasValue && fallbackCourseSemesterId.Value != Guid.Empty)
            {
                semesterId = fallbackCourseSemesterId.Value;
            }
        }
        var initialExaminerId = appeal.Ticket?.Shift?.ExaminerUserId;
        var initialAuditorId = appeal.Ticket?.LecturerAudit?.LecturerId;
        if (courseId == Guid.Empty ||
            !await AppealWorkflowEffects.CanAssignAppealReviewerAsync(
                _context,
                lecturer,
                courseId,
                semesterId,
                initialExaminerId,
                initialAuditorId,
                cancellationToken))
        {
            return Result<AppealResponseDto>.Failure(
                "UNPROCESSABLE: Giảng viên không được phân công giảng dạy môn học của đơn phúc khảo trong học kỳ này.");
        }

        var activeWorkload = await _context.AppealRequests.AsNoTracking().CountAsync(a =>
            a.AssignedTo == lecturer.Id &&
            (a.Status == AppealStatus.AssignedToLecturer || a.Status == AppealStatus.RegradedByLecturer),
            cancellationToken);
        if (activeWorkload >= AppealWorkflowEffects.MaxActiveAppealsPerLecturer)
        {
            return Result<AppealResponseDto>.Failure("CONFLICT: Giảng viên đã đạt định mức tối đa 24 đơn phúc khảo đang xử lý.");
        }

        var existingCourseStudentIds = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.AssignedTo == lecturer.Id
                && a.Id != appeal.Id
                && AppealWorkflowEffects.CourseSemesterStudentQuotaStatuses.Contains(a.Status)
                && ((a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null
                        && a.Ticket.Shift.Session.CourseId == courseId
                        && (!semesterId.HasValue
                            || a.Ticket.Shift.Session.SemesterId == semesterId.Value
                            || (a.Ticket.Shift.Session.SemesterId == Guid.Empty
                                && a.Ticket.Shift.Session.Course != null
                                && a.Ticket.Shift.Session.Course.SemesterId == semesterId.Value)))
                    || (a.Session != null
                        && a.Session.CourseId == courseId
                        && (!semesterId.HasValue
                            || a.Session.SemesterId == semesterId.Value
                            || (a.Session.SemesterId == Guid.Empty
                                && a.Session.Course != null
                                && a.Session.Course.SemesterId == semesterId.Value)))))
            .Select(a => a.StudentId)
            .Distinct()
            .ToListAsync(cancellationToken);

        if (!existingCourseStudentIds.Contains(appeal.StudentId)
            && existingCourseStudentIds.Count >= AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester)
        {
            return Result<AppealResponseDto>.Failure(
                $"CONFLICT: Giảng viên đã đạt định mức tối đa {AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester} sinh viên phúc khảo cho môn học này trong học kỳ.");
        }

        var previousStatus = appeal.Status;
        var previousLecturerId = appeal.AssignedTo;
        appeal.AssignedTo = lecturer.Id;
        appeal.ReviewedBy = assigner.Id;
        appeal.Status = AppealStatus.AssignedToLecturer;
        appeal.UpdatedAt = DateTime.UtcNow;

        if (isReassignment)
        {
            AppealWorkflowEffects.AddReassignmentAudit(_context, assigner.Id, appeal, previousLecturerId, lecturer.Id);
            var studentLabel = !string.IsNullOrWhiteSpace(appeal.Student?.FullName)
                ? $"{appeal.Student.FullName} ({appeal.Student.StudentCode})"
                : "thí sinh";

            if (previousLecturerId.HasValue && previousLecturerId.Value != Guid.Empty && previousLecturerId.Value != lecturer.Id)
            {
                _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                    previousLecturerId.Value,
                    appeal,
                    "APPEAL_REASSIGNED_OUT",
                    "Thay đổi phân công chấm phúc khảo",
                    $"Đơn phúc khảo của sinh viên {studentLabel} đã được Cán bộ Khảo thí chuyển sang giảng viên khác."));
            }

            _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                lecturer.Id,
                appeal,
                "APPEAL_ASSIGNED",
                "Phân công chấm phúc khảo",
                $"Bạn được phân công chấm lại độc lập đơn phúc khảo của sinh viên {studentLabel}."));
        }
        else
        {
            AppealWorkflowEffects.AddTransitionAudit(_context, assigner.Id, appeal, previousStatus, appeal.Status);
            await AppealWorkflowEffects.AddNotificationIfMissingAsync(_context, lecturer.Id, appeal,
                "APPEAL_ASSIGNED", "Phân công chấm phúc khảo",
                "Bạn được phân công chấm lại độc lập một đơn phúc khảo.", cancellationToken);
        }

        await _context.SaveChangesAsync(cancellationToken);

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context, [session], cancellationToken);

        return Result<AppealResponseDto>.Success(AppealWorkflowEffects.ToAppealResponseDto(
            appeal,
            assignedToName: lecturer.FullName,
            reviewedByName: assigner.FullName,
            coursesById: coursesById,
            semestersById: semestersById,
            includeInitialExaminerIds: true));
    }
}
