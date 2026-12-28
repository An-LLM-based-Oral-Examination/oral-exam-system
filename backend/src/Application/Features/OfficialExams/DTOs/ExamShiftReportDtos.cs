using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.OfficialExams.DTOs;

/// <summary>
/// Kết quả xuất file báo cáo bảng điểm khảo thí (Excel .xlsx hoặc PDF có mã niêm phong SHA-256).
/// </summary>
public sealed class ExportShiftFileResponseDto
{
    public byte[] FileContents { get; init; } = Array.Empty<byte>();
    public string ContentType { get; init; } = string.Empty;
    public string FileName { get; init; } = string.Empty;
    public string CertificateHash { get; init; } = string.Empty;
    public string? CertificateThumbprint { get; init; }
}

/// <summary>
/// Dữ liệu dòng điểm của từng sinh viên trong biên bản khảo thí ca thi.
/// </summary>
public sealed class ShiftGradeRowDto
{
    public int Index { get; init; }
    public int SeatNumber { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public string Email { get; init; } = string.Empty;
    public decimal? AiScore { get; init; }
    public decimal? FinalScore { get; init; }
    public string TicketStatus { get; init; } = string.Empty;
    public bool IsLocked { get; init; }
    public string? OverrideReason { get; init; }
    public string? AudioHashSha256 { get; init; }
}

/// <summary>
/// Kết quả tra cứu & xác thực bảng điểm điện tử công khai qua mã QR (BE-V02).
/// </summary>
public sealed class GradeCertificateVerificationDto
{
    public string Status { get; init; } = "VALID";
    public string University { get; init; } = "Trường Đại học FPT - Phân hiệu TP.HCM";
    public string DigitalSignatureIssuer { get; init; } = "FPTU Examination Board SHA-256 Cryptographic Seal";
    public string CertificateHash { get; init; } = string.Empty;
    public string? CertificateThumbprint { get; init; }
    public DateTime? CertificateSignedAt { get; init; }
    public string? SupersededByCertificateHash { get; init; }
    public DateTime? SupersededAtUtc { get; init; }
    public bool IsTampered { get; init; }
    public bool IsValid => !IsTampered && string.Equals(Status, "VALID", StringComparison.OrdinalIgnoreCase);
    public Guid ShiftId { get; init; }
    public string ShiftName { get; init; } = string.Empty;
    public string RoomLab { get; init; } = string.Empty;
    public string SessionTitle { get; init; } = string.Empty;
    public string CourseCode { get; init; } = string.Empty;
    public string CourseName { get; init; } = string.Empty;
    public string SemesterCode { get; init; } = string.Empty;
    public DateOnly ExamDate { get; init; }
    public DateTime ShiftStartTime { get; init; }
    public DateTime ShiftEndTime { get; init; }
    public string ProctorName { get; init; } = string.Empty;
    public int TotalStudents { get; init; }
    public int LockedTicketsCount { get; init; }
    public bool IsFullyLocked { get; init; }
    public bool IsPiiRedacted { get; init; }
    public DateTime VerifiedAtUtc { get; init; }
    public List<VerifiedStudentScoreSummaryDto> StudentScores { get; init; } = new();
}

/// <summary>
/// Tóm tắt điểm sinh viên đã niêm phong phục vụ đối chiếu trên cổng xác thực QR.
/// </summary>
public sealed class VerifiedStudentScoreSummaryDto
{
    public int SeatNumber { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public decimal? FinalScore { get; init; }
    public bool IsLocked { get; init; }
}

/// <summary>
/// Dữ liệu dòng điểm của từng sinh viên trong báo cáo Excel tổng hợp toàn đợt thi (KT-07).
/// </summary>
public sealed class SessionShiftGradeRowDto
{
    public int Index { get; init; }
    public string ShiftName { get; init; } = string.Empty;
    public string RoomLab { get; init; } = string.Empty;
    public int SeatNumber { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public string ExamCode { get; init; } = string.Empty;
    public decimal? AiScore { get; init; }
    public decimal? FinalScore { get; init; }
    public string TicketStatus { get; init; } = string.Empty;
    public string AbsenceOrSuspension { get; init; } = string.Empty;
    public string ProctorName { get; init; } = string.Empty;
    public string ExaminerName { get; init; } = string.Empty;
    public string? OverrideReason { get; init; }
}

public sealed record OfficialExamSessionGradeReport(
    Guid SessionId,
    string SemesterCode,
    string CourseCode,
    string CourseName,
    string SessionTitle,
    string ExamAttemptType,
    DateOnly ExamDate,
    int TotalRooms,
    int TotalStudents,
    DateTime IssuedAtUtc,
    IReadOnlyList<SessionShiftGradeRowDto> Rows);
