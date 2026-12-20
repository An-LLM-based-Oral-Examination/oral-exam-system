using System;
using System.Collections.Generic;

namespace OralExamination.Domain.Entities;

public partial class RealExamSessionShift
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid SessionId { get; set; }
    public string ShiftName { get; set; } = null!;
    public string RoomLab { get; set; } = null!;
    public int MaxSeats { get; set; } = 24;
    public DateTime? OriginalStartTime { get; set; }
    public DateTime? OriginalEndTime { get; set; }
    public DateTime StartTime { get; set; }
    public DateTime EndTime { get; set; }
    public Guid? ProctorUserId { get; set; }
    public string Status { get; set; } = "scheduled";
    // Legacy/in-memory shifts remain opt-out unless the creation command explicitly
    // selects a policy. API commands and the database default use the proctor fallback.
    public string CheckInPhotoPolicy { get; set; } = "DISABLED";
    public bool AllowMultipleDisplays { get; set; }
    public bool EnforceUniqueDevice { get; set; } = true;
    public bool EnableKeyboardLockdown { get; set; } = true;
    public bool EnableFocusMonitoring { get; set; } = true;
    public int PolicyVersion { get; set; } = 1;
    public string? ExtensionSettingsJson { get; set; }
    public bool IsExamPublished { get; set; } = false;
    public DateTime? PublishedAt { get; set; }
    public DateTime? GradingFinalizedAt { get; set; }
    public Guid? ExaminerUserId { get; set; }
    public string? CertificateHash { get; set; }
    public string? CertificateThumbprint { get; set; }
    public DateTime? CertificateSignedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public virtual OfficialExamSession Session { get; set; } = null!;
    public virtual User? ProctorUser { get; set; }
    public virtual User? ExaminerUser { get; set; }
    public virtual ICollection<StudentExamTicket> StudentExamTickets { get; set; } = new List<StudentExamTicket>();
    public virtual ICollection<ExamAntiCheatLog> AntiCheatLogs { get; set; } = new List<ExamAntiCheatLog>();
}
