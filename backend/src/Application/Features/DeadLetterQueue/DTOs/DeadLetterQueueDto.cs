using System;

namespace OralExamination.Application.Features.DeadLetterQueue.DTOs;

public class DeadLetterQueueDto
{
    public Guid Id { get; set; }
    public string TaskType { get; set; } = string.Empty;
    public string PayloadJson { get; set; } = string.Empty;
    public string ErrorMessage { get; set; } = string.Empty;
    public int RetryCount { get; set; }
    public string Status { get; set; } = string.Empty;
    public string FlowType { get; set; } = string.Empty;
    public string ManagedByRole { get; set; } = string.Empty;
    public Guid? ResolvedByUserId { get; set; }
    public string? ResolutionNotes { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ResolvedAt { get; set; }
    public string? StudentCode { get; set; }
    public Guid? TicketId { get; set; }
    public Guid? SubmissionId { get; set; }
    public Guid? ShiftId { get; set; }
    public string? ShiftName { get; set; }
    public string? RoomLab { get; set; }
}
