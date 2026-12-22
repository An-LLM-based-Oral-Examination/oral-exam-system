using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries;

public sealed record DepartmentActivity(Guid Id, string Kind, string Code, Guid CourseId,
    string Subject, DateTime At, int Count);

public sealed record GetDepartmentActivity(Guid ActorId) : IRequest<List<DepartmentActivity>>;

public sealed class GetDepartmentActivityHandler(IApplicationDbContext db)
    : IRequestHandler<GetDepartmentActivity, List<DepartmentActivity>>
{
    public async Task<List<DepartmentActivity>> Handle(GetDepartmentActivity request, CancellationToken ct)
    {
        const int limit = 15;
        if (!await db.Users.AnyAsync(u => u.Id == request.ActorId && u.IsActive &&
            u.Role == UserRole.DepartmentHead, ct)) return [];

        var courses = db.Courses.Where(c => c.IsActive &&
            (c.AcademicProgram != null && c.AcademicProgram.DepartmentHeadUserId != null &&
             c.AcademicProgram.DepartmentHeadUserId != Guid.Empty
                ? c.AcademicProgram.DepartmentHeadUserId : c.DepartmentHeadUserId) == request.ActorId)
            .Select(c => c.Id);

        var reviews = await db.QuestionReviewRequestItems
            .Where(i => courses.Contains(i.Request.CourseId) && i.ReviewedAt.HasValue &&
                (i.Decision == ApprovalStatus.Approved || i.Decision == ApprovalStatus.NeedsRevision ||
                 i.Decision == ApprovalStatus.Rejected))
            .GroupBy(i => new { i.RequestId, i.Decision, i.Request.CourseId, i.Request.Course.Code,
                i.Request.Lecturer.FullName, i.ReviewedAt })
            .OrderByDescending(g => g.Key.ReviewedAt).ThenBy(g => g.Key.RequestId).ThenBy(g => g.Key.Decision)
            .Take(limit)
            .Select(g => new DepartmentActivity(g.Key.RequestId, g.Key.Decision, g.Key.Code,
                g.Key.CourseId, g.Key.FullName, g.Key.ReviewedAt!.Value, g.Count())).ToListAsync(ct);

        var papers = await db.ExamSets
            .Where(p => courses.Contains(p.CourseId) && p.IsActive && !p.IsSampleSet &&
                (p.Assignment == null || p.Assignment.SessionId == null) && p.ApprovedAt.HasValue &&
                (p.Status == ExamSetStatus.Official || p.Status == ExamSetStatus.HandedOver))
            .OrderByDescending(p => p.ApprovedAt).ThenBy(p => p.Id).Take(limit)
            .Select(p => new DepartmentActivity(p.Id, "BANK", p.Course.Code, p.CourseId,
                p.SetCode, p.ApprovedAt!.Value, 1)).ToListAsync(ct);

        var sessions = await db.OfficialExamSessions
            .Where(s => courses.Contains(s.CourseId) && s.HandedOverAt.HasValue &&
                s.SessionSets.Any(x => x.RevokedAt == null))
            .OrderByDescending(s => s.HandedOverAt).ThenBy(s => s.Id).Take(limit)
            .Select(s => new DepartmentActivity(s.Id, "HANDOVER", s.Course.Code, s.CourseId,
                s.Title, s.HandedOverAt!.Value, s.SessionSets.Count(x => x.RevokedAt == null))).ToListAsync(ct);

        return reviews.Concat(papers).Concat(sessions).OrderByDescending(a => a.At).Take(limit).ToList();
    }
}
