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
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.RescheduleTicketForMakeup;

public sealed class RescheduleTicketForMakeupCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<RescheduleTicketForMakeupCommand, Result<RescheduleTicketForMakeupResponse>>
{
    private const int MinReasonLength = 15;
    private const int MaxReasonLength = 500;

    private readonly IApplicationDbContext _context = context;
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<RescheduleTicketForMakeupResponse>> Handle(
        RescheduleTicketForMakeupCommand request,
        CancellationToken cancellationToken)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(
                _context,
                request.ActorUserId,
                request.ActorRole,
                UserRole.ExaminationOfficer,
                cancellationToken))
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"FORBIDDEN: {OfficialExamErrors.Forbidden}");
        }

        if (request.TicketId == Guid.Empty)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (request.TargetShiftId == Guid.Empty)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "BAD_REQUEST: Mã phòng thi bù đích không hợp lệ.");
        }

        var trimmedReason = (request.Reason ?? string.Empty).Trim();
        if (trimmedReason.Length < MinReasonLength)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                $"UNPROCESSABLE: MAKEUP_REASON_TOO_SHORT: Lý do hủy bài thi để xếp thi bù phải có ít nhất {MinReasonLength} ký tự.");
        }

        if (trimmedReason.Length > MaxReasonLength)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                $"UNPROCESSABLE: MAKEUP_REASON_TOO_LONG: Lý do hủy bài thi để xếp thi bù không được vượt quá {MaxReasonLength} ký tự.");
        }

        if (request.SeatNumber.HasValue && request.SeatNumber.Value < OfficialExamRules.MinSeat)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                $"VALIDATION: Số ghế phải lớn hơn hoặc bằng {OfficialExamRules.MinSeat}.");
        }

        var sourceMeta = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.Id == request.TicketId)
            .Select(t => new { t.ShiftId, SessionId = t.Shift.SessionId })
            .FirstOrDefaultAsync(cancellationToken);

        if (sourceMeta is null)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (request.TargetShiftId == sourceMeta.ShiftId)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "UNPROCESSABLE: TARGET_SHIFT_MUST_BE_DISTINCT: Phòng thi bù phải khác phòng thi ban đầu.");
        }

        var targetSessionId = await _context.RealExamSessionShifts
            .AsNoTracking()
            .Where(s => s.Id == request.TargetShiftId)
            .Select(s => (Guid?)s.SessionId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!targetSessionId.HasValue)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        if (targetSessionId.Value != sourceMeta.SessionId)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: Chỉ được xếp thi bù sang phòng thi trong cùng đợt thi.");
        }

        var firstShiftId = sourceMeta.ShiftId.CompareTo(request.TargetShiftId) <= 0
            ? sourceMeta.ShiftId
            : request.TargetShiftId;
        var secondShiftId = firstShiftId == sourceMeta.ShiftId
            ? request.TargetShiftId
            : sourceMeta.ShiftId;

        return await _context.ExecuteOfficialSessionAllocationAsync(
            sourceMeta.SessionId,
            sessionCt => _context.ExecuteShiftMutationAsync(
                firstShiftId,
                isOfficial: true,
                ct1 => _context.ExecuteShiftMutationAsync(
                    secondShiftId,
                    isOfficial: true,
                    ct2 => HandleLockedAsync(request, trimmedReason, sourceMeta.SessionId, ct2),
                    ct1),
                sessionCt),
            cancellationToken);
    }

    private async Task<Result<RescheduleTicketForMakeupResponse>> HandleLockedAsync(
        RescheduleTicketForMakeupCommand request,
        string trimmedReason,
        Guid lockedSessionId,
        CancellationToken cancellationToken)
    {
        var nowUtc = _clock.GetUtcNow().UtcDateTime;

        var ticket = await _context.StudentExamTickets
            .Include(t => t.LecturerAudit)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.TicketNotFound}");
        }

        if (ticket.IsLocked
            || ticket.GradesPublishedAt.HasValue
            || ticket.Status == ExamTicketStatus.Published
            || ticket.LecturerAudit?.IsLocked == true)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "LOCKED: TICKET_ALREADY_LOCKED_OR_PUBLISHED: Vé thi đã bị khóa một chiều hoặc đã công bố điểm, không thể hủy để xếp thi bù.");
        }

        if (await _context.AppealRequests.AsNoTracking().AnyAsync(a => a.TicketId == ticket.Id, cancellationToken))
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: TICKET_HAS_APPEAL: Vé thi đang có đơn phúc khảo, không thể hủy để xếp thi bù.");
        }

        if (ticket.Status is not (ExamTicketStatus.InProgress
            or ExamTicketStatus.Submitted
            or ExamTicketStatus.AiGraded
            or ExamTicketStatus.Audited
            or ExamTicketStatus.Locked))
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: TICKET_NOT_ELIGIBLE_FOR_MAKEUP: Chỉ có thể hủy bài để xếp thi bù đối với vé đang thi hoặc đã nộp nhưng chưa khóa công bố điểm.");
        }

        var sourceShift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == ticket.ShiftId, cancellationToken);
        var targetShift = await _context.RealExamSessionShifts
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == request.TargetShiftId, cancellationToken);

        if (sourceShift is null || targetShift is null)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.ShiftNotFound}");
        }

        if (sourceShift.Id == targetShift.Id)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "UNPROCESSABLE: TARGET_SHIFT_MUST_BE_DISTINCT: Phòng thi bù phải khác phòng thi ban đầu.");
        }

        if (sourceShift.SessionId != lockedSessionId || targetShift.SessionId != sourceShift.SessionId)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: Chỉ được xếp thi bù sang phòng thi trong cùng đợt thi.");
        }

        var session = await _context.OfficialExamSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == sourceShift.SessionId, cancellationToken);
        if (session is null)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure($"NOT_FOUND: {OfficialExamErrors.SessionNotFound}");
        }

        if (string.Equals(session.Status, "concluded", StringComparison.OrdinalIgnoreCase)
            || string.Equals(session.Status, "cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: SESSION_CONCLUDED_OR_CANCELLED: Đợt thi đã kết thúc hoặc đã hủy, không thể xếp thi bù.");
        }

        var semesterOpenError = await OfficialExamSchedulingHelper.ValidateSemesterOpenForSetupAsync(
            _context,
            session.SemesterId,
            session.CourseId,
            cancellationToken,
            _clock);
        if (semesterOpenError is not null)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(semesterOpenError);
        }

        if (!ExamShiftWindow.IsOpenStatus(targetShift.Status)
            || OfficialExamSchedulingHelper.NormalizeUtc(targetShift.EndTime) <= nowUtc)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "CONFLICT: Phòng thi bù đích đã kết thúc, đã hủy hoặc đã quá giờ thi.");
        }

        if (OfficialExamSchedulingHelper.NormalizeUtc(targetShift.StartTime)
            < OfficialExamSchedulingHelper.NormalizeUtc(sourceShift.StartTime))
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "UNPROCESSABLE: TARGET_SHIFT_MUST_BE_LATER: Thời gian bắt đầu của ca thi bù không được sớm hơn ca thi ban đầu.");
        }

        var targetHasDuplicateStudent = await _context.StudentExamTickets
            .AsNoTracking()
            .AnyAsync(t => t.ShiftId == targetShift.Id && t.StudentId == ticket.StudentId && t.Id != ticket.Id, cancellationToken);
        if (targetHasDuplicateStudent)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                $"CONFLICT: Sinh viên đã có vé thi tại phòng {targetShift.RoomLab}.");
        }

        var occupiedSeats = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(t => t.ShiftId == targetShift.Id)
            .Select(t => t.SeatNumber)
            .ToListAsync(cancellationToken);

        if (occupiedSeats.Count >= targetShift.MaxSeats)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                $"CONFLICT: Phòng {targetShift.RoomLab} đã đủ sức chứa tối đa ({targetShift.MaxSeats} ghế).");
        }

        int resolvedSeatNumber;
        if (request.SeatNumber.HasValue)
        {
            resolvedSeatNumber = request.SeatNumber.Value;
            if (resolvedSeatNumber < OfficialExamRules.MinSeat || resolvedSeatNumber > targetShift.MaxSeats)
            {
                return Result<RescheduleTicketForMakeupResponse>.Failure(
                    $"VALIDATION: Số ghế phải nằm trong khoảng {OfficialExamRules.MinSeat} đến {targetShift.MaxSeats} của phòng {targetShift.RoomLab}.");
            }

            if (occupiedSeats.Contains(resolvedSeatNumber))
            {
                return Result<RescheduleTicketForMakeupResponse>.Failure(
                    $"CONFLICT: Số ghế #{resolvedSeatNumber} tại phòng {targetShift.RoomLab} đã có thí sinh khác.");
            }
        }
        else
        {
            var occupiedSet = occupiedSeats.ToHashSet();
            resolvedSeatNumber = 0;
            for (var seat = OfficialExamRules.MinSeat; seat <= targetShift.MaxSeats; seat++)
            {
                if (!occupiedSet.Contains(seat))
                {
                    resolvedSeatNumber = seat;
                    break;
                }
            }

            if (resolvedSeatNumber == 0)
            {
                return Result<RescheduleTicketForMakeupResponse>.Failure(
                    $"CONFLICT: Phòng {targetShift.RoomLab} không còn ghế trống.");
            }
        }

        var previousShiftId = ticket.ShiftId;
        var previousSessionSetId = ticket.SessionSetId;
        Guid? previousExamSetId = previousSessionSetId.HasValue
            ? await _context.OfficialExamSessionSets
                .AsNoTracking()
                .Where(ss => ss.Id == previousSessionSetId.Value)
                .Select(ss => (Guid?)ss.ExamSetId)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        var plan = await ExamSetAllocationPlan.LoadAsync(
            _context,
            session.Id,
            cancellationToken,
            excludeTicketId: ticket.Id);
        if (!plan.IsValid)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(ExamSetAllocationPlan.InvalidDistribution);
        }

        var reserved = plan.Reserve(targetShift.Id, 1, excludedExamSetId: previousExamSetId);
        if (reserved.Count == 0)
        {
            return Result<RescheduleTicketForMakeupResponse>.Failure(
                "UNPROCESSABLE: MAKEUP_REQUIRES_DISTINCT_EXAM_SET: Không tìm thấy bộ đề khác bộ đề đã thi cho ca thi bù (hoặc ca thi bù đang dùng chung bộ đề ở cùng khung giờ).");
        }

        var newSessionSet = reserved[0];

        var submissions = await _context.ExamQuestionSubmissions
            .Include(s => s.RecordingTakes)
            .Include(s => s.GradingJob)
            .Include(s => s.PronunciationAssessment)
            .Include(s => s.AiEvaluations)
                .ThenInclude(e => e.Details)
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var incidents = await _context.ExamRecoveryIncidents
            .Where(i => i.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var challenges = await _context.KioskEmergencyExitChallenges
            .Where(c => c.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var antiCheatLogs = await _context.ExamAntiCheatLogs
            .Where(l => l.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var slotStates = await _context.TicketSlotStates
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var sectionStates = await _context.TicketSectionStates
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);

        var auditDetails = ticket.LecturerAudit is not null
            ? await _context.LecturerAuditDetails
                .Where(d => d.AuditId == ticket.LecturerAudit.Id)
                .ToListAsync(cancellationToken)
            : new List<LecturerAuditDetail>();

        var candidateKeys = submissions
            .Select(s => s.AudioObjectKey)
            .Concat(submissions.SelectMany(s => s.RecordingTakes).Select(rt => rt.ObjectKey))
            .Concat([ticket.AudioObjectKey, ticket.CheckInPhotoObjectKey])
            .Where(k => !string.IsNullOrWhiteSpace(k))
            .Select(k => k!.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var existingQueuedKeys = candidateKeys.Count == 0
            ? new HashSet<string>(StringComparer.Ordinal)
            : (await _context.PendingRecordingDeletions
                .AsNoTracking()
                .Where(p => candidateKeys.Contains(p.ObjectKey))
                .Select(p => p.ObjectKey)
                .ToListAsync(cancellationToken))
                .ToHashSet(StringComparer.Ordinal);

        var keysToEnqueue = candidateKeys
            .Where(k => !existingQueuedKeys.Contains(k))
            .ToList();

        foreach (var key in keysToEnqueue)
        {
            _context.PendingRecordingDeletions.Add(new PendingRecordingDeletion
            {
                Id = Guid.NewGuid(),
                ObjectKey = key,
                DeleteAfterUtc = nowUtc
            });
        }

        var voidedSnapshot = new
        {
            ticket.Id,
            ticket.ShiftId,
            RoomLab = sourceShift.RoomLab,
            ticket.SeatNumber,
            ticket.Status,
            ticket.SessionSetId,
            PreviousExamSetId = previousExamSetId,
            ticket.ExamCode,
            ticket.DeviceId,
            ticket.ExamStartedAt,
            ticket.SubmittedAt,
            ticket.AudioObjectKey,
            ticket.CheckInPhotoObjectKey,
            LecturerAudit = ticket.LecturerAudit is null
                ? null
                : new
                {
                    ticket.LecturerAudit.Id,
                    ticket.LecturerAudit.LecturerId,
                    ticket.LecturerAudit.OriginalAiScore,
                    ticket.LecturerAudit.AuditedScore,
                    ticket.LecturerAudit.OverrideReason
                },
            Submissions = submissions.Select(s => new
            {
                s.Id,
                s.ExamQuestionId,
                s.QuestionItemId,
                s.IsFollowUp,
                s.FollowUpIndex,
                s.AudioObjectKey,
                s.AudioHashSha256,
                s.TranscriptWhisper,
                s.WrittenAnswerText,
                s.AiScore,
                s.FinalScore,
                Takes = s.RecordingTakes.Select(rt => new { rt.TakeNumber, rt.ObjectKey }).ToList()
            }).ToList(),
            RecoveryIncidents = incidents.Select(i => new
            {
                i.Id,
                i.Kind,
                i.Status,
                i.CompensationSeconds,
                i.QuestionId,
                i.QuestionItemId,
                i.CaptureId,
                i.DetectedAt,
                i.ReportedAt,
                i.ResolvedBy,
                i.ResolvedAt,
                i.ConsumedAt,
                i.Reason
            }).ToList(),
            OrphanedR2Keys = candidateKeys
        };

        var oldValues = JsonSerializer.Serialize(new
        {
            ticket.ShiftId,
            ticket.SeatNumber,
            ticket.Status,
            ticket.SessionSetId,
            PreviousExamSetId = previousExamSetId,
            ticket.ExamCode
        });

        foreach (var incident in incidents)
        {
            if (!string.Equals(incident.Status, RecoveryGate.VoidedMakeupStatus, StringComparison.Ordinal))
            {
                var priorStatus = incident.Status;
                incident.Status = RecoveryGate.VoidedMakeupStatus;
                incident.ResolvedBy ??= request.ActorUserId;
                incident.ResolvedAt ??= nowUtc;
                _context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    EntityName = "exam_recovery_incidents",
                    EntityId = incident.Id,
                    UserId = request.ActorUserId,
                    Action = RecoveryGate.VoidedMakeupStatus,
                    OldValues = priorStatus,
                    NewValues = JsonSerializer.Serialize(new RecoveryDecision(RecoveryGate.VoidedMakeupStatus, trimmedReason)),
                    CreatedAt = nowUtc
                });
            }
        }

        var correlationIds = submissions.Select(s => s.Id).Append(ticket.Id).ToList();
        var pendingDlqs = await _context.DeadLetterQueues
            .Where(d => d.Status == "pending"
                && d.CorrelationId.HasValue
                && correlationIds.Contains(d.CorrelationId.Value))
            .ToListAsync(cancellationToken);

        foreach (var dlq in pendingDlqs)
        {
            dlq.Status = "abandoned";
            dlq.ResolvedByUserId = request.ActorUserId;
            dlq.ResolvedAt = nowUtc;
            dlq.ResolutionNotes = "Ticket voided for makeup exam.";
        }

        // Delete follow-up submissions FIRST, then parent submissions (preserving ck_exam_question_submissions_follow_up_consistency
        // and avoiding cascade concurrency errors on self-referencing FK_exam_question_submissions_parent_submission_id).
        var followUpSubmissions = submissions.Where(s => s.IsFollowUp).ToList();
        if (followUpSubmissions.Count > 0)
        {
            _context.ExamQuestionSubmissions.RemoveRange(followUpSubmissions);
            await _context.SaveChangesAsync(cancellationToken);
        }

        var parentSubmissions = submissions.Where(s => !s.IsFollowUp).ToList();
        if (parentSubmissions.Count > 0)
        {
            _context.ExamQuestionSubmissions.RemoveRange(parentSubmissions);
            await _context.SaveChangesAsync(cancellationToken);
        }

        if (challenges.Count > 0) _context.KioskEmergencyExitChallenges.RemoveRange(challenges);
        if (antiCheatLogs.Count > 0) _context.ExamAntiCheatLogs.RemoveRange(antiCheatLogs);
        if (slotStates.Count > 0) _context.TicketSlotStates.RemoveRange(slotStates);
        if (sectionStates.Count > 0) _context.TicketSectionStates.RemoveRange(sectionStates);
        if (auditDetails.Count > 0) _context.LecturerAuditDetails.RemoveRange(auditDetails);
        if (ticket.LecturerAudit is not null)
        {
            _context.LecturerAudits.Remove(ticket.LecturerAudit);
            ticket.LecturerAudit = null;
        }

        // Step 1 inside transaction: clear runtime attempt fields while keeping ShiftId/ExamCode unchanged
        // so OralExamDbContext.ProtectExamPapersAsync sees clean SCHEDULED state before the cross-shift move & code reissue.
        ticket.Status = ExamTicketStatus.Scheduled;
        ticket.IsLocked = false;
        ticket.DeviceId = null;
        ticket.DeviceLockedAt = null;
        ticket.DeviceSessionTokenHash = null;
        ticket.DeviceUnlockCount = 0;
        ticket.LastDeviceUnlockedBy = null;
        ticket.LastDeviceUnlockedAt = null;
        ticket.ExamStartedAt = null;
        ticket.ExamDeadlineUtc = null;
        ticket.SubmittedAt = null;
        ticket.GradesPublishedAt = null;
        ticket.AudioObjectKey = null;
        ticket.AudioR2Url = null;
        ticket.AudioHashSha256 = null;
        ticket.AudioVerifiedAt = null;
        ticket.CheckInPhotoObjectKey = null;
        ticket.CheckInPhotoSha256 = null;
        ticket.CheckInPhotoCapturedAt = null;
        ticket.DirectCheckInVerificationStatus = DirectCheckInVerificationStatus.None;
        ticket.DirectCheckInVerificationRequestedAt = null;
        ticket.DirectCheckInVerificationReason = null;
        ticket.DirectCheckInVerificationConfirmedBy = null;
        ticket.DirectCheckInVerificationConfirmedAt = null;
        ticket.DirectCheckInVerificationNote = null;
        ticket.CompensatedSeconds = 0;
        ticket.PendingAnswerCount = 0;
        ticket.LastSyncAt = null;
        ticket.ResumeState = "ACTIVE";
        ticket.StudentAcknowledgementStatus = StudentAcknowledgementStatus.Pending;
        await _context.SaveChangesAsync(cancellationToken);

        // Step 2 inside transaction: move to targetShiftId with new SessionSetId & freshly allocated ExamCode.
        ticket.ShiftId = targetShift.Id;
        ticket.SeatNumber = resolvedSeatNumber;
        ticket.SessionSetId = newSessionSet.Id;
        ticket.ClearExamCodeForUnassignedPaper();

        (StudentExamTicket Ticket, string Prefix)[]? codeAllocations = null;
        var codeComponents = await _context.OfficialExamSessions
            .AsNoTracking()
            .Where(item => item.Id == session.Id)
            .Select(item => new
            {
                CourseCode = item.Course.Code,
                SemesterCode = item.Semester != null
                    ? item.Semester.Code
                    : (item.Course.Semester != null ? item.Course.Semester.Code : null),
                item.ExamAttemptType
            })
            .SingleOrDefaultAsync(cancellationToken);

        if (codeComponents is not null
            && ExamTicketCodeAllocator.TryBuildPrefix(
                codeComponents.CourseCode,
                codeComponents.SemesterCode,
                targetShift.ShiftName,
                codeComponents.ExamAttemptType,
                out var prefix))
        {
            codeAllocations = [(ticket, prefix)];
            await ExamTicketCodeAllocator.AllocateCodesAsync(_context, codeAllocations, cancellationToken);
        }

        string SerializeNewValues() => JsonSerializer.Serialize(new
        {
            Reason = trimmedReason,
            TargetShiftId = targetShift.Id,
            TargetRoomLab = targetShift.RoomLab,
            SeatNumber = resolvedSeatNumber,
            NewSessionSetId = newSessionSet.Id,
            NewExamSetId = newSessionSet.ExamSetId,
            NewExamCode = ticket.ExamCode,
            VoidedSnapshot = voidedSnapshot
        });

        var auditLog = new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = request.ActorUserId,
            Action = "OFFICIAL_TICKET_VOIDED_FOR_MAKEUP",
            EntityName = "student_exam_tickets",
            EntityId = ticket.Id,
            OldValues = oldValues,
            NewValues = SerializeNewValues(),
            CreatedAt = nowUtc
        };
        _context.AuditLogs.Add(auditLog);

        if (codeAllocations is null)
        {
            await _context.SaveChangesAsync(cancellationToken);
        }
        else
        {
            await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(
                _context,
                codeAllocations,
                cancellationToken,
                onCodesReallocated: () => auditLog.NewValues = SerializeNewValues());
        }

        var ticketResponse = AssignExamTicketCommandHandler.ToResponse(
            ticket,
            newSessionSet.ExamSetId,
            newSessionSet.ExamSet?.SetCode,
            targetShift.CheckInPhotoPolicy);

        return Result<RescheduleTicketForMakeupResponse>.Success(
            new RescheduleTicketForMakeupResponse(
                ticketResponse,
                previousShiftId,
                previousExamSetId,
                keysToEnqueue.Count,
                auditLog.Id));
    }
}
