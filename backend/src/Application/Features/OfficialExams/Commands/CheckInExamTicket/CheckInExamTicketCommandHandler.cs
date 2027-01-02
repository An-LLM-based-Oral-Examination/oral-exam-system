using System.Text.Json;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket;

public sealed class CheckInExamTicketCommandHandler : IRequestHandler<CheckInExamTicketCommand, Result<ExamTicketResponse>>
{
    private const string CheckInPhotoRequiredError =
        "CONFLICT: CHECK_IN_PHOTO_REQUIRED — Bạn phải chụp ảnh xác thực khuôn mặt trước khi bắt đầu làm bài thi.";

    private readonly IApplicationDbContext _context;
    private readonly IValidator<CheckInExamTicketCommand> _validator;
    private readonly IStorageService? _storageService;
    private readonly KioskSecurityOptions _kioskSecurityOptions;

    public CheckInExamTicketCommandHandler(
        IApplicationDbContext context,
        IValidator<CheckInExamTicketCommand> validator,
        IStorageService? storageService = null,
        KioskSecurityOptions? kioskSecurityOptions = null)
    {
        _context = context;
        _validator = validator;
        _storageService = storageService;
        _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();
    }

    public async Task<Result<ExamTicketResponse>> Handle(CheckInExamTicketCommand request, CancellationToken cancellationToken)
    {
        var validation = await _validator.ValidateAsync(request, cancellationToken);
        if (!validation.IsValid)
        {
            return Result<ExamTicketResponse>.Failure(validation.Errors[0].ErrorMessage);
        }

        if (_kioskSecurityOptions.ValidateEntry(request.KioskVersion) is { } entryError)
        {
            return Result<ExamTicketResponse>.Failure(
                entryError);
        }

        var actor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Id == request.ActorUserId, cancellationToken);
        if (actor is null || !actor.IsActive || actor.Role != UserRole.Student)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        string? normalizedDeviceId = null;
        if (!string.IsNullOrWhiteSpace(request.DeviceId))
        {
            if (!OfficialExamDeviceGuard.TryNormalizeDeviceId(request.DeviceId, out var parsedDeviceId))
            {
                return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceIdInvalid);
            }
            normalizedDeviceId = parsedDeviceId;
        }

        var assignment = await _context.StudentExamTickets
            .AsNoTracking()
            .Where(item => item.Id == request.TicketId)
            .Select(item => new { item.ShiftId, item.SessionSetId })
            .FirstOrDefaultAsync(cancellationToken);

        Guid? shiftId = assignment?.ShiftId;
        if (!shiftId.HasValue)
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.TicketNotFound);
        }

        Result<ExamTicketResponse> outcome;
        var shouldExposeMedia = false;

        try
        {
            // ExecuteShiftMutationAsync khóa hàng ca thi + toàn bộ student_exam_tickets (ORDER BY id FOR UPDATE),
            // dùng chung khóa hàng student_exam_tickets với ExecuteTicketDecisionAsync để tuần tự hóa tuyệt đối
            // giữa CheckIn/Rebind và CompleteTicketSection/Submit/AntiCheat mà không phát sinh deadlock.
            // Only a first assignment competes with paper distribution in other rooms.
            var allocationSession = assignment?.SessionSetId is null
                ? await _context.RealExamSessionShifts.AsNoTracking().Where(s => s.Id == shiftId.Value)
                    .Select(s => (Guid?)s.SessionId).SingleOrDefaultAsync(cancellationToken)
                : null;
            outcome = allocationSession.HasValue
                ? await _context.ExecuteOfficialSessionAllocationAsync(allocationSession.Value, CheckInAsync, cancellationToken)
                : await CheckInAsync(cancellationToken);

            Task<Result<ExamTicketResponse>> CheckInAsync(CancellationToken token) => _context.ExecuteShiftMutationAsync(
                shiftId.Value,
                isOfficial: true,
                async ct =>
                {
                    var ticket = await _context.StudentExamTickets
                        .Include(item => item.Shift)
                        .Include(item => item.SessionSet)
                            .ThenInclude(ss => ss!.ExamSet)
                        .FirstOrDefaultAsync(item => item.Id == request.TicketId, ct);
                    if (ticket is null || ticket.ShiftId != shiftId.Value)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.TicketNotFound);
                    }

                    if (actor.Id != ticket.StudentId)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.Forbidden);
                    }

                    // Final delivery may restrict a current binding, never acquire a new one.
                    if (request.FinalDelivery && (!request.SealedRetry || !ticket.ExamStartedAt.HasValue ||
                        ticket.Status != ExamTicketStatus.InProgress || string.IsNullOrWhiteSpace(ticket.DeviceId)))
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.TicketNotInProgress);

                    if (ticket.SeatNumber < OfficialExamRules.MinSeat || ticket.SeatNumber > OfficialExamRules.MaxSeat)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.SeatOutOfRange);
                    }

                    if (!ExamShiftWindow.IsOpenStatus(ticket.Shift.Status))
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.ShiftClosed);
                    }

                    var nowAtUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
                    if (string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
                    {
                        if (ticket.Shift.StartTime != default)
                        {
                            if (nowAtUtc < ExamShiftWindow.AttendanceOpensAtUtc(ticket.Shift))
                            {
                                return Result<ExamTicketResponse>.Failure(OfficialExamErrors.AttendanceWindowNotOpen);
                            }

                            if (nowAtUtc > ExamShiftWindow.AttendanceClosesAtUtc(ticket.Shift))
                            {
                                return Result<ExamTicketResponse>.Failure(OfficialExamErrors.AttendanceWindowClosed);
                            }
                        }

                        if (ticket.Shift.EndTime != default && nowAtUtc >= TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime))
                        {
                            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.ShiftClosed);
                        }
                    }
                    else
                    {
                        var isRecoveryCheckIn = string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase)
                            && (!string.IsNullOrWhiteSpace(ticket.DeviceId)
                                || ticket.DeviceUnlockCount > 0
                                || ticket.ExamStartedAt.HasValue);
                        // A replacement cannot acquire a new binding via the old machine's offline retry window.
                        var awaitingReplacement = ticket.DeviceUnlockCount > 0 && string.IsNullOrWhiteSpace(ticket.DeviceId);
                        var inWindow = ExamShiftWindow.ContainsPreShiftCheckInWindow(ticket.Shift, request.AtUtc)
                            || (isRecoveryCheckIn && (awaitingReplacement
                                ? ExamShiftWindow.ContainsWithSubmissionGrace(ticket.Shift, request.AtUtc, ExamShiftWindow.EndFor(ticket))
                                : ExamShiftWindow.CanReconnect(ticket, request.AtUtc)));
                        if (!inWindow)
                        {
                            if (ticket.Shift.StartTime != default && nowAtUtc < ExamShiftWindow.AttendanceOpensAtUtc(ticket.Shift))
                            {
                                return Result<ExamTicketResponse>.Failure(OfficialExamErrors.AttendanceWindowNotOpen);
                            }

                            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.ShiftNotOpen);
                        }
                    }

                    if (normalizedDeviceId is null)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceIdInvalid);
                    }

                    var hasNormalizedRemoteIp = WorkstationAddress.TryNormalize(request.RemoteIpAddress, out var normalizedRemoteIp);

                    if (string.Equals(ticket.Status, ExamTicketStatus.Locked, StringComparison.OrdinalIgnoreCase) || ticket.IsLocked)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.TicketLocked);
                    }

                    var nowUtc = TicketSectionClockHelper.AsUtc(request.AtUtc);
                    string? rawSessionToken = null;
                    Guid? resolvedExamSetId = ticket.SessionSet?.ExamSetId;
                    string? resolvedExamSetCode = ticket.SessionSet?.ExamSet?.SetCode;

                    if (string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.OrdinalIgnoreCase))
                    {
                        if (!string.IsNullOrWhiteSpace(ticket.DeviceId))
                        {
                            if (!string.Equals(ticket.DeviceId, normalizedDeviceId, StringComparison.Ordinal))
                            {
                                return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceMismatch);
                            }

                            if (IsMissingRequiredCheckInPhotoBeforeStart(ticket))
                            {
                                return Result<ExamTicketResponse>.Failure(CheckInPhotoRequiredError);
                            }

                            if (!ticket.SessionSetId.HasValue)
                            {
                                var resolvedSet = await AssignExamTicketCommandHandler.TryResolveHandedOverSessionSetAsync(
                                    _context,
                                    ticket.Shift,
                                    ct);
                                if (resolvedSet is not null)
                                {
                                    ticket.SessionSetId = resolvedSet.Id;
                                    resolvedExamSetId = resolvedSet.ExamSetId;
                                    resolvedExamSetCode = resolvedSet.ExamSet?.SetCode;
                                }
                            }

                            if (hasNormalizedRemoteIp)
                            {
                                ticket.IpAddress = normalizedRemoteIp;
                            }

                            rawSessionToken = OfficialExamDeviceGuard.GenerateSessionToken();
                            ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawSessionToken);

                            _context.AuditLogs.Add(new AuditLog
                            {
                                Id = Guid.NewGuid(),
                                UserId = actor.Id,
                                Action = "KIOSK_SESSION_RESUMED",
                                EntityName = "student_exam_tickets",
                                EntityId = ticket.Id,
                                NewValues = JsonSerializer.Serialize(new
                                {
                                    ticketId = ticket.Id,
                                    deviceId = ticket.DeviceId,
                                    kioskVersion = request.KioskVersion
                                }),
                                CreatedAt = nowUtc
                            });

                            if (ticket.ExamStartedAt.HasValue && ticket.ResumeState == "ACTIVE")
                            {
                                var canEnterSyncOnly = request.SealedRetry
                                    && await CanEnterSyncOnlyAsync(ticket, ct);
                                // Only the original bound device may recover a sealed submission after expiry.
                                var deadline = TicketSectionClockHelper.ResolveEffectiveExamDeadline(ticket, ticket.Shift);
                                var expiredRetry = request.SealedRetry && deadline.HasValue && nowUtc >= deadline.Value;
                                if (request.FinalDelivery && !expiredRetry && !canEnterSyncOnly)
                                    OfflineDelivery.RecordFinalHandoff(_context, ticket, nowUtc);
                                ticket.ResumeState = canEnterSyncOnly ? "SYNC_ONLY"
                                    : expiredRetry || request.FinalDelivery ? "SEALED_SYNC" : "HOLD";
                            }
                            await SaveTicketWithExamCodeAsync(ticket, ct);

                            // Reconnect chỉ được đồng bộ lại clock khi sinh viên đã bấm Bắt đầu.
                            // Vé vừa được Giám thị điểm danh có Status=IN_PROGRESS nhưng ExamStartedAt=null,
                            // vì vậy nhánh này không được vô tình khởi chạy thời gian thi.
                            var resumedSync = ticket.ExamStartedAt.HasValue && ticket.ResumeState is null
                                ? await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                                    _context,
                                    ticket,
                                    ticket.Shift,
                                    nowUtc,
                                    ct)
                                : EmptyClockOutcome();
                            shouldExposeMedia = ticket.ResumeState is null or "ACTIVE" && CanExposeMediaForShift(ticket, resumedSync, nowUtc);
                            var resumed = AssignExamTicketCommandHandler.ToResponse(ticket, resolvedExamSetId, resolvedExamSetCode);
                            return Result<ExamTicketResponse>.Success(
                                EnrichClockResponse(ticket, resumed, rawSessionToken, resumedSync, nowUtc));
                        }

                        if (IsMissingRequiredCheckInPhotoBeforeStart(ticket))
                        {
                            return Result<ExamTicketResponse>.Failure(CheckInPhotoRequiredError);
                        }

                        if (await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
                                _context, ticket, normalizedDeviceId, request.SealedRetry, ct))
                        {
                            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceMismatch);
                        }

                        var deviceTaken = await OfficialExamDeviceBindingPolicy.HasConflictingBindingAsync(
                            _context, ticket, normalizedDeviceId, ct);
                        if (deviceTaken)
                        {
                            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceInUseOtherTicket);
                        }

                        if (!ticket.SessionSetId.HasValue)
                        {
                            var resolvedSet = await AssignExamTicketCommandHandler.TryResolveHandedOverSessionSetAsync(
                                _context,
                                ticket.Shift,
                                ct);
                            if (resolvedSet is not null)
                            {
                                ticket.SessionSetId = resolvedSet.Id;
                                resolvedExamSetId = resolvedSet.ExamSetId;
                                resolvedExamSetCode = resolvedSet.ExamSet?.SetCode;
                            }
                        }

                        if (hasNormalizedRemoteIp)
                        {
                            ticket.IpAddress = normalizedRemoteIp;
                        }

                        rawSessionToken = OfficialExamDeviceGuard.GenerateSessionToken();
                        ticket.DeviceId = normalizedDeviceId;
                        ticket.DeviceLockedAt = nowUtc;
                        ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawSessionToken);

                        _context.AuditLogs.Add(new AuditLog
                        {
                            Id = Guid.NewGuid(),
                            UserId = actor.Id,
                            Action = ticket.DeviceUnlockCount > 0 ? "KIOSK_DEVICE_REBOUND" : "KIOSK_DEVICE_BOUND",
                            EntityName = "student_exam_tickets",
                            EntityId = ticket.Id,
                            NewValues = JsonSerializer.Serialize(new
                            {
                                ticketId = ticket.Id,
                                deviceId = ticket.DeviceId,
                                kioskVersion = request.KioskVersion
                            }),
                            CreatedAt = nowUtc
                        });

                        if (ticket.ExamStartedAt.HasValue && ticket.ResumeState == "ACTIVE")
                        {
                            var canEnterSyncOnly = request.SealedRetry
                                && await CanEnterSyncOnlyAsync(ticket, ct);
                            ticket.ResumeState = canEnterSyncOnly ? "SYNC_ONLY" : "HOLD";
                        }
                        await SaveTicketWithExamCodeAsync(ticket, ct);

                        var reboundSync = ticket.ExamStartedAt.HasValue && ticket.ResumeState is null
                            ? await TicketSectionClockHelper.InitializeOrFastForwardSectionsAsync(
                                _context,
                                ticket,
                                ticket.Shift,
                                nowUtc,
                                ct)
                            : EmptyClockOutcome();
                        shouldExposeMedia = ticket.ResumeState is null or "ACTIVE" && CanExposeMediaForShift(ticket, reboundSync, nowUtc);
                        var rebound = AssignExamTicketCommandHandler.ToResponse(ticket, resolvedExamSetId, resolvedExamSetCode);
                        return Result<ExamTicketResponse>.Success(
                            EnrichClockResponse(ticket, rebound, rawSessionToken, reboundSync, nowUtc));
                    }

                    if (!string.Equals(ticket.Status, ExamTicketStatus.Scheduled, StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.TicketNotScheduled);
                    }

                    if (RequiresCheckInPhoto(ticket)
                        && !HasAcceptedCheckInIdentity(ticket))
                    {
                        return Result<ExamTicketResponse>.Failure(CheckInPhotoRequiredError);
                    }

                    if (!string.IsNullOrWhiteSpace(ticket.DeviceId)
                        && !string.Equals(ticket.DeviceId, normalizedDeviceId, StringComparison.Ordinal))
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceMismatch);
                    }

                    if (string.IsNullOrWhiteSpace(ticket.DeviceId)
                        && await OfficialExamDeviceBindingPolicy.IsRevokedPreviousDevicePendingRebindAsync(
                            _context, ticket, normalizedDeviceId, request.SealedRetry, ct))
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceMismatch);
                    }

                    var deviceInUse = await OfficialExamDeviceBindingPolicy.HasConflictingBindingAsync(
                        _context, ticket, normalizedDeviceId, ct);
                    if (deviceInUse)
                    {
                        return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceInUseOtherTicket);
                    }

                    rawSessionToken = OfficialExamDeviceGuard.GenerateSessionToken();
                    ticket.DeviceId = normalizedDeviceId;
                    ticket.DeviceLockedAt = nowUtc;
                    ticket.DeviceSessionTokenHash = OfficialExamDeviceGuard.HashSessionToken(rawSessionToken);

                    _context.AuditLogs.Add(new AuditLog
                    {
                        Id = Guid.NewGuid(),
                        UserId = actor.Id,
                        Action = ticket.DeviceUnlockCount > 0 ? "KIOSK_DEVICE_REBOUND" : "KIOSK_DEVICE_BOUND",
                        EntityName = "student_exam_tickets",
                        EntityId = ticket.Id,
                        NewValues = JsonSerializer.Serialize(new
                        {
                            ticketId = ticket.Id,
                            deviceId = ticket.DeviceId,
                            kioskVersion = request.KioskVersion
                        }),
                        CreatedAt = nowUtc
                    });

                    if (!ticket.SessionSetId.HasValue)
                    {
                        var resolvedSet = await AssignExamTicketCommandHandler.TryResolveHandedOverSessionSetAsync(
                            _context,
                            ticket.Shift,
                            ct);
                        if (resolvedSet is not null)
                        {
                            ticket.SessionSetId = resolvedSet.Id;
                            resolvedExamSetId = resolvedSet.ExamSetId;
                            resolvedExamSetCode = resolvedSet.ExamSet?.SetCode;
                        }
                    }

                    if (hasNormalizedRemoteIp)
                    {
                        ticket.IpAddress = normalizedRemoteIp;
                    }

                    await SaveTicketWithExamCodeAsync(ticket, ct);

                    // Pre-check chỉ gắn thiết bị và cấp phiên Kiosk. Vé vẫn SCHEDULED cho tới khi
                    // Giám thị xác nhận điểm danh; đồng hồ chỉ khởi chạy khi sinh viên bấm Bắt đầu.
                    var initialSync = EmptyClockOutcome();
                    shouldExposeMedia = ticket.ResumeState is null or "ACTIVE" && CanExposeMediaForShift(ticket, initialSync, nowUtc);

                    var response = AssignExamTicketCommandHandler.ToResponse(ticket, resolvedExamSetId, resolvedExamSetCode);
                    return Result<ExamTicketResponse>.Success(
                        EnrichClockResponse(ticket, response, rawSessionToken, initialSync, nowUtc));
                },
                token);
        }
        catch (DbUpdateException ex) when (IsShiftDeviceUniqueViolation(ex))
        {
            return Result<ExamTicketResponse>.Failure(OfficialExamErrors.DeviceInUseOtherTicket);
        }
        catch (DbUpdateException ex) when (IsShiftExamSetUniqueViolation(ex))
        {
            return Result<ExamTicketResponse>.Failure($"CONFLICT: {OfficialExamErrors.NoAvailableExamSet}");
        }

        // Cấp Presigned GET URL (TTL 5p) NGOÀI transaction khóa DB để không giữ khóa khi ký media pre-cache.
        if (outcome.IsSuccess && shouldExposeMedia && outcome.Value.ExamSetId.HasValue)
        {
            var mediaBundle = await TicketMediaPreCacheHelper.BuildForExamSetAsync(
                _context,
                _storageService,
                outcome.Value.ExamSetId.Value,
                cancellationToken);
            return Result<ExamTicketResponse>.Success(outcome.Value with
            {
                MediaPreCache = mediaBundle.MediaPreCache
            });
        }

        return outcome;
    }

    private bool IsMissingRequiredCheckInPhotoBeforeStart(StudentExamTicket ticket) =>
        RequiresCheckInPhoto(ticket)
        && !ticket.ExamStartedAt.HasValue
        && !HasAcceptedCheckInIdentity(ticket);

    private bool RequiresCheckInPhoto(StudentExamTicket ticket) =>
        !string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.Disabled, StringComparison.Ordinal)
        || (_kioskSecurityOptions.RequireCheckInPhoto && string.IsNullOrWhiteSpace(ticket.Shift.CheckInPhotoPolicy));

    private static bool HasAcceptedCheckInIdentity(StudentExamTicket ticket) =>
        !string.IsNullOrWhiteSpace(ticket.CheckInPhotoObjectKey)
        || (string.Equals(ticket.Shift.CheckInPhotoPolicy, CheckInPhotoPolicy.RequiredWithProctorFallback, StringComparison.Ordinal)
            && string.Equals(ticket.DirectCheckInVerificationStatus, DirectCheckInVerificationStatus.Confirmed, StringComparison.Ordinal));

    private static bool CanExposeMediaForShift(StudentExamTicket ticket, TicketSectionClockOutcome sync, DateTime nowUtc) =>
        ticket.ExamStartedAt.HasValue
        && ticket.Shift.IsExamPublished
        && string.Equals(ticket.Shift.Status, ExamShiftWindow.InProgress, StringComparison.OrdinalIgnoreCase)
        && (ticket.Shift.StartTime == default || nowUtc >= TicketSectionClockHelper.AsUtc(ticket.Shift.StartTime))
        && (ticket.Shift.EndTime == default || nowUtc < TicketSectionClockHelper.AsUtc(ticket.Shift.EndTime))
        && !ticket.IsLocked
        && !sync.AutoSubmittedOnTimeout
        && string.Equals(ticket.Status, ExamTicketStatus.InProgress, StringComparison.Ordinal);

    private async Task SaveTicketWithExamCodeAsync(StudentExamTicket ticket, CancellationToken cancellationToken)
    {
        if (!ticket.SessionSetId.HasValue || ticket.ExamCode is not null)
        {
            await _context.SaveChangesAsync(cancellationToken);
            return;
        }

        var components = await _context.OfficialExamSessions.AsNoTracking()
            .Where(session => session.Id == ticket.Shift.SessionId)
            .Select(session => new
            {
                CourseCode = session.Course.Code,
                SemesterCode = session.Semester != null
                    ? session.Semester.Code
                    : (session.Course.Semester != null ? session.Course.Semester.Code : null),
                session.ExamAttemptType
            })
            .SingleOrDefaultAsync(cancellationToken);
        // Check-in của sinh viên không được thất bại chỉ vì thiếu dữ liệu để dựng mã đề; vé giữ ExamCode = null.
        if (components is null
            || !ExamTicketCodeAllocator.TryBuildPrefix(
                components.CourseCode, components.SemesterCode, ticket.Shift.ShiftName, components.ExamAttemptType, out var prefix))
        {
            await _context.SaveChangesAsync(cancellationToken);
            return;
        }

        var allocations = new[] { (Ticket: ticket, Prefix: prefix) };
        await ExamTicketCodeAllocator.AllocateCodesAsync(_context, allocations, cancellationToken);
        await ExamTicketCodeAllocator.SaveWithCollisionRetryAsync(_context, allocations, cancellationToken);
    }

    private ExamTicketResponse EnrichClockResponse(
        StudentExamTicket ticket,
        ExamTicketResponse baseResponse,
        string rawSessionToken,
        TicketSectionClockOutcome sync,
        DateTime nowUtc)
    {
        var slotStates = sync.SlotStates ?? [];
        var activeSlot = TicketSlotClockHelper.GetActiveTimedSlot(slotStates);
        var activeSlotRemaining = TicketSectionClockHelper.ComputeRemainingSeconds(activeSlot?.DeadlineUtc, nowUtc);

        return baseResponse with
        {
            ActiveSessionToken = rawSessionToken,
            ActiveSectionId = sync.ActiveSectionId,
            SectionStates = TicketSectionClockHelper.ToDtos(sync.States, nowUtc),
            AutoSubmittedOnTimeout = sync.AutoSubmittedOnTimeout,
            ActiveSlotId = activeSlot?.SlotId,
            ActiveSlotDeadlineUtc = activeSlot?.DeadlineUtc,
            ActiveSlotRemainingSeconds = activeSlotRemaining,
            SlotStates = TicketSlotClockHelper.ToDtos(slotStates, sync.States, nowUtc),
            MediaPreCache = [],
            RequireCheckInPhoto = RequiresCheckInPhoto(ticket),
            CheckInPhotoPolicy = ticket.Shift.CheckInPhotoPolicy,
            DirectCheckInVerificationStatus = ticket.DirectCheckInVerificationStatus,
            DirectCheckInVerificationRequestedAtUtc = ticket.DirectCheckInVerificationRequestedAt,
            DirectCheckInVerificationConfirmedAtUtc = ticket.DirectCheckInVerificationConfirmedAt
        };
    }

    private async Task<bool> CanEnterSyncOnlyAsync(StudentExamTicket ticket, CancellationToken ct)
    {
        if (ticket.PendingAnswerCount != 0)
        {
            return false;
        }

        var sectionStatuses = await _context.TicketSectionStates
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id)
            .Select(s => s.Status)
            .ToListAsync(ct);

        if (sectionStatuses.Count > 0)
        {
            return sectionStatuses.All(status => status == TicketSectionStatus.Completed);
        }

        if (ticket.AudioVerifiedAt.HasValue)
        {
            return true;
        }

        if (ticket.SessionSet is null)
        {
            return false;
        }

        var examSetQuestionIds = await _context.ExamSetQuestions
            .AsNoTracking()
            .Where(q => q.ExamSetId == ticket.SessionSet.ExamSetId)
            .Select(q => q.ExamQuestionId)
            .ToListAsync(ct);

        if (examSetQuestionIds.Count == 0)
        {
            return false;
        }

        var submissions = await _context.ExamQuestionSubmissions
            .AsNoTracking()
            .Where(s => s.TicketId == ticket.Id && !s.IsFollowUp && s.FollowUpIndex == 0)
            .Select(s => new { s.ExamQuestionId, s.GradingStatus })
            .ToListAsync(ct);

        var submittedQuestionIds = submissions
            .Where(s => !string.Equals(s.GradingStatus, "draft", StringComparison.OrdinalIgnoreCase))
            .Select(s => s.ExamQuestionId)
            .ToHashSet();

        return examSetQuestionIds.All(submittedQuestionIds.Contains);
    }

    private static TicketSectionClockOutcome EmptyClockOutcome() =>
        new([], null, AutoSubmittedOnTimeout: false, [], null);

    private static bool IsShiftExamSetUniqueViolation(DbUpdateException ex)
    {
        var inner = ex.InnerException;
        if (inner is null) return false;
        var innerType = inner.GetType();
        var sqlState = innerType.GetProperty("SqlState")?.GetValue(inner) as string;
        if (!string.Equals(sqlState, "23505", StringComparison.Ordinal)) return false;
        var constraintName = innerType.GetProperty("ConstraintName")?.GetValue(inner) as string;
        return string.Equals(constraintName, "uq_tickets_shift_session_set", StringComparison.OrdinalIgnoreCase)
            || string.Equals(constraintName, "uq_tickets_shift_exam_set", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsShiftDeviceUniqueViolation(DbUpdateException ex)
    {
        var inner = ex.InnerException;
        if (inner is null) return false;
        var innerType = inner.GetType();
        var sqlState = innerType.GetProperty("SqlState")?.GetValue(inner) as string;
        if (!string.Equals(sqlState, "23505", StringComparison.Ordinal)) return false;
        var constraintName = innerType.GetProperty("ConstraintName")?.GetValue(inner) as string;
        return string.IsNullOrWhiteSpace(constraintName)
            || string.Equals(constraintName, "uq_tickets_shift_device", StringComparison.OrdinalIgnoreCase);
    }
}
