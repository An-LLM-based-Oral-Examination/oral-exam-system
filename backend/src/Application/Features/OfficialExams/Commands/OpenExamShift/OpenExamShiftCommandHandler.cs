using System.Text.Json;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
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

    public OpenExamShiftCommandHandler(
        IApplicationDbContext context,
        IValidator<OpenExamShiftCommand> validator)
    {
        _context = context;
        _validator = validator;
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

        var startTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.StartTime);
        var endTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.EndTime);
        if (endTimeUtc <= DateTime.UtcNow)
        {
            return Result<ExamShiftResponse>.Failure("BAD_REQUEST: Giờ kết thúc ca thi phải ở trong tương lai.");
        }

        return await _context.ExecuteOfficialShiftScheduleBatchAsync(
            async ct =>
            {
                var session = await _context.OfficialExamSessions
                    .AsNoTracking()
                    .Where(s => s.Id == request.SessionId)
                    .Select(s => new { s.Id, s.Status, s.ExamAttemptType, s.SemesterId, s.CourseId, s.ExamStructureId, s.RequiredSetCount, s.ExamDistributionMode })
                    .FirstOrDefaultAsync(ct);
                if (session is null)
                {
                    return Result<ExamShiftResponse>.Failure(OfficialExamErrors.SessionNotFound);
                }

                if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
                {
                    return Result<ExamShiftResponse>.Failure(
                        "CONFLICT: Không thể mở thêm ca thi cho kỳ thi đã kết thúc hoặc đã hủy.");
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

                var blueprintDurationMinutes = session.ExamStructureId.HasValue
                    ? await _context.ExamStructures.AsNoTracking()
                        .Where(es => es.Id == session.ExamStructureId.Value)
                        .Select(es => (int?)es.DurationMinutes)
                        .FirstOrDefaultAsync(ct)
                    : await _context.ExamStructures.AsNoTracking()
                        .Where(es => es.CourseId == session.CourseId
                            && es.StructureKind == ExamStructureKind.Official
                            && es.IsActive)
                        .Select(es => (int?)es.DurationMinutes)
                        .FirstOrDefaultAsync(ct);
                var shiftDurationMinutes = (endTimeUtc - startTimeUtc).TotalMinutes;
                if (blueprintDurationMinutes.HasValue
                    && blueprintDurationMinutes.Value > 0
                    && shiftDurationMinutes < blueprintDurationMinutes.Value)
                {
                    return Result<ExamShiftResponse>.Failure(
                        $"UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) ngắn hơn thời lượng Khung đề thi ({blueprintDurationMinutes.Value} phút). Vui lòng kéo dài khung giờ ca thi.");
                }

                if (request.ExaminerUserId == request.ProctorUserId)
                {
                    return Result<ExamShiftResponse>.Failure("Giảng viên chấm thi không được trùng với người coi thi.");
                }

                var proctor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ProctorUserId, ct);
                if (proctor is null
                    || !proctor.IsActive
                    || proctor.Role != UserRole.Proctor)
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
                        var message = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                            ? $"CONFLICT: Cần ít nhất {demand.Minimum} bộ đề cho {demand.Minimum} ca thi. Số bộ đề đã yêu cầu là {requested}."
                            : $"CONFLICT: Cần ít nhất {requiredForNewShift} bộ đề cho chế độ phát đề riêng từng sinh viên (UNIQUE_PER_STUDENT) với lịch thi mới. Số bộ đề đã yêu cầu là {requested}.";
                        return Result<ExamShiftResponse>.Failure(message);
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
                    OriginalEndTime: shift.OriginalEndTime));
            },
            cancellationToken);
    }
}
