using System;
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

    public Task<Result> Handle(SubmitExamSetForReviewCommand request, CancellationToken cancellationToken) =>
        context.ExecuteOfficialSemesterBatchAsync(Guid.Empty, ct => Submit(request, ct), cancellationToken);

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

        if (!examSet.AssignmentId.HasValue)
        {
            if (examSet.SessionId.HasValue && await context.ExamPreparations.AsNoTracking().AnyAsync(x => x.SessionId == examSet.SessionId, cancellationToken))
                return Result.Failure("CONFLICT: Kỳ thi đã dùng luồng phân công chuẩn bị đề. Bộ đề cần gắn phân công hợp lệ.");
            return await new LegacySubmitExamSetForReviewCommandHandler(context).Handle(request, cancellationToken);
        }

        if (!await ExamPaperRules.CanAuthor(context, examSet, request.ActorUserId, request.ActorRole, cancellationToken))
            return Result.Failure(OfficialExamErrors.Forbidden);
        var validation = await ExamPaperRules.Validate(context, examSet, cancellationToken);
        if (validation is not null) return Result.Failure(validation);

        if (examSet.Status != ExamSetStatus.Draft)
        {
            return Result.Failure(OfficialExamErrors.ExamSetStatusInvalid);
        }

        // Quota reads and the transition share the handler's advisory-locked transaction.
        var reuseError = await Common.ExamReuseRules.ValidateSubmission(context, [examSet], cancellationToken);
        if (reuseError is not null)
        {
            return Result.Failure(reuseError);
        }
        examSet.Status = ExamSetStatus.SubmittedForReview;
        examSet.SubmittedAt = DateTime.UtcNow;
        examSet.ReviewNotes = null;

        // Cascade any draft or needs-revision questions in this set to submitted_for_review
        foreach (var esq in examSet.ExamSetQuestions)
        {
            if (esq.ExamQuestion != null &&
                (esq.ExamQuestion.ApprovalStatus == ApprovalStatus.Draft ||
                 esq.ExamQuestion.ApprovalStatus == ApprovalStatus.NeedsRevision))
            {
                esq.ExamQuestion.ApprovalStatus = ApprovalStatus.SubmittedForReview;
                esq.ExamQuestion.SubmittedBy ??= request.ActorUserId;
            }
        }

        await ExamPaperRules.Record(context, examSet, request.ActorUserId, "SUBMITTED_FOR_REVIEW", null, cancellationToken);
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
                new System.Collections.Generic.Dictionary<string, string?>
                {
                    ["examSetId"] = examSet.Id.ToString(),
                    ["sessionId"] = examSet.SessionId?.ToString(),
                    ["courseCode"] = examSet.Course.Code
                }));
        }
        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
