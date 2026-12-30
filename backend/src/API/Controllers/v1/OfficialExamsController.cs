using System;
using System.Collections.Generic;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using OralExamination.Application.Common.Interfaces;
using API.Common;
using OralExamination.Application.Features.OfficialExams.Commands.UnlockExamTicketDevice;
using OralExamination.Application.Features.OfficialExams.Commands.ResolveTicketReconciliation;
using OralExamination.Application.Features.OfficialExams.Commands.KioskEmergencyExit;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamShiftStatus;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.DistributeShiftTickets;
using OralExamination.Application.Features.OfficialExams.Commands.DirectCheckInVerification;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Commands.AssignExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.ConfigureOfficialExamFollowUp;
using OralExamination.Application.Features.OfficialExams.Commands.CreateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.DeleteOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.FinalizeShiftGrading;
using OralExamination.Application.Features.OfficialExams.Commands.LockExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.MarkAbsentTickets;
using OralExamination.Application.Features.OfficialExams.Commands.ReassignExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Commands.UnsuspendExamTicket;
using OralExamination.Application.Features.OfficialExams.Commands.UpdateOfficialExamSession;
using OralExamination.Application.Features.OfficialExams.Commands.OpenExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;
using OralExamination.Application.Features.OfficialExams.Commands.PublishGrades;
using OralExamination.Application.Features.OfficialExams.Commands.PublishSessionGrades;
using OralExamination.Application.Features.OfficialExams.Commands.PublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.UnpublishExamShift;
using OralExamination.Application.Features.OfficialExams.Commands.LogAntiCheatEvent;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.SubmitExamSetForReview;
using OralExamination.Application.Features.OfficialExams.Commands.ApproveExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.HandOverExamSet;
using OralExamination.Application.Features.OfficialExams.Commands.ImportExamRoster;
using OralExamination.Application.Features.OfficialExams.Commands.ImportSessionCandidates;
using OralExamination.Application.Features.OfficialExams.Commands.BatchCreateOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Commands.BatchOpenExamShifts;
using OralExamination.Application.Features.OfficialExams.Commands.ReorganizeSessionShifts;
using OralExamination.Application.Features.OfficialExams.Commands.AutoAllocateSessionStudents;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.OfficialExams.Commands.StartExamTicket;
using OralExamination.Application.Features.OfficialExams.Queries.ExportSessionExcel;
using OralExamination.Application.Features.OfficialExams.Queries.ExportShiftExcel;
using OralExamination.Application.Features.OfficialExams.Queries.ExportShiftPdf;
using OralExamination.Application.Features.OfficialExams.Queries.GetRetakeCandidatesFromFe;
using OralExamination.Application.Features.OfficialExams.Queries.GetAntiCheatLogs;
using OralExamination.Application.Features.OfficialExams.Queries.GetAuditEvidence;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamAudioPlaybackUrl;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSetById;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamSets;
using OralExamination.Application.Features.OfficialExams.Queries.GetExamShifts;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamEnrollmentEstimate;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSessions;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamBusySchedules;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamShiftStaff;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamTicketState;
using OralExamination.Application.Features.OfficialExams.Queries.GetSemesterEligibleExamCourses;
using OralExamination.Application.Features.OfficialExams.Queries.GetSessionCandidates;
using OralExamination.Application.Features.OfficialExams.KioskEnvironmentPolicy;
using OralExamination.Application.Features.OfficialExams.Queries.GetShiftOverview;
using OralExamination.Application.Features.OfficialExams.Queries.GetTicketCheckInPhotoUrl;
using OralExamination.Domain.Enums;

namespace API.Controllers.v1;

public sealed class IssueKioskEmergencyExitChallengeRequest
{
    public string? Reason { get; set; }
}

public sealed class UpdateKioskEnvironmentPolicyRequest
{
    public bool AllowMultipleDisplays { get; set; }
    public bool? EnableFocusMonitoring { get; set; }
}

/// <summary>
/// Controller xử lý phân hệ Thi Thật Phòng Lab, Hậu kiểm & Công bố điểm (MF-04).
/// Chuẩn RESTful RFC 7807 Problem Details.
/// </summary>
[ApiController]
[Route("api/v1/[controller]")]
[Route("api/v1/official-exams")]
[Authorize]
public class OfficialExamsController : ControllerBase
{
    private readonly ISender _sender;
    private readonly IExamRosterFileParser? _rosterParser;
    private readonly ICandidateRosterFileParser? _candidateRosterParser;
    private readonly KioskSecurityOptions _kioskSecurityOptions;

    public OfficialExamsController(
        ISender sender,
        IExamRosterFileParser? rosterParser = null,
        ICandidateRosterFileParser? candidateRosterParser = null,
        KioskSecurityOptions? kioskSecurityOptions = null)
    {
        _sender = sender;
        _rosterParser = rosterParser;
        _candidateRosterParser = candidateRosterParser;
        _kioskSecurityOptions = kioskSecurityOptions ?? new KioskSecurityOptions();
    }

    private Guid GetCurrentUserId() => GetActorId() ?? Guid.Empty;
    private Guid GetAuthenticatedUserId() => GetCurrentUserId();

