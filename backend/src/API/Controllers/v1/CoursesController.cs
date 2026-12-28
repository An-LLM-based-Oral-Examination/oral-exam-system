using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.AcademicHierarchy.Commands.AssignDepartmentHead;
using OralExamination.Application.Features.AcademicHierarchy.Commands.AssignLecturersToCourse;
using OralExamination.Application.Features.AcademicHierarchy.DTOs;
using OralExamination.Application.Features.AcademicHierarchy.Queries.GetCourseLecturers;
using OralExamination.Application.Features.Courses.Commands.CreateCourse;
using OralExamination.Application.Features.Courses.Commands.UpdateCourse;
using OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Application.Features.Courses.Queries.GetCourseConfiguration;

namespace API.Controllers.v1;

/// <summary>
/// Controller quản trị môn học và cấu hình môn học (Dynamic Configurations) do Trưởng Bộ Môn / Admin thiết lập.
/// </summary>
[ApiController]
[Route("api/v1/courses")]
[Route("api/v1/academic/courses")]
[Authorize]
public class CoursesController : ControllerBase
{
    private readonly ISender _sender;

    public CoursesController(ISender sender)
    {
        _sender = sender;
    }

    /// <summary>
    /// Lấy danh sách toàn bộ các môn học đang hoạt động (phục vụ Student Portal & chọn môn luyện tập MF-01).
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetCourses(
        [FromQuery] bool includeInactive = false,
        [FromQuery] Guid? semesterId = null,
        CancellationToken cancellationToken = default)
    {
        // Sinh viên và người dùng thông thường tuyệt đối không được phép xem môn học inactive
        var effectiveIncludeInactive = includeInactive && User?.IsInRole("admin") == true;
        var query = new OralExamination.Application.Features.Courses.Queries.GetCourses.GetCoursesQuery(effectiveIncludeInactive, semesterId);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var problem = new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Yêu cầu không hợp lệ",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            };
            problem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status400BadRequest);
            return BadRequest(problem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy danh sách môn học dành riêng cho Quản trị viên (Admin), bao gồm cả môn tạm khóa / inactive.
    /// </summary>
    [Authorize(Roles = "admin")]
    [HttpGet("/api/v1/admin/courses")]
    public async Task<IActionResult> GetAdminCourses(
        [FromQuery] bool includeInactive = true,
        [FromQuery] Guid? semesterId = null,
        CancellationToken cancellationToken = default)
    {
        var query = new OralExamination.Application.Features.Courses.Queries.GetCourses.GetCoursesQuery(includeInactive, semesterId);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var problem = new ProblemDetails
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Yêu cầu không hợp lệ",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            };
            problem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status400BadRequest);
            return BadRequest(problem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Quản trị viên (Admin) tạo mới môn học trong chuỗi phân cấp học thuật R5.
    /// </summary>
    [Authorize(Roles = "admin")]
    [HttpPost]
    [HttpPost("/api/v1/admin/courses")]
    public async Task<IActionResult> CreateCourse(
        [FromBody] CreateCourseRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var command = new CreateCourseCommand(
            request.Code,
            request.Name,
            request.Credits,
            request.Description,
            request.DepartmentHeadUserId,
            request.MaxMockExamsPerDay,
            request.MockExamDurationMinutes,
            request.MockExamTotalQuestions,
            request.IsActive,
            request.SemesterId,
            GetCurrentUserId(),
            request.AcademicProgramId,
            request.MaxLivePracticePerDay);

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return MapCourseProblem(result.Error);
        }

        return StatusCode(StatusCodes.Status201Created, result.Value);
    }

    /// <summary>
    /// Quản trị viên (Admin) cập nhật thông tin môn học trong chuỗi phân cấp học thuật R5.
    /// </summary>
    [Authorize(Roles = "admin")]
    [HttpPut("{id:guid}")]
    [HttpPut("/api/v1/admin/courses/{id:guid}")]
    public async Task<IActionResult> UpdateCourse(
        Guid id,
        [FromBody] UpdateCourseRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var command = new UpdateCourseCommand(
            id,
            request.Code,
            request.Name,
            request.Credits,
            request.Description,
            request.DepartmentHeadUserId,
            request.MaxMockExamsPerDay,
            request.MockExamDurationMinutes,
            request.MockExamTotalQuestions,
            request.IsActive,
            request.SemesterId,
            GetCurrentUserId(),
            request.AcademicProgramId,
            request.MaxLivePracticePerDay,
            request.ClearMaxLivePracticePerDay);

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return MapCourseProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Cập nhật cấu hình động của môn học (Mở quyền cho Trưởng Bộ Môn / Admin).
    /// Trưởng Bộ Môn cấu hình tính năng hỏi chuyên sâu, thời gian đệm và cấu trúc đề.
    /// Riêng hạn ngạch thi thử (MaxMockExamsPerDay) chỉ được phép cấu hình bởi Quản trị viên (Admin).
    /// </summary>
    [Authorize(Roles = "department_head,admin")]
    [HttpPut("{id:guid}/configurations")]
    [HttpPut("{id:guid}/exam-config")]
    public async Task<IActionResult> UpdateConfiguration(
        Guid id,
        [FromBody] UpdateCourseConfigRequestDto request,
        CancellationToken cancellationToken = default)
    {
        if (User?.IsInRole("lecturer") == true && User?.IsInRole("admin") != true && User?.IsInRole("department_head") != true)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Không có quyền truy cập",
                Detail = "Giảng viên không có quyền cấu hình tham số môn học.",
                Type = "https://tools.ietf.org/html/rfc7807"
            });
        }

