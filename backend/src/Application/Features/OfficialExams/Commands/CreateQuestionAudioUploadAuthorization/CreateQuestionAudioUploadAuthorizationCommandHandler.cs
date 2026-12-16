using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;

public sealed class CreateQuestionAudioUploadAuthorizationCommandHandler(
    IApplicationDbContext context,
    IStorageService storageService,
    IOfficialExamRecordingLeaseProtector? recordingLeaseProtector = null)
    : IRequestHandler<CreateQuestionAudioUploadAuthorizationCommand, Result<OfficialExamAudioUploadAuthorizationResponse>>
{
    public async Task<Result<OfficialExamAudioUploadAuthorizationResponse>> Handle(
        CreateQuestionAudioUploadAuthorizationCommand request,
        CancellationToken cancellationToken)
    {
        if (request.FollowUpIndex < 0 || request.FollowUpIndex > OfficialExamRules.MaxFollowUpQuestions)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(
                $"UNPROCESSABLE: Chỉ số lượt câu hỏi phụ (followUpIndex) phải từ 0 đến {OfficialExamRules.MaxFollowUpQuestions}.");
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
            ticket, request.DeviceId, request.KioskSessionToken, requireSessionToken: true, requireBoundDevice: true);
        if (deviceError is not null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (!string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
            || !ExamShiftWindow.ContainsWithSubmissionGrace(ticket.Shift, request.AtUtc))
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
                .ThenInclude(sl => sl!.Section)
            .FirstOrDefaultAsync(
                esq => esq.ExamSetId == ticket.SessionSet.ExamSetId && esq.ExamQuestionId == request.QuestionId,
                cancellationToken);

        if (examSetQuestion is null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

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
        if (sectionError is not null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(sectionError);
        }

        var slotStates = await context.TicketSlotStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .ToListAsync(cancellationToken);
        var slotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
            slotStates,
            slotConfig.StructureSlotId,
            request.AtUtc);
        if (slotError is not null)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(slotError);
        }

        if (resolvedType?.Code is "READ_ALOUD_CLOZE" or "READING_MULTI_ORAL" or "LISTENING_SPEAKING"
                or "ORAL_REPRODUCTION" or "AI_ROLEPLAY" or "AUDIO_QA"
            && slotConfig.PrepSeconds is > 0
            && slotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId)?.StartedAt is DateTime start
            && request.AtUtc < start.AddSeconds(slotConfig.PrepSeconds.Value))
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.Preparing);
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

        var alreadyRecorded = await context.ExamQuestionSubmissions
            .AsNoTracking()
            .AnyAsync(
                s => s.TicketId == ticket.Id
                    && s.ExamQuestionId == request.QuestionId
                    && s.QuestionItemId == request.QuestionItemId
                    && s.FollowUpIndex == request.FollowUpIndex
                    && s.AudioVerifiedAt != null,
                cancellationToken);

        if (alreadyRecorded)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure(OfficialExamErrors.AudioAlreadySealed);
        }

        var objectKey = OfficialExamAudioObjectKey.CreateForQuestion(
            ticket.ShiftId,
            ticket.Id,
            ticket.SeatNumber,
            ticket.Student.StudentCode,
            examSetQuestion.OrderIndex,
            request.FollowUpIndex,
            itemOrderIndex);

        // Object key audio là bất biến theo (vé, câu hỏi, lượt) nên ghi âm lại sẽ trùng key với bản nháp cũ.
        // Presigned PUT luôn kèm If-None-Match: * nên R2 trả 412 nếu object còn tồn tại, khiến lần nộp
        // sau đó thất bại vì SHA-256 không khớp. Bản nháp chưa niêm phong chỉ là dữ liệu tạm nên xoá trước
        // khi cấp URL mới; audio đã niêm phong đã bị chặn ở kiểm tra alreadyRecorded phía trên.
        await storageService.DeleteObjectAsync(objectKey, cancellationToken);

        var expiresIn = TimeSpan.FromMinutes(OfficialExamRules.AudioUploadUrlLifetimeMinutes);

        StoragePresignedUploadResult upload;
        try
        {
            upload = await storageService.CreatePresignedUploadUrlAsync(
                objectKey,
                "audio/webm",
                expiresIn,
                request.ExpectedSha256Base64,
                cancellationToken);
        }
        catch (ArgumentException ex)
        {
            return Result<OfficialExamAudioUploadAuthorizationResponse>.Failure($"UNPROCESSABLE: {ex.Message}");
        }

        var sectionState = sectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId);
        var slotState = slotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId);
        var authoritativeDeadline = slotState?.DeadlineUtc ?? sectionState?.DeadlineUtc ?? effectiveExamDeadline;
        var leaseExpiresAtUtc = (authoritativeDeadline ?? request.AtUtc)
            .AddSeconds(OfficialExamRules.SealedAudioUploadGraceSeconds);
        var normalizedDeviceId = request.DeviceId?.Trim() ?? string.Empty;
        var leaseToken = recordingLeaseProtector?.Protect(new OfficialExamRecordingLease(
            ticket.Id,
            request.QuestionId,
            request.QuestionItemId,
            request.FollowUpIndex,
            slotConfig.StructureSlotId,
            normalizedDeviceId,
            request.AtUtc,
            leaseExpiresAtUtc));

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
