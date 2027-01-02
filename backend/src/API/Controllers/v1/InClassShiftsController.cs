using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using API.Common;
using OralExamination.Application.Features.InClassShifts.Commands.UpdateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.DeleteInClassShift;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using OralExamination.API.Configuration;
using OralExamination.API.Hubs;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Features.InClassShifts;
using OralExamination.Application.Features.InClassShifts.Commands.ActivateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.AdjustInClassSubmissionScore;
using OralExamination.Application.Features.InClassShifts.Commands.CloseInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.CreateInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.EnterInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.FinalizeInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Commands.FinishStudentInClassExam;
using OralExamination.Application.Features.InClassShifts.Commands.MarkInClassParticipantAbsent;
using OralExamination.Application.Features.InClassShifts.Commands.ReportInClassSecurityEvent;
using OralExamination.Application.Features.InClassShifts.Commands.ResumeInClassShift;
using OralExamination.Application.Features.InClassShifts.Commands.SetInClassParticipantHold;
using OralExamination.Application.Features.InClassShifts.Commands.SubmitInClassShiftAnswer;
using OralExamination.Application.Features.InClassShifts.DTOs;
using OralExamination.Application.Features.InClassShifts.Queries.ExportInClassShiftGrades;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftById;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftCurrentPassword;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftPoolStats;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSecurityAlerts;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftSubmissions;
using OralExamination.Application.Features.InClassShifts.Queries.GetInClassShiftsByClass;
using OralExamination.Application.Features.InClassShifts.Queries.GetMyInClassShifts;
using OralExamination.Application.Features.InClassShifts.Queries.GetNextInClassFollowUp;
using OralExamination.Application.Features.InClassShifts.Queries.GetStudentInClassSubmission;

namespace API.Controllers.v1;

