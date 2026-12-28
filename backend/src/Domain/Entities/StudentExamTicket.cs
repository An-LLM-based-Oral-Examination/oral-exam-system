using System;
using System.Collections.Generic;

using OralExamination.Domain.Common;
using OralExamination.Domain.Enums;

namespace OralExamination.Domain.Entities;

public partial class StudentExamTicket : ILockableEntity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid[] FinishedRoleplayQuestionIds { get; set; } = [];
    public string? ResumeState { get; set; }
    public int CompensatedSeconds { get; set; }
    public int PendingAnswerCount { get; set; }
    public DateTime? LastSyncAt { get; set; }
    public Guid ShiftId { get; set; }
    public Guid StudentId { get; set; }
    public Guid CandidateId { get; set; }
    public Guid? SessionSetId { get; set; }
    public string? ExamCode { get; private set; }
    public int SeatNumber { get; set; }
    public string? IpAddress { get; set; }
    public string? DeviceId { get; set; }
    public DateTime? DeviceLockedAt { get; set; }
    public string? DeviceSessionTokenHash { get; set; }
    public int DeviceUnlockCount { get; set; } = 0;
    public Guid? LastDeviceUnlockedBy { get; set; }
    public DateTime? LastDeviceUnlockedAt { get; set; }
    public DateTime? ExamStartedAt { get; set; }
    public DateTime? ExamDeadlineUtc { get; set; }
    public string? AudioObjectKey { get; set; }
    public string? AudioR2Url { get; set; }
    public string? AudioHashSha256 { get; set; }
    public DateTime? AudioVerifiedAt { get; set; }
    public string? CheckInPhotoObjectKey { get; set; }
    public string? CheckInPhotoSha256 { get; set; }
    public DateTime? CheckInPhotoCapturedAt { get; set; }
    public string DirectCheckInVerificationStatus { get; set; } = "NONE";
    public DateTime? DirectCheckInVerificationRequestedAt { get; set; }
    public string? DirectCheckInVerificationReason { get; set; }
    public Guid? DirectCheckInVerificationConfirmedBy { get; set; }
    public DateTime? DirectCheckInVerificationConfirmedAt { get; set; }
    public string? DirectCheckInVerificationNote { get; set; }
    public string Status { get; set; } = ExamTicketStatus.Scheduled;
    public string StudentAcknowledgementStatus { get; set; } = OralExamination.Domain.Enums.StudentAcknowledgementStatus.Pending;
    public bool IsLocked { get; set; } = false;
    public DateTime CheckedInAt { get; set; } = DateTime.UtcNow;
    public DateTime? SubmittedAt { get; set; }
    public DateTime? GradesPublishedAt { get; set; }

    public virtual RealExamSessionShift Shift { get; set; } = null!;
    public virtual User Student { get; set; } = null!;
    public virtual OfficialExamCandidate Candidate { get; set; } = null!;
    public virtual OfficialExamSessionSet? SessionSet { get; set; }
    public virtual User? LastDeviceUnlockedByUser { get; set; }
    public virtual User? DirectCheckInVerificationConfirmedByUser { get; set; }
    public virtual ICollection<TicketSectionState> SectionStates { get; set; } = new List<TicketSectionState>();
    public virtual ICollection<TicketSlotState> SlotStates { get; set; } = new List<TicketSlotState>();
    public virtual ICollection<ExamQuestionSubmission> Submissions { get; set; } = new List<ExamQuestionSubmission>();
    public virtual LecturerAudit? LecturerAudit { get; set; }
    public virtual ICollection<ExamAntiCheatLog> AntiCheatLogs { get; set; } = new List<ExamAntiCheatLog>();

    public void AssignExamCode(string examCode)
    {
        if (string.IsNullOrWhiteSpace(examCode))
            throw new ArgumentException("Mã đề thi không được để trống.", nameof(examCode));

        if (ExamCode is not null)
            throw new InvalidOperationException("Mã đề thi đã được cấp và không thể thay đổi.");

        ExamCode = examCode;
    }

    public void ReplaceExamCodeBeforePersisting(string examCode)
    {
        if (string.IsNullOrWhiteSpace(ExamCode))
            throw new InvalidOperationException("Chỉ được thử lại mã đề đã cấp trước khi lưu vé.");
        if (string.IsNullOrWhiteSpace(examCode))
            throw new ArgumentException("Mã đề thi không được để trống.", nameof(examCode));

        ExamCode = examCode;
    }

    public void ClearExamCodeForUnassignedPaper()
    {
        ExamCode = null;
    }
}
