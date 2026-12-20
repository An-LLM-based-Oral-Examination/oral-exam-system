using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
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

internal sealed record AuthorizedOfficialExamAudioTarget(
    Guid ShiftId,
    Guid TicketId,
    Guid? SubmissionId,
    string RawKeyOrUrl,
    string? AudioHashSha256);

internal static class OfficialExamAudioAccessHelper
{
    internal static bool IsDisallowedUriScheme(string scheme) =>
        string.Equals(scheme, "javascript", StringComparison.OrdinalIgnoreCase)
        || string.Equals(scheme, "data", StringComparison.OrdinalIgnoreCase)
        || string.Equals(scheme, "file", StringComparison.OrdinalIgnoreCase)
        || string.Equals(scheme, "vbscript", StringComparison.OrdinalIgnoreCase)
        || string.Equals(scheme, "blob", StringComparison.OrdinalIgnoreCase)
        || string.Equals(scheme, "ftp", StringComparison.OrdinalIgnoreCase);

    internal static async Task<Result<AuthorizedOfficialExamAudioTarget>> ResolveAuthorizedAudioKeyAsync(
        IApplicationDbContext context,
        Guid actorUserId,
        Guid ticketId,
        Guid? submissionId,
        CancellationToken cancellationToken)
    {
        if (actorUserId == Guid.Empty)
        {
            return Result<AuthorizedOfficialExamAudioTarget>.Failure(
                "FORBIDDEN: Không xác định được danh tính người truy xuất liên kết phát lại âm thanh.");
        }

        var actor = await context.Users
            .AsNoTracking()
            .Where(u => u.Id == actorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);

        if (actor is null || actor.Role is not (UserRole.ExaminationOfficer or UserRole.Lecturer or UserRole.DepartmentHead))
        {
            return Result<AuthorizedOfficialExamAudioTarget>.Failure(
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
            .FirstOrDefaultAsync(t => t.Id == ticketId, cancellationToken);

        if (ticket is null)
        {
            return Result<AuthorizedOfficialExamAudioTarget>.Failure(
                $"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        var nonDraftSubmissions = ticket.Submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .ToList();

        var authorized = ticket.Shift is not null
            && await OfficialExamAuthorization.CanAuditShiftAsync(context, actor.Id, ticket.Shift, cancellationToken);
        if (!authorized && actor.Role == UserRole.Lecturer)
        {
            // Giảng viên phúc khảo chỉ được nghe đúng phạm vi đơn được phân công và các lượt follow-up của câu đó.
            if (!submissionId.HasValue && nonDraftSubmissions.Count == 1)
            {
                submissionId = nonDraftSubmissions[0].Id;
            }

            var requested = nonDraftSubmissions.FirstOrDefault(s => s.Id == submissionId);
            var main = requested?.ParentSubmissionId is Guid parentId
                ? ticket.Submissions.FirstOrDefault(s => s.Id == parentId)
                : requested;
            var scopes = await context.AppealRequests
                .AsNoTracking()
                .Where(a => a.TicketId == ticket.Id
                    && a.AssignedTo == actor.Id
                    && (a.Status == AppealStatus.AssignedToLecturer
                        || a.Status == AppealStatus.RegradedByLecturer
                        || a.Status == AppealStatus.Approved
                        || a.Status == AppealStatus.Rejected))
                .Select(a => new { a.SubmissionId, a.TargetQuestionId, a.TargetItemId })
                .ToListAsync(cancellationToken);

            authorized = scopes.Any(a =>
                a.SubmissionId is Guid id
                    ? requested?.Id == id || main?.Id == id
                        || (main is not null && ticket.Submissions.Any(s =>
                            s.Id == id && !s.IsFollowUp && !s.QuestionItemId.HasValue && s.ExamQuestionId == main.ExamQuestionId))
                    : (!a.TargetQuestionId.HasValue || main?.ExamQuestionId == a.TargetQuestionId)
                        && (!a.TargetItemId.HasValue || main?.QuestionItemId == a.TargetItemId));
        }

        if (!authorized)
        {
            return Result<AuthorizedOfficialExamAudioTarget>.Failure(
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

        string? rawKeyOrUrl;
        string? sha256;
        Guid? resolvedSubmissionId = null;

        if (submissionId.HasValue && submissionId.Value != Guid.Empty)
        {
            var sub = nonDraftSubmissions.FirstOrDefault(s => s.Id == submissionId.Value);
            if (sub is null)
            {
                return Result<AuthorizedOfficialExamAudioTarget>.Failure(
                    "NOT_FOUND: Không tìm thấy bản nộp câu hỏi thuộc vé thi này.");
            }

            if (IsTextWritingSubmissionWithoutAudio(sub))
            {
                return Result<AuthorizedOfficialExamAudioTarget>.Failure(
                    "NOT_FOUND: Bài nộp dạng tự luận văn bản (TEXT_WRITING) không có tệp ghi âm trên kho lưu trữ R2.");
            }

            resolvedSubmissionId = sub.Id;
            var ticketKey = (ticket.AudioObjectKey ?? ticket.AudioR2Url)?.Trim();
            var mainOralSubmissions = nonDraftSubmissions
                .Where(s => !s.IsFollowUp && !IsTextWritingSubmissionWithoutAudio(s))
                .ToList();
            var mainOralSubmissionCount = mainOralSubmissions.Count;
            var hasDistinctPerQuestionMainAudioKey = !string.IsNullOrWhiteSpace(ticketKey)
                && mainOralSubmissions.Any(m =>
                {
                    var mKey = (m.AudioObjectKey ?? m.AudioR2Url)?.Trim();
                    return !string.IsNullOrWhiteSpace(mKey)
                        && !string.Equals(mKey, ticketKey, StringComparison.OrdinalIgnoreCase);
                });
            var allowTicketFallback = !sub.IsFollowUp
                && !string.IsNullOrWhiteSpace(ticketKey)
                && (mainOralSubmissionCount <= 1
                    || (!hasDistinctPerQuestionMainAudioKey
                        && (!string.IsNullOrWhiteSpace(sub.TranscriptWhisper)
                            || !string.IsNullOrWhiteSpace(sub.TimestampsWhisper)
                            || sub.TimeSpentSeconds > 0)));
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
                        return Result<AuthorizedOfficialExamAudioTarget>.Failure(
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
            return Result<AuthorizedOfficialExamAudioTarget>.Failure(
                "NOT_FOUND: Vé thi hoặc bài nộp này chưa có tệp ghi âm trên kho lưu trữ R2.");
        }

        return Result<AuthorizedOfficialExamAudioTarget>.Success(
            new AuthorizedOfficialExamAudioTarget(
                ticket.ShiftId,
                ticket.Id,
                resolvedSubmissionId,
                rawKeyOrUrl.Trim(),
                sha256));
    }
}

public sealed class GetOfficialExamAudioPlaybackUrlQueryHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null,
    ILogger<GetOfficialExamAudioPlaybackUrlQueryHandler>? logger = null)
    : IRequestHandler<GetOfficialExamAudioPlaybackUrlQuery, Result<OfficialExamAudioPlaybackUrlResponse>>
{
    public async Task<Result<OfficialExamAudioPlaybackUrlResponse>> Handle(
        GetOfficialExamAudioPlaybackUrlQuery request,
        CancellationToken cancellationToken)
    {
        var resolved = await OfficialExamAudioAccessHelper.ResolveAuthorizedAudioKeyAsync(
            context,
            request.ActorUserId,
            request.TicketId,
            request.SubmissionId,
            cancellationToken);
        if (!resolved.IsSuccess || resolved.Value is null)
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(resolved.Error);
        }

        var target = resolved.Value;
        var candidate = target.RawKeyOrUrl;
        var ttl = TimeSpan.FromMinutes(15);
        if (Uri.TryCreate(candidate, UriKind.Absolute, out var parsedUri))
        {
            if (string.Equals(parsedUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
                || string.Equals(parsedUri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Success(
                    new OfficialExamAudioPlaybackUrlResponse(
                        target.TicketId,
                        target.SubmissionId,
                        candidate,
                        target.AudioHashSha256,
                        DateTime.UtcNow.Add(ttl)));
            }

            if (OfficialExamAudioAccessHelper.IsDisallowedUriScheme(parsedUri.Scheme))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                    "UNPROCESSABLE: Đường dẫn tệp âm thanh chứa giao thức không hợp lệ.");
            }
        }

        if (candidate.Contains("..", StringComparison.Ordinal)
            || candidate.Contains('\\')
            || candidate.StartsWith('/'))
        {
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "NOT_FOUND: Không có bản ghi âm phù hợp với bài thi này.");
        }

        if (candidate.StartsWith("official-exams/", StringComparison.OrdinalIgnoreCase))
        {
            var canonicalPrefix = $"official-exams/{target.ShiftId:D}/{request.TicketId:D}/";
            var compactPrefix = $"official-exams/{target.ShiftId:N}/{request.TicketId:N}/";
            if (!candidate.StartsWith(canonicalPrefix, StringComparison.Ordinal)
                && !candidate.StartsWith(compactPrefix, StringComparison.Ordinal))
            {
                return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                    "NOT_FOUND: Không có bản ghi âm phù hợp với bài thi này.");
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
                    target.TicketId,
                    target.SubmissionId,
                    presigned.DownloadUrl,
                    target.AudioHashSha256,
                    presigned.ExpiresAt));
        }
        catch (InvalidOperationException ex)
        {
            logger?.LogWarning(ex, "Không thể tạo liên kết phát lại âm thanh cho vé {TicketId}.", request.TicketId);
            return Result<OfficialExamAudioPlaybackUrlResponse>.Failure(
                "UNPROCESSABLE: Không thể tạo liên kết phát lại âm thanh từ kho lưu trữ lúc này. Vui lòng thử lại sau.");
        }
    }
}
