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
using OralExamination.Application.Features.OfficialExams.Commands.CreateAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.CreateQuestionAudioUploadAuthorization;
using OralExamination.Application.Features.OfficialExams.Commands.GenerateOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.RoleplayAudio;
using OralExamination.Application.Features.OfficialExams.Commands.SealOfficialExamAudio;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialExam;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitOfficialQuestionAnswer;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;

namespace API.Controllers.v1;

[ApiController]
[DesktopExam]
[Route("api/v1/official-exams/tickets/{ticketId:guid}")]
[Authorize(Roles = "student")]
public sealed class OfficialExamSubmissionsController(
    ISender sender,
    KioskSecurityOptions? kioskSecurityOptions = null) : ControllerBase
{
    private readonly KioskSecurityOptions _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();

    public sealed record PlaybackRequest(string PlaybackState);

    [HttpPost("submissions/{submissionId:guid}/roleplay-audio")]
    public Task<IActionResult> RoleplayAudio(Guid ticketId, Guid submissionId, CancellationToken ct)
        => ConversationAction(ticketId, submissionId, RoleplayAction.Audio, ct);

    [HttpPost("submissions/{submissionId:guid}/roleplay-playback")]
    public Task<IActionResult> RoleplayPlayback(Guid ticketId, Guid submissionId, [FromBody] PlaybackRequest request, CancellationToken ct)
        => ConversationAction(ticketId, submissionId, request.PlaybackState switch
        {
            "PLAYING" => RoleplayAction.Playing,
            "COMPLETED" => RoleplayAction.Completed,
            _ => RoleplayAction.Invalid
        }, ct);

    [HttpPost("questions/{questionId:guid}/finish-roleplay")]
    public Task<IActionResult> FinishRoleplay(Guid ticketId, Guid questionId, CancellationToken ct)
        => ConversationAction(ticketId, questionId, RoleplayAction.Finish, ct);

    private async Task<IActionResult> ConversationAction(Guid ticketId, Guid targetId, RoleplayAction action, CancellationToken ct)
    {
        if (GetActorId() is not Guid actor) return Unauthorized();
        if (CheckMinimumKioskVersion() is IActionResult error) return error;
        if (action == RoleplayAction.Invalid) return BadRequest();
        var result = await sender.Send(new RoleplayActionCommand(actor, ticketId, targetId, action,
            ResolveDeviceId(), ResolveKioskSessionToken()), ct);
        if (!result.IsSuccess) return OfficialExamProblem(result.Error);
        if (action == RoleplayAction.Audio) Response.Headers.CacheControl = "no-store";
        return Ok(result.Value);
    }

    [HttpPost("audio-upload-authorizations")]
    public async Task<IActionResult> CreateAudioUploadAuthorization(
        Guid ticketId,
        CancellationToken cancellationToken = default,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CreateAudioUploadAuthorizationRequest? request = null)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        var result = await sender.Send(new CreateAudioUploadAuthorizationCommand(
            actorId.Value,
            ticketId,
            ResolveRemoteIpAddress(),
            DateTime.UtcNow,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            request?.ExpectedSha256Base64), cancellationToken);

        if (!result.IsSuccess)
        {
            return OfficialExamProblem(result.Error);
        }

        return Created(
            $"/api/v1/official-exams/tickets/{ticketId}/audio",
            result.Value);
    }

    [HttpPut("audio")]
    public async Task<IActionResult> SealAudio(
        Guid ticketId,
        [FromBody] SealOfficialExamAudioRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        var result = await sender.Send(new SealOfficialExamAudioCommand(
            actorId.Value,
            ticketId,
            ResolveRemoteIpAddress(),
            request.ObjectKey,
            request.Sha256,
            ResolveDeviceId(),
            ResolveKioskSessionToken()), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPost("questions/{questionId:guid}/audio-upload-authorizations")]
    [ProducesResponseType(typeof(OfficialExamAudioUploadAuthorizationResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CreateQuestionAudioUploadAuthorization(
        Guid ticketId,
        Guid questionId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CreateQuestionAudioUploadAuthorizationRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        var effectiveRequest = request ?? new CreateQuestionAudioUploadAuthorizationRequest();
        var result = await sender.Send(new CreateQuestionAudioUploadAuthorizationCommand(
            actorId.Value,
            ticketId,
            questionId,
            effectiveRequest.FollowUpIndex,
            effectiveRequest.ExpectedSha256Base64,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            DateTime.UtcNow,
            effectiveRequest.QuestionItemId,
            effectiveRequest.ExpectedRecordingCount, effectiveRequest.Seal), cancellationToken);

        if (!result.IsSuccess)
        {
            return OfficialExamProblem(result.Error);
        }

        return Created(
            $"/api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/answers",
            result.Value);
    }

    [HttpPut("questions/{questionId:guid}/answers")]
    [ProducesResponseType(typeof(SubmitOfficialQuestionAnswerResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> SubmitQuestionAnswer(
        Guid ticketId,
        Guid questionId,
        [FromBody] SubmitOfficialQuestionAnswerRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        if (request is null)
        {
            return OfficialExamProblem("BAD_REQUEST: Nội dung câu trả lời từng lượt không được để trống.");
        }

        var result = await sender.Send(new SubmitOfficialQuestionAnswerCommand(
            actorId.Value,
            ticketId,
            questionId,
            request.FollowUpIndex,
            request.ParentSubmissionId,
            request.AudioObjectKey,
            request.AudioHashSha256,
            request.InitialVoiceTranscript,
            request.TranscriptWhisper,
            request.TimestampsWhisper,
            request.TimeSpentSeconds,
            request.IsManuallyEdited,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            request.QuestionItemId,
            request.WrittenAnswerText,
            request.DraftVersion,
            request.RecordingLeaseToken,
            request.EnableTakeSelection, request.LocalRecordingCount, request.ConfirmedTakeNumber,
            request.LocalTakeTimesUtc, request.Seal), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPost("recording-selection")]
    public async Task<IActionResult> SelectRecording(
        Guid ticketId, [FromBody] RecordingSelectionRequest request, CancellationToken cancellationToken)
    {
        var actor = GetActorId();
        if (actor is null) return Unauthorized();
        if (CheckMinimumKioskVersion() is IActionResult error) return error;

        var result = await sender.Send(new SelectRecordingCommand(actor.Value, ticketId,
            ResolveDeviceId(), ResolveKioskSessionToken(), request), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPost("submissions/{submissionId:guid}/next-followup")]
    [ProducesResponseType(typeof(OfficialExamNextFollowUpResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> RequestNextFollowUp(
        Guid ticketId,
        Guid submissionId,
        [FromQuery] int retryAttempt = 0,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        var result = await sender.Send(new GenerateOfficialExamFollowUpCommand(
            actorId.Value,
            ticketId,
            submissionId,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            retryAttempt), cancellationToken);

        if (result.IsSuccess
            && string.Equals(result.Value.Outcome, OfficialExamFollowUpOutcome.SystemError, StringComparison.Ordinal)
            && HttpContext is not null)
        {
            HttpContext.Items[OralExamination.API.Middlewares.ExamServiceFaultMiddleware.SuppressRecoveryItemKey] = true;
        }

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPut("submission")]
    [HttpPost("submit")]
    public async Task<IActionResult> Submit(
        Guid ticketId,
        [FromBody] SubmitOfficialExamRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (CheckMinimumKioskVersion() is IActionResult versionError)
        {
            return versionError;
        }

        if (request is null)
        {
            return OfficialExamProblem("BAD_REQUEST: Nội dung nộp bài thi không được để trống.");
        }

        var result = await sender.Send(new SubmitOfficialExamCommand(
            actorId.Value,
            ticketId,
            ResolveRemoteIpAddress(),
            request.Answers,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            request.FinalizePerTurn), cancellationToken);

        if (!result.IsSuccess)
        {
            return OfficialExamProblem(result.Error);
        }

        return AcceptedAtAction(nameof(GetSubmissionStatus), new { ticketId }, result.Value);
    }

    [HttpGet("submission")]
    [HttpGet("submission-status")]
    public async Task<IActionResult> GetSubmissionStatus(Guid ticketId, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new GetOfficialExamSubmissionStatusQuery(actorId.Value, ticketId),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    private IActionResult? CheckMinimumKioskVersion()
    {
        if (!_kioskSecurityOptions.EnforceMinimumVersion)
        {
            return null;
        }

        var version = ResolveKioskVersion();
        if (!KioskVersionPolicy.IsSupported(version, _kioskSecurityOptions.MinimumSupportedVersion))
        {
            return OfficialExamProblem(KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion));
        }

        return null;
    }

    private string? ResolveKioskVersion()
    {
        if (Request?.Headers != null &&
            Request.Headers.TryGetValue(OfficialExamDeviceGuard.KioskVersionHeaderName, out var headerValue) &&
            !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return null;
    }

    private string? ResolveRemoteIpAddress()
    {
        // Chỉ đọc RemoteIpAddress đã được chuẩn hóa bởi ForwardedHeadersMiddleware từ KnownProxies/KnownNetworks.
        return HttpContext?.Connection?.RemoteIpAddress?.ToString();
    }

    private string? ResolveDeviceId()
    {
        if (Request?.Headers != null &&
            Request.Headers.TryGetValue("X-Device-Id", out var headerValue) &&
            !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return null;
    }

    private string? ResolveKioskSessionToken()
    {
        if (Request?.Headers != null &&
            Request.Headers.TryGetValue("X-Kiosk-Session-Token", out var headerValue) &&
            !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return null;
    }

    private Guid? GetActorId()
    {
        var claim = User.FindFirst("sub")?.Value
            ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return Guid.TryParse(claim, out var actorId) && actorId != Guid.Empty ? actorId : null;
    }

    private IActionResult OfficialExamProblem(string error)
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
                or OfficialExamErrors.AudioObjectNotFound
                or OfficialExamErrors.SlotNotFound
                or OfficialExamErrors.SectionNotFound
                or OfficialExamErrors.StudentNotFound =>
                (StatusCodes.Status404NotFound, error),
            _ when error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status409Conflict, error["CONFLICT:".Length..].Trim()),
            OfficialExamErrors.TicketNotInProgress
                or OfficialExamErrors.TicketLocked
                or OfficialExamErrors.AudioAlreadySealed
                or OfficialExamErrors.AudioObjectInvalid
                or OfficialExamErrors.AudioHashMismatch
                or OfficialExamErrors.AudioObjectKeyMismatch
                or OfficialExamErrors.AudioNotSealed
                or OfficialExamErrors.SubmissionAlreadyExists
                or OfficialExamErrors.SubmissionQuestionsMismatch
                or OfficialExamErrors.DeviceMismatch
                or OfficialExamErrors.ActiveSessionConflict
                or OfficialExamErrors.DeviceInUseOtherTicket
                or OfficialExamErrors.FollowUpNotEnabled
                or OfficialExamErrors.FollowUpParentPromptMissing
                or OfficialExamErrors.SectionLocked
                or OfficialExamErrors.SlotLocked
                or OfficialExamErrors.StaleDraftVersion
                or OfficialExamErrors.ShiftNotOpen
                or OfficialExamErrors.ShiftClosed
                or OfficialExamErrors.ExamSetNotAssigned =>
                (StatusCodes.Status409Conflict, error),
            _ when error.StartsWith("BAD_REQUEST:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status400BadRequest, error["BAD_REQUEST:".Length..].Trim()),
            OfficialExamErrors.DeviceIdInvalid
                or OfficialExamErrors.InvalidDraftVersion =>
                (StatusCodes.Status400BadRequest, error),
            _ when error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status422UnprocessableEntity, error["UNPROCESSABLE:".Length..].Trim()),
            OfficialExamErrors.QuestionItemRequired
                or OfficialExamErrors.QuestionItemInvalid
                or OfficialExamErrors.WritingNotAllowedForSlot =>
                (StatusCodes.Status422UnprocessableEntity, error),
            _ => (StatusCodes.Status422UnprocessableEntity, error)
        };

        var (machineCode, currentDraftVersion, cleanDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(rawDetail);
        var errorType = OfficialExamProblemHelper.BuildErrorTypeUri(
            machineCode,
            $"https://oralexam.fpt.edu.vn/errors/official-exam-{statusCode}");

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status426UpgradeRequired => "Ứng dụng Kiosk cần được cập nhật.",
                StatusCodes.Status400BadRequest => "Dữ liệu đầu vào không hợp lệ.",
                StatusCodes.Status403Forbidden => "Không được phép.",
                StatusCodes.Status404NotFound => "Không tìm thấy.",
                StatusCodes.Status409Conflict => "Xung đột trạng thái tài nguyên.",
                _ => "Dữ liệu không thể xử lý."
            },
            Detail = string.IsNullOrWhiteSpace(cleanDetail) ? error : cleanDetail,
            Type = errorType
        };

        OfficialExamProblemHelper.ApplyExtensions(problem, machineCode, currentDraftVersion);

        if (statusCode == StatusCodes.Status426UpgradeRequired)
        {
            problem.Extensions["errorCode"] = "KIOSK_UPGRADE_REQUIRED";
            if (KioskVersionPolicy.TryExtractMinimumSupportedVersion(error, out var minimumSupportedVersion))
            {
                problem.Extensions["minimumSupportedVersion"] = minimumSupportedVersion;
            }
        }

        return StatusCode(statusCode, problem);
    }
}
