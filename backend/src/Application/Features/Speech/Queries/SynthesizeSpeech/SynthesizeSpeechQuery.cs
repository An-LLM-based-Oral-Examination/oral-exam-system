using FluentValidation;
using MediatR;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Speech;
using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Features.Speech.Queries.SynthesizeSpeech;

public sealed record SynthesizeSpeechQuery(
    string Text,
    string? VoiceName = null,
    double SpeakingRate = 1.0,
    string? StylePrompt = null,
    bool PreferExpressive = false
) : IRequest<Result<SpeechSynthesisResult>>;

public sealed class SynthesizeSpeechQueryValidator : AbstractValidator<SynthesizeSpeechQuery>
{
    public SynthesizeSpeechQueryValidator()
    {
        RuleFor(x => x.Text)
            .NotEmpty().WithMessage("Nội dung văn bản cần đọc không được để trống.")
            .MaximumLength(4000).WithMessage("Nội dung văn bản cần đọc không được vượt quá 4000 ký tự.");

        RuleFor(x => x.SpeakingRate)
            .InclusiveBetween(0.5, 2.0)
            .WithMessage("Tốc độ đọc phải nằm trong khoảng từ 0.5x đến 2.0x.");

        RuleFor(x => x.StylePrompt)
            .MaximumLength(200)
            .When(x => x.StylePrompt is not null)
            .WithMessage("Chỉ dẫn sắc thái giọng đọc (stylePrompt) không được vượt quá 200 ký tự.");
    }
}

public sealed class SynthesizeSpeechQueryHandler(ITextToSpeechService textToSpeechService)
    : IRequestHandler<SynthesizeSpeechQuery, Result<SpeechSynthesisResult>>
{
    public async Task<Result<SpeechSynthesisResult>> Handle(
        SynthesizeSpeechQuery request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Text))
        {
            return Result<SpeechSynthesisResult>.Failure("Nội dung văn bản cần đọc không được để trống.");
        }

        var clampedRate = Math.Clamp(request.SpeakingRate, 0.75, 1.35);

        try
        {
            var synthesisResult = !string.IsNullOrWhiteSpace(request.StylePrompt) || request.PreferExpressive
                ? await textToSpeechService.SynthesizeSpeechAsync(
                    request.Text.Trim(),
                    request.VoiceName,
                    clampedRate,
                    request.StylePrompt,
                    request.PreferExpressive,
                    cancellationToken)
                : await textToSpeechService.SynthesizeSpeechAsync(
                    request.Text.Trim(),
                    request.VoiceName,
                    clampedRate,
                    cancellationToken);

            return Result<SpeechSynthesisResult>.Success(synthesisResult);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            var prefix = SpeechUpstreamErrorClassifier.ClassifyPrefix(ex, cancellationToken);
            var message = $"Không thể tổng hợp giọng đọc AI: {ex.Message}";
            return Result<SpeechSynthesisResult>.Failure(prefix is null ? message : $"{prefix} {message}");
        }
    }
}
