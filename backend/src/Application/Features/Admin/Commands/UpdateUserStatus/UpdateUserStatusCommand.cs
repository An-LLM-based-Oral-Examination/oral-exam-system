using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Auth;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Admin.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Admin.Commands.UpdateUserStatus;

public sealed record UpdateUserStatusCommand(
    Guid ActorAdminId,
    Guid TargetUserId,
    bool IsActive,
    string? Reason = null) : IRequest<Result<AdminUserItemDto>>;

public sealed class UpdateUserStatusCommandHandler
    : IRequestHandler<UpdateUserStatusCommand, Result<AdminUserItemDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly ILoginAttemptGuard? _loginAttemptGuard;

    public UpdateUserStatusCommandHandler(
        IApplicationDbContext context,
        ILoginAttemptGuard? loginAttemptGuard = null)
    {
        _context = context;
        _loginAttemptGuard = loginAttemptGuard;
    }

    public async Task<Result<AdminUserItemDto>> Handle(
        UpdateUserStatusCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorAdminId == request.TargetUserId && !request.IsActive)
        {
            return Result<AdminUserItemDto>.Failure(
                "CONFLICT: Quản trị viên không được tự khóa tài khoản của chính mình.");
        }

        if (!request.IsActive)
        {
            return await _context.ExecuteAdminPrivilegeMutationAsync(
                ct => HandleCoreAsync(request, ct),
                cancellationToken);
        }

        return await HandleCoreAsync(request, cancellationToken);
    }

    private async Task<Result<AdminUserItemDto>> HandleCoreAsync(
        UpdateUserStatusCommand request,
        CancellationToken cancellationToken)
    {
        var user = await _context.Users
            .Include(u => u.RefreshTokens)
            .FirstOrDefaultAsync(u => u.Id == request.TargetUserId, cancellationToken);

        if (user is null)
        {
            return Result<AdminUserItemDto>.Failure(
                "NOT_FOUND: Không tìm thấy người dùng trong hệ thống.");
        }

        var oldActive = user.IsActive;
        if (oldActive == request.IsActive)
        {
            if (request.IsActive)
            {
                _loginAttemptGuard?.RecordSuccess(user.Id);
            }

            return Result<AdminUserItemDto>.Success(new AdminUserItemDto
            {
                Id = user.Id,
                Email = user.Email,
                FullName = user.FullName,
                StudentCode = user.StudentCode,
                Username = user.Username,
                Role = user.Role,
                IsActive = user.IsActive,
                MustChangePassword = user.MustChangePassword,
                CreatedAt = user.CreatedAt,
                UpdatedAt = user.UpdatedAt
            });
        }

        if (!request.IsActive)
        {
            if (string.Equals(user.Role, UserRole.Admin, StringComparison.OrdinalIgnoreCase))
            {
                var otherActiveAdmins = await _context.Users
                    .AsNoTracking()
                    .CountAsync(
                        u => u.Role == UserRole.Admin && u.IsActive && u.Id != user.Id,
                        cancellationToken);
                if (otherActiveAdmins == 0)
                {
                    return Result<AdminUserItemDto>.Failure(
                        "CONFLICT: Không thể khóa tài khoản Quản trị viên hoạt động cuối cùng của hệ thống.");
                }
            }

            var dependencyError = await UserOperationalDependencyGuard.CheckAsync(
                _context,
                user,
                cancellationToken);
            if (dependencyError is not null)
            {
                return Result<AdminUserItemDto>.Failure(dependencyError);
            }
        }

        var now = DateTime.UtcNow;

        user.IsActive = request.IsActive;
        user.BumpAuthVersion();
        user.UpdatedAt = now;

        if (!request.IsActive)
        {
            foreach (var token in user.RefreshTokens.Where(t => !t.RevokedAt.HasValue))
            {
                token.RevokedAt = now;
            }
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorAdminId == Guid.Empty ? null : request.ActorAdminId,
            Action = "USER_STATUS_CHANGED",
            EntityName = "users",
            EntityId = user.Id,
            OldValues = $"is_active={oldActive}",
            NewValues = $"is_active={request.IsActive}" + (string.IsNullOrWhiteSpace(request.Reason) ? string.Empty : $" | {request.Reason.Trim()}"),
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        if (request.IsActive)
        {
            _loginAttemptGuard?.RecordSuccess(user.Id);
        }

        return Result<AdminUserItemDto>.Success(new AdminUserItemDto
        {
            Id = user.Id,
            Email = user.Email,
            FullName = user.FullName,
            StudentCode = user.StudentCode,
            Username = user.Username,
            Role = user.Role,
            IsActive = user.IsActive,
            MustChangePassword = user.MustChangePassword,
            CreatedAt = user.CreatedAt,
            UpdatedAt = user.UpdatedAt
        });
    }
}

