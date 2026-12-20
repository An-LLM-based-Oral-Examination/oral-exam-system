namespace OralExamination.Domain.Entities;

public sealed class ExamRecoveryIncident
{
    public Guid Id { get; set; }
    public Guid TicketId { get; set; }
    public string Kind { get; set; } = null!;
    public Guid? QuestionId { get; set; }
    public Guid? QuestionItemId { get; set; }
    public string? CaptureId { get; set; }
    public DateTime DetectedAt { get; set; }
    public DateTime ReportedAt { get; set; }
    public string Status { get; set; } = "OPEN";
    public string? Reason { get; set; }
    public Guid? ResolvedBy { get; set; }
    public DateTime? ResolvedAt { get; set; }
    public int CompensationSeconds { get; set; }
    public DateTime? ConsumedAt { get; set; }
}
