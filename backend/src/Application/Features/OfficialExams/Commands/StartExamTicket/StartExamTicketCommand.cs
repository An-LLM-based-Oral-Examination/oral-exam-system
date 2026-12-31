using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;

public sealed record StartExamTicketCommand(
    Guid ActorUserId,
    Guid TicketId,
    DateTime AtUtc,
    string? DeviceId,
    string? KioskSessionToken,
    string? KioskVersion = null,
    bool SupportsRecovery = false, bool RequireApproval = false, bool SupportsRoleplay = false) : IRequest<Result<StartExamTicketResponse>>;

public sealed record StartExamTicketResponse(
    Guid TicketId,
    DateTime ExamStartedAt,
    DateTime? ExamDeadlineUtc,
    Guid? ActiveSectionId,
    Guid? ActiveSlotId,
    DateTime? ActiveSlotDeadlineUtc,
    bool AutoSubmittedOnTimeout);

public sealed class StartExamTicketCommandHandler(
    IApplicationDbContext context,
    KioskSecurityOptions? kioskSecurityOptions = null)
    : IRequestHandler<StartExamTicketCommand, Result<StartExamTicketResponse>>
{
    private const string CheckInPhotoRequiredError =
        "CONFLICT: CHECK_IN_PHOTO_REQUIRED — Bắt buộc chụp ảnh xác thực khuôn mặt hoặc được Giám thị xác minh trực tiếp trước khi bắt đầu làm bài.";

    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();

    public async Task<Result<StartExamTicketResponse>> Handle(
        StartExamTicketCommand request,
        CancellationToken cancellationToken)
    {
        if (_kioskSecurityOptions.ValidateEntry(request.KioskVersion) is { } entryError)
        {
            return Result<StartExamTicketResponse>.Failure(
                entryError);
        }

        var actorIsStudent = request.ActorUserId != Guid.Empty && await context.Users
            .AsNoTracking()
            .AnyAsync(user => user.Id == request.ActorUserId && user.IsActive && user.Role == UserRole.Student, cancellationToken);
        if (!actorIsStudent)
        {
            return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        return await context.ExecuteTicketDecisionAsync(
            request.TicketId,
            async ct =>
            {
                var ticket = await context.StudentExamTickets
                    .Include(item => item.Shift)
                    .Include(item => item.SessionSet)
                    .FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
                if (ticket is null)
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.TicketNotFound);
                }
                if (ticket.StudentId != request.ActorUserId)
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
                }
                if (ticket.IsLocked || string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.TicketLocked);
                }
                if (!string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal))
                {
                    return Result<StartExamTicketResponse>.Failure(
                        "CONFLICT: PROCTOR_ATTENDANCE_REQUIRED — Giám thị chưa điểm danh cho vé thi này.");
                }
                if (!ticket.SessionSetId.HasValue)
                {
                    return Result<StartExamTicketResponse>.Failure(
                        $"CONFLICT: {OfficialExamErrors.ExamSetNotAssigned}");
                }
                if (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.ShiftClosed);
                }
                if (!ticket.Shift.IsExamPublished
                    || !string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
                }

                var nowUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
                if (!ticket.ExamStartedAt.HasValue
                    && ticket.Shift.StartTime != default
                    && nowUtc < OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.StartTime))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
                }
                if (ticket.Shift.EndTime != default
                    && nowUtc >= OfficialExamSchedulingHelper.NormalizeUtc(ticket.Shift.EndTime))
                {
                    return Result<StartExamTicketResponse>.Failure(OfficialExamErrors.ShiftClosed);
                }

                if (!ticket.ExamStartedAt.HasValue
                    && RequiresCheckInPhoto(ticket)
                    && !HasAcceptedCheckInIdentity(ticket))
                {
                    return Result<StartExamTicketResponse>.Failure(CheckInPhotoRequiredError);
                }

                var deviceError = OfficialExamDeviceGuard.ValidateBoundDeviceAndSession(
                    ticket,
                    request.DeviceId,
                    request.KioskSessionToken,
                    requireSessionToken: true,
                    requireBoundDevice: true, requiresExamAccess: true);
                if (deviceError is not null)
                {
                    return Result<StartExamTicketResponse>.Failure(deviceError);
                }

                // Protect the ticket even if connectivity is lost before the first recovery poll.
                if (!request.SupportsRoleplay && ticket.SessionSet is not null)
                {
                    var questions = await context.ExamSetQuestions.AsNoTracking()
                        .Include(x => x.StructureSlot).ThenInclude(x => x!.QuestionType)
                        .Where(x => x.ExamSetId == ticket.SessionSet.ExamSetId && x.StructureSlot != null &&
                            x.StructureSlot.RoleplayRulesJson != null).ToListAsync(ct);
                    if (questions.Any(x => OfficialExamHandedOverSetResolver.ResolveSlotConfig(x).RoleplayResponseMode != null))
                        return Result<StartExamTicketResponse>.Failure("CONFLICT: ROLEPLAY_CLIENT_REQUIRED");
                }

                if (request.RequireApproval && ticket.ResumeState is null) ticket.ResumeState = "ACTIVE";
                if ((request.SupportsRecovery || request.RequireApproval) && ticket.LastSyncAt is null)
                {
                    ticket.LastSyncAt = nowUtc;
                    await context.SaveChangesAsync(ct);
                }

                var outcome = await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                    context,
                    ticket,
                    ticket.Shift,
                    nowUtc,
                    ct);
                var activeSlot = outcome.SlotStates?.FirstOrDefault(slot => slot.SlotId == outcome.ActiveSlotId);

                return Result<StartExamTicketResponse>.Success(new StartExamTicketResponse(
                    ticket.Id,
                    ticket.ExamStartedAt ?? nowUtc,
                    ticket.ExamDeadlineUtc,
                    outcome.ActiveSectionId,
                    activeSlot?.SlotId,
                    activeSlot?.DeadlineUtc,
                    outcome.AutoSubmittedOnTimeout));
            },
            cancellationToken);
    }

    private bool RequiresCheckInPhoto(StudentExamTicket ticket) =>
        !string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.Disabled, StringComparison.Ordinal)
        || (_kioskSecurityOptions.RequireCheckInPhoto && string.IsNullOrWhiteSpace(ticket.Shift.CheckInPhotoPolicy));

    private static bool HasAcceptedCheckInIdentity(StudentExamTicket ticket) =>
        !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey)
        || (string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.RequiredWithProctorFallback, StringComparison.Ordinal)
            && string.Equals(ticket.DirectCheckInVerificationStatus, DirectCheckInVerificationStatus.Confirmed, StringComparison.Ordinal));
}
