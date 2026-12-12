using System;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;

namespace OralExamination.Application.Features.Practice.Commands.AbortLivePracticeSession;

public sealed class AbortLivePracticeSessionCommandHandler
    : IRequestHandler<AbortLivePracticeSessionCommand, Result<AbortLivePracticeSessionResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _clock;

    public AbortLivePracticeSessionCommandHandler(
        IApplicationDbContext context,
        TimeProvider? clock = null)
    {
        _context = context ?? throw new ArgumentNullException(nameof(context));
        _clock = clock ?? TimeProvider.System;
    }

    public Task<Result<AbortLivePracticeSessionResponse>> Handle(
        AbortLivePracticeSessionCommand request,
        CancellationToken cancellationToken)
    {
        if (request.SessionId == Guid.Empty)
        {
            return Task.FromResult(Result<AbortLivePracticeSessionResponse>.Failure(
                "VALIDATION: Mã phiên luyện tập không được để trống."));
        }

        if (request.StudentId == Guid.Empty)
        {
            return Task.FromResult(Result<AbortLivePracticeSessionResponse>.Failure(
                "FORBIDDEN: Chưa xác thực danh tính sinh viên."));
        }

        return _context.ExecutePracticeSessionMutationAsync(
            request.SessionId,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<AbortLivePracticeSessionResponse>> HandleLockedAsync(
        AbortLivePracticeSessionCommand request,
        CancellationToken cancellationToken)
    {
        var session = await _context.PracticeSessions
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<AbortLivePracticeSessionResponse>.Failure("NOT_FOUND: Phiên Trợ giảng AI Live không tồn tại.");
        }

        if (session.StudentId != request.StudentId)
        {
            return Result<AbortLivePracticeSessionResponse>.Failure("FORBIDDEN: Phiên Trợ giảng AI Live không thuộc về sinh viên này.");
        }

        if (!string.Equals(session.PracticeMode, LivePracticeConfigHelper.PracticeModeLiveVoice, StringComparison.OrdinalIgnoreCase))
        {
            return Result<AbortLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên luyện tập này không phải chế độ Trợ giảng AI Live.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var settings = await LivePracticeConfigHelper.ReadLiveRuntimeSettingsAsync(_context, session.CourseId, cancellationToken);

        if (string.Equals(session.Status, "abandoned", StringComparison.OrdinalIgnoreCase))
        {
            var usedAfterAlreadyAbandoned = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
                _context,
                session.StudentId,
                session.CourseId,
                nowUtc,
                cancellationToken);
            var remainingExisting = Math.Max(0, settings.EffectiveMaxSessionsPerCoursePerDay - usedAfterAlreadyAbandoned);

            return Result<AbortLivePracticeSessionResponse>.Success(new AbortLivePracticeSessionResponse(
                SessionId: session.Id,
                Status: session.Status,
                QuotaRefunded: session.LiveQuotaRefunded,
                RemainingSessionsTodayForCourse: remainingExisting));
        }

        if (!string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase))
        {
            return Result<AbortLivePracticeSessionResponse>.Failure(
                "CONFLICT: Phiên Trợ giảng AI Live đã kết thúc, không thể hủy.");
        }

        var elapsedSeconds = Math.Max(0.0, (nowUtc - session.StartedAt).TotalSeconds);
        var priorClientAbortRefundsToday = await LivePracticeConfigHelper.CountClientAbortRefundsTodayAsync(
            _context,
            session.StudentId,
            nowUtc,
            cancellationToken);
        var quotaRefunded = elapsedSeconds <= LivePracticeConfigHelper.AbortRefundMaxElapsedSeconds
            && !request.HadAnyUserTurn
            && priorClientAbortRefundsToday < LivePracticeConfigHelper.MaxClientAbortRefundsPerDay;

        session.Status = "abandoned";
        session.CompletedAt = nowUtc;
        session.LastActivityAt = nowUtc;
        session.LiveTerminationReason = LivePracticeConfigHelper.TerminationAborted;
        session.LiveDurationSeconds = (int)Math.Max(0, Math.Round(elapsedSeconds, MidpointRounding.AwayFromZero));
        session.LiveQuotaRefunded = quotaRefunded;

        await _context.SaveChangesAsync(cancellationToken);

        var usedToday = await LivePracticeConfigHelper.CountUsedLiveSessionsTodayAsync(
            _context,
            session.StudentId,
            session.CourseId,
            nowUtc,
            cancellationToken);
        var remaining = Math.Max(0, settings.EffectiveMaxSessionsPerCoursePerDay - usedToday);

        return Result<AbortLivePracticeSessionResponse>.Success(new AbortLivePracticeSessionResponse(
            SessionId: session.Id,
            Status: session.Status,
            QuotaRefunded: quotaRefunded,
            RemainingSessionsTodayForCourse: remaining));
    }
}
