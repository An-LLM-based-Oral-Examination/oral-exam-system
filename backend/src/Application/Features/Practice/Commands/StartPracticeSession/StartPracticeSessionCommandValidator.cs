using FluentValidation;
using OralExamination.Application.Common.Interfaces;
using System;
using System.Collections.Generic;
using System.Linq;

namespace OralExamination.Application.Features.Practice.Commands.StartPracticeSession;

public sealed class StartPracticeSessionCommandValidator : AbstractValidator<StartPracticeSessionCommand>
{
    private static readonly string[] AllowedDifficulties = ["easy", "medium", "hard", "progressive"];
    private static readonly string[] AllowedSingleDifficulties = ["easy", "medium", "hard"];
    private readonly IApplicationDbContext? _context;
    private (int Min, int Max)? _cachedMixedBounds;

    public StartPracticeSessionCommandValidator(IApplicationDbContext? context = null)
    {
        _context = context;

        RuleFor(v => v.StudentId)
            .NotEmpty().WithMessage("StudentId không được để trống.");

        RuleFor(v => v.CourseId)
            .NotEmpty().WithMessage("CourseId không được để trống.");

        RuleFor(v => v.Difficulty)
            .NotEmpty().WithMessage("Độ khó không được để trống.")
            .When(v => (v.Difficulties == null || !v.Difficulties.Any()) && (v.QuestionTypeIds == null || !v.QuestionTypeIds.Any()));

        RuleFor(v => v.Difficulty)
            .Must(d => !string.IsNullOrWhiteSpace(d) && AllowedDifficulties.Contains(d.Trim().ToLowerInvariant()))
            .WithMessage("Độ khó không hợp lệ. Chỉ chấp nhận các giá trị: easy, medium, hard, progressive.")
            .When(v => !string.IsNullOrWhiteSpace(v.Difficulty) && (v.Difficulties == null || !v.Difficulties.Any()));

        When(v => v.QuestionTypeIds != null && v.QuestionTypeIds.Any(), () =>
        {
            RuleForEach(v => v.QuestionTypeIds)
                .NotEqual(Guid.Empty)
                .WithMessage("VALIDATION: INVALID_QUESTION_TYPE: QuestionTypeId không được là Guid.Empty.");
        });

        When(v => v.Difficulties != null && v.Difficulties.Any(), () =>
        {
            RuleForEach(v => v.Difficulties)
                .Must(d => !string.IsNullOrWhiteSpace(d) && AllowedSingleDifficulties.Contains(d.Trim().ToLowerInvariant()))
                .WithMessage("Độ khó không hợp lệ. Chỉ chấp nhận các giá trị: easy, medium, hard.");
        });

        When(v => v.QuestionCount.HasValue, () =>
        {
            RuleFor(v => v.QuestionCount)
                .GreaterThan(0)
                .WithMessage("Số lượng câu hỏi luyện tập phải lớn hơn 0.");
        });

        When(v => v.IsFullSession, () =>
        {
            RuleFor(v => v.QuestionCount)
                .NotNull().WithMessage(_ => GetMixedRangeMessage())
                .Must(IsWithinMixedQuestionRange)
                .WithMessage(_ => GetMixedRangeMessage());
        });

        When(v => string.Equals(v.Difficulty?.Trim(), "progressive", StringComparison.OrdinalIgnoreCase), () =>
        {
            RuleFor(v => v.PracticeMode)
                .Must(mode => !string.Equals(mode?.Trim(), "per_question", StringComparison.OrdinalIgnoreCase))
                .WithMessage("VALIDATION: Chế độ luyện tập từng câu (per_question) không hỗ trợ độ khó tăng dần (progressive). Vui lòng chọn chế độ toàn phiên (full_session).");

            RuleFor(v => v.QuestionCount)
                .Must(count => !count.HasValue || IsWithinMixedQuestionRange(count))
                .WithMessage(_ => GetMixedRangeMessage());
        });
    }

    private (int Min, int Max) ResolveMixedQuestionBounds()
    {
        if (_cachedMixedBounds.HasValue)
        {
            return _cachedMixedBounds.Value;
        }

        int minAllowed = 3;
        int maxAllowed = 10;

        if (_context != null)
        {
            try
            {
                var configs = _context.SystemConfigs
                    .Where(c => c.Key == "MinMixedPracticeQuestions" || c.Key == "MaxMixedPracticeQuestions")
                    .Select(c => new { c.Key, c.Value })
                    .ToList();

                var minVal = configs.FirstOrDefault(c => c.Key == "MinMixedPracticeQuestions")?.Value;
                if (int.TryParse(minVal, out var parsedMin))
                {
                    minAllowed = Math.Clamp(parsedMin, 3, 50);
                }

                var maxVal = configs.FirstOrDefault(c => c.Key == "MaxMixedPracticeQuestions")?.Value;
                maxAllowed = int.TryParse(maxVal, out var parsedMax)
                    ? Math.Clamp(parsedMax, minAllowed, 50)
                    : Math.Clamp(10, minAllowed, 50);
            }
            catch
            {
                // Fallback an toàn về khoảng mặc định [3, 10]
            }
        }

        _cachedMixedBounds = (minAllowed, maxAllowed);
        return _cachedMixedBounds.Value;
    }

    private bool IsWithinMixedQuestionRange(int? count)
    {
        if (!count.HasValue)
        {
            return false;
        }

        var (min, max) = ResolveMixedQuestionBounds();
        return count.Value >= min && count.Value <= max;
    }

    private string GetMixedRangeMessage()
    {
        var (min, max) = ResolveMixedQuestionBounds();
        return $"Số lượng câu hỏi cho chế độ Dễ đến Khó phải từ {min} đến {max} câu.";
    }
}
