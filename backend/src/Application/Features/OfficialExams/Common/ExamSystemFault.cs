using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class ExamSystemFault
{
    // Called under the ticket lock, before persisting the current award. Successful
    // follow-up processing pauses its own clock and is not an interruption.
    internal static async Task<int> RemainingSecondsAsync(IApplicationDbContext db, Guid ticketId, CancellationToken ct)
    {
        var interrupted = await db.OperationalIncidents()
            .Where(i => i.TicketId == ticketId && i.Kind == "SESSION_INTERRUPTED" && i.CompensationSeconds > 0)
            .SumAsync(i => i.CompensationSeconds, ct);
        var unavailable = await db.ExamQuestionSubmissions
            .Where(s => s.TicketId == ticketId &&
                s.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusSkippedSystemError &&
                s.FollowUpCompensatedSeconds > 0)
            .SumAsync(s => s.FollowUpCompensatedSeconds, ct);
        return Math.Max(0, OfficialExamRules.MaxRecoveryCompensatedSeconds - interrupted - unavailable);
    }
}
