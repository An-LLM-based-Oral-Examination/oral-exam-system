using FluentValidation;

namespace OralExamination.Application.Features.AcademicHierarchy.Commands.AssignDepartmentHead;

public class AssignDepartmentHeadCommandValidator : AbstractValidator<AssignDepartmentHeadCommand>
{
    public AssignDepartmentHeadCommandValidator()
    {
        RuleFor(x => x.CourseId)
            .NotEmpty().WithMessage("Thông tin môn học không được để trống.");

        RuleFor(x => x.DepartmentHeadUserId)
            .NotEmpty().WithMessage("Vui lòng chọn Trưởng bộ môn.");
    }
}
