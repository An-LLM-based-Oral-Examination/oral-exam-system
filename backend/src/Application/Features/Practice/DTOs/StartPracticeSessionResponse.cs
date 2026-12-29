using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.Practice.DTOs;

public record StartPracticeSessionResponse(
    Guid SessionId,
    int TranscriptBufferSeconds,
    List<PracticeQuestionDto> Questions,
    string ExamInputMode = "VoiceWithTranscriptEdit"
);

public record PracticeQuestionDto(
    Guid QuestionId,
    string Content,
    List<string> RubricCriteria,
    string? ImageUrl = null,
    string? ImageDescription = null,
    Guid? QuestionTypeId = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    string? AudioPreviewUrl = null,
    string? AuthoringConfigJson = null,
    List<PracticeStudentQuestionItemDto>? Items = null
);
