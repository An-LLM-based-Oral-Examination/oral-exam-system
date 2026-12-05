using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

/// <summary>
/// Hằng số biên kiểm tra dữ liệu dùng chung cho Cấu trúc Thi thử (MF-02) và Đợt thi chính thức (MF-04).
/// </summary>
public static class ExamStructureBounds
{
    public const int MaxNameLength = 200;
    public const int MinRequiredSetCount = 1;
    public const int MaxRequiredSetCount = 20;

    public const int MockMinTotalQuestions = 1;
    public const int MockMaxTotalQuestions = 100;
    public const int MockMinDurationMinutes = 1;
    public const int MockMaxDurationMinutes = 180;

    public const int OfficialMinTotalQuestions = 1;
    public const int OfficialMaxTotalQuestions = 20;
    public const int OfficialMinDurationMinutes = 5;
    public const int OfficialMaxDurationMinutes = 180;
}

/// <summary>
/// Nguồn sự thật duy nhất phân tách Cấu trúc Thi thử (MOCK) và Khung Đề Thi Thật (OFFICIAL)
/// trực tiếp qua cột StructureKind (Q9 isolation — 0% subquery).
/// </summary>
public static class ExamStructureClassification
{
    public static IQueryable<ExamStructure> WhereMockOnly(
        this IQueryable<ExamStructure> query,
        IApplicationDbContext context) =>
        query.Where(s => s.StructureKind == ExamStructureKind.Mock);

    public static IQueryable<ExamStructure> WhereOfficialOnly(
        this IQueryable<ExamStructure> query,
        IApplicationDbContext context) =>
        query.Where(s => s.StructureKind == ExamStructureKind.Official);

    public static Task<bool> IsOfficialStructureAsync(
        IApplicationDbContext context,
        Guid structureId,
        CancellationToken cancellationToken = default) =>
        context.ExamStructures
            .AsNoTracking()
            .AnyAsync(s => s.Id == structureId && s.StructureKind == ExamStructureKind.Official, cancellationToken);
}
