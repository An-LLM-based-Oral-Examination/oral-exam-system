using System;
using System.Data.Common;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;

/// <summary>
/// Lưu nháp bài viết tự động (Auto-Save Optimistic Concurrency) cho Slot TEXT_WRITING / TEXT_RUBRIC (MF-04 v4.1).
/// Hỗ trợ INSERT bản nháp mới, SQL UPDATE nguyên tử WHERE draft_version &lt; @ver trên PostgreSQL,
/// idempotent replay khi == current, và từ chối 409 STALE_DRAFT_VERSION khi &lt; current.
/// </summary>
public sealed class SaveWritingDraftCommandHandler(
    IApplicationDbContext context,
    TimeProvider? clock = null)
    : IRequestHandler<SaveWritingDraftCommand, Result<SaveWritingDraftResponse>>
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<Result<SaveWritingDraftResponse>> Handle(
        SaveWritingDraftCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        if (request.DraftVersion < 1)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.InvalidDraftVersion);
        }

        if (request.TimeSpentSeconds < 0 || request.TimeSpentSeconds > 14_400)
        {
            return Result<SaveWritingDraftResponse>.Failure(
                "UNPROCESSABLE: Thời gian làm bài (timeSpentSeconds) phải từ 0 đến 14400 giây.");
        }

        var normalizedText = request.WrittenAnswerText ?? string.Empty;
        if (normalizedText.Length > OfficialExamRules.MaxWrittenAnswerLength)
        {
            return Result<SaveWritingDraftResponse>.Failure(
                $"UNPROCESSABLE: Nội dung bài viết vượt quá giới hạn tối đa {OfficialExamRules.MaxWrittenAnswerLength} ký tự.");
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            ct => HandleLockedAsync(request, normalizedText, ct),
            cancellationToken);
    }

    private async Task<Result<SaveWritingDraftResponse>> HandleLockedAsync(
        SaveWritingDraftCommand request,
        string normalizedText,
        CancellationToken cancellationToken)
    {
        var ticket = await context.StudentExamTickets
            .Include(t => t.Student)
            .Include(t => t.Shift)
            .Include(t => t.SessionSet)
            .Include(t => t.SectionStates)
            .Include(t => t.SlotStates)
            .AsSplitQuery()
            .FirstOrDefaultAsync(t => t.Id == request.TicketId, cancellationToken);

        if (ticket is null)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        if (ticket.StudentId != request.ActorUserId
            || ticket.Student.Role != UserRole.Student
            || !ticket.Student.IsActive)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
            ticket,
            request.DeviceId,
            request.KioskSessionToken,
            requireSessionToken: true,
            requireBoundDevice: true,
            requiresExamAccess: true, allowSealedDelivery: true);
        if (deviceError is not null)
        {
            return Result<SaveWritingDraftResponse>.Failure(deviceError);
        }

        if (ticket.Status == ExamTicketStatus.Locked || ticket.IsLocked)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.TicketLocked);
        }

        if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.TicketNotInProgress);
        }

        if (ticket.Shift is null)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.ShiftNotFound);
        }

        var nowUtc = TicketSectionClockHelper.AsUtc(_clock.GetUtcNow().UtcDateTime);
        var shiftWindowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, nowUtc, ticket);
        if (await RecoveryGate.BlocksUpload(context, ticket.Id, request.QuestionId, request.QuestionItemId, 0,
                normalizedText.Length == 0 ? RecoveryGate.WritingHash(string.Empty) : null, cancellationToken))
            return Result<SaveWritingDraftResponse>.Failure(ticket.ResumeState == "SYNC_ONLY"
                ? "CONFLICT: SESSION_SYNC_ONLY" : "CONFLICT: DELIVERY_LOCKED");
        // Only a verified deletion may clear an old essay after the writing window.
        var emptyApproval = normalizedText.Length == 0 && ticket.Shift.IsExamPublished && ticket.Shift.Status == ExamShiftWindow.InProgress
            ? await OfflineDelivery.Check(context, ticket, request.QuestionId, request.QuestionItemId,
                RecoveryGate.WritingHash(string.Empty), request.Seal, nowUtc, cancellationToken)
            : null;
        if (ticket.ResumeState == "SYNC_ONLY" && emptyApproval == null)
            return Result<SaveWritingDraftResponse>.Failure("CONFLICT: SESSION_SYNC_ONLY");
        if (ticket.ResumeState == "SEALED_SYNC" && emptyApproval == null)
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.SectionLocked);
        if (shiftWindowError is not null && emptyApproval == null)
        {
            return Result<SaveWritingDraftResponse>.Failure(shiftWindowError);
        }

        var shiftEndUtc = ticket.Shift.EndTime != default
            ? TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime)
            : (DateTime?)null;
        if (shiftEndUtc.HasValue && nowUtc > shiftEndUtc.Value && emptyApproval == null)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.SectionLocked);
        }

        if (!ticket.SessionSetId.HasValue || ticket.SessionSet is null)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.ExamSetNotAssigned);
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
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.SubmissionQuestionsMismatch);
        }

        var slotConfig = OfficialExamHandedOverSetResolver.ResolveSlotConfig(examSetQuestion);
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
        var isWritingSlot = string.Equals(slotConfig.GradingMode, SlotGradingMode.TextRubric, StringComparison.Ordinal)
            || string.Equals(resolvedArchetypeCode, QuestionArchetype.TextWriting, StringComparison.Ordinal);
        if (!isWritingSlot)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.WritingNotAllowedForSlot);
        }

        var items = await context.ExamQuestionItems
            .AsNoTracking()
            .Where(i => i.ExamQuestionId == request.QuestionId)
            .OrderBy(i => i.OrderIndex)
            .ToListAsync(cancellationToken);
        if (request.QuestionItemId.HasValue)
        {
            if (!items.Any(i => i.Id == request.QuestionItemId.Value))
            {
                return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.QuestionItemInvalid);
            }
        }
        else if (items.Count > 0)
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.QuestionItemRequired);
        }

        var deadlineError = RecoveryGate.AnswerDeadlineError(ticket,
            ticket.SectionStates.FirstOrDefault(s => s.SectionId == slotConfig.SectionId),
            ticket.SlotStates.FirstOrDefault(s => s.SlotId == slotConfig.StructureSlotId), nowUtc);
        if (deadlineError != null && emptyApproval == null)
            return Result<SaveWritingDraftResponse>.Failure(deadlineError);
        var effectiveExamDeadline = ticket.ExamDeadlineUtc.HasValue
            ? TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift)
            : null;

        var sectionError = TicketSectionClockHelper.ValidateSectionAcceptsAnswer(
            ticket.SectionStates,
            slotConfig.SectionId,
            nowUtc,
            OfficialExamRules.SectionSubmissionGraceSeconds,
            effectiveExamDeadline);
        if (sectionError is not null && emptyApproval == null)
        {
            return Result<SaveWritingDraftResponse>.Failure(sectionError);
        }

        var slotError = TicketSlotClockHelper.ValidateSlotAcceptsAnswer(
            ticket.SlotStates,
            slotConfig.StructureSlotId,
            nowUtc,
            OfficialExamRules.SlotSubmissionGraceSeconds);
        if (slotError is not null && emptyApproval == null)
        {
            return Result<SaveWritingDraftResponse>.Failure(slotError);
        }

        var existing = await context.ExamQuestionSubmissions
            .FirstOrDefaultAsync(
                s => s.TicketId == ticket.Id
                    && s.ExamQuestionId == request.QuestionId
                    && s.QuestionItemId == request.QuestionItemId
                    && s.FollowUpIndex == 0,
                cancellationToken);

        if (existing is null)
        {
            var created = new ExamQuestionSubmission
            {
                Id = Guid.NewGuid(),
                TicketId = ticket.Id,
                ExamQuestionId = request.QuestionId,
                QuestionItemId = request.QuestionItemId,
                IsFollowUp = false,
                FollowUpIndex = 0,
                WrittenAnswerText = normalizedText,
                DraftVersion = request.DraftVersion,
                AudioObjectKey = null,
                AudioR2Url = null,
                AudioHashSha256 = null,
                AudioVerifiedAt = null,
                TranscriptWhisper = null,
                TimeSpentSeconds = request.TimeSpentSeconds,
                GradingStatus = "draft",
                SubmittedAt = nowUtc
            };

            context.ExamQuestionSubmissions.Add(created);
            RecoveryGate.Consume(emptyApproval?.Manual, nowUtc);
            await context.SaveChangesAsync(cancellationToken);

            return Result<SaveWritingDraftResponse>.Success(new SaveWritingDraftResponse(
                SubmissionId: created.Id,
                TicketId: ticket.Id,
                QuestionId: request.QuestionId,
                QuestionItemId: request.QuestionItemId,
                DraftVersion: created.DraftVersion,
                WordCount: CountWords(normalizedText),
                SavedAt: nowUtc,
                IdempotentReplay: false));
        }

        if (!string.Equals(existing.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
        {
            return Result<SaveWritingDraftResponse>.Failure(OfficialExamErrors.SubmissionAlreadyExists);
        }

        if (request.DraftVersion < existing.DraftVersion)
        {
            return Result<SaveWritingDraftResponse>.Failure(
                OfficialExamErrors.BuildStaleDraftVersionError(request.DraftVersion, existing.DraftVersion));
        }

        if (request.DraftVersion == existing.DraftVersion)
        {
            if (!string.Equals(existing.WrittenAnswerText ?? string.Empty, normalizedText, StringComparison.Ordinal))
                return Result<SaveWritingDraftResponse>.Failure("CONFLICT: DRAFT_CONTENT_CONFLICT");
            if (emptyApproval != null)
            {
                RecoveryGate.Consume(emptyApproval?.Manual, nowUtc);
                await context.SaveChangesAsync(cancellationToken);
            }
            return Result<SaveWritingDraftResponse>.Success(new SaveWritingDraftResponse(
                SubmissionId: existing.Id,
                TicketId: ticket.Id,
                QuestionId: request.QuestionId,
                QuestionItemId: existing.QuestionItemId,
                DraftVersion: existing.DraftVersion,
                WordCount: CountWords(existing.WrittenAnswerText),
                SavedAt: existing.SubmittedAt,
                IdempotentReplay: true));
        }

        // Nhánh PostgreSQL relational: SQL nguyên tử WHERE id = @id AND draft_version < @ver
        if (context is DbContext dbContext
            && dbContext.Database.CurrentTransaction is IInfrastructure<DbTransaction> txInfra
            && txInfra.Instance is { Connection: { } connection } dbTransaction)
        {
            await using var cmd = connection.CreateCommand();
            cmd.Transaction = dbTransaction;
            cmd.CommandText = """
                UPDATE exam_question_submissions
                SET written_answer_text = @text,
                    draft_version = @ver,
                    time_spent_seconds = GREATEST(time_spent_seconds, @sec),
                    submitted_at = @now
                WHERE id = @id
                  AND draft_version < @ver
                  AND grading_status = 'draft'
                """;
            AddParameter(cmd, "@text", normalizedText);
            AddParameter(cmd, "@ver", request.DraftVersion);
            AddParameter(cmd, "@sec", request.TimeSpentSeconds);
            AddParameter(cmd, "@now", nowUtc);
            AddParameter(cmd, "@id", existing.Id);

            var affectedRows = await cmd.ExecuteNonQueryAsync(cancellationToken);
            dbContext.Entry(existing).State = EntityState.Detached;

            if (affectedRows == 0)
            {
                var latestVersion = await context.ExamQuestionSubmissions
                    .AsNoTracking()
                    .Where(s => s.Id == existing.Id)
                    .Select(s => s.DraftVersion)
                    .FirstOrDefaultAsync(cancellationToken);

                return Result<SaveWritingDraftResponse>.Failure(
                    OfficialExamErrors.BuildStaleDraftVersionError(request.DraftVersion, latestVersion));
            }

            if (emptyApproval != null)
            {
                RecoveryGate.Consume(emptyApproval?.Manual, nowUtc);
                await context.SaveChangesAsync(cancellationToken);
            }
            return Result<SaveWritingDraftResponse>.Success(new SaveWritingDraftResponse(
                SubmissionId: existing.Id,
                TicketId: ticket.Id,
                QuestionId: request.QuestionId,
                QuestionItemId: request.QuestionItemId,
                DraftVersion: request.DraftVersion,
                WordCount: CountWords(normalizedText),
                SavedAt: nowUtc,
                IdempotentReplay: false));
        }

        // Nhánh InMemory fallback
        RecoveryGate.Consume(emptyApproval?.Manual, nowUtc);
        existing.WrittenAnswerText = normalizedText;
        existing.DraftVersion = request.DraftVersion;
        existing.TimeSpentSeconds = Math.Max(existing.TimeSpentSeconds, request.TimeSpentSeconds);
        existing.SubmittedAt = nowUtc;
        await context.SaveChangesAsync(cancellationToken);

        return Result<SaveWritingDraftResponse>.Success(new SaveWritingDraftResponse(
            SubmissionId: existing.Id,
            TicketId: ticket.Id,
            QuestionId: request.QuestionId,
            QuestionItemId: existing.QuestionItemId,
            DraftVersion: existing.DraftVersion,
            WordCount: CountWords(normalizedText),
            SavedAt: nowUtc,
            IdempotentReplay: false));
    }

    private static int CountWords(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return 0;
        }

        return text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length;
    }

    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }
}
