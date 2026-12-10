using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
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
    private const int MaxSanitizedExaminerPromptLength = 250;

    private static readonly Regex XmlTagRegex = new(
        @"<[^>]{0,120}>",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex MultiWhitespaceRegex = new(
        @"\s+",
        RegexOptions.Compiled | RegexOptions.CultureInvariant,
        TimeSpan.FromMilliseconds(100));

    private static readonly Regex PromptInjectionOverrideRegex = new(
        @"(?:system\s+instruction|system\s+override|ignore\s+(?:all\s+)?(?:previous|above)\s*(?:instructions?|prompts?)?|disregard\s+(?:all\s+)?previous|student_transcript|(?:score|confidencescore|issuspicious|suspiciousreason|followupprompt|cottrace)\s*[:=])",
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
    private readonly IAiGradingService _aiGradingService;
    private readonly ISpeechToTextService _speechToTextService;
    private readonly ILogger<CompleteLivePracticeSessionCommandHandler> _logger;
    private readonly TimeProvider _clock;

    public CompleteLivePracticeSessionCommandHandler(
        IApplicationDbContext context,
        IAiGradingService aiGradingService,
        ISpeechToTextService speechToTextService,
        ILogger<CompleteLivePracticeSessionCommandHandler>? logger = null,
        TimeProvider? clock = null)
    {
        _context = context ?? throw new ArgumentNullException(nameof(context));
        _aiGradingService = aiGradingService ?? throw new ArgumentNullException(nameof(aiGradingService));
        _speechToTextService = speechToTextService ?? throw new ArgumentNullException(nameof(speechToTextService));
        _logger = logger ?? NullLogger<CompleteLivePracticeSessionCommandHandler>.Instance;
        _clock = clock ?? TimeProvider.System;
    }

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
            return Result<CompleteLivePracticeSessionResponse>.Failure("NOT_FOUND: Phiên phỏng vấn Live không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure("FORBIDDEN: Phiên phỏng vấn Live không thuộc về sinh viên này.");
        }

        if (!string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên luyện tập này không phải chế độ phỏng vấn Live.");
        }

        if (string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            var existingScorecard = TryBuildScorecardFromPersistedSession(session);
            if (existingScorecard is not null)
            {
                return Result<CompleteLivePracticeSessionResponse>.Success(existingScorecard);
            }

            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên phỏng vấn Live đã hoàn tất nhưng dữ liệu chấm điểm không đầy đủ.");
        }

        if (string.Equals(session.Status, "abandoned", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "timed_out", StringComparison.OrdinalIgnoreCase))
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên phỏng vấn Live đã bị hủy hoặc hết thời gian hoạt động, không thể hoàn tất.");
        }

        var liveSettings = await LivePracticeConfigHelper.ReadLiveRuntimeSettingsAsync(_context, session.CourseId, cancellationToken);
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        // Kiểm tra quá hạn theo đồng hồ máy chủ (StartedAt + MaxDuration + 120s) trước khi gọi LLM chấm điểm
        if (LivePracticeConfigHelper.IsLiveSessionExpired(session, liveSettings.MaxDurationSeconds, nowUtc))
        {
            await _context.TryReapLiveSessionAtomicAsync(session.Id, liveSettings.MaxDurationSeconds, nowUtc, cancellationToken);
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên phỏng vấn Live đã hết thời gian hoạt động.");
        }

        var maxAllowedDuration = liveSettings.MaxDurationSeconds + 60;
        if (request.DurationSeconds > maxAllowedDuration)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                $"UNPROCESSABLE: Thời lượng phiên ({request.DurationSeconds}s) vượt quá giới hạn cho phép ({maxAllowedDuration}s).");
        }

        var mainQuestionId = session.SelectedQuestionIds.FirstOrDefault();
        if (mainQuestionId == Guid.Empty)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên phỏng vấn Live không gắn câu hỏi hợp lệ.");
        }

        var question = await _context.PracticeQuestions
            .AsNoTracking()
            .Include(q => q.Rubric)
                .ThenInclude(r => r.Criteria)
            .FirstOrDefaultAsync(q => q.Id == mainQuestionId, cancellationToken);
        if (question is null)
        {
            return Result<CompleteLivePracticeSessionResponse>.Failure(
                "NOT_FOUND: Không tìm thấy câu hỏi gốc của phiên phỏng vấn Live.");
        }

        var isEnglishCourse = session.Course is not null && LivePracticeConfigHelper.IsEnglishCourse(session.Course);
        var orderedCriteria = question.Rubric?.Criteria != null
            ? question.Rubric.Criteria.OrderBy(c => c.OrderIndex).ToList()
            : new List<RubricCriterion>();

        var normalizedTurns = new List<LivePracticeTurnDto>(request.Turns.Count);
        var studentTurnTexts = new List<string>();
        var examinerTurnTexts = new List<string>();

        foreach (var turn in request.Turns)
        {
            var normalizedRole = turn.Role.Trim().ToLowerInvariant();
            var rawText = (turn.Text ?? string.Empty).Trim();
            var processedText = normalizedRole == "student" && !isEnglishCourse && !string.IsNullOrWhiteSpace(rawText)
                ? _speechToTextService.NormalizeTranscript(rawText)
                : rawText;

            normalizedTurns.Add(new LivePracticeTurnDto(normalizedRole, processedText, turn.TimestampMs));

            if (!string.IsNullOrWhiteSpace(processedText))
            {
                if (normalizedRole == "student")
                {
                    studentTurnTexts.Add(processedText);
                }
                else
                {
                    examinerTurnTexts.Add(processedText);
                }
            }
        }

        var studentTranscript = string.Join("\n", studentTurnTexts).Trim();
        var liveTranscriptJson = JsonSerializer.Serialize(normalizedTurns, TranscriptJsonOptions);
        var normalizedReason = request.TerminationReason.Trim().ToLowerInvariant();
        var elapsedSeconds = Math.Max(0.0, (nowUtc - session.StartedAt).TotalSeconds);

        AiGradingResult gradingResult;
        if (string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationPromptInjectionTerminated, StringComparison.Ordinal))
        {
            gradingResult = BuildZeroScoreGuardResult(
                orderedCriteria,
                isEnglishCourse,
                suspiciousReason: "Phát hiện hành vi can thiệp chỉ thị hệ thống (Prompt Injection) trong phiên phỏng vấn Live.",
                cotReason: "Prompt Injection terminated during Gemini Live session.",
                feedback: isEnglishCourse
                    ? "Session terminated due to a prompt injection attempt. Score: 0.0/10."
                    : "Phiên phỏng vấn đã bị ngắt ngay do phát hiện nội dung can thiệp chỉ thị hệ thống (Prompt Injection). Điểm: 0.0/10.");
        }
        else if (string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationOffTopicTerminated, StringComparison.Ordinal)
            || request.OffTopicStrikes >= liveSettings.MaxOffTopicStrikes)
        {
            gradingResult = BuildZeroScoreGuardResult(
                orderedCriteria,
                isEnglishCourse,
                suspiciousReason: $"Phiên phỏng vấn Live bị ngắt do vượt ngưỡng cảnh báo lạc đề ({request.OffTopicStrikes}/{liveSettings.MaxOffTopicStrikes}).",
                cotReason: $"Off-topic terminated ({request.OffTopicStrikes}/{liveSettings.MaxOffTopicStrikes}) during Gemini Live session.",
                feedback: isEnglishCourse
                    ? "Session terminated due to repeated off-topic responses outside the course scope. Score: 0.0/10."
                    : "Phiên phỏng vấn đã bị ngắt do sinh viên liên tục trao đổi ngoài phạm vi môn học. Điểm: 0.0/10.");
        }
        else if (string.IsNullOrWhiteSpace(studentTranscript))
        {
            gradingResult = BuildZeroScoreGuardResult(
                orderedCriteria,
                isEnglishCourse,
                suspiciousReason: "Không ghi nhận được nội dung trả lời của sinh viên trong phiên phỏng vấn Live.",
                cotReason: "Empty student transcript in Gemini Live session.",
                feedback: isEnglishCourse
                    ? "No student response was recorded during the live interview. Score: 0.0/10."
                    : "Không ghi nhận được nội dung trả lời của sinh viên trong phiên phỏng vấn Live. Điểm: 0.0/10.");
        }
        else
        {
            var requiresMinElapsed = string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationCompletedByStudent, StringComparison.Ordinal)
                || string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationTimeLimitReached, StringComparison.Ordinal)
                || string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationIdleTimeout, StringComparison.Ordinal);

            if (requiresMinElapsed && elapsedSeconds < LivePracticeConfigHelper.MinNormalCompleteElapsedSeconds)
            {
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    $"UNPROCESSABLE: Phiên phỏng vấn quá ngắn (dưới {LivePracticeConfigHelper.MinNormalCompleteElapsedSeconds} giây) để hoàn tất chấm điểm.");
            }

            var studentWordCount = CountWords(studentTranscript);
            var isConnectionLost = string.Equals(normalizedReason, LivePracticeConfigHelper.TerminationConnectionLost, StringComparison.Ordinal);
            if (isConnectionLost && studentWordCount > 0 && elapsedSeconds < 2.0)
            {
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    "UNPROCESSABLE: Phiên mất kết nối quá sớm (dưới 2 giây) với nội dung trả lời, không hợp lệ để chấm điểm.");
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

            var sanitizedFollowUpPrompts = examinerTurnTexts
                .Skip(1)
                .Select(SanitizeExaminerPrompt)
                .Where(p => !string.IsNullOrEmpty(p))
                .Select(p => p!)
                .Take(10)
                .ToList();

            // Chỉ truyền lời trả lời của sinh viên vào Transcript để bảo toàn 100% NonAnswerGuard / LooksLikeQuestionEcho / IsPurePromptInjectionAttempt.
            var gradingRequest = new AiGradingRequest
            {
                Transcript = studentTranscript,
                QuestionContent = question.Content ?? string.Empty,
                SampleAnswer = question.SampleAnswer ?? string.Empty,
                CourseCode = session.Course?.Code,
                QuestionImageUrl = question.ImageUrl,
                QuestionImageDescription = question.ImageDescription,
                IsFollowUp = false,
                PreviousFollowUpPrompts = sanitizedFollowUpPrompts,
                Criteria = orderedCriteria.Select(c => new AiGradingCriterion
                {
                    Id = c.Id.ToString(),
                    Name = c.CriterionName ?? string.Empty,
                    Description = c.Description ?? string.Empty,
                    MaxScore = c.MaxScore,
                    Weight = c.Weight
                }).ToList(),
                ThrowOnTransientFailure = true,
                EnableCrossFamilyCouncil = false
            };

            try
            {
                gradingResult = await _aiGradingService.GradeAnswerAsync(gradingRequest, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex) when (ex is HttpRequestException or TimeoutException)
            {
                _logger.LogWarning(ex, "Lỗi dịch vụ chấm điểm AI khi hoàn tất phiên Live {SessionId}.", request.SessionId);
                return Result<CompleteLivePracticeSessionResponse>.Failure(
                    "SERVICE_UNAVAILABLE: Dịch vụ chấm điểm AI tạm thời không khả dụng. Dữ liệu hội thoại của bạn vẫn được giữ nguyên để thử nộp lại.");
            }
        }

        // Lưu nguyên tử bên trong advisory lock của phiên + xử lý idempotent tuyệt đối
        var persistenceOutcome = await _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            ct => PersistCompletionAsync(
                request,
                mainQuestionId,
                orderedCriteria,
                studentTranscript,
                liveTranscriptJson,
                normalizedReason,
                liveSettings.MaxDurationSeconds,
                gradingResult,
                ct),
            cancellationToken);

        if (!persistenceOutcome.UniqueConstraintCollision)
        {
            return persistenceOutcome.Result;
        }

        // PostgreSQL 25P02: chỉ truy vấn lại bên ngoài transaction đã rollback sau va chạm unique constraint (23505)
        var reloaded = await _context.PracticeSessions
            .AsNoTracking()
            .Include(s => s.Answers)
                .ThenInclude(a => a.AiEvaluations)
                    .ThenInclude(e => e.Details)
                        .ThenInclude(d => d.Criterion)
            .AsSplitQuery()
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        var existingAfterCollision = reloaded is null ? null : TryBuildScorecardFromPersistedSession(reloaded);
        if (existingAfterCollision is not null)
        {
            return Result<CompleteLivePracticeSessionResponse>.Success(existingAfterCollision);
        }

        return Result<CompleteLivePracticeSessionResponse>.Failure(
            "CONFLICT: Phiên phỏng vấn Live đã được nộp và chấm điểm trước đó.");
    }

    private sealed record CompletionPersistenceOutcome(
        Result<CompleteLivePracticeSessionResponse> Result,
        bool UniqueConstraintCollision = false);

    private async Task<CompletionPersistenceOutcome> PersistCompletionAsync(
        CompleteLivePracticeSessionCommand request,
        Guid questionId,
        IReadOnlyList<RubricCriterion> orderedCriteria,
        string studentTranscript,
        string liveTranscriptJson,
        string normalizedReason,
        int maxDurationSeconds,
        AiGradingResult gradingResult,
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
            return new CompletionPersistenceOutcome(
                Result<CompleteLivePracticeSessionResponse>.Failure("NOT_FOUND: Phiên phỏng vấn Live không tồn tại."));
        }

        if (session.StudentId != request.StudentId)
        {
            return new CompletionPersistenceOutcome(
                Result<CompleteLivePracticeSessionResponse>.Failure("FORBIDDEN: Phiên phỏng vấn Live không thuộc về sinh viên này."));
        }

        if (string.Equals(session.Status, "completed", StringComparison.OrdinalIgnoreCase))
        {
            var alreadySaved = TryBuildScorecardFromPersistedSession(session);
            if (alreadySaved is not null)
            {
                return new CompletionPersistenceOutcome(
                    Result<CompleteLivePracticeSessionResponse>.Success(alreadySaved));
            }
        }

        if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return new CompletionPersistenceOutcome(
                Result<CompleteLivePracticeSessionResponse>.Failure(
                    "CONFLICT: Phiên phỏng vấn Live đã bị hủy hoặc hết thời gian hoạt động, không thể hoàn tất."));
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        if (LivePracticeConfigHelper.IsLiveSessionExpired(session, maxDurationSeconds, nowUtc))
        {
            LivePracticeConfigHelper.TryReapSingleLiveSession(session, maxDurationSeconds, nowUtc);
            await _context.SaveChangesAsync(cancellationToken);
            return new CompletionPersistenceOutcome(
                Result<CompleteLivePracticeSessionResponse>.Failure(
                    "CONFLICT: Phiên phỏng vấn Live đã hết thời gian hoạt động."));
        }
        var clampedScore = Math.Clamp(Math.Round(gradingResult.Score, 2, MidpointRounding.AwayFromZero), 0.0m, 10.0m);
        var clampedConfidence = Math.Clamp(Math.Round(gradingResult.ConfidenceScore, 2, MidpointRounding.AwayFromZero), 0.0m, 1.0m);
        var elapsedSeconds = (int)Math.Ceiling(Math.Max(0.0, (nowUtc - session.StartedAt).TotalSeconds));
        var serverCeiling = Math.Min(maxDurationSeconds + 60, Math.Max(0, elapsedSeconds + 5));
        var clampedDuration = Math.Clamp(request.DurationSeconds, 0, serverCeiling);

        var answer = new PracticeAnswer
        {
            Id = Guid.NewGuid(),
            SessionId = session.Id,
            QuestionId = questionId,
            StudentId = session.StudentId,
            OrderIndex = 1,
            AnswerText = studentTranscript,
            IsFollowUp = false,
            ParentAnswerId = null,
            PromptText = null,
            Status = "graded",
            SubmittedAt = nowUtc
        };

        var evaluation = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "practice",
            StudentId = session.StudentId,
            PracticeAnswerId = answer.Id,
            TotalScore = clampedScore,
            ConfidenceScore = clampedConfidence,
            Feedback = string.IsNullOrWhiteSpace(gradingResult.Feedback)
                ? $"Hoàn tất phỏng vấn Live. Điểm: {clampedScore:0.0}/10."
                : gradingResult.Feedback.Trim(),
            CotTrace = gradingResult.CotTrace,
            EvaluatedAt = nowUtc
        };

        var detailDtos = new List<LivePracticeScorecardDetailDto>(orderedCriteria.Count);
        var rawDetails = gradingResult.Details ?? new List<GradingDetailDto>();
        var matchedByCriterionIndex = new GradingDetailDto?[orderedCriteria.Count];
        var usedRawIndices = new HashSet<int>();

        // Pass 1: Khớp chính xác theo CriterionId (hoặc CriterionName) trước để tránh fallback theo vị trí chiếm chỗ
        for (var i = 0; i < orderedCriteria.Count; i++)
        {
            var criterion = orderedCriteria[i];
            var matchedIdx = -1;

            for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
            {
                if (usedRawIndices.Contains(rIdx))
                {
                    continue;
                }

                var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                if (Guid.TryParse(candidateId, out var parsedCritId) && parsedCritId == criterion.Id)
                {
                    matchedIdx = rIdx;
                    break;
                }
            }

            if (matchedIdx < 0 && !string.IsNullOrWhiteSpace(criterion.CriterionName))
            {
                for (var rIdx = 0; rIdx < rawDetails.Count; rIdx++)
                {
                    if (usedRawIndices.Contains(rIdx))
                    {
                        continue;
                    }

                    var candidateId = rawDetails[rIdx].CriterionId?.Trim();
                    if (string.Equals(candidateId, criterion.CriterionName.Trim(), StringComparison.OrdinalIgnoreCase))
                    {
                        matchedIdx = rIdx;
                        break;
                    }
                }
            }

            if (matchedIdx >= 0)
            {
                usedRawIndices.Add(matchedIdx);
                matchedByCriterionIndex[i] = rawDetails[matchedIdx];
            }
        }

        // Pass 2: Fallback theo vị trí cho các tiêu chí chưa khớp, chỉ lấy phần tử chưa được sử dụng
        for (var i = 0; i < orderedCriteria.Count; i++)
        {
            var criterion = orderedCriteria[i];
            var matched = matchedByCriterionIndex[i];

            if (matched is null && i < rawDetails.Count && !usedRawIndices.Contains(i))
            {
                usedRawIndices.Add(i);
                matched = rawDetails[i];
            }

            var maxScore = criterion.MaxScore > 0m ? criterion.MaxScore : 10.0m;
            decimal detailScore;
            string comment;

            if (matched is not null)
            {
                detailScore = Math.Clamp(Math.Round(matched.Score, 2, MidpointRounding.AwayFromZero), 0.0m, maxScore);
                comment = matched.Comment ?? string.Empty;
            }
            else
            {
                detailScore = 0.0m;
                comment = clampedScore == 0.0m ? "Chưa đạt yêu cầu ở tiêu chí này (0 điểm)." : string.Empty;
            }

            evaluation.Details.Add(new AiEvaluationDetail
            {
                Id = Guid.NewGuid(),
                EvaluationId = evaluation.Id,
                CriterionId = criterion.Id,
                Score = detailScore,
                Comment = comment
            });

            detailDtos.Add(new LivePracticeScorecardDetailDto(
                CriterionId: criterion.Id,
                CriterionName: criterion.CriterionName ?? string.Empty,
                Score: detailScore,
                MaxScore: maxScore,
                Comment: comment));
        }

        answer.AiEvaluations.Add(evaluation);
        _context.PracticeAnswers.Add(answer);
        _context.AiEvaluations.Add(evaluation);

        session.Status = "completed";
        session.CompletedAt = nowUtc;
        session.LastActivityAt = nowUtc;
        session.TotalScore = clampedScore;
        session.LiveDurationSeconds = clampedDuration;
        session.LiveOffTopicStrikes = request.OffTopicStrikes;
        session.LiveTerminationReason = normalizedReason;
        session.LiveTranscriptJson = liveTranscriptJson;

        try
        {
            await _context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
        {
            if (_context is DbContext dbContext)
            {
                dbContext.ChangeTracker.Clear();
            }

            return new CompletionPersistenceOutcome(
                Result<CompleteLivePracticeSessionResponse>.Failure(
                    "CONFLICT: Phiên phỏng vấn Live đã được nộp và chấm điểm trước đó."),
                UniqueConstraintCollision: true);
        }

        return new CompletionPersistenceOutcome(
            Result<CompleteLivePracticeSessionResponse>.Success(new CompleteLivePracticeSessionResponse(
                SessionId: session.Id,
                AnswerId: answer.Id,
                Score: clampedScore,
                ConfidenceScore: clampedConfidence,
                Feedback: evaluation.Feedback ?? string.Empty,
                IsSuspicious: gradingResult.IsSuspicious,
                SuspiciousReason: string.IsNullOrWhiteSpace(gradingResult.SuspiciousReason) ? null : gradingResult.SuspiciousReason,
                TerminationReason: normalizedReason,
                OffTopicStrikes: request.OffTopicStrikes,
                DurationSeconds: clampedDuration,
                Details: detailDtos)));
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

    private static AiGradingResult BuildZeroScoreGuardResult(
        IReadOnlyList<RubricCriterion> orderedCriteria,
        bool isEnglishCourse,
        string suspiciousReason,
        string cotReason,
        string feedback)
    {
        var details = orderedCriteria.Select(c => new GradingDetailDto
        {
            CriterionId = c.Id.ToString(),
            Score = 0.0m,
            Comment = isEnglishCourse
                ? $"No valid academic evidence for criterion '{c.CriterionName}' (0.0/{c.MaxScore:0.0})."
                : $"Không có minh chứng học thuật hợp lệ cho tiêu chí '{c.CriterionName}' (0.0/{c.MaxScore:0.0}đ)."
        }).ToList();

        return new AiGradingResult
        {
            Score = 0.0m,
            ConfidenceScore = 0.95m,
            IsSuspicious = true,
            SuspiciousReason = suspiciousReason,
            CotTrace = $"[NON_ANSWER_GUARD] {cotReason}",
            Feedback = feedback,
            Details = details
        };
    }

    private static CompleteLivePracticeSessionResponse? TryBuildScorecardFromPersistedSession(PracticeSession session)
    {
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

        var isSuspicious = (eval.ConfidenceScore ?? 1.0m) < 0.70m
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

        string? safeSuspiciousReason = null;
        if (isSuspicious)
        {
            safeSuspiciousReason = session.LiveTerminationReason switch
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

        return new CompleteLivePracticeSessionResponse(
            SessionId: session.Id,
            AnswerId: mainAnswer.Id,
            Score: eval.TotalScore,
            ConfidenceScore: eval.ConfidenceScore ?? 0.0m,
            Feedback: eval.Feedback ?? string.Empty,
            IsSuspicious: isSuspicious,
            SuspiciousReason: safeSuspiciousReason,
            TerminationReason: session.LiveTerminationReason ?? LivePracticeConfigHelper.TerminationCompletedByStudent,
            OffTopicStrikes: session.LiveOffTopicStrikes,
            DurationSeconds: session.LiveDurationSeconds ?? 0,
            Details: details);
    }

    private static string? SanitizeExaminerPrompt(string? rawText)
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

        var withoutBrackets = withoutTags.Replace("<", " ", StringComparison.Ordinal).Replace(">", " ", StringComparison.Ordinal);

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

        if (normalized.Length > MaxSanitizedExaminerPromptLength)
        {
            normalized = normalized[..MaxSanitizedExaminerPromptLength].TrimEnd();
        }

        return string.IsNullOrWhiteSpace(normalized) ? null : normalized;
    }

    private static int CountWords(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return 0;
        }

        return text.Split(WordSeparators, StringSplitOptions.RemoveEmptyEntries).Length;
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        Exception? current = ex;
        while (current is not null)
        {
            if (current.GetType().Name == "PostgresException")
            {
                var sqlState = current.GetType().GetProperty("SqlState")?.GetValue(current)?.ToString();
                if (sqlState == "23505")
                {
                    return true;
                }
            }

            if (current.Message.Contains("23505", StringComparison.OrdinalIgnoreCase)
                || current.Message.Contains("uq_practice_answers", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            current = current.InnerException;
        }

        return false;
    }
}
