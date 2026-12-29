using System;

namespace OralExamination.Application.Features.Practice.DTOs;

/// <summary>
/// DTO câu hỏi con hiển thị cho sinh viên trong MF-01 / MF-02 / MF-05.
/// TUYỆT ĐỐI KHÔNG chứa ExpectedAnswer hay ScoringNotes.
/// </summary>
public sealed record PracticeStudentQuestionItemDto(
    Guid Id,
    int OrderIndex,
    string PromptText,
    decimal InternalWeight
);