internal static class UserOperationalDependencyGuard
{
    public static async Task<string?> CheckAsync(
        IApplicationDbContext context,
        User user,
        CancellationToken cancellationToken)
    {
        var currentRole = (user.Role ?? string.Empty).Trim().ToLowerInvariant();

        if (currentRole == UserRole.DepartmentHead)
        {
            var hasActiveCourse = await context.Courses
                .AsNoTracking()
                .AnyAsync(c => c.DepartmentHeadUserId == user.Id && c.IsActive, cancellationToken);
            if (hasActiveCourse)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Trưởng bộ môn đang phụ trách môn học đang hoạt động. Vui lòng bàn giao môn học trước.";
            }

            var hasActiveProgram = await context.AcademicPrograms
                .AsNoTracking()
                .AnyAsync(p => p.DepartmentHeadUserId == user.Id && p.IsActive, cancellationToken);
            if (hasActiveProgram)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Trưởng bộ môn đang phụ trách chương trình đào tạo đang hoạt động. Vui lòng bàn giao ngành đào tạo trước.";
            }

            return null;
        }

        if (currentRole == UserRole.Proctor)
        {
            var hasActiveProctorShift = await context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    s => s.ProctorUserId == user.Id &&
                         (s.Status.ToLower() == "scheduled" || s.Status.ToLower() == "in_progress"),
                    cancellationToken);
            if (hasActiveProctorShift)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giám thị đang được phân công coi ca thi thật (scheduled/in_progress). Vui lòng điều chuyển giám thị trước.";
            }

            return null;
        }

        if (currentRole == UserRole.Lecturer)
        {
            var hasActiveExaminerShift = await context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    s => s.ExaminerUserId == user.Id &&
                         (s.Status.ToLower() == "scheduled" || s.Status.ToLower() == "in_progress"),
                    cancellationToken);
            if (hasActiveExaminerShift)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang được phân công làm Giám khảo ca thi thật (scheduled/in_progress).";
            }

            var hasActiveProctorShift = await context.RealExamSessionShifts
                .AsNoTracking()
                .AnyAsync(
                    s => s.ProctorUserId == user.Id &&
                         (s.Status.ToLower() == "scheduled" || s.Status.ToLower() == "in_progress"),
                    cancellationToken);
            if (hasActiveProctorShift)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang được phân công làm Giám thị ca thi thật (scheduled/in_progress). Vui lòng điều chuyển giám thị trước.";
            }

            var hasOpenAppeal = await context.AppealRequests
                .AsNoTracking()
                .AnyAsync(
                    a => a.AssignedTo == user.Id && a.Status == AppealStatus.AssignedToLecturer,
                    cancellationToken);
            if (hasOpenAppeal)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang được phân công chấm lại đơn phúc khảo (ASSIGNED_TO_LECTURER).";
            }

            var hasActiveAuthoringAssignment = await context.ExamAuthoringAssignments
                .AsNoTracking()
                .AnyAsync(
                    a => a.LecturerId == user.Id &&
                         a.Session != null &&
                         a.Session.Status.ToLower() != "concluded" &&
                         a.Session.Status.ToLower() != "cancelled",
                    cancellationToken);
            if (hasActiveAuthoringAssignment)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang có phân công soạn bộ đề cho kỳ thi thật chưa kết thúc.";
            }

            var hasUnfinalizedInClassShift = await context.InClassExamShifts
                .AsNoTracking()
                .AnyAsync(
                    s => !s.IsLocked &&
                         (s.Status.ToUpper() == "IN_PROGRESS" || s.Status.ToUpper() == "CLOSED") &&
                         (s.Class != null && s.Class.LecturerId.HasValue
                             ? s.Class.LecturerId == user.Id
                             : s.LecturerId == user.Id),
                    cancellationToken);
            if (hasUnfinalizedInClassShift)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang phụ trách ca kiểm tra trên lớp đang mở hoặc đã đóng chưa chốt sổ (MF-05).";
            }

            return null;
        }

        if (currentRole == UserRole.Student)
        {
            var hasInProgressOfficialTicket = await context.StudentExamTickets
                .AsNoTracking()
                .AnyAsync(
                    t => t.StudentId == user.Id && t.Status == ExamTicketStatus.InProgress,
                    cancellationToken);
            if (hasInProgressOfficialTicket)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Sinh viên đang làm bài thi chính thức (IN_PROGRESS).";
            }

            var hasInProgressInClassExam = await context.InClassShiftParticipants
                .AsNoTracking()
                .AnyAsync(
                    p => p.StudentId == user.Id &&
                         (p.Status.ToUpper() == "IN_PROGRESS" ||
                          (p.Status.ToUpper() == "JOINED" &&
                           p.Shift.Status.ToUpper() == "IN_PROGRESS" &&
                           !p.Shift.IsLocked)),
                    cancellationToken);
            if (hasInProgressInClassExam)
            {
                return "CONFLICT: Không thể khóa hoặc đổi vai trò Sinh viên đang tham gia hoặc làm bài kiểm tra trên lớp (MF-05).";
            }
        }

        return null;
    }
}
