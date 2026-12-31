using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Queries.GetQuestionAudioPreviewUrl;

public sealed class GetQuestionAudioPreviewUrlQueryHandler(
    IApplicationDbContext context,
    IStorageService storageService)
    : IRequestHandler<GetQuestionAudioPreviewUrlQuery, Result<QuestionAudioPreviewUrlResponseDto>>
{
    private static readonly TimeSpan PreviewUrlTtl = TimeSpan.FromMinutes(5);

    private static readonly string[] AllowedRoles =
    [
        UserRole.Admin,
        UserRole.DepartmentHead,
        UserRole.Lecturer
    ];

    public async Task<Result<QuestionAudioPreviewUrlResponseDto>> Handle(
        GetQuestionAudioPreviewUrlQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure("FORBIDDEN: Thiếu định danh người tra cứu.");
        }

        var claimedRole = request.ActorRole.Trim();
        if (!AllowedRoles.Contains(claimedRole, StringComparer.OrdinalIgnoreCase))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure("FORBIDDEN: Không có quyền nghe trước âm thanh câu hỏi.");
        }

        var actor = await context.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);
        if (actor is null || !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure("FORBIDDEN: Tài khoản không hợp lệ hoặc đã bị khóa.");
        }

        var question = await context.ExamQuestions.AsNoTracking()
            .Include(q => q.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(q => q.Items)
            .AsSplitQuery()
            .FirstOrDefaultAsync(q => q.Id == request.QuestionId && !q.IsDeleted, cancellationToken);

        var practiceQuestion = question is null
            ? await context.PracticeQuestions.AsNoTracking()
                .Include(q => q.Course)
                    .ThenInclude(c => c.AcademicProgram)
                .Include(q => q.Items)
                .AsSplitQuery()
                .FirstOrDefaultAsync(q => q.Id == request.QuestionId && !q.IsDeleted, cancellationToken)
            : null;

        if ((question is null && practiceQuestion is null)
            || (question is not null && (question.Course is null || !question.Course.IsActive))
            || (practiceQuestion is not null && (practiceQuestion.Course is null || !practiceQuestion.Course.IsActive)))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                "NOT_FOUND: QUESTION_NOT_FOUND: Không tìm thấy câu hỏi tương ứng.");
        }

        var targetCourse = question?.Course ?? practiceQuestion!.Course;
        var targetCourseId = question?.CourseId ?? practiceQuestion!.CourseId;

        var isAdmin = string.Equals(actor.Role, UserRole.Admin, StringComparison.OrdinalIgnoreCase);
        var isDeptHead = string.Equals(actor.Role, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase);
        var isLecturer = string.Equals(actor.Role, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase);

        if (isDeptHead && !AcademicCourseOwnership.IsOwnedBy(targetCourse, actor.Id))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                "FORBIDDEN: Trưởng bộ môn không phụ trách môn học của câu hỏi này.");
        }

        if (isLecturer)
        {
            var canAccessCourse = await QuestionCourseAccess
                .AllowedCourseIds(context, UserRole.Lecturer, actor.Id)
                .ContainsAsync(targetCourseId, cancellationToken);
            if (!canAccessCourse)
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "FORBIDDEN: Giảng viên không phụ trách môn học của câu hỏi này.");
            }

            if (question is not null)
            {
                if (question.IsPaperCopy)
                {
                    var canSeePaperCopy = await context.ExamSetQuestions.AsNoTracking()
                        .AnyAsync(esq =>
                            esq.ExamQuestionId == question.Id
                            && (esq.ExamSet.CreatedBy == actor.Id
                                || (esq.ExamSet.IsSampleSet && esq.ExamSet.IsActive && esq.ExamSet.Status != ExamSetStatus.Rejected)),
                            cancellationToken);
                    if (!canSeePaperCopy)
                    {
                        return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                            "FORBIDDEN: Bạn không có quyền truy cập âm thanh của bản sao câu hỏi này.");
                    }
                }
                else if (question.SubmittedBy != actor.Id)
                {
                    var isBankVisible = question.ApprovalStatus == ApprovalStatus.Approved
                        && question.IsActive
                        && (question.BankCurationStatus == BankCurationStatus.BankReady
                            || question.BankCurationStatus == BankCurationStatus.CuratedIntoBank);
                    if (!isBankVisible)
                    {
                        return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                            "FORBIDDEN: Bạn không có quyền nghe âm thanh của câu hỏi riêng tư hoặc chưa duyệt.");
                    }

                    var isInActiveSampleSet = await context.ExamSetQuestions.AsNoTracking()
                        .AnyAsync(esq =>
                            ((esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId) == question.Id
                             || (question.OriginQuestionId.HasValue
                                 && (esq.SourceQuestionId ?? esq.ExamQuestion.OriginQuestionId ?? esq.ExamQuestionId) == question.OriginQuestionId.Value))
                            && esq.ExamSet.IsSampleSet
                            && esq.ExamSet.IsActive
                            && esq.ExamSet.Status != ExamSetStatus.Rejected,
                            cancellationToken);
                    if (isInActiveSampleSet)
                    {
                        return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                            "FORBIDDEN: Không được phép truy cập âm thanh câu hỏi thuộc Đề mẫu đang hoạt động.");
                    }
                }
            }
            else if (practiceQuestion!.SubmittedBy != actor.Id
                && !(practiceQuestion.ApprovalStatus == ApprovalStatus.Approved && practiceQuestion.IsActive))
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "FORBIDDEN: Bạn không có quyền nghe âm thanh của câu hỏi luyện tập chưa được phê duyệt.");
            }
        }
        else if (!isAdmin && !isDeptHead)
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure("FORBIDDEN: Không có quyền nghe trước âm thanh câu hỏi.");
        }

        string? objectKey;
        if (request.ItemId.HasValue)
        {
            if (request.ItemId.Value == Guid.Empty)
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "BAD_REQUEST: QUESTION_ITEM_NOT_FOUND: Mã câu hỏi con (itemId) không hợp lệ.");
            }

            if (question is null)
            {
                var practiceItemExists = practiceQuestion!.Items.Any(i => i.Id == request.ItemId.Value);
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    practiceItemExists
                        ? "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Câu hỏi con luyện tập này chưa có tệp âm thanh TTS."
                        : "NOT_FOUND: QUESTION_ITEM_NOT_FOUND: Không tìm thấy câu hỏi con thuộc câu hỏi này.");
            }

            var item = question.Items.FirstOrDefault(i => i.Id == request.ItemId.Value);
            if (item is null)
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "NOT_FOUND: QUESTION_ITEM_NOT_FOUND: Không tìm thấy câu hỏi con thuộc câu hỏi này.");
            }

            if (string.IsNullOrWhiteSpace(item.PromptTtsAudioKey))
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Câu hỏi con này chưa có tệp âm thanh TTS.");
            }

            objectKey = item.PromptTtsAudioKey.Trim();
        }
        else
        {
            var questionAudioKey = question?.AudioObjectKey ?? practiceQuestion!.AudioObjectKey;
            if (string.IsNullOrWhiteSpace(questionAudioKey))
            {
                return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                    "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Câu hỏi này chưa đính kèm tệp âm thanh ngữ liệu.");
            }

            objectKey = questionAudioKey.Trim();
        }

        if (!QuestionAuthoringV4Validator.IsCourseScopedQuestionAudioKey(objectKey, targetCourseId))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                "FORBIDDEN: INVALID_AUDIO_OBJECT_KEY: Khóa âm thanh không thuộc không gian lưu trữ hợp lệ của môn học này.");
        }

        try
        {
            var presigned = await storageService.CreatePresignedDownloadUrlAsync(objectKey, PreviewUrlTtl, cancellationToken);
            return Result<QuestionAudioPreviewUrlResponseDto>.Success(new QuestionAudioPreviewUrlResponseDto(
                objectKey,
                presigned.DownloadUrl,
                presigned.ExpiresAt));
        }
        catch (Exception ex) when (ex is not OperationCanceledException && IsStorageUnavailableException(ex))
        {
            return Result<QuestionAudioPreviewUrlResponseDto>.Failure(
                "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 riêng tư hiện không khả dụng hoặc chưa được cấu hình.");
        }
    }

    private static bool IsStorageUnavailableException(Exception exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is InvalidOperationException or HttpRequestException or TimeoutException or IOException)
            {
                return true;
            }

            for (var type = current.GetType(); type is not null; type = type.BaseType)
            {
                var fullName = type.FullName;
                if (string.Equals(fullName, "Amazon.S3.AmazonS3Exception", StringComparison.Ordinal)
                    || string.Equals(fullName, "Amazon.Runtime.AmazonServiceException", StringComparison.Ordinal)
                    || string.Equals(fullName, "Polly.CircuitBreaker.BrokenCircuitException", StringComparison.Ordinal)
                    || string.Equals(fullName, "Polly.Timeout.TimeoutRejectedException", StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }
}
