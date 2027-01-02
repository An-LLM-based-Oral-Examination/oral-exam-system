using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class RoleplayGrading
{
    // Called under the ticket lock. Persist the finish marker and job in the caller's transaction.
    internal static async Task<bool> FinishAsync(IApplicationDbContext db, StudentExamTicket ticket,
        Guid questionId, DateTime now, CancellationToken ct, ExamQuestionSubmission? arriving = null)
    {
        var turns = await db.ExamQuestionSubmissions.AsNoTracking()
            .Where(s => s.TicketId == ticket.Id && s.ExamQuestionId == questionId)
            .OrderBy(s => s.FollowUpIndex).ToListAsync(ct);
        if (arriving != null) turns.Add(arriving);
        if (turns.Count == 0 && await db.OperationalIncidents().AnyAsync(i =>
                i.TicketId == ticket.Id && i.QuestionId == questionId && i.ConsumedAt == null &&
                (i.Kind == "SYNC_TIMEOUT" || i.Kind == "UPLOAD_PENDING" || i.Kind == "NO_VALID_RECORDING"), ct))
            return false;
        if (turns.Count != 0)
        {
            if (!await HasReceiptsAsync(db, turns, ct)) return false;
            await QueueAsync(db, turns[0], now, ct);
        }
        if (!ticket.FinishedRoleplayQuestionIds.Contains(questionId))
            ticket.FinishedRoleplayQuestionIds = [.. ticket.FinishedRoleplayQuestionIds, questionId];
        return true;
    }

    // Server auto-submit also covers clients which crashed before sending Finish.
    internal static async Task OnSubmissionAsync(IApplicationDbContext db,
        IEnumerable<ExamQuestionSubmission> answers, DateTime now, CancellationToken ct)
    {
        foreach (var group in answers.GroupBy(a => a.ExamQuestionId))
        {
            var turns = group.OrderBy(a => a.FollowUpIndex).ToArray();
            if (turns[0].RoleplayResponseMode != null && NeedsGrade(turns[0]) &&
                await HasReceiptsAsync(db, turns, ct))
                await QueueAsync(db, turns[0], now, ct);
        }
    }

    // Follow-up generation persists the student's transcript before returning the AI reply.
    // That is still an ungraded turn, including when the client closes after a single exchange.
    private static bool NeedsGrade(ExamQuestionSubmission root) =>
        root.GradingStatus is "pending" or "transcribed" && !root.AiScore.HasValue && !root.FinalScore.HasValue;

    private static async Task QueueAsync(IApplicationDbContext db, ExamQuestionSubmission root,
        DateTime now, CancellationToken ct)
    {
        if (!NeedsGrade(root)) return;
        var job = db.GradingJobs.Local.FirstOrDefault(j => j.SubmissionId == root.Id)
            ?? await db.GradingJobs.SingleOrDefaultAsync(j => j.SubmissionId == root.Id, ct);
        if (job == null)
            db.GradingJobs.Add(new GradingJob { SubmissionId = root.Id, NextAttemptAt = now, CreatedAt = now, UpdatedAt = now });
        else if (job.Status == "pending" && job.AttemptCount == 0 && job.WaitForSectionStateId != null)
        {
            // Lift only a legacy section delay. Do not reset a worker lease or retry backoff.
            job.WaitForSectionStateId = null;
            job.NextAttemptAt = job.UpdatedAt = now;
        }
    }

    public static async Task<bool> CanGradeAsync(IApplicationDbContext db, StudentExamTicket ticket,
        IReadOnlyList<ExamQuestionSubmission> turns, CancellationToken ct)
    {
        if (turns.Count == 0 || ticket.IsLocked || ticket.Id != turns[0].TicketId) return false;
        var closed = ticket.Status == ExamTicketStatus.InProgress
            ? ticket.FinishedRoleplayQuestionIds.Contains(turns[0].ExamQuestionId)
            : ticket.Status == ExamTicketStatus.Submitted && ticket.SubmittedAt.HasValue;
        return closed && await HasReceiptsAsync(db, turns, ct);
    }

    private static async Task<bool> HasReceiptsAsync(IApplicationDbContext db,
        IReadOnlyList<ExamQuestionSubmission> turns, CancellationToken ct)
    {
        var root = turns[0];
        if (root.RoleplayResponseMode == null) return false;
        var incidents = await db.OperationalIncidents()
            .Where(i => i.TicketId == root.TicketId && i.QuestionId == root.ExamQuestionId).ToListAsync(ct);
        incidents.RemoveAll(i => i.ConsumedAt.HasValue && i.Status == "RESOLVED");
        foreach (var incident in incidents.Where(i => i.Kind is "SYNC_TIMEOUT" or "UPLOAD_PENDING"))
        {
            var index = RecoveryGate.Turn(incident.CaptureId);
            if (index < 0 || index >= turns.Count || !string.Equals(RecoveryGate.Hash(incident.CaptureId),
                    turns[index].AudioHashSha256, StringComparison.OrdinalIgnoreCase)) return false;
        }
        // A pending upload for another task must not hold this conversation. Do not expose
        // the internal per-question manifest via the student submission status endpoint.
        var receipts = OfficialExamReconciliation05AHelper.BuildManifest(
            [(root.ExamQuestionId, root.QuestionItemId)], turns, incidents);
        if (receipts.Count != turns.Count) return false;
        for (var i = 0; i < turns.Count; i++)
        {
            var turn = turns[i];
            var receipt = receipts[i];
            if (turn.TicketId != root.TicketId || turn.FollowUpIndex != i || turn.IsFollowUp != (i > 0) ||
                turn.ParentSubmissionId != (i == 0 ? (Guid?)null : turns[i - 1].Id) ||
                turn.RoleplayResponseMode != root.RoleplayResponseMode || !turn.RecordingFinalized ||
                string.IsNullOrWhiteSpace(turn.AudioObjectKey) || receipt.SubmissionId != turn.Id ||
                receipt.FollowUpIndex != i || receipt.State != "RECEIVED" || receipt.AnswerKind != "AUDIO" ||
                !string.Equals(receipt.Sha256, turn.AudioHashSha256, StringComparison.OrdinalIgnoreCase))
                return false;
        }
        return true;
    }
}
