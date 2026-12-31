using System;

namespace OralExamination.Domain.Entities;

public partial class InClassShiftParticipant
{
    public string? WritingDraftsJson { get; set; }

    public System.Collections.Generic.Dictionary<Guid, string> ReadWritingDrafts() =>
        WritingDraftsJson is null ? new() :
            System.Text.Json.JsonSerializer.Deserialize<System.Collections.Generic.Dictionary<Guid, string>>(WritingDraftsJson) ?? new();

    public int? ClosedPartCount { get; set; }
    public DateTime? PartClockStart { get; set; }
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ShiftId { get; set; }
    public Guid StudentId { get; set; }
    public Guid? AssignedQuestionId { get; set; }
    public PracticeQuestion? AssignedQuestion { get; set; }
    public string AssignedQuestionIdsJson { get; set; } = "[]";
    public decimal? TotalAiScore { get; set; }
    public decimal? TotalFinalScore { get; set; }
    public DateTime JoinedAt { get; set; } = DateTime.UtcNow;
    public DateTime? FinishedAt { get; set; }
    public string? SuspensionReason { get; set; }
    public Guid? SuspendedBy { get; set; }
    public DateTime? SuspendedAt { get; set; }
    public string Status { get; set; } = "JOINED";

    public virtual InClassExamShift Shift { get; set; } = null!;
    public virtual User Student { get; set; } = null!;
}
