namespace OralExamination.Domain.Entities;

public sealed class KioskEmergencyExitChallenge
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid TicketId { get; set; }
    public Guid IssuedBy { get; set; }
    public string DeviceId { get; set; } = null!;
    public string KioskSessionTokenHash { get; set; } = null!;
    public string ChallengeHash { get; set; } = null!;
    public string Reason { get; set; } = null!;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public DateTime? ConsumedAt { get; set; }
    public Guid? ConsumedBy { get; set; }
    public DateTime? RevokedAt { get; set; }
}
