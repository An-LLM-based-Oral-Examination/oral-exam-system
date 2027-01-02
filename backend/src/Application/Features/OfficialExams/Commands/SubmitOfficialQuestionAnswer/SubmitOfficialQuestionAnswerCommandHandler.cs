using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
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

namespace OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;

public sealed partial class SubmitOfficialQuestionAnswerCommandHandler(
    IApplicationDbContext context,
    IStorageService storageService,
    TimeProvider? clock = null,
    IOfficialExamRecordingLeaseProtector? recordingLeaseProtector = null)
    : IRequestHandler<SubmitOfficialQuestionAnswerCommand, Result<SubmitOfficialQuestionAnswerResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    [GeneratedRegex("^[0-9a-fA-F]{64}$", RegexOptions.CultureInvariant)]
    private static partial Regex Sha256HexRegex();

    public async Task<Result<SubmitOfficialQuestionAnswerResponse>> Handle(
        SubmitOfficialQuestionAnswerCommand request,
        CancellationToken cancellationToken)
    {
        if (request.FollowUpIndex < 0 || request.FollowUpIndex == int.MaxValue)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "UNPROCESSABLE: Chỉ số lượt hội thoại không hợp lệ.");
        }

        if (request.TimeSpentSeconds < 0 || request.TimeSpentSeconds > 14_400)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "UNPROCESSABLE: Thời gian trả lời (timeSpentSeconds) phải từ 0 đến 14400 giây.");
        }

        if (request.DraftVersion is <= 0)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.InvalidDraftVersion);
        }

        if (!string.IsNullOrWhiteSpace(request.AudioHashSha256)
            && !Sha256HexRegex().IsMatch(request.AudioHashSha256.Trim()))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "UNPROCESSABLE: Mã SHA-256 phải là chuỗi hex 64 ký tự hợp lệ.");
        }

        // Pha 1 (NGOÀI transaction / lock DB): xác thực nhanh, phân nhánh TEXT_RUBRIC vs Oral, kiểm tra 2-tier clock (grace 5s), idempotency và xác minh R2.
        var preTicket = await context.StudentExamTickets
            .AsNoTracking()
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (preTicket is null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (preTicket.StudentId != request.ActorUserId || preTicket.Student.Role != UserRole.Student || !preTicket.Student.IsActive)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var preDeviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            preTicket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true, allowSealedDelivery: true);
        if (preDeviceError is not null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(preDeviceError);
        }

        if (preTicket.Status == ExamTicketStatus.Locked || preTicket.IsLocked)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!PostShiftDelivery.Candidate(preTicket) && !string.Equals(preTicket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (preTicket.Shift is null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: Ca thi không tồn tại hoặc chưa mở phát đề.");
        }

        var preNowUtc = _clock.GetUtcNow().UtcDateTime;
        var preShiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(preTicket.Shift, preNowUtc, preTicket);
        var proof = request.WrittenAnswerText != null ? RecoveryGate.WritingHash(request.WrittenAnswerText) :
            request.AudioHashSha256?.Trim().ToLowerInvariant();
        if (await RecoveryGate.BlocksUpload(context, preTicket.Id, request.QuestionId, request.QuestionItemId, request.FollowUpIndex, proof, cancellationToken))
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: DELIVERY_LOCKED");
        var approval = await OfflineDelivery.Check(context, preTicket, request.QuestionId, request.QuestionItemId, proof, request.Seal, preNowUtc, cancellationToken, request.FollowUpIndex);
        if (approval?.PostShift != true && preShiftWindowError is not null && (!ExamShiftWindow.IsOpenStatus(preTicket.Shift.Status) ||
            (approval == null && request.WrittenAnswerText == null && string.IsNullOrWhiteSpace(request.RecordingLeaseToken))))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(preShiftWindowError);
        }

        if (!preTicket.SessionSetId.HasValue || preTicket.SessionSet is null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
        }

        if (string.IsNullOrWhiteSpace(preTicket.Student.StudentCode))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.StudentNotFound);
        }

        var examSetQuestion = await context.ExamSetQuestions
            .AsNoTracking()
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.QuestionType)
            .Include(esq => esq.StructureSlot)
                .ThenInclude(sl => sl!.Section)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == preTicket.SessionSet.ExamSetId && esq.ExamQuestionId == request.QuestionId,
                cancellationToken);

        if (examSetQuestion is null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        var slotConfig = OfficialExamHandedOverSetResolver.ResolveSlotConfig(examSetQuestion);
        if (slotConfig.RoleplayResponseMode != null && (!preTicket.Shift.IsExamPublished ||
            (request.FollowUpIndex == 0) != (request.ParentSubmissionId == null) ||
            (request.Seal is { } seal && (seal.FollowUpIndex != request.FollowUpIndex || seal.ParentSubmissionId != request.ParentSubmissionId))))
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpParentPromptMissing);
        if (request.FollowUpIndex > slotConfig.MaxFollowUpQuestions)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        if (request.LocalRecordingCount.HasValue || request.ConfirmedTakeNumber.HasValue || request.LocalTakeTimesUtc != null)
        {
            if (request.EnableTakeSelection || request.LocalRecordingCount is not int count ||
                request.ConfirmedTakeNumber is not int selected || count < 1 ||
                count - 1 > slotConfig.MaxReRecordings || selected < 1 || selected > count ||
                request.WrittenAnswerText != null ||
                (request.LocalTakeTimesUtc != null && request.LocalTakeTimesUtc.Count != count))
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure("VALIDATION: Invalid recording selection.");
        }
        var resolvedTypeId = examSetQuestion.StructureSlot?.QuestionTypeId
            ?? await context.ExamQuestions
                .AsNoTracking()
                .Where(q => q.Id == request.QuestionId)
                .Select(q => (Guid?)q.QuestionTypeId)
                .FirstOrDefaultAsync(cancellationToken);
        var resolvedArchetypeCode = resolvedTypeId.HasValue && resolvedTypeId.Value != Guid.Empty
            ? await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => qt.Id == resolvedTypeId.Value)
                .Select(qt => qt.ArchetypeCode)
                .FirstOrDefaultAsync(cancellationToken) ?? slotConfig.ArchetypeCode
            : slotConfig.ArchetypeCode;
        var isTextRubric = string.Equals(slotConfig.GradingMode, SlotGradingMode.TextRubric, StringComparison.OrdinalIgnoreCase)
            || string.Equals(resolvedArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase);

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
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.QuestionItemInvalid);
            }

            itemOrderIndex = matchedItem.OrderIndex;
        }
        else if (questionItems.Count > 0)
        {
            if (preTicket.ResumeState == "SYNC_ONLY" && approval == null)
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
            }

            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.QuestionItemRequired);
        }

        if (isTextRubric)
        {
            return await HandleTextWritingSubmissionAsync(request, slotConfig, cancellationToken);
        }

        if (preShiftWindowError != null && approval == null && string.IsNullOrWhiteSpace(request.RecordingLeaseToken))
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(preShiftWindowError);

        // In SYNC_ONLY without an offline delivery permit, allow only an exact idempotent replay of an already-saved receipt.
        if (preTicket.ResumeState == "SYNC_ONLY" && approval == null)
        {
            var syncOnlyKey = request.AudioObjectKey?.Trim();
            var syncOnlySha = request.AudioHashSha256?.Trim().ToLowerInvariant();
            if (!string.IsNullOrWhiteSpace(syncOnlyKey) && !string.IsNullOrWhiteSpace(syncOnlySha))
            {
                var syncExisting = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        s => s.TicketId == preTicket.Id
                            && s.ExamQuestionId == request.QuestionId
                            && s.QuestionItemId == request.QuestionItemId
                            && s.FollowUpIndex == request.FollowUpIndex,
                        cancellationToken);
                if (syncExisting is not null && syncExisting.ParentSubmissionId == request.ParentSubmissionId
                    && string.Equals(syncExisting.AudioObjectKey ?? syncExisting.AudioR2Url, syncOnlyKey, StringComparison.Ordinal)
                    && string.Equals(syncExisting.AudioHashSha256, syncOnlySha, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                        syncExisting.Id,
                        preTicket.Id,
                        request.QuestionId,
                        syncExisting.FollowUpIndex,
                        syncOnlyKey,
                        syncOnlySha,
                        "RECORDED",
                        CanRequestFollowUp: false,
                        QuestionItemId: syncExisting.QuestionItemId,
                        RecordingCount: syncExisting.RecordingCount));
                }
            }

            return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
        }

        // Nhánh Oral: bắt buộc AudioObjectKey & AudioHashSha256 hợp lệ
        if (string.IsNullOrWhiteSpace(request.AudioObjectKey))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "UNPROCESSABLE: Đường dẫn audio (audioObjectKey) không được để trống.");
        }

        if (string.IsNullOrWhiteSpace(request.AudioHashSha256) || !Sha256HexRegex().IsMatch(request.AudioHashSha256.Trim()))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "UNPROCESSABLE: Mã SHA-256 phải là chuỗi hex 64 ký tự hợp lệ.");
        }

        var normalizedSha256 = request.AudioHashSha256.Trim().ToLowerInvariant();
        var normalizedObjectKey = request.AudioObjectKey.Trim();

        var hasRecordingLease = !string.IsNullOrWhiteSpace(request.RecordingLeaseToken);
        OfficialExamRecordingLease? lease = null;
        var recordingLeaseIsValid = false;
        if (hasRecordingLease)
        {
            if (recordingLeaseProtector is null
                || !recordingLeaseProtector.TryUnprotect(request.RecordingLeaseToken, out lease)
                || lease is null
                || lease.TicketId != preTicket.Id
                || lease.QuestionId != request.QuestionId
                || lease.QuestionItemId != request.QuestionItemId
                || lease.FollowUpIndex != request.FollowUpIndex
                || lease.StructureSlotId != slotConfig.StructureSlotId
                || !string.Equals(lease.DeviceId, request.DeviceId?.Trim(), StringComparison.Ordinal)
                || preNowUtc < lease.IssuedAtUtc.AddSeconds(-5))
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                    "CONFLICT: RECORDING_LEASE_INVALID_OR_EXPIRED - Quyền truyền bản ghi đã hết hạn hoặc không khớp câu hỏi/thiết bị.");
            }
            recordingLeaseIsValid = true;
        }

        var expectedObjectKey = OfficialExamAudioObjectKey.CreateForQuestion(
            preTicket.ShiftId,
            preTicket.Id,
            preTicket.SeatNumber,
            preTicket.Student.StudentCode,
            examSetQuestion.OrderIndex,
            request.FollowUpIndex,
            itemOrderIndex,
            slotConfig.RoleplayResponseMode != null);

        if (lease?.RecordingKey is not null)
        {
            expectedObjectKey = lease.RecordingKey;
        }

        if (!string.Equals(expectedObjectKey, normalizedObjectKey, StringComparison.Ordinal))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioObjectKeyMismatch);
        }

        var preShiftEndUtc = preTicket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(preTicket.Shift.EndTime)
            : (DateTime?)null;
        var preRetryCutoffUtc = preShiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        var preHasValidPreShiftLease = recordingLeaseIsValid
            && lease is not null
            && preNowUtc <= TicketSectionClockHelper.AsUtc(lease.ExpiresAtUtc)
            && (!preShiftEndUtc.HasValue
                || (TicketSectionClockHelper.AsUtc(lease.IssuedAtUtc) <= preShiftEndUtc.Value
                    && preNowUtc <= preRetryCutoffUtc!.Value));

        // Idempotency fast-path trước khi gọi R2 I/O
        var preExisting = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .FirstOrDefaultAsync(
                s => s.TicketId == preTicket.Id
                    && s.ExamQuestionId == request.QuestionId
                    && s.QuestionItemId == request.QuestionItemId
                    && s.FollowUpIndex == request.FollowUpIndex,
                cancellationToken);

        var sameReceipt = preExisting != null &&
            string.Equals(preExisting.AudioObjectKey ?? preExisting.AudioR2Url, expectedObjectKey, StringComparison.Ordinal) &&
            string.Equals(preExisting.AudioHashSha256, normalizedSha256, StringComparison.OrdinalIgnoreCase);
        // An expired lease can retrieve its own verified receipt, never authorize a new write.
        if (lease != null && !preHasValidPreShiftLease && approval == null &&
            (!sameReceipt || preExisting?.AudioVerifiedAt == null))
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "CONFLICT: RECORDING_LEASE_INVALID_OR_EXPIRED - Quyền truyền bản ghi đã hết hạn hoặc không khớp câu hỏi/thiết bị.");

        if (preExisting != null && preExisting.ParentSubmissionId != request.ParentSubmissionId)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpParentPromptMissing);
        if (preExisting is not null)
        {
            if (sameReceipt)
            {
                var preReplaySectionStates = await context.TicketSectionStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == preTicket.Id)
                    .ToListAsync(cancellationToken);
                var preReplaySlotStates = await context.TicketSlotStates
                    .AsNoTracking()
                    .Where(s => s.TicketId == preTicket.Id)
                    .ToListAsync(cancellationToken);
                var preEffectiveExamDeadline = preTicket.ExamDeadlineUtc.HasValue
                    ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(preTicket, preTicket.Shift)
                    : null;
                var preCanRequestFollowUp = approval == null && !preTicket.FinishedRoleplayQuestionIds.Contains(request.QuestionId) && preTicket.ResumeState is not ("SEALED_SYNC" or "SYNC_ONLY") && slotConfig.HasFollowUp
                    && preExisting.FollowUpIndex < slotConfig.MaxFollowUpQuestions
                    && TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                        preReplaySectionStates,
                        slotConfig.SectionId,
                        preNowUtc,
                        effectiveExamDeadlineUtc: preEffectiveExamDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null)
                    && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                        preReplaySlotStates,
                        slotConfig.StructureSlotId,
                        preNowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);
                return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                    preExisting.Id,
                    preTicket.Id,
                    request.QuestionId,
                    preExisting.FollowUpIndex,
                    expectedObjectKey,
                    normalizedSha256,
                    "RECORDED",
                    preCanRequestFollowUp,
                    QuestionItemId: preExisting.QuestionItemId, RecordingCount: preExisting.RecordingCount));
            }

            if (!RecordingPolicy.CanReplace(slotConfig, resolvedArchetypeCode, preExisting, lease?.PreviousCount, preTicket.ShiftId))
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
        }

        // Replay above must still work for a legacy kiosk whose original ACK was lost.
        if (request.EnableTakeSelection && preExisting?.SelectedTakeNumber is null)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                "CONFLICT: LOCAL_SELECTION_REQUIRED - Cập nhật Desktop Kiosk để chọn bản ghi trên máy.");
        if (preExisting != null && request.LocalRecordingCount.HasValue)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);

        // Kiểm tra 2-tier Section -> Slot Lock + Grace 5 giây
        var (preClockError, preSections, preSlots) = await ValidateSectionAndSlotOpenForAnswerAsync(
            context, preTicket,
            slotConfig.SectionId,
            slotConfig.StructureSlotId,
            preNowUtc,
            cancellationToken);
        if (preTicket.ResumeState == "SYNC_ONLY" && approval == null)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
        if (slotConfig.RoleplayResponseMode != null && approval == null && RecoveryGate.AnswerDeadlineError(preTicket,
            preSections.FirstOrDefault(s => s.SectionId == slotConfig.SectionId),
            preSlots.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), preNowUtc) != null)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SectionLocked);
        if (preTicket.ResumeState == "SEALED_SYNC" && approval == null)
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SectionLocked);
        if ((preClockError is not null || (preShiftEndUtc.HasValue && preNowUtc > preShiftEndUtc.Value))
            && !preHasValidPreShiftLease
            && approval == null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(preClockError ?? OfficialExamErrors.SectionLocked);
        }

        var isFollowUp = request.FollowUpIndex > 0;
        if (isFollowUp)
        {
            if (!slotConfig.HasFollowUp || request.FollowUpIndex > slotConfig.MaxFollowUpQuestions)
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
            }

            if (!request.ParentSubmissionId.HasValue || request.ParentSubmissionId.Value == Guid.Empty)
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                    "UNPROCESSABLE: Lượt trả lời câu hỏi phụ bắt buộc có parentSubmissionId hợp lệ.");
            }

            var preParent = await context.ExamQuestionSubmissions
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.Id == request.ParentSubmissionId.Value
                        && s.TicketId == preTicket.Id
                        && s.ExamQuestionId == request.QuestionId
                        && s.QuestionItemId == request.QuestionItemId
                        && s.FollowUpIndex == request.FollowUpIndex - 1,
                    cancellationToken);

            if (preParent is null)
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                    "NOT_FOUND: Không tìm thấy bài nộp câu hỏi cha tương ứng cho lượt câu hỏi phụ này.");
            }

            if (preParent.RoleplayResponseMode != slotConfig.RoleplayResponseMode || string.IsNullOrWhiteSpace(preParent.GeneratedFollowUpPrompt))
            {
                return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpParentPromptMissing);
            }
        }

        var editCheck = TranscriptEditRatioCalculator.ValidateAndCompute(
            slotConfig.InputMode,
            request.InitialVoiceTranscript,
            request.TranscriptWhisper,
            request.IsManuallyEdited);
        if (!editCheck.IsSuccess)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(editCheck.Error);
        }

        // Chụp mốc số lần cấp quyền upload audio câu hỏi TRƯỚC Pha 1 R2 I/O để phát hiện
        // CreateQuestionAudioUploadAuthorization chạy xen giữa VerifySha256Async và Pha 2 ExecuteTicketDecisionAsync.
        var uploadAuthCountBeforeVerify = await CountUploadAuthorizationsForAnswerAsync(
            context,
            preTicket.Id,
            request.QuestionId,
            request.QuestionItemId,
            request.FollowUpIndex,
            cancellationToken);

        // Verify audio object metadata + SHA-256 trên R2 HOÀN TOÀN NGOÀI PostgreSQL transaction
        var metadata = await storageService.GetObjectMetadataAsync(expectedObjectKey, cancellationToken);
        if (metadata is null)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioObjectNotFound);
        }

        if (metadata.ContentLength <= 0
            || metadata.ContentLength > OfficialExamRules.MaxOfficialExamAudioBytes
            || !string.Equals(metadata.ContentType, "audio/webm", StringComparison.OrdinalIgnoreCase))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioObjectInvalid);
        }

        if (!await storageService.VerifySha256Async(expectedObjectKey, normalizedSha256, cancellationToken))
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioHashMismatch);
        }

        // Pha 2 (TRONG ExecuteTicketDecisionAsync): re-check 2-tier clock & ghi DB nguyên tử
        DateTime? playbackDeadline = null;
        var result = await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(t => t.Student)
                    .Include(t => t.Shift)
                    .Include(t => t.SessionSet)
                    .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotFound);
                }

                if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.Forbidden);
                }

                var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true, allowSealedDelivery: true);
                if (deviceError is not null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(deviceError);
                }

                if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketLocked);
                }

                if (!PostShiftDelivery.Candidate(ticket) && !string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
                }

                if (ticket.Shift is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: Ca thi không tồn tại hoặc chưa mở phát đề.");
                }

                var nowUtc = _clock.GetUtcNow().UtcDateTime;
                var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
                var shiftEndUtc = ticket.Shift.EndTime != default
                    ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
                    : (DateTime?)null;
                var retryCutoffUtc = shiftEndUtc?.AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
                var hasValidPreShiftLease = recordingLeaseIsValid
                    && lease is not null
                    && nowUtc <= TicketSectionClockHelper.AsUtc(lease.ExpiresAtUtc)
                    && (!shiftEndUtc.HasValue
                        || (TicketSectionClockHelper.AsUtc(lease.IssuedAtUtc) <= shiftEndUtc.Value
                            && nowUtc <= retryCutoffUtc!.Value));
                if (await RecoveryGate.BlocksUpload(context, ticket.Id, request.QuestionId, request.QuestionItemId, request.FollowUpIndex, normalizedSha256, ct))
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: DELIVERY_LOCKED");
                var allowed = await OfflineDelivery.Check(context, ticket, request.QuestionId, request.QuestionItemId,
                    normalizedSha256, request.Seal, nowUtc, ct, request.FollowUpIndex);
                if (allowed?.PostShift != true && shiftWindowError is not null && (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status) ||
                    (allowed == null && !hasValidPreShiftLease)))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(shiftWindowError);
                }

                if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
                }

                var existing = await context.ExamQuestionSubmissions
                    .Include(s => s.GradingJob)
                    .FirstOrDefaultAsync(
                        s => s.TicketId == ticket.Id
                            && s.ExamQuestionId == request.QuestionId
                            && s.QuestionItemId == request.QuestionItemId
                            && s.FollowUpIndex == request.FollowUpIndex,
                        ct);

                if (allowed?.PostShift == true && existing != null) return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
                if (existing is not null)
                {
                    if (existing.ParentSubmissionId == request.ParentSubmissionId && string.Equals(existing.AudioObjectKey ?? existing.AudioR2Url, expectedObjectKey, StringComparison.Ordinal)
                        && string.Equals(existing.AudioHashSha256, normalizedSha256, StringComparison.OrdinalIgnoreCase))
                    {
                        var replaySectionStates = await context.TicketSectionStates
                            .AsNoTracking()
                            .Where(s => s.TicketId == ticket.Id)
                            .ToListAsync(ct);
                        var replaySlotStates = await context.TicketSlotStates
                            .AsNoTracking()
                            .Where(s => s.TicketId == ticket.Id)
                            .ToListAsync(ct);
                        var replayExamDeadline = ticket.ExamDeadlineUtc.HasValue
                            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
                            : null;
                        var replayCanRequestFollowUp = allowed == null && !ticket.FinishedRoleplayQuestionIds.Contains(request.QuestionId) && ticket.ResumeState is not ("SEALED_SYNC" or "SYNC_ONLY") && slotConfig.HasFollowUp
                            && existing.FollowUpIndex < slotConfig.MaxFollowUpQuestions
                            && TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                                replaySectionStates,
                                slotConfig.SectionId,
                                nowUtc,
                                effectiveExamDeadlineUtc: replayExamDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null)
                            && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                                replaySlotStates,
                                slotConfig.StructureSlotId,
                                nowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);
                        return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                            existing.Id,
                            ticket.Id,
                            request.QuestionId,
                            existing.FollowUpIndex,
                            expectedObjectKey,
                            normalizedSha256,
                            "RECORDED",
                            replayCanRequestFollowUp,
                            QuestionItemId: existing.QuestionItemId, RecordingCount: existing.RecordingCount));
                    }

                    if (request.LocalRecordingCount.HasValue || !RecordingPolicy.CanReplace(slotConfig, resolvedArchetypeCode, existing, lease?.PreviousCount, ticket.ShiftId)
                        || existing.GradingJob is not { Status: "pending", WaitForSectionStateId: not null })
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
                }

                if (ticket.ResumeState == "SYNC_ONLY" && allowed == null)
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
                if (ticket.ResumeState == "SEALED_SYNC" && allowed == null)
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SectionLocked);

                if (ticket.FinishedRoleplayQuestionIds.Contains(request.QuestionId))
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);

                var uploadAuthCountAfterVerify = await CountUploadAuthorizationsForAnswerAsync(
                    context,
                    ticket.Id,
                    request.QuestionId,
                    request.QuestionItemId,
                    request.FollowUpIndex,
                    ct);
                if (uploadAuthCountAfterVerify != uploadAuthCountBeforeVerify)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                        "CONFLICT: Phiên tải lên audio câu hỏi mới vừa được khởi tạo đồng thời, vui lòng hoàn tất tải lên rồi nộp lại lượt trả lời này.");
                }

                var (lockedClockError, lockedSectionStates, lockedSlotStates) = await ValidateSectionAndSlotOpenForAnswerAsync(
                    context, ticket,
                    slotConfig.SectionId,
                    slotConfig.StructureSlotId,
                    nowUtc,
                    ct);
                if (slotConfig.RoleplayResponseMode != null && (!ticket.Shift.IsExamPublished || ticket.SessionSetId != preTicket.SessionSetId ||
                    (allowed == null && RecoveryGate.AnswerDeadlineError(ticket,
                        lockedSectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId),
                        lockedSlotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), nowUtc) != null)))
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SectionLocked);
                if ((lockedClockError is not null || (shiftEndUtc.HasValue && nowUtc > shiftEndUtc.Value))
                    && allowed == null
                    && !hasValidPreShiftLease)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(lockedClockError ?? OfficialExamErrors.SectionLocked);
                }

                var part = lockedSectionStates.FirstOrDefault(state => state.SectionId == slotConfig.SectionId);
                if (existing is not null && (part?.Status != TicketSectionStatus.InProgress ||
                    existing.GradingJob?.WaitForSectionStateId != part.Id))
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.AudioAlreadySealed);

                Guid? parentSubmissionId = null;
                string? childFollowUpPrompt = null;

                if (isFollowUp)
                {
                    if (!slotConfig.HasFollowUp || request.FollowUpIndex > slotConfig.MaxFollowUpQuestions)
                    {
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
                    }

                    var parent = await context.ExamQuestionSubmissions
                        .AsNoTracking()
                        .FirstOrDefaultAsync(
                            s => s.Id == request.ParentSubmissionId!.Value
                                && s.TicketId == ticket.Id
                                && s.ExamQuestionId == request.QuestionId
                                && s.QuestionItemId == request.QuestionItemId
                                && s.FollowUpIndex == request.FollowUpIndex - 1,
                            ct);

                    if (parent is null)
                    {
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                            "NOT_FOUND: Không tìm thấy bài nộp câu hỏi cha tương ứng cho lượt câu hỏi phụ này.");
                    }

                    if (parent.RoleplayResponseMode != slotConfig.RoleplayResponseMode || string.IsNullOrWhiteSpace(parent.GeneratedFollowUpPrompt))
                    {
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpParentPromptMissing);
                    }

                    parentSubmissionId = parent.Id;
                    childFollowUpPrompt = parent.GeneratedFollowUpPrompt.Trim();
                }

                var lockedEditCheck = TranscriptEditRatioCalculator.ValidateAndCompute(
                    slotConfig.InputMode,
                    request.InitialVoiceTranscript,
                    request.TranscriptWhisper,
                    request.IsManuallyEdited);
                if (!lockedEditCheck.IsSuccess)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(lockedEditCheck.Error);
                }

                var effectiveTranscript = string.Equals(slotConfig.InputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase)
                    ? (request.InitialVoiceTranscript ?? request.TranscriptWhisper ?? string.Empty).Trim()
                    : (request.TranscriptWhisper ?? string.Empty).Trim();

                var submission = new ExamQuestionSubmission
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    ExamQuestionId = request.QuestionId,
                    QuestionItemId = request.QuestionItemId,
                    RequiresPronunciationReview = !isFollowUp && request.QuestionItemId.HasValue &&
                        resolvedArchetypeCode == QuestionArchetype.OralClozeReadAloud,
                    IsFollowUp = isFollowUp,
                    ParentSubmissionId = parentSubmissionId,
                    FollowUpIndex = request.FollowUpIndex,
                    FollowUpPrompt = childFollowUpPrompt,
                    GeneratedFollowUpPrompt = null,
                    InitialVoiceTranscript = request.InitialVoiceTranscript is null ? null : request.InitialVoiceTranscript.Trim(),
                    TranscriptWhisper = effectiveTranscript,
                    TranscriptEditRatio = lockedEditCheck.Value,
                    TimestampsWhisper = string.IsNullOrWhiteSpace(request.TimestampsWhisper) ? null : request.TimestampsWhisper,
                    AudioObjectKey = expectedObjectKey,
                    AudioR2Url = expectedObjectKey,
                    AudioHashSha256 = normalizedSha256,
                    AudioVerifiedAt = nowUtc,
                    TimeSpentSeconds = request.TimeSpentSeconds,
                    GradingStatus = "pending",
                    SubmittedAt = nowUtc
                };

                var effectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
                    ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
                    : null;
                playbackDeadline = part?.DeadlineUtc ?? effectiveExamDeadline;
                if (effectiveExamDeadline.HasValue && playbackDeadline.HasValue)
                    playbackDeadline = TicketSectionClockHelper.MinUtc(playbackDeadline.Value, effectiveExamDeadline.Value);
                var followUpAllowedByClock = TicketSectionClockHelper.IsFollowUpAllowedBySectionClock(
                        lockedSectionStates,
                        slotConfig.SectionId,
                        nowUtc,
                        effectiveExamDeadlineUtc: effectiveExamDeadline, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null)
                    && TicketSlotClockHelper.IsFollowUpAllowedBySlotClock(
                        lockedSlotStates,
                        slotConfig.StructureSlotId,
                        nowUtc, timeBasedRoleplay: slotConfig.RoleplayResponseMode is not null);
                var canRequestFollowUp = allowed == null && ticket.ResumeState is not ("SEALED_SYNC" or "SYNC_ONLY") && slotConfig.HasFollowUp
                    && submission.FollowUpIndex < slotConfig.MaxFollowUpQuestions
                    && followUpAllowedByClock;
                if (request.EnableTakeSelection && existing?.SelectedTakeNumber is null)
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);

                PostShiftDelivery.Consume(ticket, allowed, nowUtc);
                // Only an unfinished server-side choice created before V3 may add a legacy option.
                if (existing is not null)
                {
                    var retainTakes = existing.SelectedTakeNumber.HasValue;
                    if (!retainTakes && !string.IsNullOrWhiteSpace(existing.AudioObjectKey)
                        && !string.Equals(existing.AudioObjectKey, expectedObjectKey, StringComparison.Ordinal))
                    {
                        context.PendingRecordingDeletions.Add(new PendingRecordingDeletion
                        {
                            ObjectKey = existing.AudioObjectKey,
                            DeleteAfterUtc = nowUtc
                        });
                    }
                    existing.RecordingCount++;
                    existing.InitialVoiceTranscript = submission.InitialVoiceTranscript;
                    existing.TranscriptWhisper = submission.TranscriptWhisper;
                    existing.TranscriptEditRatio = submission.TranscriptEditRatio;
                    existing.TimestampsWhisper = submission.TimestampsWhisper;
                    existing.AudioObjectKey = existing.AudioR2Url = expectedObjectKey;
                    existing.AudioHashSha256 = normalizedSha256;
                    existing.AudioVerifiedAt = existing.SubmittedAt = nowUtc;
                    existing.TimeSpentSeconds = submission.TimeSpentSeconds;
                    if (retainTakes)
                    {
                        existing.SelectedTakeNumber = existing.RecordingCount;
                        existing.RecordingTakes.Add(RecordingTake.Capture(existing));
                    }
                    AuditRecording(existing, request, examSetQuestion.OrderIndex, itemOrderIndex, nowUtc, legacy: true);
                    await DequeueSubmittedRecordingKeyAsync(context, expectedObjectKey, ct);
                    await context.SaveChangesAsync(ct);
                    if (allowed?.PostShift == true) await PostShiftDelivery.CompleteAsync(context, ticket, nowUtc, ct);
                    return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                        existing.Id, ticket.Id, request.QuestionId, existing.FollowUpIndex, expectedObjectKey,
                        normalizedSha256, "RECORDED", canRequestFollowUp, existing.QuestionItemId,
                        RecordingCount: existing.RecordingCount));
                }

                submission.RoleplayResponseMode = slotConfig.RoleplayResponseMode;
                submission.RecordingCount = request.LocalRecordingCount ?? 1;
                submission.SelectedTakeNumber = request.ConfirmedTakeNumber ?? 1;
                submission.RecordingFinalized = true;
                context.ExamQuestionSubmissions.Add(submission);
                AuditRecording(submission, request, examSetQuestion.OrderIndex, itemOrderIndex, nowUtc, legacy: false);
                if (submission.RoleplayResponseMode != null && allowed != null &&
                    (ticket.ResumeState == "SEALED_SYNC" || RecoveryGate.AnswerDeadlineError(ticket, part,
                        lockedSlotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), nowUtc) != null))
                {
                    // A timed conversation cannot generate another prompt offline. The sealed
                    // reply is its final turn when the server clock has expired.
                    await RoleplayGrading.FinishAsync(context, ticket, request.QuestionId, nowUtc, ct, submission);
                }
                else if (submission.RoleplayResponseMode is null)
                {
                    context.GradingJobs.Add(new GradingJob
                    {
                        WaitForSectionStateId = part?.Id,
                        Id = Guid.NewGuid(),
                        SubmissionId = submission.Id,
                        Status = "pending",
                        AttemptCount = 0,
                        NextAttemptAt = canRequestFollowUp
                            ? nowUtc.AddSeconds(OfficialExamRules.FollowUpGradingDeferralSeconds)
                            : nowUtc,
                        CreatedAt = nowUtc,
                        UpdatedAt = nowUtc
                    });
                }

                await DequeueSubmittedRecordingKeyAsync(context, expectedObjectKey, ct);
                await context.SaveChangesAsync(ct);
                if (allowed?.PostShift == true) await PostShiftDelivery.CompleteAsync(context, ticket, nowUtc, ct);

                return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                    submission.Id,
                    ticket.Id,
                    request.QuestionId,
                    submission.FollowUpIndex,
                    expectedObjectKey,
                    normalizedSha256,
                    "RECORDED",
                    canRequestFollowUp,
                    QuestionItemId: submission.QuestionItemId, RecordingCount: submission.RecordingCount));
            },
            cancellationToken);

        if (!result.IsSuccess || !slotConfig.AllowRecordingPlayback) return result;
        var now = _clock.GetUtcNow().UtcDateTime;
        if (playbackDeadline is not DateTime deadline || deadline <= now) return result;
        var lifetime = TicketSectionClockHelper.MinUtc(deadline, now.AddMinutes(5)) - now;
        return await WithPlaybackAsync(result.Value, lifetime, cancellationToken);
    }

    private async Task<Result<SubmitOfficialQuestionAnswerResponse>> WithPlaybackAsync(
        SubmitOfficialQuestionAnswerResponse answer, TimeSpan lifetime, CancellationToken cancellationToken)
    {
        try
        {
            var link = await storageService.CreatePresignedDownloadUrlAsync(
                answer.AudioObjectKey!, lifetime, cancellationToken);
            return Result<SubmitOfficialQuestionAnswerResponse>.Success(answer with { PlaybackUrl = link?.DownloadUrl });
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            // Failure to sign a preview must never invalidate a committed answer.
            return Result<SubmitOfficialQuestionAnswerResponse>.Success(answer);
        }
    }

    private async Task<Result<SubmitOfficialQuestionAnswerResponse>> HandleTextWritingSubmissionAsync(
        SubmitOfficialQuestionAnswerCommand request,
        ResolvedSlotRuntimeConfig slotConfig,
        CancellationToken cancellationToken)
    {
        if (request.FollowUpIndex > 0)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.FollowUpNotEnabled);
        }

        if (request.WrittenAnswerText is not null
            && request.WrittenAnswerText.Length > OfficialExamRules.MaxWrittenAnswerLength)
        {
            return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                $"UNPROCESSABLE: Nội dung bài viết vượt quá giới hạn tối đa {OfficialExamRules.MaxWrittenAnswerLength} ký tự.");
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(t => t.Student)
                    .Include(t => t.Shift)
                    .Include(t => t.SessionSet)
                    .FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);

                if (ticket is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotFound);
                }

                if (ticket.StudentId != request.ActorUserId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.Forbidden);
                }

                var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true, allowSealedDelivery: true);
                if (deviceError is not null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(deviceError);
                }

                if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketLocked);
                }

                if (!PostShiftDelivery.Candidate(ticket) && !string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
                }

                if (ticket.Shift is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: Ca thi không tồn tại hoặc chưa mở phát đề.");
                }

                var nowUtc = _clock.GetUtcNow().UtcDateTime;
                var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
                if (await RecoveryGate.BlocksUpload(context, ticket.Id, request.QuestionId, request.QuestionItemId, request.FollowUpIndex, request.WrittenAnswerText == null ? null : RecoveryGate.WritingHash(request.WrittenAnswerText), ct))
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: DELIVERY_LOCKED");
                var allowed = await OfflineDelivery.Check(context, ticket, request.QuestionId, request.QuestionItemId,
                    request.WrittenAnswerText == null ? null : RecoveryGate.WritingHash(request.WrittenAnswerText), request.Seal, nowUtc, ct, request.FollowUpIndex);
                if (allowed?.PostShift != true && shiftWindowError is not null && (!ticket.Shift.IsExamPublished || ticket.Shift.Status != ExamShiftWindow.InProgress))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(shiftWindowError);
                }

                if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
                }

                var existing = await context.ExamQuestionSubmissions
                    .FirstOrDefaultAsync(
                        s => s.TicketId == ticket.Id
                            && s.ExamQuestionId == request.QuestionId
                            && s.QuestionItemId == request.QuestionItemId
                            && s.FollowUpIndex == 0,
                        ct);

                if (allowed?.PostShift == true && existing != null && existing.GradingStatus != "draft")
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
                if (existing is not null && !string.Equals(existing.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
                {
                    // Idempotent replay cho bài viết đã nộp chính thức — kiểm tra TRƯỚC đồng hồ khóa 2 tầng (khớp nhánh Oral)
                    var existingText = existing.WrittenAnswerText ?? string.Empty;
                    // Sau khi đã chốt, nội dung là khóa idempotency có ý nghĩa. Một client có thể mất
                    // response thành công rồi tăng draftVersion cục bộ trước khi retry; nếu text vẫn
                    // giống hệt thì trả lại submission cũ thay vì biến retry an toàn thành 409.
                    if (request.WrittenAnswerText is null
                        || string.Equals(existingText, request.WrittenAnswerText, StringComparison.Ordinal))
                    {
                        return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                            existing.Id,
                            ticket.Id,
                            request.QuestionId,
                            0,
                            null,
                            null,
                            "RECORDED",
                            CanRequestFollowUp: false,
                            QuestionItemId: existing.QuestionItemId,
                            WrittenAnswerText: ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY") ? null : existingText,
                            WritingSha256: RecoveryGate.WritingHash(existingText)));
                    }

                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
                }

                var shiftEndUtc = ticket.Shift.EndTime != default
                    ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
                    : (DateTime?)null;
                var pastShiftEndError = shiftEndUtc.HasValue && nowUtc > shiftEndUtc.Value
                    ? OfficialExamErrors.SectionLocked
                    : null;

                var (clockError, writingSections, writingSlots) = await ValidateSectionAndSlotOpenForAnswerAsync(
                    context, ticket,
                    slotConfig.SectionId,
                    slotConfig.StructureSlotId,
                    nowUtc,
                    ct);
                var section = writingSections.FirstOrDefault(s => s.SectionId == slotConfig.SectionId);
                var slot = writingSlots.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId);
                var deliveryError = shiftWindowError ?? pastShiftEndError ?? clockError ??
                    RecoveryGate.AnswerDeadlineError(ticket, section, slot, nowUtc) ??
                    (ticket.ResumeState == "SYNC_ONLY"
                        ? "CONFLICT: SESSION_SYNC_ONLY"
                        : ticket.ResumeState == "SEALED_SYNC"
                            ? OfficialExamErrors.SectionLocked
                            : null);
                if (deliveryError is { } failure && allowed == null &&
                    !RecoveryGate.CanFinalizeSavedDraft(ticket, existing, request.WrittenAnswerText, request.DraftVersion,
                        section, slot, nowUtc))
                {
                    return Result<SubmitOfficialQuestionAnswerResponse>.Failure(failure);
                }

                if (existing is not null)
                {
                    if (request.DraftVersion == existing.DraftVersion && request.WrittenAnswerText is not null &&
                        !string.Equals(existing.WrittenAnswerText ?? string.Empty, request.WrittenAnswerText, StringComparison.Ordinal))
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure("CONFLICT: DRAFT_CONTENT_CONFLICT");
                    if (existing.DraftVersion > 0
                        && ((request.DraftVersion.HasValue && request.DraftVersion.Value < existing.DraftVersion)
                            || (!request.DraftVersion.HasValue
                                && request.WrittenAnswerText is not null
                                && !string.Equals(request.WrittenAnswerText, existing.WrittenAnswerText ?? string.Empty, StringComparison.Ordinal))))
                    {
                        return Result<SubmitOfficialQuestionAnswerResponse>.Failure(
                            OfficialExamErrors.BuildStaleDraftVersionError(request.DraftVersion ?? 0, existing.DraftVersion));
                    }

                    PostShiftDelivery.Consume(ticket, allowed, nowUtc);
                    var finalText = request.WrittenAnswerText ?? existing.WrittenAnswerText ?? string.Empty;
                    existing.WrittenAnswerText = finalText;
                    existing.TranscriptWhisper = string.Empty;
                    existing.AudioObjectKey = null;
                    existing.AudioR2Url = null;
                    existing.AudioHashSha256 = null;
                    if (request.DraftVersion.HasValue && request.DraftVersion.Value > existing.DraftVersion)
                    {
                        existing.DraftVersion = request.DraftVersion.Value;
                    }
                    existing.TimeSpentSeconds = Math.Max(existing.TimeSpentSeconds, request.TimeSpentSeconds);
                    existing.GradingStatus = "pending";
                    existing.SubmittedAt = nowUtc;

                    var hasJob = await context.GradingJobs
                        .AsNoTracking()
                        .AnyAsync(j => j.SubmissionId == existing.Id, ct);
                    if (!hasJob)
                    {
                        context.GradingJobs.Add(new GradingJob
                        {
                            WaitForSectionStateId = writingSections.FirstOrDefault(x => x.SectionId == slotConfig.SectionId)?.Id,
                            Id = Guid.NewGuid(),
                            SubmissionId = existing.Id,
                            Status = "pending",
                            AttemptCount = 0,
                            NextAttemptAt = nowUtc,
                            CreatedAt = nowUtc,
                            UpdatedAt = nowUtc
                        });
                    }

                    await context.SaveChangesAsync(ct);
                    if (allowed?.PostShift == true) await PostShiftDelivery.CompleteAsync(context, ticket, nowUtc, ct);

                    return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                        existing.Id,
                        ticket.Id,
                        request.QuestionId,
                        0,
                        null,
                        null,
                        "RECORDED",
                        CanRequestFollowUp: false,
                        QuestionItemId: existing.QuestionItemId,
                        WrittenAnswerText: ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY") ? null : finalText,
                        WritingSha256: RecoveryGate.WritingHash(finalText)));
                }

                var writtenText = request.WrittenAnswerText ?? string.Empty;
                var submission = new ExamQuestionSubmission
                {
                    Id = Guid.NewGuid(),
                    TicketId = ticket.Id,
                    ExamQuestionId = request.QuestionId,
                    QuestionItemId = request.QuestionItemId,
                    IsFollowUp = false,
                    ParentSubmissionId = null,
                    FollowUpIndex = 0,
                    FollowUpPrompt = null,
                    GeneratedFollowUpPrompt = null,
                    InitialVoiceTranscript = null,
                    TranscriptWhisper = string.Empty,
                    WrittenAnswerText = writtenText,
                    DraftVersion = request.DraftVersion ?? 1,
                    AudioObjectKey = null,
                    AudioR2Url = null,
                    AudioHashSha256 = null,
                    AudioVerifiedAt = null,
                    TimeSpentSeconds = request.TimeSpentSeconds,
                    GradingStatus = "pending",
                    SubmittedAt = nowUtc
                };

                PostShiftDelivery.Consume(ticket, allowed, nowUtc);
                context.ExamQuestionSubmissions.Add(submission);
                context.GradingJobs.Add(new GradingJob
                {
                    WaitForSectionStateId = writingSections.FirstOrDefault(x => x.SectionId == slotConfig.SectionId)?.Id,
                    Id = Guid.NewGuid(),
                    SubmissionId = submission.Id,
                    Status = "pending",
                    AttemptCount = 0,
                    NextAttemptAt = nowUtc,
                    CreatedAt = nowUtc,
                    UpdatedAt = nowUtc
                });

                await context.SaveChangesAsync(ct);
                if (allowed?.PostShift == true) await PostShiftDelivery.CompleteAsync(context, ticket, nowUtc, ct);

                return Result<SubmitOfficialQuestionAnswerResponse>.Success(new SubmitOfficialQuestionAnswerResponse(
                    submission.Id,
                    ticket.Id,
                    request.QuestionId,
                    0,
                    null,
                    null,
                    "RECORDED",
                    CanRequestFollowUp: false,
                    QuestionItemId: submission.QuestionItemId,
                    WrittenAnswerText: ticket.ResumeState is ("SEALED_SYNC" or "SYNC_ONLY") ? null : writtenText,
                    WritingSha256: RecoveryGate.WritingHash(writtenText)));
            },
            cancellationToken);
    }

    /// <summary>Bản ghi âm đã nộp thành công không còn là bản bị bỏ dở: gỡ khỏi hàng đợi xóa R2.</summary>
    // One transactional receipt per accepted upload. Client times are declarations, not proof.
    private void AuditRecording(ExamQuestionSubmission answer, SubmitOfficialQuestionAnswerCommand request,
        int questionOrder, int? itemOrder, DateTime now, bool legacy)
    {
        var first = legacy ? answer.RecordingCount : 1;
        var takes = Enumerable.Range(first, answer.RecordingCount - first + 1)
            .Select(number => new ReportedTake(number, request.LocalTakeTimesUtc?[number - 1]?.UtcDateTime)).ToArray();
        var receipt = new RecordingReceipt(answer.Id, questionOrder, itemOrder, answer.FollowUpIndex,
            answer.RecordingCount, answer.SelectedTakeNumber ?? answer.RecordingCount,
            answer.RecordingFinalized, legacy, now, takes);
        context.AuditLogs.Add(receipt.ToLog(request.ActorUserId, answer.TicketId));
    }

    private static async Task DequeueSubmittedRecordingKeyAsync(
        IApplicationDbContext context,
        string objectKey,
        CancellationToken ct)
    {
        var queued = await context.PendingRecordingDeletions
            .Where(p => p.ObjectKey == objectKey)
            .ToListAsync(ct);
        if (queued.Count > 0)
        {
            context.PendingRecordingDeletions.RemoveRange(queued);
        }
    }

    private sealed record UploadAuthorizationAuditPayload(Guid? QuestionId, Guid? QuestionItemId, int? FollowUpIndex);

    /// <summary>
    /// Đếm lượt cấp quyền tải audio (fencing) CHỈ của đúng câu trả lời đang nộp (questionId + questionItemId + followUpIndex),
    /// để lượt cấp quyền cho câu khác (auto-advance Part 1) không gây 409 giả. Payload không đọc được JSON được tính là
    /// trùng (fail-closed) để không bỏ lọt fencing.
    /// </summary>
    internal static async Task<int> CountUploadAuthorizationsForAnswerAsync(
        IApplicationDbContext context,
        Guid ticketId,
        Guid questionId,
        Guid? questionItemId,
        int followUpIndex,
        CancellationToken ct)
    {
        var payloads = await context.AuditLogs
            .AsNoTracking()
            .Where(a => a.Action == "KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED"
                && a.EntityName == "student_exam_tickets"
                && a.EntityId == ticketId)
            .Select(a => a.NewValues)
            .ToListAsync(ct);

        var jsonOptions = new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        var matched = 0;
        foreach (var json in payloads)
        {
            UploadAuthorizationAuditPayload? payload;
            try
            {
                payload = string.IsNullOrWhiteSpace(json)
                    ? null
                    : System.Text.Json.JsonSerializer.Deserialize<UploadAuthorizationAuditPayload>(json, jsonOptions);
            }
            catch (System.Text.Json.JsonException)
            {
                matched++;
                continue;
            }

            if (payload is null
                || (payload.QuestionId == questionId
                    && payload.QuestionItemId == questionItemId
                    && (payload.FollowUpIndex ?? 0) == followUpIndex))
            {
                matched++;
            }
        }

        return matched;
    }

    internal static async Task<(string? Error, List<TicketSectionState> SectionStates, List<TicketSlotState> SlotStates)> ValidateSectionAndSlotOpenForAnswerAsync(
        IApplicationDbContext context,
        StudentExamTicket ticket,
        Guid? sectionId,
        Guid? slotId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var sectionStates = await context.TicketSectionStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(ct);
        var slotStates = await context.TicketSlotStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(ct);
        var effectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            : null;
        var sectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
            sectionStates,
            sectionId,
            nowUtc,
            effectiveExamDeadlineUtc: effectiveExamDeadline);
        if (sectionError is not null)
        {
            return (sectionError, sectionStates, slotStates);
        }

        var slotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
            slotStates,
            slotId,
            nowUtc);
        return (slotError, sectionStates, slotStates);
    }
}
