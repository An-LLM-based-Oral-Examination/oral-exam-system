namespace OralExamination.Application.Common.Interfaces;

public sealed record RoleplayReply(string Text, bool SpeakSlowly);

public interface IRoleplayDialogueService
{
    Task<RoleplayReply> ReplyAsync(
        string scenario,
        IReadOnlyList<string> priorDialogue,
        string studentText,
        CancellationToken cancellationToken);
}
