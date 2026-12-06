using FluentValidation;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;

public sealed class CreateOfficialExamSessionCommandValidator : AbstractValidator<CreateOfficialExamSessionCommand>
{
    public CreateOfficialExamSessionCommandValidator()
    {
        RuleFor(command => command.ActorUserId)
            .NotEmpty()
            .WithMessage("Không xác định được người tạo kỳ thi.");

        RuleFor(command => command.CourseId)
            .NotEmpty()
            .WithMessage("Môn học không được để trống.");

        When(command => command.ExamStructureId.HasValue && command.ExamStructureId.Value != Guid.Empty, () =>
        {
            RuleFor(command => command.ExamStructureId!.Value)
                .NotEmpty()
                .WithMessage("Cấu trúc đề không hợp lệ.");
        });

        RuleFor(command => command.Title)
            .NotEmpty()
            .WithMessage("Tên kỳ thi không được để trống.")
            .MaximumLength(255)
            .WithMessage("Tên kỳ thi không được dài quá 255 ký tự.");

        RuleFor(command => command.ExamDate)
            .Must(date => date != default)
            .WithMessage("Ngày thi không được để trống.");

        RuleFor(command => command.MaxFollowUpQuestions)
            .InclusiveBetween(OfficialExamRules.MinFollowUpQuestions, OfficialExamRules.MaxFollowUpQuestions)
            .WithMessage("Số câu hỏi phụ phải từ 1 đến 5.");

        When(command => !string.IsNullOrWhiteSpace(command.ExamInputMode), () =>
        {
            RuleFor(command => command.ExamInputMode)
                .Must(mode => ExamInputMode.All.Contains(mode!.Trim()))
                .WithMessage("Phương thức làm bài chỉ được là VoiceOnly hoặc VoiceWithTranscriptEdit.");
        });

        When(command => command.TranscriptBufferSeconds != 0, () =>
        {
            RuleFor(command => command.TranscriptBufferSeconds)
                .InclusiveBetween(OfficialExamRules.MinTranscriptBufferSeconds, OfficialExamRules.MaxTranscriptBufferSeconds)
                .WithMessage("Thời gian đệm phải từ 10 đến 300 giây.");
        });

        When(command => !string.IsNullOrWhiteSpace(command.ExamAttemptType), () =>
        {
            RuleFor(command => command.ExamAttemptType)
                .Must(type => OfficialExamAttemptType.IsValid(type!.Trim().ToUpperInvariant()))
                .WithMessage("Loại đợt thi (examAttemptType) chỉ chấp nhận FE hoặc RE.");
        });
    }
}
