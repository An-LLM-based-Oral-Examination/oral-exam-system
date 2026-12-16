using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;

public sealed record OfficialExamAudioStreamResponse(
    MemoryStream Stream,
    string ContentType,
    string? AudioHashSha256);

public sealed record GetOfficialExamAudioStreamQuery(
    Guid ActorUserId,
    Guid TicketId,
    Guid? SubmissionId = null) : IRequest<Result<OfficialExamAudioStreamResponse>>;

public sealed class GetOfficialExamAudioStreamQueryHandler(
    IApplicationDbContext context,
    IStorageService? storageService = null,
    ILogger<GetOfficialExamAudioStreamQueryHandler>? logger = null)
    : IRequestHandler<GetOfficialExamAudioStreamQuery, Result<OfficialExamAudioStreamResponse>>
{
    public const long MaxDirectStreamBytes = 50L * 1024L * 1024L;

    // Giới hạn số luồng tải đồng thời từ R2 về RAM để bảo vệ máy chủ VPS 6 GB RAM.
    private static readonly SemaphoreSlim StreamBulkhead = new(16, 16);

    private static readonly HashSet<string> AllowedAudioMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "audio/webm",
        "audio/wav",
        "audio/ogg",
        "audio/mpeg",
        "audio/mp4",
        "audio/aac",
        "audio/flac"
    };

    public async Task<Result<OfficialExamAudioStreamResponse>> Handle(
        GetOfficialExamAudioStreamQuery request,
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
            return Result<OfficialExamAudioStreamResponse>.Failure(resolved.Error);
        }

        var target = resolved.Value;
        var objectKey = target.RawKeyOrUrl;

        if (Uri.TryCreate(objectKey, UriKind.Absolute, out _))
        {
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "UNPROCESSABLE: Chỉ hỗ trợ phát luồng trực tiếp cho tệp ghi âm lưu trên kho R2 nội bộ.");
        }

        var canonicalPrefix = $"official-exams/{target.ShiftId:D}/{request.TicketId:D}/";
        var compactPrefix = $"official-exams/{target.ShiftId:N}/{request.TicketId:N}/";
        var matchedPrefix = objectKey.StartsWith(canonicalPrefix, StringComparison.Ordinal)
            ? canonicalPrefix
            : objectKey.StartsWith(compactPrefix, StringComparison.Ordinal)
                ? compactPrefix
                : null;
        if (matchedPrefix is null
            || objectKey.Contains("..", StringComparison.Ordinal)
            || objectKey.Contains('\\'))
        {
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "NOT_FOUND: Không có bản ghi âm phù hợp với bài thi này.");
        }

        var fileNamePart = objectKey[matchedPrefix.Length..];
        var ext = Path.GetExtension(fileNamePart);
        var stem = Path.GetFileNameWithoutExtension(fileNamePart);
        if (string.IsNullOrEmpty(stem)
            || fileNamePart.Contains('/')
            || ext is not (".webm" or ".wav" or ".ogg" or ".mp3" or ".mp4" or ".m4a" or ".aac" or ".flac")
            || stem.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('_' or '-')))
        {
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "NOT_FOUND: Không có bản ghi âm phù hợp với bài thi này.");
        }

        if (storageService is null)
        {
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "UNPROCESSABLE: Dịch vụ kho lưu trữ âm thanh R2 chưa được cấu hình.");
        }

        await StreamBulkhead.WaitAsync(cancellationToken);
        MemoryStream? buffer = null;
        try
        {
            var metadata = await storageService.GetObjectMetadataAsync(objectKey, cancellationToken);
            if (metadata is null)
            {
                return Result<OfficialExamAudioStreamResponse>.Failure(
                    "NOT_FOUND: Không tìm thấy tệp ghi âm trên kho lưu trữ R2.");
            }

            if (metadata.ContentLength > MaxDirectStreamBytes)
            {
                return Result<OfficialExamAudioStreamResponse>.Failure(
                    "UNPROCESSABLE: Tệp ghi âm vượt quá giới hạn phát luồng trực tiếp (50 MB).");
            }

            await using var sourceStream = await storageService.OpenReadStreamAsync(objectKey, cancellationToken);
            var initialCapacity = metadata.ContentLength is > 0 and <= int.MaxValue ? (int)metadata.ContentLength : 0;
            buffer = new MemoryStream(initialCapacity);

            var chunk = new byte[81920];
            long totalRead = 0;
            while (true)
            {
                var read = await sourceStream.ReadAsync(chunk.AsMemory(0, chunk.Length), cancellationToken);
                if (read == 0)
                {
                    break;
                }

                totalRead += read;
                if (totalRead > MaxDirectStreamBytes)
                {
                    buffer.Dispose();
                    buffer = null;
                    return Result<OfficialExamAudioStreamResponse>.Failure(
                        "UNPROCESSABLE: Tệp ghi âm vượt quá giới hạn phát luồng trực tiếp (50 MB).");
                }

                buffer.Write(chunk, 0, read);
            }

            // Đọc header trực tiếp từ buffer hiện có (trong helper đồng bộ để tránh ref local trong async C# 12), không gọi ToArray().
            var contentType = DetectAudioContentType(buffer, metadata.ContentType);

            buffer.Position = 0;
            var resultStream = buffer;
            buffer = null;

            return Result<OfficialExamAudioStreamResponse>.Success(
                new OfficialExamAudioStreamResponse(
                    resultStream,
                    contentType,
                    target.AudioHashSha256));
        }
        catch (FileNotFoundException)
        {
            buffer?.Dispose();
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "NOT_FOUND: Không tìm thấy tệp ghi âm trên kho lưu trữ R2.");
        }
        catch (Exception ex) when (ex is InvalidOperationException or NotSupportedException)
        {
            buffer?.Dispose();
            logger?.LogWarning(ex, "Không thể phát luồng âm thanh trực tiếp cho vé {TicketId}.", request.TicketId);
            return Result<OfficialExamAudioStreamResponse>.Failure(
                "UNPROCESSABLE: Không thể tải luồng âm thanh từ kho lưu trữ lúc này. Vui lòng thử lại sau.");
        }
        catch
        {
            buffer?.Dispose();
            throw;
        }
        finally
        {
            StreamBulkhead.Release();
        }
    }

    private static string DetectAudioContentType(MemoryStream buffer, string? metadataContentType)
    {
        var headerSpan = buffer.TryGetBuffer(out var segment)
            ? segment.AsSpan(0, Math.Min(segment.Count, 16))
            : ReadOnlySpan<byte>.Empty;
        return DetectAudioContentType(headerSpan, metadataContentType);
    }

    internal static string DetectAudioContentType(ReadOnlySpan<byte> bytes, string? metadataContentType)
    {
        if (bytes.Length >= 12
            && bytes[0] == (byte)'R' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F' && bytes[3] == (byte)'F'
            && bytes[8] == (byte)'W' && bytes[9] == (byte)'A' && bytes[10] == (byte)'V' && bytes[11] == (byte)'E')
        {
            return "audio/wav";
        }

        if (bytes.Length >= 4
            && bytes[0] == 0x1A && bytes[1] == 0x45 && bytes[2] == 0xDF && bytes[3] == 0xA3)
        {
            return "audio/webm";
        }

        if (bytes.Length >= 4
            && bytes[0] == (byte)'O' && bytes[1] == (byte)'g' && bytes[2] == (byte)'g' && bytes[3] == (byte)'S')
        {
            return "audio/ogg";
        }

        if (bytes.Length >= 8
            && bytes[4] == (byte)'f' && bytes[5] == (byte)'t' && bytes[6] == (byte)'y' && bytes[7] == (byte)'p')
        {
            return "audio/mp4";
        }

        if ((bytes.Length >= 3 && bytes[0] == (byte)'I' && bytes[1] == (byte)'D' && bytes[2] == (byte)'3')
            || (bytes.Length >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0))
        {
            return "audio/mpeg";
        }

        if (!string.IsNullOrWhiteSpace(metadataContentType))
        {
            var cleaned = metadataContentType.Split(';', 2)[0].Trim().ToLowerInvariant();
            if (AllowedAudioMimeTypes.Contains(cleaned))
            {
                return cleaned;
            }
        }

        return "audio/webm";
    }
}
