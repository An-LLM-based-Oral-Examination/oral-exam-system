using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Helpers;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.Speech;
using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

namespace OralExamination.Application.Features.Practice.Commands.UploadAudioPractice;

public sealed class UploadAudioPracticeCommandHandler : IRequestHandler<UploadAudioPracticeCommand, Result<UploadAudioPracticeResponse>>
{
    private readonly ISpeechToTextService _speechToTextService;
    private readonly IApplicationDbContext? _context;

    public UploadAudioPracticeCommandHandler(
        ISpeechToTextService speechToTextService,
        IApplicationDbContext? context = null)
    {
        _speechToTextService = speechToTextService;
        _context = context;
    }

    public async Task<Result<UploadAudioPracticeResponse>> Handle(UploadAudioPracticeCommand request, CancellationToken cancellationToken)
    {
        if (request.FileStream == null)
        {
            return Result<UploadAudioPracticeResponse>.Failure("File ghi âm không hợp lệ hoặc rỗng.");
        }

        if (request.FileStream.CanSeek && request.FileStream.Length == 0)
        {
            return Result<UploadAudioPracticeResponse>.Failure("File ghi âm không hợp lệ hoặc rỗng.");
        }

        Stream streamToTranscribe = request.FileStream;
        MemoryStream? bufferStream = null;
        bool isUnverifiedSpoofedStream = false;
        bool isVoiceOnly = false;

        try
        {
            if (!request.FileStream.CanSeek)
            {
                bufferStream = new MemoryStream();
                await request.FileStream.CopyToAsync(bufferStream, cancellationToken);
                if (bufferStream.Length == 0)
                {
                    return Result<UploadAudioPracticeResponse>.Failure("File ghi âm không hợp lệ hoặc rỗng.");
                }
                bufferStream.Position = 0;
                streamToTranscribe = bufferStream;
            }
            else if (request.FileStream.Position != 0)
            {
                request.FileStream.Position = 0;
            }

            long streamLength = streamToTranscribe.CanSeek ? streamToTranscribe.Length : 0;
            bool hasRealAudioHeader = true;
            if (streamToTranscribe.CanSeek && streamLength >= 256)
            {
                var headerBuffer = new byte[256];
                streamToTranscribe.Position = 0;
                int bytesRead = streamToTranscribe.Read(headerBuffer, 0, 256);
                streamToTranscribe.Position = 0;
                hasRealAudioHeader = TranscriptHelper.HasRealAudioContainerHeader(System.MemoryExtensions.AsSpan(headerBuffer, 0, bytesRead));
            }
            isUnverifiedSpoofedStream = streamLength >= 256 && !hasRealAudioHeader;

            // Bóc băng Whisper STT trực tiếp dạng stream (không lưu R2, không hash SHA-256 cho MF-01/02)
            System.Exception? sttException = null;
            string? transcript = null;
            SpeechTranscriptionResult? detailed = null;

            var sanitizedVocabularyHint = SpeechVocabularyHintSanitizer.Sanitize(request.VocabularyHint);
            if (_context is not null && request.SessionId is { } sessionId && sessionId != Guid.Empty)
            {
                var sessionQuery = _context.PracticeSessions
                    .AsNoTracking()
                    .Where(session => session.Id == sessionId);
                if (request.ActorUserId is { } studentId && studentId != Guid.Empty)
                {
                    sessionQuery = sessionQuery.Where(session => session.StudentId == studentId);
                }

                var sessionCourse = await sessionQuery
                    .Select(session => new
                    {
                        ProgramCode = session.Course == null || session.Course.AcademicProgram == null
                            ? null
                            : session.Course.AcademicProgram.Code,
                        CourseCode = session.Course == null ? null : session.Course.Code,
                        ExamInputMode = session.Course == null ? null : session.Course.ExamInputMode
                    })
                    .FirstOrDefaultAsync(cancellationToken);

                isVoiceOnly = CourseLearningPolicyHelper.IsVoiceOnly(sessionCourse?.ExamInputMode);

                if (request.ActorUserId is { } verifiedStudentId && verifiedStudentId != Guid.Empty)
                {
                    if (SpeechCourseLanguage.UsesEnglishStt(sessionCourse?.ProgramCode, sessionCourse?.CourseCode))
                    {
                        sanitizedVocabularyHint = SpeechCourseLanguage.EnglishHint;
                    }
                    else if (SpeechCourseLanguage.IsEnglishHint(sanitizedVocabularyHint))
                    {
                        sanitizedVocabularyHint = null;
                    }
                }
            }

            try
            {
                detailed = await _speechToTextService.TranscribeDetailedAsync(
                    streamToTranscribe,
                    request.FileName,
                    sanitizedVocabularyHint,
                    cancellationToken);
                transcript = detailed?.Text;

                // Chỉ dự phòng gọi TranscribeAudioAsync khi TranscribeDetailedAsync trả về null (trường hợp Moq unit test chưa cấu hình).
                // Tuyệt đối không gọi STT lần 2 khi audio im lặng/nhiễu đã được TranscribeDetailedAsync trả về chuỗi rỗng.
                if (detailed is null && string.IsNullOrWhiteSpace(transcript))
                {
                    if (streamToTranscribe.CanSeek)
                    {
                        streamToTranscribe.Position = 0;
                    }
                    transcript = await _speechToTextService.TranscribeAudioAsync(streamToTranscribe, request.FileName, cancellationToken);
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (System.Exception ex)
            {
                sttException = ex;
            }

            var normalizedServer = !string.IsNullOrWhiteSpace(transcript)
                ? TranscriptHelper.NormalizeOrFallback(transcript, _speechToTextService.NormalizeTranscript(transcript))
                : string.Empty;
            var normalizedClient = !string.IsNullOrWhiteSpace(request.ClientTranscript)
                ? TranscriptHelper.NormalizeOrFallback(request.ClientTranscript, _speechToTextService.NormalizeTranscript(request.ClientTranscript))
                : string.Empty;

            // Luôn ưu tiên tuyệt đối kết quả từ AI Server STT (Whisper / Gemini) nếu khác rỗng.
            // Tuyệt đối không để ClientTranscript ghi đè khi Server STT đã xác nhận im lặng/nhiễu.
            if (!string.IsNullOrWhiteSpace(normalizedServer))
            {
                TranscriptHelper.RegisterVerifiedTranscript(normalizedServer, request.ActorUserId);
                await TryRefreshSessionActivityAsync(request, cancellationToken);
                return Result<UploadAudioPracticeResponse>.Success(
                    new UploadAudioPracticeResponse(Transcript: normalizedServer));
            }

            if (!string.IsNullOrWhiteSpace(normalizedClient) &&
                !TranscriptHelper.IsServerConfirmedSilence(detailed, sttException) &&
                ((!isVoiceOnly && !isUnverifiedSpoofedStream) || TranscriptHelper.IsVerifiedServerTranscript(normalizedClient, request.ActorUserId)))
            {
                await TryRefreshSessionActivityAsync(request, cancellationToken);
                return Result<UploadAudioPracticeResponse>.Success(
                    new UploadAudioPracticeResponse(Transcript: normalizedClient));
            }

            if (sttException != null)
            {
                var prefix = SpeechUpstreamErrorClassifier.ClassifyPrefix(sttException, cancellationToken);
                var message = $"Lỗi khi bóc băng âm thanh: {sttException.Message}";
                return Result<UploadAudioPracticeResponse>.Failure(prefix is null ? message : $"{prefix} {message}");
            }

            return Result<UploadAudioPracticeResponse>.Failure("Không nhận diện được giọng nói rõ ràng (hoặc chỉ có tiếng ồn nền). Vui lòng nói gần microphone hơn và thử lại.");
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (System.Exception ex)
        {
            if (!string.IsNullOrWhiteSpace(request.ClientTranscript))
            {
                var normalized = _speechToTextService.NormalizeTranscript(request.ClientTranscript);
                var finalTranscript = TranscriptHelper.NormalizeOrFallback(request.ClientTranscript, normalized);

                if (!string.IsNullOrWhiteSpace(finalTranscript) &&
                    ((!isVoiceOnly && !isUnverifiedSpoofedStream) || TranscriptHelper.IsVerifiedServerTranscript(finalTranscript, request.ActorUserId)))
                {
                    await TryRefreshSessionActivityAsync(request, cancellationToken);
                    return Result<UploadAudioPracticeResponse>.Success(
                        new UploadAudioPracticeResponse(Transcript: finalTranscript));
                }
            }

            var prefix = SpeechUpstreamErrorClassifier.ClassifyPrefix(ex, cancellationToken);
            var message = $"Lỗi khi bóc băng âm thanh: {ex.Message}";
            return Result<UploadAudioPracticeResponse>.Failure(prefix is null ? message : $"{prefix} {message}");
        }
        finally
        {
            bufferStream?.Dispose();
        }
    }

    private async Task TryRefreshSessionActivityAsync(UploadAudioPracticeCommand request, CancellationToken cancellationToken)
    {
        if (_context is null ||
            !request.SessionId.HasValue || request.SessionId.Value == Guid.Empty ||
            !request.ActorUserId.HasValue || request.ActorUserId.Value == Guid.Empty)
        {
            return;
        }

        var sessionId = request.SessionId.Value;
        var actorId = request.ActorUserId.Value;

        try
        {
            await _context.ExecutePracticeSessionMutationAsync(sessionId, async lockCt =>
            {
                var timeoutMinutes = await PracticeSessionTimeoutHelper.GetTimeoutMinutesAsync(_context, lockCt);
                var session = await _context.PracticeSessions
                    .FirstOrDefaultAsync(ps => ps.Id == sessionId, lockCt);

                if (session is null ||
                    session.StudentId != actorId ||
                    !string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }

                var utcNow = DateTime.UtcNow;
                if (PracticeSessionTimeoutHelper.IsTimedOut(session, timeoutMinutes, utcNow))
                {
                    return false;
                }

                session.LastActivityAt = utcNow;
                await _context.SaveChangesAsync(lockCt);
                return true;
            }, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            // Không làm gãy kết quả STT nếu không thể làm mới trạng thái session
        }
    }
}
