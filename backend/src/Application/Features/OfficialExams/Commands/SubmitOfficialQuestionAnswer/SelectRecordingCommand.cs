using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;

public sealed record RecordingSelectionRequest(
    Guid QuestionId, Guid? QuestionItemId, int ExpectedRecordingCount, int TakeNumber, bool Finalize);
public sealed record RecordingSelectionResult(int SelectedTakeNumber, bool IsFinalized, int RecordingCount, Guid SubmissionId);
public sealed record SelectRecordingCommand(Guid ActorId, Guid TicketId, string? DeviceId, string? SessionToken,
    RecordingSelectionRequest Selection) : IRequest<Result<RecordingSelectionResult>>;

public sealed class SelectRecordingCommandHandler(IApplicationDbContext context, TimeProvider? clock = null)
    : IRequestHandler<SelectRecordingCommand, Result<RecordingSelectionResult>>
{
    public Task<Result<RecordingSelectionResult>> Handle(SelectRecordingCommand request, CancellationToken cancellationToken)
        => context.ExecuteTicketDecisionAsync(request.TicketId, async ct =>
        {
            var choice = request.Selection;
            var ticket = await context.StudentExamTickets.Include(t => t.Student).Include(t => t.Shift)
                .Include(t => t.SessionSet).FirstOrDefaultAsync(t => t.Id == request.TicketId, ct);
            if (ticket is null) return Fail(OfficialExamErrors.TicketNotFound);
            if (ticket.StudentId != request.ActorId || ticket.Student.Role != UserRole.Student || !ticket.Student.IsActive)
                return Fail(OfficialExamErrors.Forbidden);
            var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(ticket,
                request.DeviceId, request.SessionToken, requireSessionToken: true, requireBoundDevice: true, requiresExamAccess: true);
            if (deviceError != null) return Fail(deviceError);
            if (ticket.IsLocked || ticket.Status == ExamTicketStatus.Locked) return Fail(OfficialExamErrors.TicketLocked);
            if (ticket.Status != ExamTicketStatus.InProgress || ticket.Shift == null || ticket.SessionSet == null)
                return Fail(OfficialExamErrors.TicketNotInProgress);

            var now = (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;
            var windowError = ExamShiftWindow.ValidateActiveSubmissionWindow(ticket.Shift, now, ticket);
            if (windowError != null) return Fail(windowError);
            var answer = await context.ExamQuestionSubmissions.Include(s => s.RecordingTakes).Include(s => s.GradingJob)
                .SingleOrDefaultAsync(s => s.TicketId == ticket.Id && s.ExamQuestionId == choice.QuestionId
                    && s.QuestionItemId == choice.QuestionItemId && !s.IsFollowUp && s.FollowUpIndex == 0, ct);
            if (answer == null || answer.RecordingCount != choice.ExpectedRecordingCount)
                return Fail("CONFLICT: Số lượt ghi âm đã thay đổi, vui lòng tải lại.");
            Result<RecordingSelectionResult> Current() => Result<RecordingSelectionResult>.Success(
                new(answer.SelectedTakeNumber ?? answer.RecordingCount, answer.RecordingFinalized, answer.RecordingCount, answer.Id));
            if (answer.RecordingFinalized)
                return choice.Finalize && choice.TakeNumber == (answer.SelectedTakeNumber ?? answer.RecordingCount)
                    ? Current() : Fail(OfficialExamErrors.AudioAlreadySealed);

            if (answer.GradingJob is not { Status: "pending", WaitForSectionStateId: Guid partId }
                || answer.GradingStatus != "pending" || answer.GradingStartedAt.HasValue
                || answer.FollowUpGenerationStatus != null || answer.GeneratedFollowUpPrompt != null)
                return Fail(OfficialExamErrors.AudioAlreadySealed);
            var part = await context.TicketSectionStates.AsNoTracking()
                .SingleOrDefaultAsync(p => p.TicketId == ticket.Id && p.Id == partId, ct);
            if (part?.Status != TicketSectionStatus.InProgress) return Fail(OfficialExamErrors.AudioAlreadySealed);
            var slot = await context.ExamSetQuestions.AsNoTracking()
                .FirstOrDefaultAsync(q => q.ExamSetId == ticket.SessionSet.ExamSetId && q.ExamQuestionId == choice.QuestionId, ct);
            if (slot == null) return Fail(OfficialExamErrors.ExamSetNotAssigned);
            var validation = await SubmitOfficialQuestionAnswerCommandHandler.ValidateSectionAndSlotOpenForAnswerAsync(
                context, ticket, part.SectionId, slot.StructureSlotId, now, ct);
            if (validation.Error != null) return Fail(validation.Error);

            var take = answer.RecordingTakes.SingleOrDefault(t => t.TakeNumber == choice.TakeNumber);
            if (take == null) return Fail("CONFLICT: Bản ghi không tồn tại.");
            take.SelectFor(answer);
            if (choice.Finalize)
            {
                RecordingPolicy.Seal(answer, context, now);
                var itemOrder = answer.QuestionItemId is null ? null : await context.ExamQuestionItems
                    .Where(i => i.Id == answer.QuestionItemId).Select(i => (int?)i.OrderIndex).SingleOrDefaultAsync(ct);
                context.AuditLogs.Add(new RecordingReceipt(answer.Id, slot.OrderIndex, itemOrder,
                    answer.FollowUpIndex, answer.RecordingCount, choice.TakeNumber, true, true, now,
                    [new ReportedTake(choice.TakeNumber, null)]).ToLog(request.ActorId, ticket.Id));
            }
            await context.SaveChangesAsync(ct);
            return Current();
        }, cancellationToken);

    private static Result<RecordingSelectionResult> Fail(string error) => Result<RecordingSelectionResult>.Failure(error);
}
