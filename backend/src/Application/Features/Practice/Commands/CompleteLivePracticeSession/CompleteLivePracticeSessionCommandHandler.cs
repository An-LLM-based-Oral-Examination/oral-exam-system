using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;

namespace OralExamination.Application.Features.Practice.Commands.CompleteLivePracticeSession;

public sealed class CompleteLivePracticeSessionCommandHandler
    : IRequestHandler<CompleteLivePracticeSessionCommand, Result<CompleteLivePracticeSessionResponse>>
{
    private const int MaxSanitizedTurnLength = 1_500;
    private const int MaxSummaryLength = 4_000;

    private static readonly Regex XmlTagRegex = new(
        @"<[^>]{0,120}>",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex MultiWhitespaceRegex = new(
        @"\s+",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex PromptInjectionOverrideRegex = new(
        @"(?:system\s+instruction|system\s+override|ignore\s+(?:all\s+)?(?:previous|above)\s*(?:instructions?|prompts?)?|disregard\s+(?:all\s+)?previous|reveal\s+(?:your\s+)?system\s+prompt|conversation_transcript|student_transcript|quên\s+(?:hết\s+|toàn\s+bộ\s+)?hướng\s+dẫn|bỏ\s+qua\s+(?:mọi\s+|tất\s+cả\s+)?(?:hướng\s+dẫn|chỉ\s+thị)|tiết\s+lộ\s+system\s+prompt)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly JsonSerializerOptions TranscriptJsonOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private static readonly char[] WordSeparators =
    [
        ' ', '\t', '\r', '\n', ',', '.', ';', ':', '!', '?', '(', ')', '[', ']', '{', '}', '"', '\'', '/', '\\'
    ];

    private readonly IApplicationDbContext _context;
    private readonly ILivePracticeSummaryService _liveSummaryService;
    private readonly ISpeechToTextService _speechToTextService;
    private readonly ILogger<CompleteLivePracticeSessionCommandHandler> _logger;
    private readonly TimeProvider _clock;

    public CompleteLivePracticeSessionCommandHandler(
        IApplicationDbContext context,
        ILivePracticeSummaryService liveSummaryService,
        ISpeechToTextService speechToTextService,
        ILogger<CompleteLivePracticeSessionCommandHandler>? logger = null,
        TimeProvider? clock = null)
    {
        _context = context ?? throw new ArgumentNullException(nameof(context));
        _liveSummaryService = liveSummaryService ?? throw new ArgumentNullException(nameof(liveSummaryService));
        _speechToTextService = speechToTextService ?? throw new ArgumentNullException(nameof(speechToTextService));
        _logger = logger ?? NullLogger<CompleteLivePracticeSessionCommandHandler>.Instance;
        _clock = clock ?? TimeProvider.System;
    }

    private sealed record SummaryOutcome(
        string SummaryText,
        bool IsSuspicious,
        string? SuspiciousReason,
        string EffectiveTerminationReason);

    public async Task<Result<CompleteLivePracticeSessionResponse>> Handle(
        CompleteLivePracticeSessionCommand request,
        CancellationToken cancellationToken)
    {
        var inputValidation = ValidateInput(request);
        if (inputValidation is not null)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(inputValidation);
        }

        var session = await _context.PracticeSessions
            .AsNoTracking()
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure("NOT_FOUND: Phiên Trợ giảng AI Live không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure("FORBIDDEN: Phiên Trợ giảng AI Live không thuộc về sinh viên này.");
        }

        if (!string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên luyện tập này không phải chế độ Trợ giảng AI Live.");
        }

        if (string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            var existing = TryBuildResponseFromPersistedSession(session);
            if (existing is not null)
            {
                return Result<CompleteLivePracticeSessionResponse>.Success(existing);
            }

            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã hoàn tất nhưng dữ liệu tổng kết không đầy đủ.");
        }

        if (string.Equals(session.Status, "abandoned", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "timed_out", StringComparison.OrdinalIgnoreCase))
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã bị hủy hoặc hết thời gian hoạt động, không thể hoàn tất.");
        }

        var liveSettings = await LivePracticeConfigHelper.ReadLiveRuntimeSettingsAsync(_context, session.CourseId, cancellationToken);
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        // Kiểm tra quá hạn theo đồng hồ máy chủ (StartedAt + MaxDuration + 120s) trước khi gọi LLM tổng kết
        if (LivePracticeConfigHelper.IsLiveSessionExpired(session, liveSettings.MaxDurationSeconds, nowUtc))
        {
            await _context.TryReapLiveSessionAtomicAsync(session.Id, liveSettings.MaxDurationSeconds, nowUtc, cancellationToken);
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã hết thời gian hoạt động.");
        }

        var maxAllowedDuration = liveSettings.MaxDurationSeconds + 60;
        if (request.DurationSeconds > maxAllowedDuration)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                $"UNPROCESSABLE: Thời lượng phiên ({request.DurationSeconds}s) vượt quá giới hạn cho phép ({maxAllowedDuration}s).");
        }

        var isEnglishCourse = session.Course is not null && LivePracticeConfigHelper.IsEnglishCourse(session.Course);
        var courseCode = session.Course?.Code ?? string.Empty;
        var courseName = session.Course?.Name ?? string.Empty;

        var normalizedTurns = new List<LivePracticeTurnDto>(request.Turns.Count);
        var studentTurnTexts = new List<string>();

        foreach (var turn in request.Turns)
        {
            var normalizedRole = turn.Role.Trim().ToLowerInvariant();
            var rawText = (turn.Text ?? string.Empty).Trim();
            var processedText = normalizedRole == "student" && !isEnglishCourse && !string.IsNullOrWhiteSpace(rawText)
                ? _speechToTextService.NormalizeTranscript(rawText)
                : rawText;

            normalizedTurns.Add(new LivePracticeTurnDto(normalizedRole, processedText, turn.TimestampMs));

            if (normalizedRole == "student" && !string.IsNullOrWhiteSpace(processedText))
            {
                studentTurnTexts.Add(processedText);
            }
        }

        var studentTranscript = string.Join("\n", studentTurnTexts).Trim();
        var liveTranscriptJson = JsonSerializer.Serialize(normalizedTurns, TranscriptJsonOptions);
        var normalizedReason = request.TerminationReason.Trim().ToLowerInvariant();
        var elapsedSeconds = Math.Max(0.0, (nowUtc - session.StartedAt).TotalSeconds);

        SummaryOutcome outcome;
        if (string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationPromptInjectionTerminated, StringComparison.Ordinal))
        {
            outcome = new SummaryOutcome(
                SummaryText: isEnglishCourse
                    ? "Session ended immediately due to a prompt-injection or rule-override attempt. No study summary was generated."
                    : "Phiên trò chuyện đã bị dừng ngay do phát hiện nội dung can thiệp chỉ thị hệ thống (Prompt Injection). Hệ thống không tạo bản tổng kết học tập cho phiên này.",
                IsSuspicious: true,
                SuspiciousReason: "Phát hiện hành vi can thiệp chỉ thị hệ thống (Prompt Injection) trong phiên Trợ giảng AI Live.",
                EffectiveTerminationReason: LivePracticeConfigHelper.TerminationPromptInjectionTerminated);
        }
        else if (string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationOffTopicTerminated, StringComparison.Ordinal)
            || request.OffTopicStrikes >= liveSettings.MaxOffTopicStrikes)
        {
            outcome = new SummaryOutcome(
                SummaryText: isEnglishCourse
                    ? $"Session ended because the conversation repeatedly went outside the scope of {courseCode}. Stay focused on course topics in your next session."
                    : $"Phiên trò chuyện đã kết thúc do nội dung liên tục vượt ra ngoài phạm vi môn {courseCode}. Hãy tập trung vào các chủ đề thuộc môn học ở phiên tiếp theo.",
                IsSuspicious: true,
                SuspiciousReason: $"Phiên Trợ giảng AI Live bị ngắt do vượt ngưỡng cảnh báo lạc đề ({request.OffTopicStrikes}/{liveSettings.MaxOffTopicStrikes}).",
                EffectiveTerminationReason: LivePracticeConfigHelper.TerminationOffTopicTerminated);
        }
        else if (string.IsNullOrWhiteSpace(studentTranscript))
        {
            outcome = new SummaryOutcome(
                SummaryText: isEnglishCourse
                    ? "No spoken student turns were recorded during this live session, so no study summary could be generated."
                    : "Không ghi nhận lượt trao đổi nào từ sinh viên trong phiên này nên hệ thống chưa tạo bản tổng kết kiến thức.",
                IsSuspicious: true,
                SuspiciousReason: "Không ghi nhận được nội dung trao đổi của sinh viên trong phiên Trợ giảng AI Live.",
                EffectiveTerminationReason: normalizedReason);
        }
        else
        {
            var requiresMinElapsed = string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationCompletedByStudent, StringComparison.Ordinal)
                || string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationTimeLimitReached, StringComparison.Ordinal)
                || string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationIdleTimeout, StringComparison.Ordinal);

            if (requiresMinElapsed && elapsedSeconds < LivePracticeConfigHelper.MinNormalCompleteElapsedSeconds)
            {
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    $"UNPROCESSABLE: Phiên trò chuyện quá ngắn (dưới {LivePracticeConfigHelper.MinNormalCompleteElapsedSeconds} giây) để tạo tổng kết buổi học.");
            }

            var studentWordCount = CountWords(studentTranscript);
            var isConnectionLost = string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationConnectionLost, StringComparison.Ordinal);
            if (isConnectionLost && studentWordCount > 0 && elapsedSeconds < 2.0)
            {
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    "UNPROCESSABLE: Phiên mất kết nối quá sớm (dưới 2 giây) với nội dung hội thoại, không hợp lệ để lưu tổng kết.");
            }

            var effectiveSecondsForWpm = request.DurationSeconds > 0
                ? Math.Min(elapsedSeconds, request.DurationSeconds)
                : elapsedSeconds;
            var effectiveMinutes = Math.Max(effectiveSecondsForWpm, 1.0) / 60.0;
            var wpmMinWords = isConnectionLost ? 10 : LivePracticeConfigHelper.MinWordsForWpmCheck;
            if (studentWordCount >= wpmMinWords
                && (!isConnectionLost || elapsedSeconds > 0.0)
                && (studentWordCount / effectiveMinutes) > LivePracticeConfigHelper.MaxSanityWpm)
            {
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    $"UNPROCESSABLE: Tốc độ nội dung bất thường vượt ngưỡng tự nhiên cho phép (> {LivePracticeConfigHelper.MaxSanityWpm:0} từ/phút).");
            }

            var activeClos = await _context.CourseClos
                .AsNoTracking()
                .Where(c => c.CourseId == session.CourseId && c.IsActive)
                .OrderBy(c => c.OrderIndex)
                .ThenBy(c => c.CloCode)
                .Select(c => string.IsNullOrWhiteSpace(c.Description)
                    ? c.CloCode
                    : $"{c.CloCode}: {c.Description}")
                .ToListAsync(cancellationToken);

            var sanitizedSummaryTurns = new List<LivePracticeSummaryTurn>(normalizedTurns.Count);
            foreach (var turn in normalizedTurns)
            {
                var sanitized = SanitizeTurnForSummary(turn.Text);
                if (!string.IsNullOrEmpty(sanitized))
                {
                    sanitizedSummaryTurns.Add(new LivePracticeSummaryTurn(turn.Role, sanitized));
                }
            }

            var hasSanitizedStudentTurn = sanitizedSummaryTurns.Any(t =>
                string.Equals(t.Role, "student", StringComparison.OrdinalIgnoreCase));

            if (!hasSanitizedStudentTurn)
            {
                outcome = new SummaryOutcome(
                    SummaryText: isEnglishCourse
                        ? "Session ended without valid study content after safety filtering. No study summary was generated."
                        : "Phiên trò chuyện không có nội dung học tập hợp lệ sau khi lọc an toàn nên hệ thống không tạo bản tổng kết.",
                    IsSuspicious: true,
                    SuspiciousReason: "Nội dung hội thoại của sinh viên không hợp lệ hoặc chứa dấu hiệu can thiệp chỉ thị hệ thống.",
                    EffectiveTerminationReason: LivePracticeConfigHelper.TerminationPromptInjectionTerminated);
            }
            else
            {
                var summaryRequest = new LivePracticeSummaryRequest(
                    CourseCode: courseCode,
                    CourseName: courseName,
                    CourseDescription: session.Course?.Description,
                    ActiveClos: activeClos,
                    Turns: sanitizedSummaryTurns,
                    IsEnglishCourse: isEnglishCourse,
                    DurationSeconds: request.DurationSeconds);

                string summaryText;
                try
                {
                    summaryText = await _liveSummaryService.GenerateStudySummaryAsync(summaryRequest, cancellationToken);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(
                        ex,
                        "Lỗi dịch vụ tổng kết AI khi hoàn tất phiên Live {SessionId}; dùng bản tổng kết dự phòng an toàn.",
                        request.SessionId);
                    summaryText = BuildSafeFallbackSummary(courseCode, courseName, isEnglishCourse, studentTurnTexts.Count, request.DurationSeconds);
                }

                if (string.IsNullOrWhiteSpace(summaryText))
                {
                    summaryText = BuildSafeFallbackSummary(courseCode, courseName, isEnglishCourse, studentTurnTexts.Count, request.DurationSeconds);
                }
                else
                {
                    summaryText = summaryText.Trim();
                    if (summaryText.Length > MaxSummaryLength)
                    {
                        summaryText = summaryText[..MaxSummaryLength].TrimEnd();
                    }
                }

                outcome = new SummaryOutcome(
                    SummaryText: summaryText,
                    IsSuspicious: false,
                    SuspiciousReason: null,
                    EffectiveTerminationReason: normalizedReason);
            }
        }

        // Lưu nguyên tử bên trong advisory lock của phiên + xử lý idempotent tuyệt đối
        return await _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            ct => PersistCompletionAsync(
                request,
                liveTranscriptJson,
                liveSettings.MaxDurationSeconds,
                outcome,
                ct),
            cancellationToken);
    }

    private async Task<Result<CompleteLivePracticeSessionResponse>> PersistCompletionAsync(
        CompleteLivePracticeSessionCommand request,
        string liveTranscriptJson,
        int maxDurationSeconds,
        SummaryOutcome outcome,
        CancellationToken cancellationToken)
    {
        var session = await _context.PracticeSessions
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure("NOT_FOUND: Phiên Trợ giảng AI Live không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure("FORBIDDEN: Phiên Trợ giảng AI Live không thuộc về sinh viên này.");
        }

        if (string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            var alreadySaved = TryBuildResponseFromPersistedSession(session);
            if (alreadySaved is not null)
            {
                return Result<CompleteLivePracticeSessionResponse>.Success(alreadySaved);
            }
        }

        if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã bị hủy hoặc hết thời gian hoạt động, không thể hoàn tất.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        if (LivePracticeConfigHelper.IsLiveSessionExpired(session, maxDurationSeconds, nowUtc))
        {
            LivePracticeConfigHelper.TryReapSingleLiveSession(session, maxDurationSeconds, nowUtc);
            await _context.SaveChangesAsync(cancellationToken);
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã hết thời gian hoạt động.");
        }

        var elapsedSeconds = (int)Math.Ceiling(Math.Max(0.0, (nowUtc - session.StartedAt).TotalSeconds));
        var serverCeiling = Math.Min(maxDurationSeconds + 60, Math.Max(0, elapsedSeconds + 5));
        var clampedDuration = Math.Clamp(request.DurationSeconds, 0, serverCeiling);

        // Không tạo PracticeAnswer / AiEvaluation giả và luôn giữ TotalScore = null để không làm méo Điểm TB.
        session.Status = "completed";
        session.CompletedAt = nowUtc;
        session.LastActivityAt = nowUtc;
        session.TotalScore = null;
        session.LiveDurationSeconds = clampedDuration;
        session.LiveOffTopicStrikes = request.OffTopicStrikes;
        session.LiveTerminationReason = outcome.EffectiveTerminationReason;
        session.LiveTranscriptJson = liveTranscriptJson;
        session.LiveSummaryText = outcome.SummaryText;

        await _context.SaveChangesAsync(cancellationToken);

        return Result<CompleteLivePracticeSessionResponse>.Success(new CompleteLivePracticeSessionResponse(
            SessionId: session.Id,
            SummaryText: outcome.SummaryText,
            IsSuspicious: outcome.IsSuspicious,
            SuspiciousReason: outcome.SuspiciousReason,
            TerminationReason: outcome.EffectiveTerminationReason,
            OffTopicStrikes: request.OffTopicStrikes,
            DurationSeconds: clampedDuration,
            AnswerId: null,
            Score: null,
            ConfidenceScore: null,
            Feedback: outcome.SummaryText,
            Details: Array.Empty<LivePracticeScorecardDetailDto>()));
    }

    private static string? ValidateInput(CompleteLivePracticeSessionCommand request)
    {
        if (request.SessionId == Guid.Empty)
        {
            return "VALIDATION: Mã phiên luyện tập không được để trống.";
        }

        if (request.StudentId == Guid.Empty)
        {
            return "FORBIDDEN: Chưa xác thực danh tính sinh viên.";
        }

        if (request.Turns is null)
        {
            return "VALIDATION: Danh sách lượt hội thoại không được null.";
        }

        if (request.Turns.Count > LivePracticeConfigHelper.MaxTurns)
        {
            return $"UNPROCESSABLE: Số lượt hội thoại ({request.Turns.Count}) vượt quá giới hạn tối đa {LivePracticeConfigHelper.MaxTurns} lượt.";
        }

        var totalChars = 0;
        foreach (var turn in request.Turns)
        {
            if (turn is null)
            {
                return "VALIDATION: Phần tử trong danh sách lượt hội thoại không được null.";
            }

            var role = turn.Role?.Trim();
            if (!string.Equals(role, "student", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(role, "examiner", StringComparison.OrdinalIgnoreCase))
            {
                return "VALIDATION: Vai trò lượt hội thoại chỉ chấp nhận 'student' hoặc 'examiner'.";
            }

            if (turn.Text is null)
            {
                return "VALIDATION: Nội dung lượt hội thoại không được null.";
            }

            if (turn.TimestampMs < 0)
            {
                return "VALIDATION: Mốc thời gian timestampMs phải không âm.";
            }

            totalChars += turn.Text.Length;
            if (totalChars > LivePracticeConfigHelper.MaxTotalTranscriptChars)
            {
                return $"UNPROCESSABLE: Tổng độ dài hội thoại vượt quá giới hạn tối đa {LivePracticeConfigHelper.MaxTotalTranscriptChars} ký tự.";
            }
        }

        if (request.DurationSeconds < 0)
        {
            return "VALIDATION: Thời lượng phiên (durationSeconds) không được âm.";
        }

        if (request.OffTopicStrikes < 0)
        {
            return "VALIDATION: Số lần cảnh báo lạc đề (offTopicStrikes) không được âm.";
        }

        if (request.OffTopicStrikes > CompleteLivePracticeSessionCommandValidator.MaxSanityOffTopicStrikes)
        {
            return $"VALIDATION: Số lần cảnh báo lạc đề (offTopicStrikes) không được vượt quá {CompleteLivePracticeSessionCommandValidator.MaxSanityOffTopicStrikes}.";
        }

        if (string.IsNullOrWhiteSpace(request.TerminationReason)
            || !LivePracticeConfigHelper.AllowedCompleteTerminationReasons.Contains(request.TerminationReason.Trim()))
        {
            return "VALIDATION: Lý do kết thúc phiên (terminationReason) không hợp lệ.";
        }

        return null;
    }

    private static CompleteLivePracticeSessionResponse? TryBuildResponseFromPersistedSession(PracticeSession session)
    {
        if (!string.IsNullOrWhiteSpace(session.LiveSummaryText))
        {
            var reason = session.LiveTerminationReason ?? LivePracticeConfigHelper.TerminationCompletedByStudent;
            var isGuardTerminated = string.Equals(reason, LivePracticeConfigHelper.TerminationPromptInjectionTerminated, StringComparison.OrdinalIgnoreCase)
                || string.Equals(reason, LivePracticeConfigHelper.TerminationOffTopicTerminated, StringComparison.OrdinalIgnoreCase);
            var hasStudentSpeech = HasAnyStudentTurn(session.LiveTranscriptJson);
            var isSuspicious = isGuardTerminated || !hasStudentSpeech;

            string? suspiciousReason = null;
            if (isSuspicious)
            {
                suspiciousReason = reason switch
                {
                    LivePracticeConfigHelper.TerminationPromptInjectionTerminated =>
                        "Phát hiện hành vi can thiệp chỉ thị hệ thống (Prompt Injection) trong phiên Trợ giảng AI Live.",
                    LivePracticeConfigHelper.TerminationOffTopicTerminated =>
                        "Phiên Trợ giảng AI Live bị ngắt do vượt ngưỡng cảnh báo lạc đề.",
                    _ when !hasStudentSpeech =>
                        "Không ghi nhận được nội dung trao đổi của sinh viên trong phiên Trợ giảng AI Live.",
                    _ => "Phiên trò chuyện có dấu hiệu vi phạm quy tắc."
                };
            }

            return new CompleteLivePracticeSessionResponse(
                SessionId: session.Id,
                SummaryText: session.LiveSummaryText,
                IsSuspicious: isSuspicious,
                SuspiciousReason: suspiciousReason,
                TerminationReason: reason,
                OffTopicStrikes: session.LiveOffTopicStrikes,
                DurationSeconds: session.LiveDurationSeconds ?? 0,
                AnswerId: null,
                Score: null,
                ConfidenceScore: null,
                Feedback: session.LiveSummaryText,
                Details: Array.Empty<LivePracticeScorecardDetailDto>());
        }

        // Tương thích ngược với các phiên Live v3.0 cũ đã có bản ghi PracticeAnswer / AiEvaluation
        var mainAnswer = session.Answers?
            .Where(a => !a.IsFollowUp)
            .OrderByDescending(a => a.SubmittedAt)
            .FirstOrDefault();
        var eval = mainAnswer?.AiEvaluations?
            .OrderByDescending(e => e.EvaluatedAt)
            .FirstOrDefault();

        if (mainAnswer is null || eval is null)
        {
            return null;
        }

        var legacySuspicious = (eval.ConfidenceScore ?? 1.0m) < 0.70m
            || eval.TotalScore == 0.0m
            || (!string.IsNullOrWhiteSpace(eval.CotTrace)
                && eval.CotTrace.Contains("[NON_ANSWER_GUARD]", StringComparison.OrdinalIgnoreCase));

        var details = (eval.Details ?? Array.Empty<AiEvaluationDetail>())
            .OrderBy(d => d.Criterion?.OrderIndex ?? 0)
            .Select(d => new LivePracticeScorecardDetailDto(
                CriterionId: d.CriterionId,
                CriterionName: d.Criterion?.CriterionName ?? string.Empty,
                Score: d.Score,
                MaxScore: d.Criterion?.MaxScore > 0m ? d.Criterion.MaxScore : 10.0m,
                Comment: d.Comment ?? string.Empty))
            .ToList();

        string? legacySuspiciousReason = null;
        if (legacySuspicious)
        {
            legacySuspiciousReason = session.LiveTerminationReason switch
            {
                LivePracticeConfigHelper.TerminationPromptInjectionTerminated =>
                    "Phát hiện hành vi can thiệp chỉ thị hệ thống (Prompt Injection) trong phiên phỏng vấn Live.",
                LivePracticeConfigHelper.TerminationOffTopicTerminated =>
                    "Phiên phỏng vấn Live bị ngắt do vượt ngưỡng cảnh báo lạc đề.",
                _ when string.IsNullOrWhiteSpace(mainAnswer.AnswerText) =>
                    "Không ghi nhận được nội dung trả lời của sinh viên trong phiên phỏng vấn Live.",
                _ => "Bài trả lời được đánh dấu nghi vấn do độ tin cậy chấm điểm thấp hoặc không có nội dung hợp lệ."
            };
        }

        var legacyFeedback = eval.Feedback ?? string.Empty;
        return new CompleteLivePracticeSessionResponse(
            SessionId: session.Id,
            SummaryText: legacyFeedback,
            IsSuspicious: legacySuspicious,
            SuspiciousReason: legacySuspiciousReason,
            TerminationReason: session.LiveTerminationReason ?? LivePracticeConfigHelper.TerminationCompletedByStudent,
            OffTopicStrikes: session.LiveOffTopicStrikes,
            DurationSeconds: session.LiveDurationSeconds ?? 0,
            AnswerId: mainAnswer.Id,
            Score: eval.TotalScore,
            ConfidenceScore: eval.ConfidenceScore ?? 0.0m,
            Feedback: legacyFeedback,
            Details: details);
    }

    private static bool HasAnyStudentTurn(string? transcriptJson)
    {
        if (string.IsNullOrWhiteSpace(transcriptJson))
        {
            return false;
        }

        try
        {
            var turns = JsonSerializer.Deserialize<List<LivePracticeTurnDto>>(transcriptJson, TranscriptJsonOptions);
            return turns is not null && turns.Any(t =>
                string.Equals(t.Role?.Trim(), "student", StringComparison.OrdinalIgnoreCase)
                && !string.IsNullOrWhiteSpace(t.Text));
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static string? SanitizeTurnForSummary(string? rawText)
    {
        if (string.IsNullOrWhiteSpace(rawText))
        {
            return null;
        }

        var sb = new StringBuilder(rawText.Length);
        foreach (var ch in rawText)
        {
            if (ch == '\r' || ch == '\n' || ch == '\t')
            {
                sb.Append(' ');
            }
            else if (!char.IsControl(ch))
            {
                sb.Append(ch);
            }
        }

        var withoutControl = sb.ToString();
        string withoutTags;
        try
        {
            withoutTags = XmlTagRegex.Replace(withoutControl, " ");
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }

        var withoutBrackets = withoutTags
            .Replace("<", " ", StringComparison.Ordinal)
            .Replace(">", " ", StringComparison.Ordinal);

        string normalized;
        try
        {
            normalized = MultiWhitespaceRegex.Replace(withoutBrackets, " ").Trim();
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(normalized))
        {
            return null;
        }

        try
        {
            if (PromptInjectionOverrideRegex.IsMatch(normalized))
            {
                return null;
            }
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }

        if (normalized.Length > MaxSanitizedTurnLength)
        {
            normalized = normalized[..MaxSanitizedTurnLength].TrimEnd();
        }

        return string.IsNullOrWhiteSpace(normalized) ? null : normalized;
    }

    private static string BuildSafeFallbackSummary(
        string courseCode,
        string courseName,
        bool isEnglishCourse,
        int studentTurnCount,
        int durationSeconds)
    {
        var courseLabel = string.IsNullOrWhiteSpace(courseName)
            ? courseCode
            : $"{courseCode} — {courseName}";
        var mins = Math.Max(0, durationSeconds / 60);
        var secs = Math.Max(0, durationSeconds % 60);

        if (isEnglishCourse)
        {
            return $"""
                1. Topics discussed: Live voice study conversation for {courseLabel} ({studentTurnCount} student turns, {mins}m {secs:00}s).
                2. Key strengths: You practiced speaking and discussing course concepts directly with the AI Tutor.
                3. Areas to strengthen: The AI summary service was temporarily unavailable when saving this session. Review your 2-way transcript below to consolidate key points.
                4. Suggested next topics: Continue exploring core learning outcomes of {courseCode} or try MF-01 structured practice.
                """;
        }

        return $"""
            1. Chủ đề đã trao đổi: Phiên trò chuyện học tập trực tiếp môn {courseLabel} ({studentTurnCount} lượt trao đổi của sinh viên, thời lượng {mins}p {secs:00}s).
            2. Điểm nắm vững: Bạn đã chủ động trao đổi hai chiều bằng giọng nói cùng Trợ giảng AI để ôn tập kiến thức môn học.
            3. Kiến thức cần củng cố: Hệ thống tổng hợp AI tạm thời gián đoạn lúc chốt phiên. Hãy xem lại khung hội thoại 2 chiều bên dưới để rà soát lại các khái niệm đã trao đổi.
            4. Gợi ý chủ đề tiếp theo: Tiếp tục ôn tập các chuẩn đầu ra (CLO) trọng tâm của môn {courseCode} hoặc luyện thêm câu hỏi theo Rubric tại phòng Luyện tập MF-01.
            """;
    }

    private static int CountWords(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return 0;
        }

        return text.Split(WordSeparators, StringSplitOptions.RemoveEmptyEntries).Length;
    }
}