    [HttpGet("shifts/{shiftId:guid}/kiosk-environment-policy")]
    [Authorize(Roles = "student,proctor,lecturer,examination_officer")]
    [ProducesResponseType(typeof(KioskEnvironmentPolicyResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetKioskEnvironmentPolicy(
        Guid shiftId,
        CancellationToken cancellationToken = default)
    {
        var result = await _sender.Send(new GetKioskEnvironmentPolicyQuery(shiftId), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPut("shifts/{shiftId:guid}/kiosk-environment-policy")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(KioskEnvironmentPolicyResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateKioskEnvironmentPolicy(
        Guid shiftId,
        [FromBody] UpdateKioskEnvironmentPolicyRequest request,
        CancellationToken cancellationToken = default)
    {
        var result = await _sender.Send(
            new UpdateKioskEnvironmentPolicyCommand(
                GetCurrentUserId(),
                shiftId,
                request.AllowMultipleDisplays,
                ResolveRemoteIpAddress(), request.EnableFocusMonitoring),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : ShiftMutationProblem.Create(result.Error);
    }

    /// <summary>
    /// Lấy danh sách kỳ thi thật (OfficialExamSession). Hỗ trợ lọc theo môn học, học kỳ, đợt FE/RE và trạng thái.
    /// </summary>
    [HttpGet("sessions")]
    [HttpGet("seasons")]
    [Authorize(Roles = "lecturer,department_head,examination_officer,proctor")]
    public async Task<IActionResult> GetSessions(
        [FromQuery] Guid? courseId = null,
        [FromQuery] string? status = null,
        [FromQuery] Guid? semesterId = null,
        [FromQuery] string? examAttemptType = null,
        [FromQuery] Guid? academicProgramId = null,
        CancellationToken cancellationToken = default)
    {
        var result = await _sender.Send(
            new GetOfficialExamSessionsQuery(
                courseId,
                status,
                semesterId,
                examAttemptType,
                GetActorId() ?? Guid.Empty,
                GetActorRole(),
                academicProgramId),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy danh sách ca thi phòng Lab (RealExamSessionShift). Hỗ trợ lọc theo sessionId, proctorUserId, examinerUserId, status.
    /// </summary>
    [HttpGet("shifts")]
    [HttpGet("seasons/{sessionId:guid}/shifts")]
    [Authorize(Roles = "lecturer,department_head,examination_officer,proctor")]
    public async Task<IActionResult> GetShifts(
        [FromRoute] Guid? sessionId = null,
        [FromQuery(Name = "sessionId")] Guid? querySessionId = null,
        [FromQuery] Guid? proctorUserId = null,
        [FromQuery] Guid? examinerUserId = null,
        [FromQuery] string? status = null,
        [FromQuery] Guid? semesterId = null,
        [FromQuery] Guid? academicProgramId = null,
        CancellationToken cancellationToken = default)
    {
        var resolvedSessionId = sessionId ?? querySessionId;
        var result = await _sender.Send(
            new GetExamShiftsQuery(
                resolvedSessionId,
                proctorUserId,
                status,
                examinerUserId,
                GetActorId() ?? Guid.Empty,
                GetActorRole(),
                semesterId,
                academicProgramId),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Giảng viên truy xuất toàn bộ bằng chứng hậu kiểm (Evidence Panel) của một ca thi phòng Lab (MF-04).
    /// Bao gồm Audio URL trên Cloudflare R2, mã băm SHA-256, bản bóc băng Whisper,
    /// điểm AI, độ tin cậy, cờ phân loại nghi ngờ (AI Doubt Guard) và chuỗi suy luận CoT.
    /// </summary>
    [HttpGet("shifts/{shiftId:guid}/audit-evidence")]
    [HttpGet("shifts/{shiftId:guid}/audit-submissions")]
    [HttpGet("/api/v1/audit/shifts/{shiftId:guid}/submissions")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public async Task<IActionResult> GetAuditEvidence(Guid shiftId, CancellationToken cancellationToken = default)
    {
        var query = new GetAuditEvidenceQuery(shiftId, GetCurrentUserId());
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
                || result.Error == OfficialExamErrors.Forbidden)
            {
                var forbiddenProblem = new ProblemDetails
                {
                    Type = "https://oralexam.fpt.edu.vn/errors/official-exam-workflow-403",
                    Title = "Thao tác bị từ chối.",
                    Status = StatusCodes.Status403Forbidden,
                    Detail = cleanDetail
                };
                if (extractedCode is not null)
                {
                    forbiddenProblem.Extensions["errorCode"] = extractedCode;
                }
                return StatusCode(StatusCodes.Status403Forbidden, forbiddenProblem);
            }

            var notFoundProblem = new ProblemDetails
            {
                Type = "https://oralexam.fpt.edu.vn/errors/shift-not-found",
                Title = "Không tìm thấy ca thi.",
                Status = StatusCodes.Status404NotFound,
                Detail = cleanDetail
            };
            if (extractedCode is not null)
            {
                notFoundProblem.Extensions["errorCode"] = extractedCode;
            }
            return NotFound(notFoundProblem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Alias truy xuất bằng chứng hậu kiểm theo query parameter shiftId.
    /// </summary>
    [HttpGet("/api/v1/audit/submissions")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public Task<IActionResult> GetAuditEvidenceByQuery([FromQuery] Guid shiftId, CancellationToken cancellationToken = default)
    {
        return GetAuditEvidence(shiftId, cancellationToken);
    }

    /// <summary>
    /// Giảng viên hậu kiểm và ghi đè điểm bài thi thật Kiosk trên Evidence Panel (MF-04 / BE-4.4b).
    /// Bắt buộc nhập lý do chỉnh sửa (override_reason >= 10 ký tự) và chỉ cho phép trước khi công bố điểm (is_locked == false).
    /// </summary>
    [HttpPut("tickets/{ticketId:guid}/override-score")]
    [HttpPost("tickets/{ticketId:guid}/override-score")]
    [HttpPut("/api/v1/audit/override")]
    [HttpPost("/api/v1/audit/submissions/{ticketId:guid}/override-score")]
    [Authorize(Roles = "lecturer,department_head")]
    public async Task<IActionResult> OverrideScore(
        [FromRoute] Guid? ticketId,
        [FromBody] OverrideExamScoreRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var resolvedTicketId = ticketId ?? request.TicketId ?? Guid.Empty;
        if (resolvedTicketId == Guid.Empty)
        {
            return BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = "Mã vé thi (TicketId) không được để trống.",
                Type = "https://oralexam.fpt.edu.vn/errors/invalid-ticket-id"
            });
        }

        var result = request.IsAuditConfirmation
            ? await _sender.Send(
                new ConfirmTicketAuditCommand(
                    actorId,
                    resolvedTicketId,
                    request.AuditedScore,
                    request.OverrideReason,
                    request.SubmissionId,
                    request.CriterionDetails ?? request.CriteriaScores,
                    request.AcceptedPronunciationIds),
                cancellationToken)
            : await _sender.Send(
                new OverrideExamScoreCommand(
                    actorId,
                    resolvedTicketId,
                    request.AuditedScore ?? 0m,
                    request.OverrideReason ?? string.Empty,
                    request.CriterionDetails ?? request.CriteriaScores,
                    request.SubmissionId,
                    IsAuditConfirmation: false,
                    AcceptedPronunciationIds: request.AcceptedPronunciationIds),
                cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : MapAuditScoreProblem(result.Error);
    }

    /// <summary>
    /// Giám khảo hoặc Trưởng bộ môn lưu xác nhận kết quả hậu kiểm vé thi (chuyển sang AUDITED, giữ IsLocked = false để vẫn chỉnh sửa lại được trước khi khóa sổ toàn ca — KT-14).
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/confirm-audit")]
    [HttpPost("/api/v1/audit/tickets/{ticketId:guid}/confirm")]
    [Authorize(Roles = "lecturer,department_head")]
    [ProducesResponseType(typeof(OverrideExamScoreResponseDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> ConfirmTicketAudit(
        [FromRoute] Guid? ticketId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] ConfirmTicketAuditRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetCurrentUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var resolvedTicketId = ticketId ?? request?.TicketId ?? Guid.Empty;
        if (resolvedTicketId == Guid.Empty)
        {
            return BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = "Mã vé thi (TicketId) không được để trống.",
                Type = "https://oralexam.fpt.edu.vn/errors/invalid-ticket-id"
            });
        }

        var command = new ConfirmTicketAuditCommand(
            actorId,
            resolvedTicketId,
            request?.AuditedScore,
            request?.OverrideReason,
            request?.SubmissionId,
            request?.CriterionDetails ?? request?.CriteriaScores,
            request?.AcceptedPronunciationIds);

        var result = await _sender.Send(command, cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : MapAuditScoreProblem(result.Error);
    }

    private IActionResult MapAuditScoreProblem(string error)
    {
        var statusCode = error switch
        {
            var err when err.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status403Forbidden,
            var err when err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status403Forbidden,
            var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status404NotFound,
            var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status409Conflict,
            var err when err.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status422UnprocessableEntity,
            _ => StatusCodes.Status400BadRequest
        };

        var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(error);
        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status403Forbidden => "Thao tác bị từ chối.",
                StatusCodes.Status404NotFound => "Không tìm thấy vé thi.",
                StatusCodes.Status409Conflict => "Xung đột trạng thái hậu kiểm.",
                StatusCodes.Status422UnprocessableEntity => "Dữ liệu hậu kiểm không thể xử lý.",
                _ => "Dữ liệu hậu kiểm không hợp lệ."
            },
            Detail = cleanDetail,
            Type = $"https://oralexam.fpt.edu.vn/errors/override-score-{statusCode}"
        };
        if (extractedCode is not null)
        {
            problem.Extensions["errorCode"] = extractedCode;
        }

        return StatusCode(statusCode, problem);
    }

    /// <summary>
    /// Giảng viên hoặc Trưởng Bộ Môn khóa một chiều điểm của một vé thi cụ thể trên Evidence Panel (MF-04 / R2.1).
    /// </summary>
    [HttpPost("/api/v1/audit/lock")]
    [HttpPost("tickets/{ticketId:guid}/lock")]
    [Authorize(Roles = "lecturer,department_head")]
    public async Task<IActionResult> LockTicketGrade(
        [FromRoute] Guid? ticketId = null,
        [FromBody] LockExamTicketRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var resolvedTicketId = ticketId ?? request?.TicketId ?? Guid.Empty;
        if (resolvedTicketId == Guid.Empty)
        {
            return BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = "Mã vé thi (TicketId) không được để trống.",
                Type = "https://oralexam.fpt.edu.vn/errors/invalid-ticket-id"
            });
        }

        var result = await _sender.Send(new LockExamTicketCommand(GetCurrentUserId(), resolvedTicketId, request?.AcceptedPronunciationIds), cancellationToken);
        if (!result.IsSuccess)
        {
            var statusCode = result.Error switch
            {
                var err when err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status403Forbidden,
                var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status404NotFound,
                var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status409Conflict,
                var err when err.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status422UnprocessableEntity,
                _ => StatusCodes.Status400BadRequest
            };

            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var problem = new ProblemDetails
            {
                Status = statusCode,
                Title = statusCode switch
                {
                    StatusCodes.Status403Forbidden => "Thao tác bị từ chối.",
                    StatusCodes.Status404NotFound => "Không tìm thấy vé thi.",
                    StatusCodes.Status409Conflict => "Xung đột trạng thái vé thi.",
                    StatusCodes.Status422UnprocessableEntity => "Không thể khóa điểm bài thi.",
                    _ => "Dữ liệu đầu vào không hợp lệ."
                },
                Detail = cleanDetail,
                Type = $"https://oralexam.fpt.edu.vn/errors/lock-ticket-{statusCode}"
            };
            if (extractedCode is not null)
            {
                problem.Extensions["errorCode"] = extractedCode;
            }
            return StatusCode(statusCode, problem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Cán bộ Khảo thí thực hiện Công Bố Điểm (Publish Grades) cho ca thi phòng Lab (MF-04).
    /// BẮT BUỘC: 100% sinh viên trong ca thi phải có điểm hoàn chỉnh.
    /// Kích hoạt cơ chế Khóa Một Chiều (One-Way Lock is_locked = true), ngăn chặn mọi hành vi chỉnh sửa sau đó.
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/publish-grades")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> PublishGrades(
        Guid shiftId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] PublishGradesRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var lecturerId = GetAuthenticatedUserId();
        if (lecturerId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new PublishGradesCommand(shiftId, lecturerId, request?.ConfirmEarlyPartialPublish ?? false);
        var result = await _sender.Send(command, cancellationToken);

        if (!result.IsSuccess)
        {
            var statusCode = result.Error switch
            {
                PublishGradesErrors.ActorNotFound or PublishGradesErrors.ShiftNotFound => StatusCodes.Status404NotFound,
                PublishGradesErrors.Forbidden => StatusCodes.Status403Forbidden,
                PublishGradesErrors.AlreadyPublished
                    or PublishGradesErrors.IncompleteGrades
                    or PublishGradesErrors.ShiftNotEnded
                    or PublishGradesErrors.GradingNotFinalized
                    or PublishGradesErrors.Unresolved05AReconciliation => StatusCodes.Status409Conflict,
                var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status404NotFound,
                var err when err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status403Forbidden,
                var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status409Conflict,
                _ => StatusCodes.Status422UnprocessableEntity
            };

            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var problem = new ProblemDetails
            {
                Type = OfficialExamProblemHelper.BuildErrorTypeUri(
                    extractedCode,
                    $"https://oralexam.fpt.edu.vn/errors/publish-grades-{statusCode}"),
                Title = statusCode switch
                {
                    StatusCodes.Status403Forbidden => "Không được phép.",
                    StatusCodes.Status404NotFound => "Không tìm thấy.",
                    StatusCodes.Status409Conflict => "Xung đột trạng thái tài nguyên.",
                    _ => "Dữ liệu không thể xử lý."
                },
                Status = statusCode,
                Detail = cleanDetail
            };
            if (extractedCode is not null)
            {
                problem.Extensions["errorCode"] = extractedCode;
            }
            return StatusCode(statusCode, problem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Cán bộ Khảo thí công bố điểm nguyên tử cho toàn bộ các phòng/ca thi trong một đợt thi (KT-07).
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/publish-grades")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(PublishSessionGradesResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> PublishSessionGrades(
        Guid sessionId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new PublishSessionGradesCommand(sessionId, actorId.Value), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Xuất bảng điểm tổng hợp toàn đợt thi ra tệp Excel (.xlsx) bao gồm tất cả các phòng chưa hủy (KT-07).
    /// </summary>
    [HttpGet("sessions/{sessionId:guid}/export-excel")]
    [Authorize(Roles = "examination_officer,department_head,admin")]
    public async Task<IActionResult> ExportSessionExcel(
        Guid sessionId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new ExportSessionExcelQuery(sessionId, actorId.Value, GetActorRole()),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return OfficialExamWorkflowProblem(result.Error);
        }

        return File(result.Value.FileContents, result.Value.ContentType, result.Value.FileName);
    }

    /// <summary>
    /// Xuất biên bản bảng điểm khảo thí ca thi ra tệp Excel (.xlsx) kèm mã niêm phong SHA-256 (BE-V01).
    /// </summary>
    [HttpGet("shifts/{shiftId:guid}/export-excel")]
    [HttpGet("/api/v1/audit/export-excel")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public async Task<IActionResult> ExportShiftExcel([FromRoute] Guid? shiftId, [FromQuery(Name = "shiftId")] Guid? queryShiftId, CancellationToken cancellationToken = default)
    {
        var resolvedShiftId = shiftId ?? queryShiftId ?? Guid.Empty;
        if (resolvedShiftId == Guid.Empty)
        {
            return BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = "Mã ca thi không được để trống.",
                Type = "https://oralexam.fpt.edu.vn/errors/invalid-shift-id"
            });
        }

        var result = await _sender.Send(new ExportShiftExcelQuery(resolvedShiftId, GetCurrentUserId()), cancellationToken);
        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var statusCode = result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
                || result.Error == OfficialExamErrors.Forbidden
                ? StatusCodes.Status403Forbidden
                : result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)
                    ? StatusCodes.Status404NotFound
                    : StatusCodes.Status409Conflict;
            var problem = new ProblemDetails
            {
                Status = statusCode,
                Title = statusCode switch
                {
                    StatusCodes.Status403Forbidden => "Thao tác bị từ chối.",
                    StatusCodes.Status404NotFound => "Không tìm thấy.",
                    _ => "Chưa thể xuất báo cáo."
                },
                Detail = cleanDetail,
                Type = $"https://oralexam.fpt.edu.vn/errors/exam-report-{statusCode}"
            };
            if (extractedCode is not null)
            {
                problem.Extensions["errorCode"] = extractedCode;
            }
            return StatusCode(statusCode, problem);
        }

        Response?.Headers.Append("X-Certificate-Hash", result.Value.CertificateHash);
        if (!string.IsNullOrWhiteSpace(result.Value.CertificateThumbprint))
        {
            Response?.Headers.Append("X-Signature-Thumbprint", result.Value.CertificateThumbprint);
        }
        return File(result.Value.FileContents, result.Value.ContentType, result.Value.FileName);
    }

    /// <summary>
    /// Xuất biên bản bảng điểm khảo thí ca thi ra tệp PDF có mã niêm phong SHA-256 (BE-V01).
    /// </summary>
    [HttpGet("shifts/{shiftId:guid}/export-pdf")]
    [HttpGet("/api/v1/audit/export-pdf")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public async Task<IActionResult> ExportShiftPdf([FromRoute] Guid? shiftId, [FromQuery(Name = "shiftId")] Guid? queryShiftId, CancellationToken cancellationToken = default)
    {
        var resolvedShiftId = shiftId ?? queryShiftId ?? Guid.Empty;
        if (resolvedShiftId == Guid.Empty)
        {
            return BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Dữ liệu đầu vào không hợp lệ.",
                Detail = "Mã ca thi không được để trống.",
                Type = "https://oralexam.fpt.edu.vn/errors/invalid-shift-id"
            });
        }

        var result = await _sender.Send(new ExportShiftPdfQuery(resolvedShiftId, GetCurrentUserId()), cancellationToken);
        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var statusCode = result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
                || result.Error == OfficialExamErrors.Forbidden
                ? StatusCodes.Status403Forbidden
                : result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)
                    ? StatusCodes.Status404NotFound
                    : StatusCodes.Status409Conflict;
            var problem = new ProblemDetails
            {
                Status = statusCode,
                Title = statusCode switch
                {
                    StatusCodes.Status403Forbidden => "Thao tác bị từ chối.",
                    StatusCodes.Status404NotFound => "Không tìm thấy.",
                    _ => "Chưa thể xuất báo cáo."
                },
                Detail = cleanDetail,
                Type = $"https://oralexam.fpt.edu.vn/errors/exam-report-{statusCode}"
            };
            if (extractedCode is not null)
            {
                problem.Extensions["errorCode"] = extractedCode;
            }
            return StatusCode(statusCode, problem);
        }

        Response?.Headers.Append("X-Certificate-Hash", result.Value.CertificateHash);
        if (!string.IsNullOrWhiteSpace(result.Value.CertificateThumbprint))
        {
            Response?.Headers.Append("X-Signature-Thumbprint", result.Value.CertificateThumbprint);
        }
        return File(result.Value.FileContents, result.Value.ContentType, result.Value.FileName);
    }

    /// <summary>
    /// Bước 0.1: Lấy danh sách các môn học mở trong học kỳ kèm sĩ số sinh viên enrolled thực tế và đề xuất số phòng thi (chuẩn tối đa 24 SV/phòng).
    /// </summary>
    [HttpGet("semesters/{semesterId:guid}/eligible-courses")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(IReadOnlyList<SemesterEligibleExamCourseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSemesterEligibleCourses(
        Guid semesterId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetSemesterEligibleExamCoursesQuery(actorId.Value, semesterId), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy danh sách nhân sự hợp lệ cho phân công ca thi chính thức (MF-04):
    /// Proctors chỉ gồm tài khoản Giám thị (proctor) đang hoạt động; Examiners chỉ gồm Giảng viên (lecturer) đang hoạt động (ưu tiên GV phụ trách môn/cùng ngành), tuyệt đối không bao gồm Trưởng BM.
    /// </summary>
    [HttpGet("shift-staff")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(OfficialExamShiftStaffResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetShiftStaff(
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? semesterId = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] Guid? shiftId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetOfficialExamShiftStaffQuery(actorId.Value, courseId, semesterId, sessionId, shiftId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy danh sách các ca thi chưa hủy xuyên môn học (gồm cả ca đã kết thúc để giữ khoảng đệm 15 phút và cộng thời gian bù giờ + 2 phút ân hạn cho ca đang hoạt động) để cảnh báo đụng lịch phòng/Giám thị và hiển thị tải Giám khảo.
    /// </summary>
    [HttpGet("busy-schedules")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(List<BusyScheduleShiftDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> GetBusySchedules(
        [FromQuery] Guid? semesterId = null,
        [FromQuery] Guid? excludeSessionId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetOfficialExamBusySchedulesQuery(actorId.Value, GetActorRole(), semesterId, excludeSessionId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 0.2: Khởi tạo hàng loạt kỳ thi chính thức (OfficialExamSession) cho các môn được chọn trong học kỳ, tự động kế thừa cấu trúc đề và Follow-up từ Trưởng Bộ Môn.
    /// </summary>
    [HttpPost("semesters/{semesterId:guid}/sessions/batch")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(BatchCreateOfficialExamSessionsResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> BatchCreateSessions(
        Guid semesterId,
        [FromBody] BatchCreateOfficialExamSessionsRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung yêu cầu khởi tạo hàng loạt kỳ thi không được để trống.");
        }

        var result = await _sender.Send(new BatchCreateOfficialExamSessionsCommand(
            actorId.Value,
            semesterId,
            request.ExamDate,
            request.ExamInputMode,
            request.TranscriptBufferSeconds,
            request.SkipExisting,
            request.Courses,
            request.ExamAttemptType), cancellationToken);

        return result.IsSuccess
            ? StatusCode(StatusCodes.Status201Created, result.Value)
            : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.0: Tải tệp mẫu (.xlsx hoặc .csv) chỉ yêu cầu cột MSSV (studentCode) để nhập danh sách thí sinh dự thi FE/RE.
    /// </summary>
    [HttpGet("candidates/import/template")]
    [HttpGet("sessions/{sessionId:guid}/candidates/import/template")]
    [HttpGet("seasons/{sessionId:guid}/candidates/import/template")]
    [Authorize(Roles = "examination_officer")]
    public IActionResult DownloadCandidateImportTemplate(
        [FromQuery] string format = "xlsx")
    {
        if (_candidateRosterParser is null)
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new ProblemDetails
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Dịch vụ đọc danh sách thí sinh chưa được cấu hình."
            });
        }

        var normalizedFormat = string.IsNullOrWhiteSpace(format) ? "xlsx" : format.Trim().ToLowerInvariant();
        if (normalizedFormat is not ("xlsx" or "csv"))
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Định dạng mẫu tải về (format) chỉ hỗ trợ xlsx hoặc csv.");
        }

        var template = _candidateRosterParser.GenerateTemplate(normalizedFormat);
        return File(template.Contents, template.ContentType, template.FileName);
    }

    /// <summary>
    /// Bước 2.1: Xem trước kết quả kiểm tra tệp danh sách thí sinh (Excel/CSV, tối đa 2MB, tối đa 2.000 dòng) cho đợt FE/RE.
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/candidates/import/preview")]
    [HttpPost("seasons/{sessionId:guid}/candidates/import/preview")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(CandidateRosterImportPreviewResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status413PayloadTooLarge)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status415UnsupportedMediaType)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> PreviewSessionCandidatesImport(
        Guid sessionId,
        [FromForm] CandidateRosterImportFormRequest request,
        [FromQuery(Name = "mode")] string? queryMode = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var (rows, parseError) = await ParseCandidateRosterFileAsync(request?.File, cancellationToken);
        if (parseError is not null)
        {
            return parseError;
        }

        var resolvedMode = !string.IsNullOrWhiteSpace(request?.Mode) ? request.Mode : queryMode;
        var result = await _sender.Send(
            new PreviewSessionCandidateImportQuery(actorId.Value, sessionId, resolvedMode, rows!),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.2: Xác nhận nhập danh sách thí sinh dự thi vào bảng 3NF official_exam_candidates (REPLACE hoặc APPEND).
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/candidates/import/commit")]
    [HttpPost("seasons/{sessionId:guid}/candidates/import/commit")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(CandidateRosterImportCommitResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status413PayloadTooLarge)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status415UnsupportedMediaType)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CommitSessionCandidatesImport(
        Guid sessionId,
        [FromForm] CandidateRosterImportFormRequest request,
        [FromQuery(Name = "mode")] string? queryMode = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var (rows, parseError) = await ParseCandidateRosterFileAsync(request?.File, cancellationToken);
        if (parseError is not null)
        {
            return parseError;
        }

        var resolvedMode = !string.IsNullOrWhiteSpace(request?.Mode) ? request.Mode : queryMode;
        var result = await _sender.Send(
            new CommitSessionCandidateImportCommand(actorId.Value, sessionId, resolvedMode, rows!),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.3: Truy vấn danh sách thí sinh đã nhập cho đợt thi (có tìm kiếm, phân trang và trạng thái phân bổ phòng/ghế).
    /// </summary>
    [HttpGet("sessions/{sessionId:guid}/candidates")]
    [HttpGet("seasons/{sessionId:guid}/candidates")]
    [Authorize(Roles = "examination_officer,department_head")]
    [ProducesResponseType(typeof(SessionCandidatesPageResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSessionCandidates(
        Guid sessionId,
        [FromQuery] string? search = null,
        [FromQuery] bool? allocatedOnly = null,
        [FromQuery] int pageNumber = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetSessionCandidatesQuery(actorId.Value, sessionId, search, allocatedOnly, pageNumber, pageSize),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy tự động danh sách thí sinh đủ điều kiện thi lại (vắng, đình chỉ hoặc điểm &lt; 5.00) từ đợt thi lần 1 (FE) đã công bố (KT-06).
    /// </summary>
    [HttpGet("sessions/{reSessionId:guid}/retake-candidates-from-fe")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(RetakeCandidatesFromFeResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> GetRetakeCandidatesFromFe(
        Guid reSessionId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetRetakeCandidatesFromFeQuery(actorId.Value, reSessionId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.3b: Tìm kiếm sinh viên đang hoạt động theo MSSV / họ tên / email để Khảo thí thêm thủ công vào đợt thi.
    /// </summary>
    [HttpGet("students/search")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(List<OfficialExamStudentLookupDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> SearchStudents(
        [FromQuery(Name = "q")] string? query = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new SearchOfficialExamStudentsQuery(actorId.Value, query, sessionId, pageSize),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.3c: Khảo thí thêm thủ công một hoặc nhiều thí sinh (theo MSSV hoặc studentId) vào official_exam_candidates.
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/candidates")]
    [HttpPost("seasons/{sessionId:guid}/candidates")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(AddSessionCandidatesResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> AddSessionCandidates(
        Guid sessionId,
        [FromBody] AddSessionCandidatesRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung yêu cầu thêm thí sinh không được để trống.");
        }

        var result = await _sender.Send(
            new AddSessionCandidatesCommand(actorId.Value, sessionId, request.StudentCodes, request.StudentIds),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 2.4: Xóa một thí sinh khỏi danh sách dự thi (chặn 409 nếu thí sinh đã có vé phòng thi).
    /// </summary>
    [HttpDelete("sessions/{sessionId:guid}/candidates/{studentId:guid}")]
    [HttpDelete("seasons/{sessionId:guid}/candidates/{studentId:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RemoveSessionCandidate(
        Guid sessionId,
        Guid studentId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new RemoveSessionCandidateCommand(actorId.Value, sessionId, studentId),
            cancellationToken);

        return result.IsSuccess ? NoContent() : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 0.3: Ước tính sĩ số sinh viên enrolled hợp lệ của môn trong kỳ và đề xuất số phòng thi theo trần chuẩn 24 SV/phòng.
    /// </summary>
    [HttpGet("sessions/{sessionId:guid}/enrollment-estimate")]
    [HttpGet("seasons/{sessionId:guid}/enrollment-estimate")]
    [Authorize(Roles = "examination_officer,department_head")]
    [ProducesResponseType(typeof(OfficialExamEnrollmentEstimateDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetEnrollmentEstimate(
        Guid sessionId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new GetOfficialExamEnrollmentEstimateQuery(actorId.Value, sessionId), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 0.4: Tạo ca thi và sinh nguyên tử K phòng thi Lab (maxSeats &lt;= 24) trong cùng khung giờ, chặn đụng lịch phòng/Giám thị/Giám khảo.
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/shifts/batch")]
    [HttpPost("seasons/{sessionId:guid}/shifts/batch")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(BatchOpenExamShiftsResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> BatchOpenShifts(
        Guid sessionId,
        [FromBody] BatchOpenExamShiftsRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung yêu cầu mở hàng loạt phòng thi không được để trống.");
        }

        var result = await _sender.Send(new BatchOpenExamShiftsCommand(
            actorId.Value,
            sessionId,
            request.ShiftGroupName,
            request.StartTime,
            request.EndTime,
            request.Rooms,
            request.CheckInPhotoPolicy,
            request.AllowMultipleDisplays,
            request.EnforceUniqueDevice,
            request.EnableKeyboardLockdown, request.EnableFocusMonitoring), cancellationToken);

        return result.IsSuccess
            ? StatusCode(StatusCodes.Status201Created, result.Value)
            : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Tổ chức lại nguyên tử các phòng/ca thi chưa mở đề trong đợt thi (Tách sang ca mới, Dồn về ca khác, hoặc Giải tán / Xóa ca kèm xem trước DryRun).
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/shifts/reorganize")]
    [HttpPost("seasons/{sessionId:guid}/shifts/reorganize")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(ReorganizeSessionShiftsResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> ReorganizeSessionShifts(
        Guid sessionId,
        [FromBody] ReorganizeSessionShiftsRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung yêu cầu tổ chức lại ca thi không được để trống.");
        }

        var result = await _sender.Send(
            new ReorganizeSessionShiftsCommand(
                actorId.Value,
                GetActorRole(),
                sessionId,
                request.Operation,
                request.DryRun,
                request.SourceShiftIds ?? [],
                request.TargetShiftGroupName,
                request.TargetStartTime,
                request.TargetEndTime,
                request.RoomOverrides,
                request.DissolveStudentMode,
                request.RecipientShiftIds,
                request.ExpandRecipientMaxSeatsUpTo,
                request.CancelReason,
                request.RenumberPreOpenShifts),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Bước 0.5: Phân bổ ngẫu nhiên (CSPRNG) sinh viên enrolled chưa có vé vào các phòng thi và tự động cân bằng đều sĩ số ở ca thi cuối cùng (chênh lệch &lt;= 1 SV/phòng).
    /// </summary>
    [HttpPost("sessions/{sessionId:guid}/auto-allocate-students")]
    [HttpPost("seasons/{sessionId:guid}/auto-allocate-students")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(AutoAllocateSessionStudentsResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> AutoAllocateSessionStudents(
        Guid sessionId,
        [FromBody] AutoAllocateSessionStudentsRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var effectiveRequest = request ?? new AutoAllocateSessionStudentsRequest();
        var result = await _sender.Send(new AutoAllocateSessionStudentsCommand(
            actorId.Value,
            sessionId,
            effectiveRequest.ShiftIds,
            effectiveRequest.AssignHandedOverExamSets,
            effectiveRequest.DryRun), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí tạo kỳ thi thật với cấu hình học thuật mặc định an toàn.
    /// </summary>
    [HttpPost("sessions")]
    [HttpPost("seasons")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> CreateSession([FromBody] CreateOfficialExamSessionRequest request, CancellationToken cancellationToken)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new CreateOfficialExamSessionCommand(
            actorId.Value,
            request.CourseId,
            request.ExamStructureId,
            request.Title,
            request.ExamDate,
            request.HasFollowUp,
            request.MaxFollowUpQuestions,
            request.ExamInputMode,
            request.TranscriptBufferSeconds,
            request.ExamAttemptType,
            request.SemesterId), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí cập nhật thông tin vận hành kỳ thi thật đang ở trạng thái scheduled (chưa có ca thi hoặc vé thi).
    /// Tuyệt đối không cho phép cập nhật cấu hình Follow-up thuộc thẩm quyền Trưởng bộ môn.
    /// </summary>
    [HttpPut("sessions/{id:guid}")]
    [HttpPut("seasons/{id:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(OfficialExamSessionResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateSession(
        Guid id,
        [FromBody] UpdateOfficialExamSessionRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung cập nhật kỳ thi không được để trống.");
        }

        var result = await _sender.Send(new UpdateOfficialExamSessionCommand(
            actorId.Value,
            GetActorRole(),
            id,
            request.ExamStructureId,
            request.Title,
            request.ExamDate,
            request.ExamInputMode,
            request.TranscriptBufferSeconds), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí xóa kỳ thi thật đang ở trạng thái scheduled (chặn 409 nếu đã có ca thi, thí sinh dự thi, vé thi, phúc khảo hoặc bộ đề gắn kỳ thi).
    /// </summary>
    [HttpDelete("sessions/{id:guid}")]
    [HttpDelete("seasons/{id:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DeleteSession(
        Guid id,
        CancellationToken cancellationToken = default,
        [FromQuery] bool clearUnallocatedCandidates = false,
        [FromQuery] bool forceCleanDraftSession = false)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new DeleteOfficialExamSessionCommand(
                actorId.Value,
                GetActorRole(),
                id,
                clearUnallocatedCandidates,
                forceCleanDraftSession),
            cancellationToken);

        return result.IsSuccess ? NoContent() : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy tổng quan toàn diện một ca thi thật (metadata, nhân sự, số liệu trạng thái, danh sách thí sinh, nhật ký gần nhất).
    /// Ẩn hoàn toàn thông tin điểm và hậu kiểm khi caller là Giám thị (proctor).
    /// </summary>
    [HttpGet("shifts/{shiftId:guid}/overview")]
    [Authorize(Roles = "examination_officer,lecturer,department_head,proctor")]
    [ProducesResponseType(typeof(ShiftOverviewDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetShiftOverview(Guid shiftId, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();

        var result = await _sender.Send(
            new GetShiftOverviewQuery(shiftId, actorId.Value, GetActorRole()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí thay đổi phân công Giám thị và/hoặc Giám khảo trên ca thi (ngoại trừ ca đã hủy hoặc đã công bố điểm).
    /// </summary>
    [HttpPut("shifts/{shiftId:guid}/staff")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(ReassignExamShiftStaffResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> ReassignShiftStaff(
        Guid shiftId,
        [FromBody] ReassignExamShiftStaffRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        if (request is null)
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung yêu cầu phân công lại nhân sự không được để trống.");

        var result = await _sender.Send(
            new ReassignExamShiftStaffCommand(
                actorId.Value,
                GetActorRole(),
                shiftId,
                request.ProctorUserId,
                request.ExaminerUserId,
                request.Reason),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Chốt vắng thi (0.00 điểm, tiền tố [ABSENT]) cho toàn bộ thí sinh không dự thi sau khi ca thi kết thúc.
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/mark-absent")]
    [Authorize(Roles = "examination_officer,lecturer,department_head")]
    [ProducesResponseType(typeof(MarkAbsentTicketsResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> MarkAbsentTickets(
        Guid shiftId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] MarkAbsentTicketsRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();

        var result = await _sender.Send(
            new MarkAbsentTicketsCommand(actorId.Value, shiftId, request?.Reason),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Giám khảo được phân công ca thi hoặc Trưởng bộ môn phụ trách môn chốt điểm toàn bộ ca thi trước khi Khảo thí công bố.
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/finalize-grading")]
    [Authorize(Roles = "lecturer,department_head")]
    [ProducesResponseType(typeof(FinalizeShiftGradingResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> FinalizeShiftGrading(Guid shiftId, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();

        var result = await _sender.Send(
            new FinalizeShiftGradingCommand(actorId.Value, shiftId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí gỡ quyết định đình chỉ vé thi (trước khi chốt khóa một chiều/công bố điểm),
    /// hỗ trợ mở lại phòng thi hoặc khôi phục để chấm lại.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/unsuspend")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(UnsuspendExamTicketResponseDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UnsuspendTicket(
        [FromRoute] Guid ticketId,
        [FromBody] UnsuspendExamTicketRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        if (request is null)
            return OfficialExamWorkflowProblem("VALIDATION: Lý do gỡ đình chỉ bắt buộc từ 10 đến 500 ký tự.");

        var result = await _sender.Send(
            new UnsuspendExamTicketCommand(actorId.Value, ticketId, request.Reason ?? string.Empty, request.ReopenForExam),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí mở một ca thi trong kỳ, gắn phòng lab và người coi thi.
    /// </summary>
    [HttpPut("shifts/{id:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateShift(Guid id, [FromBody] UpdateExamShiftRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var result = await _sender.Send(new UpdateExamShiftCommand(actorId.Value, GetActorRole(), id,
            request.ShiftName, request.RoomLab, request.StartTime, request.EndTime,
            request.ProctorUserId, request.ExaminerUserId, request.MaxSeats,
            request.CheckInPhotoPolicy, request.AllowMultipleDisplays,
            request.EnforceUniqueDevice, request.EnableKeyboardLockdown, request.EnableFocusMonitoring,
            request.EvictOverflowToWaitingList), cancellationToken);
        return result.IsSuccess ? NoContent() : ShiftMutationProblem.Create(result.Error);
    }

    [HttpDelete("shifts/{id:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DeleteShift(
        Guid id,
        [FromQuery] bool revokeUnusedTickets = false,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var result = await _sender.Send(
            new DeleteExamShiftCommand(actorId.Value, GetActorRole(), id, revokeUnusedTickets),
            cancellationToken);
        return result.IsSuccess ? NoContent() : ShiftMutationProblem.Create(result.Error);
    }

    [HttpPost("shifts")]
    [HttpPost("seasons/{sessionId:guid}/shifts")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> OpenShift(
        [FromBody] OpenExamShiftRequest request,
        CancellationToken cancellationToken = default,
        [FromRoute] Guid? sessionId = null)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var resolvedSessionId = sessionId.HasValue && sessionId.Value != Guid.Empty
            ? sessionId.Value
            : request.SessionId;

        var result = await _sender.Send(new OpenExamShiftCommand(
            actorId.Value,
            resolvedSessionId,
            request.ShiftName,
            request.RoomLab,
            request.StartTime,
            request.EndTime,
            request.ProctorUserId,
            request.ExaminerUserId,
            request.MaxSeats,
            request.CheckInPhotoPolicy,
            request.AllowMultipleDisplays,
            request.EnforceUniqueDevice,
            request.EnableKeyboardLockdown, request.EnableFocusMonitoring), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Chỉ Trưởng bộ môn phụ trách môn cấu hình Follow-up cho kỳ thi thật (MF-04).
    /// </summary>
    [HttpPut("sessions/{id:guid}/follow-up-config")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> ConfigureFollowUp(
        Guid id,
        [FromBody] ConfigureOfficialExamFollowUpRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new ConfigureOfficialExamFollowUpCommand(
            actorId.Value,
            id,
            request.HasFollowUp,
            request.MaxFollowUpQuestions), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí gán sinh viên vào ghế 1-40 và địa chỉ IP máy trạm của ca thi.
    /// </summary>
    [HttpPost("tickets")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> AssignTicket([FromBody] AssignExamTicketRequest request, CancellationToken cancellationToken)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(new AssignExamTicketCommand(
            actorId.Value,
            request.ShiftId,
            request.StudentId,
            request.SeatNumber,
            request.IpAddress,
            request.StudentCode,
            request.AllowWithoutExamSet,
            request.Reason), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí đổi số ghế hoặc chuyển phòng cho một vé thi chưa điểm danh trước khi mở ca.
    /// </summary>
    [HttpPatch("tickets/{ticketId:guid}")]
    [HttpPut("tickets/{ticketId:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(ExamTicketResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UpdateTicket(
        Guid ticketId,
        [FromBody] UpdateExamTicketRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung cập nhật vị trí thí sinh không được để trống.");
        }

        var result = await _sender.Send(
            new UpdateExamTicketCommand(
                actorId.Value,
                GetActorRole(),
                ticketId,
                request.TargetShiftId,
                request.SeatNumber,
                request.Reason),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí thu hồi/xóa một vé thi chưa điểm danh, chưa gắn thiết bị, chưa nộp bài và thuộc ca thi scheduled chưa công bố.
    /// </summary>
    [HttpDelete("tickets/{ticketId:guid}")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DeleteTicket(Guid ticketId, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new DeleteExamTicketCommand(actorId.Value, GetActorRole(), ticketId),
            cancellationToken);

        return result.IsSuccess ? NoContent() : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Làm mới liên kết presigned GET (TTL 15 phút) phát lại audio R2 cho Evidence Panel / Phúc khảo (Wavesurfer.js).
    /// </summary>
    [HttpGet("tickets/{ticketId:guid}/audio-playback-url")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    [ProducesResponseType(typeof(OfficialExamAudioPlaybackUrlResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> GetTicketAudioPlaybackUrl(
        [FromRoute] Guid ticketId,
        [FromQuery] Guid? submissionId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetOfficialExamAudioPlaybackUrlQuery(actorId.Value, ticketId, submissionId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Phát luồng âm thanh ghi âm thí sinh từ kho R2 riêng tư qua Backend có xác thực RBAC (tránh lỗi CORS 403 trên trình duyệt).
    /// </summary>
    [HttpGet("tickets/{ticketId:guid}/audio-stream")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> GetTicketAudioStream(
        [FromRoute] Guid ticketId,
        [FromQuery] Guid? submissionId = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetOfficialExamAudioStreamQuery(actorId.Value, ticketId, submissionId),
            cancellationToken);

        if (!result.IsSuccess || result.Value is null)
        {
            return OfficialExamWorkflowProblem(result.Error);
        }

        Response.Headers["Cache-Control"] = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (!string.IsNullOrWhiteSpace(result.Value.AudioHashSha256))
        {
            Response.Headers["X-Audio-Sha256"] = result.Value.AudioHashSha256;
        }

        return File(result.Value.Stream, result.Value.ContentType, enableRangeProcessing: false);
    }

    /// <summary>
    /// Cấp liên kết presigned GET (TTL 5 phút) để xem ảnh xác thực điểm danh của thí sinh theo đúng ma trận RBAC.
    /// </summary>
    [HttpGet("tickets/{ticketId:guid}/check-in-photo-url")]
    [Authorize(Roles = "student,proctor,examination_officer,lecturer")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(typeof(TicketCheckInPhotoUrlResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> GetTicketCheckInPhotoUrl(
        [FromRoute] Guid ticketId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new GetTicketCheckInPhotoUrlQuery(actorId.Value, ticketId),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Sinh viên hoàn tất pre-check tại máy trạm/BYOD và vào phòng chờ.
    /// Khóa vé theo X-Device-Id, cấp X-Kiosk-Session-Token và giữ SCHEDULED cho tới khi Giám thị điểm danh.
    /// ip_address chỉ dùng cho kiểm toán.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/check-in")]
    [DesktopExam]
    [Authorize(Roles = "student")]
    public async Task<IActionResult> CheckInTicket(
        [FromRoute] Guid ticketId,
        CancellationToken cancellationToken = default,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CheckInExamTicketRequest? request = null)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var remoteIp = ResolveRemoteIpAddress();
        var deviceId = ResolveDeviceId(request?.DeviceId);
        var kioskVersion = ResolveKioskVersion(request?.KioskVersion);
        var result = await _sender.Send(new OralExamination.Application.Features.OfficialExams.Commands.CheckInExamTicket.CheckInExamTicketCommand(
            actorId.Value,
            ticketId,
            remoteIp,
            DateTime.UtcNow,
            deviceId,
            kioskVersion, SealedRetry: Request.Headers["X-Kiosk-Sealed"].ToString() == "1",
            FinalDelivery: Request.Headers["X-Kiosk-Final"].ToString() == "1"), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Khởi chạy đồng hồ bài thi sau khi Giám thị đã điểm danh và Kiosk đã gắn thiết bị.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/start")]
    [DesktopExam]
    [Authorize(Roles = "student")]
    public async Task<IActionResult> StartTicket(
        [FromRoute] Guid ticketId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();

        var result = await _sender.Send(new StartExamTicketCommand(
            actorId.Value,
            ticketId,
            DateTime.UtcNow,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            ResolveKioskVersion(),
            Request.Headers["X-Kiosk-Recovery"].ToString() is "1" or "2", RequireApproval: Request.Headers["X-Kiosk-Recovery"].ToString() == "2",
            SupportsRoleplay: Request.Headers["X-Roleplay-Protocol"].ToString() == "1"), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    [HttpPost("tickets/{ticketId:guid}/direct-check-in-verification/request")]
    [DesktopExam]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(DirectCheckInVerificationResponse), StatusCodes.Status200OK)]
    public async Task<IActionResult> RequestDirectCheckInVerification(
        [FromRoute] Guid ticketId,
        [FromBody] RequestDirectCheckInVerificationRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        if (request is null) return OfficialExamProblem("VALIDATION: Lý do không có ảnh là bắt buộc.");
        var result = await _sender.Send(
            new RequestDirectCheckInVerificationCommand(actorId.Value, ticketId, request.Reason ?? string.Empty),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí mở khóa thiết bị BYOD cho vé thi khi máy sinh viên gặp sự cố (chỉ examination_officer).
    /// Bắt buộc nhập lý do 10–500 ký tự, ghi AuditLog và cho phép check-in lại trên máy thay thế.
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/unlock-device")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(UnlockExamTicketDeviceResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UnlockTicketDevice(
        [FromRoute] Guid ticketId,
        [FromBody] UnlockExamTicketDeviceRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem("UNPROCESSABLE: Lý do mở khóa thiết bị không được để trống (tối thiểu 10 ký tự).");
        }

        var result = await _sender.Send(
            new UnlockExamTicketDeviceCommand(
                actorId.Value,
                ticketId,
                request.Reason ?? string.Empty,
                request.DataReconciliationConfirmed || request.ReconciliationConfirmed,
                request.ReconciliationNote,
                request.RequireDeviceChange,
                request.ForceDeadDeviceReplacement),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Trưởng Bộ Môn hoặc Cán bộ Khảo thí xử lý đối soát hồ sơ bất thường 05-A (GRADE_AS_IS hoặc FORCE_ZERO).
    /// </summary>
    [HttpPost("tickets/{ticketId:guid}/resolve-reconciliation")]
    [Authorize(Roles = "department_head,examination_officer")]
    [ProducesResponseType(typeof(ResolveTicketReconciliationResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> ResolveTicketReconciliation(
        [FromRoute] Guid ticketId,
        [FromBody] ResolveTicketReconciliationRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (request is null)
        {
            return OfficialExamWorkflowProblem(
                "UNPROCESSABLE: INVALID_RESOLUTION_DECISION — Vui lòng chọn quyết định đối soát 05-A (GRADE_AS_IS hoặc FORCE_ZERO) và nhập lý do (15–500 ký tự).");
        }

        var result = await _sender.Send(
            new ResolveTicketReconciliationCommand(
                ticketId,
                actorId.Value,
                GetActorRole(),
                request.ResolutionDecision ?? string.Empty,
                request.Reason ?? string.Empty),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    [HttpPost("tickets/{ticketId:guid}/emergency-exit-challenges")]
    [Authorize(Roles = "examination_officer")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(typeof(IssueKioskEmergencyExitChallengeResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> IssueEmergencyExitChallenge(
        [FromRoute] Guid ticketId,
        [FromBody] IssueKioskEmergencyExitChallengeRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        if (request is null)
            return OfficialExamWorkflowProblem("UNPROCESSABLE: Lý do thoát khẩn cấp không được để trống.");

        var result = await _sender.Send(
            new IssueKioskEmergencyExitChallengeCommand(actorId.Value, ticketId, request.Reason),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Tải tệp mẫu (.xlsx hoặc .csv) chuẩn roster phát vé ca thi (studentCode, seatNumber, ipAddress).
    /// </summary>
    [HttpGet("tickets/import/template")]
    [HttpGet("shifts/{shiftId:guid}/tickets/import/template")]
    [Authorize(Roles = "examination_officer")]
    public IActionResult DownloadTicketImportTemplate(
        [FromQuery] string format = "xlsx")
    {
        if (_rosterParser is null)
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new ProblemDetails
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Dịch vụ đọc danh sách phát vé chưa được cấu hình."
            });
        }

        var normalizedFormat = string.IsNullOrWhiteSpace(format) ? "xlsx" : format.Trim().ToLowerInvariant();
        if (normalizedFormat is not ("xlsx" or "csv"))
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Định dạng mẫu tải về (format) chỉ hỗ trợ xlsx hoặc csv.");
        }

        var template = _rosterParser.GenerateTemplate(normalizedFormat);
        return File(template.Contents, template.ContentType, template.FileName);
    }

    /// <summary>
    /// Đọc trước danh sách sinh viên từ CSV/XLSX. Preview không ghi dữ liệu; tệp cần có studentCode, seatNumber, ipAddress.
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/tickets/import/preview")]
    [Authorize(Roles = "examination_officer")]
    [RequestSizeLimit(1_048_576)]
    public async Task<IActionResult> PreviewTicketImport(
        Guid shiftId,
        [FromForm] TicketRosterImportFormRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var parsed = await ParseRosterFileAsync(request?.File, cancellationToken);
        if (parsed.Error is not null) return parsed.Error;

        var result = await _sender.Send(new PreviewExamRosterImportQuery(actorId.Value, shiftId, parsed.Rows!), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : BulkImportProblem(result.Error);
    }

    /// <summary>
    /// Xác nhận nhập cả khối. Hệ thống kiểm tra lại dữ liệu và chỉ tạo vé khi mọi dòng cùng có hiệu lực.
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/tickets/import/commit")]
    [Authorize(Roles = "examination_officer")]
    [RequestSizeLimit(1_048_576)]
    public async Task<IActionResult> CommitTicketImport(
        Guid shiftId,
        [FromForm] TicketRosterImportFormRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var parsed = await ParseRosterFileAsync(request?.File, cancellationToken);
        if (parsed.Error is not null) return parsed.Error;

        var result = await _sender.Send(new CommitExamRosterImportCommand(actorId.Value, shiftId, parsed.Rows!), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : BulkImportProblem(result.Error);
    }

    /// <summary>
    /// Sinh viên tại máy trạm/BYOD Kiosk lấy thông tin vé thi hiện tại (xác thực X-Device-Id & X-Kiosk-Session-Token; ip_address chỉ ghi kiểm toán).
    /// </summary>
    [DesktopExam]
    [HttpGet("tickets/current")]
    [HttpGet("my-workstation-ticket")]
    [HttpGet("tickets/my-workstation")]
    [HttpGet("workstation/ticket")]
    [Authorize(Roles = "student")]
    public async Task<IActionResult> GetMyWorkstationTicket(CancellationToken cancellationToken)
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

        var remoteIp = ResolveRemoteIpAddress();
        var result = await _sender.Send(new OralExamination.Application.Features.OfficialExams.Queries.GetMyWorkstationTicket.GetMyWorkstationTicketQuery(
            actorId.Value,
            remoteIp,
            DateTime.UtcNow,
            ResolveDeviceId(),
            ResolveKioskSessionToken(),
            ResolveKioskVersion(), SupportsRoleplay: Request.Headers["X-Roleplay-Protocol"].ToString() == "1"), cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Sinh viên sở hữu vé thi truy xuất trạng thái khôi phục Kiosk sau F5 hoặc mất mạng (0% lộ điểm).
    /// </summary>
    [HttpGet("tickets/{ticketId:guid}")]
    [HttpGet("tickets/{ticketId:guid}/state")]
    [DesktopExam]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(OfficialExamTicketStateResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> GetTicketState(
        [FromRoute] Guid ticketId,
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

        var result = await _sender.Send(
            new GetOfficialExamTicketStateQuery(
                actorId.Value,
                ticketId,
                ResolveDeviceId(),
                ResolveKioskSessionToken(),
                ResolveKioskVersion()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí công bố đề thi cho ca thi phòng Lab (is_exam_published = true).
    /// </summary>
    [HttpPost("shifts/{id:guid}/publish")]
    [HttpPost("shifts/{id:guid}/publish-exam")]
    [Authorize(Roles = "examination_officer")]
    public async Task<IActionResult> PublishShift(Guid id, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var actorRole = GetActorRole();
        var command = new PublishExamShiftCommand(id, actorId.Value, actorRole);
        var result = await _sender.Send(command, cancellationToken);

        return result.IsSuccess ? Ok(new { success = true, shiftId = id, message = "Ca thi đã được công bố đề thi thành công." }) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí thu hồi trạng thái mở đề khi ca thi đang SCHEDULED và chưa có vé nào điểm danh/gắn thiết bị (KT-03).
    /// </summary>
    [HttpPost("shifts/{shiftId:guid}/unpublish")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(UnpublishExamShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> UnpublishShift(
        Guid shiftId,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var result = await _sender.Send(
            new UnpublishExamShiftCommand(shiftId, actorId.Value, GetActorRole()),
            cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí điều khiển chuyển đổi trạng thái ca thi (scheduled -> in_progress -> completed, hoặc cancelled).
    /// </summary>
    [HttpPut("shifts/{id:guid}/status")]
    [HttpPatch("shifts/{id:guid}/status")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(ExamShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UpdateShiftStatus(
        Guid id,
        [FromBody] UpdateExamShiftStatusRequest request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var actorRole = GetActorRole();
        var result = await _sender.Send(new UpdateExamShiftStatusCommand(
            actorId.Value,
            actorRole,
            id,
            request?.Status ?? string.Empty,
            request?.Reason,
            request?.CancelDueToSystemFault ?? false), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Khảo thí hủy khẩn cấp cả phòng thi gặp sự cố hệ thống diện rộng (trước khi công bố điểm/khóa vé),
    /// lưu biên bản kiểm toán, khóa bộ đề đã lộ và trả thí sinh về danh sách chờ xếp sang ca mới.
    /// </summary>
    [HttpPost("shifts/{id:guid}/cancel-system-fault")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(ExamShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CancelShiftForSystemFault(
        Guid id,
        [FromBody] CancelShiftSystemFaultRequest? request,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        if (request is null)
            return OfficialExamWorkflowProblem("BAD_REQUEST: Nội dung biên bản hủy phòng do sự cố hệ thống không được để trống.");

        var result = await _sender.Send(
            new UpdateExamShiftStatusCommand(
                actorId.Value,
                GetActorRole(),
                id,
                ExamShiftWindow.Cancelled,
                request.Reason,
                CancelDueToSystemFault: true),
            cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Cán bộ Khảo thí phân bổ bộ đề thi HANDED_OVER không trùng lặp (uq_tickets_shift_exam_set) cho các vé chưa có đề trong ca thi.
    /// </summary>
    [HttpPost("shifts/{id:guid}/distribute-tickets")]
    [Authorize(Roles = "examination_officer")]
    [ProducesResponseType(typeof(DistributeShiftTicketsResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> DistributeShiftTickets(
        Guid id,
        [FromBody] DistributeShiftTicketsRequest? request = null,
        CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null) return Unauthorized();
        var actorRole = GetActorRole();
        var effectiveRequest = request ?? new DistributeShiftTicketsRequest();
        var result = await _sender.Send(new DistributeShiftTicketsCommand(
            actorId.Value, actorRole, id, effectiveRequest.AllowRandomShuffle), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Ghi nhận sự kiện vi phạm an ninh phòng thi từ Kiosk Desktop App.
    /// </summary>
    [HttpPost("anti-cheat/log")]
    [Authorize(Roles = "student,proctor,lecturer,examination_officer,department_head")]
    public async Task<IActionResult> LogAntiCheat([FromBody] LogAntiCheatEventRequest request, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        if (User.IsInRole(UserRole.Student)
            && !User.HasClaim(OralExamination.Application.Common.Auth.AuthTokenDefaults.DesktopClaim, "true"))
        {
            return Forbid();
        }

        var resolvedStudentId = request.StudentId is { } requestedStudentId && requestedStudentId != Guid.Empty
            ? requestedStudentId
            : (User.IsInRole(UserRole.Student) ? actorId.Value : Guid.Empty);

        if (resolvedStudentId == Guid.Empty)
        {
            return OfficialExamWorkflowProblem("BAD_REQUEST: Mã sinh viên không được để trống.");
        }

        var command = new LogAntiCheatEventCommand(
            actorId.Value,
            request.TicketId,
            request.ShiftId,
            resolvedStudentId,
            request.EventType,
            request.Severity,
            request.Details,
            request.ClientEventId,
            ResolveDeviceId(),
            ResolveKioskSessionToken());

        var result = await _sender.Send(command, cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : OfficialExamWorkflowProblem(result.Error);
    }

    /// <summary>
    /// Lấy danh sách sự kiện vi phạm an ninh của ca thi (hoặc theo vé thi).
    /// </summary>
    [HttpGet("shifts/{shiftId:guid}/anti-cheat/logs")]
    [HttpGet("shifts/{shiftId:guid}/anti-cheat-logs")]
    [Authorize(Roles = "proctor,examination_officer,department_head,lecturer")]
    public async Task<IActionResult> GetAntiCheatLogs(Guid shiftId, [FromQuery] Guid? ticketId, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId();
        if (actorId is null)
        {
            return Unauthorized();
        }

        var query = new GetAntiCheatLogsQuery(shiftId, ticketId, actorId.Value);
        var result = await _sender.Send(query, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Lấy danh sách bộ đề thi thật theo môn học hoặc cấu trúc đề.
    /// </summary>
    [HttpGet("exam-sets")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public async Task<IActionResult> GetExamSets(
        [FromQuery] Guid? courseId = null,
        [FromQuery] Guid? sessionId = null,
        [FromQuery] string? status = null,
        [FromQuery] Guid? structureId = null,
        [FromQuery] bool includeInactive = false,
        CancellationToken cancellationToken = default)
    {
        var query = new GetExamSetsQuery(courseId, sessionId, status, GetActorId() ?? Guid.Empty, GetActorRole(), structureId, includeInactive);
        var result = await _sender.Send(query, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Lấy chi tiết một bộ đề thi thật theo mã định danh.
    /// </summary>
    [HttpGet("exam-sets/{id:guid}")]
    [Authorize(Roles = "lecturer,department_head,examination_officer")]
    public async Task<IActionResult> GetExamSetById(
        Guid id,
        [FromQuery] bool includeInactive = false,
        CancellationToken cancellationToken = default)
    {
        var query = new GetExamSetByIdQuery(id, GetActorId() ?? Guid.Empty, GetActorRole(), includeInactive);
        var result = await _sender.Send(query, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Giảng viên hoặc Trưởng bộ môn tạo mới bộ đề thi.
    /// </summary>
    [HttpPost("exam-sets")]
    [Authorize(Roles = "lecturer,department_head")]
    public async Task<IActionResult> CreateExamSet([FromBody] CreateExamSetRequest request, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId() ?? Guid.Empty;
        var actorRole = GetActorRole();
        var command = new CreateExamSetCommand(
            request.StructureId,
            request.CourseId,
            request.SessionId,
            request.SetCode,
            request.QuestionIds ?? [],
            actorId,
            actorRole,
            request.AssignmentId,
            request.IsSampleSet,
            request.InlineManualQuestions,
            request.SlotAssignments);

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            if (result.Error == OfficialExamErrors.Forbidden ||
                result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
                result.Error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase))
            {
                return OfficialExamProblem(result.Error);
            }

            var (machineCode, currentDraftVersion, parsedDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(result.Error);
            var (sanitizerCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(parsedDetail);
            machineCode ??= sanitizerCode;
            var fallbackProblem = new ProblemDetails
            {
                Status = StatusCodes.Status422UnprocessableEntity,
                Title = "Không thể tạo bộ đề.",
                Detail = string.IsNullOrWhiteSpace(cleanDetail) ? result.Error : cleanDetail,
                Type = OfficialExamProblemHelper.BuildErrorTypeUri(machineCode, "https://tools.ietf.org/html/rfc7807")
            };
            OfficialExamProblemHelper.ApplyExtensions(fallbackProblem, machineCode, currentDraftVersion);

            return UnprocessableEntity(fallbackProblem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên gửi bộ đề lên Trưởng bộ môn phê duyệt (SUBMITTED_FOR_REVIEW).
    /// </summary>
    [HttpPost("exam-sets/{id:guid}/submit-review")]
    [Authorize(Roles = "lecturer,department_head")]
    public async Task<IActionResult> SubmitExamSetReview(Guid id, CancellationToken cancellationToken = default,
        [FromQuery] bool changeAssignment = false, [FromQuery] Guid? assignmentId = null,
        [FromQuery] Guid? submissionBatchId = null)
    {
        var actorId = GetActorId() ?? Guid.Empty;
        var actorRole = GetActorRole();
        var command = new SubmitExamSetForReviewCommand(id, actorId, actorRole, changeAssignment, assignmentId, submissionBatchId);
        var result = await _sender.Send(command, cancellationToken);

        return result.IsSuccess ? Ok(new { success = true, examSetId = id }) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Trưởng bộ môn phê duyệt bộ đề thành chính thức (OFFICIAL), cascade duyệt toàn bộ câu hỏi và cắm cờ cảnh báo câu hỏi trùng.
    /// </summary>
    [HttpPost("exam-sets/{id:guid}/approve")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> ApproveExamSet(Guid id, [FromBody] ApproveExamSetRequest? request, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId() ?? Guid.Empty;
        var actorRole = GetActorRole();
        var command = new ApproveExamSetCommand(id, request?.ReviewNotes, actorId, actorRole);
        var result = await _sender.Send(command, cancellationToken);

        return result.IsSuccess ? Ok(result.Value) : OfficialExamProblem(result.Error);
    }

    /// <summary>
    /// Trưởng bộ môn phụ trách môn bàn giao bộ đề chính thức sang phòng Khảo thí (HANDED_OVER).
    /// </summary>
    [HttpPost("exam-sets/{id:guid}/hand-over")]
    [Authorize(Roles = "department_head")]
    public async Task<IActionResult> HandOverExamSet(Guid id, CancellationToken cancellationToken = default)
    {
        var actorId = GetActorId() ?? Guid.Empty;
        var actorRole = GetActorRole();
        var command = new HandOverExamSetCommand(id, actorId, actorRole);
        var result = await _sender.Send(command, cancellationToken);

        return result.IsSuccess ? Ok(new { success = true, examSetId = id, status = "HANDED_OVER" }) : OfficialExamProblem(result.Error);
    }

    private string? GetActorRole()
    {
        if (User?.IsInRole("admin") == true) return "admin";
        if (User?.IsInRole("department_head") == true) return "department_head";
        if (User?.IsInRole("examination_officer") == true) return "examination_officer";
        if (User?.IsInRole("lecturer") == true) return "lecturer";
        if (User?.IsInRole("proctor") == true) return "proctor";
        if (User?.IsInRole("student") == true) return "student";
        return null;
    }

    private string? ResolveRemoteIpAddress()
    {
        // Chỉ đọc RemoteIpAddress đã được chuẩn hóa bởi ForwardedHeadersMiddleware từ KnownProxies/KnownNetworks.
        return HttpContext?.Connection?.RemoteIpAddress?.ToString();
    }

    private string? ResolveDeviceId(string? bodyDeviceId = null)
    {
        if (Request?.Headers != null &&
            Request.Headers.TryGetValue("X-Device-Id", out var headerValue) &&
            !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return string.IsNullOrWhiteSpace(bodyDeviceId) ? null : bodyDeviceId.Trim();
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

    private string? ResolveKioskVersion(string? bodyVersion = null)
    {
        if (Request?.Headers != null &&
            Request.Headers.TryGetValue("X-Kiosk-Version", out var headerValue) &&
            !string.IsNullOrWhiteSpace(headerValue))
        {
            return headerValue.ToString().Trim();
        }

        return string.IsNullOrWhiteSpace(bodyVersion) ? null : bodyVersion.Trim();
    }

    private IActionResult? CheckMinimumKioskVersion(string? bodyVersion = null)
    {
        if (!_kioskSecurityOptions.EnforceMinimumVersion)
        {
            return null;
        }

        var version = ResolveKioskVersion(bodyVersion);
        if (!KioskVersionPolicy.IsSupported(version, _kioskSecurityOptions.MinimumSupportedVersion))
        {
            return OfficialExamProblem(KioskVersionPolicy.UpgradeRequiredError(_kioskSecurityOptions.MinimumSupportedVersion));
        }

        return null;
    }

    private Guid? GetActorId()
    {
        var claim = User?.FindFirst("sub")?.Value
            ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return Guid.TryParse(claim, out var id) && id != Guid.Empty ? id : null;
    }

    private async Task<(IReadOnlyList<BulkExamTicketImportRow>? Rows, IActionResult? Error)> ParseRosterFileAsync(
        IFormFile? file,
        CancellationToken cancellationToken)
    {
        if (file is null || file.Length == 0)
        {
            return (null, BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Tệp danh sách không hợp lệ.",
                Detail = "Cần tải lên tệp .csv hoặc .xlsx không rỗng."
            }));
        }

        if (_rosterParser is null)
        {
            return (null, StatusCode(StatusCodes.Status500InternalServerError, new ProblemDetails
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Dịch vụ đọc danh sách chưa được cấu hình."
            }));
        }

        await using var stream = file.OpenReadStream();
        var parsed = await _rosterParser.ParseAsync(stream, file.FileName, cancellationToken);
        if (parsed.Errors.Count == 0) return (parsed.Rows, null);
        return (null, BadRequest(new ProblemDetails
        {
            Status = StatusCodes.Status400BadRequest,
            Title = "Không thể đọc tệp danh sách.",
            Detail = string.Join(" ", parsed.Errors)
        }));
    }

    private async Task<(IReadOnlyList<CandidateRosterImportRow>? Rows, IActionResult? Error)> ParseCandidateRosterFileAsync(
        IFormFile? file,
        CancellationToken cancellationToken)
    {
        if (file is null || file.Length == 0)
        {
            return (null, BadRequest(new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Tệp danh sách thí sinh không hợp lệ.",
                Detail = "Cần tải lên tệp .xlsx hoặc .csv không rỗng.",
                Type = "https://oralexam.fpt.edu.vn/errors/candidate-roster-400"
            }));
        }

        if (file.Length > OfficialExamRules.MaxCandidateRosterBytes)
        {
            return (null, StatusCode(StatusCodes.Status413PayloadTooLarge, new ProblemDetails
            {
                Status = StatusCodes.Status413PayloadTooLarge,
                Title = "Tệp vượt quá dung lượng cho phép.",
                Detail = $"Tệp danh sách thí sinh không được vượt quá {OfficialExamRules.MaxCandidateRosterBytes / (1024 * 1024)} MB.",
                Type = "https://oralexam.fpt.edu.vn/errors/candidate-roster-413"
            }));
        }

        if (_candidateRosterParser is null)
        {
            return (null, StatusCode(StatusCodes.Status500InternalServerError, new ProblemDetails
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Dịch vụ đọc danh sách thí sinh chưa được cấu hình."
            }));
        }

        await using var stream = file.OpenReadStream();
        var parsed = await _candidateRosterParser.ParseAsync(stream, file.FileName, file.Length, cancellationToken);
        if (parsed.IsSuccess)
        {
            return (parsed.Rows, null);
        }

        var statusCode = parsed.ErrorKind switch
        {
            CandidateRosterFileErrorKind.PayloadTooLarge => StatusCodes.Status413PayloadTooLarge,
            CandidateRosterFileErrorKind.UnsupportedMediaType => StatusCodes.Status415UnsupportedMediaType,
            CandidateRosterFileErrorKind.TooManyRows => StatusCodes.Status422UnprocessableEntity,
            _ => StatusCodes.Status400BadRequest
        };

        return (null, StatusCode(statusCode, new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status413PayloadTooLarge => "Tệp vượt quá dung lượng cho phép.",
                StatusCodes.Status415UnsupportedMediaType => "Định dạng tệp không được hỗ trợ.",
                StatusCodes.Status422UnprocessableEntity => "Danh sách thí sinh vượt quá giới hạn xử lý.",
                _ => "Không thể đọc tệp danh sách thí sinh."
            },
            Detail = string.Join(" ", parsed.Errors),
            Type = $"https://oralexam.fpt.edu.vn/errors/candidate-roster-{statusCode}"
        }));
    }

    private IActionResult BulkImportProblem(string error) => OfficialExamWorkflowProblem(error);
    private IActionResult OfficialExamProblem(string error) => OfficialExamWorkflowProblem(error);

    private IActionResult OfficialExamWorkflowProblem(string error)
    {
        var (statusCode, detail) = error switch
        {
            _ when error.StartsWith("UPGRADE_REQUIRED:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status426UpgradeRequired, error["UPGRADE_REQUIRED:".Length..].Trim()),
            _ when error.StartsWith("LOCKED:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status403Forbidden, error["LOCKED:".Length..].Trim()),
            _ when error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status403Forbidden, error["FORBIDDEN:".Length..].Trim()),
            _ when error is OfficialExamErrors.Forbidden or OfficialExamErrors.WrongWorkstation or PublishGradesErrors.Forbidden =>
                (StatusCodes.Status403Forbidden, error),
            _ when error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status404NotFound, error["NOT_FOUND:".Length..].Trim()),
            _ when error is OfficialExamErrors.CourseNotFound
                or OfficialExamErrors.StructureNotFound
                or OfficialExamErrors.SessionNotFound
                or OfficialExamErrors.ShiftNotFound
                or OfficialExamErrors.TicketNotFound
                or OfficialExamErrors.WorkstationTicketNotFound
                or OfficialExamErrors.StudentNotFound
                or OfficialExamErrors.ExamSetNotFound
                or PublishGradesErrors.ActorNotFound
                or PublishGradesErrors.ShiftNotFound =>
                (StatusCodes.Status404NotFound, error),
            _ when error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status409Conflict, error["CONFLICT:".Length..].Trim()),
            _ when error is OfficialExamErrors.ShiftAlreadyPublished
                or OfficialExamErrors.ShiftNotScheduledForPublish
                or OfficialExamErrors.SeatTaken
                or OfficialExamErrors.StudentAlreadyAssigned
                or OfficialExamErrors.TicketNotScheduled
                or OfficialExamErrors.ShiftNotOpen
                or OfficialExamErrors.ShiftClosed
                or OfficialExamErrors.OverlappingShifts
                or OfficialExamErrors.TicketNotInProgress
                or OfficialExamErrors.AudioAlreadySealed
                or OfficialExamErrors.AudioObjectInvalid
                or OfficialExamErrors.SubmissionAlreadyExists
                or OfficialExamErrors.SubmissionQuestionsMismatch
                or OfficialExamErrors.ExamSetNotAssigned
                or OfficialExamErrors.NoAvailableExamSet
                or OfficialExamErrors.ExamSetAlreadyApproved
                or OfficialExamErrors.ExamSetAlreadyHandedOver
                or OfficialExamErrors.ExamSetStatusInvalid
                or OfficialExamErrors.ShiftAlreadyEndedForDeviceSwitch
                or OfficialExamErrors.Unresolved05AReconciliation
                or OfficialExamErrors.NoPending05AReconciliation
                or PublishGradesErrors.AlreadyPublished
                or PublishGradesErrors.IncompleteGrades
                or PublishGradesErrors.ShiftNotEnded
                or PublishGradesErrors.GradingNotFinalized
                or PublishGradesErrors.Unresolved05AReconciliation =>
                (StatusCodes.Status409Conflict, error),
            _ when error.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status422UnprocessableEntity, error["UNPROCESSABLE:".Length..].Trim()),
            _ when error.StartsWith("STORAGE_UNAVAILABLE:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status503ServiceUnavailable, error["STORAGE_UNAVAILABLE:".Length..].Trim()),
            _ when error is OfficialExamErrors.ExamSetNoQuestions =>
                (StatusCodes.Status422UnprocessableEntity, error),
            _ when error.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status400BadRequest, error["VALIDATION:".Length..].Trim()),
            _ when error.StartsWith("BAD_REQUEST:", StringComparison.OrdinalIgnoreCase) =>
                (StatusCodes.Status400BadRequest, error["BAD_REQUEST:".Length..].Trim()),
            _ => (StatusCodes.Status400BadRequest, error)
        };

        var (machineCode, currentDraftVersion, parsedDetail) = OfficialExamProblemHelper.ParseMachineCodeAndMetadata(detail);
        var (sanitizerCode, sanitizedDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(parsedDetail);
        machineCode ??= sanitizerCode;
        var cleanDetail = string.IsNullOrWhiteSpace(sanitizedDetail) ? parsedDetail : sanitizedDetail;
        var fallbackErrorType = error switch
        {
            _ when error.Contains("SHIFT_DURATION_SHORTER_THAN_BLUEPRINT", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/shift-duration-shorter-than-blueprint",
            _ when error.Contains("SECTION_LOCKED", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/section-locked",
            _ when error.Contains("SLOT_LOCKED", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/slot-locked",
            _ when error.Contains("DEVICE_MISMATCH", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/device-mismatch",
            _ when error.Contains("ACTIVE_SESSION_CONFLICT", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/active-session-conflict",
            _ when error.Contains("DEVICE_IN_USE_OTHER_TICKET", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/device-in-use-other-ticket",
            _ when error.Contains("TICKET_LOCKED", StringComparison.OrdinalIgnoreCase) =>
                "https://oralexam.fpt.edu.vn/errors/ticket-locked",
            _ => $"https://oralexam.fpt.edu.vn/errors/official-exam-workflow-{statusCode}"
        };
        var errorType = OfficialExamProblemHelper.BuildErrorTypeUri(machineCode, fallbackErrorType);

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status426UpgradeRequired => "Ứng dụng Kiosk cần được cập nhật.",
                StatusCodes.Status403Forbidden => "Thao tác bị từ chối.",
                StatusCodes.Status404NotFound => "Không tìm thấy tài nguyên.",
                StatusCodes.Status409Conflict => "Xung đột dữ liệu hoặc trạng thái tài nguyên.",
                StatusCodes.Status422UnprocessableEntity => "Không thể xử lý yêu cầu nghiệp vụ.",
                StatusCodes.Status503ServiceUnavailable => "Dịch vụ lưu trữ tạm thời không khả dụng.",
                _ => "Dữ liệu đầu vào không hợp lệ."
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

public sealed record OverrideExamScoreRequest
{
    public Guid? TicketId { get; init; }
    public Guid? SubmissionId { get; init; }
    public decimal? AuditedScore { get; init; }
    public string OverrideReason { get; init; } = string.Empty;
    public IReadOnlyList<OverrideCriterionScoreDto>? CriterionDetails { get; init; }
    public IReadOnlyList<OverrideCriterionScoreDto>? CriteriaScores { get; init; }
    public bool IsAuditConfirmation { get; set; }
    public IReadOnlyList<Guid>? AcceptedPronunciationIds { get; set; }
}

public sealed record ConfirmTicketAuditRequest(
    decimal? AuditedScore = null,
    string? OverrideReason = null,
    Guid? SubmissionId = null,
    IReadOnlyList<OverrideCriterionScoreDto>? CriterionDetails = null,
    IReadOnlyList<OverrideCriterionScoreDto>? CriteriaScores = null,
    IReadOnlyList<Guid>? AcceptedPronunciationIds = null,
    Guid? TicketId = null);

public sealed class CandidateRosterImportFormRequest
{
    public IFormFile? File { get; set; }
    public string? Mode { get; set; }
}

public sealed class TicketRosterImportFormRequest
{
    public IFormFile? File { get; set; }
}

public sealed record LockExamTicketRequest
{
    public Guid[]? AcceptedPronunciationIds { get; init; }
    public Guid? TicketId { get; init; }
}
