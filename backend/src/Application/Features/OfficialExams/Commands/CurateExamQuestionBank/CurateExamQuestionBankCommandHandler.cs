using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CurateExamQuestionBank;

public sealed class CurateExamQuestionBankCommandHandler(IApplicationDbContext context)
    : IRequestHandler<CurateExamQuestionBankCommand, Result<CurateExamQuestionBankResultDto>>
{
    public Task<Result<CurateExamQuestionBankResultDto>> Handle(
        CurateExamQuestionBankCommand request,
        CancellationToken cancellationToken) =>
        request.CourseId == Guid.Empty
            ? CurateAsync(request, cancellationToken)
            : context.ExecuteCourseBlueprintLockAsync(
                request.CourseId,
                ct => CurateAsync(request, ct),
                cancellationToken);

    private async Task<Result<CurateExamQuestionBankResultDto>> CurateAsync(
        CurateExamQuestionBankCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context, request.ActorUserId, request.ActorRole, UserRole.DepartmentHead, cancellationToken))
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);

        if (course is null)
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(OfficialExamErrors.CourseNotFound);
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, request.ActorUserId))
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var distinctIds = (request.QuestionIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (distinctIds.Count == 0)
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "UNPROCESSABLE: Danh sách câu hỏi cần quyết định nạp/loại kho không được để trống.");
        }

        var normalizedDecision = (request.Decision ?? string.Empty).Trim().ToUpperInvariant();
        if (normalizedDecision is not (BankCurationStatus.CuratedIntoBank or BankCurationStatus.ExcludedFromBank))
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "UNPROCESSABLE: Quyết định lọc kho chỉ chấp nhận 'CURATED_INTO_BANK' hoặc 'EXCLUDED_FROM_BANK'.");
        }

        var questions = await context.ExamQuestions
            .Where(q =>
                distinctIds.Contains(q.Id)
                && q.CourseId == request.CourseId
                && !q.IsPaperCopy
                && !q.IsDeleted)
            .ToListAsync(cancellationToken);

        if (questions.Count != distinctIds.Count)
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "NOT_FOUND: Một hoặc nhiều câu hỏi không tồn tại, đã bị xóa mềm hoặc không thuộc môn học này.");
        }

        if (questions.Any(q => q.BankCurationStatus != BankCurationStatus.PendingCuration))
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "CONFLICT: Chỉ có thể phân loại các câu hỏi đang ở trạng thái chờ tổng hợp nạp kho (PENDING_CURATION).");
        }

        var alreadyPromotedOriginIds = await context.ExamQuestions
            .AsNoTracking()
            .Where(q =>
                q.OriginQuestionId.HasValue
                && distinctIds.Contains(q.OriginQuestionId.Value)
                && !q.IsPaperCopy
                && !q.IsDeleted)
            .Select(q => q.OriginQuestionId!.Value)
            .Distinct()
            .ToListAsync(cancellationToken);

        if (alreadyPromotedOriginIds.Count > 0)
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "CONFLICT: Một hoặc nhiều câu hỏi đã được nạp bản chính thức vào ngân hàng đề trước đó.");
        }

        if (normalizedDecision == BankCurationStatus.CuratedIntoBank
            && questions.Any(q => q.ApprovalStatus != ApprovalStatus.Approved))
        {
            return Result<CurateExamQuestionBankResultDto>.Failure(
                "CONFLICT: Chỉ có thể nạp vào ngân hàng đề chung các câu hỏi đã được phê duyệt (APPROVED).");
        }

        if (normalizedDecision == BankCurationStatus.CuratedIntoBank)
        {
            var retakeLockError = await ExamReuseRules.CheckRetakeExamLockForFeQuestionsAsync(
                context,
                request.CourseId,
                distinctIds,
                examSetId: null,
                cancellationToken);
            if (retakeLockError is not null)
            {
                return Result<CurateExamQuestionBankResultDto>.Failure(retakeLockError);
            }
        }

        var now = DateTime.UtcNow;
        var trimmedNotes = string.IsNullOrWhiteSpace(request.Notes) ? null : request.Notes.Trim();

        foreach (var question in questions)
        {
            question.BankCurationStatus = normalizedDecision;
            question.CuratedBy = request.ActorUserId;
            question.CuratedAt = now;
            // Đồng bộ vòng đời 3NF: nạp kho -> IsActive = true; loại khỏi kho -> IsActive = false (giữ IsDeleted = false để bảo toàn lịch sử).
            question.IsActive = normalizedDecision == BankCurationStatus.CuratedIntoBank;
        }

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "CURATE_EXAM_QUESTION_BANK",
            EntityName = "exam_questions",
            EntityId = course.Id,
            OldValues = $"status={BankCurationStatus.PendingCuration};count={questions.Count}",
            NewValues = $"decision={normalizedDecision};count={questions.Count};questionIds={string.Join(",", distinctIds)};notes={trimmedNotes ?? string.Empty}",
            CreatedAt = now
        });

        await context.SaveChangesAsync(cancellationToken);

        return Result<CurateExamQuestionBankResultDto>.Success(new CurateExamQuestionBankResultDto
        {
            CourseId = course.Id,
            Decision = normalizedDecision,
            ProcessedCount = questions.Count,
            QuestionIds = distinctIds,
            CuratedAt = now
        });
    }
}
