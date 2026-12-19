namespace OralExamination.Domain.Entities;

/// <summary>Retired or abandoned recording. Never remove the active answer.</summary>
public sealed class PendingRecordingDeletion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string ObjectKey { get; set; }
    public DateTime DeleteAfterUtc { get; set; }
}
