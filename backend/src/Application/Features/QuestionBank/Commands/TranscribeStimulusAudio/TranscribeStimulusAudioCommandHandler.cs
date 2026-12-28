using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.Commands.UploadQuestionAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;

public sealed class TranscribeStimulusAudioCommandHandler
    : IRequestHandler<TranscribeStimulusAudioCommand, Result<TranscribeStimulusAudioResponseDto>>
{
    private const string QuestionAudioPrefix = "exam-media/questions/";

    private readonly IApplicationDbContext _context;
    private readonly IStorageService? _storageService;
    private readonly ISpeechToTextService? _speechToTextService;
    private readonly ILogger<TranscribeStimulusAudioCommandHandler> _logger;

    public TranscribeStimulusAudioCommandHandler(
        IApplicationDbContext context,
        IStorageService? storageService = null,
        ISpeechToTextService? speechToTextService = null,
        ILogger<TranscribeStimulusAudioCommandHandler>? logger = null)
    {
        _context = context ?? throw new ArgumentNullException(nameof(context));
        _storageService = storageService;
        _speechToTextService = speechToTextService;
        _logger = logger ?? NullLogger<TranscribeStimulusAudioCommandHandler>.Instance;
    }

    public async Task<Result<TranscribeStimulusAudioResponseDto>> Handle(
        TranscribeStimulusAudioCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty || string.IsNullOrWhiteSpace(request.ActorRole))
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "FORBIDDEN: Thiếu định danh người thực hiện gỡ băng âm thanh ngữ liệu.");
        }

        var claimedRole = request.ActorRole.Trim();
        if (!string.Equals(claimedRole, UserRole.Lecturer, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(claimedRole, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giảng viên ('lecturer') hoặc Trưởng Bộ Môn ('department_head') mới được phép gỡ băng âm thanh ngữ liệu.");
        }

        var actor = await _context.Users.AsNoTracking()
            .Where(u => u.Id == request.ActorUserId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(cancellationToken);
        if (actor is null || !string.Equals(actor.Role, claimedRole, StringComparison.OrdinalIgnoreCase))
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "FORBIDDEN: Tài khoản không hợp lệ hoặc đã bị khóa.");
        }

        if (request.CourseId == Guid.Empty)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "VALIDATION: COURSE_ID_REQUIRED: Bắt buộc cung cấp mã môn học (courseId) hợp lệ.");
        }

        var course = await _context.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);
        if (course is null)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học tương ứng hoặc môn học đã bị khóa.");
        }

        var hasCourseAccess = await QuestionCourseAccess
            .AllowedCourseIds(_context, actor.Role, actor.Id)
            .ContainsAsync(course.Id, cancellationToken);
        if (!hasCourseAccess)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                actor.Role == UserRole.DepartmentHead
                    ? "FORBIDDEN: Trưởng bộ môn không phụ trách môn học này."
                    : "FORBIDDEN: Giảng viên chưa được phân công phụ trách môn học này.");
        }

        var (normalizedKey, keyError) = ValidateCourseAudioKey(request.AudioObjectKey, course.Id);
        if (keyError is not null || normalizedKey is null)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(keyError!);
        }

        if (_storageService is null)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 riêng tư chưa được cấu hình.");
        }

        byte[] audioBytes;
        string canonicalExt;
        try
        {
            var metadata = await _storageService.GetObjectMetadataAsync(normalizedKey, cancellationToken);
            if (metadata is null)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Không tìm thấy tệp âm thanh ngữ liệu trên kho lưu trữ R2.");
            }

            if (metadata.ContentLength > UploadQuestionAudioCommandHandler.MaxAudioBytes)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "PAYLOAD_TOO_LARGE: Dung lượng tệp âm thanh vượt quá giới hạn tối đa 25MB.");
            }

            await using var sourceStream = await _storageService.OpenReadStreamAsync(normalizedKey, cancellationToken);
            if (sourceStream is null)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Không tìm thấy tệp âm thanh ngữ liệu trên kho lưu trữ R2.");
            }

            if (sourceStream.CanSeek)
            {
                sourceStream.Position = 0;
            }

            using var memoryStream = new MemoryStream();
            var buffer = new byte[81920];
            long totalRead = 0;
            var maxBytesToRead = UploadQuestionAudioCommandHandler.MaxAudioBytes + 1;

            while (totalRead < maxBytesToRead)
            {
                var remaining = (int)Math.Min(buffer.Length, maxBytesToRead - totalRead);
                var read = await sourceStream.ReadAsync(buffer.AsMemory(0, remaining), cancellationToken);
                if (read == 0)
                {
                    break;
                }

                memoryStream.Write(buffer, 0, read);
                totalRead += read;
            }

            if (totalRead > UploadQuestionAudioCommandHandler.MaxAudioBytes)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "PAYLOAD_TOO_LARGE: Dung lượng tệp âm thanh vượt quá giới hạn tối đa 25MB.");
            }

            audioBytes = memoryStream.ToArray();
            if (audioBytes.Length == 0)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "VALIDATION: UNSUPPORTED_AUDIO_MEDIA_TYPE: Tệp âm thanh ngữ liệu rỗng hoặc không hợp lệ.");
            }

            var (detectedExt, detectedMime) = UploadQuestionAudioCommandHandler.DetectAudioFormat(audioBytes);
            if (detectedExt is null || detectedMime is null)
            {
                return Result<TranscribeStimulusAudioResponseDto>.Failure(
                    "VALIDATION: UNSUPPORTED_AUDIO_MEDIA_TYPE: Định dạng tệp âm thanh không được hỗ trợ. Hệ thống chỉ chấp nhận WebM, MP3, WAV, OGG, MP4/M4A hoặc FLAC hợp lệ.");
            }

            canonicalExt = detectedExt;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (IsNotFoundStorageException(ex))
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "NOT_FOUND: QUESTION_AUDIO_NOT_FOUND: Không tìm thấy tệp âm thanh ngữ liệu trên kho lưu trữ R2.");
        }
        catch (Exception ex) when (IsStorageUnavailableException(ex))
        {
            _logger.LogWarning(ex, "Dịch vụ lưu trữ R2 tạm thời không khả dụng khi đọc âm thanh {ObjectKey}.", normalizedKey);
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 riêng tư hiện không khả dụng hoặc chưa được cấu hình.");
        }

        if (_speechToTextService is null)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "SERVICE_UNAVAILABLE: STT_UNAVAILABLE: Dịch vụ gỡ băng âm thanh chưa được cấu hình.");
        }

        var vocabularyHint = SpeechCourseLanguage.IsEnglishAcademicCourse(course.AcademicProgram?.Code, course.Code)
            ? SpeechCourseLanguage.EnglishHint
            : $"{course.Code} - {course.Name}";

        var fileName = Path.ChangeExtension(Path.GetFileName(normalizedKey), canonicalExt);
        SpeechTranscriptionResult detailed;
        try
        {
            using var sttStream = new MemoryStream(audioBytes, writable: false);
            detailed = await _speechToTextService.TranscribeDetailedAsync(
                sttStream,
                fileName,
                vocabularyHint,
                cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Gỡ băng âm thanh ngữ liệu thất bại cho tệp {ObjectKey}.", normalizedKey);
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "SERVICE_UNAVAILABLE: STT_UNAVAILABLE: Dịch vụ gỡ băng âm thanh tạm thời không khả dụng. Vui lòng thử lại sau.");
        }

        if (detailed is null)
        {
            return Result<TranscribeStimulusAudioResponseDto>.Failure(
                "SERVICE_UNAVAILABLE: STT_UNAVAILABLE: Dịch vụ gỡ băng âm thanh không trả về kết quả.");
        }

        return Result<TranscribeStimulusAudioResponseDto>.Success(new TranscribeStimulusAudioResponseDto(
            course.Id,
            normalizedKey,
            detailed.Text?.Trim() ?? string.Empty,
            detailed.RawText?.Trim() ?? string.Empty,
            detailed.Provider ?? string.Empty,
            detailed.UsedFallback,
            detailed.ConfidenceScore));
    }

    internal static (string? NormalizedKey, string? Error) ValidateCourseAudioKey(string? rawKey, Guid courseId)
    {
        if (string.IsNullOrWhiteSpace(rawKey))
        {
            return (null,
                "VALIDATION: INVALID_AUDIO_OBJECT_KEY: Khóa tệp âm thanh (audioObjectKey) không được để trống.");
        }

        var trimmed = rawKey.Trim();
        if (trimmed.StartsWith("/", StringComparison.Ordinal)
            || trimmed.Contains("..", StringComparison.Ordinal)
            || trimmed.Contains('\\'))
        {
            return (null,
                "VALIDATION: INVALID_AUDIO_OBJECT_KEY: Khóa tệp âm thanh (audioObjectKey) chứa ký tự hoặc đường dẫn không hợp lệ.");
        }

        if (trimmed.StartsWith(QuestionAudioPrefix, StringComparison.Ordinal))
        {
            var remainder = trimmed[QuestionAudioPrefix.Length..];
            var slashIndex = remainder.IndexOf('/');
            if (slashIndex > 0)
            {
                var courseSegment = remainder[..slashIndex];
                if (Guid.TryParse(courseSegment, out var parsedCourseId) && parsedCourseId != courseId)
                {
                    return (null,
                        "FORBIDDEN: INVALID_AUDIO_OBJECT_KEY: Khóa tệp âm thanh thuộc môn học khác; bạn không có quyền truy cập.");
                }
            }
        }

        var (normalizedKey, errCode, errMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(trimmed, courseId);
        if (errCode is not null || normalizedKey is null)
        {
            return (null, $"VALIDATION: {errCode ?? "INVALID_AUDIO_OBJECT_KEY"}: {errMsg}");
        }

        return (normalizedKey, null);
    }

    internal static bool IsNotFoundStorageException(Exception exception)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is FileNotFoundException)
            {
                return true;
            }

            var type = current.GetType();
            if (string.Equals(type.FullName, "Amazon.S3.AmazonS3Exception", StringComparison.Ordinal))
            {
                var statusCode = type.GetProperty("StatusCode")?.GetValue(current) as HttpStatusCode?;
                var errorCode = type.GetProperty("ErrorCode")?.GetValue(current) as string;
                if (statusCode == HttpStatusCode.NotFound
                    || string.Equals(errorCode, "NoSuchKey", StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    internal static bool IsStorageUnavailableException(Exception exception)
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
