using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Notifications;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;

public sealed class BatchOpenExamShiftsCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<BatchOpenExamShiftsCommand, Result<BatchOpenExamShiftsResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<BatchOpenExamShiftsResponse>> Handle(
        BatchOpenExamShiftsCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<BatchOpenExamShiftsResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.IsNullOrWhiteSpace(request.ShiftGroupName))
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Tên nhóm ca thi không được để trống.");
        }

        if (request.StartTime == default || request.EndTime == default)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Thời gian bắt đầu và kết thúc ca thi là bắt buộc.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var startTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.StartTime);
        var endTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.EndTime);

        if (endTimeUtc <= startTimeUtc)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Giờ kết thúc ca thi phải lớn hơn giờ bắt đầu.");
        }

        if (endTimeUtc <= nowUtc)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Giờ kết thúc ca thi phải ở trong tương lai.");
        }

        if (startTimeUtc <= nowUtc)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: SHIFT_START_IN_PAST: Giờ bắt đầu ca thi mới phải ở trong tương lai.");
        }

        if (request.Rooms is null || request.Rooms.Count == 0)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Cần khai báo ít nhất 1 phòng thi cho ca thi.");
        }

        if (!CheckInPhotoPolicy.IsValid(request.CheckInPhotoPolicy))
        {
            return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Chính sách ảnh điểm danh không hợp lệ.");
        }

        var normalizedGroupName = request.ShiftGroupName.Trim();
        var seenRooms = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenProctorIdsInBatch = new HashSet<Guid>();

        foreach (var room in request.Rooms)
        {
            if (room is null || string.IsNullOrWhiteSpace(room.RoomLab))
            {
                return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Mã phòng thi không được để trống.");
            }

            var trimmedLab = room.RoomLab.Trim();
            if (trimmedLab.Length > 50)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Mã phòng thi không được vượt quá 50 ký tự.");
            }

            var combinedShiftName = request.Rooms.Count == 1
                ? normalizedGroupName
                : $"{normalizedGroupName} - {trimmedLab}";
            if (combinedShiftName.Length > 100)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure("BAD_REQUEST: Tổng độ dài tên ca và tên phòng thi không được vượt quá 100 ký tự.");
            }

            if (room.MaxSeats < OfficialExamRules.MinSeat || room.MaxSeats > OfficialExamRules.MaxSeat)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    $"UNPROCESSABLE: Sức chứa phòng thi phải từ {OfficialExamRules.MinSeat} đến {OfficialExamRules.MaxSeat} sinh viên/phòng (mặc định {OfficialExamRules.DefaultShiftCapacity}).");
            }

            if (!seenRooms.Add(trimmedLab))
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    $"CONFLICT: Mã phòng thi '{trimmedLab}' bị khai báo trùng lặp trong cùng một ca thi.");
            }

            if (!room.ProctorUserId.HasValue || room.ProctorUserId.Value == Guid.Empty)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure("UNPROCESSABLE: Vui lòng chọn Giám thị hợp lệ cho từng phòng thi.");
            }

            if (!room.ExaminerUserId.HasValue || room.ExaminerUserId.Value == Guid.Empty)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure("UNPROCESSABLE: Vui lòng chọn Giám khảo hợp lệ cho từng phòng thi.");
            }

            if (room.ProctorUserId.HasValue && room.ExaminerUserId.HasValue
                && room.ProctorUserId.Value == room.ExaminerUserId.Value)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    "UNPROCESSABLE: Giám thị coi thi và Giảng viên chấm thi trong cùng một phòng không được trùng một người.");
            }

            if (room.ProctorUserId.HasValue && !seenProctorIdsInBatch.Add(room.ProctorUserId.Value))
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    "CONFLICT: Một Giám thị không thể coi thi đồng thời ở nhiều phòng trong cùng một ca.");
            }
        }

        return await context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => context.ExecuteOfficialSessionAllocationAsync(
                request.SessionId,
                allocCt => ExecuteLockedAsync(request, normalizedGroupName, startTimeUtc, endTimeUtc, allocCt),
                batchCt),
            cancellationToken);
    }

    private async Task<Result<BatchOpenExamShiftsResponse>> ExecuteLockedAsync(
        BatchOpenExamShiftsCommand request,
        string normalizedGroupName,
        DateTime startTimeUtc,
        DateTime endTimeUtc,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .AsNoTracking()
            .Where(item => item.Id == request.SessionId)
            .Select(item => new { item.Id, item.Status, item.Title, item.ExamAttemptType, item.SemesterId, item.CourseId, item.ExamStructureId, item.RequiredSetCount, item.HandedOverAt, item.PreparationDeadline, item.ExamDistributionMode })
            .FirstOrDefaultAsync(cancellationToken);

        if (session is null)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<BatchOpenExamShiftsResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Không thể mở thêm ca thi cho kỳ thi đã kết thúc hoặc đã hủy.");
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            session.SemesterId,
            session.CourseId,
            cancellationToken,
            _clock);
        if (semesterOpenError is not null)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure(semesterOpenError);
        }

        var semesterWindowError = await OfficialExamSchedulingHelper.ValidateShiftWithinSemesterAsync(
            context,
            session.SemesterId,
            startTimeUtc,
            endTimeUtc,
            cancellationToken);
        if (semesterWindowError is not null)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure(semesterWindowError);
        }

        var shiftDurationMinutes = (endTimeUtc - startTimeUtc).TotalMinutes;
        if (shiftDurationMinutes < OfficialExamRules.MinShiftDurationMinutes)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure(
                $"UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT: Độ dài ca thi ({(int)Math.Floor(shiftDurationMinutes)} phút) phải tối thiểu {OfficialExamRules.MinShiftDurationMinutes} phút.");
        }

        var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
            context,
            session.Id,
            session.ExamStructureId,
            cancellationToken);
        if (blueprintMinutes.HasValue && shiftDurationMinutes < blueprintMinutes.Value)
        {
            return Result<BatchOpenExamShiftsResponse>.Failure(
                ExamPaperRules.BuildShortShiftDurationError(shiftDurationMinutes, blueprintMinutes.Value));
        }

        var bufferWarning = await ExamPaperRules.ResolveShiftBufferWarningAsync(
            context,
            session.Id,
            blueprintMinutes,
            session.CourseId,
            shiftDurationMinutes,
            cancellationToken);

        var proctorIds = request.Rooms!
            .Where(room => room.ProctorUserId.HasValue)
            .Select(room => room.ProctorUserId!.Value)
            .Distinct()
            .ToList();

        var examinerIds = request.Rooms!
            .Where(room => room.ExaminerUserId.HasValue)
            .Select(room => room.ExaminerUserId!.Value)
            .Distinct()
            .ToList();

        var referencedUserIds = proctorIds.Concat(examinerIds).Distinct().ToList();
        var referencedUsers = referencedUserIds.Count == 0
            ? new Dictionary<Guid, (string FullName, string Role, bool IsActive)>()
            : (await context.Users
                .AsNoTracking()
                .Where(user => referencedUserIds.Contains(user.Id))
                .Select(user => new { user.Id, user.FullName, user.Role, user.IsActive })
                .ToListAsync(cancellationToken))
                .ToDictionary(user => user.Id, user => (user.FullName, user.Role, user.IsActive));

        foreach (var proctorId in proctorIds)
        {
            if (!referencedUsers.TryGetValue(proctorId, out var user)
                || !user.IsActive
                || !OfficialExamStaffRules.IsEligibleProctorRole(user.Role))
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    "UNPROCESSABLE: Tài khoản Giám thị được chọn không hợp lệ hoặc đã ngừng hoạt động.");
            }
        }

        var departmentLecturerIds = examinerIds.Count == 0
            ? []
            : await OfficialExamStaffRules.GetDepartmentLecturerIdsForCourseAsync(
                context,
                session.CourseId,
                session.SemesterId != Guid.Empty ? session.SemesterId : null,
                cancellationToken);

        foreach (var examinerId in examinerIds)
        {
            if (!referencedUsers.TryGetValue(examinerId, out var user)
                || !user.IsActive
                || user.Role != UserRole.Lecturer)
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    "UNPROCESSABLE: Tài khoản Giám khảo được chọn không hợp lệ hoặc đã ngừng hoạt động.");
            }

            if (departmentLecturerIds.Count > 0 && !departmentLecturerIds.Contains(examinerId))
            {
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    "UNPROCESSABLE: Giám khảo chấm thi phải là Giảng viên thuộc bộ môn của môn thi này.");
            }
        }

        var turnaroundBuffer = TimeSpan.FromMinutes(OfficialExamRules.MinShiftTurnaroundMinutes);
        var bufferedStartUtc = startTimeUtc - turnaroundBuffer;
        var bufferedEndUtc = endTimeUtc + turnaroundBuffer;
        var nearbyShifts = await OfficialExamSchedulingHelper.LoadNearbyShiftsAsync(
            context,
            bufferedStartUtc,
            bufferedEndUtc,
            excludeShiftIds: null,
            cancellationToken);

        var overlappingShifts = nearbyShifts
            .Where(existing => existing.StartTime < endTimeUtc && startTimeUtc < existing.EffectiveOccupiedEndUtc)
            .ToList();
        var turnaroundShifts = nearbyShifts
            .Where(existing =>
                !(existing.StartTime < endTimeUtc && startTimeUtc < existing.EffectiveOccupiedEndUtc)
                && existing.StartTime < bufferedEndUtc
                && bufferedStartUtc < existing.EffectiveOccupiedEndUtc)
            .ToList();

        foreach (var room in request.Rooms!)
        {
            var trimmedLab = room.RoomLab!.Trim();
            var roomConflict = overlappingShifts.FirstOrDefault(item =>
                string.Equals(item.RoomLab.Trim(), trimmedLab, StringComparison.OrdinalIgnoreCase));
            if (roomConflict is not null)
            {
                var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(roomConflict.StartTime, roomConflict.EffectiveOccupiedEndUtc);
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    $"CONFLICT: Phòng thi '{trimmedLab}' đã có ca '{roomConflict.ShiftName}' ({window}). Vui lòng chọn phòng khác hoặc đổi khung giờ.");
            }

            if (room.ProctorUserId.HasValue)
            {
                var proctorConflict = overlappingShifts.FirstOrDefault(item =>
                    item.ProctorUserId == room.ProctorUserId.Value);
                if (proctorConflict is not null)
                {
                    var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(proctorConflict.StartTime, proctorConflict.EffectiveOccupiedEndUtc);
                    return Result<BatchOpenExamShiftsResponse>.Failure(
                        $"CONFLICT: Giám thị '{referencedUsers[room.ProctorUserId.Value].FullName}' đang coi ca '{proctorConflict.ShiftName}' tại {proctorConflict.RoomLab} ({window}). Vui lòng chọn Giám thị khác hoặc đổi khung giờ.");
                }
            }

            var roomTurnaroundConflict = turnaroundShifts.FirstOrDefault(item =>
                string.Equals(item.RoomLab.Trim(), trimmedLab, StringComparison.OrdinalIgnoreCase));
            if (roomTurnaroundConflict is not null)
            {
                var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(roomTurnaroundConflict.StartTime, roomTurnaroundConflict.EffectiveOccupiedEndUtc);
                return Result<BatchOpenExamShiftsResponse>.Failure(
                    $"CONFLICT: Phòng thi '{trimmedLab}' cần cách ca '{roomTurnaroundConflict.ShiftName}' ({window}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca và điểm danh.");
            }

            if (room.ProctorUserId.HasValue)
            {
                var proctorTurnaroundConflict = turnaroundShifts.FirstOrDefault(item =>
                    item.ProctorUserId == room.ProctorUserId.Value);
                if (proctorTurnaroundConflict is not null)
                {
                    var window = OfficialExamSchedulingHelper.FormatVietnamTimeRange(proctorTurnaroundConflict.StartTime, proctorTurnaroundConflict.EffectiveOccupiedEndUtc);
                    return Result<BatchOpenExamShiftsResponse>.Failure(
                        $"CONFLICT: Giám thị '{referencedUsers[room.ProctorUserId.Value].FullName}' cần cách ca '{proctorTurnaroundConflict.ShiftName}' tại {proctorTurnaroundConflict.RoomLab} ({window}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca.");
                }
            }
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        if (session.RequiredSetCount is int requested
            && session.ExamDistributionMode is ExamDistributionModes.SharedPerShift or ExamDistributionModes.UniquePerStudent)
        {
            var rooms = await ExamPaperRules.ActiveRooms(context, [session.Id]).ToListAsync(cancellationToken);
            var hasPublishedShift = rooms.Any(r => r.IsExamPublished);
            foreach (var room in request.Rooms!)
            {
                rooms.Add(new ExamPaperRules.RoomDemand(
                    session.Id,
                    room.MaxSeats,
                    startTimeUtc,
                    endTimeUtc,
                    IsExamPublished: false,
                    startTimeUtc,
                    endTimeUtc,
                    Assigned: 0));
            }
            var candidateCount = session.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
                ? await context.OfficialExamCandidates.AsNoTracking()
                    .CountAsync(c => c.SessionId == session.Id, cancellationToken)
                : 0;
            var demand = ExamPaperRules.SetDemand(session.ExamDistributionMode, rooms, candidateCount);
            var requiredForNewShifts = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                ? demand.Minimum
                : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);
            if (requiredForNewShifts > requested)
            {
                var isEditableSessionStage = string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(session.Status, "in_progress", StringComparison.OrdinalIgnoreCase);
                if (session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                    && isEditableSessionStage)
                {
                    var hasActiveHandover = session.HandedOverAt.HasValue
                        || hasPublishedShift
                        || await context.OfficialExamSessionSets.AsNoTracking()
                            .AnyAsync(ss => ss.SessionId == session.Id && ss.RevokedAt == null, cancellationToken);
                    if (!hasActiveHandover)
                    {
                        var trackedSession = await context.OfficialExamSessions
                            .Include(s => s.Course)
                                .ThenInclude(c => c.AcademicProgram)
                            .FirstOrDefaultAsync(s => s.Id == session.Id, cancellationToken);
                        if (trackedSession is not null)
                        {
                            trackedSession.RequiredSetCount = requiredForNewShifts;
                            context.AuditLogs.Add(new AuditLog
                            {
                                UserId = request.ActorUserId,
                                EntityName = "official_exam_sessions",
                                EntityId = session.Id,
                                Action = "UPDATE_PREPARATION_COUNT",
                                OldValues = requested.ToString(),
                                NewValues = requiredForNewShifts.ToString(),
                                CreatedAt = nowUtc
                            });
                            var departmentHeadId = AcademicCourseOwnership.EffectiveDepartmentHead(trackedSession.Course);
                            if (departmentHeadId.HasValue
                                && departmentHeadId.Value != request.ActorUserId
                                && await context.Users.AsNoTracking().AnyAsync(u => u.Id == departmentHeadId.Value && u.IsActive, cancellationToken))
                            {
                                var deadlineLabel = session.PreparationDeadline.HasValue
                                    ? $" (hạn bàn giao: {session.PreparationDeadline.Value.AddHours(7):dd/MM/yyyy HH:mm})"
                                    : string.Empty;
                                context.Notifications.Add(WorkflowNotificationFactory.Create(
                                    departmentHeadId.Value,
                                    WorkflowNotificationTypes.ExamPreparationRequested,
                                    $"Điều chỉnh số đề thi {trackedSession.Course.Code}",
                                    $"Phòng Khảo thí mở thêm ca thi nên số đề đợt thi {trackedSession.Title} tự động tăng từ {requested} thành {requiredForNewShifts} bộ{deadlineLabel}.",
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
                        && await context.AuditLogs.AsNoTracking()
                            .AnyAsync(a => a.EntityName == "official_exam_sessions"
                                && a.EntityId == session.Id
                                && a.Action == UpdateExamShiftStatus.UpdateExamShiftStatusCommandHandler.ExposedExamSetAuditAction, cancellationToken);
                    if (!hasSystemFaultCancelledHistory)
                    {
                        var message = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
                            ? $"CONFLICT: Cần ít nhất {demand.Minimum} bộ đề cho {demand.Minimum} ca thi. Số bộ đề đã yêu cầu là {requested}."
                            : $"CONFLICT: Cần ít nhất {requiredForNewShifts} bộ đề cho chế độ phát đề riêng từng sinh viên (UNIQUE_PER_STUDENT) với lịch thi mới. Số bộ đề đã yêu cầu là {requested}.";
                        return Result<BatchOpenExamShiftsResponse>.Failure(message);
                    }
                }
            }
        }

        var createdShifts = new List<RealExamSessionShift>(request.Rooms.Count);
        foreach (var room in request.Rooms)
        {
            var trimmedLab = room.RoomLab!.Trim();
            var shiftName = request.Rooms.Count == 1
                ? normalizedGroupName
                : $"{normalizedGroupName} - {trimmedLab}";
            createdShifts.Add(new RealExamSessionShift
            {
                Id = Guid.NewGuid(),
                SessionId = session.Id,
                ShiftName = shiftName,
                RoomLab = trimmedLab,
                MaxSeats = room.MaxSeats,
                OriginalStartTime = startTimeUtc,
                OriginalEndTime = endTimeUtc,
                StartTime = startTimeUtc,
                EndTime = endTimeUtc,
                ProctorUserId = room.ProctorUserId,
                ExaminerUserId = room.ExaminerUserId,
                Status = "scheduled",
                CheckInPhotoPolicy = request.CheckInPhotoPolicy,
                AllowMultipleDisplays = request.AllowMultipleDisplays,
                EnforceUniqueDevice = request.EnforceUniqueDevice,
                EnableKeyboardLockdown = request.EnableKeyboardLockdown,
                EnableFocusMonitoring = request.EnableFocusMonitoring,
                PolicyVersion = 1,
                IsExamPublished = false,
                CreatedAt = nowUtc
            });
        }

        context.RealExamSessionShifts.AddRange(createdShifts);
        context.AuditLogs.Add(new AuditLog
        {
            UserId = request.ActorUserId,
            Action = "OFFICIAL_EXAM_SHIFTS_BATCH_CREATED",
            EntityName = nameof(OfficialExamSession),
            EntityId = session.Id,
            NewValues = JsonSerializer.Serialize(new
            {
                sessionId = session.Id,
                shiftGroupName = normalizedGroupName,
                startTime = startTimeUtc,
                endTime = endTimeUtc,
                policy = new
                {
                    request.CheckInPhotoPolicy,
                    request.AllowMultipleDisplays,
                    request.EnforceUniqueDevice,
                    request.EnableKeyboardLockdown,
                    request.EnableFocusMonitoring,
                    policyVersion = 1
                },
                rooms = createdShifts.Select(item => new { item.Id, item.RoomLab, item.MaxSeats }).ToArray()
            }),
            CreatedAt = nowUtc
        });

        await context.SaveChangesAsync(cancellationToken);

        var normalizedAttemptType = string.IsNullOrWhiteSpace(session.ExamAttemptType)
            ? OfficialExamAttemptType.FinalExam
            : session.ExamAttemptType;

        var shiftResponses = createdShifts
            .Select(shift => new ExamShiftResponse(
                shift.Id,
                shift.SessionId,
                shift.ShiftName,
                shift.RoomLab,
                shift.StartTime,
                shift.EndTime,
                shift.ProctorUserId,
                shift.Status,
                shift.ExaminerUserId,
                shift.ExaminerUserId.HasValue && referencedUsers.TryGetValue(shift.ExaminerUserId.Value, out var ex) ? ex.FullName : null,
                shift.ProctorUserId.HasValue && referencedUsers.TryGetValue(shift.ProctorUserId.Value, out var pr) ? pr.FullName : null,
                shift.MaxSeats,
                IsExamPublished: false,
                IsGradesPublished: false,
                GradesPublishedAt: null,
                CertificateHash: null,
                ExamAttemptType: normalizedAttemptType,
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
                BufferWarning: bufferWarning))
            .ToList();

        return Result<BatchOpenExamShiftsResponse>.Success(new BatchOpenExamShiftsResponse(
            session.Id,
            normalizedGroupName,
            createdShifts.Count,
            createdShifts.Sum(shift => shift.MaxSeats),
            shiftResponses,
            BufferWarning: bufferWarning));
    }
}
