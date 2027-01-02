using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;

public sealed class CreateQuestionAudioUploadAuthorizationCommandHandler(
    IApplicationDbContext context,
    IStorageService storageService,
    IOfficialExamRecordingLeaseProtector? recordingLeaseProtector = null,
    ILogger<CreateQuestionAudioUploadAuthorizationCommandHandler>? logger = null,
    TimeProvider? clock = null)
    : IRequestHandler<CreateQuestionAudioUploadAuthorizationCommand, Result<OfficialExamAudioUploadAuthorizationResponse>>
{
    public const string QuestionAudioUploadAuthorizedAction = "KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED";
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    public async Task<Result<OfficialExamAudioUploadAuthorizationResponse>> Handle(
        CreateQuestionAudioUploadAuthorizationCommand request,
        CancellationToken cancellationToken)
    {
        if (request.FollowUpIndex < 0 || request.FollowUpIndex == int.MaxValue)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(
                "UNPROCESSABLE: Chỉ số lượt hội thoại không hợp lệ.");
        }

        var ticket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(x => x.Student)
            .Include(x => x.Shift)
            .Include(x => x.SessionSet)
            .FirstOrDefaultAsync(x => x.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true, allowSealedDelivery: true);
        if (deviceError is not null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!PostShiftDelivery.Candidate(ticket) && !string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        var proof = RecoveryGate.DecodeHash(request.ExpectedSha256Base64);
        if (await RecoveryGate.BlocksUpload(context, ticket.Id, request.QuestionId, request.QuestionItemId, request.FollowUpIndex, proof, cancellationToken))
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(ticket.ResumeState == "SEALED_SYNC" ? OfficialExamErrors.SectionLocked : "CONFLICT: DELIVERY_LOCKED");
        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var requestAtUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
        var late = await OfflineDelivery.Check(context, ticket, request.QuestionId, request.QuestionItemId, proof, request.Seal, nowUtc, cancellationToken, request.FollowUpIndex);
        if (ticket.ResumeState == "SYNC_ONLY" && late == null)
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
        if (ticket.ResumeState == "SEALED_SYNC" && late == null)
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.SectionLocked);
        if (ticket.Shift is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
        }
        var preShiftEndUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        var preRetryCutoffUtc = preShiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        if (late?.PostShift != true && (!string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            || (ticket.Shift.StartTime != default
                && requestAtUtc < TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime)
                && ticket.ExamStartedAt is null)
            || (preShiftEndUtc.HasValue && (late == null ? requestAtUtc > preShiftEndUtc.Value : requestAtUtc > preRetryCutoffUtc!.Value))))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
        }

        if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
        }

        if (string.IsNullOrWhiteSpace(ticket.Student.StudentCode))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.StudentNotFound);
        }

        var examSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.QuestionType)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.Section)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.ExamQuestionId == request.QuestionId,
                cancellationToken);

        if (examSetQuestion is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        if (ticket.FinishedRoleplayQuestionIds.Contains(request.QuestionId))
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        var slotConfig = OfficialExamHandedOverSetResolver.ResolveSlotConfig(examSetQuestion);

        var resolvedTypeId = examSetQuestion.StructureSlot?.QuestionTypeId
            ?? await context.ExamQuestions
                .AsNoTracking()
                .Where(q => q.Id == request.QuestionId)
                .Select(q => (Guid?)q.QuestionTypeId)
                .FirstOrDefaultAsync(cancellationToken);
        var resolvedType = resolvedTypeId.HasValue && resolvedTypeId.Value != Guid.Empty
            ? await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => qt.Id == resolvedTypeId.Value)
                .Select(qt => new { qt.ArchetypeCode, qt.Code })
                .FirstOrDefaultAsync(cancellationToken)
            : null;
        var resolvedArchetypeCode = resolvedType?.ArchetypeCode ?? slotConfig.ArchetypeCode;

        if (string.Equals(slotConfig.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
            || string.Equals(resolvedArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(
                "UNPROCESSABLE: Câu hỏi bài viết (TEXT_WRITING / TEXT_RUBRIC) không sử dụng ghi âm audio.");
        }

        // Kiểm tra khóa 2 tầng Section -> Slot (cho phép grace 5s)
        var sectionStates = await context.TicketSectionStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);
        var effectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            : null;
        var sectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
            sectionStates,
            slotConfig.SectionId,
            request.AtUtc,
            effectiveExamDeadlineUtc: effectiveExamDeadline);
        if (sectionError is not null && late == null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(sectionError);
        }

        var slotStates = await context.TicketSlotStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);
        if (slotConfig.RoleplayResponseMode != null && (
            !ticket.Shift.IsExamPublished || (request.Seal is { } seal && seal.FollowUpIndex != request.FollowUpIndex) ||
            (late == null && RecoveryGate.AnswerDeadlineError(ticket, sectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId),
                slotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), nowUtc) != null)))
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.SectionLocked);
        var slotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
            slotStates,
            slotConfig.StructureSlotId,
            request.AtUtc);
        if (slotError is not null && late == null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(slotError);
        }

        var questionItems = await context.ExamQuestionItems
            .AsNoTracking()
            .Where(i => i.ExamQuestionId == request.QuestionId)
            .OrderBy(i => i.OrderIndex)
            .ToListAsync(cancellationToken);
        int? itemOrderIndex = null;
        if (request.QuestionItemId.HasValue)
        {
            var matchedItem = questionItems.FirstOrDefault(i => i.Id == request.QuestionItemId.Value);
            if (matchedItem is null)
            {
                return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.QuestionItemInvalid);
            }

            itemOrderIndex = matchedItem.OrderIndex;
        }
        else if (questionItems.Count > 0)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.QuestionItemRequired);
        }

        if (request.FollowUpIndex > 0 && (!slotConfig.HasFollowUp || request.FollowUpIndex > slotConfig.MaxFollowUpQuestions))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        }

        var sealedParentId = request.Seal?.ParentSubmissionId;
        if (slotConfig.RoleplayResponseMode is not null && request.FollowUpIndex > 0 &&
            !await context.ExamQuestionSubmissions.AsNoTracking().AnyAsync(row =>
                row.TicketId == ticket.Id && row.ExamQuestionId == request.QuestionId &&
                row.QuestionItemId == request.QuestionItemId && row.FollowUpIndex == request.FollowUpIndex - 1 &&
                (!sealedParentId.HasValue || row.Id == sealedParentId) &&
                row.RoleplayResponseMode == slotConfig.RoleplayResponseMode && row.GeneratedFollowUpPrompt != null,
                cancellationToken))
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.FollowUpParentPromptMissing);

        var objectKey = OfficialExamAudioObjectKey.CreateForQuestion(
            ticket.ShiftId,
            ticket.Id,
            ticket.SeatNumber,
            ticket.Student.StudentCode,
            examSetQuestion.OrderIndex,
            request.FollowUpIndex,
            itemOrderIndex,
            slotConfig.RoleplayResponseMode != null);

        var originalKey = objectKey;
        var previousCount = 0;
        var expiresIn = TimeSpan.FromMinutes(OfficialExamRules.AudioUploadUrlLifetimeMinutes);

        var prepResult = await context.ExecuteTicketDecisionAsync(
            ticket.Id,
            async ct =>
            {
                var trackedTicket = await context.StudentExamTickets
                    .AsNoTracking()
                    .Include(x => x.Shift)
                    .FirstOrDefaultAsync(x => x.Id == ticket.Id, ct);
                if (trackedTicket is null)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.TicketNotFound);
                }

                if (trackedTicket.FinishedRoleplayQuestionIds.Contains(request.QuestionId))
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.FollowUpNotEnabled);
                if (trackedTicket.Status == ExamTicketStatus.Locked || trackedTicket.IsLocked)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.TicketLocked);
                }

                if (!PostShiftDelivery.Candidate(trackedTicket) && !string.Equals(trackedTicket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.TicketNotInProgress);
                }

                var lockedNowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
                var lockedLate = await OfflineDelivery.Check(context, trackedTicket, request.QuestionId, request.QuestionItemId, proof, request.Seal, lockedNowUtc, ct, request.FollowUpIndex);
                if ((trackedTicket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY") || late != null) && lockedLate == null)
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.AudioAlreadySealed);
                var lockedShiftEndUtc = trackedTicket.Shift is not null && trackedTicket.Shift.EndTime != default
                    ? TicketSectionClockHelper.AsUtc(trackedTicket.Shift.EndTime)
                    : (DateTime?)null;
                var lockedRetryCutoffUtc = lockedShiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
                if (trackedTicket.Shift is null || (lockedLate?.PostShift != true && (
                    !string.Equals(trackedTicket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
                    || (trackedTicket.Shift.StartTime != default
                        && requestAtUtc < TicketSectionClockHelper.AsUtc(trackedTicket.Shift.StartTime)
                        && trackedTicket.ExamStartedAt is null)
                    || (lockedShiftEndUtc.HasValue && (lockedLate == null ? requestAtUtc > lockedShiftEndUtc.Value : requestAtUtc > lockedRetryCutoffUtc!.Value)))))
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.ShiftNotOpen);
                }

                var lockedDeviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    trackedTicket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true, allowSealedDelivery: true);
                if (lockedDeviceError is not null)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(lockedDeviceError);
                }

                var lockedSectionStates = await context.TicketSectionStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == ticket.Id)
                    .ToListAsync(ct);
                var lockedEffectiveExamDeadline = trackedTicket.ExamDeadlineUtc.HasValue
                    ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(trackedTicket, trackedTicket.Shift)
                    : null;
                var lockedSectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
                    lockedSectionStates,
                    slotConfig.SectionId,
                    request.AtUtc,
                    effectiveExamDeadlineUtc: lockedEffectiveExamDeadline);
                if (lockedSectionError is not null && lockedLate == null)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(lockedSectionError);
                }

                var lockedSlotStates = await context.TicketSlotStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == ticket.Id)
                    .ToListAsync(ct);
                if (await RecoveryGate.BlocksUpload(context, trackedTicket.Id, request.QuestionId, request.QuestionItemId,
                    request.FollowUpIndex, proof, ct) || (slotConfig.RoleplayResponseMode != null &&
                    (!trackedTicket.Shift.IsExamPublished || trackedTicket.SessionSetId != ticket.SessionSetId ||
                     (lockedLate == null && RecoveryGate.AnswerDeadlineError(trackedTicket,
                         lockedSectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId),
                         lockedSlotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), lockedNowUtc) != null))))
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.AudioAlreadySealed);
                var lockedSlotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
                    lockedSlotStates,
                    slotConfig.StructureSlotId,
                    request.AtUtc);
                if (lockedSlotError is not null && lockedLate == null)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(lockedSlotError);
                }

                var saved = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        s => s.TicketId == ticket.Id
                            && s.ExamQuestionId == request.QuestionId
                            && s.QuestionItemId == request.QuestionItemId
                            && s.FollowUpIndex == request.FollowUpIndex
                            && s.AudioVerifiedAt != null,
                        ct);


                if (saved is not null ? !RecordingPolicy.CanReplace(slotConfig, resolvedArchetypeCode, saved, request.ExpectedRecordingCount, trackedTicket.ShiftId)
                    : request.ExpectedRecordingCount.GetValueOrDefault() != 0)
                {
                    return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Failure(OfficialExamErrors.AudioAlreadySealed);
                }

                var end = lockedEffectiveExamDeadline ?? trackedTicket.Shift!.EndTime;
                var endUtc = TicketSectionClockHelper.AsUtc(end);
                var anchor = requestAtUtc > endUtc ? requestAtUtc : endUtc;
                var issuedAt = lockedNowUtc;
                if (issuedAt > anchor) anchor = issuedAt;
                var abandonedUploadDeleteAfterUtc = anchor.Add(expiresIn).AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
                // Isolate a late transfer from any cleanup job already claimed for the original key.
                if (lockedLate != null && saved is null && recordingLeaseProtector != null)
                    objectKey = $"{originalKey[..^5]}_L{Guid.NewGuid():N}.webm";
                if (saved is not null)
                {
                    previousCount = saved.RecordingCount;
                    objectKey = $"{originalKey[..^5]}_R{previousCount + 1}_{Guid.NewGuid():N}.webm";
                }

                // Cả lượt #1 lẫn lượt thay thế đều có thể bị bỏ dở sau khi cấp URL: xếp hàng đợi xóa với hạn đủ dư
                // (sau hạn ca + URL + ân hạn). Khi nộp thành công SubmitOfficialQuestionAnswer gỡ key khỏi hàng đợi;
                // RecordingCleanupWorker còn kiểm tra tham chiếu nên không bao giờ xóa bản đã nộp.
                var queuedDeletion = await context.PendingRecordingDeletions
                    .FirstOrDefaultAsync(p => p.ObjectKey == objectKey, ct);
                if (queuedDeletion is null)
                {
                    context.PendingRecordingDeletions.Add(new PendingRecordingDeletion
                    {
                        ObjectKey = objectKey,
                        DeleteAfterUtc = abandonedUploadDeleteAfterUtc
                    });
                }
                else if (queuedDeletion.DeleteAfterUtc < abandonedUploadDeleteAfterUtc)
                {
                    queuedDeletion.DeleteAfterUtc = abandonedUploadDeleteAfterUtc;
                }

                // Khóa trong ExecuteTicketDecisionAsync + ghi fencing AuditLog để SubmitOfficialQuestionAnswer
                // phát hiện ngay nếu có lượt cấp quyền tải lên chạy xen giữa Pha 1 VerifySha256Async và Pha 2 commit DB.
                context.AuditLogs.Add(new AuditLog
                {
                    Id = Guid.NewGuid(),
                    UserId = request.ActorUserId,
                    Action = QuestionAudioUploadAuthorizedAction,
                    EntityName = "student_exam_tickets",
                    EntityId = ticket.Id,
                    NewValues = JsonSerializer.Serialize(new
                    {
                        questionId = request.QuestionId,
                        questionItemId = request.QuestionItemId,
                        followUpIndex = request.FollowUpIndex,
                        objectKey
                    }),
                    CreatedAt = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime)
                });
                await context.SaveChangesAsync(ct);

                return Result<(string ObjectKey, System.Collections.Generic.List<TicketSectionState> SectionStates, System.Collections.Generic.List<TicketSlotState> SlotStates, DateTime? EffectiveExamDeadline, DateTime? ShiftEndTimeUtc, bool UsedLatePermit)>.Success((objectKey, lockedSectionStates, lockedSlotStates, lockedEffectiveExamDeadline, lockedShiftEndUtc, lockedLate != null));
            },
            cancellationToken);

        if (!prepResult.IsSuccess)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(prepResult.Error);
        }

        // Không gọi DeleteObjectAsync ngoài DB lock để tránh TOCTOU xóa nhầm tệp audio vừa niêm phong của luồng retry khác;
        // S3/R2 PUT ghi đè nguyên tử trên cùng objectKey và fencing AuditLog (KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED) đã chặn submit cũ.
        StoragePresignedUploadResult upload;
        try
        {
            upload = await storageService.CreatePresignedUploadUrlAsync(
                prepResult.Value.ObjectKey,
                "audio/webm",
                expiresIn,
                request.ExpectedSha256Base64,
                cancellationToken);
        }
        catch (ArgumentException ex)
        {
            logger?.LogWarning(ex, "Không thể cấp liên kết tải lên âm thanh câu hỏi {QuestionId} trên vé {TicketId}.", request.QuestionId, request.TicketId);
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(
                "UNPROCESSABLE: Không thể khởi tạo liên kết tải lên tệp âm thanh câu hỏi. Vui lòng kiểm tra thông tin tệp và thử lại.");
        }

        var sectionState = prepResult.Value.SectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId);
        var slotState = prepResult.Value.SlotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId);
        var shiftEndUtc = prepResult.Value.ShiftEndTimeUtc;
        var retryCutoffUtc = shiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        DateTime leaseExpiresAtUtc;
        if (prepResult.Value.UsedLatePermit)
        {
            var retryLease = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime)
                .AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
            leaseExpiresAtUtc = late?.PostShift != true && retryCutoffUtc.HasValue
                ? TicketSectionClockHelper.MinUtc(retryCutoffUtc.Value, retryLease)
                : retryLease;
        }
        else
        {
            var authoritativeDeadline = slotState?.DeadlineUtc ?? sectionState?.DeadlineUtc ?? prepResult.Value.EffectiveExamDeadline;
            var standardLease = TicketSectionClockHelper.AsUtc(authoritativeDeadline ?? requestAtUtc)
                .AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
            leaseExpiresAtUtc = retryCutoffUtc.HasValue
                ? TicketSectionClockHelper.MinUtc(standardLease, retryCutoffUtc.Value)
                : standardLease;
        }

        var normalizedDeviceId = request.DeviceId?.Trim() ?? string.Empty;
        var leaseToken = recordingLeaseProtector?.Protect(new OfficialExamRecordingLease(
            ticket.Id,
            request.QuestionId,
            request.QuestionItemId,
            request.FollowUpIndex,
            slotConfig.StructureSlotId,
            normalizedDeviceId,
            requestAtUtc,
            leaseExpiresAtUtc,
            prepResult.Value.ObjectKey,
            previousCount));

        return Result<OfficialExamAudioUploadAuthorizationResponse>.Success(new OfficialExamAudioUploadAuthorizationResponse(
            upload.ObjectKey,
            Path.GetFileName(upload.ObjectKey),
            upload.UploadUrl,
            upload.ExpiresAt,
            upload.RequiredHeaders,
            leaseToken,
            leaseExpiresAtUtc));
    }
}
