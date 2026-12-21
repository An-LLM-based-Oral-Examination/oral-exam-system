using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public static class RecordingPolicy
{
    public static void Seal(ExamQuestionSubmission answer, IApplicationDbContext db, DateTime now)
    {
        answer.RecordingFinalized = true;
        foreach (var option in answer.RecordingTakes)
            if (option.ObjectKey != answer.AudioObjectKey)
                db.PendingRecordingDeletions.Add(new PendingRecordingDeletion { ObjectKey = option.ObjectKey, DeleteAfterUtc = now });
        answer.RecordingTakes.Clear();
    }

    public static async Task SealPendingAsync(IApplicationDbContext db, Guid ticketId,
        IReadOnlyCollection<Guid>? sectionIds, DateTime now, CancellationToken ct)
    {
        var query = db.ExamQuestionSubmissions.Where(s => s.TicketId == ticketId
            && s.SelectedTakeNumber != null && !s.RecordingFinalized);
        if (sectionIds != null)
            query = query.Where(s => db.TicketSectionStates.Any(p =>
                p.Id == s.GradingJob!.WaitForSectionStateId && sectionIds.Contains(p.SectionId)));
        foreach (var answer in await query.Include(s => s.RecordingTakes).ToListAsync(ct))
            Seal(answer, db, now);
    }

    // A sent conversation turn has already fixed the context for the next prompt.
    public static bool CanReplace(ResolvedSlotRuntimeConfig slot, string archetype,
        ExamQuestionSubmission saved, int? expectedCount, Guid shiftId, bool hasUnconsumedGrant = false) =>
        !saved.RecordingFinalized && !saved.IsFollowUp && saved.AudioVerifiedAt.HasValue && saved.AudioObjectKey is string key &&
        key.StartsWith($"official-exams/{shiftId:D}/{saved.TicketId:D}/", StringComparison.Ordinal) &&
        saved.RecordingCount == expectedCount && saved.RecordingCount <= slot.MaxReRecordings + (hasUnconsumedGrant ? 1 : 0) &&
        saved.GradingStatus == "pending" && !saved.GradingStartedAt.HasValue &&
        !saved.AiScore.HasValue && !saved.FinalScore.HasValue &&
        saved.FollowUpGenerationStatus is null && saved.GeneratedFollowUpPrompt is null &&
        !string.Equals(archetype, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase);
}
