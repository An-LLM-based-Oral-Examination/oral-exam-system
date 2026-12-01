using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;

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
/// Nguồn sự thật duy nhất phân tách Cấu trúc Thi thử (Mock Exam) và Cấu trúc Đợt thi chính thức (Official Exam).
/// Một ExamStructure là cấu trúc Thi thử khi và chỉ khi KHÔNG gắn bất kỳ thực thể Official nào
/// (ExamStructureClos, OfficialExamSessions, ExamAuthoringAssignments, ExamSets).
/// </summary>
public static class ExamStructureClassification
{
    public static IQueryable<ExamStructure> WhereMockOnly(
        this IQueryable<ExamStructure> query,
        IApplicationDbContext context) =>
        query.Where(s =>
            !context.ExamStructureClos.Any(c => c.StructureId == s.Id)
            && !context.OfficialExamSessions.Any(o => o.ExamStructureId == s.Id)
            && !context.ExamAuthoringAssignments.Any(a => a.StructureId == s.Id)
            && !context.ExamSets.Any(e => e.StructureId == s.Id));

    public static IQueryable<ExamStructure> WhereOfficialOnly(
        this IQueryable<ExamStructure> query,
        IApplicationDbContext context) =>
        query.Where(s =>
            context.ExamStructureClos.Any(c => c.StructureId == s.Id)
            || context.OfficialExamSessions.Any(o => o.ExamStructureId == s.Id)
            || context.ExamAuthoringAssignments.Any(a => a.StructureId == s.Id)
            || context.ExamSets.Any(e => e.StructureId == s.Id));

    public static Task<bool> IsOfficialStructureAsync(
        IApplicationDbContext context,
        Guid structureId,
        CancellationToken cancellationToken = default) =>
        context.ExamStructures
            .AsNoTracking()
            .Where(s => s.Id == structureId)
            .WhereOfficialOnly(context)
            .AnyAsync(cancellationToken);
}
