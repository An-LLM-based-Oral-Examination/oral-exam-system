using FluentValidation;

namespace OralExamination.Application.Features.Practice.Commands.AbortLivePracticeSession;

public sealed class AbortLivePracticeSessionCommandValidator : AbstractValidator<AbortLivePracticeSessionCommand>
{
    public AbortLivePracticeSessionCommandValidator()
    {
        RuleFor(x => x.SessionId)
            .NotEmpty()
            .WithMessage("Mã phiên luyện tập không được để trống.");

        RuleFor(x => x.StudentId)
            .NotEmpty()
            .WithMessage("Mã sinh viên không được để trống.");

        RuleFor(x => x.Reason)
            .MaximumLength(500)
            .WithMessage("Lý do hủy phiên không được vượt quá 500 ký tự.");
    }
}
