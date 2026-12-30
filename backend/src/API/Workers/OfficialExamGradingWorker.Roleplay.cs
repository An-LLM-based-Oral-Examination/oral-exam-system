using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.Queries.GetOfficialExamSubmissionStatus;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.API.Workers;

public sealed partial class OfficialExamGradingWorker
{
    private sealed class RoleplayAudioTooLargeException()
        : IOException("One roleplay recording exceeds the inline audio budget. Lecturer review required.");

    private static async Task GradeRoleplayAsync(
        OralExamDbContext context, IServiceProvider services, ExamQuestionSubmission root, GradingJob job,
        int attempt, bool enforceLease, Rubric? slotRubric, string? scoringNotes, CancellationToken ct)
    {
        if (root.IsFollowUp || root.Ticket.IsLocked || root.Ticket.Status == ExamTicketStatus.Published)
        {
            // An old/duplicate job for a child must never create another evaluation.
            await ReleaseConversationJobAsync(context, root, job, attempt, enforceLease, complete: true, ct);
            return;
        }

        var turns = await Conversation(context, root).AsNoTracking().ToListAsync(ct);
        if (root.Ticket.PendingAnswerCount != 0 || !await HasConversationReceiptsAsync(context, root.Ticket.StudentId, turns, ct)
            || turns.Any(t => t.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing &&
                t.FollowUpGenerationStartedAt > DateTime.UtcNow.AddSeconds(-OfficialExamRules.FollowUpInFlightLeaseExtensionSeconds)))
        {
            await ReleaseConversationJobAsync(context, root, job, attempt, enforceLease, complete: false, ct);
            return;
        }

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct);
        budget.CancelAfter(MaxJobExecutionBudget);
        var token = budget.Token;
        var criteria = (slotRubric ?? root.ExamQuestion.Rubric).Criteria.OrderBy(c => c.OrderIndex).ToList();
        if (criteria.Count == 0 || criteria.Sum(c => c.MaxScore) != 10m)
            throw new InvalidDataException("Invalid roleplay rubric.");
        var request = new AiGradingRequest
        {
            QuestionArchetype = QuestionArchetype.AiRoleplay,
            QuestionContent = root.ExamQuestion.Content + KioskQuestionPresentation.RoleplayGradingRoles(root.ExamQuestion.AuthoringConfigJson),
            SlotScoringRuleNotes = scoringNotes,
            Criteria = criteria.Select(c => new AiGradingCriterion
            {
                Id = c.Id.ToString(), Name = c.CriterionName, Description = c.Description ?? string.Empty,
                MaxScore = c.MaxScore, Weight = c.Weight, BandDescriptorsJson = c.BandDescriptorsJson
            }).ToList()
        };
        var grader = services.GetRequiredService<IRoleplayGradingService>();
        var (evidence, earlierTurns) = await ReadConversationAudioAsync(services, grader, request, turns, token);
        var outage = turns.Any(t => t.FollowUpGenerationStatus is OfficialExamRules.FollowUpStatusSkippedSystemError
            or OfficialExamRules.FollowUpStatusProcessing);
        if (outage && turns.All(t => string.IsNullOrWhiteSpace(t.TranscriptWhisper)))
            throw new InvalidDataException("Roleplay outage with insufficient speech evidence. Lecturer review required.");

        var result = await ExecuteGradingWithTransientRetryAsync(
            cancellation => grader.GradeConversationAsync(request, evidence, cancellation, earlierTurns), token);
        if (result.Details.Count != criteria.Count || result.ConfidenceScore is < 0m or > 1m ||
            criteria.Any(c => result.Details.Count(d => Guid.TryParse(d.CriterionId, out var id) && id == c.Id
                && d.Score >= 0m && d.Score <= c.MaxScore) != 1))
            throw new InvalidDataException("Incomplete roleplay rubric evaluation.");

