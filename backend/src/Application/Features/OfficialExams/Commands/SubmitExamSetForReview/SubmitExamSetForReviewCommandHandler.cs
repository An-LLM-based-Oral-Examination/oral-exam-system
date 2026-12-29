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
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;

public sealed class SubmitExamSetForReviewCommandHandler(IApplicationDbContext context)
    : IRequestHandler<SubmitExamSetForReviewCommand, Result>
{
    private static readonly string[] AllowedRoles =
    [
        UserRole.Lecturer,
        UserRole.DepartmentHead
    ];

    public async Task<Result> Handle(SubmitExamSetForReviewCommand request, CancellationToken cancellationToken)
    {
        var courseId = await context.ExamSets.AsNoTracking()
            .Where(es => es.Id == request.ExamSetId)
            .Select(es => (Guid?)es.CourseId)
            .FirstOrDefaultAsync(cancellationToken);

        return courseId.HasValue
            ? await context.ExecuteCourseBlueprintLockAsync(courseId.Value, ct => Submit(request, ct), cancellationToken)
            : await Submit(request, cancellationToken);
    }

    private async Task<Result> Submit(SubmitExamSetForReviewCommand request, CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ActorUserId, cancellationToken);
        if (actor is null ||
            !actor.IsActive ||
            !AllowedRoles.Contains(actor.Role, StringComparer.OrdinalIgnoreCase) ||
            !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var examSet = await context.ExamSets
            .Include(es => es.Course).ThenInclude(c => c.AcademicProgram)
            .Include(es => es.Assignment).ThenInclude(a => a!.Session)
            .Include(es => es.ExamSetQuestions)
                .ThenInclude(esq => esq.ExamQuestion).ThenInclude(q => q.Rubric).ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(es => es.Id == request.ExamSetId, cancellationToken);

        if (examSet is null)
        {
            return Result.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        if (examSet.Course is null || !examSet.Course.IsActive)
            return Result.Failure(OfficialExamErrors.CourseNotFound);

        var canSubmitExamSet = actor.Role switch
        {
            UserRole.DepartmentHead => AcademicCourseOwnership.IsOwnedBy(examSet.Course, actor.Id),
            UserRole.Lecturer => examSet.CreatedBy == actor.Id
                && await OfficialExamAuthorization.CanLecturerAccessCourseAsync(
                    context, examSet.CourseId, actor.Id, cancellationToken),
            _ => false
        };
        if (!canSubmitExamSet)
            return Result.Failure(OfficialExamErrors.Forbidden);

        if (!examSet.IsActive)
            return Result.Failure("CONFLICT: Bộ đề đã bị xóa mềm, không thể gửi duyệt.");

        if (request.ChangeAssignment)
        {
            if (examSet.Status == ExamSetStatus.Rejected)
                return Result.Failure("UNPROCESSABLE: EXAM_SET_REJECTED: Bộ đề đã bị từ chối. Hãy chọn bộ đề khác.");
            if (examSet.Status == ExamSetStatus.NeedsRevision)
                return Result.Failure(
                    "UNPROCESSABLE: EXAM_SET_NEEDS_REVISION: Bộ đề cần chỉnh sửa. Vui lòng chỉnh sửa và lưu lại bản nháp trước khi gửi duyệt lại.");

            if (actor.Role != UserRole.Lecturer ||
                examSet.Status != ExamSetStatus.Draft ||
                await context.OfficialExamSessionSets.AnyAsync(s => s.ExamSetId == examSet.Id, cancellationToken))
                return Result.Failure(OfficialExamErrors.Forbidden);

            var target = request.AssignmentId.HasValue
                ? await context.ExamAuthoringAssignments.Include(a => a.Session)
                    .FirstOrDefaultAsync(a => a.Id == request.AssignmentId &&
                        a.CourseId == examSet.CourseId && a.StructureId == examSet.StructureId &&
                        a.LecturerId == actor.Id, cancellationToken)
                : null;
            if (request.AssignmentId.HasValue &&
                (target is null || target.Deadline <= DateTime.UtcNow ||
                    (target.SessionId.HasValue && target.Session?.Status != "scheduled")))
                return Result.Failure("VALIDATION: Yêu cầu không phù hợp hoặc đã đóng.");

            examSet.Assignment = target;
            examSet.AssignmentId = target?.Id;
        }

        if (actor.Role == UserRole.Lecturer && !await ExamPaperRules.CanAuthor(context, examSet, request.ActorUserId, request.ActorRole, cancellationToken))
            return Result.Failure(OfficialExamErrors.Forbidden);

        if (examSet.AssignmentId.HasValue
            && examSet.Assignment is not null
            && examSet.Assignment.SessionId.HasValue
            && examSet.Assignment.Session is not null
            && examSet.Assignment.Session.ExamStructureId.HasValue
            && (examSet.Assignment.StructureId != examSet.Assignment.Session.ExamStructureId.Value
                || examSet.StructureId != examSet.Assignment.Session.ExamStructureId.Value))
        {
            return Result.Failure(
                "CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi.");
        }

        if (examSet.AssignmentId.HasValue
            && examSet.Assignment is not null
            && (examSet.Assignment.Deadline <= DateTime.UtcNow
                || (examSet.Assignment.SessionId.HasValue && examSet.Assignment.Session?.Status != "scheduled")))
        {
            return Result.Failure("VALIDATION: Phân công soạn đề đã quá hạn nộp hoặc kỳ thi đã đóng.");
        }

        if (examSet.Status == ExamSetStatus.Rejected)
            return Result.Failure("UNPROCESSABLE: EXAM_SET_REJECTED: Bộ đề đã bị từ chối. Hãy chọn bộ đề khác.");
        if (examSet.Status == ExamSetStatus.NeedsRevision)
        {
            return Result.Failure(
                "UNPROCESSABLE: EXAM_SET_NEEDS_REVISION: Bộ đề cần chỉnh sửa. Vui lòng chỉnh sửa và lưu lại bản nháp trước khi gửi duyệt lại.");
        }

        if (examSet.Status != ExamSetStatus.Draft)
        {
            return Result.Failure(OfficialExamErrors.ExamSetStatusInvalid);
        }

        if (examSet.AssignmentId.HasValue)
        {
            if (examSet.Assignment is null) return Result.Failure(OfficialExamErrors.Forbidden);
            var countError = await ExamPaperRules.ValidateSubmissionCountAsync(
                context, examSet.Assignment, 1, cancellationToken);
            if (countError is not null) return Result.Failure(countError);
        }

        if (examSet.ExamSetQuestions.Any(esq =>
            esq.ExamQuestion is not null
            && esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision
            && (esq.IsBankQuestion
                || (!esq.ExamQuestion.IsPaperCopy && esq.ExamQuestion.BankCurationStatus == BankCurationStatus.BankReady))))
        {
            return Result.Failure("CONFLICT: Bộ đề chứa câu hỏi ngân hàng đang ở trạng thái NEEDS_REVISION, không thể gửi duyệt.");
        }

        foreach (var esq in examSet.ExamSetQuestions)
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

        var validation = await ExamPaperRules.Validate(context, examSet, cancellationToken);
        if (validation is not null) return Result.Failure(validation);

        // Chế độ soạn MF-03 độc lập hoặc phân công bổ sung kho đầu kỳ (SessionId == null): khóa bypass sau duyệt & loại trừ nội bộ GV
        var isBankAuthoringMode = !examSet.AssignmentId.HasValue || examSet.Assignment?.SessionId == null;
        if (isBankAuthoringMode)
        {
            var itemSourceIds = examSet.ExamSetQuestions
                .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion?.OriginQuestionId ?? esq.ExamQuestionId)
                .Distinct()
                .ToList();

            if (itemSourceIds.Count > 0)
            {
                var usedInApproved = await context.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                    esq.ExamSet.StructureId == examSet.StructureId
                    && esq.ExamSetId != examSet.Id
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status == ExamSetStatus.Official
                    && itemSourceIds.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId),
                    cancellationToken);
                if (usedInApproved)
                {
                    return Result.Failure("UNPROCESSABLE: Bộ đề chứa câu hỏi đã nằm trong bộ đề chính thức (OFFICIAL) cùng cấu trúc. Vui lòng thay thế trước khi nộp duyệt.");
                }

                var ownerId = examSet.CreatedBy ?? actor.Id;
                var usedInOwnOtherSet = await context.ExamSetQuestions.AsNoTracking().AnyAsync(esq =>
                    esq.ExamSet.StructureId == examSet.StructureId
                    && esq.ExamSetId != examSet.Id
                    && esq.ExamSet.IsActive
                    && esq.ExamSet.Status != ExamSetStatus.Rejected
                    && esq.ExamSet.CreatedBy == ownerId
                    && itemSourceIds.Contains(esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId),
                    cancellationToken);
                if (usedInOwnOtherSet)
                {
                    return Result.Failure("UNPROCESSABLE: Bộ đề chứa câu hỏi đã xuất hiện trong một bộ đề khác của bạn trên cùng cấu trúc.");
                }
            }
        }

        // Kiểm tra nhãn vàng <= 70% giữa các giảng viên cùng Blueprint (cả bộ đề chủ động lẫn phân công) + ReusePercent nếu gắn kỳ
        var reuseError = await Common.ExamReuseRules.ValidateSubmission(context, [examSet], cancellationToken);
        if (reuseError is not null)
        {
            return Result.Failure(reuseError);
        }

        examSet.Status = ExamSetStatus.SubmittedForReview;
        examSet.SubmittedAt = DateTime.UtcNow;
        examSet.ReviewNotes = null;

        foreach (var esq in examSet.ExamSetQuestions)
        {
            if (esq.ExamQuestion != null &&
                (esq.ExamQuestion.ApprovalStatus == ApprovalStatus.Draft ||
                 esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision))
            {
                esq.ExamQuestion.ApprovalStatus = ApprovalStatus.SubmittedForReview;
                esq.ExamQuestion.SubmittedBy ??= request.ActorUserId;
                esq.ExamQuestion.IsActive = true;
            }
        }

        var privateSourceIds = examSet.ExamSetQuestions
            .Where(esq => !esq.IsBankQuestion && esq.SourceQuestionId.HasValue)
            .Select(esq => esq.SourceQuestionId!.Value)
            .Distinct()
            .ToList();
        if (privateSourceIds.Count > 0)
        {
            var privateSources = await context.ExamQuestions
                .Where(q => privateSourceIds.Contains(q.Id)
                    && q.CourseId == examSet.CourseId
                    && !q.IsPaperCopy
                    && !q.IsDeleted
                    && (q.BankCurationStatus == BankCurationStatus.PendingCuration || q.BankCurationStatus == BankCurationStatus.BankReady)
                    && (q.ApprovalStatus == ApprovalStatus.Draft || q.ApprovalStatus == ApprovalStatus.NeedsRevision))
                .ToListAsync(cancellationToken);
            foreach (var src in privateSources)
            {
                src.ApprovalStatus = ApprovalStatus.SubmittedForReview;
                src.SubmittedBy ??= request.ActorUserId;
            }
        }

        await ExamPaperRules.Record(context, examSet, request.ActorUserId, "SUBMITTED_FOR_REVIEW", null, cancellationToken,
            examSet.AssignmentId == null ? request.SubmissionBatchId : null);
        var departmentHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(examSet.Course);
        if (departmentHeadId.HasValue && departmentHeadId.Value != actor.Id &&
            await context.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, cancellationToken))
        {
            context.Notifications.Add(WorkflowNotificationFactory.Create(
                departmentHeadId.Value,
                WorkflowNotificationTypes.ExamSetSubmitted,
                $"Bộ đề {examSet.SetCode} chờ duyệt ({examSet.Course.Code})",
                $"{actor.FullName} đã gửi duyệt bộ đề {examSet.SetCode} môn {examSet.Course.Code}.",
                "exam_set",
                examSet.Id,
                new Dictionary<string, string?>
                {
                    ["examSetId"] = examSet.Id.ToString(),
                    ["sessionId"] = examSet.Assignment?.SessionId?.ToString(),
                    ["courseCode"] = examSet.Course.Code
                }));
        }

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
