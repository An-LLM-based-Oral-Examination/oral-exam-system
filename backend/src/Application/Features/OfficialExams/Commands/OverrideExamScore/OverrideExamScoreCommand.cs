using System;
using System.Collections.Generic;
using MediatR;
using OralExamination.Application.Common.Models;

namespace OralExamination.Application.Features.OfficialExams.Commands.OverrideExamScore;

public sealed record OverrideCriterionScoreDto(
    Guid CriterionId,
    decimal AuditedScore,
    string? LecturerComment = null,
    decimal? AiScore = null,
    string? Comment = null,
    Guid? SubmissionId = null);

public sealed record OverrideExamScoreResponseDto
{
    public Guid AuditId { get; init; }
    public Guid TicketId { get; init; }
    public Guid LecturerId { get; init; }
    public decimal OriginalAiScore { get; init; }
    public decimal AuditedScore { get; init; }
    public string OverrideReason { get; init; } = string.Empty;
    public string TicketStatus { get; init; } = string.Empty;
    public bool IsLocked { get; init; }
    public DateTime AuditedAt { get; init; }
}

/// <summary>
/// Command giảng viên hậu kiểm và ghi đè điểm bài thi thật Kiosk (MF-04 / BE-4.4b).
/// Bắt buộc cung cấp lý do ghi đè (override_reason >= 10 ký tự) khi thay đổi điểm và chỉ cho phép khi vé thi chưa bị khóa một chiều (is_locked == false).
/// </summary>
public sealed record OverrideExamScoreCommand(
    Guid ActorUserId,
    Guid TicketId,
    decimal AuditedScore,
    string OverrideReason,
    IReadOnlyList<OverrideCriterionScoreDto>? CriterionDetails = null,
    Guid? SubmissionId = null,
    bool IsAuditConfirmation = false,
    IReadOnlyList<Guid>? AcceptedPronunciationIds = null,
    decimal? OptionalAuditedScore = null) : IRequest<Result<OverrideExamScoreResponseDto>>;

/// <summary>
/// Command chuyên biệt cho thao tác Lưu xác nhận hậu kiểm vé thi (KT-14):
/// cho phép để trống AuditedScore (lấy điểm hiện hành) và để trống OverrideReason khi không thay đổi điểm,
/// chuyển vé sang AUDITED nhưng giữ IsLocked = false cho tới khi Giám khảo khóa sổ toàn ca.
/// </summary>
public sealed record ConfirmTicketAuditCommand(
    Guid ActorUserId,
    Guid TicketId,
    decimal? AuditedScore = null,
    string? OverrideReason = null,
    Guid? SubmissionId = null,
    IReadOnlyList<OverrideCriterionScoreDto>? CriterionDetails = null,
    IReadOnlyList<Guid>? AcceptedPronunciationIds = null) : IRequest<Result<OverrideExamScoreResponseDto>>;
