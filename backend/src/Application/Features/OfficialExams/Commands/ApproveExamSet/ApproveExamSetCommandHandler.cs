using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;

public sealed class ApproveExamSetCommandHandler(IApplicationDbContext context)
    : IRequestHandler<ApproveExamSetCommand, Result<ApproveExamSetResultDto>>
{
    public async Task<Result<ApproveExamSetResultDto>> Handle(ApproveExamSetCommand request, CancellationToken cancellationToken)
    {
        var courseId = await context.ExamSets.AsNoTracking()
            .Where(es => es.Id == request.ExamSetId)
            .Select(es => (Guid?)es.CourseId)
            .FirstOrDefaultAsync(cancellationToken);

        return courseId.HasValue
            ? await context.ExecuteCourseBlueprintLockAsync(courseId.Value, ct => Approve(request, ct), cancellationToken)
            : await Approve(request, cancellationToken);
    }

    private async Task<Result<ApproveExamSetResultDto>> Approve(ApproveExamSetCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, cancellationToken))
        {
            return Result<ApproveExamSetResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.ReviewNotes?.Length > 2000)
            return Result<ApproveExamSetResultDto>.Failure("VALIDATION: Nhận xét tối đa 2000 ký tự.");

        var examSet = await context.ExamSets
            .Include(es => es.Course)
            .Include(es => es.Assignment)
                .ThenInclude(a => a!.Session)
            .Include(es => es.ExamSetQuestions)
                .ThenInclude(esq => esq.ExamQuestion).ThenInclude(q => q.Rubric).ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(es => es.Id == request.ExamSetId, cancellationToken);

        if (examSet is null)
        {
            return Result<ApproveExamSetResultDto>.Failure(OfficialExamErrors.ExamSetNotFound);
        }

        if (!await OfficialExamAuthorization.OwnsAcademicCourseAsync(context, examSet.CourseId, request.ActorUserId, cancellationToken))
        {
            return Result<ApproveExamSetResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        if (!examSet.IsActive)
            return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề đã bị xóa mềm, không thể phê duyệt.");
        if (examSet.AssignmentId.HasValue
            && examSet.Assignment is not null
            && examSet.Assignment.SessionId.HasValue
            && examSet.Assignment.Session is not null
            && examSet.Assignment.Session.ExamStructureId.HasValue
            && (examSet.Assignment.StructureId != examSet.Assignment.Session.ExamStructureId.Value
                || examSet.StructureId != examSet.Assignment.Session.ExamStructureId.Value))
        {
            return Result<ApproveExamSetResultDto>.Failure(
                "CONFLICT: ASSIGNMENT_BLUEPRINT_OUTDATED: Bộ đề/phân công thuộc phiên bản Khung đề cũ không còn khớp với Khung đề hiện tại của kỳ thi.");
        }
        if (examSet.CreatedBy == request.ActorUserId)
            return Result<ApproveExamSetResultDto>.Failure("FORBIDDEN: Trưởng Bộ Môn không được tự phê duyệt bộ đề do chính mình tạo.");

        if (examSet.Status == ExamSetStatus.Official)
        {
            return Result<ApproveExamSetResultDto>.Failure(OfficialExamErrors.ExamSetAlreadyApproved);
        }

        if (examSet.Status != ExamSetStatus.SubmittedForReview)
            return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề chưa ở trạng thái chờ duyệt.");

        if (examSet.ExamSetQuestions.Count == 0)
            return Result<ApproveExamSetResultDto>.Failure("UNPROCESSABLE: Bộ đề phải có ít nhất một câu hỏi.");

        // Chặn câu hỏi nguồn đã bị xóa mềm / EXCLUDED_FROM_BANK / tự duyệt câu hỏi lẻ chưa duyệt
        var allSourceIds = examSet.ExamSetQuestions
            .Select(esq => esq.SourceQuestionId ?? esq.ExamQuestion?.OriginQuestionId ?? esq.ExamQuestionId)
            .Distinct()
            .ToList();
        if (examSet.Assignment?.Session is { } session)
        {
            var conflict = await Common.ExamReuseRules.ValidateAttemptAsync(context, session, [examSet], cancellationToken);
            if (conflict is not null) return Result<ApproveExamSetResultDto>.Failure(conflict);
        }

        var sourceQuestions = allSourceIds.Count > 0
            ? await context.ExamQuestions
                .Where(q => allSourceIds.Contains(q.Id))
                .ToListAsync(cancellationToken)
            : [];
        if (sourceQuestions.Any(q => q.IsDeleted))
        {
            return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề chứa câu hỏi nguồn đã bị xóa mềm, không thể phê duyệt.");
        }

        if (sourceQuestions.Any(q => !q.IsPaperCopy && q.BankCurationStatus == BankCurationStatus.ExcludedFromBank)
            || examSet.ExamSetQuestions.Any(esq => esq.ExamQuestion is not null && !esq.ExamQuestion.IsPaperCopy && esq.ExamQuestion.BankCurationStatus == BankCurationStatus.ExcludedFromBank))
        {
            return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề chứa câu hỏi đã bị loại khỏi kho (EXCLUDED_FROM_BANK), không thể phê duyệt.");
        }

        if (sourceQuestions.Any(q => !q.IsPaperCopy && q.ApprovalStatus == ApprovalStatus.Approved && q.BankCurationStatus != BankCurationStatus.PendingCuration && !q.IsActive)
            || examSet.ExamSetQuestions.Any(esq => esq.ExamQuestion is not null && !esq.ExamQuestion.IsPaperCopy && esq.ExamQuestion.ApprovalStatus == ApprovalStatus.Approved && esq.ExamQuestion.BankCurationStatus != BankCurationStatus.PendingCuration && !esq.ExamQuestion.IsActive))
        {
            return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề chứa câu hỏi ngân hàng đã bị vô hiệu hóa (IsActive = false), không thể phê duyệt.");
        }

        var hasSelfAuthoredPendingQuestion = examSet.ExamSetQuestions.Any(esq =>
            esq.ExamQuestion is not null
            && esq.ExamQuestion.ApprovalStatus != ApprovalStatus.Approved
            && esq.ExamQuestion.SubmittedBy == request.ActorUserId)
            || sourceQuestions.Any(q =>
                !q.IsPaperCopy
                && q.ApprovalStatus != ApprovalStatus.Approved
                && q.SubmittedBy == request.ActorUserId);
        if (hasSelfAuthoredPendingQuestion)
        {
            return Result<ApproveExamSetResultDto>.Failure("FORBIDDEN: Trưởng Bộ Môn không được tự phê duyệt câu hỏi do chính mình soạn.");
        }

        var validation = await ExamPaperRules.Validate(context, examSet, cancellationToken);
        if (validation is not null) return Result<ApproveExamSetResultDto>.Failure(validation);

        var duplicates = await ExamPaperRules.Duplicates(context, examSet, cancellationToken);
        var similarity = await Common.ExamSimilarityRules.Report(context, examSet.Id, cancellationToken);
        var groupedDuplicates = duplicates.GroupBy(x => x.QuestionId).ToList();
        var duplicateWarnings = duplicates.Select(x => $"Câu {x.QuestionTitle} ({x.QuestionId}): bộ đề {x.SetCode} · {x.SessionTitle} · {x.SemesterCode}").ToList();

        var cascadedCount = 0;
        var approvedAt = DateTime.UtcNow;
        var newlyApprovedQuestionIds = new HashSet<Guid>();
        foreach (var esq in examSet.ExamSetQuestions)
        {
            if (esq.ExamQuestion != null && esq.ExamQuestion.ApprovalStatus != ApprovalStatus.Approved)
            {
                esq.ExamQuestion.ApprovalStatus = ApprovalStatus.Approved;
                esq.ExamQuestion.ApprovedBy = request.ActorUserId;
                esq.ExamQuestion.ApprovedAt = approvedAt;
                esq.ExamQuestion.IsActive = true;
                newlyApprovedQuestionIds.Add(esq.ExamQuestion.Id);
                cascadedCount++;
            }
        }

        var privateSourceIds = examSet.ExamSetQuestions
            .Where(esq => !esq.IsBankQuestion && esq.SourceQuestionId.HasValue)
            .Select(esq => esq.SourceQuestionId!.Value)
            .ToHashSet();
        if (privateSourceIds.Count > 0)
        {
            var privateSources = sourceQuestions
                .Where(q =>
                    privateSourceIds.Contains(q.Id)
                    && q.CourseId == examSet.CourseId
                    && !q.IsPaperCopy
                    && !q.IsDeleted
                    && (q.BankCurationStatus == BankCurationStatus.PendingCuration || q.BankCurationStatus == BankCurationStatus.BankReady)
                    && (q.ApprovalStatus == ApprovalStatus.Draft || q.ApprovalStatus == ApprovalStatus.SubmittedForReview || q.ApprovalStatus == ApprovalStatus.NeedsRevision))
                .ToList();
            foreach (var sourceQuestion in privateSources)
            {
                sourceQuestion.ApprovalStatus = ApprovalStatus.Approved;
                sourceQuestion.ApprovedBy = request.ActorUserId;
                sourceQuestion.ApprovedAt = approvedAt;
                if (sourceQuestion.BankCurationStatus == BankCurationStatus.BankReady)
                {
                    sourceQuestion.IsActive = true;
                }
                newlyApprovedQuestionIds.Add(sourceQuestion.Id);
            }
        }

        if (newlyApprovedQuestionIds.Count > 0)
        {
            var pendingReviewItems = await context.QuestionReviewRequestItems
                .Include(i => i.Request)
                .Where(i => newlyApprovedQuestionIds.Contains(i.QuestionId)
                    && i.UsageScope == "exam"
                    && i.Decision == "PENDING")
                .ToListAsync(cancellationToken);

            var touchedRequests = new HashSet<Guid>();
            foreach (var reviewItem in pendingReviewItems)
            {
                reviewItem.Decision = ApprovalStatus.Approved;
                reviewItem.ReviewedBy = request.ActorUserId;
                reviewItem.ReviewedAt = approvedAt;
                reviewItem.ReviewNotes = string.IsNullOrWhiteSpace(request.ReviewNotes) ? null : request.ReviewNotes.Trim();
                if (reviewItem.Request is not null && touchedRequests.Add(reviewItem.Request.Id))
                {
                    reviewItem.Request.Version += 1;
                }
            }
        }

        examSet.Status = ExamSetStatus.Official;
        examSet.ApprovedBy = request.ActorUserId;
        examSet.ApprovedAt = approvedAt;
        if (!string.IsNullOrWhiteSpace(request.ReviewNotes))
        {
            examSet.ReviewNotes = request.ReviewNotes.Trim();
        }

        await ExamPaperRules.Record(context, examSet, request.ActorUserId, "OFFICIAL", request.ReviewNotes, cancellationToken);
        if (examSet.CreatedBy.HasValue && examSet.CreatedBy.Value != Guid.Empty && examSet.CreatedBy.Value != request.ActorUserId &&
            await context.Users.AsNoTracking().AnyAsync(u => u.Id == examSet.CreatedBy.Value && u.IsActive, cancellationToken))
        {
            var courseCode = examSet.Course?.Code ?? string.Empty;
            context.Notifications.Add(WorkflowNotificationFactory.Create(
                examSet.CreatedBy.Value,
                WorkflowNotificationTypes.ExamSetApproved,
                $"Bộ đề {examSet.SetCode} đã được duyệt",
                $"Trưởng Bộ môn đã phê duyệt bộ đề {examSet.SetCode}{(string.IsNullOrEmpty(courseCode) ? "" : $" ({courseCode})")}. Bộ đề đã sẵn sàng trong Ngân hàng môn.",
                "exam_set",
                examSet.Id,
                new Dictionary<string, string?>
                {
                    ["examSetId"] = examSet.Id.ToString(),
                    ["sessionId"] = examSet.Assignment?.SessionId?.ToString(),
                    ["assignmentId"] = examSet.AssignmentId?.ToString(),
                    ["courseCode"] = courseCode
                }));
        }

        try { await context.SaveChangesAsync(cancellationToken); }
        catch (DbUpdateConcurrencyException) { return Result<ApproveExamSetResultDto>.Failure("CONFLICT: Bộ đề vừa được xử lý đồng thời. Vui lòng tải lại."); }

        var result = new ApproveExamSetResultDto
        {
            Similarity = similarity,
            BankCandidates = await Common.PaperBankRules.Candidates(context, examSet.Id, cancellationToken),
            ExamSetId = examSet.Id,
            Status = examSet.Status,
            QuestionsCascadedCount = cascadedCount,
            HasDuplicates = groupedDuplicates.Count > 0,
            DuplicateQuestionCount = groupedDuplicates.Count,
            DuplicateUsages = duplicates,
            DuplicateWarnings = duplicateWarnings
        };

        return Result<ApproveExamSetResultDto>.Success(result);
    }
}
