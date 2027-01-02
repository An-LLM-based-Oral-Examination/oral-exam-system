using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Courses.Commands.DeleteCourseClo;

public sealed class DeleteCourseCloCommandHandler(
    IApplicationDbContext context,
    TimeProvider? timeProvider = null)
    : IRequestHandler<DeleteCourseCloCommand, Result>
{
    public async Task<Result> Handle(DeleteCourseCloCommand request, CancellationToken cancellationToken)
    {
        var (role, actorId) = AcademicCourseOwnership.ParseActor(request.ActorRole);
        User? actor = null;
        if (actorId.HasValue)
        {
            actor = await context.Users.AsNoTracking()
                .FirstOrDefaultAsync(u => u.Id == actorId.Value, cancellationToken);
            if (actor is not null)
            {
                if (!actor.IsActive || !string.Equals(actor.Role, role, StringComparison.OrdinalIgnoreCase))
                {
                    return Result.Failure("FORBIDDEN: Tài khoản không hoạt động hoặc không có quyền quản lý chuẩn đầu ra.");
                }
            }
            else if (await context.Users.AsNoTracking().AnyAsync(cancellationToken))
            {
                return Result.Failure("FORBIDDEN: Tài khoản không tồn tại hoặc không có quyền quản lý chuẩn đầu ra.");
            }
        }

        var course = await context.Courses.AsNoTracking().Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId, cancellationToken);
        if (course is null || !course.IsActive) return Result.Failure("NOT_FOUND: Môn học không tồn tại hoặc đã ngừng hoạt động.");
        if (!AcademicCourseOwnership.CanManage(course, role, actorId))
            return Result.Failure("FORBIDDEN: Chỉ Trưởng bộ môn phụ trách hoặc Quản trị viên mới được quản lý chuẩn đầu ra.");
        var clo = await context.CourseClos.FirstOrDefaultAsync(c => c.Id == request.CloId && c.CourseId == request.CourseId, cancellationToken);
        if (clo is null) return Result.Failure("NOT_FOUND: Không tìm thấy chuẩn đầu ra trong môn học này.");

        if (await context.PracticeQuestions.AsNoTracking().AnyAsync(q => q.CloId == clo.Id, cancellationToken)
            || await context.ExamQuestions.AsNoTracking().AnyAsync(q => q.CloId == clo.Id, cancellationToken)
            || await CourseCloDependencies.HasSlotReferenceAsync(context, clo, cancellationToken, activeOfficialOnly: false)
            || await CourseCloDependencies.HasInClassShiftReferenceAsync(context, clo, cancellationToken))
            return Result.Failure("CONFLICT: CLO_IN_USE: Chuẩn đầu ra đang được sử dụng nên không thể xóa. Hãy chuyển sang Ngừng hoạt động.");

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor?.Id,
            Action = "COURSE_CLO_DELETED",
            EntityName = "course_clos",
            EntityId = clo.Id,
            OldValues = $"course={course.Code};code={clo.CloCode};bloom={clo.BloomLevel};order={clo.OrderIndex};isActive={clo.IsActive}",
            CreatedAt = (timeProvider ?? TimeProvider.System).GetUtcNow().UtcDateTime,
        });
        context.CourseClos.Remove(clo);
        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
