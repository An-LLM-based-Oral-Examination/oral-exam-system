using System;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Common.Interfaces;

/// <summary>Kết quả dọn dữ liệu thi thật MF-04: số dòng đã xóa theo từng bảng.</summary>
public sealed record OfficialExamDataResetSummary(IReadOnlyDictionary<string, long> DeletedRows)
{
    public long TotalDeletedRows => DeletedRows.Values.Sum();
}

/// <summary>
/// Dọn toàn bộ dữ liệu vận hành thi thật MF-04 (kỳ thi, ca thi, DSSV, bộ đề không phải Đề mẫu đã soạn/bàn giao,
/// vé, bài nộp, kết quả chấm AI MF-04, phúc khảo, anti-cheat, DLQ MF-04, thông báo MF-04) trong một transaction
/// duy nhất kèm ghi AuditLog nguyên tử. Giữ nguyên tài khoản, môn học, CLO, khung đề, ngân hàng câu hỏi,
/// Đề mẫu (<c>is_sample_set</c>), lớp học và toàn bộ dữ liệu chấm AI của MF-01/02/05.
/// </summary>
public interface IOfficialExamDataResetService
{
    Task<Result<OfficialExamDataResetSummary>> ResetAsync(Guid actorAdminId, CancellationToken cancellationToken);
}
