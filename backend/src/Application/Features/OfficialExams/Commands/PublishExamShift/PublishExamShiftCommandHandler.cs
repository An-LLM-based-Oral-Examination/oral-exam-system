using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;

public sealed class PublishExamShiftCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<PublishExamShiftCommand, Result>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public Task<Result> Handle(PublishExamShiftCommand request, CancellationToken cancellationToken) =>
        context.ExecuteShiftMutationAsync(request.ShiftId, true,
            ct => HandleLockedAsync(request, ct), cancellationToken);

    private async Task<Result> HandleLockedAsync(PublishExamShiftCommand request, CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context, request.ActorUserId, request.ActorRole, UserRole.ExaminationOfficer, cancellationToken))
        {
            return Result.Failure(OfficialExamErrors.Forbidden);
        }

        var shift = await context.RealExamSessionShifts
            .FirstOrDefaultAsync(s => s.Id == request.ShiftId, cancellationToken);

        if (shift is null)
        {
            return Result.Failure(OfficialExamErrors.ShiftNotFound);
        }

        if (shift.IsExamPublished)
        {
            return Result.Failure(OfficialExamErrors.ShiftAlreadyPublished);
        }

        if (!string.Equals(shift.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure(OfficialExamErrors.ShiftNotScheduledForPublish);
        }

        var sessionMeta = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(s => s.Id == shift.SessionId)
            .Select(s => new { s.Status, s.SemesterId, s.CourseId })
            .FirstOrDefaultAsync(cancellationToken);

        var sessionStatus = shift.Session?.Status ?? sessionMeta?.Status;

        if (string.Equals(sessionStatus, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(sessionStatus, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure("CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể mở đề thi.");
        }

        if (sessionMeta is not null)
        {
            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                context,
                sessionMeta.SemesterId,
                sessionMeta.CourseId,
                cancellationToken,
                _clock);
            if (semesterOpenError is not null)
            {
                return Result.Failure(semesterOpenError);
            }
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        if (shift.EndTime != default && nowUtc >= OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime))
        {
            return Result.Failure(
                "CONFLICT: Ca thi đã quá giờ kết thúc dự kiến nên không thể mở đề thi. Vui lòng cập nhật lại khung giờ ca thi ở Bước 2 hoặc hủy ca.");
        }

        var ticketStats = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id)
            .GroupBy(_ => 1)
            .Select(g => new { Total = g.Count(), Unassigned = g.Count(t => t.SessionSetId == null) })
            .FirstOrDefaultAsync(cancellationToken);

        if (ticketStats is null || ticketStats.Total == 0)
        {
            return Result.Failure("CONFLICT: Không thể công bố đề thi khi ca thi chưa có thí sinh nào được phân bổ vé.");
        }

        if (ticketStats.Unassigned > 0)
        {
            return Result.Failure("CONFLICT: Không thể công bố đề thi khi vẫn còn vé thi trong ca chưa được gán bộ đề.");
        }

        var plan = await ExamSetAllocationPlan.LoadAsync(context, shift.SessionId, cancellationToken);
        if (plan.HasExposedAssignment(shift.Id))
            return Result.Failure(ExamSetAllocationPlan.ExposedPaperAssigned);
        if (!plan.IsValid)
            return Result.Failure(ExamSetAllocationPlan.InvalidDistribution);

        var maxBlueprintDuration = await context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == shift.Id && t.SessionSetId.HasValue)
            .Select(t => (int?)t.SessionSet!.Structure.DurationMinutes)
            .MaxAsync(cancellationToken);
        var shiftDurationMinutes = (shift.EndTime - shift.StartTime).TotalMinutes;
        if (maxBlueprintDuration.HasValue && shiftDurationMinutes < maxBlueprintDuration.Value)
        {
            return Result.Failure(
                $"UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) ngắn hơn thời lượng Khung đề thi ({maxBlueprintDuration.Value} phút). Vui lòng điều chỉnh giờ ca thi trước khi công bố.");
        }

        if (!shift.ProctorUserId.HasValue || !shift.ExaminerUserId.HasValue)
        {
            return Result.Failure(
                "CONFLICT: Ca thi phải được phân công đầy đủ Giám thị và Giám khảo trước khi mở đề thi.");
        }

        var proctorActive = await context.Users
            .AsNoTracking()
            .AnyAsync(
                u => u.Id == shift.ProctorUserId.Value
                    && u.IsActive
                    && (u.Role == UserRole.Proctor || u.Role == UserRole.Lecturer),
                cancellationToken);
        if (!proctorActive)
        {
            return Result.Failure(
                "CONFLICT: Giám thị được phân công cho ca thi không hợp lệ hoặc đã ngừng hoạt động. Vui lòng phân công lại trước khi mở đề.");
        }

        var examinerActive = await context.Users
            .AsNoTracking()
            .AnyAsync(
                u => u.Id == shift.ExaminerUserId.Value && u.IsActive && u.Role == UserRole.Lecturer,
                cancellationToken);
        if (!examinerActive)
        {
            return Result.Failure(
                "CONFLICT: Giám khảo được phân công cho ca thi không hợp lệ hoặc đã ngừng hoạt động. Vui lòng phân công lại trước khi mở đề.");
        }

        shift.IsExamPublished = true;
        shift.PublishedAt = nowUtc;

        await context.SaveChangesAsync(cancellationToken);
        return Result.Success();
    }
}
