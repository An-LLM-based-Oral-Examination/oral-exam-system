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
    public DateTime StartTime { get; set; }
    public DateTime EndTime { get; set; }
    public Guid? ProctorUserId { get; set; }
    public string Status { get; set; } = "scheduled";
    public string CheckInPhotoPolicy { get; set; } = "REQUIRED_WITH_PROCTOR_FALLBACK";
    public bool IsExamPublished { get; set; } = false;
    public DateTime? PublishedAt { get; set; }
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
