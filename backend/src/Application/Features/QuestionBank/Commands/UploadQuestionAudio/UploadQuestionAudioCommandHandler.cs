using System;
using System.Buffers.Binary;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;

public sealed class UploadQuestionAudioCommandHandler
    : IRequestHandler<UploadQuestionAudioCommand, Result<UploadQuestionAudioResponseDto>>
{
    public const long MaxAudioBytes = 25 * 1024 * 1024;
    private static readonly TimeSpan PreviewUrlTtl = TimeSpan.FromMinutes(5);

    private readonly IStorageService? _storageService;
    private readonly IApplicationDbContext? _context;
    private readonly ILogger<UploadQuestionAudioCommandHandler> _logger;

    public UploadQuestionAudioCommandHandler(
        IStorageService? storageService = null,
        IApplicationDbContext? context = null,
        ILogger<UploadQuestionAudioCommandHandler>? logger = null)
    {
        _storageService = storageService;
        _context = context;
        _logger = logger ?? NullLogger<UploadQuestionAudioCommandHandler>.Instance;
    }

    public async Task<Result<UploadQuestionAudioResponseDto>> Handle(
        UploadQuestionAudioCommand request,
        CancellationToken cancellationToken)
    {
        if (_context is null)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "FORBIDDEN: Không thể xác thực quyền tải lên âm thanh câu hỏi.");
        }

        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "FORBIDDEN: Thiếu định danh người tải lên âm thanh câu hỏi.");
        }

        var claimedRole = request.ActorRole.Trim();
        if (!string.Equals(claimedRole, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(claimedRole, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
        {
            return Result<UploadQuestionAudioResponseDto>.Failure("FORBIDDEN: Không có quyền tải âm thanh cho câu hỏi.");
        }

        var actor = await _context.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);
        if (actor is null || !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<UploadQuestionAudioResponseDto>.Failure("FORBIDDEN: Tài khoản không hợp lệ hoặc đã bị khóa.");
        }

        if (!request.CourseId.HasValue || request.CourseId.Value == Guid.Empty)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "VALIDATION: COURSE_ID_REQUIRED: Bắt buộc cung cấp mã môn học (courseId) hợp lệ khi tải lên âm thanh câu hỏi.");
        }

        var courseId = request.CourseId.Value;
        var courseExists = await _context.Courses.AsNoTracking()
            .AnyAsync(c => c.Id == courseId && c.IsActive, cancellationToken);
        if (!courseExists)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        var canAccessCourse = await QuestionCourseAccess
            .AllowedCourseIds(_context, actor.Role, actor.Id)
            .ContainsAsync(courseId, cancellationToken);
        if (!canAccessCourse)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure("FORBIDDEN: Bạn không phụ trách môn học này.");
        }

        if (request.FileStream is null || request.FileSizeBytes <= 0)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "BAD_REQUEST: Không tìm thấy tệp âm thanh hoặc tệp rỗng.");
        }

        if (request.FileSizeBytes > MaxAudioBytes)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "PAYLOAD_TOO_LARGE: Dung lượng tệp âm thanh vượt quá giới hạn tối đa 25MB.");
        }

        byte[] bytes;
        using (var memoryStream = new MemoryStream())
        {
            if (request.FileStream.CanSeek)
            {
                request.FileStream.Position = 0;
            }

            var buffer = new byte[81920];
            long totalRead = 0;
            var maxBytesToRead = MaxAudioBytes + 1;

            while (totalRead < maxBytesToRead)
            {
                var remaining = (int)Math.Min(buffer.Length, maxBytesToRead - totalRead);
                var read = await request.FileStream.ReadAsync(buffer.AsMemory(0, remaining), cancellationToken);
                if (read == 0)
                {
                    break;
                }

                memoryStream.Write(buffer, 0, read);
                totalRead += read;
            }

            if (totalRead > MaxAudioBytes)
            {
                return Result<UploadQuestionAudioResponseDto>.Failure(
                    "PAYLOAD_TOO_LARGE: Dung lượng tệp âm thanh vượt quá giới hạn tối đa 25MB.");
            }

            bytes = memoryStream.ToArray();
        }

        if (bytes.Length == 0)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "BAD_REQUEST: Không tìm thấy tệp âm thanh hoặc tệp rỗng.");
        }

        if (bytes.Length > MaxAudioBytes)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "PAYLOAD_TOO_LARGE: Dung lượng tệp âm thanh vượt quá giới hạn tối đa 25MB.");
        }

        var (canonicalExt, canonicalMime) = DetectAudioFormat(bytes);
        if (canonicalExt is null || canonicalMime is null)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "UNSUPPORTED_AUDIO_MEDIA_TYPE: Định dạng tệp âm thanh không được hỗ trợ. Hệ thống chỉ chấp nhận WebM, MP3, WAV, OGG, MP4/M4A hoặc FLAC hợp lệ.");
        }

        if (_storageService is null)
        {
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 riêng tư chưa được cấu hình.");
        }

        var objectKey = $"exam-media/questions/{courseId:D}/{Guid.NewGuid():N}{canonicalExt}";

        string storedKey;
        StoragePresignedDownloadResult presigned;
        try
        {
            using var uploadStream = new MemoryStream(bytes);
            storedKey = await _storageService.UploadFileAsync(uploadStream, objectKey, canonicalMime);
            presigned = await _storageService.CreatePresignedDownloadUrlAsync(storedKey, PreviewUrlTtl, cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException && IsStorageUnavailableException(ex))
        {
            _logger.LogWarning(ex, "Dịch vụ lưu trữ R2 chưa được cấu hình hoặc tạm thời không khả dụng khi tải âm thanh câu hỏi cho môn {CourseId}.", courseId);
            return Result<UploadQuestionAudioResponseDto>.Failure(
                "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 riêng tư hiện không khả dụng hoặc chưa được cấu hình.");
        }

        _logger.LogInformation(
            "Đã tải âm thanh ngữ liệu câu hỏi lên R2 private tại {ObjectKey} ({ContentType}, {SizeBytes} bytes).",
            storedKey,
            canonicalMime,
            bytes.Length);

        return Result<UploadQuestionAudioResponseDto>.Success(new UploadQuestionAudioResponseDto(
            storedKey,
            presigned.DownloadUrl,
            presigned.ExpiresAt,
            canonicalMime,
            bytes.Length));
    }

    public static (string? Extension, string? ContentType) DetectAudioFormat(ReadOnlySpan<byte> bytes)
    {
        // WebM / EBML: 1A 45 DF A3
        if (bytes.Length >= 4
            && bytes[0] == 0x1A
            && bytes[1] == 0x45
            && bytes[2] == 0xDF
            && bytes[3] == 0xA3)
        {
            return (".webm", "audio/webm");
        }

        // MP3: ID3v2 header (10 bytes: "ID3", version < 0xFF, revision < 0xFF, 4 synchsafe size bytes < 0x80)
        // or strict MPEG Layer III frame sync
        // (11 sync bits, valid MPEG version != 01, Layer III == 01, valid bitrate != 0000/1111, valid sample rate != 11)
        if ((bytes.Length >= 10
                && bytes[0] == 0x49
                && bytes[1] == 0x44
                && bytes[2] == 0x33
                && bytes[3] < 0xFF
                && bytes[4] < 0xFF
                && (bytes[6] & 0x80) == 0
                && (bytes[7] & 0x80) == 0
                && (bytes[8] & 0x80) == 0
                && (bytes[9] & 0x80) == 0)
            || (bytes.Length >= 4
                && bytes[0] == 0xFF
                && (bytes[1] & 0xE0) == 0xE0
                && (bytes[1] & 0x18) != 0x08
                && (bytes[1] & 0x06) == 0x02
                && (bytes[2] & 0xF0) != 0x00
                && (bytes[2] & 0xF0) != 0xF0
                && (bytes[2] & 0x0C) != 0x0C))
        {
            return (".mp3", "audio/mpeg");
        }

        // WAV: RIFF....WAVE
        if (bytes.Length >= 12
            && bytes[0] == 0x52
            && bytes[1] == 0x49
            && bytes[2] == 0x46
            && bytes[3] == 0x46
            && bytes[8] == 0x57
            && bytes[9] == 0x41
            && bytes[10] == 0x56
            && bytes[11] == 0x45)
        {
            return (".wav", "audio/wav");
        }

        // OGG: OggS
        if (bytes.Length >= 4
            && bytes[0] == 0x4F
            && bytes[1] == 0x67
            && bytes[2] == 0x67
            && bytes[3] == 0x53)
        {
            return (".ogg", "audio/ogg");
        }

        // MP4 / M4A: ISO BMFF ftyp box (big-endian box size >= 12 và <= độ dài tệp, "ftyp", audio-safe major brand)
        if (bytes.Length >= 12
            && bytes[4] == 0x66
            && bytes[5] == 0x74
            && bytes[6] == 0x79
            && bytes[7] == 0x70
            && IsAllowedMp4AudioBrand(bytes.Slice(8, 4)))
        {
            var ftypBoxSize = BinaryPrimitives.ReadUInt32BigEndian(bytes[..4]);
            if (ftypBoxSize >= 12 && ftypBoxSize <= (uint)bytes.Length)
            {
                return (".m4a", "audio/mp4");
            }
        }

        // FLAC: fLaC
        if (bytes.Length >= 4
            && bytes[0] == 0x66
            && bytes[1] == 0x4C
            && bytes[2] == 0x61
            && bytes[3] == 0x43)
        {
            return (".flac", "audio/flac");
        }

        return (null, null);
    }

    private static bool IsAllowedMp4AudioBrand(ReadOnlySpan<byte> majorBrand) =>
        majorBrand.SequenceEqual("M4A "u8)
        || majorBrand.SequenceEqual("M4B "u8)
        || majorBrand.SequenceEqual("mp42"u8)
        || majorBrand.SequenceEqual("isom"u8)
        || majorBrand.SequenceEqual("iso2"u8)
        || majorBrand.SequenceEqual("mp41"u8)
        || majorBrand.SequenceEqual("dash"u8);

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
