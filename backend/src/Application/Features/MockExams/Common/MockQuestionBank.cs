using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Practice.Common;
using OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.MockExams.Common;

internal static class MockQuestionBank
{
    internal sealed record Requirement(CourseQuestionType Type, string Difficulty, int MinItems, int MaxItems);
    internal sealed record Candidate(Guid Id, Guid? TypeId, string Difficulty, int Items, string? AudioKey);

    internal static IQueryable<PracticeQuestion> Approved(IApplicationDbContext db, Guid courseId) =>
        db.PracticeQuestions.AsNoTracking().Where(q => q.CourseId == courseId && q.IsActive &&
            !q.IsDeleted && q.ApprovalStatus == ApprovalStatus.Approved);

    internal static async Task<string?> ValidateAsync(IApplicationDbContext db, Course course,
        IReadOnlyList<Requirement> slots, CancellationToken ct)
    {
        var candidates = await Approved(db, course.Id)
            .Select(q => new Candidate(q.Id, q.QuestionTypeId, q.Difficulty, q.Items.Count, q.AudioObjectKey))
            .ToListAsync(ct);
        return Match(course, slots, candidates).Error;
    }

    // One distinct approved question per slot, even if two item-count ranges overlap.
    internal static (Guid[] Ids, string? Error) Match(Course course, IReadOnlyList<Requirement> slots,
        IReadOnlyList<Candidate> candidates, bool legacyDifficulty = false)
    {
        var english = SpeechCourseLanguage.IsEnglishAcademicCourse(course.AcademicProgram?.Code, course.Code);
        var strict = !english && !legacyDifficulty;
        var options = slots.Select(slot =>
        {
            var type = slot.Type;
            var multi = type.ArchetypeCode is QuestionArchetype.StimulusMultiOral or QuestionArchetype.OralClozeReadAloud;
            var listening = multi && GenerateQuestionsFromCloCommandHandler.IsListeningQuestionType(type);
            var legacyOral = !english && type.ArchetypeCode == QuestionArchetype.OralStandard &&
                string.Equals(type.Code, "MOCK_STD", StringComparison.OrdinalIgnoreCase);
            return candidates.Where(q => (q.TypeId == type.Id || (legacyOral && q.TypeId == null))
                && (!strict || string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase))
                && q.Items >= (multi ? Math.Max(1, slot.MinItems) : slot.MinItems)
                && (slot.MaxItems <= 0 || q.Items <= slot.MaxItems)
                && (!listening || PracticeQuestionDtoHelper.IsValidCourseScopedPrivateAudioKey(q.AudioKey, course.Id)))
                .OrderByDescending(q => string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase))
                .Select(q => q.Id).ToArray();
        }).ToArray();

        var owner = new Dictionary<Guid, int>();
        var ids = new Guid[slots.Count];
        bool Assign(int index, HashSet<Guid> seen)
        {
            foreach (var id in options[index])
            {
                if (!seen.Add(id)) continue;
                if (owner.TryGetValue(id, out var previous) && !Assign(previous, seen)) continue;
                owner[id] = index;
                ids[index] = id;
                return true;
            }
            return false;
        }

        foreach (var index in Enumerable.Range(0, slots.Count).OrderBy(i => options[i].Length))
            Assign(index, []);

        if (owner.Count == slots.Count) return (ids, null);
        var shortages = Enumerable.Range(0, slots.Count)
            .GroupBy(i => (slots[i].Type.Id, Difficulty: strict ? slots[i].Difficulty.ToLowerInvariant() : ""))
            .Where(group => group.Any(i => ids[i] == Guid.Empty))
            .Select(group =>
            {
                var difficulty = group.Key.Difficulty switch
                {
                    "easy" => " · Dễ", "medium" => " · Trung bình", "hard" => " · Khó", _ => ""
                };
                var count = group.Count();
                var available = group.Count(i => ids[i] != Guid.Empty);
                return $"{slots[group.First()].Type.Name}{difficulty} có {available}/{count} câu, thiếu {count - available} câu.";
            });
        return ([], "CONFLICT: MOCK_BANK_INSUFFICIENT: Ngân hàng luyện tập chưa đủ câu đã duyệt phù hợp. " +
            string.Join(" ", shortages));
    }
}
