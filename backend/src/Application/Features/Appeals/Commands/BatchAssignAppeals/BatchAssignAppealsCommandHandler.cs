using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Appeals.DTOs;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Appeals.Commands.BatchAssignAppeals;

public sealed class BatchAssignAppealsCommandHandler(
    IApplicationDbContext context,
    IValidator<BatchAssignAppealsCommand> validator)
    : IRequestHandler<BatchAssignAppealsCommand, Result<BatchAssignAppealsResponseDto>>
{
    private readonly IApplicationDbContext _context = context;
    private readonly IValidator<BatchAssignAppealsCommand> _validator = validator;

    public async Task<Result<BatchAssignAppealsResponseDto>> Handle(
        BatchAssignAppealsCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<BatchAssignAppealsResponseDto>.Failure(validation.Errors[0].ErrorMessage);
        }

        var appealIds = request.Assignments.Select(a => a.AppealId).Distinct().ToList();
        if (appealIds.Count != request.Assignments.Count)
        {
            return Result<BatchAssignAppealsResponseDto>.Failure(
                "UNPROCESSABLE: Danh sách phân công chứa mã đơn phúc khảo bị trùng lặp.");
        }

        var lecturerIds = request.Assignments.Select(a => a.LecturerId).Distinct().ToList();
        return await _context.ExecuteAppealAssignmentAsync(appealIds, lecturerIds,
            ct => HandleSerialized(request, appealIds, lecturerIds, ct), cancellationToken);
    }

    private async Task<Result<BatchAssignAppealsResponseDto>> HandleSerialized(
        BatchAssignAppealsCommand request, List<Guid> appealIds, List<Guid> lecturerIds,
        CancellationToken cancellationToken)
    {

        var officer = await _context.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.OfficerId, cancellationToken);
        if (officer is null || !officer.IsActive || officer.Role != UserRole.ExaminationOfficer)
        {
            return Result<BatchAssignAppealsResponseDto>.Failure(AppealAuthorization.Forbidden);
        }

        var appeals = await _context.AppealRequests
            .Include(a => a.Session)
                .ThenInclude(s => s!.Course)
            .Include(a => a.Student)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.Shift)
                    .ThenInclude(s => s.Session)
                        .ThenInclude(sess => sess!.Course)
            .Include(a => a.Ticket)
                .ThenInclude(t => t.LecturerAudit)
            .Where(a => appealIds.Contains(a.Id))
            .ToListAsync(cancellationToken);

        if (appeals.Count != appealIds.Count)
        {
            return Result<BatchAssignAppealsResponseDto>.Failure("NOT_FOUND: Một số đơn phúc khảo không tồn tại trong hệ thống.");
        }

        var targetUsers = await _context.Users.AsNoTracking()
            .Where(u => lecturerIds.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, cancellationToken);

        if (targetUsers.Count != lecturerIds.Count)
        {
            return Result<BatchAssignAppealsResponseDto>.Failure("NOT_FOUND: Một số giảng viên được phân công không tồn tại trong hệ thống.");
        }

        if (targetUsers.Values.Any(u => !u.IsActive || u.Role is not (UserRole.Lecturer or UserRole.DepartmentHead)))
        {
            return Result<BatchAssignAppealsResponseDto>.Failure("UNPROCESSABLE: Một số người dùng được phân công không hoạt động hoặc không có vai trò giảng viên.");
        }

        var lecturers = targetUsers;

        var existingLoads = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.AssignedTo.HasValue && lecturerIds.Contains(a.AssignedTo.Value) &&
                (a.Status == AppealStatus.AssignedToLecturer || a.Status == AppealStatus.RegradedByLecturer))
            .GroupBy(a => a.AssignedTo!.Value)
            .Select(group => new { LecturerId = group.Key, Count = group.Count() })
            .ToDictionaryAsync(item => item.LecturerId, item => item.Count, cancellationToken);
        foreach (var group in request.Assignments.GroupBy(a => a.LecturerId))
        {
            existingLoads.TryGetValue(group.Key, out var existing);
            if (existing + group.Count() > AppealWorkflowEffects.MaxActiveAppealsPerLecturer)
            {
                return Result<BatchAssignAppealsResponseDto>.Failure(
                    "CONFLICT: Phân công vượt định mức tối đa 24 đơn phúc khảo đang xử lý của một giảng viên.");
            }
        }

        // Tải danh sách sinh viên phân biệt đã phân công cho từng (LecturerId, CourseId, SemesterId) để khóa cứng trần 12 SV/môn/kỳ.
        var existingCourseStudentRows = await _context.AppealRequests.AsNoTracking()
            .Where(a => a.AssignedTo.HasValue
                && lecturerIds.Contains(a.AssignedTo.Value)
                && AppealWorkflowEffects.CourseSemesterStudentQuotaStatuses.Contains(a.Status))
            .Select(a => new
            {
                LecturerId = a.AssignedTo!.Value,
                a.StudentId,
                CourseId = a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null
                    ? a.Ticket.Shift.Session.CourseId
                    : a.Session != null
                        ? a.Session.CourseId
                        : Guid.Empty,
                SemesterId = a.Ticket != null && a.Ticket.Shift != null && a.Ticket.Shift.Session != null
                    ? (a.Ticket.Shift.Session.SemesterId != Guid.Empty
                        ? a.Ticket.Shift.Session.SemesterId
                        : (a.Ticket.Shift.Session.Course != null ? a.Ticket.Shift.Session.Course.SemesterId : Guid.Empty))
                    : a.Session != null
                        ? (a.Session.SemesterId != Guid.Empty
                            ? a.Session.SemesterId
                            : (a.Session.Course != null ? a.Session.Course.SemesterId : Guid.Empty))
                        : Guid.Empty
            })
            .ToListAsync(cancellationToken);

        var distinctStudentsByScope = new Dictionary<(Guid LecturerId, Guid CourseId, Guid SemesterId), HashSet<Guid>>();
        foreach (var row in existingCourseStudentRows)
        {
            if (row.CourseId == Guid.Empty) continue;
            var key = (row.LecturerId, row.CourseId, row.SemesterId);
            if (!distinctStudentsByScope.TryGetValue(key, out var studentSet))
            {
                studentSet = new HashSet<Guid>();
                distinctStudentsByScope[key] = studentSet;
            }
            studentSet.Add(row.StudentId);
        }

        var (coursesById, semestersById) = await AppealWorkflowEffects.LoadCourseAndSemesterLookupsAsync(
            _context,
            appeals.Select(a => a.Ticket?.Shift?.Session ?? a.Session),
            cancellationToken);

        var assignedDtos = new List<AppealResponseDto>();
        var reviewerAccessCache = new Dictionary<(Guid CourseId, Guid? SemesterId, Guid LecturerId, Guid? InitialExaminerId, Guid? InitialAuditorId), bool>();
        var validatedPairs = new List<(Domain.Entities.AppealRequest Appeal, Domain.Entities.User Lecturer)>(request.Assignments.Count);

        // Pass 1: Kiểm tra toàn bộ hợp lệ trước khi biến đổi bất kỳ thực thể nào (đảm bảo all-or-nothing sạch ChangeTracker).
        foreach (var assignment in request.Assignments)
        {
            var appeal = appeals.First(a => a.Id == assignment.AppealId);
            var lecturer = lecturers[assignment.LecturerId];

            if (appeal.Status != AppealStatus.SubmittedToExamOffice)
            {
                return Result<BatchAssignAppealsResponseDto>.Failure("CONFLICT: Một hoặc nhiều đơn phúc khảo trong danh sách không còn ở trạng thái chờ phân công.");
            }

            // Ràng buộc độc lập: không gán cho GV trùng shift.ExaminerUserId hoặc đã hậu kiểm ticket.LecturerAudit.LecturerId
            if ((appeal.Ticket?.Shift?.ExaminerUserId.HasValue == true &&
                 appeal.Ticket.Shift.ExaminerUserId.Value == lecturer.Id) ||
                (appeal.Ticket?.LecturerAudit != null &&
                 appeal.Ticket.LecturerAudit.LecturerId == lecturer.Id))
            {
                return Result<BatchAssignAppealsResponseDto>.Failure(
                    $"CONFLICT: Giảng viên {lecturer.FullName} đã là Giám khảo chấm ban đầu hoặc Giảng viên hậu kiểm của một bài thi trong danh sách, không thể phân công chấm lại.");
            }

            var session = appeal.Ticket?.Shift?.Session ?? appeal.Session;
            var courseId = session?.CourseId ?? Guid.Empty;
            var courseForFallback = courseId != Guid.Empty ? coursesById.GetValueOrDefault(courseId) : null;
            var semesterId = AppealWorkflowEffects.ResolveEffectiveSemesterId(session, courseForFallback);
            if (courseId == Guid.Empty)
            {
                return Result<BatchAssignAppealsResponseDto>.Failure(
                    "UNPROCESSABLE: Giảng viên không được phân công giảng dạy môn học của đơn phúc khảo.");
            }

            var initialExaminerId = appeal.Ticket?.Shift?.ExaminerUserId;
            var initialAuditorId = appeal.Ticket?.LecturerAudit?.LecturerId;
            var cacheKey = (courseId, semesterId, lecturer.Id, initialExaminerId, initialAuditorId);
            if (!reviewerAccessCache.TryGetValue(cacheKey, out var canAssignReviewer))
            {
                canAssignReviewer = await AppealWorkflowEffects.CanAssignAppealReviewerAsync(
                    _context,
                    lecturer,
                    courseId,
                    semesterId,
                    initialExaminerId,
                    initialAuditorId,
                    cancellationToken);
                reviewerAccessCache[cacheKey] = canAssignReviewer;
            }

            if (!canAssignReviewer)
            {
                return Result<BatchAssignAppealsResponseDto>.Failure(
                    "UNPROCESSABLE: Giảng viên không được phân công giảng dạy môn học của đơn phúc khảo trong học kỳ này.");
            }

            var scopeKey = (lecturer.Id, courseId, semesterId ?? Guid.Empty);
            if (!distinctStudentsByScope.TryGetValue(scopeKey, out var scopedStudents))
            {
                scopedStudents = new HashSet<Guid>();
                distinctStudentsByScope[scopeKey] = scopedStudents;
            }

            if (!scopedStudents.Contains(appeal.StudentId)
                && scopedStudents.Count >= AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester)
            {
                return Result<BatchAssignAppealsResponseDto>.Failure(
                    $"CONFLICT: Phân công vượt định mức tối đa {AppealWorkflowEffects.MaxDistinctStudentsPerLecturerPerCourseSemester} sinh viên phúc khảo cho giảng viên {lecturer.FullName} trong môn học của học kỳ này.");
            }
            scopedStudents.Add(appeal.StudentId);
            validatedPairs.Add((appeal, lecturer));
        }

        // Pass 2: Toàn bộ lô hợp lệ -> nạp sẵn thông báo đã tồn tại trong 1 truy vấn duy nhất (tránh N+1 khi đang giữ khóa) rồi cập nhật nguyên tử.
        var existingAssignedNotifPairs = await _context.Notifications.AsNoTracking()
            .Where(n => lecturerIds.Contains(n.UserId)
                && n.Type == "APPEAL_ASSIGNED"
                && (n.RelatedEntityName == AppealWorkflowEffects.AppealRelatedEntityName || n.RelatedEntityName == nameof(Domain.Entities.AppealRequest))
                && n.RelatedEntityId.HasValue
                && appealIds.Contains(n.RelatedEntityId.Value))
            .Select(n => new { n.UserId, AppealId = n.RelatedEntityId!.Value })
            .ToListAsync(cancellationToken);
        var notifiedSet = existingAssignedNotifPairs
            .Select(x => (x.UserId, x.AppealId))
            .ToHashSet();

        var nowUtc = DateTime.UtcNow;
        foreach (var (appeal, lecturer) in validatedPairs)
        {
            var previousStatus = appeal.Status;
            appeal.AssignedTo = lecturer.Id;
            appeal.ReviewedBy = officer.Id;
            appeal.Status = AppealStatus.AssignedToLecturer;
            appeal.UpdatedAt = nowUtc;
            AppealWorkflowEffects.AddTransitionAudit(_context, officer.Id, appeal, previousStatus, appeal.Status);
            if (notifiedSet.Add((lecturer.Id, appeal.Id)))
            {
                _context.Notifications.Add(AppealWorkflowEffects.CreateNotification(
                    lecturer.Id,
                    appeal,
                    "APPEAL_ASSIGNED",
                    "Phân công chấm phúc khảo",
                    "Bạn được phân công chấm lại độc lập một đơn phúc khảo."));
            }

            assignedDtos.Add(AppealWorkflowEffects.ToAppealResponseDto(
                appeal,
                assignedToName: lecturer.FullName,
                reviewedByName: officer.FullName,
                coursesById: coursesById,
                semestersById: semestersById,
                includeInitialExaminerIds: true));
        }

        await _context.SaveChangesAsync(cancellationToken);

        return Result<BatchAssignAppealsResponseDto>.Success(new BatchAssignAppealsResponseDto
        {
            TotalAssigned = assignedDtos.Count,
            AssignedAppeals = assignedDtos
        });
    }
}
