using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSection;
using OralExamination.Application.Features.OfficialExams.Commands.CompleteTicketSlot;
using OralExamination.Application.Features.OfficialExams.Commands.ConsumeSlotAudioPlay;
using OralExamination.Application.Features.OfficialExams.Commands.KioskHeartbeat;
using OralExamination.Application.Features.OfficialExams.Commands.KioskEmergencyExit;
using OralExamination.Application.Features.OfficialExams.Commands.RefreshTicketMediaUrls;
using OralExamination.Application.Features.OfficialExams.Commands.SaveWritingDraft;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Enums;

namespace API.Controllers.v1;

public sealed class KioskHeartbeatRequest
{
    public int? AudioLevelDb { get; set; }
    public bool? IsFullscreen { get; set; }
    public int? DisplayCount { get; set; }
    public string? DeviceId { get; set; }
    public string? KioskVersion { get; set; }
}

public sealed class ConsumeKioskEmergencyExitChallengeRequest
{
    public string? Challenge { get; set; }
}

/// <summary>
/// Endpoint Heartbeat dành riêng cho Desktop/Web Kiosk BYOD của thí sinh (MF-04 / PR-6).
/// Xác thực chặt ràng buộc thiết bị + phiên hoạt động và trả trạng thái khóa/thời gian còn lại từ server.
/// </summary>
[ApiController]
[Route("api/v1/official-exams")]
[Authorize(Roles = "student")]
public sealed class OfficialExamKioskController(ISender sender) : ControllerBase
{
    [HttpPost("tickets/{ticketId:guid}/heartbeat")]
    [ProducesResponseType(typeof(KioskHeartbeatResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Heartbeat(
        Guid ticketId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] KioskHeartbeatRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var deviceId = ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName)
            ?? TrimOrNull(request?.DeviceId);
        var kioskSessionToken = ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName);
        var kioskVersion = ResolveHeader(OfficialExamDeviceGuard.KioskVersionHeaderName)
            ?? TrimOrNull(request?.KioskVersion);

        var result = await sender.Send(
            new KioskHeartbeatCommand(
                actorId.Value,
                ticketId,
                deviceId,
                kioskSessionToken,
                kioskVersion,
                ResolveRemoteIpAddress(),
                request?.AudioLevelDb,
                request?.IsFullscreen,
                request?.DisplayCount),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    /// <summary>
    /// Hoàn thành Phần thi hiện tại trên Kiosk (đồng hồ Section cứng, KHÔNG cộng dồn giây dư sang Phần kế tiếp),
    /// đóng toàn bộ Slot đang mở thuộc Phần đó và tự kích hoạt Slot 1 nếu Phần kế tiếp bật đồng hồ Slot cứng.
    /// Idempotent nếu Phần thi đã kết thúc trước đó.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/sections/{sectionId:guid}/complete")]
    [ProducesResponseType(typeof(CompleteTicketSectionResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> CompleteSection(
        Guid ticketId,
        Guid sectionId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CompleteTicketSectionRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new CompleteTicketSectionCommand(
                actorId.Value,
                ticketId,
                sectionId,
                request?.Reason ?? SectionCompletionReason.ManualNext,
                request?.ConfirmUnanswered ?? false,
                ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
                ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName)),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    /// <summary>
    /// Hoàn thành Slot hiện tại trong Phần thi trên Kiosk (MF-04 v4.1).
    /// Idempotent 100% nếu Slot đã kết thúc; chỉ cộng dồn giây dư nội bộ trong cùng Phần khi AllowSlotCarryOver = true và chặn trần tại Section.DeadlineUtc.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/slots/{slotId:guid}/complete")]
    [ProducesResponseType(typeof(CompleteTicketSlotResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CompleteSlot(
        Guid ticketId,
        Guid slotId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CompleteTicketSlotRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new CompleteTicketSlotCommand(
                actorId.Value,
                ticketId,
                slotId,
                request?.Reason ?? SlotCompletionReason.ManualNext,
                request?.ConfirmUnanswered ?? false,
                ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
                ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName)),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    /// <summary>
    /// Tiêu thụ 1 lượt nghe Audio ngữ liệu nguyên tử cho Slot trên Kiosk (MF-04 v4.1).
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/slots/{slotId:guid}/consume-audio-play")]
    [ProducesResponseType(typeof(ConsumeSlotAudioPlayResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> ConsumeSlotAudioPlay(
        Guid ticketId,
        Guid slotId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] ConsumeSlotAudioPlayRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new ConsumeSlotAudioPlayCommand(
                actorId.Value,
                ticketId,
                slotId,
                request?.ClientAttemptId,
                ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
                ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName)),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    /// <summary>
    /// Lưu nháp bài viết tự động có chống ghi đè ngược (Optimistic Concurrency bằng draftVersion, MF-04 v4.1).
    /// </summary>
    [HttpPut("tickets/{ticketId:guid}/questions/{questionId:guid}/writing-draft")]
    [ProducesResponseType(typeof(SaveWritingDraftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> SaveWritingDraft(
        Guid ticketId,
        Guid questionId,
        [FromBody] SaveWritingDraftRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return KioskProblem("BAD_REQUEST: Nội dung lưu nháp bài viết không được để trống.");
        }

        var result = await sender.Send(
            new SaveWritingDraftCommand(
                actorId.Value,
                ticketId,
                questionId,
                request.QuestionItemId,
                request.WrittenAnswerText ?? string.Empty,
                request.DraftVersion,
                request.TimeSpentSeconds,
                request.ContentHash,
                ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
                ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName)),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    /// <summary>
    /// Làm mới Presigned GET URL (TTL 5 phút) cho toàn bộ Media Audio/TTS của bộ đề thí sinh tại Lobby hoặc khi reconnect.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/media-urls")]
    [ProducesResponseType(typeof(RefreshTicketMediaUrlsResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RefreshTicketMediaUrls(
        Guid ticketId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new RefreshTicketMediaUrlsCommand(
                actorId.Value,
                ticketId,
                ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
                ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName)),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    [HttpPost("tickets/{ticketId:guid}/emergency-exit/consume")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(typeof(ConsumeKioskEmergencyExitChallengeResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> ConsumeEmergencyExitChallenge(
        Guid ticketId,
        [FromBody] ConsumeKioskEmergencyExitChallengeRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();

        var result = await sender.Send(new ConsumeKioskEmergencyExitChallengeCommand(
            actorId.Value,
            ticketId,
            ResolveHeader(OfficialExamDeviceGuard.DeviceIdHeaderName),
            ResolveHeader(OfficialExamDeviceGuard.SessionTokenHeaderName),
            request?.Challenge), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : KioskProblem(result.Error);
    }

    private string? ResolveRemoteIpAddress()
    {
        return HttpContext?.Connection?.RemoteIpAddress?.ToString();
    }

    private string? ResolveHeader(string headerName)
    {
        if (Request?.Headers != null
            && Request.Headers.TryGetValue(headerName, out var headerValue)
            && !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return null;
    }

    private static string? TrimOrNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private Guid? GetActorId()
    {
        var claim = User?.FindFirst("sub")?.Value
            ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return Guid.TryParse(claim, out var actorId) && actorId != Guid.Empty
            ? actorId
            : null;
    }

    private IActionResult KioskProblem(string error)
    {
        var (statusCode, rawDetail) = error switch
        {
            _ when error.StartsWith("UPGRADE_REQUIRED:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status426UpgradeRequired, error["UPGRADE_REQUIRED:".Length..].Trim()),
            _ when error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status403Forbidden, error["FORBIDDEN:".Length..].Trim()),
            OfficialExamErrors.Forbidden or OfficialExamErrors.WrongWorkstation =>
                (StatusCodes.Status403Forbidden, error),
            _ when error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status404NotFound, error["NOT_FOUND:".Length..].Trim()),
            OfficialExamErrors.TicketNotFound
                or OfficialExamErrors.ShiftNotFound
                or OfficialExamErrors.SectionNotFound
                or OfficialExamErrors.SlotNotFound =>
                (StatusCodes.Status404NotFound, error),
            _ when error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status409Conflict, error["CONFLICT:".Length..].Trim()),
            OfficialExamErrors.DeviceMismatch
                or OfficialExamErrors.ActiveSessionConflict
                or OfficialExamErrors.DeviceInUseOtherTicket
                or OfficialExamErrors.SectionLocked
                or OfficialExamErrors.SectionNotStarted
                or OfficialExamErrors.SlotLocked
                or OfficialExamErrors.SlotNotStarted
                or OfficialExamErrors.SlotNotTimedOut
                or OfficialExamErrors.UnansweredQuestionsInSlot
                or OfficialExamErrors.AudioPlayLimitExceeded
                or OfficialExamErrors.StaleDraftVersion
                or OfficialExamErrors.TicketLocked
                or OfficialExamErrors.TicketNotInProgress
                or OfficialExamErrors.ShiftClosed
                or OfficialExamErrors.ShiftNotOpen
                or OfficialExamErrors.SubmissionAlreadyExists
                or OfficialExamErrors.SubmissionQuestionsMismatch
                or OfficialExamErrors.ExamSetNotAssigned =>
                (StatusCodes.Status409Conflict, error),
            _ when error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status422UnprocessableEntity, error["UNPROCESSABLE:".Length..].Trim()),
            OfficialExamErrors.SlotAudioNotConfigured
                or OfficialExamErrors.WritingNotAllowedForSlot
                or OfficialExamErrors.QuestionItemRequired
                or OfficialExamErrors.QuestionItemInvalid =>
                (StatusCodes.Status422UnprocessableEntity, error),
            _ when error.StartsWith("BAD_REQUEST:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status400BadRequest, error["BAD_REQUEST:".Length..].Trim()),
            OfficialExamErrors.DeviceIdInvalid
                or OfficialExamErrors.InvalidDraftVersion =>
                (StatusCodes.Status400BadRequest, error),
            _ => (StatusCodes.Status400BadRequest, error)
        };

        var (machineCode, currentDraftVersion, cleanDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(rawDetail);
        var errorType = OfficialExamProblemHelper.BuildErrorTypeUri(
            machineCode,
            $"https://oralexam.fpt.edu.vn/errors/official-exam-kiosk-{statusCode}");

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status426UpgradeRequired => "Ứng dụng Kiosk cần được cập nhật.",
                StatusCodes.Status403Forbidden => "Không được phép.",
                StatusCodes.Status404NotFound => "Không tìm thấy.",
                StatusCodes.Status409Conflict => "Xung đột trạng thái phiên thi Kiosk.",
                StatusCodes.Status422UnprocessableEntity => "Không thể xử lý yêu cầu nghiệp vụ Kiosk.",
                _ => "Dữ liệu đầu vào không hợp lệ."
            },
            Detail = string.IsNullOrWhiteSpace(cleanDetail) ? error : cleanDetail,
            Type = errorType
        };

        OfficialExamProblemHelper.ApplyExtensions(problem, machineCode, currentDraftVersion);

        if (statusCode == StatusCodes.Status426UpgradeRequired)
            problem.Extensions["errorCode"] = "KIOSK_UPGRADE_REQUIRED";

        return StatusCode(statusCode, problem);
    }
}
