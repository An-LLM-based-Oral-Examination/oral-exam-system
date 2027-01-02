using System.Text.Json;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;

public sealed class OpenExamShiftCommandHandler : IRequestHandler<OpenExamShiftCommand, Result<ExamShiftResponse>>
{
    private readonly IApplicationDbContext _context;
    private readonly IValidator<OpenExamShiftCommand> _validator;
    private readonly TimeProvider _clock;

    public OpenExamShiftCommandHandler(
        IApplicationDbContext context,
        IValidator<OpenExamShiftCommand> validator,
        TimeProvider? clock = null)
    {
        _context = context;
        _validator = validator;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<Result<ExamShiftResponse>> Handle(OpenExamShiftCommand request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<ExamShiftResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        var actor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.ExaminationOfficer)
        {
            return Result<ExamShiftResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var startTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.StartTime);
        var endTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.EndTime);
        if (endTimeUtc <= nowUtc)
        {
            return Result<ExamShiftResponse>.Failure("BAD_REQUEST: Giờ kết thúc ca thi phải ở trong tương lai.");
        }

        if (startTimeUtc <= nowUtc)
        {
            return Result<ExamShiftResponse>.Failure("BAD_REQUEST: SHIFT_START_IN_PAST: Giờ bắt đầu ca thi mới phải ở trong tương lai.");
        }

        return await _context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => _context.ExecuteOfficialSessionAllocationAsync(
                request.SessionId,
                async ct =>
                {
                var session = await _context.OfficialExamSessions
                    .AsNoTracking()
                    .Where(s => s.Id == request.SessionId)
                    .Select(s => new { s.Id, s.Status, s.Title, s.ExamAttemptType, s.SemesterId, s.CourseId, s.ExamStructureId, s.RequiredSetCount, s.HandedOverAt, s.PreparationDeadline, s.ExamDistributionMode })
                    .FirstOrDefaultAsync(ct);
                if (session is null)
                {
                    return Result<ExamShiftResponse>.Failure(OfficialExamErrors.SessionNotFound);
                }

                if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể mở thêm ca thi cho kỳ thi đã kết thúc hoặc đã hủy.");
                }

                var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
                    _context,
                    session.SemesterId,
                    session.CourseId,
                    ct,
                    _clock);
                if (semesterOpenError is not null)
                {
                    return Result<ExamShiftResponse>.Failure(semesterOpenError);
                }

                var semesterWindowError = await OfficialExamSchedulingHelper.ValidateShiftWithinSemesterAsync(
                    _context,
                    session.SemesterId,
                    startTimeUtc,
                    endTimeUtc,
                    ct);
                if (semesterWindowError is not null)
                {
                    return Result<ExamShiftResponse>.Failure(semesterWindowError);
                }

                var shiftDurationMinutes = (endTimeUtc - startTimeUtc).TotalMinutes;
                if (shiftDurationMinutes < OfficialExamRules.MinShiftDurationMinutes)
                {
                    return Result<ExamShiftResponse>.Failure(
                        $"UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) phải tối thiểu {OfficialExamRules.MinShiftDurationMinutes} phút.");
                }

