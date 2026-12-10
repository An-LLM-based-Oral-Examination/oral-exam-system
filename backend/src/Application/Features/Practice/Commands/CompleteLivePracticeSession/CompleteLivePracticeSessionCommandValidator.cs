using System;
using System.Linq;
using FluentValidation;
using OralExamination.Application.Common.Validation;
using OralExamination.Application.Features.Practice.Common;

namespace OralExamination.Application.Features.Practice.Commands.CompleteLivePracticeSession;

public sealed class CompleteLivePracticeSessionCommandValidator : AbstractValidator<CompleteLivePracticeSessionCommand>
{
    public const int MaxSanityOffTopicStrikes = 10;

    public CompleteLivePracticeSessionCommandValidator()
    {
        RuleFor(x => x.SessionId)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Mã phiên luyện tập không được để trống.");

        RuleFor(x => x.StudentId)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Mã sinh viên không được để trống.");

        RuleFor(x => x.Turns)
            .NotNull()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Danh sách lượt hội thoại không được null.")
            .Must(t => t == null || t.All(item => item is not null))
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Phần tử trong danh sách lượt hội thoại không được null.")
            .Must(t => t == null || t.Count <= LivePracticeConfigHelper.MaxTurns)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"Số lượt hội thoại vượt quá giới hạn tối đa {LivePracticeConfigHelper.MaxTurns} lượt.")
            .Must(t => t == null || t.Sum(item => item?.Text?.Length ?? 0) <= LivePracticeConfigHelper.MaxTotalTranscriptChars)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"Tổng độ dài hội thoại vượt quá giới hạn tối đa {LivePracticeConfigHelper.MaxTotalTranscriptChars} ký tự.");

        RuleForEach(x => x.Turns).ChildRules(turn =>
        {
            turn.RuleFor(t => t.Role)
                .NotEmpty()
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Vai trò lượt hội thoại chỉ chấp nhận 'student' hoặc 'examiner'.")
                .Must(r => string.Equals(r?.Trim(), "student", StringComparison.OrdinalIgnoreCase)
                           || string.Equals(r?.Trim(), "examiner", StringComparison.OrdinalIgnoreCase))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Vai trò lượt hội thoại chỉ chấp nhận 'student' hoặc 'examiner'.");

            turn.RuleFor(t => t.Text)
                .NotNull()
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Nội dung lượt hội thoại không được null.");

            turn.RuleFor(t => t.TimestampMs)
                .GreaterThanOrEqualTo(0)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Mốc thời gian timestampMs phải không âm.");
        }).When(x => x.Turns != null);

        RuleFor(x => x.DurationSeconds)
            .GreaterThanOrEqualTo(0)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Thời lượng phiên (durationSeconds) không được âm.");

        RuleFor(x => x.OffTopicStrikes)
            .GreaterThanOrEqualTo(0)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Số lần cảnh báo lạc đề (offTopicStrikes) không được âm.")
            .LessThanOrEqualTo(MaxSanityOffTopicStrikes)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"Số lần cảnh báo lạc đề (offTopicStrikes) không được vượt quá {MaxSanityOffTopicStrikes}.");

        RuleFor(x => x.TerminationReason)
            .NotEmpty()
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Lý do kết thúc phiên (terminationReason) không hợp lệ.")
            .Must(r => !string.IsNullOrWhiteSpace(r)
                       && LivePracticeConfigHelper.AllowedCompleteTerminationReasons.Contains(r.Trim()))
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Lý do kết thúc phiên (terminationReason) không hợp lệ.");
    }
}
