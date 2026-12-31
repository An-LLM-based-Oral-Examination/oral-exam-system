using System;
using System.Collections.Generic;
using OralExamination.Application.Features.Practice.DTOs;

namespace OralExamination.Application.Features.Practice.Commands.NextQuestion;

public sealed class NextQuestionResponse
{
    public bool HasMoreQuestions { get; set; }
    public string? Message { get; set; }
    public NextQuestionDto? Question { get; set; }
}

public sealed class NextQuestionDto
{
    public Guid Id { get; set; }
    public string Content { get; set; } = null!;
    public string Difficulty { get; set; } = null!;
    public int QuestionOrder { get; set; }
    public List<string> RubricCriteria { get; set; } = new();
    public string? ImageUrl { get; set; }
    public string? ImageDescription { get; set; }
    public Guid? QuestionTypeId { get; set; }
    public string? QuestionTypeCode { get; set; }
    public string? QuestionTypeName { get; set; }
    public string? ArchetypeCode { get; set; }
    public string? AudioPreviewUrl { get; set; }
    public string? AuthoringConfigJson { get; set; }
    public List<PracticeStudentQuestionItemDto> Items { get; set; } = new();
}
