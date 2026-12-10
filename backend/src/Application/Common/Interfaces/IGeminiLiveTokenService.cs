using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Common.Interfaces;

/// <summary>
/// Đầu vào tạo Ephemeral Token cho phiên phỏng vấn thời gian thực (Gemini 3.8 Live).
/// Thiết kế cố ý KHÔNG có trường SampleAnswer để đảm bảo 0% rò rỉ đáp án mẫu vào SystemInstruction.
/// </summary>
public sealed record GeminiLiveTokenRequest(
    string CourseCode,
    string CourseName,
    IReadOnlyList<string> ActiveClos,
    string QuestionTitle,
    string QuestionContent,
    IReadOnlyList<string> RubricCriterionNames,
    string Persona,
    bool IsEnglishCourse,
    int MaxDurationSeconds,
    int MaxOffTopicStrikes);

public sealed record GeminiLiveTokenResult(
    string EphemeralToken,
    string Model,
    DateTime ExpiresAtUtc,
    DateTime NewSessionExpiresAtUtc);

/// <summary>
/// Dịch vụ phát hành Ephemeral Token khóa cứng cấu hình cho Gemini 3.8 Live (MF-01).
/// </summary>
public interface IGeminiLiveTokenService
{
    Task<Result<GeminiLiveTokenResult>> CreateEphemeralTokenAsync(
        GeminiLiveTokenRequest request,
        CancellationToken cancellationToken = default);
}