        // R2 Check: Hạn ngạch thi thử (MaxMockExamsPerDay) và luyện Live (MaxLivePracticePerDay) chỉ được phép cấu hình bởi Admin
        if ((request.MaxMockExamsPerDay.HasValue || request.MaxLivePracticePerDay.HasValue || request.ClearMaxLivePracticePerDay)
            && (User?.IsInRole("admin") != true))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Không có quyền truy cập",
                Detail = "Chỉ Quản trị viên mới có quyền cấu hình hạn ngạch thi thử hoặc luyện phỏng vấn trực tiếp.",
                Type = "https://tools.ietf.org/html/rfc7807"
            });
        }

        var actorRole = GetActorRoleWithId();

        var command = new UpdateCourseConfigurationCommand(
            id,
            request.TranscriptBufferSeconds,
            request.MaxFollowUpQuestions,
            request.HasFollowUp,
            request.ExamInputMode
        )
        {
            MaxMockExamsPerDay = request.MaxMockExamsPerDay,
            MaxLivePracticePerDay = request.MaxLivePracticePerDay,
            ClearMaxLivePracticePerDay = request.ClearMaxLivePracticePerDay,
            MockExamDurationMinutes = request.MockExamDurationMinutes,
            MockExamTotalQuestions = request.MockExamTotalQuestions,
            MockExamDifficultyDistribution = request.MockExamDifficultyDistribution,
            MockExamBloomDistribution = request.MockExamBloomDistribution,
            ActorRole = actorRole
        };

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            if (result.Error != null && result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
            {
                var forbiddenProblem = new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Không có quyền truy cập",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                };
                forbiddenProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status403Forbidden);
                return StatusCode(StatusCodes.Status403Forbidden, forbiddenProblem);
            }

            if (result.Error != null &&
                (result.Error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ||
                 result.Error.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)))
            {
                var notFoundProblem = new ProblemDetails
                {
                    Status = StatusCodes.Status404NotFound,
                    Title = "Không tìm thấy dữ liệu",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                };
                notFoundProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status404NotFound);
                return NotFound(notFoundProblem);
            }

            var unprocessableProblem = new ProblemDetails
            {
                Status = StatusCodes.Status422UnprocessableEntity,
                Title = "Dữ liệu không hợp lệ",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/config-failed"
            };
            unprocessableProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status422UnprocessableEntity);
            return UnprocessableEntity(unprocessableProblem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy thông tin cấu hình động hiện tại của môn học.
    /// </summary>
    [HttpGet("{id:guid}/configurations")]
    [HttpGet("{id:guid}/exam-config")]
    public async Task<IActionResult> GetConfiguration(Guid id, CancellationToken cancellationToken = default)
    {
        var query = new GetCourseConfigurationQuery(id);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            var notFoundProblem = new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy dữ liệu",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/course-not-found"
            };
            notFoundProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status404NotFound);
            return NotFound(notFoundProblem);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy danh sách Chuẩn đầu ra (CLOs) của môn học.
    /// </summary>
    [HttpGet("{id:guid}/clos")]
    public async Task<IActionResult> GetCourseClos(Guid id, [FromQuery] bool? activeOnly, CancellationToken cancellationToken = default)
    {
        var query = new OralExamination.Application.Features.Courses.Queries.GetCourseClos.GetCourseClosQuery(id, activeOnly, GetActorRoleWithId());
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            return CloProblem(result.Error);
        }

        return Ok(result.Value);
    }

    [Authorize(Roles = "department_head,admin")]
    [HttpGet("managed-for-clos")]
    public async Task<IActionResult> GetManagedCloCourses(CancellationToken cancellationToken)
    {
        var result = await _sender.Send(new OralExamination.Application.Features.Courses.Queries.GetManagedCloCourses.GetManagedCloCoursesQuery(GetActorRoleWithId()), cancellationToken);
        return result.IsSuccess ? Ok(result.Value) : CloProblem(result.Error);
    }

    /// <summary>
    /// Tạo mới Chuẩn đầu ra (CLO) cho môn học (Trưởng bộ môn / Admin).
    /// </summary>
    [Authorize(Roles = "department_head,admin")]
    [HttpPost("{id:guid}/clos")]
    public async Task<IActionResult> CreateCourseClo(Guid id, [FromBody] CreateCourseCloRequest request, CancellationToken cancellationToken = default)
    {
        var actorRole = GetActorRoleWithId();
        var command = new OralExamination.Application.Features.Courses.Commands.CreateCourseClo.CreateCourseCloCommand(
            id,
            request.CloCode,
            request.Description,
            request.BloomLevel,
            request.OrderIndex,
            actorRole);

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return CloProblem(result.Error);
        }

        return CreatedAtAction(nameof(GetCourseClos), new { id }, result.Value);
    }

    private IActionResult CloProblem(string error)
    {
        var status = error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) ? 403
            : error.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase) ? 404
            : error.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) ? 409 : 422;
        var (_, parsedCode) = OralExamination.API.Configuration.Mf03ProblemHelper.ParseError(error);
        var problem = new ProblemDetails
        {
            Status = status,
            Title = status switch { 403 => "Không có quyền truy cập", 404 => "Không tìm thấy dữ liệu", 409 => "Xung đột dữ liệu", _ => "Dữ liệu không hợp lệ" },
            Detail = ApiErrorMessageSanitizer.CleanDetail(error),
            Type = "https://tools.ietf.org/html/rfc7807",
        };
        if (!string.IsNullOrWhiteSpace(parsedCode))
        {
            problem.Extensions["errorCode"] = parsedCode;
        }

        return StatusCode(status, problem);
    }

    /// <summary>
    /// Cập nhật Chuẩn đầu ra (CLO) cho môn học (Trưởng bộ môn / Admin).
    /// </summary>
    [Authorize(Roles = "department_head,admin")]
    [HttpPut("{id:guid}/clos/{cloId:guid}")]
    public async Task<IActionResult> UpdateCourseClo(Guid id, Guid cloId, [FromBody] UpdateCourseCloRequest request, CancellationToken cancellationToken = default)
    {
        var actorRole = GetActorRoleWithId();
        var command = new OralExamination.Application.Features.Courses.Commands.UpdateCourseClo.UpdateCourseCloCommand(
            id,
            cloId,
            request.CloCode,
            request.Description,
            request.BloomLevel,
            request.OrderIndex,
            request.IsActive,
            actorRole);

        var result = await _sender.Send(command, cancellationToken);
        if (!result.IsSuccess)
        {
            return CloProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Xóa Chuẩn đầu ra (CLO) của môn học (Trưởng bộ môn / Admin).
    /// </summary>
    [Authorize(Roles = "department_head,admin")]
    [HttpDelete("{id:guid}/clos/{cloId:guid}")]
    public async Task<IActionResult> DeleteCourseClo(Guid id, Guid cloId, CancellationToken cancellationToken = default)
    {
        var actorRole = GetActorRoleWithId();
        var command = new OralExamination.Application.Features.Courses.Commands.DeleteCourseClo.DeleteCourseCloCommand(id, cloId, actorRole);
        var result = await _sender.Send(command, cancellationToken);

        if (!result.IsSuccess)
        {
            return CloProblem(result.Error);
        }

        return NoContent();
    }

    /// <summary>
    /// Gán Trưởng bộ môn phụ trách môn học (Admin).
    /// </summary>
    [Authorize(Roles = "admin")]
    [HttpPost("/api/v1/admin/courses/{id:guid}/assign-department-head")]
    [HttpPost("{id:guid}/assign-department-head")]
    public async Task<IActionResult> AssignDepartmentHead(Guid id, [FromBody] AssignDepartmentHeadRequest request, CancellationToken cancellationToken = default)
    {
        var actorRole = GetActorRole();
        var command = new AssignDepartmentHeadCommand(id, request.DepartmentHeadUserId, actorRole, GetCurrentUserId());
        var result = await _sender.Send(command, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapCourseProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Phân công danh sách giảng viên phụ trách môn học (Trưởng bộ môn / Admin).
    /// </summary>
    [HttpPost("/api/v1/department-head/courses/{id:guid}/lecturers")]
    [Authorize(Roles = "department_head")]
    [HttpPost("{id:guid}/lecturers")]
    public async Task<IActionResult> AssignLecturers(Guid id, [FromBody] AssignLecturersToCourseRequest request, CancellationToken cancellationToken = default)
    {
        var actorRole = GetActorRole();
        var currentUserId = GetCurrentUserId();

        var command = new AssignLecturersToCourseCommand(
            id,
            request.LecturerUserIds,
            currentUserId,
            request.SemesterId,
            actorRole);

        var result = await _sender.Send(command, cancellationToken);

        if (!result.IsSuccess)
        {
            return MapCourseProblem(result.Error);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Lấy phân công theo quyền sở hữu môn học hoặc giảng viên được phân công.
    /// </summary>
    [HttpGet("{id:guid}/lecturers")]
    [Authorize(Roles = "department_head,lecturer")]
    public async Task<IActionResult> GetLecturers(Guid id, [FromQuery] Guid? semesterId = null, CancellationToken cancellationToken = default)
    {
        var query = new GetCourseLecturersQuery(id, GetCurrentUserId(), semesterId);
        var result = await _sender.Send(query, cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            if (result.Error.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase))
            {
                var forbiddenProblem = new ProblemDetails
                {
                    Status = StatusCodes.Status403Forbidden,
                    Title = "Không có quyền truy cập",
                    Detail = cleanDetail,
                    Type = "https://tools.ietf.org/html/rfc7807"
                };
                forbiddenProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status403Forbidden);
                return StatusCode(StatusCodes.Status403Forbidden, forbiddenProblem);
            }

            var notFoundProblem = new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Không tìm thấy dữ liệu",
                Detail = cleanDetail,
                Type = "https://tools.ietf.org/html/rfc7807"
            };
            notFoundProblem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(StatusCodes.Status404NotFound);
            return NotFound(notFoundProblem);
        }

        return Ok(result.Value);
    }

    private IActionResult MapCourseProblem(string error)
    {
        var statusCode = error switch
        {
            var err when err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status403Forbidden,
            var err when err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase)
                || err.Contains("không tồn tại", StringComparison.OrdinalIgnoreCase)
                || err.Contains("Không tìm thấy", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status404NotFound,
            var err when err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase) => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status422UnprocessableEntity
        };

        var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(error);
        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = statusCode switch
            {
                StatusCodes.Status403Forbidden => "Không có quyền truy cập",
                StatusCodes.Status404NotFound => "Không tìm thấy dữ liệu",
                StatusCodes.Status409Conflict => "Xung đột dữ liệu",
                _ => "Dữ liệu không hợp lệ"
            },
            Detail = cleanDetail,
            Type = "https://tools.ietf.org/html/rfc7807"
        };
        problem.Extensions["errorCode"] = extractedCode ?? ApiProblems.DefaultCode(statusCode);
        return StatusCode(statusCode, problem);
    }

    private Guid GetCurrentUserId()
    {
        var claimValue = User?.FindFirstValue(ClaimTypes.NameIdentifier)
                         ?? User?.FindFirstValue("sub");

        return Guid.TryParse(claimValue, out var claimId) ? claimId : Guid.Empty;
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

    private string? GetActorRoleWithId()
    {
        var role = GetActorRole();
        var userId = GetCurrentUserId();
        if (userId != Guid.Empty &&
            (string.Equals(role, "admin", StringComparison.OrdinalIgnoreCase) ||
             string.Equals(role, "department_head", StringComparison.OrdinalIgnoreCase) ||
             string.Equals(role, "lecturer", StringComparison.OrdinalIgnoreCase)))
        {
            return $"{role}:{userId}";
        }

        return role;
    }
}
