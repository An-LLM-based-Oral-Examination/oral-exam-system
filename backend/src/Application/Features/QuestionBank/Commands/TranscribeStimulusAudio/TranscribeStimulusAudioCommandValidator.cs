using FluentValidation;
using OralExamination.Application.Common.Validation;

namespace OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;

public sealed class TranscribeStimulusAudioCommandValidator : AbstractValidator<TranscribeStimulusAudioCommand>
{
    public TranscribeStimulusAudioCommandValidator()
    {
        RuleFor(v => v.CourseId)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Mã môn học (CourseId) không được để trống.");

        RuleFor(v => v.AudioObjectKey)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Khóa tệp âm thanh (audioObjectKey) không được để trống.")
            .MaximumLength(QuestionAuthoringV4Validator.MaxAudioObjectKeyLength)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"Khóa tệp âm thanh (audioObjectKey) không được vượt quá {QuestionAuthoringV4Validator.MaxAudioObjectKeyLength} ký tự.");
    }
}
