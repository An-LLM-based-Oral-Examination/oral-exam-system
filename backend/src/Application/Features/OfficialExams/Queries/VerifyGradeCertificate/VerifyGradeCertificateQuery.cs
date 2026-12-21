using System;
using MediatR;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.DTOs;

namespace OralExamination.Application.Features.OfficialExams.Queries.VerifyGradeCertificate;

/// <summary>
/// Query tra cứu & xác thực công khai mã băm niêm phong bảng điểm điện tử (QR Code Verification — BE-V02).
/// Luôn dùng <see cref="ForPublicEndpoint"/> cho HTTP endpoint công khai (fail-closed, EnforceViewerPrivacy = true).
/// Constructor mặc định giữ EnforceViewerPrivacy = false dành riêng cho lệnh kiểm tra nội bộ/hội đồng.
/// </summary>
public sealed record VerifyGradeCertificateQuery(
    string CertificateHash,
    bool EnforceViewerPrivacy = false,
    Guid? ViewerUserId = null,
    string? ViewerRole = null) : IRequest<Result<GradeCertificateVerificationDto>>
{
    public static VerifyGradeCertificateQuery ForPublicEndpoint(
        string certificateHash,
        Guid? viewerUserId = null,
        string? viewerRole = null) =>
        new(certificateHash, EnforceViewerPrivacy: true, ViewerUserId: viewerUserId, ViewerRole: viewerRole);
}
