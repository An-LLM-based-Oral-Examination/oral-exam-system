using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;

public sealed class ReorganizeSessionShiftsCommandHandler(
    IApplicationDbContext context,
    IOfficialExamRandomGenerator? randomGenerator = null,
    TimeProvider? clock = null)
    : IRequestHandler<ReorganizeSessionShiftsCommand, Result<ReorganizeSessionShiftsResponse>>
{
    private readonly IOfficialExamRandomGenerator _randomGenerator =
        randomGenerator ?? CryptoOfficialExamRandomGenerator.Instance;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<ReorganizeSessionShiftsResponse>> Handle(
        ReorganizeSessionShiftsCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorRole is not null
            && !string.Equals(request.ActorRole, UserRole.ExaminationOfficer, StringComparison.Ordinal))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (!await OfficialExamAuthorization.IsActiveOfficerAsync(context, request.ActorUserId, cancellationToken))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.SessionId == Guid.Empty)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        var normalizedOperation = request.Operation?.Trim().ToUpperInvariant() ?? string.Empty;
        if (normalizedOperation is not (
            ShiftReorganizeOperations.SplitToNewShift
            or ShiftReorganizeOperations.MergeIntoShift
            or ShiftReorganizeOperations.DissolveShifts))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Thao tác tổ chức lại ca thi không hợp lệ (chỉ hỗ trợ SPLIT_TO_NEW_SHIFT, MERGE_INTO_SHIFT hoặc DISSOLVE_SHIFTS).");
        }

        if (request.SourceShiftIds is null || request.SourceShiftIds.Count == 0 || request.SourceShiftIds.Any(id => id == Guid.Empty))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Danh sách phòng thi nguồn (SourceShiftIds) không được để trống.");
        }

        if (!string.IsNullOrWhiteSpace(request.CancelReason) && request.CancelReason.Trim().Length > 500)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "VALIDATION: Lý do hủy phòng thi không được vượt quá 500 ký tự.");
        }

        return await context.ExecuteOfficialShiftScheduleBatchAsync(
            batchCt => context.ExecuteOfficialSessionAllocationAsync(
                request.SessionId,
                allocCt => ExecuteWithShiftRowLocksAsync(request, normalizedOperation, allocCt),
                batchCt),
            cancellationToken);
    }

    private async Task<Result<ReorganizeSessionShiftsResponse>> ExecuteWithShiftRowLocksAsync(
        ReorganizeSessionShiftsCommand request,
        string normalizedOperation,
        CancellationToken cancellationToken)
    {
        var lockTargetIds = request.SourceShiftIds
            .Concat(request.RecipientShiftIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .OrderBy(id => id)
            .ToList();

        return await LockNextShiftAsync(0, cancellationToken);

        Task<Result<ReorganizeSessionShiftsResponse>> LockNextShiftAsync(int index, CancellationToken currentToken)
        {
            if (index >= lockTargetIds.Count)
            {
                return ExecuteLockedAsync(request, normalizedOperation, currentToken);
            }

            var nextShiftId = lockTargetIds[index];
            return context.ExecuteShiftMutationAsync(
                nextShiftId,
                isOfficial: true,
                innerToken => LockNextShiftAsync(index + 1, innerToken),
                currentToken);
        }
    }

    private async Task<Result<ReorganizeSessionShiftsResponse>> ExecuteLockedAsync(
        ReorganizeSessionShiftsCommand request,
        string normalizedOperation,
        CancellationToken cancellationToken)
    {
        var session = await context.OfficialExamSessions
            .FirstOrDefaultAsync(item => item.Id == request.SessionId, cancellationToken);
        if (session is null)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Kỳ thi đã kết thúc hoặc đã hủy, không thể tổ chức lại ca thi.");
        }

        if (!string.Equals(session.Status, "scheduled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "CONFLICT: Chỉ có thể tổ chức lại ca thi khi đợt thi đang ở trạng thái Đã lên lịch.");
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            context,
            session.SemesterId,
            session.CourseId,
            cancellationToken,
            _clock);
        if (semesterOpenError is not null)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(semesterOpenError);
        }

        var allSessionShifts = await context.RealExamSessionShifts
            .Where(shift => shift.SessionId == session.Id)
            .OrderBy(shift => shift.StartTime)
            .ThenBy(shift => shift.EndTime)
            .ThenBy(shift => shift.RoomLab)
            .ThenBy(shift => shift.Id)
            .ToListAsync(cancellationToken);

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var sessionShiftById = allSessionShifts.ToDictionary(shift => shift.Id);
        var distinctSourceIds = request.SourceShiftIds.Distinct().ToList();
        var sourceShifts = new List<RealExamSessionShift>(distinctSourceIds.Count);

        foreach (var sourceId in distinctSourceIds)
        {
            if (!sessionShiftById.TryGetValue(sourceId, out var matchedShift))
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    $"NOT_FOUND: Phòng thi '{sourceId}' không tồn tại hoặc không thuộc đợt thi này.");
            }

            if (matchedShift.IsExamPublished || matchedShift.PublishedAt.HasValue)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    $"CONFLICT: Phòng thi '{matchedShift.RoomLab}' đã công bố đề thi, không thể tách/gộp/giải tán.");
            }

            if (!string.Equals(matchedShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    $"CONFLICT: Phòng thi '{matchedShift.RoomLab}' không còn ở trạng thái Đã lên lịch.");
            }

            if (matchedShift.StartTime != default
                && OfficialExamSchedulingHelper.NormalizeUtc(matchedShift.StartTime) <= nowUtc)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    $"CONFLICT: SHIFT_LOCKED_AFTER_START_OR_PUBLISH: Phòng thi '{matchedShift.RoomLab}' đã bước vào giờ bắt đầu thi nên không thể tách/gộp/giải tán. Nếu phòng chưa thi, vui lòng dời giờ bắt đầu sang tương lai hoặc hủy phòng.");
            }

            sourceShifts.Add(matchedShift);
        }

        var sourceIdSet = distinctSourceIds.ToHashSet();
        var sourceTicketsQuery = context.StudentExamTickets.Where(ticket => sourceIdSet.Contains(ticket.ShiftId));

        if (await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(
                submission => sourceTicketsQuery.Any(ticket => ticket.Id == submission.TicketId),
                cancellationToken))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                $"CONFLICT: {ShiftMutationErrors.HasSubmissions}");
        }

        if (await context.ExamAntiCheatLogs.AsNoTracking().AnyAsync(
                log => sourceIdSet.Contains(log.ShiftId) || sourceTicketsQuery.Any(ticket => ticket.Id == log.TicketId),
                cancellationToken))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                $"CONFLICT: {ShiftMutationErrors.HasAntiCheatLogs}");
        }

        if (await ShiftMutationGuard.HasProtectedTicketActivityAsync(context, sourceTicketsQuery, cancellationToken))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                $"CONFLICT: {ShiftMutationErrors.HasUsedTickets}");
        }

        var overridesResult = ParseRoomOverrides(request.RoomOverrides, sourceIdSet);
        if (!overridesResult.IsSuccess)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(overridesResult.Error);
        }

        var sourceTickets = await context.StudentExamTickets
            .Where(ticket => sourceIdSet.Contains(ticket.ShiftId))
            .OrderBy(ticket => ticket.ShiftId)
            .ThenBy(ticket => ticket.SeatNumber)
            .ToListAsync(cancellationToken);

        return normalizedOperation switch
        {
            ShiftReorganizeOperations.SplitToNewShift => await HandleSplitOrMergeAsync(
                request,
                session,
                allSessionShifts,
                sourceShifts,
                sourceTickets,
                overridesResult.Value,
                isMerge: false,
                cancellationToken),
            ShiftReorganizeOperations.MergeIntoShift => await HandleSplitOrMergeAsync(
                request,
                session,
                allSessionShifts,
                sourceShifts,
                sourceTickets,
                overridesResult.Value,
                isMerge: true,
                cancellationToken),
            _ => await HandleDissolveAsync(
                request,
                session,
                allSessionShifts,
                sourceShifts,
                sourceTickets,
                cancellationToken)
        };
    }

    private async Task<Result<ReorganizeSessionShiftsResponse>> HandleSplitOrMergeAsync(
        ReorganizeSessionShiftsCommand request,
        OfficialExamSession session,
        List<RealExamSessionShift> allSessionShifts,
        List<RealExamSessionShift> sourceShifts,
        List<StudentExamTicket> sourceTickets,
        Dictionary<Guid, ReorganizeRoomOverrideDto> overridesByShiftId,
        bool isMerge,
        CancellationToken cancellationToken)
    {
        if (!request.TargetStartTime.HasValue || !request.TargetEndTime.HasValue
            || request.TargetStartTime.Value == default || request.TargetEndTime.Value == default)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Khung giờ bắt đầu và kết thúc đích (TargetStartTime / TargetEndTime) là bắt buộc.");
        }

        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var targetStartUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.TargetStartTime.Value);
        var targetEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(request.TargetEndTime.Value);

        if (targetEndUtc <= targetStartUtc)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Giờ kết thúc ca thi đích phải sau giờ bắt đầu.");
        }

        var sourceIdSet = sourceShifts.Select(shift => shift.Id).ToHashSet();
        var activeNonSourceShifts = allSessionShifts
            .Where(shift => !sourceIdSet.Contains(shift.Id)
                && !string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            .ToList();

        List<RealExamSessionShift> existingTargetGroupRooms = [];
        if (isMerge)
        {
            var matchingTargetRooms = activeNonSourceShifts
                .Where(shift => MatchesGroupWindow(shift, targetStartUtc, targetEndUtc))
                .ToList();

            if (matchingTargetRooms.Count == 0)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "NOT_FOUND: Không tìm thấy ca thi đích đang hoạt động khớp với khung giờ được chọn để dồn phòng.");
            }

            if (matchingTargetRooms.Any(shift =>
                    shift.IsExamPublished
                    || shift.PublishedAt.HasValue
                    || !string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)))
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "CONFLICT: Ca thi đích đã công bố đề hoặc đang/đã diễn ra, không thể dồn thêm phòng vào.");
            }

            var canonicalTarget = matchingTargetRooms[0];
            targetStartUtc = OfficialExamSchedulingHelper.NormalizeUtc(canonicalTarget.OriginalStartTime ?? canonicalTarget.StartTime);
            targetEndUtc = OfficialExamSchedulingHelper.NormalizeUtc(canonicalTarget.OriginalEndTime ?? canonicalTarget.EndTime);
            existingTargetGroupRooms = matchingTargetRooms;

            if (targetEndUtc <= nowUtc || targetStartUtc <= nowUtc)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "CONFLICT: SHIFT_LOCKED_AFTER_START_OR_PUBLISH: Ca thi đích đã bước vào giờ bắt đầu hoặc đã quá giờ kết thúc, không thể dồn thêm phòng vào.");
            }
        }
        else
        {
            if (targetStartUtc <= nowUtc)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "UNPROCESSABLE: Giờ bắt đầu ca thi mới phải ở trong tương lai.");
            }

            var overlapsExistingActiveGroup = activeNonSourceShifts
                .Any(shift => MatchesGroupWindow(shift, targetStartUtc, targetEndUtc)
                    && (shift.IsExamPublished
                        || shift.PublishedAt.HasValue
                        || !string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase)));
            if (overlapsExistingActiveGroup)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "CONFLICT: Khung giờ đích trùng với một ca thi đã công bố đề hoặc đang diễn ra.");
            }

            existingTargetGroupRooms = activeNonSourceShifts
                .Where(shift => MatchesGroupWindow(shift, targetStartUtc, targetEndUtc))
                .ToList();
        }

        if (sourceShifts.Any(shift => MatchesExactGroupWindow(shift, targetStartUtc, targetEndUtc)))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "VALIDATION: Phòng thi nguồn đã nằm trong chính khung giờ ca thi đích.");
        }

        var durationMinutes = (targetEndUtc - targetStartUtc).TotalMinutes;
        if (durationMinutes < OfficialExamRules.MinShiftDurationMinutes)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                $"UNPROCESSABLE: SHIFT_DURATION_TOO_SHORT: Độ dài ca thi ({(int)Math.Floor(durationMinutes)} phút) phải tối thiểu {OfficialExamRules.MinShiftDurationMinutes} phút.");
        }

        var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
            context,
            session.Id,
            session.ExamStructureId,
            cancellationToken);
        if (blueprintMinutes.HasValue && durationMinutes < blueprintMinutes.Value)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                ExamPaperRules.BuildShortShiftDurationError(durationMinutes, blueprintMinutes.Value));
        }

        var semesterWindowError = await OfficialExamSchedulingHelper.ValidateShiftWithinSemesterAsync(
            context,
            session.SemesterId,
            targetStartUtc,
            targetEndUtc,
            cancellationToken);
        if (semesterWindowError is not null)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(semesterWindowError);
        }

        var resolvedGroupName = ResolveTargetGroupName(
            request.TargetShiftGroupName,
            existingTargetGroupRooms,
            activeNonSourceShifts);
        if (resolvedGroupName.Length > 80)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Tên nhóm ca thi không được vượt quá 80 ký tự.");
        }

        var plannedMoves = new List<PlannedRoomMove>(sourceShifts.Count);
        foreach (var sourceShift in sourceShifts)
        {
            overridesByShiftId.TryGetValue(sourceShift.Id, out var roomOverride);
            var effectiveRoomLab = !string.IsNullOrWhiteSpace(roomOverride?.RoomLab)
                ? roomOverride.RoomLab.Trim()
                : sourceShift.RoomLab.Trim();
            if (effectiveRoomLab.Length > 50)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "BAD_REQUEST: Mã phòng thi không được vượt quá 50 ký tự.");
            }

            var effectiveProctorId = roomOverride?.ProctorUserId ?? sourceShift.ProctorUserId;
            var effectiveExaminerId = roomOverride?.ExaminerUserId ?? sourceShift.ExaminerUserId;
            plannedMoves.Add(new PlannedRoomMove(sourceShift, effectiveRoomLab, effectiveProctorId, effectiveExaminerId));
        }

        var totalRoomsInTargetGroup = existingTargetGroupRooms.Count + plannedMoves.Count;
        foreach (var move in plannedMoves)
        {
            var candidateShiftName = BuildShiftDisplayName(resolvedGroupName, move.EffectiveRoomLab, totalRoomsInTargetGroup);
            if (candidateShiftName.Length > 100)
            {
                return Result<ReorganizeSessionShiftsResponse>.Failure(
                    "BAD_REQUEST: Tổng độ dài tên ca và tên phòng thi không được vượt quá 100 ký tự.");
            }
        }

        var conflictResult = await DetectConflictsAndSuggestAsync(
            session,
            plannedMoves,
            sourceIdSet,
            targetStartUtc,
            targetEndUtc,
            cancellationToken);

        if (sourceTickets.Count > 0)
        {
            var movedStudentIds = sourceTickets.Select(t => t.StudentId).Distinct().ToList();
            var busyStudents = await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                context,
                movedStudentIds,
                session.Id,
                targetStartUtc,
                targetEndUtc,
                excludeTicketId: null,
                cancellationToken);
            if (busyStudents.Count > 0)
            {
                var firstBusy = busyStudents.Values.SelectMany(x => x).OrderBy(x => x.StartTimeUtc).First();
                var shiftOfStudent = sourceTickets.First(t => t.StudentId == firstBusy.StudentId).ShiftId;
                var msg = $"STUDENT_SHIFT_TIME_CONFLICT: Thí sinh '{firstBusy.StudentCode}' đã có lịch thi môn {firstBusy.CourseCode} tại {firstBusy.RoomLab} ({OfficialExamSchedulingHelper.FormatVietnamTimeRange(firstBusy.StartTimeUtc, firstBusy.EffectiveEndUtc)}) trùng khung giờ đích.";
                conflictResult.Conflicts.Add(new ReorganizeShiftConflictDto(shiftOfStudent, "studentSchedule", msg));
            }
        }

        if (!request.DryRun && conflictResult.Conflicts.Count > 0)
        {
            var firstConflict = conflictResult.Conflicts[0];
            var errorPrefix = conflictResult.HasUnprocessableStaffRule ? "UNPROCESSABLE" : "CONFLICT";
            return Result<ReorganizeSessionShiftsResponse>.Failure($"{errorPrefix}: {firstConflict.Message}");
        }

        var ticketsByShiftId = sourceTickets
            .GroupBy(ticket => ticket.ShiftId)
            .ToDictionary(group => group.Key, group => group.ToList());
        var ticketsWithDraftPapers = sourceTickets
            .Where(ticket => ticket.SessionSetId.HasValue || ticket.ExamCode is not null)
            .ToList();

        var simulatedShiftWindows = BuildSimulatedActiveShiftsForSplitMerge(
            allSessionShifts,
            plannedMoves,
            existingTargetGroupRooms,
            resolvedGroupName,
            targetStartUtc,
            targetEndUtc,
            request.RenumberPreOpenShifts);

        var demandSummary = await EvaluateSetDemandAndSyncPreHandoverAsync(
            session,
            simulatedShiftWindows,
            applyClamp: !request.DryRun && conflictResult.Conflicts.Count == 0,
            cancellationToken);

        var simById = simulatedShiftWindows.ToDictionary(item => item.ShiftId);
        var roomPreviews = plannedMoves
            .Select(move =>
            {
                var assignedCount = ticketsByShiftId.GetValueOrDefault(move.Shift.Id)?.Count ?? 0;
                var sim = simById[move.Shift.Id];
                return new ReorganizeRoomPreviewDto(
                    move.Shift.Id,
                    sim.ShiftName,
                    move.EffectiveRoomLab,
                    targetStartUtc,
                    targetEndUtc,
                    move.Shift.MaxSeats,
                    move.Shift.MaxSeats,
                    assignedCount,
                    assignedCount,
                    ReorganizePreviewActions.Moved);
            })
            .ToList();

        if (!request.DryRun)
        {
            var oldSnapshot = sourceShifts
                .Select(shift => new
                {
                    shift.Id,
                    shift.ShiftName,
                    shift.RoomLab,
                    shift.StartTime,
                    shift.EndTime,
                    shift.OriginalStartTime,
                    shift.OriginalEndTime,
                    shift.ProctorUserId,
                    shift.ExaminerUserId
                })
                .ToArray();

            foreach (var ticket in ticketsWithDraftPapers)
            {
                ticket.SessionSetId = null;
                ticket.SessionSet = null;
                ticket.ClearExamCodeForUnassignedPaper();
            }

            foreach (var move in plannedMoves)
            {
                var sim = simById[move.Shift.Id];
                move.Shift.RoomLab = move.EffectiveRoomLab;
                move.Shift.ProctorUserId = move.EffectiveProctorId;
                move.Shift.ExaminerUserId = move.EffectiveExaminerId;
                move.Shift.StartTime = targetStartUtc;
                move.Shift.EndTime = targetEndUtc;
                move.Shift.OriginalStartTime = targetStartUtc;
                move.Shift.OriginalEndTime = targetEndUtc;
                move.Shift.ShiftName = sim.ShiftName;
            }

            foreach (var otherShift in allSessionShifts)
            {
                if (sourceIdSet.Contains(otherShift.Id)
                    || string.Equals(otherShift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase)
                    || otherShift.IsExamPublished
                    || otherShift.PublishedAt.HasValue
                    || !string.Equals(otherShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (simById.TryGetValue(otherShift.Id, out var simOther)
                    && !string.Equals(otherShift.ShiftName, simOther.ShiftName, StringComparison.Ordinal))
                {
                    otherShift.ShiftName = simOther.ShiftName;
                }
            }

            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = request.ActorUserId,
                Action = "OFFICIAL_EXAM_SHIFTS_REORGANIZED",
                EntityName = nameof(OfficialExamSession),
                EntityId = session.Id,
                OldValues = JsonSerializer.Serialize(new
                {
                    operation = isMerge ? ShiftReorganizeOperations.MergeIntoShift : ShiftReorganizeOperations.SplitToNewShift,
                    previousRequiredSetCount = demandSummary.PreviousRequiredSetCount,
                    shifts = oldSnapshot
                }),
                NewValues = JsonSerializer.Serialize(new
                {
                    operation = isMerge ? ShiftReorganizeOperations.MergeIntoShift : ShiftReorganizeOperations.SplitToNewShift,
                    targetShiftGroupName = resolvedGroupName,
                    targetStartTime = targetStartUtc,
                    targetEndTime = targetEndUtc,
                    movedStudentCount = sourceTickets.Count,
                    clearedDraftPaperTicketCount = ticketsWithDraftPapers.Count,
                    renumberPreOpenShifts = request.RenumberPreOpenShifts,
                    currentRequiredSetCount = demandSummary.CurrentRequiredSetCount,
                    minimumRequiredSetCount = demandSummary.MinimumRequiredSetCount,
                    requiresAdditionalExamSets = demandSummary.RequiresAdditionalExamSets,
                    roomPreviews
                }),
                CreatedAt = nowUtc
            });

            await context.SaveChangesAsync(cancellationToken);
        }

        var bufferWarning = await ExamPaperRules.ResolveTightShiftBufferWarningAsync(
            context,
            session.Id,
            blueprintMinutes,
            session.CourseId,
            simulatedShiftWindows.Select(s => (s.EndTime - s.StartTime).TotalMinutes),
            cancellationToken);

        return Result<ReorganizeSessionShiftsResponse>.Success(new ReorganizeSessionShiftsResponse(
            session.Id,
            isMerge ? ShiftReorganizeOperations.MergeIntoShift : ShiftReorganizeOperations.SplitToNewShift,
            request.DryRun,
            AffectedShiftCount: roomPreviews.Count,
            MovedStudentCount: sourceTickets.Count,
            ReturnedToWaitingCount: 0,
            ClearedDraftPaperTicketCount: ticketsWithDraftPapers.Count,
            CancelledInsteadOfDeletedCount: 0,
            DeletedShiftCount: 0,
            RequiresAdditionalExamSets: demandSummary.RequiresAdditionalExamSets,
            CurrentRequiredSetCount: demandSummary.CurrentRequiredSetCount,
            MinimumRequiredSetCount: demandSummary.MinimumRequiredSetCount,
            Conflicts: conflictResult.Conflicts,
            RoomPreviews: roomPreviews,
            BufferWarning: bufferWarning));
    }

    private async Task<Result<ReorganizeSessionShiftsResponse>> HandleDissolveAsync(
        ReorganizeSessionShiftsCommand request,
        OfficialExamSession session,
        List<RealExamSessionShift> allSessionShifts,
        List<RealExamSessionShift> sourceShifts,
        List<StudentExamTicket> sourceTickets,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;
        var sourceIdSet = sourceShifts.Select(shift => shift.Id).ToHashSet();

        var normalizedMode = string.IsNullOrWhiteSpace(request.DissolveStudentMode)
            ? (sourceTickets.Count == 0 ? DissolveStudentModes.ReturnToWaitingList : string.Empty)
            : request.DissolveStudentMode.Trim().ToUpperInvariant();

        if (normalizedMode is not (DissolveStudentModes.RedistributeToShifts or DissolveStudentModes.ReturnToWaitingList))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Phương án xử lý thí sinh khi giải tán (DissolveStudentMode) chỉ hỗ trợ REDISTRIBUTE_TO_SHIFTS hoặc RETURN_TO_WAITING_LIST.");
        }

        var shiftsToCancel = new List<RealExamSessionShift>();
        var shiftsToDelete = new List<RealExamSessionShift>();
        foreach (var sourceShift in sourceShifts)
        {
            var startTimeUtc = OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.StartTime);
            if (nowUtc >= startTimeUtc.AddMinutes(-15))
            {
                shiftsToCancel.Add(sourceShift);
            }
            else
            {
                shiftsToDelete.Add(sourceShift);
            }
        }

        var trimmedCancelReason = string.IsNullOrWhiteSpace(request.CancelReason)
            ? null
            : request.CancelReason.Trim();
        if (!request.DryRun && shiftsToCancel.Count > 0 && string.IsNullOrWhiteSpace(trimmedCancelReason))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "UNPROCESSABLE: CANCEL_REASON_REQUIRED: Có phòng thi đã vào mốc 15 phút trước giờ bắt đầu nên chuyển sang Hủy lưu vết; bắt buộc nhập lý do hủy (1–500 ký tự).");
        }

        var sessionShiftById = allSessionShifts.ToDictionary(shift => shift.Id);
        var distinctRecipientIds = (request.RecipientShiftIds ?? [])
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (request.RecipientShiftIds is not null && request.RecipientShiftIds.Any(id => id == Guid.Empty))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Danh sách phòng nhận chứa mã không hợp lệ.");
        }

        if (distinctRecipientIds.Any(sourceIdSet.Contains))
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Danh sách phòng nhận (RecipientShiftIds) không được trùng với phòng đang giải tán.");
        }

        if (normalizedMode == DissolveStudentModes.RedistributeToShifts && sourceTickets.Count > 0 && distinctRecipientIds.Count == 0)
        {
            return Result<ReorganizeSessionShiftsResponse>.Failure(
                "BAD_REQUEST: Vui lòng chọn ít nhất một phòng đích (RecipientShiftIds) để nhận thí sinh chuyển sang.");
        }

        var recipientShifts = new List<RealExamSessionShift>(distinctRecipientIds.Count);
        if (normalizedMode == DissolveStudentModes.RedistributeToShifts && distinctRecipientIds.Count > 0)
        {
            foreach (var recipientId in distinctRecipientIds)
            {
                if (!sessionShiftById.TryGetValue(recipientId, out var recipientShift))
                {
                    return Result<ReorganizeSessionShiftsResponse>.Failure(
                        $"NOT_FOUND: Phòng nhận '{recipientId}' không tồn tại hoặc không thuộc đợt thi này.");
                }

                var recipientLockError = OfficialExamSchedulingHelper.ValidatePreStartEditableShift(
                    recipientShift,
                    nowUtc,
                    $"Phòng nhận '{recipientShift.RoomLab}'");
                if (recipientLockError is not null)
                {
                    return Result<ReorganizeSessionShiftsResponse>.Failure(recipientLockError);
                }

                recipientShifts.Add(recipientShift);
            }

            recipientShifts = recipientShifts
                .OrderBy(shift => shift.OriginalStartTime ?? shift.StartTime)
                .ThenBy(shift => shift.OriginalEndTime ?? shift.EndTime)
                .ThenBy(shift => shift.RoomLab, StringComparer.OrdinalIgnoreCase)
                .ThenBy(shift => shift.Id)
                .ToList();
        }

        var sourceTicketsByShiftId = sourceTickets
            .GroupBy(ticket => ticket.ShiftId)
            .ToDictionary(group => group.Key, group => group.ToList());
        var clearedPaperCount = sourceTickets.Count(ticket => ticket.SessionSetId.HasValue || ticket.ExamCode is not null);

        var conflicts = new List<ReorganizeShiftConflictDto>();
        var recipientStates = new List<RecipientRoomAllocationState>(recipientShifts.Count);
        var plannedTicketMoves = new List<(StudentExamTicket Ticket, RecipientRoomAllocationState Room, int SeatNumber)>(sourceTickets.Count);

        if (normalizedMode == DissolveStudentModes.RedistributeToShifts && recipientShifts.Count > 0)
        {
            var recipientIdSet = recipientShifts.Select(shift => shift.Id).ToHashSet();
            var busyMap = new Dictionary<Guid, List<OfficialExamSchedulingHelper.StudentBusyExamWindow>>();
            if (sourceTickets.Count > 0)
            {
                var minRecStart = recipientShifts.Min(s => OfficialExamSchedulingHelper.NormalizeUtc(s.StartTime));
                var maxRecEnd = recipientShifts.Max(s => OfficialExamSchedulingHelper.NormalizeUtc(s.EndTime));
                var movedStudentIds = sourceTickets.Select(t => t.StudentId).Distinct().ToList();
                busyMap = await OfficialExamSchedulingHelper.LoadStudentsBusyWindowsAsync(
                    context,
                    movedStudentIds,
                    session.Id,
                    minRecStart,
                    maxRecEnd,
                    excludeTicketId: null,
                    cancellationToken);
            }

            var existingRecipientTickets = await context.StudentExamTickets
                .AsNoTracking()
                .Where(ticket => recipientIdSet.Contains(ticket.ShiftId))
                .Select(ticket => new { ticket.ShiftId, ticket.SeatNumber, ticket.StudentId })
                .ToListAsync(cancellationToken);

            var recipientTicketsByShift = existingRecipientTickets
                .GroupBy(item => item.ShiftId)
                .ToDictionary(group => group.Key, group => group.ToList());

            foreach (var recipient in recipientShifts)
            {
                var currentTickets = recipientTicketsByShift.GetValueOrDefault(recipient.Id) ?? [];
                var occupiedSeats = currentTickets.Select(item => item.SeatNumber).ToHashSet();
                var clampedMaxSeats = Math.Clamp(recipient.MaxSeats, OfficialExamRules.MinSeat, OfficialExamRules.MaxSeat);
                recipientStates.Add(new RecipientRoomAllocationState(
                    recipient,
                    recipient.MaxSeats,
                    clampedMaxSeats,
                    currentTickets.Count,
                    occupiedSeats));
            }

            var clampedExpandCap = request.ExpandRecipientMaxSeatsUpTo.HasValue
                ? Math.Clamp(request.ExpandRecipientMaxSeatsUpTo.Value, OfficialExamRules.MinSeat, OfficialExamRules.MaxSeat)
                : (int?)null;

            var totalAvailableSeats = recipientStates.Sum(state => state.AvailableSeatCount);
            if (totalAvailableSeats < sourceTickets.Count && clampedExpandCap.HasValue)
            {
                while (totalAvailableSeats < sourceTickets.Count)
                {
                    var expandable = recipientStates
                        .Where(state => state.EffectiveMaxSeats < clampedExpandCap.Value)
                        .OrderBy(state => state.EffectiveMaxSeats)
                        .ThenBy(state => state.AssignedBefore)
                        .ThenBy(state => state.OrderIndex)
                        .FirstOrDefault();
                    if (expandable is null)
                    {
                        break;
                    }

                    expandable.EffectiveMaxSeats++;
                    if (!expandable.OccupiedSeats.Contains(expandable.EffectiveMaxSeats))
                    {
                        totalAvailableSeats++;
                    }
                }
            }

            if (totalAvailableSeats < sourceTickets.Count)
            {
                var deficit = sourceTickets.Count - totalAvailableSeats;
                var message = $"Các phòng nhận chỉ có {totalAvailableSeats} ghế trống khả dụng, không đủ xếp {sourceTickets.Count} thí sinh cần chuyển (thiếu {deficit} ghế).";
                conflicts.Add(new ReorganizeShiftConflictDto(
                    recipientShifts[0].Id,
                    "maxSeats",
                    message));

                if (!request.DryRun)
                {
                    return Result<ReorganizeSessionShiftsResponse>.Failure(
                        $"UNPROCESSABLE: INSUFFICIENT_RECIPIENT_SEATS: {message}");
                }
            }

            for (var index = 0; index < recipientStates.Count; index++)
            {
                recipientStates[index].BuildAvailableSeatList();
            }

            if (sourceTickets.Count > 0 && totalAvailableSeats >= sourceTickets.Count)
            {
                var shuffledTickets = sourceTickets.ToList();
                if (!request.DryRun)
                {
                    OfficialExamSchedulingHelper.ShuffleInPlace(shuffledTickets, _randomGenerator);
                }

                static bool RoomOverlaps(RecipientRoomAllocationState room, OfficialExamSchedulingHelper.StudentBusyExamWindow w)
                {
                    var rs = OfficialExamSchedulingHelper.NormalizeUtc(room.Shift.StartTime);
                    var re = OfficialExamSchedulingHelper.NormalizeUtc(room.Shift.EndTime);
                    return rs < w.EffectiveEndUtc && w.StartTimeUtc < re;
                }

                while (true)
                {
                    foreach (var state in recipientStates)
                    {
                        state.AssignedNow = 0;
                        state.BuildAvailableSeatList();
                    }

                    var constrainedTickets = new List<(StudentExamTicket Ticket, int Rank, List<int> ValidRooms)>();
                    var unconstrainedTickets = new List<StudentExamTicket>(shuffledTickets.Count);

                    for (var rank = 0; rank < shuffledTickets.Count; rank++)
                    {
                        var ticket = shuffledTickets[rank];
                        if (!busyMap.TryGetValue(ticket.StudentId, out var windows) || windows.Count == 0)
                        {
                            unconstrainedTickets.Add(ticket);
                            continue;
                        }

                        var validRoomIndices = new List<int>(recipientStates.Count);
                        var blockedAny = false;
                        for (var rIdx = 0; rIdx < recipientStates.Count; rIdx++)
                        {
                            if (windows.Any(w => RoomOverlaps(recipientStates[rIdx], w)))
                            {
                                blockedAny = true;
                            }
                            else
                            {
                                validRoomIndices.Add(rIdx);
                            }
                        }

                        if (!blockedAny)
                        {
                            unconstrainedTickets.Add(ticket);
                        }
                        else
                        {
                            constrainedTickets.Add((ticket, rank, validRoomIndices));
                        }
                    }

                    constrainedTickets = constrainedTickets
                        .OrderBy(c => c.ValidRooms.Count)
                        .ThenBy(c => c.Rank)
                        .ToList();

                    var capacities = recipientStates.Select(s => s.AvailableSeats.Count).ToArray();
                    List<int>[]? currentMatches = null;
                    var failedConstrainedIdx = -1;
                    var matchedOk = constrainedTickets.Count == 0 || OfficialExamSchedulingHelper.TryMatchCapacitatedBuckets(
                        constrainedTickets.Count,
                        capacities,
                        idx => constrainedTickets[idx].ValidRooms
                            .OrderBy(rIdx => recipientStates[rIdx].AssignedBefore)
                            .ThenBy(rIdx => rIdx)
                            .ToList(),
                        out currentMatches,
                        out failedConstrainedIdx);

                    if (!matchedOk)
                    {
                        var failedEntry = constrainedTickets[failedConstrainedIdx];
                        if (clampedExpandCap.HasValue)
                        {
                            var expandableValidRoom = failedEntry.ValidRooms
                                .Select(rIdx => recipientStates[rIdx])
                                .Where(state => state.EffectiveMaxSeats < clampedExpandCap.Value)
                                .OrderBy(state => state.EffectiveMaxSeats)
                                .ThenBy(state => state.AssignedBefore)
                                .ThenBy(state => state.OrderIndex)
                                .FirstOrDefault();
                            if (expandableValidRoom is not null)
                            {
                                expandableValidRoom.EffectiveMaxSeats++;
                                continue;
                            }
                        }

                        var firstBusy = busyMap[failedEntry.Ticket.StudentId].OrderBy(w => w.StartTimeUtc).First();
                        var msg = $"STUDENT_SHIFT_TIME_CONFLICT: Không đủ ghế ở phòng nhận không trùng giờ cho thí sinh '{firstBusy.StudentCode}' (trùng lịch thi môn {firstBusy.CourseCode} tại {firstBusy.RoomLab}, {OfficialExamSchedulingHelper.FormatVietnamTimeRange(firstBusy.StartTimeUtc, firstBusy.EffectiveEndUtc)}).";
                        conflicts.Add(new ReorganizeShiftConflictDto(recipientShifts[0].Id, "studentSchedule", msg));
                        if (!request.DryRun)
                        {
                            return Result<ReorganizeSessionShiftsResponse>.Failure($"CONFLICT: {msg}");
                        }
                        break;
                    }

                    plannedTicketMoves.Clear();
                    var seatCursorByRoom = new int[recipientStates.Count];
                    if (currentMatches is not null)
                    {
                        for (var rIdx = 0; rIdx < recipientStates.Count; rIdx++)
                        {
                            foreach (var cIdx in currentMatches[rIdx].OrderBy(i => constrainedTickets[i].Rank))
                            {
                                var roomState = recipientStates[rIdx];
                                var seat = roomState.AvailableSeats[seatCursorByRoom[rIdx]++];
                                roomState.AssignedNow++;
                                plannedTicketMoves.Add((constrainedTickets[cIdx].Ticket, roomState, seat));
                            }
                        }
                    }

                    foreach (var freeTicket in unconstrainedTickets)
                    {
                        RecipientRoomAllocationState? bestRoom = null;
                        var bestIdx = -1;
                        for (var rIdx = 0; rIdx < recipientStates.Count; rIdx++)
                        {
                            var candidate = recipientStates[rIdx];
                            if (candidate.AssignedNow >= candidate.AvailableSeats.Count)
                            {
                                continue;
                            }

                            if (bestRoom is null || candidate.TotalAfter < bestRoom.TotalAfter)
                            {
                                bestRoom = candidate;
                                bestIdx = rIdx;
                            }
                        }

                        if (bestRoom is not null)
                        {
                            var seat = bestRoom.AvailableSeats[seatCursorByRoom[bestIdx]++];
                            bestRoom.AssignedNow++;
                            plannedTicketMoves.Add((freeTicket, bestRoom, seat));
                        }
                    }

                    break;
                }
            }
            else if (sourceTickets.Count > 0)
            {
                var assignableCount = Math.Min(sourceTickets.Count, totalAvailableSeats);
                for (var step = 0; step < assignableCount; step++)
                {
                    RecipientRoomAllocationState? bestRoom = null;
                    foreach (var candidate in recipientStates)
                    {
                        if (candidate.AssignedNow >= candidate.AvailableSeats.Count)
                        {
                            continue;
                        }

                        if (bestRoom is null || candidate.TotalAfter < bestRoom.TotalAfter)
                        {
                            bestRoom = candidate;
                        }
                    }

                    if (bestRoom is not null)
                    {
                        bestRoom.AssignedNow++;
                    }
                }
            }
        }

        var simulatedRemainingShifts = BuildSimulatedActiveShiftsForDissolve(
            allSessionShifts,
            sourceIdSet,
            recipientStates,
            request.RenumberPreOpenShifts);

        var demandSummary = await EvaluateSetDemandAndSyncPreHandoverAsync(
            session,
            simulatedRemainingShifts,
            applyClamp: !request.DryRun && conflicts.Count == 0,
            cancellationToken);

        var simRemainingById = simulatedRemainingShifts.ToDictionary(item => item.ShiftId);
        var cancelIdSet = shiftsToCancel.Select(shift => shift.Id).ToHashSet();

        var roomPreviews = new List<ReorganizeRoomPreviewDto>(sourceShifts.Count + recipientStates.Count);
        foreach (var sourceShift in sourceShifts)
        {
            var assignedBefore = sourceTicketsByShiftId.GetValueOrDefault(sourceShift.Id)?.Count ?? 0;
            var action = cancelIdSet.Contains(sourceShift.Id)
                ? ReorganizePreviewActions.Cancelled
                : ReorganizePreviewActions.Deleted;
            roomPreviews.Add(new ReorganizeRoomPreviewDto(
                sourceShift.Id,
                sourceShift.ShiftName,
                sourceShift.RoomLab,
                sourceShift.StartTime,
                sourceShift.EndTime,
                sourceShift.MaxSeats,
                sourceShift.MaxSeats,
                assignedBefore,
                AssignedAfter: 0,
                action));
        }

        foreach (var recipientState in recipientStates)
        {
            var finalShiftName = simRemainingById.TryGetValue(recipientState.Shift.Id, out var sim)
                ? sim.ShiftName
                : recipientState.Shift.ShiftName;
            roomPreviews.Add(new ReorganizeRoomPreviewDto(
                recipientState.Shift.Id,
                finalShiftName,
                recipientState.Shift.RoomLab,
                recipientState.Shift.StartTime,
                recipientState.Shift.EndTime,
                recipientState.MaxSeatsBefore,
                recipientState.EffectiveMaxSeats,
                recipientState.AssignedBefore,
                recipientState.TotalAfter,
                ReorganizePreviewActions.Recipient));
        }

        var movedCount = normalizedMode == DissolveStudentModes.RedistributeToShifts
            ? recipientStates.Sum(state => state.AssignedNow)
            : 0;
        var returnedCount = normalizedMode == DissolveStudentModes.ReturnToWaitingList
            ? sourceTickets.Count
            : 0;

        if (!request.DryRun)
        {
            var oldSnapshot = sourceShifts
                .Select(shift => new
                {
                    shift.Id,
                    shift.ShiftName,
                    shift.RoomLab,
                    shift.StartTime,
                    shift.EndTime,
                    shift.MaxSeats,
                    shift.Status
                })
                .ToArray();

            if (normalizedMode == DissolveStudentModes.ReturnToWaitingList)
            {
                if (sourceTickets.Count > 0)
                {
                    context.StudentExamTickets.RemoveRange(sourceTickets);
                    await context.SaveChangesAsync(cancellationToken);
                }
            }
            else if (sourceTickets.Count > 0)
            {
                foreach (var recipientState in recipientStates)
                {
                    if (recipientState.EffectiveMaxSeats != recipientState.Shift.MaxSeats)
                    {
                        recipientState.Shift.MaxSeats = recipientState.EffectiveMaxSeats;
                    }
                }

                foreach (var (ticket, chosenRoom, assignedSeat) in plannedTicketMoves)
                {
                    ticket.ShiftId = chosenRoom.Shift.Id;
                    ticket.Shift = chosenRoom.Shift;
                    ticket.SeatNumber = assignedSeat;
                    ticket.SessionSetId = null;
                    ticket.SessionSet = null;
                    ticket.ClearExamCodeForUnassignedPaper();
                }

                await context.SaveChangesAsync(cancellationToken);
            }
            else
            {
                foreach (var recipientState in recipientStates)
                {
                    if (recipientState.EffectiveMaxSeats != recipientState.Shift.MaxSeats)
                    {
                        recipientState.Shift.MaxSeats = recipientState.EffectiveMaxSeats;
                    }
                }
            }

            foreach (var cancelShift in shiftsToCancel)
            {
                cancelShift.Status = ExamShiftWindow.Cancelled;
                cancelShift.IsExamPublished = false;
                cancelShift.PublishedAt = null;
            }

            if (shiftsToDelete.Count > 0)
            {
                context.RealExamSessionShifts.RemoveRange(shiftsToDelete);
            }

            foreach (var survivingShift in allSessionShifts)
            {
                if (sourceIdSet.Contains(survivingShift.Id)
                    || string.Equals(survivingShift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase)
                    || survivingShift.IsExamPublished
                    || survivingShift.PublishedAt.HasValue
                    || !string.Equals(survivingShift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (simRemainingById.TryGetValue(survivingShift.Id, out var simSurviving)
                    && !string.Equals(survivingShift.ShiftName, simSurviving.ShiftName, StringComparison.Ordinal))
                {
                    survivingShift.ShiftName = simSurviving.ShiftName;
                }
            }

            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = request.ActorUserId,
                Action = "OFFICIAL_EXAM_SHIFTS_REORGANIZED",
                EntityName = nameof(OfficialExamSession),
                EntityId = session.Id,
                OldValues = JsonSerializer.Serialize(new
                {
                    operation = ShiftReorganizeOperations.DissolveShifts,
                    dissolveStudentMode = normalizedMode,
                    previousRequiredSetCount = demandSummary.PreviousRequiredSetCount,
                    sourceShifts = oldSnapshot
                }),
                NewValues = JsonSerializer.Serialize(new
                {
                    operation = ShiftReorganizeOperations.DissolveShifts,
                    dissolveStudentMode = normalizedMode,
                    cancelReason = trimmedCancelReason,
                    movedStudentCount = movedCount,
                    returnedToWaitingCount = returnedCount,
                    clearedDraftPaperTicketCount = clearedPaperCount,
                    deletedShiftCount = shiftsToDelete.Count,
                    cancelledInsteadOfDeletedCount = shiftsToCancel.Count,
                    renumberPreOpenShifts = request.RenumberPreOpenShifts,
                    currentRequiredSetCount = demandSummary.CurrentRequiredSetCount,
                    minimumRequiredSetCount = demandSummary.MinimumRequiredSetCount,
                    requiresAdditionalExamSets = demandSummary.RequiresAdditionalExamSets,
                    roomPreviews
                }),
                CreatedAt = nowUtc
            });

            await context.SaveChangesAsync(cancellationToken);
        }

        var blueprintMinutes = await ExamPaperRules.ResolveBlueprintDurationMinutesAsync(
            context,
            session.Id,
            session.ExamStructureId,
            cancellationToken);
        var bufferWarning = await ExamPaperRules.ResolveTightShiftBufferWarningAsync(
            context,
            session.Id,
            blueprintMinutes,
            session.CourseId,
            simulatedRemainingShifts.Select(s => (s.EndTime - s.StartTime).TotalMinutes),
            cancellationToken);

        return Result<ReorganizeSessionShiftsResponse>.Success(new ReorganizeSessionShiftsResponse(
            session.Id,
            ShiftReorganizeOperations.DissolveShifts,
            request.DryRun,
            AffectedShiftCount: roomPreviews.Count,
            MovedStudentCount: movedCount,
            ReturnedToWaitingCount: returnedCount,
            ClearedDraftPaperTicketCount: clearedPaperCount,
            CancelledInsteadOfDeletedCount: shiftsToCancel.Count,
            DeletedShiftCount: shiftsToDelete.Count,
            RequiresAdditionalExamSets: demandSummary.RequiresAdditionalExamSets,
            CurrentRequiredSetCount: demandSummary.CurrentRequiredSetCount,
            MinimumRequiredSetCount: demandSummary.MinimumRequiredSetCount,
            Conflicts: conflicts,
            RoomPreviews: roomPreviews,
            BufferWarning: bufferWarning));
    }

    private async Task<ConflictDetectionResult> DetectConflictsAndSuggestAsync(
        OfficialExamSession session,
        IReadOnlyList<PlannedRoomMove> plannedMoves,
        IReadOnlySet<Guid> sourceShiftIds,
        DateTime targetStartUtc,
        DateTime targetEndUtc,
        CancellationToken cancellationToken)
    {
        var turnaroundBuffer = TimeSpan.FromMinutes(OfficialExamRules.MinShiftTurnaroundMinutes);
        var bufferedStartUtc = targetStartUtc - turnaroundBuffer;
        var bufferedEndUtc = targetEndUtc + turnaroundBuffer;
        var overlappingRaw = await OfficialExamSchedulingHelper.LoadNearbyShiftsAsync(
            context,
            bufferedStartUtc,
            bufferedEndUtc,
            sourceShiftIds,
            cancellationToken);

        var overlapSessionIds = overlappingRaw
            .Select(item => item.SessionId)
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
        var courseCodeBySessionId = overlapSessionIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await (
                from overlapSession in context.OfficialExamSessions.AsNoTracking()
                join overlapCourse in context.Courses.AsNoTracking() on overlapSession.CourseId equals overlapCourse.Id
                where overlapSessionIds.Contains(overlapSession.Id)
                select new { overlapSession.Id, overlapCourse.Code })
                .ToDictionaryAsync(item => item.Id, item => item.Code, cancellationToken);

        var overlappingShifts = overlappingRaw
            .Select(item => new
            {
                item.Id,
                item.ShiftName,
                item.RoomLab,
                item.StartTime,
                item.EndTime,
                item.EffectiveOccupiedEndUtc,
                item.ProctorUserId,
                item.ExaminerUserId,
                CourseCode = courseCodeBySessionId.GetValueOrDefault(item.SessionId) ?? "Đợt thi khác"
            })
            .ToList();

        var activeStaffUsers = await context.Users
            .AsNoTracking()
            .Where(user => user.IsActive && (user.Role == UserRole.Proctor || user.Role == UserRole.Lecturer))
            .OrderBy(user => user.FullName)
            .ThenBy(user => user.Id)
            .Select(user => new { user.Id, user.FullName, user.Role })
            .ToListAsync(cancellationToken);

        var activeUserMap = activeStaffUsers.ToDictionary(user => user.Id);
        var semesterScope = session.SemesterId != Guid.Empty ? session.SemesterId : (Guid?)null;
        var departmentLecturerIds = await OfficialExamStaffRules.GetDepartmentLecturerIdsForCourseAsync(
            context,
            session.CourseId,
            semesterScope,
            cancellationToken);

        var eligibleProctorIds = activeStaffUsers
            .OrderBy(user => user.Role == UserRole.Proctor ? 0 : 1)
            .ThenBy(user => departmentLecturerIds.Contains(user.Id) ? 1 : 0)
            .ThenBy(user => user.FullName, StringComparer.OrdinalIgnoreCase)
            .Select(user => user.Id)
            .ToList();

        var eligibleExaminerIds = activeStaffUsers
            .Where(user => user.Role == UserRole.Lecturer
                && (departmentLecturerIds.Count == 0 || departmentLecturerIds.Contains(user.Id)))
            .OrderBy(user => user.FullName, StringComparer.OrdinalIgnoreCase)
            .Select(user => user.Id)
            .ToList();

        var knownDbRooms = await context.RealExamSessionShifts
            .AsNoTracking()
            .Where(shift => shift.RoomLab != null && shift.RoomLab != "")
            .Select(shift => shift.RoomLab)
            .Distinct()
            .OrderBy(room => room)
            .ToListAsync(cancellationToken);

        var directOverlaps = overlappingShifts
            .Where(item => item.StartTime < targetEndUtc && item.EffectiveOccupiedEndUtc > targetStartUtc)
            .ToList();
        var turnaroundOverlaps = overlappingShifts
            .Where(item =>
                !(item.StartTime < targetEndUtc && item.EffectiveOccupiedEndUtc > targetStartUtc)
                && item.StartTime < bufferedEndUtc
                && item.EffectiveOccupiedEndUtc > bufferedStartUtc)
            .ToList();

        var busyRoomSet = new HashSet<string>(
            directOverlaps.Concat(turnaroundOverlaps).Select(item => item.RoomLab.Trim()),
            StringComparer.OrdinalIgnoreCase);

        var busyProctorStaffSet = new HashSet<Guid>();
        var examinerLoadCounts = new Dictionary<Guid, int>();
        foreach (var overlap in directOverlaps)
        {
            if (overlap.ProctorUserId.HasValue)
            {
                busyProctorStaffSet.Add(overlap.ProctorUserId.Value);
            }

            if (overlap.ExaminerUserId.HasValue)
            {
                examinerLoadCounts[overlap.ExaminerUserId.Value] =
                    examinerLoadCounts.GetValueOrDefault(overlap.ExaminerUserId.Value) + 1;
            }
        }

        foreach (var nearby in turnaroundOverlaps)
        {
            if (nearby.ProctorUserId.HasValue)
            {
                busyProctorStaffSet.Add(nearby.ProctorUserId.Value);
            }
        }

        var reservedSuggestedRooms = new HashSet<string>(busyRoomSet, StringComparer.OrdinalIgnoreCase);
        foreach (var move in plannedMoves)
        {
            if (!busyRoomSet.Contains(move.EffectiveRoomLab))
            {
                reservedSuggestedRooms.Add(move.EffectiveRoomLab);
            }
        }

        var reservedSuggestedProctors = new HashSet<Guid>(busyProctorStaffSet);
        foreach (var move in plannedMoves)
        {
            if (move.EffectiveProctorId.HasValue && !busyProctorStaffSet.Contains(move.EffectiveProctorId.Value))
            {
                reservedSuggestedProctors.Add(move.EffectiveProctorId.Value);
            }

            if (move.EffectiveExaminerId.HasValue)
            {
                examinerLoadCounts[move.EffectiveExaminerId.Value] =
                    examinerLoadCounts.GetValueOrDefault(move.EffectiveExaminerId.Value) + 1;
            }
        }

        var conflicts = new List<ReorganizeShiftConflictDto>();
        var hasUnprocessableStaffRule = false;
        var windowText = OfficialExamSchedulingHelper.FormatVietnamTimeRange(targetStartUtc, targetEndUtc);
        var seenBatchRooms = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var seenBatchProctors = new HashSet<Guid>();

        foreach (var move in plannedMoves)
        {
            var roomDirectOverlap = directOverlaps.FirstOrDefault(item =>
                string.Equals(item.RoomLab.Trim(), move.EffectiveRoomLab, StringComparison.OrdinalIgnoreCase));
            var roomTurnaroundOverlap = roomDirectOverlap is null
                ? turnaroundOverlaps.FirstOrDefault(item =>
                    string.Equals(item.RoomLab.Trim(), move.EffectiveRoomLab, StringComparison.OrdinalIgnoreCase))
                : null;
            var isDuplicateRoomInBatch = !seenBatchRooms.Add(move.EffectiveRoomLab);

            if (roomDirectOverlap is not null || roomTurnaroundOverlap is not null || isDuplicateRoomInBatch)
            {
                var suggestedRoom = SuggestFreeRoomLab(move.EffectiveRoomLab, knownDbRooms, reservedSuggestedRooms);
                var message = roomDirectOverlap is not null
                    ? $"Phòng '{move.EffectiveRoomLab}' đang bận ở ca '{roomDirectOverlap.ShiftName}' ({roomDirectOverlap.CourseCode}, {OfficialExamSchedulingHelper.FormatVietnamTimeRange(roomDirectOverlap.StartTime, roomDirectOverlap.EffectiveOccupiedEndUtc)})."
                    : roomTurnaroundOverlap is not null
                        ? $"Phòng '{move.EffectiveRoomLab}' cần cách ca '{roomTurnaroundOverlap.ShiftName}' ({roomTurnaroundOverlap.CourseCode}, {OfficialExamSchedulingHelper.FormatVietnamTimeRange(roomTurnaroundOverlap.StartTime, roomTurnaroundOverlap.EffectiveOccupiedEndUtc)}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca."
                        : $"Phòng '{move.EffectiveRoomLab}' bị trùng lặp trong danh sách phòng chuyển.";
                conflicts.Add(new ReorganizeShiftConflictDto(
                    move.Shift.Id,
                    "roomLab",
                    message,
                    SuggestedRoomLab: suggestedRoom));
            }

            Guid? chosenSuggestedProctor = null;
            var proctorInvalid = !move.EffectiveProctorId.HasValue
                || !activeUserMap.TryGetValue(move.EffectiveProctorId.Value, out var proctorInfo)
                || !OfficialExamStaffRules.IsEligibleProctorRole(proctorInfo.Role);
            var proctorDirectOverlap = move.EffectiveProctorId.HasValue
                ? directOverlaps.FirstOrDefault(item => item.ProctorUserId == move.EffectiveProctorId.Value)
                : null;
            var proctorTurnaroundOverlap = proctorDirectOverlap is null && move.EffectiveProctorId.HasValue
                ? turnaroundOverlaps.FirstOrDefault(item => item.ProctorUserId == move.EffectiveProctorId.Value)
                : null;
            var proctorDupInBatch = move.EffectiveProctorId.HasValue && !seenBatchProctors.Add(move.EffectiveProctorId.Value);

            if (proctorInvalid || proctorDirectOverlap is not null || proctorTurnaroundOverlap is not null || proctorDupInBatch)
            {
                if (proctorInvalid)
                {
                    hasUnprocessableStaffRule = true;
                }

                chosenSuggestedProctor = PickFreeStaff(eligibleProctorIds, reservedSuggestedProctors, move.EffectiveExaminerId);

                var proctorLabel = move.EffectiveProctorId.HasValue && activeUserMap.TryGetValue(move.EffectiveProctorId.Value, out var pUser)
                    ? $"Giám thị '{pUser.FullName}'"
                    : "Giám thị được chọn";
                var message = proctorInvalid
                    ? $"{proctorLabel} không hợp lệ hoặc đã ngừng hoạt động."
                    : proctorDirectOverlap is not null
                        ? $"{proctorLabel} đang bận ở ca '{proctorDirectOverlap.ShiftName}' tại {proctorDirectOverlap.RoomLab} ({proctorDirectOverlap.CourseCode}, {OfficialExamSchedulingHelper.FormatVietnamTimeRange(proctorDirectOverlap.StartTime, proctorDirectOverlap.EffectiveOccupiedEndUtc)})."
                        : proctorTurnaroundOverlap is not null
                            ? $"{proctorLabel} cần cách ca '{proctorTurnaroundOverlap.ShiftName}' tại {proctorTurnaroundOverlap.RoomLab} ({proctorTurnaroundOverlap.CourseCode}, {OfficialExamSchedulingHelper.FormatVietnamTimeRange(proctorTurnaroundOverlap.StartTime, proctorTurnaroundOverlap.EffectiveOccupiedEndUtc)}) tối thiểu {OfficialExamRules.MinShiftTurnaroundMinutes} phút để chuyển ca."
                            : $"{proctorLabel} đang được phân công trùng ở nhiều phòng trong cùng ca.";
                conflicts.Add(new ReorganizeShiftConflictDto(
                    move.Shift.Id,
                    "proctorUserId",
                    message,
                    SuggestedProctorUserId: chosenSuggestedProctor));
            }

            var effectiveProctorForSameCheck = chosenSuggestedProctor ?? move.EffectiveProctorId;
            var examinerSameAsProctor = move.EffectiveExaminerId.HasValue
                && effectiveProctorForSameCheck.HasValue
                && move.EffectiveExaminerId.Value == effectiveProctorForSameCheck.Value;
            var examinerInvalid = !move.EffectiveExaminerId.HasValue
                || !activeUserMap.TryGetValue(move.EffectiveExaminerId.Value, out var examinerInfo)
                || examinerInfo.Role != UserRole.Lecturer
                || (departmentLecturerIds.Count > 0 && !departmentLecturerIds.Contains(move.EffectiveExaminerId.Value));

            if (examinerSameAsProctor || examinerInvalid)
            {
                hasUnprocessableStaffRule = true;

                Guid? suggestedExaminer = eligibleExaminerIds
                    .Where(id => !effectiveProctorForSameCheck.HasValue || id != effectiveProctorForSameCheck.Value)
                    .OrderBy(id => examinerLoadCounts.GetValueOrDefault(id))
                    .Cast<Guid?>()
                    .FirstOrDefault();
                if (suggestedExaminer.HasValue)
                {
                    examinerLoadCounts[suggestedExaminer.Value] =
                        examinerLoadCounts.GetValueOrDefault(suggestedExaminer.Value) + 1;
                }

                var examinerLabel = move.EffectiveExaminerId.HasValue && activeUserMap.TryGetValue(move.EffectiveExaminerId.Value, out var eUser)
                    ? $"Giám khảo '{eUser.FullName}'"
                    : "Giám khảo được chọn";
                var message = examinerSameAsProctor
                    ? "Giám thị coi thi và Giám khảo chấm thi trong cùng một phòng không được trùng một người."
                    : $"{examinerLabel} không hợp lệ hoặc không thuộc bộ môn phụ trách môn thi.";
                conflicts.Add(new ReorganizeShiftConflictDto(
                    move.Shift.Id,
                    "examinerUserId",
                    message,
                    SuggestedExaminerUserId: suggestedExaminer));
            }
        }

        return new ConflictDetectionResult(conflicts, hasUnprocessableStaffRule);
    }

    private async Task<DemandEvaluationSummary> EvaluateSetDemandAndSyncPreHandoverAsync(
        OfficialExamSession session,
        List<SimulatedActiveShift> simulatedActiveShifts,
        bool applyClamp,
        CancellationToken cancellationToken)
    {
        var ticketCountsByShift = simulatedActiveShifts.Count == 0
            ? new Dictionary<Guid, int>()
            : await context.StudentExamTickets
                .AsNoTracking()
                .Where(ticket => simulatedActiveShifts.Select(item => item.ShiftId).Contains(ticket.ShiftId))
                .GroupBy(ticket => ticket.ShiftId)
                .Select(group => new { ShiftId = group.Key, Count = group.Count() })
                .ToDictionaryAsync(item => item.ShiftId, item => item.Count, cancellationToken);

        var projectedRooms = simulatedActiveShifts
            .Select(item => new ExamPaperRules.RoomDemand(
                session.Id,
                item.MaxSeats,
                item.StartTime,
                item.EndTime,
                item.IsExamPublished,
                item.OriginalStartTime,
                item.OriginalEndTime,
                item.ProjectedAssignedOverride ?? ticketCountsByShift.GetValueOrDefault(item.ShiftId),
                item.ShiftId))
            .ToList();

        var candidateCount = session.ExamDistributionMode == ExamDistributionModes.UniquePerStudent
            ? await context.OfficialExamCandidates.AsNoTracking()
                .CountAsync(candidate => candidate.SessionId == session.Id, cancellationToken)
            : 0;

        var demand = ExamPaperRules.SetDemand(session.ExamDistributionMode, projectedRooms, candidateCount);
        var minimumRequired = session.ExamDistributionMode == ExamDistributionModes.SharedPerShift
            ? demand.Minimum
            : (candidateCount > 0 ? Math.Max(demand.Minimum, demand.Suggested) : demand.Minimum);

        var previousRequired = session.RequiredSetCount;
        var currentRequired = session.RequiredSetCount;

        var activeHandedOverCount = await context.OfficialExamSessionSets
            .AsNoTracking()
            .CountAsync(item => item.SessionId == session.Id && item.RevokedAt == null, cancellationToken);
        var hasActiveHandover = session.HandedOverAt.HasValue || activeHandedOverCount > 0;

        if (!hasActiveHandover
            && currentRequired.HasValue
            && session.ExamDistributionMode == ExamDistributionModes.SharedPerShift)
        {
            var maxAllowed = ExamPaperRules.MaxAllowedSets(session.ExamDistributionMode, projectedRooms, candidateCount);
            if (maxAllowed is >= 1 && currentRequired.Value > maxAllowed.Value)
            {
                currentRequired = maxAllowed.Value;
                if (applyClamp)
                {
                    session.RequiredSetCount = maxAllowed.Value;
                }
            }
        }

        var requiresAdditional = (currentRequired.HasValue && minimumRequired > currentRequired.Value)
            || (activeHandedOverCount > 0 && minimumRequired > activeHandedOverCount);

        return new DemandEvaluationSummary(
            previousRequired,
            currentRequired,
            minimumRequired,
            requiresAdditional);
    }

    private static Result<Dictionary<Guid, ReorganizeRoomOverrideDto>> ParseRoomOverrides(
        IReadOnlyList<ReorganizeRoomOverrideDto>? overrides,
        IReadOnlySet<Guid> sourceIdSet)
    {
        var map = new Dictionary<Guid, ReorganizeRoomOverrideDto>();
        if (overrides is null || overrides.Count == 0)
        {
            return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Success(map);
        }

        foreach (var item in overrides)
        {
            if (item is null || item.ShiftId == Guid.Empty || !sourceIdSet.Contains(item.ShiftId))
            {
                return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Failure(
                    "BAD_REQUEST: RoomOverrides chỉ được khai báo cho các phòng thuộc SourceShiftIds.");
            }

            if (item.ProctorUserId.HasValue && item.ProctorUserId.Value == Guid.Empty)
            {
                return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Failure(
                    "BAD_REQUEST: ProctorUserId trong RoomOverrides không hợp lệ.");
            }

            if (item.ExaminerUserId.HasValue && item.ExaminerUserId.Value == Guid.Empty)
            {
                return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Failure(
                    "BAD_REQUEST: ExaminerUserId trong RoomOverrides không hợp lệ.");
            }

            if (!map.TryAdd(item.ShiftId, item))
            {
                return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Failure(
                    "BAD_REQUEST: RoomOverrides chứa ShiftId bị trùng lặp.");
            }
        }

        return Result<Dictionary<Guid, ReorganizeRoomOverrideDto>>.Success(map);
    }

    private static List<SimulatedActiveShift> BuildSimulatedActiveShiftsForSplitMerge(
        IReadOnlyList<RealExamSessionShift> allSessionShifts,
        IReadOnlyList<PlannedRoomMove> plannedMoves,
        IReadOnlyList<RealExamSessionShift> existingTargetGroupRooms,
        string resolvedTargetGroupName,
        DateTime targetStartUtc,
        DateTime targetEndUtc,
        bool renumberPreOpenShifts)
    {
        var moveById = plannedMoves.ToDictionary(item => item.Shift.Id);
        var affectedOldGroupKeys = plannedMoves
            .Select(item => GetGroupWindowKey(item.Shift))
            .ToHashSet();

        var simulated = new List<SimulatedActiveShift>();
        foreach (var shift in allSessionShifts)
        {
            if (string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (moveById.TryGetValue(shift.Id, out var move))
            {
                simulated.Add(new SimulatedActiveShift(
                    shift.Id,
                    shift.ShiftName,
                    move.EffectiveRoomLab,
                    shift.MaxSeats,
                    targetStartUtc,
                    targetEndUtc,
                    targetStartUtc,
                    targetEndUtc,
                    isExamPublished: false,
                    isPreOpenEditable: true,
                    explicitGroupName: resolvedTargetGroupName,
                    projectedAssignedOverride: null));
                continue;
            }

            var isPreOpen = !shift.IsExamPublished
                && !shift.PublishedAt.HasValue
                && string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase);
            var isTargetPeer = existingTargetGroupRooms.Any(peer => peer.Id == shift.Id);
            var origStart = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalStartTime ?? shift.StartTime);
            var origEnd = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalEndTime ?? shift.EndTime);

            simulated.Add(new SimulatedActiveShift(
                shift.Id,
                shift.ShiftName,
                shift.RoomLab.Trim(),
                shift.MaxSeats,
                OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime),
                OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime),
                origStart,
                origEnd,
                shift.IsExamPublished,
                isPreOpen,
                explicitGroupName: isTargetPeer ? resolvedTargetGroupName : null,
                projectedAssignedOverride: null));
        }

        NormalizeAffectedAndTargetGroupNames(simulated, affectedOldGroupKeys, (targetStartUtc, targetEndUtc));
        if (renumberPreOpenShifts)
        {
            ApplyChronologicalRenumbering(simulated);
        }

        return simulated;
    }

    private static List<SimulatedActiveShift> BuildSimulatedActiveShiftsForDissolve(
        IReadOnlyList<RealExamSessionShift> allSessionShifts,
        IReadOnlySet<Guid> sourceShiftIds,
        IReadOnlyList<RecipientRoomAllocationState> recipientStates,
        bool renumberPreOpenShifts)
    {
        var affectedOldGroupKeys = allSessionShifts
            .Where(shift => sourceShiftIds.Contains(shift.Id))
            .Select(GetGroupWindowKey)
            .ToHashSet();
        var recipientById = recipientStates.ToDictionary(state => state.Shift.Id);

        var simulated = new List<SimulatedActiveShift>();
        foreach (var shift in allSessionShifts)
        {
            if (sourceShiftIds.Contains(shift.Id)
                || string.Equals(shift.Status, ExamShiftWindow.Cancelled, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var isPreOpen = !shift.IsExamPublished
                && !shift.PublishedAt.HasValue
                && string.Equals(shift.Status, ExamShiftWindow.Scheduled, StringComparison.OrdinalIgnoreCase);
            var origStart = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalStartTime ?? shift.StartTime);
            var origEnd = OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalEndTime ?? shift.EndTime);
            var hasRecipientState = recipientById.TryGetValue(shift.Id, out var recipientState);

            simulated.Add(new SimulatedActiveShift(
                shift.Id,
                shift.ShiftName,
                shift.RoomLab.Trim(),
                hasRecipientState ? recipientState!.EffectiveMaxSeats : shift.MaxSeats,
                OfficialExamSchedulingHelper.NormalizeUtc(shift.StartTime),
                OfficialExamSchedulingHelper.NormalizeUtc(shift.EndTime),
                origStart,
                origEnd,
                shift.IsExamPublished,
                isPreOpen,
                explicitGroupName: null,
                projectedAssignedOverride: hasRecipientState ? recipientState!.TotalAfter : null));
        }

        NormalizeAffectedAndTargetGroupNames(simulated, affectedOldGroupKeys, targetKey: null);
        if (renumberPreOpenShifts)
        {
            ApplyChronologicalRenumbering(simulated);
        }

        return simulated;
    }

    private static void NormalizeAffectedAndTargetGroupNames(
        List<SimulatedActiveShift> simulated,
        IReadOnlySet<(DateTime Start, DateTime End)> affectedGroupKeys,
        (DateTime Start, DateTime End)? targetKey)
    {
        var groups = simulated
            .GroupBy(item => (item.OriginalStartTime, item.OriginalEndTime))
            .ToList();

        foreach (var group in groups)
        {
            var isTarget = targetKey.HasValue && group.Key == targetKey.Value;
            var isAffectedOld = affectedGroupKeys.Contains(group.Key);
            if (!isTarget && !isAffectedOld)
            {
                continue;
            }

            var groupItems = group.ToList();
            var explicitName = groupItems.Select(item => item.ExplicitGroupName).FirstOrDefault(name => !string.IsNullOrWhiteSpace(name));
            var baseGroupName = !string.IsNullOrWhiteSpace(explicitName)
                ? explicitName!
                : ExtractShiftGroupName(groupItems[0].ShiftName, groupItems[0].RoomLab);

            foreach (var item in groupItems.Where(item => item.IsPreOpenEditable))
            {
                var candidateName = BuildShiftDisplayName(baseGroupName, item.RoomLab, groupItems.Count);
                if (candidateName.Length <= 100)
                {
                    item.ShiftName = candidateName;
                }
            }
        }
    }

    private static void ApplyChronologicalRenumbering(List<SimulatedActiveShift> simulated)
    {
        var orderedGroups = simulated
            .GroupBy(item => (item.OriginalStartTime, item.OriginalEndTime))
            .OrderBy(group => group.Key.OriginalStartTime)
            .ThenBy(group => group.Key.OriginalEndTime)
            .ToList();

        for (var groupIndex = 0; groupIndex < orderedGroups.Count; groupIndex++)
        {
            var groupItems = orderedGroups[groupIndex].ToList();
            var groupLabel = $"Ca {groupIndex + 1}";
            foreach (var item in groupItems.Where(item => item.IsPreOpenEditable))
            {
                var candidateName = BuildShiftDisplayName(groupLabel, item.RoomLab, groupItems.Count);
                if (candidateName.Length <= 100)
                {
                    item.ShiftName = candidateName;
                }
            }
        }
    }

    private static string ResolveTargetGroupName(
        string? requestedGroupName,
        IReadOnlyList<RealExamSessionShift> existingTargetGroupRooms,
        IReadOnlyList<RealExamSessionShift> activeNonSourceShifts)
    {
        if (!string.IsNullOrWhiteSpace(requestedGroupName))
        {
            return requestedGroupName.Trim();
        }

        if (existingTargetGroupRooms.Count > 0)
        {
            return ExtractShiftGroupName(existingTargetGroupRooms[0].ShiftName, existingTargetGroupRooms[0].RoomLab);
        }

        var existingGroupCount = activeNonSourceShifts
            .GroupBy(GetGroupWindowKey)
            .Count();
        return $"Ca {existingGroupCount + 1}";
    }

    private static string ExtractShiftGroupName(string shiftName, string roomLab)
    {
        var trimmedShift = shiftName?.Trim() ?? string.Empty;
        var trimmedRoom = roomLab?.Trim() ?? string.Empty;
        if (!string.IsNullOrEmpty(trimmedRoom))
        {
            var suffix = $" - {trimmedRoom}";
            if (trimmedShift.EndsWith(suffix, StringComparison.OrdinalIgnoreCase)
                && trimmedShift.Length > suffix.Length)
            {
                return trimmedShift[..^suffix.Length].Trim();
            }
        }

        var separatorIndex = trimmedShift.IndexOf(" - ", StringComparison.Ordinal);
        return separatorIndex > 0
            ? trimmedShift[..separatorIndex].Trim()
            : (string.IsNullOrWhiteSpace(trimmedShift) ? "Ca 1" : trimmedShift);
    }

    private static string BuildShiftDisplayName(string groupName, string roomLab, int roomCountInGroup) =>
        roomCountInGroup <= 1
            ? groupName
            : $"{groupName} - {roomLab}";

    private static (DateTime Start, DateTime End) GetGroupWindowKey(RealExamSessionShift shift) =>
        (OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalStartTime ?? shift.StartTime),
         OfficialExamSchedulingHelper.NormalizeUtc(shift.OriginalEndTime ?? shift.EndTime));

    private static bool MatchesExactGroupWindow(RealExamSessionShift shift, DateTime targetStartUtc, DateTime targetEndUtc)
    {
        var (start, end) = GetGroupWindowKey(shift);
        return Math.Abs((start - targetStartUtc).TotalSeconds) < 1
            && Math.Abs((end - targetEndUtc).TotalSeconds) < 1;
    }

    private static bool MatchesGroupWindow(RealExamSessionShift shift, DateTime targetStartUtc, DateTime targetEndUtc)
    {
        var (start, end) = GetGroupWindowKey(shift);
        return IsSameInstantOrMinuteTruncated(targetStartUtc, start)
            && IsSameInstantOrMinuteTruncated(targetEndUtc, end);
    }

    private static bool IsSameInstantOrMinuteTruncated(DateTime requestedUtc, DateTime existingUtc)
    {
        if (Math.Abs((requestedUtc - existingUtc).TotalSeconds) < 1)
        {
            return true;
        }

        return requestedUtc.Second == 0
            && requestedUtc.Millisecond == 0
            && requestedUtc.Year == existingUtc.Year
            && requestedUtc.Month == existingUtc.Month
            && requestedUtc.Day == existingUtc.Day
            && requestedUtc.Hour == existingUtc.Hour
            && requestedUtc.Minute == existingUtc.Minute;
    }

    private static string? SuggestFreeRoomLab(
        string currentRoomLab,
        IReadOnlyList<string> knownDbRooms,
        HashSet<string> reservedRooms)
    {
        var prefix = currentRoomLab.StartsWith("Lab", StringComparison.OrdinalIgnoreCase)
            ? "Lab "
            : "Phòng ";

        var candidates = new List<string>();
        for (var number = 101; number <= 150; number++)
        {
            candidates.Add($"{prefix}{number}");
        }

        foreach (var dbRoom in knownDbRooms)
        {
            if (!string.IsNullOrWhiteSpace(dbRoom))
            {
                candidates.Add(dbRoom.Trim());
            }
        }

        for (var number = 101; number <= 150; number++)
        {
            candidates.Add($"Phòng {number}");
        }

        foreach (var candidate in candidates)
        {
            if (reservedRooms.Add(candidate))
            {
                return candidate;
            }
        }

        return null;
    }

    private static Guid? PickFreeStaff(
        IReadOnlyList<Guid> orderedEligibleIds,
        HashSet<Guid> reservedStaffIds,
        Guid? disallowedSameRoomPartnerId)
    {
        foreach (var candidateId in orderedEligibleIds)
        {
            if (disallowedSameRoomPartnerId.HasValue && candidateId == disallowedSameRoomPartnerId.Value)
            {
                continue;
            }

            if (reservedStaffIds.Add(candidateId))
            {
                return candidateId;
            }
        }

        return null;
    }

    private sealed record PlannedRoomMove(
        RealExamSessionShift Shift,
        string EffectiveRoomLab,
        Guid? EffectiveProctorId,
        Guid? EffectiveExaminerId);

    private sealed record ConflictDetectionResult(
        List<ReorganizeShiftConflictDto> Conflicts,
        bool HasUnprocessableStaffRule);

    private sealed record DemandEvaluationSummary(
        int? PreviousRequiredSetCount,
        int? CurrentRequiredSetCount,
        int MinimumRequiredSetCount,
        bool RequiresAdditionalExamSets);

    private sealed class SimulatedActiveShift(
        Guid shiftId,
        string shiftName,
        string roomLab,
        int maxSeats,
        DateTime startTime,
        DateTime endTime,
        DateTime originalStartTime,
        DateTime originalEndTime,
        bool isExamPublished,
        bool isPreOpenEditable,
        string? explicitGroupName,
        int? projectedAssignedOverride)
    {
        public Guid ShiftId { get; } = shiftId;
        public string ShiftName { get; set; } = shiftName;
        public string RoomLab { get; } = roomLab;
        public int MaxSeats { get; } = maxSeats;
        public DateTime StartTime { get; } = startTime;
        public DateTime EndTime { get; } = endTime;
        public DateTime OriginalStartTime { get; } = originalStartTime;
        public DateTime OriginalEndTime { get; } = originalEndTime;
        public bool IsExamPublished { get; } = isExamPublished;
        public bool IsPreOpenEditable { get; } = isPreOpenEditable;
        public string? ExplicitGroupName { get; } = explicitGroupName;
        public int? ProjectedAssignedOverride { get; } = projectedAssignedOverride;
    }

    private sealed class RecipientRoomAllocationState(
        RealExamSessionShift shift,
        int maxSeatsBefore,
        int effectiveMaxSeats,
        int assignedBefore,
        HashSet<int> occupiedSeats)
    {
        private static int _counter;
        public int OrderIndex { get; } = Interlocked.Increment(ref _counter);
        public RealExamSessionShift Shift { get; } = shift;
        public int MaxSeatsBefore { get; } = maxSeatsBefore;
        public int EffectiveMaxSeats { get; set; } = effectiveMaxSeats;
        public int AssignedBefore { get; } = assignedBefore;
        public HashSet<int> OccupiedSeats { get; } = occupiedSeats;
        public List<int> AvailableSeats { get; private set; } = [];
        public int AssignedNow { get; set; }
        public int TotalAfter => AssignedBefore + AssignedNow;

        public int AvailableSeatCount
        {
            get
            {
                var available = 0;
                for (var seat = OfficialExamRules.MinSeat; seat <= EffectiveMaxSeats; seat++)
                {
                    if (!OccupiedSeats.Contains(seat))
                    {
                        available++;
                    }
                }

                return available;
            }
        }

        public void BuildAvailableSeatList()
        {
            var seats = new List<int>(Math.Max(0, EffectiveMaxSeats));
            for (var seat = OfficialExamRules.MinSeat; seat <= EffectiveMaxSeats; seat++)
            {
                if (!OccupiedSeats.Contains(seat))
                {
                    seats.Add(seat);
                }
            }

            AvailableSeats = seats;
        }
    }
}
