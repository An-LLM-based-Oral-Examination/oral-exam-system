using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ReturnExamSetForRevision;

public sealed class ReturnExamSetForRevisionCommandHandler(IApplicationDbContext context)
    : IRequestHandler<ReturnExamSetForRevisionCommand, Result<ReturnExamSetForRevisionResultDto>>
{
    public async Task<Result<ReturnExamSetForRevisionResultDto>> Handle(
        ReturnExamSetForRevisionCommand request,
        CancellationToken cancellationToken)
    {
        var courseId = await context.ExamSets.AsNoTracking()
            .Where(es => es.Id == request.ExamSetId)
            .Select(es => (Guid?)es.CourseId)
            .FirstOrDefaultAsync(cancellationToken);

        return courseId.HasValue
            ? await context.ExecuteCourseBlueprintLockAsync(courseId.Value, ct => ReturnAsync(request, ct), cancellationToken)
            : await ReturnAsync(request, cancellationToken);
    }

    private async Task<Result<ReturnExamSetForRevisionResultDto>> ReturnAsync(
        ReturnExamSetForRevisionCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, cancellationToken))
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var trimmedNotes = request.ReviewNotes?.Trim() ?? string.Empty;
        if (trimmedNotes.Length < 5 || trimmedNotes.Length > 2000)
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(
                "UNPROCESSABLE: Vui lòng nhập lý do trả về chỉnh sửa từ 5 đến 2000 ký tự.");
        }

        var examSet = await context.ExamSets
            .Include(es => es.Course)
            .Include(es => es.Assignment)
            .Include(es => es.SessionSets)
            .Include(es => es.ExamSetQuestions)
                .ThenInclude(esq => esq.ExamQuestion)
            .FirstOrDefaultAsync(es => es.Id == request.ExamSetId, cancellationToken);

        if (examSet is null)
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        if (!await OfficialExamAuthorization.OwnsAcademicCourseAsync(
                context, examSet.CourseId, request.ActorUserId, cancellationToken))
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        if (examSet.AssignmentId.HasValue)
            return Result<ReturnExamSetForRevisionResultDto>.Failure("CONFLICT: Bộ đề theo phân công phải được chỉnh sửa/trả về qua luồng chuẩn bị đề để giữ lịch sử phiên bản.");

        if (!examSet.IsActive)
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(
                "CONFLICT: Bộ đề đã bị xóa mềm và không thể trả về chỉnh sửa.");
        }

        if (examSet.IsSampleSet)
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(
                "UNPROCESSABLE: Không áp dụng thao tác trả về chỉnh sửa cho Bộ Đề Mẫu (Sample Set).");
        }

        if (examSet.Status != ExamSetStatus.SubmittedForReview)
        {
            return Result<ReturnExamSetForRevisionResultDto>.Failure(
                "CONFLICT: Chỉ có thể trả về chỉnh sửa bộ đề đang ở trạng thái chờ duyệt (SUBMITTED_FOR_REVIEW).");
        }

        var now = DateTime.UtcNow;
        var previousStatus = examSet.Status;

        examSet.Status = ExamSetStatus.NeedsRevision;
        examSet.ReviewNotes = trimmedNotes;

        var returnedInlineCount = 0;
        var privateSourceIds = new HashSet<Guid>();
        var directSourceIds = new HashSet<Guid>();
        if (examSet.CreatedBy.HasValue)
        {
            foreach (var esq in examSet.ExamSetQuestions)
            {
                var q = esq.ExamQuestion;
                if (q is null || q.IsDeleted || esq.IsBankQuestion)
                {
                    continue;
                }

                if (q.IsPaperCopy
                    && q.SubmittedBy == examSet.CreatedBy
                    && q.ApprovalStatus == ApprovalStatus.SubmittedForReview)
                {
                    q.ApprovalStatus = ApprovalStatus.NeedsRevision;
                    q.ReviewNotes = trimmedNotes;
                    q.IsActive = false;
                    returnedInlineCount++;
                    if (esq.SourceQuestionId.HasValue && esq.SourceQuestionId.Value != q.Id)
                    {
                        privateSourceIds.Add(esq.SourceQuestionId.Value);
                    }
                }
                else if (!q.IsPaperCopy
                    && q.SubmittedBy == examSet.CreatedBy
                    && q.ApprovalStatus == ApprovalStatus.SubmittedForReview
                    && (q.BankCurationStatus == BankCurationStatus.PendingCuration || q.BankCurationStatus == BankCurationStatus.BankReady))
                {
                    privateSourceIds.Add(q.Id);
                    directSourceIds.Add(q.Id);
                }
            }

            if (privateSourceIds.Count > 0)
            {
                var privateSourceList = privateSourceIds.ToList();
                var standalonePendingReviewIds = (await context.QuestionReviewRequestItems.AsNoTracking()
                    .Where(i => privateSourceList.Contains(i.QuestionId) && i.UsageScope == "exam" && i.Decision == "PENDING")
                    .Select(i => i.QuestionId)
                    .Distinct()
                    .ToListAsync(cancellationToken))
                    .ToHashSet();

                var otherSubmittedSetSourceIds = (await context.ExamSetQuestions.AsNoTracking()
                    .Where(esq => esq.ExamSetId != examSet.Id
                        && esq.ExamSet.IsActive
                        && esq.ExamSet.Status == ExamSetStatus.SubmittedForReview
                        && ((esq.SourceQuestionId.HasValue && privateSourceList.Contains(esq.SourceQuestionId.Value))
                            || privateSourceList.Contains(esq.ExamQuestionId)))
                    .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestionId)
                    .Distinct()
                    .ToListAsync(cancellationToken))
                    .ToHashSet();

                var privateSources = await context.ExamQuestions
                    .Where(q => privateSourceList.Contains(q.Id)
                        && q.CourseId == examSet.CourseId
                        && !q.IsPaperCopy
                        && !q.IsDeleted
                        && (q.BankCurationStatus == BankCurationStatus.PendingCuration || q.BankCurationStatus == BankCurationStatus.BankReady)
                        && q.SubmittedBy == examSet.CreatedBy
                        && q.ApprovalStatus == ApprovalStatus.SubmittedForReview)
                    .ToListAsync(cancellationToken);

                foreach (var src in privateSources)
                {
                    if (standalonePendingReviewIds.Contains(src.Id) || otherSubmittedSetSourceIds.Contains(src.Id))
                    {
                        continue;
                    }

                    src.ApprovalStatus = ApprovalStatus.NeedsRevision;
                    src.ReviewNotes = trimmedNotes;
                    src.IsActive = false;
                    if (directSourceIds.Contains(src.Id))
                    {
                        returnedInlineCount++;
                    }
                }
            }
        }

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "RETURN_EXAM_SET_FOR_REVISION",
            EntityName = "exam_sets",
            EntityId = examSet.Id,
            OldValues = $"status={previousStatus}",
            NewValues = $"status={examSet.Status};reviewNotes={trimmedNotes};returnedInlineQuestions={returnedInlineCount}",
            CreatedAt = now
        });
        await ExamPaperRules.Record(context, examSet, request.ActorUserId, "RETURNED_FOR_REVISION", trimmedNotes, cancellationToken);

        if (examSet.CreatedBy.HasValue && examSet.CreatedBy.Value != Guid.Empty)
        {
            var resolvedSessionId = examSet.Assignment?.SessionId
                ?? examSet.SessionSets
                    .Where(ss => ss.RevokedAt == null)
                    .OrderByDescending(ss => ss.HandedOverAt)
                    .Select(ss => (Guid?)ss.SessionId)
                    .FirstOrDefault();

            var metadata = new Dictionary<string, string?>
            {
                ["entityName"] = "exam_sets",
                ["entityId"] = examSet.Id.ToString(),
                ["examSetId"] = examSet.Id.ToString(),
                ["setCode"] = examSet.SetCode,
                ["courseId"] = examSet.CourseId.ToString(),
                ["courseCode"] = examSet.Course?.Code,
                ["sessionId"] = resolvedSessionId?.ToString(),
                ["assignmentId"] = examSet.AssignmentId?.ToString(),
                ["reviewNotes"] = trimmedNotes
            };

            context.Notifications.Add(WorkflowNotificationFactory.Create(
                examSet.CreatedBy.Value,
                WorkflowNotificationTypes.ExamSetNeedsRevision,
                $"Bộ đề {examSet.SetCode} cần chỉnh sửa",
                $"Bộ đề {examSet.SetCode} đã bị trả về chỉnh sửa. Lý do: {trimmedNotes}",
                "exam_sets",
                examSet.Id,
                metadata,
                now));
        }

        await context.SaveChangesAsync(cancellationToken);

        return Result<ReturnExamSetForRevisionResultDto>.Success(new ReturnExamSetForRevisionResultDto
        {
            ExamSetId = examSet.Id,
            SetCode = examSet.SetCode,
            Status = examSet.Status,
            ReviewNotes = trimmedNotes,
            ReturnedAt = now
        });
    }
}
