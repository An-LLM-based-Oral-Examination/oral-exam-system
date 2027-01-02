using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession;

public sealed class UpdateOfficialExamSessionCommandHandler(
    IApplicationDbContext context,
    IValidator<UpdateOfficialExamSessionCommand>? validator = null,
    TimeProvider? clock = null)
    : IRequestHandler<UpdateOfficialExamSessionCommand, Result<OfficialExamSessionResponse>>
{
    private readonly IValidator<UpdateOfficialExamSessionCommand> _validator =
        validator ?? new UpdateOfficialExamSessionCommandValidator();
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<OfficialExamSessionResponse>> Handle(
        UpdateOfficialExamSessionCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result<OfficialExamSessionResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<OfficialExamSessionResponse>.Failure($"BAD_REQUEST: {validation.Errors[0].ErrorMessage}");
        }

        return await context.ExecuteOfficialSessionCandidatesAsync(
            request.SessionId,
            ct => HandleLockedAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<OfficialExamSessionResponse>> HandleLockedAsync(
        UpdateOfficialExamSessionCommand request,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .Include(s => s.Course)
                .ThenInclude(c => c.AcademicProgram)
            .FirstOrDefaultAsync(s => s.Id == request.SessionId, cancellationToken);

        if (session is null)
        {
            return Result<OfficialExamSessionResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể chỉnh sửa thông tin kỳ thi.");
        }

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "CONFLICT: Chỉ có thể chỉnh sửa đợt thi đang ở trạng thái Đã lên lịch.");
        }

        var hasPublishedOrStartedShift = await context.RealExamSessionShifts
            .AsNoTracking()
            .AnyAsync(
                sh => sh.SessionId == session.Id
                    && sh.Status.ToLower() != ExamShiftWindow.Cancelled
                    && (sh.IsExamPublished
                        || sh.PublishedAt != null
                        || sh.Status.ToLower() != ExamShiftWindow.Scheduled),
                cancellationToken);

        if (hasPublishedOrStartedShift)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "CONFLICT: Kỳ thi đã có ca thi mở đề hoặc đã bắt đầu diễn ra, không thể chỉnh sửa thông tin kỳ thi.");
        }

        var sessionTicketsQuery = context.StudentExamTickets.Where(t => t.Shift.SessionId == session.Id);
        var hasProtectedActivity = await context.ExamQuestionSubmissions.AsNoTracking()
                .AnyAsync(sub => sessionTicketsQuery.Any(t => t.Id == sub.TicketId), cancellationToken)
            || await context.ExamAntiCheatLogs.AsNoTracking()
                .AnyAsync(log => sessionTicketsQuery.Any(t => t.Id == log.TicketId), cancellationToken)
            || await ShiftMutationGuard.HasProtectedTicketActivityAsync(
                context,
                sessionTicketsQuery,
                cancellationToken);

        if (hasProtectedActivity)
        {
            return Result<OfficialExamSessionResponse>.Failure(
                "CONFLICT: Kỳ thi đã có thí sinh điểm danh, gắn thiết bị hoặc làm bài, không thể chỉnh sửa thông tin kỳ thi.");
        }

        var effectiveSemesterId = session.SemesterId != Guid.Empty
            ? session.SemesterId
            : (session.Course?.SemesterId ?? Guid.Empty);
        if (effectiveSemesterId != Guid.Empty)
        {
            var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                context,
                effectiveSemesterId,
                session.CourseId,
                cancellationToken,
                _clock);
            if (semesterOpenError is not null)
            {
                return Result<OfficialExamSessionResponse>.Failure(semesterOpenError);
            }

            var semester = await context.Semesters
                .AsNoTracking()
                .Where(s => s.Id == effectiveSemesterId)
                .Select(s => new { s.Code, s.StartDate, s.EndDate })
                .FirstOrDefaultAsync(cancellationToken);

            if (semester is not null
                && semester.StartDate != default
                && semester.EndDate != default
                && (request.ExamDate < semester.StartDate || request.ExamDate > semester.EndDate))
            {
                return Result<OfficialExamSessionResponse>.Failure(
                    $"UNPROCESSABLE: Ngày thi ({request.ExamDate:dd/MM/yyyy}) phải nằm trong khoảng thời gian học kỳ {semester.Code} ({semester.StartDate:dd/MM/yyyy} – {semester.EndDate:dd/MM/yyyy}).");
            }
        }

        if (request.ExamDate != session.ExamDate)
        {
            var nowUtc = _clock.GetUtcNow().UtcDateTime;
            var startedOrPastShiftStartTimes = await context.RealExamSessionShifts
                .AsNoTracking()
                .Where(sh => sh.SessionId == session.Id
                    && sh.Status.ToLower() != ExamShiftWindow.Cancelled
                    && sh.StartTime != default
                    && sh.StartTime <= nowUtc)
                .Select(sh => sh.StartTime)
                .ToListAsync(cancellationToken);

            if (startedOrPastShiftStartTimes.Count > 0)
            {
                var earliestShiftDateVn = startedOrPastShiftStartTimes
                    .Select(st => DateOnly.FromDateTime(OfficialExamSchedulingHelper.NormalizeUtc(st) + OfficialExamSchedulingHelper.VietnamUtcOffset))
                    .Min();
                if (request.ExamDate > earliestShiftDateVn)
                {
                    return Result<OfficialExamSessionResponse>.Failure(
                        $"CONFLICT: EXAM_DATE_CONFLICTS_WITH_SHIFTS: Ngày bắt đầu đợt thi mới ({request.ExamDate:dd/MM/yyyy}) không được muộn hơn ca thi đã tới giờ bắt đầu trong đợt ({earliestShiftDateVn:dd/MM/yyyy}). Vui lòng dời lịch ca thi sang tương lai trước.");
                }
            }
        }

        Guid? currentStructureId = session.ExamStructureId.HasValue && session.ExamStructureId.Value != Guid.Empty
            ? session.ExamStructureId.Value
            : null;
        Guid? resolvedStructureId = request.ExamStructureId.HasValue && request.ExamStructureId.Value != Guid.Empty
            ? request.ExamStructureId.Value
            : null;

        if (currentStructureId != resolvedStructureId)
        {
            var hasStructureLock = session.PreparationRequestedAt.HasValue
                || await context.ExamAuthoringAssignments
                    .AsNoTracking()
                    .AnyAsync(a => a.SessionId == session.Id, cancellationToken)
                || await context.OfficialExamSessionSets
                    .AsNoTracking()
                    .AnyAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, cancellationToken);

            if (hasStructureLock)
            {
                return Result<OfficialExamSessionResponse>.Failure(
                    "CONFLICT: Kỳ thi đã yêu cầu chuẩn bị đề, có phân công soạn đề hoặc có bộ đề bàn giao, không thể thay đổi khung đề.");
            }
        }

        if (resolvedStructureId.HasValue)
        {
            var structureMatchesCourse = await context.ExamStructures
                .AsNoTracking()
                .AnyAsync(
                    structure => structure.Id == resolvedStructureId.Value
                        && structure.CourseId == session.CourseId
                        && structure.StructureKind == ExamStructureKind.Official
                        && (structure.IsActive || structure.Id == session.ExamStructureId),
                    cancellationToken);

            if (!structureMatchesCourse)
            {
                return Result<OfficialExamSessionResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.StructureNotFound}");
            }
        }

        var oldValues = JsonSerializer.Serialize(new
        {
            title = session.Title,
            examDate = session.ExamDate,
            examStructureId = session.ExamStructureId
        });

        session.Title = request.Title!.Trim();
        session.ExamDate = request.ExamDate;
        session.ExamStructureId = resolvedStructureId;

        context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_SESSION_UPDATED",
            EntityName = nameof(OfficialExamSession),
            EntityId = session.Id,
            OldValues = oldValues,
            NewValues = JsonSerializer.Serialize(new
            {
                title = session.Title,
                examDate = session.ExamDate,
                examStructureId = session.ExamStructureId
            }),
            CreatedAt = DateTime.UtcNow
        });

        await context.SaveChangesAsync(cancellationToken);

        var candidateCount = await context.OfficialExamCandidates
            .AsNoTracking()
            .CountAsync(c => c.SessionId == session.Id, cancellationToken);

        var resolvedSemesterId = session.SemesterId != Guid.Empty
            ? session.SemesterId
            : session.Course?.SemesterId;

        var attemptType = string.IsNullOrWhiteSpace(session.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : session.ExamAttemptType;

        return Result<OfficialExamSessionResponse>.Success(new OfficialExamSessionResponse(
            session.Id,
            session.CourseId,
            session.ExamStructureId,
            session.Title,
            session.ExamDate,
            session.Course?.HasFollowUp ?? false,
            session.Course?.MaxFollowUpQuestions ?? OfficialExamRules.DefaultFollowUpQuestions,
            session.Course?.ExamInputMode ?? ExamInputMode.VoiceWithTranscriptEdit,
            session.Course?.TranscriptBufferSeconds ?? 60,
            session.Status,
            resolvedSemesterId,
            attemptType,
            session.Course?.Code,
            session.Course?.Name,
            candidateCount,
            0,
            session.RequiredSetCount,
            session.ReusePercent,
            session.PreparationDeadline,
            ExamDistributionMode: session.ExamDistributionMode,
            AcademicProgramId: session.Course?.AcademicProgramId,
            AcademicProgramCode: session.Course?.AcademicProgram?.Code,
            AcademicProgramName: session.Course?.AcademicProgram?.Name));
    }
}
