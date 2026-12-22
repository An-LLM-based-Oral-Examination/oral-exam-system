using FluentValidation;
using OralExamination.Application.Common.Auth;

namespace OralExamination.Application.Features.Auth.Commands.ChangePassword;

public sealed class ChangePasswordCommandValidator : AbstractValidator<ChangePasswordCommand>
{
    public ChangePasswordCommandValidator()
    {
        RuleFor(command => command.UserId)
            .NotEmpty()
            .WithMessage("Không xác định được tài khoản đăng nhập.");

        RuleFor(command => command.CurrentPassword)
            .NotEmpty()
            .WithMessage("Mật khẩu hiện tại không được để trống.");

        RuleFor(command => command.NewPassword)
            .NotEmpty()
            .WithMessage("Mật khẩu mới không được để trống.")
            .MinimumLength(AuthTokenDefaults.PasswordMinimumLength)
            .WithMessage($"Mật khẩu mới phải có ít nhất {AuthTokenDefaults.PasswordMinimumLength} ký tự.")
            .MaximumLength(AuthTokenDefaults.PasswordMaximumLength)
            .WithMessage($"Mật khẩu mới không được dài quá {AuthTokenDefaults.PasswordMaximumLength} ký tự.")
            .Matches("[A-Z]")
            .WithMessage("Mật khẩu mới phải có ít nhất 1 chữ in hoa (A-Z).")
            .Matches("[a-z]")
            .WithMessage("Mật khẩu mới phải có ít nhất 1 chữ thường (a-z).")
            .Matches("[0-9]")
            .WithMessage("Mật khẩu mới phải có ít nhất 1 chữ số (0-9).")
            .Matches(@"[^a-zA-Z0-9\s]")
            .WithMessage("Mật khẩu mới phải có ít nhất 1 ký tự đặc biệt (ví dụ: !@#$%^&*).");
    }
}
