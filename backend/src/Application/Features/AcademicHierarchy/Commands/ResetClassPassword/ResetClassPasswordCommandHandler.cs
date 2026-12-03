using System;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.AcademicHierarchy.Commands.ResetClassPassword;

public sealed class ResetClassPasswordCommandHandler
    : IRequestHandler<ResetClassPasswordCommand, Result<ResetClassPasswordResponseDto>>
{
    private readonly IApplicationDbContext _context;
    private readonly IPasswordHasher? _passwordHasher;
    private readonly IValidator<ResetClassPasswordCommand> _validator;
    private readonly IClassJoinPasswordProtector? _passwordProtector;

    [ActivatorUtilitiesConstructor]
    public ResetClassPasswordCommandHandler(
        IApplicationDbContext context,
        IPasswordHasher passwordHasher,
        IValidator<ResetClassPasswordCommand> validator,
        IClassJoinPasswordProtector? passwordProtector = null)
    {
        _context = context;
        _passwordHasher = passwordHasher;
        _validator = validator;
        _passwordProtector = passwordProtector;
    }

    public ResetClassPasswordCommandHandler(
        IApplicationDbContext context,
        IPasswordHasher passwordHasher,
        IClassJoinPasswordProtector? passwordProtector = null)
        : this(context, passwordHasher, new ResetClassPasswordCommandValidator(), passwordProtector)
    {
    }

    public ResetClassPasswordCommandHandler(IApplicationDbContext context)
        : this(context, null!, new ResetClassPasswordCommandValidator(), null)
    {
    }

    public async Task<Result<ResetClassPasswordResponseDto>> Handle(
        ResetClassPasswordCommand request,
        CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<ResetClassPasswordResponseDto>.Failure($"VALIDATION: {validation.Errors[0].ErrorMessage}");
        }

        return await _context.ExecuteClassEnrollmentAsync(request.ClassId, async lockToken =>
        {
            var targetClass = await _context.Classes
                .AsTracking()
                .Include(c => c.Course)
                    .ThenInclude(c => c.AcademicProgram)
                .Include(c => c.CourseOffering)
                .FirstOrDefaultAsync(c => c.Id == request.ClassId, lockToken);

            if (targetClass is null)
            {
                return Result<ResetClassPasswordResponseDto>.Failure("NOT_FOUND: Không tìm thấy lớp học phần.");
            }

            var actor = await _context.Users
                .AsNoTracking()
                .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, lockToken);

            if (actor is not null && !actor.IsActive)
            {
                return Result<ResetClassPasswordResponseDto>.Failure("FORBIDDEN: Tài khoản người thực hiện đang bị khóa hoặc vô hiệu hóa.");
            }

            var isClassLecturer = targetClass.LecturerId.HasValue && targetClass.LecturerId.Value == request.ActorUserId;
            var isCourseDeptHead = AcademicCourseOwnership.IsOwnedBy(targetClass.Course, request.ActorUserId);

            if (!isClassLecturer && !isCourseDeptHead)
            {
                return Result<ResetClassPasswordResponseDto>.Failure(
                    "FORBIDDEN: Chỉ Giảng viên phụ trách lớp học hoặc Trưởng bộ môn của môn học mới có quyền đặt lại mật khẩu lớp học phần.");
            }

            if (!targetClass.IsActive)
            {
                return Result<ResetClassPasswordResponseDto>.Failure(
                    "CONFLICT: Lớp học phần đã bị vô hiệu hóa, không thể đặt lại mật khẩu hoặc mã tham gia.");
            }

            if (!string.IsNullOrWhiteSpace(request.NewJoinCode))
            {
                var normalizedJoinCode = request.NewJoinCode.Trim().ToUpperInvariant();
                var joinCodeExists = await _context.Classes
                    .AnyAsync(c => c.Id != targetClass.Id && c.JoinCode.ToUpper() == normalizedJoinCode, lockToken);

                if (joinCodeExists)
                {
                    return Result<ResetClassPasswordResponseDto>.Failure(
                        "CONFLICT: Mã tham gia lớp (JoinCode) đã tồn tại. Vui lòng chọn mã khác.");
                }

                targetClass.JoinCode = normalizedJoinCode;
            }

            string? oneTimePassword = null;
            if (request.NewPassword is not null)
            {
                var trimmedPassword = request.NewPassword.Trim();
                if (targetClass.CourseOfferingId.HasValue &&
                    targetClass.AllowSelfEnrollment &&
                    string.IsNullOrWhiteSpace(trimmedPassword))
                {
                    return Result<ResetClassPasswordResponseDto>.Failure(
                        "VALIDATION: Lớp của course offering phải duy trì mật khẩu tham gia cố định.");
                }

                if (string.IsNullOrWhiteSpace(trimmedPassword))
                {
                    targetClass.JoinPasswordHash = null;
                    targetClass.JoinPasswordProtected = null;
                }
                else
                {
                    targetClass.JoinPasswordHash = HashPassword(trimmedPassword);
                    targetClass.JoinPasswordProtected = _passwordProtector?.Protect(trimmedPassword);
                    oneTimePassword = trimmedPassword;
                }
            }

            if (request.IsJoinEnabled.HasValue)
            {
                targetClass.IsJoinEnabled = request.IsJoinEnabled.Value;
            }

            await _context.SaveChangesAsync(lockToken);

            var response = new ResetClassPasswordResponseDto(
                targetClass.Id,
                targetClass.Code,
                targetClass.Name,
                targetClass.JoinCode,
                HasPassword: !string.IsNullOrWhiteSpace(targetClass.JoinPasswordHash),
                targetClass.IsJoinEnabled,
                DateTime.UtcNow,
                JoinPassword: oneTimePassword);

            return Result<ResetClassPasswordResponseDto>.Success(response);
        }, cancellationToken);
    }

    private string HashPassword(string password)
    {
        if (_passwordHasher is not null)
        {
            return _passwordHasher.Hash(password);
        }

        const int iterations = 210_000;
        var salt = RandomNumberGenerator.GetBytes(16);
        var key = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, 32);
        return $"pbkdf2-sha256.{iterations}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(key)}";
    }
}
