using System.Security.Cryptography;
using System.Text;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Auth;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Auth.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Domain.Identity;

namespace OralExamination.Application.Features.Auth.Commands.PasswordLogin;

public sealed class PasswordLoginCommandHandler : IRequestHandler<PasswordLoginCommand, Result<PasswordLoginResponse>>
{
    // Dummy PBKDF2-SHA256 hash (210,000 iterations) used to equalize response latency on missing/inactive/unset-password accounts.
    private const string TimingEqualizationDummyHash =
        "pbkdf2-sha256.210000.AAAAAAAAAAAAAAAAAAAAAA==.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

    private readonly IApplicationDbContext _context;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IAccessTokenIssuer _accessTokenIssuer;
    private readonly IValidator<PasswordLoginCommand> _validator;
    private readonly ILoginAttemptGuard _loginAttempts;

    public PasswordLoginCommandHandler(
        IApplicationDbContext context,
        IPasswordHasher passwordHasher,
        IAccessTokenIssuer accessTokenIssuer,
        IValidator<PasswordLoginCommand> validator,
        ILoginAttemptGuard? loginAttempts = null)
    {
        _context = context;
        _passwordHasher = passwordHasher;
        _accessTokenIssuer = accessTokenIssuer;
        _validator = validator;
        _loginAttempts = loginAttempts ?? LoginAttemptGuard.Shared;
    }

    public async Task<Result<PasswordLoginResponse>> Handle(PasswordLoginCommand request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<PasswordLoginResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var rawInput = request.Username?.Trim() ?? string.Empty;
        var normalizedUsername = StudentUsername.Normalize(rawInput);
        var inputLower = rawInput.ToLowerInvariant();
        var normalizedLower = normalizedUsername.ToLowerInvariant();

        var user = await _context.Users
            .AsNoTracking()
            .Where(item =>
                (item.Username != null && (item.Username.ToLower() == normalizedLower || item.Username.ToLower() == inputLower)) ||
                (item.Email != null && (item.Email.ToLower() == inputLower || item.Email.ToLower() == normalizedLower)))
            .OrderBy(item =>
                item.Email != null && item.Email.ToLower() == inputLower ? 0 :
                item.Username != null && item.Username.ToLower() == inputLower ? 1 :
                item.Username != null && item.Username.ToLower() == normalizedLower ? 2 : 3)
            .ThenBy(item => item.Id)
            .FirstOrDefaultAsync(cancellationToken);

        if (user is null && inputLower.Contains('@'))
        {
            var atIndex = inputLower.IndexOf('@');
            var localPart = inputLower[..atIndex].Trim();
            var domainPart = inputLower[(atIndex + 1)..].Trim();
            if (!string.IsNullOrWhiteSpace(localPart) && domainPart is "fpt.edu.vn" or "fe.edu.vn")
            {
                var feEmail = $"{localPart}@fe.edu.vn";
                var fptEmail = $"{localPart}@fpt.edu.vn";
                var fallbackCandidates = await _context.Users
                    .AsNoTracking()
                    .Where(item =>
                        (item.Username != null && item.Username.ToLower() == localPart) ||
                        (item.Email != null && (item.Email.ToLower() == feEmail || item.Email.ToLower() == fptEmail)))
                    .OrderBy(item => item.Id)
                    .Take(2)
                    .ToListAsync(cancellationToken);

                if (fallbackCandidates.Count == 1)
                {
                    user = fallbackCandidates[0];
                }
            }
        }

        if (user is null)
        {
            _ = _passwordHasher.Verify(request.Password!, TimingEqualizationDummyHash);
            return Result<PasswordLoginResponse>.Failure(AuthErrors.AccountNotFound);
        }

        if (!user.IsActive)
        {
            return Result<PasswordLoginResponse>.Failure(AuthErrors.AccountLocked);
        }

        if (_loginAttempts.RemainingLockout(user.Id) > TimeSpan.Zero)
        {
            return Result<PasswordLoginResponse>.Failure(AuthErrors.LoginTemporarilyLocked);
        }

        if (string.IsNullOrWhiteSpace(user.PasswordHash))
        {
            _ = _passwordHasher.Verify(request.Password!, TimingEqualizationDummyHash);
            return Result<PasswordLoginResponse>.Failure(AuthErrors.PasswordNotSet);
        }

        var passwordMatches = _passwordHasher.Verify(request.Password!, user.PasswordHash);

        if (!passwordMatches)
        {
            var locked = _loginAttempts.RecordFailure(user.Id);
            _context.AuditLogs.Add(new AuditLog
            {
                UserId = user.Id, EntityName = "users", EntityId = user.Id,
                Action = locked ? "LOGIN_TEMPORARILY_LOCKED" : "LOGIN_FAILED",
                CreatedAt = DateTime.UtcNow
            });
            await _context.SaveChangesAsync(cancellationToken);
            if (locked) return Result<PasswordLoginResponse>.Failure(AuthErrors.LoginTemporarilyLocked);
            return Result<PasswordLoginResponse>.Failure(AuthErrors.WrongPassword);
        }

        if (!string.IsNullOrWhiteSpace(request.RequiredRole)
            && !string.Equals(user.Role, request.RequiredRole, StringComparison.Ordinal))
        {
            _context.AuditLogs.Add(new AuditLog
            {
                UserId = user.Id,
                EntityName = "users",
                EntityId = user.Id,
                Action = "KIOSK_LOGIN_ROLE_DENIED",
                NewValues = $"role={user.Role};requiredRole={request.RequiredRole}",
                CreatedAt = DateTime.UtcNow
            });
            await _context.SaveChangesAsync(cancellationToken);
            return Result<PasswordLoginResponse>.Failure(AuthErrors.KioskStudentOnly);
        }

        _loginAttempts.RecordSuccess(user.Id);

        var desktop = request.RequiredRole == OralExamination.Domain.Enums.UserRole.Student;
        var accessToken = _accessTokenIssuer.Issue(
            user.Id,
            user.Email,
            user.FullName,
            user.Role,
            user.MustChangePassword,
            user.AuthVersion, desktopKiosk: desktop);

        var rawRefreshToken = (desktop ? AuthTokenDefaults.DesktopRefreshPrefix : "") + GenerateRawToken();
        _context.RefreshTokens.Add(new Domain.Entities.RefreshToken
        {
            UserId = user.Id,
            TokenHash = HashToken(rawRefreshToken),
            ExpiresAt = DateTime.UtcNow.AddDays(AuthTokenDefaults.RefreshTokenDays),
            CreatedAt = DateTime.UtcNow
        });
        await _context.SaveChangesAsync(cancellationToken);

        return Result<PasswordLoginResponse>.Success(new PasswordLoginResponse(
            accessToken.Token,
            rawRefreshToken,
            "Bearer",
            accessToken.ExpiresInSeconds,
            user.MustChangePassword,
            new GoogleLoginUserDto(user.Id, user.Email, user.FullName, user.StudentCode, user.Role)));
    }

    private static string HashToken(string token)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(token));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    private static string GenerateRawToken()
    {
        return Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
    }
}
