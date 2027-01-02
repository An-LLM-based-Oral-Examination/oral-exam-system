using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;

public sealed record RoleplayReviewAudio(byte[] Bytes, string ContentType);
public sealed record GetRoleplayReviewAudio(Guid ActorId, Guid TicketId, Guid SubmissionId)
    : IRequest<Result<RoleplayReviewAudio>>;

public sealed class GetRoleplayReviewAudioHandler(
    IApplicationDbContext context, IStorageService storage, ITextToSpeechService speech)
    : IRequestHandler<GetRoleplayReviewAudio, Result<RoleplayReviewAudio>>
{
    // One low-concurrency lane for review only. Never persist synthetic review audio as exam evidence.
    private static readonly SemaphoreSlim ReviewLane = new(1, 1);
    private static readonly MemoryCache ReviewCache = new(new MemoryCacheOptions { SizeLimit = 32 * 1024 * 1024 });

    public async Task<Result<RoleplayReviewAudio>> Handle(GetRoleplayReviewAudio request, CancellationToken ct)
    {
        var shift = await context.StudentExamTickets.AsNoTracking()
            .Where(t => t.Id == request.TicketId).Select(t => t.Shift).SingleOrDefaultAsync(ct);
        if (shift is null || !await context.Users.AsNoTracking().AnyAsync(u => u.Id == request.ActorId &&
                u.IsActive && (u.Role == UserRole.Lecturer || u.Role == UserRole.DepartmentHead), ct)
            || !await OfficialExamAuthorization.CanAuditShiftAsync(context, request.ActorId, shift, ct))
            return Result<RoleplayReviewAudio>.Failure(OfficialExamErrors.Forbidden);

        var reply = await context.ExamQuestionSubmissions.AsNoTracking()
            .Where(s => s.Id == request.SubmissionId && s.TicketId == request.TicketId && s.GradingStatus != "draft")
            .Select(s => new { s.RoleplayResponseMode, s.GeneratedFollowUpPrompt, s.GeneratedFollowUpAudioObjectKey,
                s.RoleplaySpeakSlowly }).SingleOrDefaultAsync(ct);
        if (reply is null || !RoleplayRules.IsConversationMode(reply.RoleplayResponseMode)
            || string.IsNullOrWhiteSpace(reply.GeneratedFollowUpPrompt))
            return Result<RoleplayReviewAudio>.Failure("NOT_FOUND: Không có phản hồi AI cho lượt này.");

        try
        {
            if (!string.IsNullOrWhiteSpace(reply.GeneratedFollowUpAudioObjectKey))
            {
                var original = await RoleplaySpeech.ReadAsync(storage, request.TicketId, request.SubmissionId,
                    reply.GeneratedFollowUpAudioObjectKey, ct);
                return Result<RoleplayReviewAudio>.Success(new(Convert.FromBase64String(original.AudioBase64), original.ContentType));
            }

            var key = (request.TicketId, request.SubmissionId, reply.GeneratedFollowUpPrompt, reply.RoleplaySpeakSlowly);
            if (ReviewCache.TryGetValue(key, out RoleplayReviewAudio? cached) && cached is not null)
                return Result<RoleplayReviewAudio>.Success(cached);
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromSeconds(12));
            await ReviewLane.WaitAsync(deadline.Token);
            try
            {
                if (ReviewCache.TryGetValue(key, out cached) && cached is not null)
                    return Result<RoleplayReviewAudio>.Success(cached);
                var voice = await speech.SynthesizeSpeechAsync(reply.GeneratedFollowUpPrompt, "en-US-JennyNeural",
                    reply.RoleplaySpeakSlowly ? 0.8 : 1.0, deadline.Token).WaitAsync(deadline.Token);
                if (voice.AudioBytes.Length is 0 or > 4194304 ||
                    voice.ContentType is not ("audio/mpeg" or "audio/mp3" or "audio/wav" or "audio/x-wav"))
                    throw new InvalidDataException();
                var audio = new RoleplayReviewAudio(voice.AudioBytes, voice.ContentType);
                ReviewCache.Set(key, audio, new MemoryCacheEntryOptions()
                    .SetAbsoluteExpiration(TimeSpan.FromMinutes(10)).SetSize(audio.Bytes.Length));
                return Result<RoleplayReviewAudio>.Success(audio);
            }
            finally
            {
                ReviewLane.Release();
            }
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            return Result<RoleplayReviewAudio>.Failure("Không tải được giọng AI. Có thể tiếp tục hậu kiểm bằng văn bản.");
        }
    }
}
