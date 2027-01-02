using System;
using System.Linq;
using FluentValidation;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Validation;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;

/// <summary>
/// Validator cho lệnh cập nhật cấu hình môn học:
/// - CourseId không rỗng.
/// - TranscriptBufferSeconds thuộc đoạn [10, 300].
/// - MaxFollowUpQuestions thuộc đoạn [1, 2].
/// - ExamInputMode hợp lệ (null hoặc nằm trong ExamInputMode.All).
/// </summary>
public sealed class UpdateCourseConfigurationCommandValidator : AbstractValidator<UpdateCourseConfigurationCommand>
{
    public UpdateCourseConfigurationCommandValidator()
    {
        RuleFor(v => v.CourseId)
            .NotEmpty()
            .WithMessage("Mã môn học không được để trống.");

        RuleFor(v => v.TranscriptBufferSeconds)
            .Must((cmd, seconds) => (IsAdminQuotaUpdate(cmd) && seconds == 0) || (seconds >= 10 && seconds <= 300))
            .WithMessage("Thời gian đệm chỉnh sửa câu trả lời phải nằm trong khoảng từ 10 đến 300 giây.");

        RuleFor(v => v.MaxFollowUpQuestions)
            .Must((cmd, count) => (IsAdminQuotaUpdate(cmd) && count == 0) || (count >= 1 && count <= 5))
            .WithMessage("Số lượng câu hỏi phụ tối đa phải nằm trong khoảng từ 1 đến 5 câu.");

        RuleFor(v => v.ExamInputMode)
            .Must((cmd, mode) =>
                (IsAdminQuotaUpdate(cmd) && string.IsNullOrWhiteSpace(mode)) ||
                mode == null ||
                ExamInputMode.All.Contains(mode))
            .WithMessage("Phương thức làm bài thi không hợp lệ. Chỉ chấp nhận: Chỉ thu âm giọng nói hoặc Thu âm kèm chỉnh sửa bản ghi.");

        When(v => v.MaxMockExamsPerDay.HasValue, () =>
        {
            RuleFor(v => v.MaxMockExamsPerDay!.Value)
                .InclusiveBetween(1, 20)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Hạn ngạch thi thử mỗi ngày phải nằm trong khoảng từ 1 đến 20 lượt.");
        });

        When(v => v.MaxLivePracticePerDay.HasValue, () =>
        {
            RuleFor(v => v.MaxLivePracticePerDay!.Value)
                .InclusiveBetween(0, 20)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage("Hạn ngạch luyện phỏng vấn trực tiếp mỗi ngày phải nằm trong khoảng từ 0 đến 20 lượt.");
        });

        RuleFor(v => v)
            .Must(v => !(v.MaxLivePracticePerDay.HasValue && v.ClearMaxLivePracticePerDay))
            .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
            .WithMessage("Không thể vừa đặt hạn ngạch luyện phỏng vấn trực tiếp vừa yêu cầu xóa giới hạn này.");

        When(v => v.MockExamDurationMinutes.HasValue, () =>
        {
            RuleFor(v => v.MockExamDurationMinutes)
                .InclusiveBetween(ExamStructureBounds.MockMinDurationMinutes, ExamStructureBounds.MockMaxDurationMinutes)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage($"Thời lượng thi thử phải từ {ExamStructureBounds.MockMinDurationMinutes} đến {ExamStructureBounds.MockMaxDurationMinutes} phút.");
        });

        When(v => v.MockExamTotalQuestions.HasValue, () =>
        {
            RuleFor(v => v.MockExamTotalQuestions)
                .InclusiveBetween(ExamStructureBounds.MockMinTotalQuestions, ExamStructureBounds.MockMaxTotalQuestions)
                .WithErrorCode(ValidationErrorCodes.UnprocessableEntity)
                .WithMessage($"Tổng số câu hỏi thi thử phải từ {ExamStructureBounds.MockMinTotalQuestions} đến {ExamStructureBounds.MockMaxTotalQuestions} câu.");
        });
    }

    private static bool IsAdminQuotaUpdate(UpdateCourseConfigurationCommand command)
    {
        var (actorRole, _) = AcademicCourseOwnership.ParseActor(command.ActorRole);
        return string.Equals(actorRole, UserRole.Admin, StringComparison.OrdinalIgnoreCase) &&
            (command.MaxMockExamsPerDay.HasValue || command.MaxLivePracticePerDay.HasValue || command.ClearMaxLivePracticePerDay);
    }
}
