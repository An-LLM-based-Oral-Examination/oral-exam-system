using FluentValidation;
using OralExamination.Application.Common.Validation;

namespace OralExamination.Application.Features.Courses.Commands.CreateCourse;

public sealed class CreateCourseCommandValidator : AbstractValidator<CreateCourseCommand>
{
    public CreateCourseCommandValidator()
    {
        RuleFor(x => x.Code)
            .NotEmpty().WithMessage("Mã môn học (Code) không được để trống.")
            .MaximumLength(20).WithMessage("Mã môn học không được vượt quá 20 ký tự.");

        RuleFor(x => x.Name)
            .NotEmpty().WithMessage("Tên môn học (Name) không được để trống.")
            .MaximumLength(200).WithMessage("Tên môn học không được vượt quá 200 ký tự.");

        RuleFor(x => x.Credits)
            .InclusiveBetween(1, 10).WithMessage("Số tín chỉ (Credits) phải nằm trong khoảng từ 1 đến 10.");

        RuleFor(x => x.MaxMockExamsPerDay)
            .InclusiveBetween(1, 20).WithMessage("Hạn ngạch thi thử mỗi ngày (MaxMockExamsPerDay) phải từ 1 đến 20.");

        When(x => x.MaxLivePracticePerDay.HasValue, () =>
        {
            RuleFor(x => x.MaxLivePracticePerDay!.Value)
                .InclusiveBetween(0, 20)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Hạn ngạch luyện phỏng vấn Live mỗi ngày (MaxLivePracticePerDay) phải từ 0 đến 20.");
        });

        RuleFor(x => x.MockExamDurationMinutes)
            .GreaterThanOrEqualTo(1).WithMessage("Thời lượng thi thử (MockExamDurationMinutes) phải lớn hơn hoặc bằng 1 phút.");

        RuleFor(x => x.MockExamTotalQuestions)
            .InclusiveBetween(1, 100).WithMessage("Tổng số câu hỏi thi thử (MockExamTotalQuestions) phải từ 1 đến 100 câu.");
    }
}
