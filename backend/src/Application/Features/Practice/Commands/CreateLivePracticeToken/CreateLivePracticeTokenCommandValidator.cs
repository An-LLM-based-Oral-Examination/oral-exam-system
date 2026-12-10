using FluentValidation;
using OralExamination.Application.Common.Validation;
using OralExamination.Application.Features.Practice.Common;

namespace OralExamination.Application.Features.Practice.Commands.CreateLivePracticeToken;

public sealed class CreateLivePracticeTokenCommandValidator : AbstractValidator<CreateLivePracticeTokenCommand>
{
    public CreateLivePracticeTokenCommandValidator()
    {
        RuleFor(x => x.StudentId)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Mã sinh viên không được để trống.");

        RuleFor(x => x.CourseId)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Mã môn học không được để trống.");

        When(x => !string.IsNullOrWhiteSpace(x.Difficulty), () =>
        {
            RuleFor(x => x.Difficulty!)
                .Must(d => LivePracticeConfigHelper.AllowedDifficulties.Contains(d.Trim()))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Độ khó không hợp lệ. Chỉ chấp nhận: easy, medium, hard.");
        });

        When(x => !string.IsNullOrWhiteSpace(x.Persona), () =>
        {
            RuleFor(x => x.Persona!)
                .Must(p => LivePracticeConfigHelper.AllowedPersonas.Contains(p.Trim()))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Vai diễn giám khảo (persona) không hợp lệ. Chỉ chấp nhận: se_tech_lead, se_client, ent_examiner.");
        });
    }
}
