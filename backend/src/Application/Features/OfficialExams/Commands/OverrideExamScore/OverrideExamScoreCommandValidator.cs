using System;
using FluentValidation;

namespace OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;

public sealed class OverrideExamScoreCommandValidator : AbstractValidator<OverrideExamScoreCommand>
{
    public OverrideExamScoreCommandValidator()
    {
        RuleFor(x => x.ActorUserId)
            .NotEmpty().WithMessage("Định danh giảng viên hậu kiểm không được để trống.");

        RuleFor(x => x.TicketId)
            .NotEmpty().WithMessage("Mã vé thi (TicketId) không được để trống.");

        RuleFor(x => x.AuditedScore)
            .InclusiveBetween(0.0m, 10.0m)
            .WithMessage("Điểm hậu kiểm phải nằm trong thang điểm từ 0.0 đến 10.0.");

        RuleFor(x => x.OptionalAuditedScore)
            .InclusiveBetween(0.0m, 10.0m)
            .WithMessage("Điểm hậu kiểm phải nằm trong thang điểm từ 0.0 đến 10.0.")
            .When(x => x.OptionalAuditedScore.HasValue);

        RuleFor(x => x.OverrideReason)
            .NotEmpty().WithMessage("Bắt buộc phải nhập lý do ghi đè điểm (override_reason).")
            .Must(reason => !string.IsNullOrWhiteSpace(reason) && reason.Trim().Length >= 10)
            .WithMessage("Lý do ghi đè điểm (override_reason) phải có tối thiểu 10 ký tự.")
            .When(x => !x.IsAuditConfirmation);

        When(x => x.CriterionDetails is { Count: > 0 }, () =>
        {
            RuleForEach(x => x.CriterionDetails!).ChildRules(detail =>
            {
                detail.RuleFor(d => d.CriterionId)
                    .NotEmpty().WithMessage("Mã tiêu chí đánh giá (CriterionId) không được để trống.");

                detail.RuleFor(d => d.AuditedScore)
                    .InclusiveBetween(0.0m, 10.0m)
                    .WithMessage("Điểm hậu kiểm của từng tiêu chí phải nằm trong khoảng từ 0.0 đến 10.0.");

                detail.RuleFor(d => d.AiScore)
                    .InclusiveBetween(0.0m, 10.0m)
                    .WithMessage("Điểm AI của từng tiêu chí phải nằm trong khoảng từ 0.0 đến 10.0.")
                    .When(d => d.AiScore.HasValue);

                detail.RuleFor(d => d.SubmissionId)
                    .Must(id => !id.HasValue || id.Value != Guid.Empty)
                    .WithMessage("Mã bài nộp trong chi tiết tiêu chí (SubmissionId) không hợp lệ.");
            });
        });
    }
}
