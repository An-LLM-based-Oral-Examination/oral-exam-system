using FluentValidation;

namespace OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;

public sealed class SubmitInClassShiftAnswerCommandValidator : AbstractValidator<SubmitInClassShiftAnswerCommand>
{
    public SubmitInClassShiftAnswerCommandValidator()
    {
        RuleFor(x => x.StudentId)
            .NotEmpty().WithMessage("StudentId không được để trống.");

        RuleFor(x => x.ShiftId)
            .NotEmpty().WithMessage("ShiftId không được để trống.");

        RuleFor(x => x.QuestionId)
            .NotEmpty().WithMessage("QuestionId không được để trống.");

        RuleFor(x => x.TranscriptText)
            .NotEmpty().WithMessage(InClassShiftErrors.EmptyTranscript).Unless(x => x.SaveWritingDraft);

        RuleFor(x => x.InputModality)
            .Must(m => string.IsNullOrWhiteSpace(m)
                    || string.Equals(m.Trim(), "VOICE", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(m.Trim(), "TEXT", StringComparison.OrdinalIgnoreCase))
            .WithMessage("VALIDATION: INVALID_INPUT_MODALITY: Phương thức trả lời (inputModality) chỉ chấp nhận 'VOICE' hoặc 'TEXT'.");
    }
}
