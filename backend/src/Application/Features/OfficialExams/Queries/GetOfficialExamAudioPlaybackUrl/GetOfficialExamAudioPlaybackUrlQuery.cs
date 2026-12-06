using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;

public sealed record GetOfficialExamAudioPlaybackUrlQuery(
    Guid ActorUserId,
    Guid TicketId,
    Guid? SubmissionId = null) : IRequest<Result<OfficialExamAudioPlaybackUrlResponse>>;

public sealed class GetOfficialExamAudioPlaybackUrlQueryHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null)
    : IRequestHandler<GetOfficialExamAudioPlaybackUrlQuery, Result<OfficialExamAudioPlaybackUrlResponse>>
{
    public async Task<Result<OfficialExamAudioPlaybackUrlResponse>> Handle(
        GetOfficialExamAudioPlaybackUrlQuery request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "FORBIDDEN: Không xác định được danh tính người truy xuất liên kết phát lại âm thanh.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.ExaminationOfficer or UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "FORBIDDEN: Bạn không có quyền truy xuất âm thanh bài thi chính thức.");
        }

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .AsSplitQuery()
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
                .ThenInclude(ss => ss!.ExamSet)
                    .ThenInclude(es => es.ExamSetQuestions)
                        .ThenInclude(esq => esq.StructureSlot)
            .Include(t => t.Submissions)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var authorized = ticket.Shift is not null
            && await OfficialExamAuthorization.CanAuditShiftAsync(context, actor.Id, ticket.Shift, cancellationToken);
        if (!authorized && actor.Role == UserRole.Lecturer)
        {
            authorized = await context.AppealRequests
                .AsNoTracking()
                .AnyAsync(
                    a => a.TicketId == ticket.Id
                        && a.AssignedTo == actor.Id
                        && (a.Status == AppealStatus.AssignedToLecturer
                            || a.Status == AppealStatus.RegradedByLecturer
                            || a.Status == AppealStatus.Approved
                            || a.Status == AppealStatus.Rejected),
                    cancellationToken);
        }

        if (!authorized)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "FORBIDDEN: Bạn không phải Giám khảo ca thi, Giảng viên được phân công phúc khảo, Trưởng bộ môn phụ trách môn hoặc Cán bộ Khảo thí.");
        }

        var textRubricQuestionIds = (ticket.SessionSet?.ExamSet?.ExamSetQuestions
                ?? Enumerable.Empty<ExamSetQuestion>())
            .Where(esq => string.Equals(esq.StructureSlot?.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase))
            .Select(esq => esq.ExamQuestionId)
            .ToHashSet();

        bool IsTextWritingSubmissionWithoutAudio(ExamQuestionSubmission sub) =>
            string.IsNullOrWhiteSpace(sub.AudioObjectKey)
            && string.IsNullOrWhiteSpace(sub.AudioR2Url)
            && (sub.WrittenAnswerText is not null || textRubricQuestionIds.Contains(sub.ExamQuestionId));

        var nonDraftSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        string? rawKeyOrUrl;
        string? sha256;
        Guid? resolvedSubmissionId = null;

        if (request.SubmissionId.HasValue && request.SubmissionId.Value != Guid.Empty)
        {
            var sub = nonDraftSubmissions.FirstOrDefault(s => s.Id == request.SubmissionId.Value);
            if (sub is null)
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                    "NOT_FOUND: Không tìm thấy bản nộp câu hỏi thuộc vé thi này.");
            }

            if (IsTextWritingSubmissionWithoutAudio(sub))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                    "NOT_FOUND: Bài nộp dạng tự luận văn bản (TEXT_WRITING) không có tệp ghi âm trên kho lưu trữ R2.");
            }

            resolvedSubmissionId = sub.Id;
            var mainOralSubmissionCount = nonDraftSubmissions.Count(s => !s.IsFollowUp && !IsTextWritingSubmissionWithoutAudio(s));
            var allowTicketFallback = !sub.IsFollowUp && mainOralSubmissionCount <= 1;
            rawKeyOrUrl = sub.AudioObjectKey
                ?? sub.AudioR2Url
                ?? (allowTicketFallback ? ticket.AudioObjectKey ?? ticket.AudioR2Url : null);
            sha256 = sub.AudioHashSha256 ?? (allowTicketFallback ? ticket.AudioHashSha256 : null);
        }
        else
        {
            var ordered = nonDraftSubmissions
                .OrderBy(s => s.SubmittedAt)
                .ThenBy(s => s.FollowUpIndex)
                .ToList();
            var latestMain = ordered.LastOrDefault(s => !s.IsFollowUp) ?? ordered.LastOrDefault();
            if (latestMain is not null && IsTextWritingSubmissionWithoutAudio(latestMain))
            {
                var latestAudioSub = ordered.LastOrDefault(s =>
                    !string.IsNullOrWhiteSpace(s.AudioObjectKey) || !string.IsNullOrWhiteSpace(s.AudioR2Url));
                if (latestAudioSub is not null)
                {
                    resolvedSubmissionId = latestAudioSub.Id;
                    rawKeyOrUrl = latestAudioSub.AudioObjectKey ?? latestAudioSub.AudioR2Url;
                    sha256 = latestAudioSub.AudioHashSha256;
                }
                else
                {
                    var latestNonTextSub = ordered.LastOrDefault(s => !IsTextWritingSubmissionWithoutAudio(s));
                    if (latestNonTextSub is null
                        || (string.IsNullOrWhiteSpace(ticket.AudioObjectKey) && string.IsNullOrWhiteSpace(ticket.AudioR2Url)))
                    {
                        return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                            "NOT_FOUND: Vé thi chỉ chứa bài nộp tự luận văn bản (TEXT_WRITING) nên không có tệp ghi âm trên kho lưu trữ R2.");
                    }

                    resolvedSubmissionId = latestNonTextSub.Id;
                    rawKeyOrUrl = ticket.AudioObjectKey ?? ticket.AudioR2Url;
                    sha256 = latestNonTextSub.AudioHashSha256 ?? ticket.AudioHashSha256;
                }
            }
            else
            {
                resolvedSubmissionId = latestMain?.Id;
                rawKeyOrUrl = latestMain?.AudioObjectKey
                    ?? latestMain?.AudioR2Url
                    ?? ticket.AudioObjectKey
                    ?? ticket.AudioR2Url;
                sha256 = latestMain?.AudioHashSha256 ?? ticket.AudioHashSha256;
            }
        }

        if (string.IsNullOrWhiteSpace(rawKeyOrUrl))
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "NOT_FOUND: Vé thi hoặc bài nộp này chưa có tệp ghi âm trên kho lưu trữ R2.");
        }

        var candidate = rawKeyOrUrl.Trim();
        var ttl = TimeSpan.FromMinutes(15);
        if (Uri.TryCreate(candidate, UriKind.Absolute, out var parsedUri))
        {
            if (string.Equals(parsedUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Success(
                    new OfficialExamAudioPlaybackUrlResponse(
                        ticket.Id,
                        resolvedSubmissionId,
                        candidate,
                        sha256,
                        DateTime.UtcNow.Add(ttl)));
            }

            if (string.Equals(parsedUri.Scheme, "javascript", StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, "data", StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, "file", StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, "vbscript", StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, "blob", StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, "ftp", StringComparison.OrdinalIgnoreCase))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                    "UNPROCESSABLE: Đường dẫn tệp âm thanh chứa giao thức không hợp lệ.");
            }
        }

        if (storageService is null)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "UNPROCESSABLE: Dịch vụ kho lưu trữ âm thanh R2 chưa được cấu hình.");
        }

        try
        {
            var presigned = await storageService.CreatePresignedDownloadUrlAsync(candidate, ttl, cancellationToken);
            return Result<OfficialExamAudioPlaybackUrlResponse>.Success(
                new OfficialExamAudioPlaybackUrlResponse(
                    ticket.Id,
                    resolvedSubmissionId,
                    presigned.DownloadUrl,
                    sha256,
                    presigned.ExpiresAt));
        }
        catch (InvalidOperationException ex)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure($"UNPROCESSABLE: {ex.Message}");
        }
    }
}
