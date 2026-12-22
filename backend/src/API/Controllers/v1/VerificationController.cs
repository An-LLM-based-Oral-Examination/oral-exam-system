using System;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using API.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using OralExamination.API.Configuration;
using OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;

namespace API.Controllers.v1;

/// <summary>
/// Public API tra cứu & xác thực chữ ký số bảng điểm điện tử qua mã QR (BE-V02).
/// Không yêu cầu đăng nhập (AllowAnonymous) để thanh tra Khảo thí hoặc bên thứ ba quét QR xác minh trực tiếp.
/// </summary>
[ApiController]
[Route("api/v1/verification")]
[AllowAnonymous]
public class VerificationController(ISender sender) : ControllerBase
{
    private readonly ISender _sender = sender;

    /// <summary>
    /// Tra cứu và xác thực tính toàn vẹn của bảng điểm ca thi thông qua mã băm SHA-256 (certificateHash).
    /// </summary>
    [HttpGet("grades/{certificateHash}")]
    [EnableRateLimiting(OralExamRateLimiterExtensions.PublicVerifyPolicy)]
    public async Task<IActionResult> VerifyGradeCertificate(
        [FromRoute] string certificateHash,
        CancellationToken cancellationToken = default)
    {
        Guid? viewerUserId = null;
        string? viewerRole = null;
        if (User?.Identity?.IsAuthenticated == true)
        {
            var rawSub = User.FindFirst("sub")?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (Guid.TryParse(rawSub, out var parsedViewerId) && parsedViewerId != Guid.Empty)
            {
                viewerUserId = parsedViewerId;
                viewerRole = User.FindFirst(ClaimTypes.Role)?.Value ?? User.FindFirst("role")?.Value;
            }
        }

        var result = await _sender.Send(
            VerifyGradeCertificateQuery.ForPublicEndpoint(
                certificateHash,
                viewerUserId: viewerUserId,
                viewerRole: viewerRole),
            cancellationToken);

        if (!result.IsSuccess)
        {
            var (extractedCode, cleanDetail) = ApiErrorMessageSanitizer.ExtractCodeAndCleanDetail(result.Error);
            if (result.Error.StartsWith("VALIDATION:", System.StringComparison.OrdinalIgnoreCase))
            {
                var validationProblem = new ProblemDetails
                {
                    Status = StatusCodes.Status400BadRequest,
                    Title = "Định dạng mã chứng thư số không hợp lệ.",
                    Detail = cleanDetail,
                    Type = "https://oralexam.fpt.edu.vn/errors/certificate-hash-invalid"
                };
                if (extractedCode is not null)
                {
                    validationProblem.Extensions["errorCode"] = extractedCode;
                }
                return BadRequest(validationProblem);
            }

            var notFoundProblem = new ProblemDetails
            {
                Status = StatusCodes.Status404NotFound,
                Title = "Chứng thư bảng điểm không hợp lệ hoặc không tồn tại.",
                Detail = cleanDetail,
                Type = "https://oralexam.fpt.edu.vn/errors/certificate-verification-failed"
            };
            if (extractedCode is not null)
            {
                notFoundProblem.Extensions["errorCode"] = extractedCode;
            }
            return NotFound(notFoundProblem);
        }

        return Ok(result.Value);
    }
}
