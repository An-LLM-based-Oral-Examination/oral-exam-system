using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Features.QuestionBank.DTOs;

namespace OralExamination.Application.Common.Interfaces;

public interface IAiQuestionGenerationService
{
    Task<List<GeneratedQuestionDraftDto>> GenerateQuestionsAsync(
        AiQuestionGenerationParams parameters,
        CancellationToken cancellationToken = default);
}

public sealed record AiQuestionGenerationParams(
    string CourseCode,
    string CourseName,
    List<string> SelectedCloCodes,
    List<string> Topics,
    int NumberOfQuestions,
    string UsageScope,
    List<string> TargetBloomLevels,
    int EasyCount,
    int MediumCount,
    int HardCount,
    List<AiQuestionCloContext> SelectedClos,
    AiQuestionGenerationGuidance? Guidance = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    string? CefrLevel = null,
    int? SubItemCount = null,
    string? SourcePassage = null,
    string? AudioObjectKey = null,
    string? VerifiedTranscript = null,
    string? ImageObjectKey = null,
    string? ImageMimeType = null,
    string? ImageBase64Data = null,
    IReadOnlyList<string>? BlueprintGuidelines = null,
    IReadOnlyList<string>? BlueprintScoringNotes = null,
    string? BlueprintSlotRules = null
);

public sealed record AiQuestionCloContext(string Code, string Description, string BloomLevel);
