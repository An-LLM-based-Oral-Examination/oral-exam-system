using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Quy tắc phân công và phân quyền Giám thị (Proctor) / Giám khảo (Examiner) cho ca thi chính thức:
/// - Giám thị: mọi Giảng viên (Lecturer) ở bất kỳ bộ môn/ngành nào hoặc tài khoản Giám thị (Proctor) đang hoạt động.
/// - Giám khảo: Giảng viên (Lecturer) đang hoạt động thuộc đúng bộ môn (khóa học / chương trình đào tạo) của môn thi.
/// </summary>
public static class OfficialExamStaffRules
{
    public static bool IsEligibleProctorRole(string? role) =>
        role is UserRole.Proctor or UserRole.Lecturer;

    public static async Task<HashSet<Guid>> GetDepartmentLecturerIdsForCourseAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid? semesterId,
        CancellationToken cancellationToken)
    {
        var course = await context.Courses
            .AsNoTracking()
            .Where(item => item.Id == courseId)
            .Select(item => new { item.Id, item.AcademicProgramId })
            .FirstOrDefaultAsync(cancellationToken);

        if (course is null)
        {
            return [];
        }

        var targetCourseIds = new List<Guid> { course.Id };
        if (course.AcademicProgramId.HasValue)
        {
            var siblingCourseIds = await context.Courses
                .AsNoTracking()
                .Where(c => c.IsActive && c.AcademicProgramId == course.AcademicProgramId.Value && c.Id != course.Id)
                .Select(c => c.Id)
                .ToListAsync(cancellationToken);
            targetCourseIds.AddRange(siblingCourseIds);
        }

        var assignedIds = await context.CourseLecturers
            .AsNoTracking()
            .Where(cl =>
                cl.IsActive
                && targetCourseIds.Contains(cl.CourseId)
                && (!semesterId.HasValue || cl.SemesterId == null || cl.SemesterId == semesterId.Value)
                && (cl.CourseOffering == null
                    || (cl.CourseOffering.IsEnabled
                        && (!semesterId.HasValue || cl.CourseOffering.SemesterId == semesterId.Value))))
            .Select(cl => cl.LecturerUserId)
            .Distinct()
            .ToListAsync(cancellationToken);

        var classIds = await context.Classes
            .AsNoTracking()
            .Where(cls =>
                cls.IsActive
                && cls.LecturerId.HasValue
                && targetCourseIds.Contains(cls.CourseId)
                && (!semesterId.HasValue || cls.SemesterId == semesterId.Value)
                && (cls.CourseOffering == null
                    || (cls.CourseOffering.IsEnabled
                        && (!semesterId.HasValue || cls.CourseOffering.SemesterId == semesterId.Value))))
            .Select(cls => cls.LecturerId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

        return assignedIds
            .Concat(classIds)
            .Where(id => id != Guid.Empty)
            .ToHashSet();
    }

    public static async Task<bool> IsExaminerEligibleForCourseAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid? semesterId,
        Guid examinerUserId,
        CancellationToken cancellationToken)
    {
        var departmentLecturerIds = await GetDepartmentLecturerIdsForCourseAsync(
            context,
            courseId,
            semesterId,
            cancellationToken);

        // Nếu bộ môn/môn thi đã có danh sách giảng viên được phân công, giám khảo bắt buộc thuộc danh sách đó.
        return departmentLecturerIds.Count == 0 || departmentLecturerIds.Contains(examinerUserId);
    }
}
