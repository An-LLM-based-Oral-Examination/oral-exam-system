using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.MockExams.Common;

namespace OralExamination.Application.Features;

public sealed record AdvanceExamPart(Guid Id, Guid StudentId, int PartNumber, bool InClass)
    : IRequest<Result<int>>;

// Part numbers are one-based. A repeated request must never consume the next part.
public static class ExamPartClock
{
    public static int Active(int[] minutes, double elapsed)
    {
        if (elapsed < 0) return 0;
        for (var i = 0; i < minutes.Length; i++)
        {
            elapsed -= minutes[i] * 60;
            if (elapsed < 0) return i + 1;
        }
        return minutes.Length + 1;
    }

    public static bool CanFinish(int[] minutes, double elapsed) =>
        minutes.Length < 2 || Active(minutes, elapsed) >= minutes.Length;
}

public sealed class AdvanceExamPartHandler(IApplicationDbContext db, IInClassShiftSecurityMonitor monitor)
    : IRequestHandler<AdvanceExamPart, Result<int>>
{
    private static Result<int> Invalid() => Result<int>.Failure("Phần thi đã thay đổi hoặc không thể chuyển. Hãy đồng bộ lại bài thi.");

    public async Task<Result<int>> Handle(AdvanceExamPart request, CancellationToken token)
    {
        var number = request.PartNumber;
        if (number < 1) return Invalid();
        if (!request.InClass)
        {
            return await db.ExecuteMockExamGradingAsync(request.Id, async ct =>
            {
                var session = await db.MockExamSessions.FirstOrDefaultAsync(
                    s => s.Id == request.Id && s.StudentId == request.StudentId, ct);
                if (session == null || session.Status != "in_progress") return Invalid();
                var minutes = MockSectionClock.Minutes(session);
                var now = DateTime.UtcNow;
                var remaining = (session.ExpiresAt - now).TotalSeconds;
                if (number >= minutes.Length || remaining <= 0) return Invalid();
                if (session.ClosedPartCount == number) return Result<int>.Success((int)Math.Ceiling(remaining));
                if (ExamPartClock.Active(minutes, minutes.Sum() * 60 - remaining) != number) return Invalid();
                var seconds = minutes.Skip(number).Sum() * 60;
                session.ExpiresAt = now.AddSeconds(seconds);
                session.ClosedPartCount = number;
                await db.SaveChangesAsync(ct);
                return Result<int>.Success(seconds);
            }, token);
        }

        await monitor.EnsureShiftHydratedAsync(db, request.Id, token);
        return await db.ExecuteInClassSubmissionAsync(request.Id, request.StudentId, async ct =>
        {
            var p = await db.InClassShiftParticipants.Include(x => x.Shift)
                .FirstOrDefaultAsync(x => x.ShiftId == request.Id && x.StudentId == request.StudentId, ct);
            if (p == null || p.FinishedAt != null || p.Status is not ("JOINED" or "IN_PROGRESS")
                || p.Shift.IsLocked || p.Shift.Status != "IN_PROGRESS"
                || monitor.IsParticipantOnHold(request.Id, request.StudentId, out _)) return Invalid();
            var minutes = InClassBlueprint.Minutes(p.Shift.ResultSectionsJson);
            var now = DateTime.UtcNow;
            var end = InClassShiftLifecycle.GetPersonalExamEndsAt(p, p.Shift);
            if (number >= minutes.Length || end <= now) return Invalid();
            if (p.ClosedPartCount == number) return Result<int>.Success((int)Math.Ceiling((end - now).TotalSeconds));
            if (ExamPartClock.Active(minutes, (now - (p.PartClockStart ?? p.JoinedAt)).TotalSeconds) != number)
                return Invalid();
            p.PartClockStart = now.AddSeconds(-minutes.Take(number).Sum() * 60);
            p.ClosedPartCount = number;
            await db.SaveChangesAsync(ct);
            return Result<int>.Success((int)Math.Ceiling((InClassShiftLifecycle.GetPersonalExamEndsAt(p, p.Shift) - now).TotalSeconds));
        }, token);
    }
}