                var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
                    _context,
                    session.Id,
                    session.ExamStructureId,
                    ct);
                if (blueprintMinutes.HasValue && shiftDurationMinutes < blueprintMinutes.Value)
                {
                    return Result<ExamShiftResponse>.Failure(
                        ExamPaperRules.BuildShortShiftDurationError(shiftDurationMinutes, blueprintMinutes.Value));
                }

                var bufferWarning = await ExamPaperRules.ResolveShiftBufferWarningAsync(
                    _context,
                    session.Id,
                    blueprintMinutes,
                    session.CourseId,
                    shiftDurationMinutes,
                    ct);

                if (request.ExaminerUserId == request.ProctorUserId)
                {
                    return Result<ExamShiftResponse>.Failure("Giảng viên chấm thi không được trùng với người coi thi.");
                }

                var proctor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ProctorUserId, ct);
                if (proctor is null
                    || !proctor.IsActive
                    || !OfficialExamStaffRules.IsEligibleProctorRole(proctor.Role))
                {
                    return Result<ExamShiftResponse>.Failure(OfficialExamErrors.ProctorInvalid);
                }

                var examiner = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ExaminerUserId, ct);
                if (examiner is null
                    || !examiner.IsActive
                    || examiner.Role != UserRole.Lecturer)
                {
                    return Result<ExamShiftResponse>.Failure("Giảng viên chấm thi phải là giảng viên đang hoạt động.");
                }

                if (!await OfficialExamStaffRules.IsExaminerEligibleForCourseAsync(
                    _context,
                    session.CourseId,
                    session.SemesterId != Guid.Empty ? session.SemesterId : null,
                    examiner.Id,
                    ct))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "UNPROCESSABLE: Giám khảo chấm thi phải là Giảng viên thuộc bộ môn của môn thi này.");
                }

                var scheduleConflict = await OfficialExamSchedulingHelper.FindShiftScheduleConflictAsync(
                    _context,
                    request.RoomLab!,
                    startTimeUtc,
                    endTimeUtc,
                    proctor.Id,
                    examiner.Id,
                    excludeShiftId: null,
                    ct);
                if (scheduleConflict is not null)
                {
                    return Result<ExamShiftResponse>.Failure(scheduleConflict);
                }

                if (session.RequiredSetCount is int requested
                    && session.ExamDistributionMode is ExamDistributionModes.SharedPerShift or ExamDistributionModes.UniquePerStudent)
                {
                    var rooms = await ExamPaperRules.ActiveRooms(_context, [session.Id]).ToListAsync(ct);
                    var hasPublishedShift = rooms.Any(r => r.IsExamPublished);
                    rooms.Add(new ExamPaperRules.RoomDemand(
                        session.Id,
                        request.MaxSeats,
                        startTimeUtc,
                        endTimeUtc,
                        IsExamPublished: false,
                        startTimeUtc,
                        endTimeUtc,
                        Assigned: 0));
                    var candidateCount = session.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
                        ? await _context.OfficialExamCandidates.AsNoTracking()
                            .CountAsync(c => c.SessionId == session.Id, ct)
                        : 0;
                    var demand = ExamPaperRules.SetDemand(session.ExamDistributionMode, rooms, candidateCount);
                    var requiredForNewShift = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                        ? demand.Minimum
                        : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);
                    if (requiredForNewShift > requested)
                    {
                        var isEditableSessionStage = string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase);
                        if (session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                            && isEditableSessionStage)
                        {
                            var hasActiveHandover = session.HandedOverAt.HasValue
                                || hasPublishedShift
                                || await _context.OfficialExamSessionSets.AsNoTracking()
                                    .AnyAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, ct);
                            if (!hasActiveHandover)
                            {
                                var trackedSession = await _context.OfficialExamSessions
                                    .Include(s => s.Course)
                                        .ThenInclude(c => c.AcademicProgram)
                                    .FirstOrDefaultAsync(s => s.Id == session.Id, ct);
                                if (trackedSession is not null)
                                {
                                    trackedSession.RequiredSetCount = requiredForNewShift;
                                    _context.AuditLogs.Add(new AuditLog
                                    {
                                        UserId = request.ActorUserId,
                                        EntityName = "official_exam_sessions",
                                        EntityId = session.Id,
                                        Action = "UPDATE_PREPARATION_COUNT",
                                        OldValues = requested.ToString(),
                                        NewValues = requiredForNewShift.ToString(),
                                        CreatedAt = DateTime.UtcNow
                                    });
                                    var departmentHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(trackedSession.Course);
                                    if (departmentHeadId.HasValue
                                        && departmentHeadId.Value != request.ActorUserId
                                        && await _context.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, ct))
                                    {
                                        var deadlineLabel = session.PreparationDeadline.HasValue
                                            ? $" (hạn bàn giao: {session.PreparationDeadline.Value.AddHours(7):dd/MM/yyyy HH:mm})"
                                            : string.Empty;
                                        _context.Notifications.Add(WorkflowNotificationFactory.Create(
                                            departmentHeadId.Value,
                                            WorkflowNotificationTypes.ExamPreparationRequested,
                                            $"Điều chỉnh số đề thi {trackedSession.Course.Code}",
                                            $"Phòng Khảo thí mở thêm ca thi nên số đề đợt thi {trackedSession.Title} tự động tăng từ {requested} thành {requiredForNewShift} bộ{deadlineLabel}.",
                                            "official_exam_session",
                                            session.Id,
                                            new Dictionary<string, string?>
                                            {
                                                ["sessionId"] = session.Id.ToString(),
                                                ["courseCode"] = trackedSession.Course.Code
                                            }));
                                    }
                                }
                            }
                            // Sau bàn giao (hasActiveHandover == true): cho phép mở ca mới để tăng số nhóm ca (MaxAllowedSets),
                            // Khảo thí sau đó gọi UpdateRequest để nâng RequiredSetCount và Trưởng BM bàn giao bổ sung nối tiếp.
                        }
                        else
                        {
                            var hasSystemFaultCancelledHistory = isEditableSessionStage
                                && await _context.AuditLogs.AsNoTracking()
                                    .AnyAsync(a => a.EntityName == "official_exam_sessions"
                                        && a.EntityId == session.Id
                                        && a.Action == UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction, ct);
                            if (!hasSystemFaultCancelledHistory)
                            {
                                var message = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                                    ? $"CONFLICT: Cần ít nhất {demand.Minimum} bộ đề cho {demand.Minimum} ca thi. Số bộ đề đã yêu cầu là {requested}."
                                    : $"CONFLICT: Cần ít nhất {requiredForNewShift} bộ đề cho chế độ phát đề riêng từng sinh viên (UNIQUE_PER_STUDENT) với lịch thi mới. Số bộ đề đã yêu cầu là {requested}.";
                                return Result<ExamShiftResponse>.Failure(message);
                            }
                        }
                    }
                }

                var shift = new RealExamSessionShift
                {
                    SessionId = request.SessionId,
                    ShiftName = request.ShiftName!.Trim(),
                    RoomLab = request.RoomLab!.Trim(),
                    MaxSeats = request.MaxSeats,
                    OriginalStartTime = startTimeUtc,
                    OriginalEndTime = endTimeUtc,
                    StartTime = startTimeUtc,
                    EndTime = endTimeUtc,
                    ProctorUserId = proctor.Id,
                    ExaminerUserId = examiner.Id,
                    Status = "scheduled",
                    CheckInPhotoPolicy = request.CheckInPhotoPolicy,
                    AllowMultipleDisplays = request.AllowMultipleDisplays,
                    EnforceUniqueDevice = request.EnforceUniqueDevice,
                    EnableKeyboardLockdown = request.EnableKeyboardLockdown,
                    EnableFocusMonitoring = request.EnableFocusMonitoring,
                    PolicyVersion = 1,
                    CreatedAt = DateTime.UtcNow
                };
                _context.RealExamSessionShifts.Add(shift);
                _context.AuditLogs.Add(new AuditLog
                {
                    UserId = request.ActorUserId,
                    Action = "CREATE_OFFICIAL_EXAM_SHIFT",
                    EntityName = "real_exam_session_shifts",
                    EntityId = shift.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        shift.SessionId,
                        shift.ShiftName,
                        shift.RoomLab,
                        shift.CheckInPhotoPolicy,
                        shift.AllowMultipleDisplays,
                        shift.EnforceUniqueDevice,
                        shift.EnableKeyboardLockdown,
                        shift.EnableFocusMonitoring,
                        shift.PolicyVersion
                    }),
                    CreatedAt = shift.CreatedAt
                });
                await _context.SaveChangesAsync(ct);

                return Result<ExamShiftResponse>.Success(new ExamShiftResponse(
                    shift.Id,
                    shift.SessionId,
                    shift.ShiftName,
                    shift.RoomLab,
                    shift.StartTime,
                    shift.EndTime,
                    shift.ProctorUserId,
                    shift.Status,
                    shift.ExaminerUserId,
                    examiner.FullName,
                    proctor.FullName,
                    shift.MaxSeats,
                    IsExamPublished: false,
                    IsGradesPublished: false,
                    GradesPublishedAt: null,
                    CertificateHash: null,
                    ExamAttemptType: string.IsNullOrWhiteSpace(session.ExamAttemptType)
                        ? OfficialExamAttemptType.FinalExam
                        : session.ExamAttemptType,
                    AssignedTicketsCount: 0,
                    RemainingSeats: shift.MaxSeats,
                    CheckInPhotoPolicy: shift.CheckInPhotoPolicy,
                    AllowMultipleDisplays: shift.AllowMultipleDisplays,
                    EnforceUniqueDevice: shift.EnforceUniqueDevice,
                    EnableKeyboardLockdown: shift.EnableKeyboardLockdown,
                    EnableFocusMonitoring: shift.EnableFocusMonitoring,
                    PolicyVersion: shift.PolicyVersion,
                    OriginalStartTime: shift.OriginalStartTime,
                    OriginalEndTime: shift.OriginalEndTime,
                    BufferWarning: bufferWarning));
                },
                batchCt),
            cancellationToken);
    }
}
