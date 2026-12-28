using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Courses.Commands.CreateCourseClo;

public sealed class CreateCourseCloCommandHandler(
    IApplicationDbContext context,
    TimeProvider? timeProvider = null)
    : IRequestHandler<CreateCourseCloCommand, Result<CourseCloDto>>
{
    public async Task<Result<CourseCloDto>> Handle(CreateCourseCloCommand request, CancellationToken cancellationToken)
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
                    return Result<CourseCloDto>.Failure("FORBIDDEN: Tài khoản không hoạt động hoặc không có quyền quản lý chuẩn đầu ra.");
                }
            }
            else if (await context.Users.AsNoTracking().AnyAsync(cancellationToken))
            {
                return Result<CourseCloDto>.Failure("FORBIDDEN: Tài khoản không tồn tại hoặc không có quyền quản lý chuẩn đầu ra.");
            }
        }

        var course = await context.Courses.AsNoTracking().Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId, cancellationToken);
        if (course is null || !course.IsActive) return Result<CourseCloDto>.Failure("NOT_FOUND: Môn học không tồn tại hoặc đã ngừng hoạt động.");
        if (!AcademicCourseOwnership.CanManage(course, role, actorId))
            return Result<CourseCloDto>.Failure("FORBIDDEN: Chỉ Trưởng bộ môn phụ trách hoặc Quản trị viên mới được quản lý chuẩn đầu ra.");

        var normalizedCode = request.CloCode.Trim().ToUpperInvariant();
        if (await context.CourseClos.AsNoTracking().AnyAsync(c => c.CourseId == request.CourseId
                && c.CloCode.Trim().ToUpper() == normalizedCode, cancellationToken))
            return Result<CourseCloDto>.Failure($"CONFLICT: Mã chuẩn đầu ra '{normalizedCode}' đã tồn tại trong môn học này.");

        var clo = new CourseClo
        {
            CourseId = course.Id, CloCode = normalizedCode, Description = request.Description.Trim(),
            BloomLevel = request.BloomLevel.Trim(), OrderIndex = request.OrderIndex, IsActive = true,
        };
        context.CourseClos.Add(clo);
        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor?.Id,
            Action = "COURSE_CLO_CREATED",
            EntityName = "course_clos",
            EntityId = clo.Id,
            NewValues = $"course={course.Code};code={clo.CloCode};bloom={clo.BloomLevel};order={clo.OrderIndex};isActive={clo.IsActive}",
            CreatedAt = (timeProvider ?? TimeProvider.System).GetUtcNow().UtcDateTime,
        });
        await context.SaveChangesAsync(cancellationToken);
        return Result<CourseCloDto>.Success(CourseCloDto.FromEntity(clo));
    }
}
