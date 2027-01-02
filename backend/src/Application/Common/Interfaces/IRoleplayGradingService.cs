namespace OralExamination.Application.Common.Interfaces;

// Each attachment is the student's sealed recording. AI replies are context only.
public sealed record RoleplayGradingTurn(string Transcript, string? AiReply, byte[] Audio, string MimeType);

// Audio observations are ordered evidence for the final rubric, never partial grades.
public sealed record RoleplayAudioObservation(string Transcript, string? AiReply, string SpeechEvidence, bool Mismatch);

public interface IRoleplayGradingService
{
    Task<IReadOnlyList<RoleplayAudioObservation>> ObserveAudioAsync(
        AiGradingRequest rubric,
        IReadOnlyList<RoleplayGradingTurn> turns,
        CancellationToken cancellationToken);

    Task<AiGradingResult> GradeConversationAsync(
        AiGradingRequest rubric,
        IReadOnlyList<RoleplayGradingTurn> turns,
        CancellationToken cancellationToken,
        IReadOnlyList<RoleplayAudioObservation>? earlierTurns = null);
}
