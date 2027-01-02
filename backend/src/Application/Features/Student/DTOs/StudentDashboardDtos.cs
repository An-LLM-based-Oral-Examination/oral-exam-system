using System;
using System.Collections.Generic;

namespace OralExamination.Application.Features.Student.DTOs;

/// <summary>
/// Tổng quan dữ liệu bảng điều khiển học tập và khảo thí của sinh viên trên Student Portal (FE-10 / BE-V03).
/// </summary>
public sealed class StudentDashboardDto
{
    public Guid StudentId { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public string Email { get; init; } = string.Empty;

    public int TotalPracticeSessions { get; init; }
    public int CompletedPracticeSessions { get; init; }
    public decimal? AveragePracticeScore { get; init; }

    public int TotalMockExams { get; init; }
    public int CompletedMockExams { get; init; }
    public decimal? AverageMockExamScore { get; init; }

    public List<StudentCourseQuotaDto> CourseQuotas { get; init; } = new();
    public List<StudentCriterionMasteryDto> CriterionMastery { get; init; } = new();
    public List<StudentOfficialExamSummaryDto> OfficialExamTickets { get; init; } = new();
}

/// <summary>
/// Hạn ngạch thi thử (MF-02) trong ngày theo từng môn học của sinh viên.
/// </summary>
public sealed class StudentCourseQuotaDto
{
    public Guid CourseId { get; init; }
    public string CourseCode { get; init; } = string.Empty;
    public string CourseName { get; init; } = string.Empty;
    public int MaxMockExamsPerDay { get; init; }
    public int UsedMockExamsToday { get; init; }
    public int RemainingMockExamsToday { get; init; }
}

/// <summary>
/// Thống kê mức độ thành thạo theo Tiêu chí Barem / Bloom Level từ kết quả AI chấm.
/// </summary>
public sealed class StudentCriterionMasteryDto
{
    public string CriterionName { get; init; } = string.Empty;
    public string BloomLevel { get; init; } = string.Empty;
    public int EvaluatedCount { get; init; }
    public decimal AverageScorePercentage { get; init; }
}

/// <summary>
/// Lịch thi thật phòng Lab và kết quả điểm đã công bố của sinh viên (MF-04).
/// </summary>
public sealed class StudentOfficialExamSummaryDto
{
    public Guid TicketId { get; init; }
    public Guid ShiftId { get; init; }
    public string CourseCode { get; init; } = string.Empty;
    public string CourseName { get; init; } = string.Empty;
    public string SessionTitle { get; init; } = string.Empty;
    public string ShiftName { get; init; } = string.Empty;
    public string RoomLab { get; init; } = string.Empty;
    public DateOnly ExamDate { get; init; }
    public DateTime StartTime { get; init; }
    public DateTime EndTime { get; init; }
    public int SeatNumber { get; init; }
    public string Status { get; init; } = string.Empty;
    public string ShiftStatus { get; init; } = string.Empty;
    public DateTime? SubmittedAt { get; init; }
    public bool IsAbsent { get; init; }
    public bool IsSuspended { get; init; }
    public string? SuspensionReason { get; init; }
    public bool HasNoAnswers { get; init; }
    public decimal? FinalScore { get; init; }
    public bool IsLocked { get; init; }
    public string StudentAcknowledgementStatus { get; init; } = "PENDING";
    public bool IsGradesPublished { get; init; }
    public DateTime? GradesPublishedAt { get; init; }
}

/// <summary>
/// Phản hồi khi sinh viên xác nhận đồng ý kết quả điểm thi thật trên Student Portal (MF-04).
/// </summary>
public sealed class AcknowledgeOfficialGradeResponseDto
{
    public Guid TicketId { get; init; }
    public Guid StudentId { get; init; }
    public string StudentAcknowledgementStatus { get; init; } = "ACKNOWLEDGED";
    public DateTime AcknowledgedAtUtc { get; init; }
    public DateTime AcknowledgedAt => AcknowledgedAtUtc;
    public string Message { get; init; } = string.Empty;
}

public sealed record StudentOfficialExamCriterionScoreDto(
    string CriterionName,
    decimal Score,
    decimal MaxScore,
    string? Comment);

public sealed record StudentOfficialExamQuestionScorecardDto(
    Guid QuestionId,
    decimal Score,
    List<StudentOfficialExamCriterionScoreDto> CriteriaScores,
    string? Strengths,
    string? Weaknesses,
    string? ImprovementSuggestions,
    string? QuestionTitle = null,
    string? QuestionContent = null,
    string? QuestionImageUrl = null,
    string? QuestionImageDescription = null,
    string? StudentTranscript = null,
    string? LecturerOverrideReason = null,
    int? SectionOrderIndex = null,
    string? SectionTitle = null,
    decimal? MaxPoints = null,
    decimal? WeightedScore = null,
    int? SlotOrder = null,
    string? QuestionTypeCode = null,
    string? QuestionTypeName = null,
    string? ArchetypeCode = null,
    string? GradingMode = null,
    Guid? QuestionItemId = null,
    int? QuestionItemOrderIndex = null,
    string? QuestionItemPrompt = null,
    decimal? QuestionItemWeight = null,
    string? WrittenAnswerText = null,
    Guid? SubmissionId = null,
    decimal? EffectiveMaxPoints = null,
    string? ReviewConfigJson = null,
    string[]? PronunciationHints = null,
    StudentRoleplayTurnDto[]? RoleplayTurns = null);

public sealed record StudentRoleplayTurnDto(int FollowUpIndex, string? Prompt, string? Transcript);

public sealed record StudentInternalAppealInfoDto(
    bool CanAppeal,
    string Instruction,
    int AppealDeadlineDays,
    string AppealEndpoint,
    DateTime? AppealDeadlineAtUtc = null,
    bool CanAcknowledge = false,
    bool WholeTicketOnly = false);

public sealed class StudentOfficialExamGradeDto
{
    public Guid TicketId { get; init; }
    public string StudentCode { get; init; } = string.Empty;
    public string FullName { get; init; } = string.Empty;
    public string CourseCode { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public bool IsLocked { get; init; }
    public bool IsAbsent { get; init; }
    public bool IsSuspended { get; init; }
    public bool HasNoAnswers { get; init; }
    public string? SuspensionReason { get; init; }
    public decimal? TotalScore { get; init; }
    public DateTime? PublishedAt { get; init; }
    public string? PublishedBy { get; init; }
    public string StudentAcknowledgementStatus { get; init; } = "PENDING";
    public List<StudentOfficialExamQuestionScorecardDto> DetailedScorecard { get; init; } = new();
    public StudentInternalAppealInfoDto InternalAppeal { get; init; } = new(
        false,
        "Chưa xác minh quyền phúc khảo.",
        OralExamination.Application.Features.Appeals.AppealWindowOptions.DefaultHours / 24,
        "/api/v1/appeals");
}
