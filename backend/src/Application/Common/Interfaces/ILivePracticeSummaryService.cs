using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Common.Interfaces;

public sealed record LivePracticeSummaryTurn(
    string Role,
    string Text);

public sealed record LivePracticeSummaryRequest(
    string CourseCode,
    string CourseName,
    string? CourseDescription,
    IReadOnlyList<string> ActiveClos,
    IReadOnlyList<LivePracticeSummaryTurn> Turns,
    bool IsEnglishCourse,
    int DurationSeconds);

/// <summary>
/// Dịch vụ tạo bản tổng kết học tập 4 ý (không chấm điểm) cho phiên Trợ giảng AI Live.
/// </summary>
public interface ILivePracticeSummaryService
{
    Task<string> GenerateStudySummaryAsync(
        LivePracticeSummaryRequest request,
        CancellationToken cancellationToken = default);
}
