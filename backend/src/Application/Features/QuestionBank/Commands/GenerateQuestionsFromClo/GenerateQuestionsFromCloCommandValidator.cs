using System;
using System.Linq;
using FluentValidation;
using OralExamination.Application.Common.Validation;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;

public sealed class GenerateQuestionsFromCloCommandValidator : AbstractValidator<GenerateQuestionsFromCloCommand>
{
    private static readonly string[] AllowedCefrLevels = ["A1", "A2", "B1", "B2"];

    internal static bool HasSourceFirstFields(GenerateQuestionsFromCloCommand v) =>
        v.QuestionTypeId.HasValue
        || !string.IsNullOrWhiteSpace(v.TargetBank)
        || !string.IsNullOrWhiteSpace(v.CefrLevel)
        || v.SubItemCount.HasValue
        || !string.IsNullOrWhiteSpace(v.SourcePassage)
        || !string.IsNullOrWhiteSpace(v.AudioObjectKey)
        || !string.IsNullOrWhiteSpace(v.VerifiedTranscript);

    public GenerateQuestionsFromCloCommandValidator()
    {
        RuleFor(v => v.CourseId)
            .NotEmpty().WithMessage("Mã môn học (CourseId) không được để trống.");

        RuleFor(v => v.RequesterUserId)
            .NotEmpty().WithMessage("Định danh người yêu cầu không được để trống.");

        RuleFor(v => v.NumberOfQuestions)
            .InclusiveBetween(1, 10).WithMessage("Số lượng câu hỏi sinh trong 1 đợt phải từ 1 đến 10.");

        RuleFor(v => v.Topics)
            .Must(topics => topics is null || (topics.Count <= GenerateQuestionsFromCloCommandHandler.MaxTopicsCount
                && topics.All(t => t is null || t.Trim().Length <= GenerateQuestionsFromCloCommandHandler.MaxTopicLength)))
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"VALIDATION: TOPICS_LIMIT_EXCEEDED: Tối đa {GenerateQuestionsFromCloCommandHandler.MaxTopicsCount} chủ đề và mỗi chủ đề không vượt quá {GenerateQuestionsFromCloCommandHandler.MaxTopicLength} ký tự.");

        RuleFor(v => v.SourcePassage)
            .Must(p => p is null || p.Length <= GenerateQuestionsFromCloCommandHandler.MaxSourcePassageChars)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"VALIDATION: SOURCE_PASSAGE_TOO_LARGE: Học liệu đoạn văn gốc không được vượt quá {GenerateQuestionsFromCloCommandHandler.MaxSourcePassageChars:N0} ký tự.");

        RuleFor(v => v.VerifiedTranscript)
            .Must(t => t is null || t.Length <= GenerateQuestionsFromCloCommandHandler.MaxVerifiedTranscriptChars)
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage($"VALIDATION: VERIFIED_TRANSCRIPT_TOO_LARGE: Bản gỡ băng học liệu nghe không được vượt quá {GenerateQuestionsFromCloCommandHandler.MaxVerifiedTranscriptChars:N0} ký tự.");

        RuleFor(v => v)
            .Must(v =>
            {
                var (scope, err) = GenerateQuestionsFromCloCommandHandler.ResolveScope(v.UsageScope, v.TargetBank);
                return err is null && scope is not null;
            })
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage(v =>
            {
                var (_, err) = GenerateQuestionsFromCloCommandHandler.ResolveScope(v.UsageScope, v.TargetBank);
                return err ?? "Phạm vi sử dụng phải là 'practice' hoặc 'exam'.";
            })
            .When(HasSourceFirstFields);

        When(v => !HasSourceFirstFields(v), () =>
        {
            RuleFor(v => v.SelectedCloCodes)
                .NotEmpty().WithMessage("Cần chọn ít nhất 1 mã chuẩn đầu ra (CLO).");

            RuleFor(v => v.UsageScope)
                .Must(s => s is not null && UsageScope.All.Contains(s))
                .WithMessage("Phạm vi sử dụng phải là 'practice' hoặc 'exam'.")
                .When(v => string.IsNullOrWhiteSpace(v.TargetBank));

            RuleFor(v => v.TargetBloomLevels)
                .NotEmpty().WithMessage("Cần chọn ít nhất 1 bậc nhận thức Bloom.")
                .Must(levels => levels is not null && levels.All(l => BloomLevel.All.Contains(l)))
                .WithMessage("Bậc nhận thức Bloom không hợp lệ.");

            RuleFor(v => v.DifficultyDistribution)
                .NotNull().WithMessage("Cần cung cấp phân bổ độ khó.")
                .Must((cmd, dist) => dist is not null && dist.Easy >= 0 && dist.Medium >= 0 && dist.Hard >= 0 &&
                                     (dist.Easy + dist.Medium + dist.Hard) == cmd.NumberOfQuestions)
                .WithMessage("Tổng phân bổ độ khó (easy + medium + hard) phải bằng chính xác số lượng câu hỏi yêu cầu.");
        });

        When(HasSourceFirstFields, () =>
        {
            RuleFor(v => v.TargetBloomLevels)
                .Must(levels => levels is null || levels.Count == 0 ||
                                levels.All(l => BloomLevel.All.Any(b => string.Equals(b, l?.Trim(), StringComparison.OrdinalIgnoreCase))))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Bậc nhận thức Bloom không hợp lệ.");

            RuleFor(v => v.DifficultyDistribution)
                .Must((cmd, dist) => dist is null || (dist.Easy >= 0 && dist.Medium >= 0 && dist.Hard >= 0 &&
                                     (dist.Easy + dist.Medium + dist.Hard) == cmd.NumberOfQuestions))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Tổng phân bổ độ khó (easy + medium + hard) phải bằng chính xác số lượng câu hỏi yêu cầu.");

            RuleFor(v => v.SubItemCount)
                .Must(c => !c.HasValue || (c.Value >= 1 && c.Value <= QuestionAuthoringV4Validator.MaxSubItemsPerQuestion))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage($"Số lượng câu hỏi con (subItemCount) phải từ 1 đến {QuestionAuthoringV4Validator.MaxSubItemsPerQuestion}.");

            RuleFor(v => v.CefrLevel)
                .Must(c => string.IsNullOrWhiteSpace(c) ||
                           AllowedCefrLevels.Contains(c.Trim().ToUpperInvariant(), StringComparer.Ordinal))
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Trình độ CEFR không hợp lệ. Chỉ chấp nhận A1, A2, B1 hoặc B2.");
        });
    }
}
