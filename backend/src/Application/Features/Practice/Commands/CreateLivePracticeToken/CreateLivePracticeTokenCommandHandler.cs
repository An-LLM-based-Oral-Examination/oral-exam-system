using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.AcademicHierarchy;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Practice.Commands.CreateLivePracticeToken;

public sealed class CreateLivePracticeTokenCommandHandler
    : IRequestHandler<CreateLivePracticeTokenCommand, Result<CreateLivePracticeTokenResponse>>
{
    private const int MaxReferenceTopics = 12;

    private readonly IApplicationDbContext _context;
    private readonly IGeminiLiveTokenService _liveTokenService;
    private readonly ILogger<CreateLivePracticeTokenCommandHandler> _logger;
    private readonly TimeProvider _clock;

    public CreateLivePracticeTokenCommandHandler(
        IApplicationDbContext context,
        IGeminiLiveTokenService liveTokenService,
        ILogger<CreateLivePracticeTokenCommandHandler>? logger = null,
        TimeProvider? clock = null)
    {
        _context = context ?? throw new ArgumentNullException(nameof(context));
        _liveTokenService = liveTokenService ?? throw new ArgumentNullException(nameof(liveTokenService));
        _logger = logger ?? NullLogger<CreateLivePracticeTokenCommandHandler>.Instance;
        _clock = clock ?? TimeProvider.System;
    }

    private sealed record ReservedLiveSession(
        Guid SessionId,
        string CourseCode,
        string CourseName,
        string? CourseDescription,
        IReadOnlyList<string> ActiveClos,
        IReadOnlyList<string> ReferenceTopics,
        bool IsEnglishCourse,
        LivePracticeRuntimeSettings Settings,
        int UsedTodayIncludingReserved);

    public async Task<Result<CreateLivePracticeTokenResponse>> Handle(
        CreateLivePracticeTokenCommand request,
        CancellationToken cancellationToken)
    {
        if (request.StudentId == Guid.Empty)
        {
            return Result<CreateLivePracticeTokenResponse>.Failure("FORBIDDEN: Chưa xác thực danh tính sinh viên.");
        }

        if (request.CourseId == Guid.Empty)
        {
            return Result<CreateLivePracticeTokenResponse>.Failure("VALIDATION: Mã môn học không được để trống.");
        }

        if (!string.IsNullOrWhiteSpace(request.Difficulty))
        {
            var normalizedDifficulty = request.Difficulty.Trim().ToLowerInvariant();
            if (!LivePracticeConfigHelper.AllowedDifficulties.Contains(normalizedDifficulty))
            {
                return Result<CreateLivePracticeTokenResponse>.Failure(
                    "VALIDATION: Độ khó không hợp lệ. Chỉ chấp nhận: easy, medium, hard.");
            }
        }

        if (!string.IsNullOrWhiteSpace(request.Persona))
        {
            var normalizedPersona = request.Persona.Trim().ToLowerInvariant();
            if (!LivePracticeConfigHelper.AllowedPersonas.Contains(normalizedPersona))
            {
                return Result<CreateLivePracticeTokenResponse>.Failure(
                    "VALIDATION: Vai diễn giám khảo (persona) không hợp lệ. Chỉ chấp nhận: se_tech_lead, se_client, ent_examiner.");
            }
        }

        // Pha 1: Khóa advisory lock ngắn theo studentId để kiểm tra điều kiện, auto-reap phiên cũ, kiểm quota và đặt chỗ PracticeSession.
        var reservation = await _context.ExecuteLivePracticeStartAsync(
            request.StudentId,
            ct => ReserveLiveSessionAsync(request, ct),
            cancellationToken);

        if (!reservation.IsSuccess || reservation.Value is null)
        {
            return Result<CreateLivePracticeTokenResponse>.Failure(reservation.Error);
        }

        var reserved = reservation.Value;

        // Pha 2 (NGOÀI DB transaction/lock): Gọi Google v1beta/auth_tokens để phát hành Ephemeral Token khóa cứng phạm vi môn học.
        var tokenRequest = new GeminiLiveTokenRequest(
            CourseCode: reserved.CourseCode,
            CourseName: reserved.CourseName,
            CourseDescription: reserved.CourseDescription,
            ActiveClos: reserved.ActiveClos,
            ReferenceTopics: reserved.ReferenceTopics,
            IsEnglishCourse: reserved.IsEnglishCourse,
            MaxDurationSeconds: reserved.Settings.MaxDurationSeconds,
            MaxOffTopicStrikes: reserved.Settings.MaxOffTopicStrikes);

        Result<GeminiLiveTokenResult> tokenResult;
        try
        {
            tokenResult = await _liveTokenService.CreateEphemeralTokenAsync(tokenRequest, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            await ReleaseReservedSessionAsync(reserved.SessionId, CancellationToken.None);
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Lỗi ngoại lệ khi cấp Ephemeral Token cho phiên Trợ giảng AI Live {SessionId}.", reserved.SessionId);
            tokenResult = Result<GeminiLiveTokenResult>.Failure(
                "SERVICE_UNAVAILABLE: Dịch vụ Trợ giảng AI Live tạm thời không khả dụng. Vui lòng thử lại sau hoặc chuyển sang Luyện tập từng câu (MF-01).");
        }

        if (!tokenResult.IsSuccess || tokenResult.Value is null)
        {
            await ReleaseReservedSessionAsync(reserved.SessionId, CancellationToken.None);
            return Result<CreateLivePracticeTokenResponse>.Failure(tokenResult.Error);
        }

        var remaining = Math.Max(0, reserved.Settings.EffectiveMaxSessionsPerCoursePerDay - reserved.UsedTodayIncludingReserved);

        return Result<CreateLivePracticeTokenResponse>.Success(new CreateLivePracticeTokenResponse(
            SessionId: reserved.SessionId,
            CourseCode: reserved.CourseCode,
            CourseName: reserved.CourseName,
            IsEnglishCourse: reserved.IsEnglishCourse,
            ActiveClosCount: reserved.ActiveClos.Count,
            EphemeralToken: tokenResult.Value.EphemeralToken,
            Model: tokenResult.Value.Model,
            ExpiresAtUtc: tokenResult.Value.ExpiresAtUtc,
            MaxDurationSeconds: reserved.Settings.MaxDurationSeconds,
            IdleTimeoutSeconds: reserved.Settings.IdleTimeoutSeconds,
            MaxOffTopicStrikes: reserved.Settings.MaxOffTopicStrikes,
            RemainingSessionsTodayForCourse: remaining));
    }

    private async Task<Result<ReservedLiveSession>> ReserveLiveSessionAsync(
        CreateLivePracticeTokenCommand request,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var settings = await LivePracticeConfigHelper.ReadLiveRuntimeSettingsAsync(_context, request.CourseId, cancellationToken);
        if (!settings.LiveEnabled)
        {
            return Result<ReservedLiveSession>.Failure(
                "FORBIDDEN: Tính năng Trợ giảng AI Live hiện đang tạm tắt bởi Quản trị viên.");
        }

        var course = await _context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);
        if (course is null)
        {
            return Result<ReservedLiveSession>.Failure("NOT_FOUND: Môn học không tồn tại hoặc đã bị vô hiệu hóa.");
        }

        if (!await StudentCourseAccess.IsEnrolledAsync(_context, request.StudentId, request.CourseId, cancellationToken))
        {
            return Result<ReservedLiveSession>.Failure(StudentCourseAccess.Denied);
        }

        // Auto-reap mọi phiên live_voice quá hạn của sinh viên trước khi kiểm tra Single Active Session
        await LivePracticeConfigHelper.AutoReapExpiredLiveSessionsAsync(
            _context,
            request.StudentId,
            settings.MaxDurationSeconds,
            nowUtc,
            cancellationToken,
            saveChanges: true);

        var hasActiveLiveSession = await _context.PracticeSessions
            .AsNoTracking()
            .AnyAsync(
                s => s.StudentId == request.StudentId
                     && s.PracticeMode == LivePracticeConfigHelper.PracticeModeLiveVoice
                     && s.Status == "in_progress",
                cancellationToken);
        if (hasActiveLiveSession)
        {
            return Result<ReservedLiveSession>.Failure(
                "CONFLICT: Bạn đang có một phiên Trợ giảng AI Live chưa kết thúc. Vui lòng hoàn tất hoặc hủy phiên hiện tại trước khi bắt đầu phiên mới.");
        }

        var usedToday = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
            _context,
            request.StudentId,
            request.CourseId,
            nowUtc,
            cancellationToken);
        if (settings.EffectiveMaxSessionsPerCoursePerDay <= 0 || usedToday >= settings.EffectiveMaxSessionsPerCoursePerDay)
        {
            return Result<ReservedLiveSession>.Failure(
                $"QUOTA_EXCEEDED: Bạn đã sử dụng hết hạn mức Trợ giảng AI Live trong ngày ({usedToday}/{settings.EffectiveMaxSessionsPerCoursePerDay} lượt) cho môn học này.");
        }

        var activeClos = await _context.CourseClos
            .AsNoTracking()
            .Where(c => c.CourseId == request.CourseId && c.IsActive)
            .OrderBy(c => c.OrderIndex)
            .ThenBy(c => c.CloCode)
            .Select(c => string.IsNullOrWhiteSpace(c.Description)
                ? c.CloCode
                : $"{c.CloCode}: {c.Description}")
            .ToListAsync(cancellationToken);

        // Chỉ lấy tiêu đề chủ đề tham khảo (tùy chọn), KHÔNG bao giờ đọc SampleAnswer và KHÔNG yêu cầu môn học phải có sẵn câu hỏi.
        var rawTopicTitles = await _context.PracticeQuestions
            .AsNoTracking()
            .Where(q => q.CourseId == request.CourseId
                        && q.IsActive
                        && !q.IsDeleted
                        && q.ApprovalStatus == ApprovalStatus.Approved
                        && !string.IsNullOrWhiteSpace(q.Title))
            .OrderBy(q => q.Title)
            .Select(q => q.Title!)
            .Take(MaxReferenceTopics * 2)
            .ToListAsync(cancellationToken);

        var referenceTopics = rawTopicTitles
            .Select(t => t.Trim())
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(MaxReferenceTopics)
            .ToList();

        var isEnglishCourse = LivePracticeConfigHelper.IsEnglishCourse(course);

        var session = new PracticeSession
        {
            Id = Guid.NewGuid(),
            StudentId = request.StudentId,
            CourseId = request.CourseId,
            PracticeMode = LivePracticeConfigHelper.PracticeModeLiveVoice,
            StartedAt = nowUtc,
            LastActivityAt = nowUtc,
            Status = "in_progress",
            TotalScore = null,
            SelectedDifficulties = "[]",
            SelectedQuestionIdsJson = "[]",
            LivePersona = null,
            LiveSummaryText = null,
            LiveOffTopicStrikes = 0,
            LiveQuotaRefunded = false
        };

        _context.PracticeSessions.Add(session);
        await _context.SaveChangesAsync(cancellationToken);

        return Result<ReservedLiveSession>.Success(new ReservedLiveSession(
            SessionId: session.Id,
            CourseCode: course.Code,
            CourseName: course.Name,
            CourseDescription: course.Description,
            ActiveClos: activeClos,
            ReferenceTopics: referenceTopics,
            IsEnglishCourse: isEnglishCourse,
            Settings: settings,
            UsedTodayIncludingReserved: usedToday + 1));
    }

    private async Task ReleaseReservedSessionAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        try
        {
            await _context.ExecutePracticeSessionMutationAsync(
                sessionId,
                async ct =>
                {
                    var session = await _context.PracticeSessions
                        .FirstOrDefaultAsync(s => s.Id == sessionId, ct);
                    if (session is null || !string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
                    {
                        return false;
                    }

                    var nowUtc = _clock.GetUtcNow().UtcDateTime;
                    session.Status = "abandoned";
                    session.CompletedAt = nowUtc;
                    session.LastActivityAt = nowUtc;
                    session.LiveTerminationReason = LivePracticeConfigHelper.TerminationAborted;
                    session.LiveDurationSeconds = null; // Giải phóng phía server (lỗi 503) không tính vào trần client /abort refund
                    session.LiveQuotaRefunded = true;
                    await _context.SaveChangesAsync(ct);
                    return true;
                },
                cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Không thể hoàn lượt phiên Live đã đặt chỗ {SessionId} sau khi cấp token thất bại.", sessionId);
        }
    }
}