        var details = result.Details.Select(d => (Guid.Parse(d.CriterionId), Math.Round(d.Score, 2, MidpointRounding.AwayFromZero),
            d.Comment ?? string.Empty)).ToList();
        var total = details.Sum(d => d.Item2);
        var uncertain = result.ConfidenceScore < SuspiciousConfidenceThreshold;
        var batched = earlierTurns.Count != 0;
        var reason = MergeSuspiciousReasons(result.SuspiciousReason,
            batched ? "Hội thoại dài được phân tích theo lô. Giảng viên cần đối chiếu các bản ghi gốc." : null,
            earlierTurns.Any(t => t.Mismatch) ? "Có khác biệt giữa bản ghi và lời thoại được nhận dạng." : null,
            outage ? "Hội thoại bị gián đoạn do lỗi hệ thống. Giảng viên cần kiểm tra bản ghi." : null,
            uncertain ? "Độ tin cậy chấm hội thoại thấp." : null);
        await PersistGradedSubmissionUnderTicketLockAsync(context, root.TicketId, root.Ticket.StudentId, root.Id,
            job.Id, attempt, enforceLease, null, null, null, null, null, total, result.ConfidenceScore, result.Feedback,
            null, batched || outage || uncertain || result.IsSuspicious, reason, details, DateTime.UtcNow,
            cancellationToken: ct, roleplayTurns: turns);
    }

    private static IOrderedQueryable<ExamQuestionSubmission> Conversation(OralExamDbContext context, ExamQuestionSubmission root) =>
        context.ExamQuestionSubmissions.Where(t => t.TicketId == root.TicketId &&
            t.ExamQuestionId == root.ExamQuestionId && t.QuestionItemId == root.QuestionItemId).OrderBy(t => t.FollowUpIndex);

    private static async Task<bool> HasConversationReceiptsAsync(OralExamDbContext context, Guid studentId,
        IReadOnlyList<ExamQuestionSubmission> turns, CancellationToken ct)
    {
        if (turns.Count == 0) return false;
        var root = turns[0];
        // The V3 manifest reports evidence. Verify the dialogue chain separately.
        var status = await new GetOfficialExamSubmissionStatusQueryHandler(context).Handle(new(studentId, root.TicketId), ct);
        if (!status.IsSuccess || status.Value.Status != ExamTicketStatus.Submitted ||
            status.Value.RequiredAnswers is not { } receipts) return false;
        var received = receipts.Where(r => r.QuestionId == root.ExamQuestionId && r.QuestionItemId == root.QuestionItemId)
            .OrderBy(r => r.FollowUpIndex).ToArray();
        if (received.Length != turns.Count) return false;
        for (var index = 0; index < turns.Count; index++)
        {
            var turn = turns[index];
            var receipt = received[index];
            if (turn.FollowUpIndex != index || turn.IsFollowUp != (index > 0) ||
                turn.ParentSubmissionId != (index == 0 ? (Guid?)null : turns[index - 1].Id) ||
                turn.RoleplayResponseMode != root.RoleplayResponseMode || !turn.RecordingFinalized ||
                receipt.FollowUpIndex != index || receipt.State != "RECEIVED" || receipt.AnswerKind != "AUDIO" ||
                receipt.SubmissionId != turn.Id || receipt.Sha256 is not { Length: 64 } ||
                !string.Equals(receipt.Sha256, turn.AudioHashSha256, StringComparison.OrdinalIgnoreCase))
                return false;
        }
        return true;
    }

    private static async Task<(List<RoleplayGradingTurn> Audio, List<RoleplayAudioObservation> Earlier)>
        ReadConversationAudioAsync(IServiceProvider services, IRoleplayGradingService grader, AiGradingRequest request,
        IReadOnlyList<ExamQuestionSubmission> turns, CancellationToken ct)
    {
        var storage = services.GetRequiredService<IStorageService>();
        var evidence = new List<RoleplayGradingTurn>();
        var earlier = new List<RoleplayAudioObservation>();
        var remaining = MaxAudioNativeBytes;
        foreach (var turn in turns)
        {
            if (turn.AudioObjectKey is not string key || !IsInternalR2ObjectKey(key))
                throw new InvalidDataException("Missing roleplay audio object.");
            // Never cut a container mid-stream or discard a turn to fit an inline request.
            byte[] bytes;
            await using (var stream = await storage.OpenReadStreamAsync(key, ct))
            {
                var (audio, exceeded) = await ReadStreamWithCapAsync(stream, MaxAudioNativeBytes, ct);
                if (exceeded) throw new RoleplayAudioTooLargeException();
                if (audio is not { Length: > 0 })
                    throw new InvalidDataException("A roleplay recording is empty. Review required.");
                bytes = audio;
            }
            if (!string.Equals(Convert.ToHexString(SHA256.HashData(bytes)), turn.AudioHashSha256, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("AUDIO_INTEGRITY_MISMATCH");
            if (bytes.Length > remaining)
            {
                // Limit output tokens for observations. Keep the final batch multimodal and score exactly once.
                foreach (var batch in evidence.Chunk(12))
                {
                    var observations = await ExecuteGradingWithTransientRetryAsync(
                        cancellation => grader.ObserveAudioAsync(request, batch, cancellation), ct);
                    if (observations.Count != batch.Length || observations.Any(o => string.IsNullOrWhiteSpace(o.SpeechEvidence)))
                        throw new InvalidDataException("Incomplete roleplay audio observations.");
                    earlier.AddRange(observations);
                }
                evidence.Clear();
                remaining = MaxAudioNativeBytes;
            }
            remaining -= bytes.Length;
            if (string.IsNullOrWhiteSpace(turn.TranscriptWhisper))
            {
                var transcript = await TranscribeBufferWithTransientRetryAsync(services.GetRequiredService<ISpeechToTextService>(),
                    bytes, Path.GetFileName(key), SpeechCourseLanguage.EnglishHint, ct);
                turn.TranscriptWhisper = transcript.Text;
                turn.TimestampsWhisper = transcript.TimestampsJson;
            }
            evidence.Add(new RoleplayGradingTurn(turn.TranscriptWhisper ?? string.Empty, turn.GeneratedFollowUpPrompt, bytes,
                ResolveAudioMimeTypeFromObjectKey(key)));
        }
        return (evidence, earlier);
    }

    // Called only under the existing ticket lock, after checking the worker lease and grade immutability.
    private static async Task<bool> ApplyRoleplayEvidenceAsync(OralExamDbContext context, ExamQuestionSubmission root,
        IReadOnlyList<ExamQuestionSubmission> evidence, CancellationToken ct)
    {
        var ticket = await context.StudentExamTickets.AsNoTracking().FirstAsync(t => t.Id == root.TicketId, ct);
        var current = await Conversation(context, root).ToListAsync(ct);
        if (ticket.PendingAnswerCount != 0 || current.Count != evidence.Count ||
            !await HasConversationReceiptsAsync(context, ticket.StudentId, current, ct) ||
            current.Zip(evidence).Any(p => p.First.Id != p.Second.Id || p.First.AudioHashSha256 != p.Second.AudioHashSha256 ||
                p.First.GeneratedFollowUpPrompt != p.Second.GeneratedFollowUpPrompt ||
                p.First.FollowUpGenerationStatus != p.Second.FollowUpGenerationStatus)) return false;
        foreach (var (turn, snapshot) in current.Zip(evidence))
        {
            // A stale generation lease after final submission cannot resume the conversation.
            // Keep it visible to the lecturer, including when the outage was on a child turn.
            if (turn.FollowUpGenerationStatus == OfficialExamRules.FollowUpStatusProcessing)
            {
                turn.FollowUpGenerationStatus = OfficialExamRules.FollowUpStatusSkippedSystemError;
                turn.FollowUpGenerationCompletedAt = DateTime.UtcNow;
            }
            if (string.IsNullOrWhiteSpace(turn.TranscriptWhisper))
            {
                turn.TranscriptWhisper = snapshot.TranscriptWhisper;
                turn.TimestampsWhisper = snapshot.TimestampsWhisper;
            }
            if (turn.IsFollowUp && !IsSubmissionTerminal(turn.GradingStatus)) turn.GradingStatus = "ai_graded";
        }
        return true;
    }

    private static void DeferConversation(GradingJob job, DateTime now)
    {
        job.Status = "pending";
        job.NextAttemptAt = now.AddSeconds(30);
        job.LockedUntil = null;
        job.UpdatedAt = now;
    }

    private static Task ReleaseConversationJobAsync(OralExamDbContext context, ExamQuestionSubmission submission,
        GradingJob job, int attempt, bool enforceLease, bool complete, CancellationToken ct) =>
        context.ExecuteTicketDecisionAsync(submission.TicketId, async token =>
        {
            context.ChangeTracker.Clear();
            var tracked = await context.GradingJobs.FirstOrDefaultAsync(j => j.Id == job.Id, token);
            if (HasLostJobLease(tracked, attempt, enforceLease)) return true;
            if (complete) CompleteJob(tracked!, DateTime.UtcNow);
            else DeferConversation(tracked!, DateTime.UtcNow);
            await context.SaveChangesAsync(token);
            return true;
        }, ct);
}
