using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands;

public sealed record SubmitExamAssignmentCommand(Guid AssignmentId, List<Guid>? ExamSetIds, Guid ActorId, string? ActorRole, bool ChangeAssignment = false) : IRequest<Result<object>>;

public sealed class SubmitExamAssignmentCommandHandler(IApplicationDbContext db) : IRequestHandler<SubmitExamAssignmentCommand, Result<object>>
{
    public async Task<Result<object>> Handle(SubmitExamAssignmentCommand command, CancellationToken ct)
    {
        var courseId = await db.ExamAuthoringAssignments.AsNoTracking()
            .Where(a => a.Id == command.AssignmentId)
            .Select(a => (Guid?)a.CourseId)
            .FirstOrDefaultAsync(ct);

        return courseId.HasValue
            ? await db.ExecuteCourseBlueprintLockAsync(courseId.Value, token => Submit(command, token), ct)
            : await Submit(command, ct);
    }

    private async Task<Result<object>> Submit(SubmitExamAssignmentCommand c, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, c.ActorId, c.ActorRole, UserRole.Lecturer, ct))
            return Fail(OfficialExamErrors.Forbidden);
        var assignment = await db.ExamAuthoringAssignments.AsNoTracking()
            .Include(a => a.Course)
                .ThenInclude(course => course.AcademicProgram)
            .Include(a => a.Session)
            .FirstOrDefaultAsync(a => a.Id == c.AssignmentId, ct);
        if (assignment is null || assignment.LecturerId != c.ActorId) return Fail(OfficialExamErrors.Forbidden);
        if (assignment.SessionId.HasValue
            && assignment.Session is not null
            && assignment.Session.ExamStructureId.HasValue
            && assignment.StructureId != assignment.Session.ExamStructureId.Value)
            return Fail("CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi.");
        if (assignment.Deadline <= DateTime.UtcNow ||
            (assignment.SessionId.HasValue && assignment.Session?.Status != "scheduled"))
            return Fail("VALIDATION: Yêu cầu đã đóng hoặc quá hạn.");
        var ids = c.ExamSetIds;
        if (ids is null || ids.Count == 0 || ids.Distinct().Count() != ids.Count)
            return Fail("VALIDATION: Chọn các bản nháp khác nhau để gửi duyệt.");
        var papers = await db.ExamSets
            .Include(p => p.ExamSetQuestions).ThenInclude(q => q.ExamQuestion).ThenInclude(q => q.Rubric).ThenInclude(r => r.Criteria)
            .Where(p => ids.Contains(p.Id))
            .ToListAsync(ct);
        if (papers.Count != ids.Count || papers.Any(p => p.CreatedBy != c.ActorId || !p.IsActive ||
            p.CourseId != assignment.CourseId || p.StructureId != assignment.StructureId ||
            (!c.ChangeAssignment && p.AssignmentId != assignment.Id)))
            return Fail("VALIDATION: Chỉ gửi bộ đề hợp lệ của bạn và khớp khung đề của yêu cầu.");

        if (papers.Any(p => p.Status is ExamSetStatus.Rejected or ExamSetStatus.NeedsRevision))
            return Fail("UNPROCESSABLE: EXAM_SET_REJECTED_REQUIRES_EDIT: Bộ đề đã bị trả về/từ chối. Vui lòng chỉnh sửa và lưu lại bản nháp trước khi gửi duyệt lại.");

        if (papers.Any(p => p.Status != ExamSetStatus.Draft))
            return Fail("VALIDATION: Chỉ gửi bộ đề hợp lệ của bạn và khớp khung đề của yêu cầu.");

        if (c.ChangeAssignment && await db.OfficialExamSessionSets.AnyAsync(s => ids.Contains(s.ExamSetId), ct))
            return Fail("VALIDATION: Bộ đề đã được bàn giao cho kỳ thi.");

        var submitted = await db.ExamSets.AsNoTracking().CountAsync(p => p.AssignmentId == assignment.Id && p.IsActive &&
            (p.Status == ExamSetStatus.SubmittedForReview || p.Status == ExamSetStatus.Official), ct);
        var remaining = Math.Max(0, assignment.SetCount - submitted);
        if (c.ChangeAssignment && papers.Count != remaining)
            return Fail($"VALIDATION: Yêu cầu còn thiếu {remaining} bộ đề. Hãy chọn đúng số bộ còn thiếu trước khi gửi duyệt.");

        foreach (var paper in papers)
        {
            if (c.ChangeAssignment) paper.AssignmentId = assignment.Id;
            if (!await ExamPaperRules.CanAuthor(db, paper, c.ActorId, c.ActorRole, ct)) return Fail(OfficialExamErrors.Forbidden);

            if (paper.ExamSetQuestions.Any(esq =>
                esq.ExamQuestion is not null
                && esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision
                && (esq.IsBankQuestion || esq.ExamQuestion.BankCurationStatus == BankCurationStatus.BankReady)))
            {
                return Fail($"CONFLICT: [{paper.SetCode}] Bộ đề chứa câu hỏi ngân hàng đang ở trạng thái NEEDS_REVISION, không thể gửi duyệt.");
            }

            foreach (var esq in paper.ExamSetQuestions)
            {
                if (esq.ExamQuestion is not null
                    && !esq.ExamQuestion.IsDeleted
                    && esq.ExamQuestion.IsPaperCopy
                    && !esq.ExamQuestion.IsActive
                    && esq.ExamQuestion.ApprovalStatus is ApprovalStatus.Draft or ApprovalStatus.NeedsRevision)
                {
                    esq.ExamQuestion.IsActive = true;
                }
            }

            var error = await ExamPaperRules.Validate(db, paper, ct);
            if (error is not null) return Fail(PrefixErrorWithSetCode(paper.SetCode, error));
        }

        // Phân công kho đầu kỳ (SessionId == null): chống trùng câu chéo trong cùng batch, đề khác của chính GV & đề OFFICIAL cùng cấu trúc
        if (!assignment.SessionId.HasValue)
        {
            var batchPaperIds = papers.Select(p => p.Id).ToHashSet();
            var seenInBatch = new Dictionary<Guid, string>();
            var allBatchSourceIds = new HashSet<Guid>();

            foreach (var paper in papers)
            {
                var paperSourceIds = paper.ExamSetQuestions
                    .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion?.OriginQuestionId ?? esq.ExamQuestionId)
                    .Distinct()
                    .ToList();

                foreach (var srcId in paperSourceIds)
                {
                    if (!seenInBatch.TryAdd(srcId, paper.SetCode))
                    {
                        var firstCode = seenInBatch[srcId];
                        return Fail($"UNPROCESSABLE: Các bộ đề gửi duyệt ({firstCode}, {paper.SetCode}) trong phân công bổ sung kho đầu kỳ không được dùng trùng câu hỏi nguồn.");
                    }

                    allBatchSourceIds.Add(srcId);
                }
            }

            if (allBatchSourceIds.Count > 0)
            {
                var allBatchList = allBatchSourceIds.ToList();
                var usedInApproved = await db.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                    esq.ExamSet.StructureId == assignment.StructureId
                    && !batchPaperIds.Contains(esq.ExamSetId)
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status == ExamSetStatus.Official
                    && allBatchList.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId),
                    ct);
                if (usedInApproved)
                {
                    return Fail("UNPROCESSABLE: Bộ đề chứa câu hỏi đã nằm trong bộ đề chính thức (OFFICIAL) cùng cấu trúc. Vui lòng thay thế trước khi nộp duyệt.");
                }

                var usedInOwnOtherSet = await db.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                    esq.ExamSet.StructureId == assignment.StructureId
                    && !batchPaperIds.Contains(esq.ExamSetId)
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status != ExamSetStatus.Rejected
                    && esq.ExamSet.CreatedBy == c.ActorId
                    && allBatchList.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId),
                    ct);
                if (usedInOwnOtherSet)
                {
                    return Fail("UNPROCESSABLE: Bộ đề chứa câu hỏi đã xuất hiện trong một bộ đề khác của bạn trên cùng cấu trúc.");
                }
            }
        }

        if (submitted + papers.Count < assignment.SetCount)
            return Fail($"VALIDATION: Cần ít nhất {assignment.SetCount} bộ đề hợp lệ theo phân công trước khi gửi duyệt.");
        var reuseError = await Common.ExamReuseRules.ValidateSubmission(db, papers, ct);
        if (reuseError is not null) return Fail(reuseError);

        var now = DateTime.UtcNow;
        var privateSourceIds = new HashSet<Guid>();
        foreach (var paper in papers)
        {
            paper.Status = ExamSetStatus.SubmittedForReview;
            paper.SubmittedAt = now;
            paper.ReviewNotes = null;
            foreach (var esq in paper.ExamSetQuestions)
            {
                if (esq.ExamQuestion is not null &&
                    (esq.ExamQuestion.ApprovalStatus == ApprovalStatus.Draft ||
                     esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision))
                {
                    esq.ExamQuestion.ApprovalStatus = ApprovalStatus.SubmittedForReview;
                    esq.ExamQuestion.SubmittedBy ??= c.ActorId;
                    esq.ExamQuestion.IsActive = true;
                }

                if (!esq.IsBankQuestion && esq.SourceQuestionId.HasValue)
                {
                    privateSourceIds.Add(esq.SourceQuestionId.Value);
                }
            }
            await ExamPaperRules.Record(db, paper, c.ActorId, "SUBMITTED_FOR_REVIEW", null, ct);
        }

        if (privateSourceIds.Count > 0)
        {
            var privateSourceList = privateSourceIds.ToList();
            var privateSources = await db.ExamQuestions
                .Where(q => privateSourceList.Contains(q.Id)
                    && q.CourseId == assignment.CourseId
                    && !q.IsPaperCopy
                    && !q.IsDeleted
                    && (q.ApprovalStatus == ApprovalStatus.Draft || q.ApprovalStatus == ApprovalStatus.NeedsRevision))
                .ToListAsync(ct);
            foreach (var src in privateSources)
            {
                src.ApprovalStatus = ApprovalStatus.SubmittedForReview;
                src.SubmittedBy ??= c.ActorId;
            }
        }

        var departmentHeadId = assignment.Course is not null
            ? AcademicCourseOwnership.EffectiveDepartmentHead(assignment.Course)
            : null;
        if (departmentHeadId.HasValue && departmentHeadId.Value != c.ActorId &&
            await db.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, ct))
        {
            var actorName = await db.Users.AsNoTracking()
                .Where(u => u.Id == c.ActorId)
                .Select(u => u.FullName)
                .FirstOrDefaultAsync(ct) ?? "Giảng viên";
            var courseCode = assignment.Course?.Code ?? string.Empty;

            foreach (var paper in papers)
            {
                db.Notifications.Add(WorkflowNotificationFactory.Create(
                    departmentHeadId.Value,
                    WorkflowNotificationTypes.ExamSetSubmitted,
                    $"Bộ đề {paper.SetCode} chờ duyệt ({courseCode})",
                    $"{actorName} đã gửi duyệt bộ đề {paper.SetCode} môn {courseCode}.",
                    "exam_set",
                    paper.Id,
                    new Dictionary<string, string?>
                    {
                        ["examSetId"] = paper.Id.ToString(),
                        ["sessionId"] = assignment.SessionId?.ToString(),
                        ["assignmentId"] = assignment.Id.ToString(),
                        ["courseCode"] = courseCode
                    }));
            }
        }

        await db.SaveChangesAsync(ct);
        return Result<object>.Success(new { SubmittedCount = papers.Count });
    }

    private static Result<object> Fail(string message) => Result<object>.Failure(message);

    private static string PrefixErrorWithSetCode(string setCode, string rawError)
    {
        var trimmed = rawError.Trim();
        var prefixEnd = 0;
        while (prefixEnd < trimmed.Length)
        {
            var colonIdx = trimmed.IndexOf(':', prefixEnd);
            if (colonIdx <= prefixEnd)
            {
                break;
            }

            var token = trimmed[prefixEnd..colonIdx].Trim();
            if (token.Length is < 2 or > 64
                || !char.IsAsciiLetterUpper(token[0])
                || !token.All(ch => char.IsAsciiLetterUpper(ch) || char.IsAsciiDigit(ch) || ch == '_'))
            {
                break;
            }

            prefixEnd = colonIdx + 1;
            while (prefixEnd < trimmed.Length && char.IsWhiteSpace(trimmed[prefixEnd]))
            {
                prefixEnd++;
            }
        }

        if (prefixEnd == 0)
        {
            return $"[{setCode}] {trimmed}";
        }

        var prefix = trimmed[..prefixEnd].TrimEnd();
        var detail = trimmed[prefixEnd..].TrimStart();
        return $"{prefix} [{setCode}] {detail}";
    }
}