/// <summary>
/// Controller quản lý phân hệ Ca thi trong Lớp & Mật khẩu TOTP xoay vòng 5 phút (MF-05 / R6).
/// Phân quyền RBAC nghiêm ngặt: Giảng viên phụ trách, Trưởng bộ môn, Admin và Sinh viên.
/// </summary>
[ApiController]
[Route("api/v1/in-class-shifts")]
[Authorize]
public class InClassShiftsController(
    ISender sender,
    IHubContext<InClassShiftHub, IInClassShiftClient>? inClassHubContext = null,
    IInClassShiftSecurityMonitor? securityMonitor = null) : ControllerBase
{
    [HttpPut("{id:guid}")]
    [HttpPut("/api/v1/lecturer/in-class-shifts/{id:guid}")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> UpdateShift(Guid id, [FromBody] UpdateInClassShiftRequest request, CancellationToken cancellationToken)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new UpdateInClassShiftCommand(actorId, id, request.ShiftName,
            request.StartTime, request.EndTime, request.Description, request.QuestionPoolMode,
            request.SelectedQuestionIds, request.TotalQuestionsPerStudent, request.HasFollowUp,
            request.MaxFollowUpQuestions, request.IsAutoPublishGrades, request.ExamDurationMinutes,
            request.SelectedDifficulties, request.SelectedCloIds, request.Sections,
            request.TypeAllocations, request.Blueprint), cancellationToken);
        return result.IsSuccess ? NoContent() : ShiftMutationProblem.Create(result.Error);
    }

    [HttpDelete("{id:guid}")]
    [HttpDelete("/api/v1/lecturer/in-class-shifts/{id:guid}")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> DeleteShift(Guid id, CancellationToken cancellationToken)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new DeleteInClassShiftCommand(actorId, id), cancellationToken);
        return result.IsSuccess ? NoContent() : ShiftMutationProblem.Create(result.Error);
    }

    [HttpGet("/api/v1/cloze-audio/{kind}/{answerId:guid}")]
    [Authorize(Roles = "student,lecturer")]
    public async Task<IActionResult> GetClozeAudio(string kind, Guid answerId,
        [FromServices] OralExamination.Application.Common.Interfaces.IApplicationDbContext db, CancellationToken ct)
    {
        var user = GetAuthenticatedUserId();
        if (user == Guid.Empty) return Unauthorized();
        var bytes = kind switch
        {
            "mock" => await db.MockExamAnswers.Where(a => a.Id == answerId && a.Session.StudentId == user)
                .Select(a => a.ClozeAudio).FirstOrDefaultAsync(ct),
            "class" => await db.InClassExamSubmissions.Where(a => a.Id == answerId &&
                (a.StudentId == user || a.Shift.LecturerId == user)).Select(a => a.ClozeAudio).FirstOrDefaultAsync(ct),
            _ => null
        };
        if (bytes is null) return NotFound();
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        return File(bytes, "audio/" + OralExamination.Application.Common.WebCloze.FileName(bytes).Split('.')[1]);
    }

    private Guid GetAuthenticatedUserId()
    {
        var claim = User?.FindFirst(ClaimTypes.NameIdentifier)?.Value
            ?? User?.FindFirst("sub")?.Value;

        if (Guid.TryParse(claim, out var id))
        {
            return id;
        }

        return Guid.Empty;
    }

    private string? ResolveClientIpAddress() =>
        IInClassShiftSecurityMonitor.SanitizeAuditIpAddress(
            HttpContext?.Connection?.RemoteIpAddress?.ToString());

    private async Task<string?> ResolveClientDeviceIdAsync(
        string? explicitDeviceId,
        CancellationToken cancellationToken,
        bool allowBodyFallback = true)
    {
        if (!string.IsNullOrWhiteSpace(explicitDeviceId))
        {
            return explicitDeviceId.Trim();
        }

        var request = HttpContext?.Request;
        if (request is null)
        {
            return null;
        }

        var headerDeviceId = request.Headers["X-Device-Id"].FirstOrDefault()
            ?? request.Headers["X-In-Class-Device-Id"].FirstOrDefault()
            ?? request.Headers["X-Client-Device-Id"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(headerDeviceId))
        {
            return headerDeviceId.Trim();
        }

        var queryDeviceId = request.Query["deviceId"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(queryDeviceId))
        {
            return queryDeviceId.Trim();
        }

        const int maxDeviceFallbackBodyBytes = 65_536;
        if (!allowBodyFallback ||
            request.ContentLength is 0 or > maxDeviceFallbackBodyBytes ||
            request.Body is null ||
            !request.Body.CanRead)
        {
            return null;
        }

        var mayContainJsonBody = request.ContentLength is > 0 ||
            request.ContentType?.Contains("json", StringComparison.OrdinalIgnoreCase) == true;
        if (!mayContainJsonBody)
        {
            return null;
        }

        HttpRequestRewindExtensions.EnableBuffering(request);
        if (request.Body.CanSeek && request.Body.Position > 0)
        {
            request.Body.Position = 0;
        }

        try
        {
            using var reader = new System.IO.StreamReader(
                request.Body,
                System.Text.Encoding.UTF8,
                detectEncodingFromByteOrderMarks: true,
                bufferSize: 1024,
                leaveOpen: true);
            var buffer = new char[maxDeviceFallbackBodyBytes + 1];
            var totalChars = 0;
            while (totalChars < buffer.Length)
            {
                var read = await reader.ReadAsync(
                    buffer.AsMemory(totalChars, buffer.Length - totalChars),
                    cancellationToken);
                if (read == 0)
                {
                    break;
                }

                totalChars += read;
            }

            if (totalChars == 0 || totalChars > maxDeviceFallbackBodyBytes)
            {
                return null;
            }

            var rawBody = new string(buffer, 0, totalChars);
            if (string.IsNullOrWhiteSpace(rawBody))
            {
                return null;
            }

            using var doc = JsonDocument.Parse(rawBody);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (string.Equals(prop.Name, "deviceId", StringComparison.OrdinalIgnoreCase) &&
                        prop.Value.ValueKind == JsonValueKind.String)
                    {
                        var bodyDeviceId = prop.Value.GetString();
                        if (!string.IsNullOrWhiteSpace(bodyDeviceId))
                        {
                            return bodyDeviceId.Trim();
                        }
                    }
                }
            }
        }
        catch (JsonException)
        {
            // Bỏ qua nếu body không phải JSON hợp lệ
        }
        finally
        {
            if (request.Body.CanSeek)
            {
                request.Body.Position = 0;
            }
        }

        return null;
    }

    private async Task BroadcastSecurityAlertAsync(Guid shiftId, InClassSecurityAlertDto alert)
    {
        if (inClassHubContext is null)
        {
            return;
        }

        try
        {
            await inClassHubContext.Clients
                .Group(InClassShiftHub.StaffGroupName(shiftId))
                .InClassSecurityAlert(alert);
        }
        catch
        {
            // Không chặn phản hồi HTTP nếu kết nối SignalR MF-05 tạm thời gián đoạn
        }
    }

    private async Task BroadcastPendingSecurityAlertsAsync(Guid shiftId)
    {
        var pending = securityMonitor?.DrainPendingBroadcastAlerts(shiftId);
        if (inClassHubContext is null || pending is null || pending.Count == 0)
        {
            return;
        }

        foreach (var alert in pending)
        {
            await BroadcastSecurityAlertAsync(shiftId, alert);
        }
    }

    /// <summary>
    /// Giảng viên xem thống kê câu hỏi hợp lệ (APPROVED + active) theo ngân hàng môn và từng CLO đang hoạt động trước khi tạo ca kiểm tra trên lớp (MF-05 RC-3).
    /// </summary>
    [HttpGet("pool-stats")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/pool-stats")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassShiftPoolStatsResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetPoolStats(
        [FromQuery] Guid classId,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new GetInClassShiftPoolStatsQuery(userId, classId), cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error == InClassShiftErrors.LecturerNotAuthorized)
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status403Forbidden
                }, result.Error));
            }

            if (result.Error == InClassShiftErrors.ClassNotFound)
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Not Found",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status404NotFound
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Bad Request",
                Detail = cleanDetail,
                Status = StatusCodes.Status400BadRequest
            }, result.Error));
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên tạo ca thi mới cho lớp học phần (MF-05).
    /// </summary>
    [HttpPost]
    [HttpPost("/api/v1/lecturer/in-class-shifts")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassExamShiftResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> CreateShift(
        [FromBody] CreateInClassShiftRequest request,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new CreateInClassShiftCommand(
            userId,
            request.ClassId,
            request.ShiftName,
            request.StartTime,
            request.EndTime,
            request.Description,
            request.QuestionPoolMode ?? InClassShiftPoolConfig.AllCourseBank,
            request.SelectedQuestionIds,
            request.TotalQuestionsPerStudent ?? 1,
            request.HasFollowUp ?? false,
            request.MaxFollowUpQuestions ?? 2,
            request.IsAutoPublishGrades ?? false,
            request.ExamDurationMinutes ?? 20,
            request.SelectedDifficulties,
            request.SelectedCloIds,
            request.Sections,
            request.TypeAllocations, request.Blueprint ?? []
        );

        var result = await sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error == InClassShiftErrors.LecturerNotAuthorized)
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status403Forbidden
                }, result.Error));
            }

            if (InClassShiftErrors.IsUnprocessablePoolError(result.Error))
            {
                return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Unprocessable Entity",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status422UnprocessableEntity
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Bad Request",
                Detail = cleanDetail,
                Status = StatusCodes.Status400BadRequest
            }, result.Error));
        }

        return CreatedAtAction(nameof(GetShiftById), new { id = result.Value.Id }, result.Value);
    }

    /// <summary>
    /// Giảng viên kích hoạt ca kiểm tra để chiếu mã OTP và cho sinh viên vào làm bài.
    /// </summary>
    [HttpPost("{id}/activate")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id}/activate")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassExamShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> ActivateShift(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new ActivateInClassShiftCommand(userId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error == InClassShiftErrors.LecturerNotAuthorized)
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status403Forbidden
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Bad Request",
                Detail = cleanDetail,
                Status = StatusCodes.Status400BadRequest
            }, result.Error));
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên đóng ca đang chờ hoặc đang mở. Sinh viên không vào ca hoặc nộp bài được nữa.
    /// </summary>
    [HttpPost("{id}/close")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id}/close")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(CloseInClassShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> CloseShift(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new CloseInClassShiftCommand(userId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error == InClassShiftErrors.LecturerNotAuthorized)
            {
                return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Forbidden",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status403Forbidden
                }, result.Error));
            }

            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Bad Request",
                Detail = cleanDetail,
                Status = StatusCodes.Status400BadRequest
            }, result.Error));
        }

        securityMonitor?.ClearShiftHolds(id);

        if (inClassHubContext is not null)
        {
            try
            {
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.AudienceGroupName(id))
                    .InClassShiftClosed(new
                    {
                        shiftId = result.Value.ShiftId,
                        shiftName = result.Value.ShiftName,
                        status = result.Value.Status,
                        closedAtUtc = DateTime.UtcNow,
                        reason = "MANUAL_CLOSE"
                    });
            }
            catch
            {
                // Không chặn phản hồi HTTP nếu kết nối SignalR MF-05 tạm thời gián đoạn
            }
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên lấy toàn bộ danh sách các ca kiểm tra trên lớp thuộc các lớp học phần đang tham gia.
    /// </summary>
    [HttpGet("my")]
    [HttpGet("/api/v1/student/in-class-shifts/my")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(IReadOnlyList<InClassExamShiftResponse>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetMyShifts(CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new GetMyInClassShiftsQuery(studentId), cancellationToken);
        if (!result.IsSuccess)
        {
            return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Bad Request",
                Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                Status = StatusCodes.Status400BadRequest
            }, result.Error));
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Xem thông tin chi tiết ca thi kèm danh sách sinh viên tham gia và bài nộp.
    /// </summary>
    [HttpGet("{id:guid}")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id:guid}")]
    [HttpGet("/api/v1/student/in-class-shifts/{id:guid}")]
    [Authorize(Roles = "lecturer,department_head,student")]
    [ProducesResponseType(typeof(InClassShiftDetailResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetShiftById(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var query = new GetInClassShiftByIdQuery(userId, id);
        var result = await sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(result.Error);
            if (result.Error == InClassShiftErrors.ShiftNotFound)
            {
                return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Not Found",
                    Detail = cleanDetail,
                    Status = StatusCodes.Status404NotFound
                }, result.Error));
            }

            return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Forbidden",
                Detail = cleanDetail,
                Status = StatusCodes.Status403Forbidden
            }, result.Error));
        }

        return Ok(result.Value);
    }

    private IActionResult MapShiftFailure(string? error)
    {
        var cleanDetail = ApiErrorMessageSanitizer.CleanDetail(error);
        if (!string.IsNullOrWhiteSpace(error) &&
            (error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
             error == InClassShiftErrors.ShiftNotFound ||
             error == InClassShiftErrors.ClassNotFound ||
             error == InClassShiftErrors.SubmissionNotFound))
        {
            return NotFound(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Not Found",
                Detail = cleanDetail,
                Status = StatusCodes.Status404NotFound
            }, error));
        }

        if (!string.IsNullOrWhiteSpace(error) &&
            (error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ||
             error == InClassShiftErrors.LecturerNotAuthorized ||
             error == InClassShiftErrors.StudentNotEnrolled ||
             error == InClassShiftErrors.ShiftLocked))
        {
            return StatusCode(StatusCodes.Status403Forbidden, Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Forbidden",
                Detail = cleanDetail,
                Status = StatusCodes.Status403Forbidden
            }, error));
        }

        if (!string.IsNullOrWhiteSpace(error) &&
            error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase))
        {
            return Conflict(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Conflict",
                Detail = cleanDetail,
                Status = StatusCodes.Status409Conflict
            }, error));
        }

        if (InClassShiftErrors.IsUnprocessablePoolError(error))
        {
            return UnprocessableEntity(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
            {
                Title = "Unprocessable Entity",
                Detail = cleanDetail,
                Status = StatusCodes.Status422UnprocessableEntity
            }, error));
        }

        return BadRequest(Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
        {
            Title = "Bad Request",
            Detail = cleanDetail,
            Status = StatusCodes.Status400BadRequest
        }, error));
    }

    /// <summary>
    /// Giảng viên lấy mật khẩu OTP xoay vòng 5 phút hiện tại để chiếu lên màn hình lớp học.
    /// </summary>
    [HttpGet("{id}/current-password")]
    [HttpGet("{id}/active-password")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id}/current-password")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id}/active-password")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(ActiveShiftPasswordResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetCurrentPassword(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var query = new GetInClassShiftCurrentPasswordQuery(userId, id);
        var result = await sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên xem danh sách các bài nộp và điểm số AI của ca thi.
    /// </summary>
    [HttpGet("{id}/submissions")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id}/submissions")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(IReadOnlyList<InClassExamSubmissionResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSubmissions(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var query = new GetInClassShiftSubmissionsQuery(userId, id);
        var result = await sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên đánh dấu sinh viên vắng mặt (ABSENT) trong ca thi đang mở hoặc đã đóng (trước khi chốt sổ).
    /// </summary>
    [HttpPost("{id:guid}/participants/{studentId:guid}/absent")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id:guid}/participants/{studentId:guid}/absent")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassShiftParticipantResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> MarkParticipantAbsent(
        [FromRoute] Guid id,
        [FromRoute] Guid studentId,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new MarkInClassParticipantAbsentCommand(userId, id, studentId), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        securityMonitor?.ClearParticipantHold(id, studentId);
        return Ok(result.Value);
    }

    public sealed record SuspendRequest(string Reason);

    [HttpPost("{id:guid}/participants/{studentId:guid}/suspend")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id:guid}/participants/{studentId:guid}/suspend")]
    [Authorize(Roles = "lecturer")]
    public async Task<IActionResult> SuspendParticipant(Guid id, Guid studentId,
        [FromBody] SuspendRequest body, CancellationToken cancellationToken)
    {
        var actor = GetAuthenticatedUserId();
        if (actor == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new MarkInClassParticipantAbsentCommand(
            actor, id, studentId, Suspend: true, Reason: body.Reason), cancellationToken);
        if (!result.IsSuccess) return MapShiftFailure(result.Error);
        if (inClassHubContext is not null)
        {
            try
            {
                await inClassHubContext.Clients.Group(InClassShiftHub.StudentGroupName(id, studentId))
                    .InClassParticipantSuspended(new { shiftId = id });
            }
            catch (Exception)
            {
                // The persisted status is authoritative. Clients also check it on reconnect.
            }
        }
        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên phụ trách lớp tạm khóa hoặc mở khóa thủ công bài làm của một sinh viên trong ca thi để xác minh tại lớp (MF-05 CT-7).
    /// </summary>
    [HttpPost("{id:guid}/participants/{studentId:guid}/hold")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id:guid}/participants/{studentId:guid}/hold")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassParticipantHoldStateDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> SetParticipantHold(
        [FromRoute] Guid id,
        [FromRoute] Guid studentId,
        [FromBody] SetInClassParticipantHoldRequest request,
        CancellationToken cancellationToken)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new SetInClassParticipantHoldCommand(
                actorId,
                id,
                studentId,
                request.IsOnHold,
                request.Reason,
                ResolveClientIpAddress()),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        if (inClassHubContext is not null)
        {
            try
            {
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.StudentGroupName(id, studentId))
                    .InClassParticipantHoldChanged(result.Value);
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.StaffGroupName(id))
                    .InClassParticipantHoldChanged(result.Value);
            }
            catch
            {
                // Không chặn phản hồi HTTP nếu kết nối SignalR MF-05 tạm thời gián đoạn
            }
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên phụ trách lớp / Trưởng bộ môn lấy danh sách cảnh báo an ninh của ca kiểm tra trên lớp (MF-05 CT-7).
    /// </summary>
    [HttpGet("{id:guid}/security-alerts")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id:guid}/security-alerts")]
    [Authorize(Roles = "lecturer,department_head")]
    [ProducesResponseType(typeof(IReadOnlyList<InClassSecurityAlertDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSecurityAlerts(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var actorId = GetAuthenticatedUserId();
        if (actorId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new GetInClassShiftSecurityAlertsQuery(actorId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên báo cáo sự kiện đổi tab / mất focus trong lúc làm bài ca kiểm tra trên lớp (chỉ cảnh báo cho GV, không tự khóa bài).
    /// </summary>
    [HttpPost("{id:guid}/security-events")]
    [HttpPost("/api/v1/student/in-class-shifts/{id:guid}/security-events")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ReportSecurityEvent(
        [FromRoute] Guid id,
        [FromBody] ReportInClassSecurityEventRequest? request,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var effectiveRequest = request ?? new ReportInClassSecurityEventRequest();
        var result = await sender.Send(
            new ReportInClassSecurityEventCommand(
                studentId,
                id,
                effectiveRequest.EventType,
                effectiveRequest.FocusLossCount,
                effectiveRequest.AwayDurationSeconds,
                ResolveClientIpAddress()),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        if (result.Value.Alert is not null)
        {
            await BroadcastSecurityAlertAsync(id, result.Value.Alert);
        }

        return Ok(new
        {
            recorded = result.Value.Recorded,
            alertTriggered = result.Value.AlertTriggered,
            occurrenceCount = result.Value.OccurrenceCount
        });
    }

    /// <summary>
    /// Giảng viên xuất bảng điểm ca kiểm tra trên lớp ra tệp Excel (.xlsx).
    /// </summary>
    [HttpGet("{id:guid}/export")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/{id:guid}/export")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ExportShiftGrades(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new ExportInClassShiftGradesQuery(userId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return File(result.Value.FileContents, result.Value.ContentType, result.Value.FileName);
    }

    /// <summary>
    /// Giảng viên hậu kiểm điểm thành phần, nhập nhận xét và điều chỉnh điểm.
    /// </summary>
    [HttpPut("{id}/submissions/{submissionId}/grade")]
    [HttpPut("{id}/submissions/{submissionId}/audit")]
    [HttpPut("submissions/{submissionId}/adjust-score")]
    [HttpPut("/api/v1/lecturer/in-class-shifts/{id}/submissions/{submissionId}/grade")]
    [HttpPut("/api/v1/lecturer/in-class-shifts/{id}/submissions/{submissionId}/audit")]
    [HttpPut("/api/v1/lecturer/in-class-shifts/submissions/{submissionId}/adjust-score")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(InClassExamSubmissionResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> AdjustSubmissionScore(
        [FromRoute] Guid id,
        [FromRoute] Guid submissionId,
        [FromBody] AdjustSubmissionScoreRequest request,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new AdjustInClassSubmissionScoreCommand(
            userId,
            submissionId,
            request.EffectiveFinalScore,
            request.EffectiveNotes,
            ShiftId: id != Guid.Empty ? id : null
        );

        var result = await sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        if (inClassHubContext is not null)
        {
            try
            {
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.StaffGroupName(result.Value.ShiftId))
                    .InClassSubmissionGraded(result.Value);
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.StudentGroupName(result.Value.ShiftId, result.Value.StudentId))
                    .InClassSubmissionGraded(new
                    {
                        shiftId = result.Value.ShiftId,
                        submissionId = result.Value.Id,
                        status = result.Value.Status
                    });
            }
            catch
            {
                // Không chặn phản hồi HTTP nếu kết nối SignalR tạm thời gián đoạn
            }
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Giảng viên chốt bảng điểm ca thi, kích hoạt One-Way Lock khóa 1 chiều dữ liệu.
    /// </summary>
    [HttpPost("{id}/finalize-grades")]
    [HttpPost("/api/v1/lecturer/in-class-shifts/{id}/finalize-grades")]
    [Authorize(Roles = "lecturer")]
    [ProducesResponseType(typeof(FinalizeInClassGradesResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> FinalizeGrades(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var command = new FinalizeInClassShiftGradesCommand(userId, id);
        var result = await sender.Send(command, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        securityMonitor?.ClearShiftHolds(id);

        if (inClassHubContext is not null)
        {
            try
            {
                await inClassHubContext.Clients
                    .Group(InClassShiftHub.AudienceGroupName(id))
                    .InClassShiftGradesFinalized(result.Value);
            }
            catch
            {
                // Không chặn phản hồi HTTP nếu kết nối SignalR MF-05 tạm thời gián đoạn
            }
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy danh sách ca thi của một lớp học phần.
    /// </summary>
    [HttpGet("by-class/{classId}")]
    [HttpGet("/api/v1/lecturer/in-class-shifts/by-class/{classId}")]
    [HttpGet("/api/v1/student/in-class-shifts/by-class/{classId}")]
    [Authorize(Roles = "lecturer,department_head,student")]
    [ProducesResponseType(typeof(IReadOnlyList<InClassExamShiftResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetShiftsByClass(
        [FromRoute] Guid classId,
        CancellationToken cancellationToken)
    {
        var userId = GetAuthenticatedUserId();
        if (userId == Guid.Empty)
        {
            return Unauthorized();
        }

        var query = new GetInClassShiftsByClassQuery(userId, classId);
        var result = await sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên nhập mã OTP 6 ký tự để tham gia vào ca thi lớp học.
    /// </summary>
    [HttpPost("{id}/enter")]
    [HttpPost("{id}/join")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/enter")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/join")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(JoinInClassShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status422UnprocessableEntity)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> EnterShift(
        [FromRoute] Guid id,
        [FromBody] EnterInClassShiftRequest request,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var deviceId = await ResolveClientDeviceIdAsync(request.DeviceId, cancellationToken, allowBodyFallback: false);
        var command = new EnterInClassShiftCommand(
            studentId,
            id,
            request.OtpCode,
            deviceId,
            ResolveClientIpAddress());
        var result = await sender.Send(command, cancellationToken);
        await BroadcastPendingSecurityAlertsAsync(id);

        if (!result.IsSuccess)
        {
            if (result.Error == InClassShiftErrors.InvalidOtp ||
                string.Equals(
                    ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error).ErrorCode,
                    InClassShiftErrors.InvalidOtpCode,
                    StringComparison.OrdinalIgnoreCase))
            {
                var problem = Mf03ProblemHelper.WithSpecificErrorCode(new ProblemDetails
                {
                    Title = "Unauthorized",
                    Detail = ApiErrorMessageSanitizer.CleanDetail(result.Error),
                    Status = StatusCodes.Status401Unauthorized
                }, result.Error);
                problem.Extensions["errorCode"] = InClassShiftErrors.InvalidOtpCode;
                return Unauthorized(problem);
            }

            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên vào lại phòng sau sự cố (đóng tab / crash) — không cần OTP; đồng hồ cá nhân vẫn chạy.
    /// </summary>
    [HttpPost("{id}/resume")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/resume")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(JoinInClassShiftResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ResumeShift(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var deviceId = await ResolveClientDeviceIdAsync(explicitDeviceId: null, cancellationToken);
        var result = await sender.Send(
            new ResumeInClassShiftCommand(studentId, id, deviceId, ResolveClientIpAddress()),
            cancellationToken);
        await BroadcastPendingSecurityAlertsAsync(id);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên kết thúc phiên làm bài — khóa quyền vào lại ca.
    /// </summary>
    [HttpPost("{id}/finish")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/finish")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(FinishStudentInClassExamResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> FinishExam(
        [FromRoute] Guid id,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(new FinishStudentInClassExamCommand(studentId, id), cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    [HttpPut("/api/v1/student/in-class-shifts/{id:guid}/writing-drafts/{questionId:guid}")]
    [Authorize(Roles = "student")]
    public async Task<IActionResult> SaveWritingDraft(Guid id, Guid questionId,
        [FromBody] WritingDraftRequest request, CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty) return Unauthorized();
        var result = await sender.Send(new SubmitInClassShiftAnswerCommand(
            studentId, id, questionId, request.Text ?? string.Empty, InputModality: "TEXT", SaveWritingDraft: true), cancellationToken);
        if (!result.IsSuccess) return MapShiftFailure(result.Error);
        return NoContent();
    }

    [HttpPost("{id}/submit-answer")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/submit-answer")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(SubmitInClassAnswerResponse), StatusCodes.Status202Accepted)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> SubmitAnswer(
        [FromRoute] Guid id,
        [FromBody] SubmitInClassAnswerRequest request,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var effectiveTranscript = !string.IsNullOrWhiteSpace(request.TranscriptText)
            ? request.TranscriptText
            : (request.Transcript ?? string.Empty);

        var command = new SubmitInClassShiftAnswerCommand(
            studentId,
            id,
            request.QuestionId,
            effectiveTranscript,
            request.IsFollowUp ?? false,
            request.ParentSubmissionId,
            request.FollowUpIndex ?? 0,
            request.QuestionItemId,
            request.InputModality,
            request.ClozeAudio
        );

        var result = await sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Accepted(result.Value);
    }

    /// <summary>
    /// Sinh câu hỏi phụ (Follow-up) theo ngữ cảnh câu trả lời chính khi Giảng viên bật HasFollowUp cho ca thi trên lớp (MF-05, Zero-R2).
    /// </summary>
    [HttpPost("{id}/submissions/{submissionId}/next-followup")]
    [HttpPost("/api/v1/student/in-class-shifts/{id}/submissions/{submissionId}/next-followup")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(InClassNextFollowUpResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetNextFollowUp(
        [FromRoute] Guid id,
        [FromRoute] Guid submissionId,
        CancellationToken cancellationToken)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var result = await sender.Send(
            new GetNextInClassFollowUpQuery(studentId, id, submissionId),
            cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên xem lại bài làm của mình trong ca thi (hỗ trợ lọc theo questionId và followUpIndex).
    /// </summary>
    [HttpGet("{id}/my-submission")]
    [HttpGet("/api/v1/student/in-class-shifts/{id}/my-submission")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(InClassExamSubmissionResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetMySubmission(
        [FromRoute] Guid id,
        [FromQuery] Guid? questionId = null,
        [FromQuery] int? followUpIndex = null,
        [FromQuery] Guid? questionItemId = null,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var query = new GetStudentInClassSubmissionQuery(studentId, id, questionId, followUpIndex, questionItemId);
        var result = await sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapShiftFailure(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Sinh viên xem toàn bộ danh sách các lượt nộp bài (N câu chính + các lượt follow-up) của chính mình trong ca thi.
    /// </summary>
    [HttpGet("{id}/my-submissions")]
    [HttpGet("{id}/results")]
    [HttpGet("/api/v1/student/in-class-shifts/{id}/my-submissions")]
    [HttpGet("/api/v1/student/in-class-shifts/{id}/results")]
    [Authorize(Roles = "student")]
    [ProducesResponseType(typeof(IReadOnlyList<InClassExamSubmissionResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetMySubmissions(
        [FromRoute] Guid id,
        CancellationToken cancellationToken = default)
    {
        var studentId = GetAuthenticatedUserId();
        if (studentId == Guid.Empty)
        {
            return Unauthorized();
        }

        var shiftDetailResult = await sender.Send(new GetInClassShiftByIdQuery(studentId, id), cancellationToken);
        if (!shiftDetailResult.IsSuccess)
        {
            return MapShiftFailure(shiftDetailResult.Error);
        }

        var assignedIds = shiftDetailResult.Value.Participants
            .FirstOrDefault(p => p.StudentId == studentId)?.AssignedQuestionIds;
        var assignedOrder = new Dictionary<Guid, int>();
        if (assignedIds is not null)
        {
            for (var index = 0; index < assignedIds.Count; index++)
            {
                assignedOrder.TryAdd(assignedIds[index], index);
            }
        }

        var orderedSubmissions = shiftDetailResult.Value.Submissions
            .OrderBy(s => assignedOrder.TryGetValue(s.QuestionId, out var qIdx) ? qIdx : int.MaxValue)
            .ThenBy(s => s.QuestionItemOrderIndex ?? 0)
            .ThenBy(s => s.IsFollowUp ? 1 : 0)
            .ThenBy(s => s.FollowUpIndex)
            .ThenBy(s => s.SubmittedAt)
            .ToList();

        return Ok(orderedSubmissions);
    }
    [Authorize(Roles = "student")]
    [HttpPost("/api/v1/student/in-class-shifts/{id:guid}/parts/{number:int}/advance")]
    public async Task<IActionResult> AdvancePart(Guid id, int number, CancellationToken cancellationToken)
    {
        var result = await sender.Send(new OralExamination.Application.Features.AdvanceExamPart(
            id, GetAuthenticatedUserId(), number, true), cancellationToken);
        return result.IsSuccess ? Ok(new { remainingSeconds = result.Value })
            : Problem(statusCode: 409, detail: result.Error);
    }
}

public sealed record CreateInClassShiftRequest(
    Guid ClassId,
    string ShiftName,
    DateTime StartTime,
    DateTime EndTime,
    string? Description = null,
    string? QuestionPoolMode = "ALL_COURSE_BANK",
    IReadOnlyList<Guid>? SelectedQuestionIds = null,
    int? TotalQuestionsPerStudent = 1,
    bool? HasFollowUp = false,
    int? MaxFollowUpQuestions = 2,
    bool? IsAutoPublishGrades = false,
    int? ExamDurationMinutes = 20,
    IReadOnlyList<string>? SelectedDifficulties = null,
    IReadOnlyList<Guid>? SelectedCloIds = null,
    IReadOnlyList<ResultSectionInput>? Sections = null,
    IReadOnlyList<InClassShiftTypeAllocationInput>? TypeAllocations = null, IReadOnlyList<ClassPart>? Blueprint = null
);

public sealed record EnterInClassShiftRequest(string OtpCode, string? DeviceId = null);

public sealed record ReportInClassSecurityEventRequest(
    string EventType = "FOCUS_LOSS",
    int FocusLossCount = 1,
    int AwayDurationSeconds = 0
);

public sealed record SetInClassParticipantHoldRequest(
    bool IsOnHold,
    string? Reason = null
);

public sealed record UpdateInClassShiftRequest(
    string ShiftName, DateTime StartTime, DateTime EndTime, string? Description = null,
    string QuestionPoolMode = "ALL_COURSE_BANK", IReadOnlyList<Guid>? SelectedQuestionIds = null,
    int TotalQuestionsPerStudent = 1, bool HasFollowUp = false, int MaxFollowUpQuestions = 2,
    bool IsAutoPublishGrades = false, int ExamDurationMinutes = 20,
    IReadOnlyList<string>? SelectedDifficulties = null, IReadOnlyList<Guid>? SelectedCloIds = null,
    IReadOnlyList<ResultSectionInput>? Sections = null,
    IReadOnlyList<InClassShiftTypeAllocationInput>? TypeAllocations = null, IReadOnlyList<ClassPart>? Blueprint = null);

public sealed record WritingDraftRequest(string? Text);

public sealed record SubmitInClassAnswerRequest(
    Guid QuestionId,
    string TranscriptText = "",
    bool? IsFollowUp = false,
    Guid? ParentSubmissionId = null,
    int? FollowUpIndex = 0,
    string? Transcript = null,
    Guid? QuestionItemId = null,
    string? InputModality = null,
    byte[]? ClozeAudio = null
);

public sealed record AdjustSubmissionScoreRequest(
    decimal? FinalScore = null,
    string? LecturerNotes = null,
    decimal? AdjustedScore = null,
    decimal? LecturerScore = null,
    string? OverrideReason = null,
    string? LecturerComment = null)
{
    public decimal EffectiveFinalScore => FinalScore ?? AdjustedScore ?? LecturerScore ?? 0m;
    public string? EffectiveNotes => !string.IsNullOrWhiteSpace(LecturerNotes)
        ? LecturerNotes
        : !string.IsNullOrWhiteSpace(OverrideReason)
            ? OverrideReason
            : LecturerComment;

}
