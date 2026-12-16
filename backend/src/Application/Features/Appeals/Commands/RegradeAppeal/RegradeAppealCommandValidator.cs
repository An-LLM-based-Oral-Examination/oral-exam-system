using FluentValidation;

namespace OralExamination.Application.Features.Appeals.Commands.RegradeAppeal;

public sealed class RegradeAppealCommandValidator : AbstractValidator<RegradeAppealCommand>
{
    public RegradeAppealCommandValidator()
    {
        RuleFor(x => x.AppealId).NotEmpty();
        RuleFor(x => x.LecturerId).NotEmpty();
        RuleFor(x => x.NewScore).InclusiveBetween(0m, 10m);
        RuleFor(x => x.ReviewNotes)
            .NotEmpty()
            .Must(notes => !string.IsNullOrWhiteSpace(notes) && notes.Trim().Length >= 10)
            .WithMessage("Nhận xét chuyên môn khi chấm lại phúc khảo phải có tối thiểu 10 ký tự.")
            .MaximumLength(2000);
    }
}
