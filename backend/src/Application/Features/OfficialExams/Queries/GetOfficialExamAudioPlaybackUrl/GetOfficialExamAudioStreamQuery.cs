using MediatR;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;

public sealed record GetOfficialExamAudioStreamQuery(Guid ActorUserId, Guid TicketId, Guid? SubmissionId)
    : IRequest<Result<Stream>>;

public sealed class GetOfficialExamAudioStreamQueryHandler(IApplicationDbContext context, IStorageService storage)
    : IRequestHandler<GetOfficialExamAudioStreamQuery, Result<Stream>>
{
    public async Task<Result<Stream>> Handle(GetOfficialExamAudioStreamQuery request, CancellationToken cancellationToken)
    {
        var source = await OfficialExamAudioSource.ResolveAsync(context,
            new(request.ActorUserId, request.TicketId, request.SubmissionId), cancellationToken);
        if (!source.IsSuccess) return Result<Stream>.Failure(source.Error);

        // Never fetch an HTTP URL or an arbitrary bucket key, even if a legacy row contains one.
        var key = source.Value.KeyOrUrl;
        var prefix = $"official-exams/{source.Value.ShiftId:D}/{request.TicketId:D}/";
        if (!key.StartsWith(prefix, StringComparison.Ordinal) ||
            !key.EndsWith(".webm", StringComparison.OrdinalIgnoreCase) ||
            key.Length <= prefix.Length + 5 ||
            key[prefix.Length..^5].Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('_' or '-')))
        {
            return Result<Stream>.Failure("NOT_FOUND: Không có bản ghi âm phù hợp với bài thi này.");
        }

        try
        {
            // FileStreamResult disposes the owned R2 response after streaming, including on disconnect.
            var stream = await storage.OpenReadStreamAsync(key, cancellationToken);
            return Result<Stream>.Success(stream);
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            return Result<Stream>.Failure("STORAGE_UNAVAILABLE: Tạm thời không tải được bản ghi âm.");
        }
    }
}
