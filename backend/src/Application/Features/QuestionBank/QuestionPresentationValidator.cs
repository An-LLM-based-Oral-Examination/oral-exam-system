using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank;

public static class QuestionPresentationValidator
{
    private const string Prefix = "SLOT_PRESENTATION_MISMATCH: ";

    internal static string? CheckBands(Rubric? rubric)
    {
        if (rubric is null) return null;
        foreach (var criterion in rubric.Criteria)
        {
            var (_, error) = RubricBandDescriptorHelper.NormalizeRawJson(criterion.BandDescriptorsJson);
            if (error != null) return $"{criterion.CriterionName}: {error}";
        }
        return null;
    }

    // Load the exact referenced structures once for the whole request.
    public static async Task<Dictionary<Guid, string>> CheckAsync(IApplicationDbContext db,
        IReadOnlyCollection<ExamQuestion> questions, bool complete, CancellationToken ct)
    {
        var errors = new Dictionary<Guid, string>();
        if (questions.Count == 0) return errors;
        var ids = questions.Select(q => q.QuestionTypeId).Distinct().ToArray();
        var types = await db.CourseQuestionTypes.AsNoTracking().Where(t => ids.Contains(t.Id))
            .ToDictionaryAsync(t => t.Id, ct);
        var structures = questions.Where(q => q.StructureId.HasValue).Select(q => q.StructureId!.Value).Distinct().ToArray();
        List<ExamStructureSlot> slots = structures.Length == 0 ? [] : await db.ExamStructureSlots
            .AsNoTrackingWithIdentityResolution().Include(s => s.QuestionType)
            .Include(s => s.Structure).ThenInclude(s => s.Course).ThenInclude(c => c.AcademicProgram)
            .Where(s => structures.Contains(s.StructureId) && ids.Contains(s.QuestionTypeId)
                && s.Structure.IsActive && s.Structure.StructureKind == ExamStructureKind.Official)
            .OrderBy(s => s.GlobalOrderIndex).ToListAsync(ct);
        foreach (var q in questions)
        {
            var type = types.GetValueOrDefault(q.QuestionTypeId);
            if (type == null || type.CourseId != q.CourseId)
            {
                errors[q.Id] = Prefix + "Loại câu hỏi không thuộc môn học.";
                continue;
            }
            var error = Check(q, type, complete);
            if (error == null && q.StructureId.HasValue)
            {
                if (!complete && !slots.Any(s => s.StructureId == q.StructureId && s.QuestionTypeId == q.QuestionTypeId)) continue;
                error = Prefix + "Khung đề không có vị trí phù hợp với loại câu hỏi.";
                foreach (var slot in slots.Where(s => s.StructureId == q.StructureId &&
                    s.QuestionTypeId == q.QuestionTypeId && s.Structure.CourseId == q.CourseId))
                {
                    error = CheckSlot(q, slot, complete);
                    if (error == null) break;
                }
            }
            if (error != null) errors[q.Id] = error;
        }
        return errors;
    }

    public static string? Check(ExamQuestion q, CourseQuestionType type, bool complete)
    {
        var json = q.AuthoringConfigJson;
        var (_, _, configError) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(json);
        if (configError != null) return Prefix + configError;
        var card = KioskQuestionPresentation.Read(json);
        if (card == null && !string.IsNullOrWhiteSpace(json))
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("presentation", out _))
                return Prefix + "Cấu hình presentation không hợp lệ hoặc thiếu version 1.";
        }
        var rows = q.Items.OrderBy(i => i.OrderIndex).ToArray();
        if (rows.Length > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion ||
            rows.Where((i, n) => i.OrderIndex != n + 1 || string.IsNullOrWhiteSpace(i.PromptText)
                || i.InternalWeight is <= 0 or > 999.99m || !RubricNormalization.HasValidScorePrecision(i.InternalWeight)).Any())
            return Prefix + "Kiểm tra nội dung, thứ tự liên tiếp từ 1 và trọng số câu con.";

        var multi = type.ArchetypeCode == QuestionArchetype.StimulusMultiOral ||
            type.Code is "READING_MULTI_ORAL" or "LISTENING_SPEAKING" or "CUE_CARD_MULTI";
        var role = type.ArchetypeCode == QuestionArchetype.AiRoleplay || type.Code == "AI_ROLEPLAY";
        var cloze = type.ArchetypeCode == QuestionArchetype.OralClozeReadAloud || type.Code == "READ_ALOUD_CLOZE";
        if (complete && multi && rows.Length == 0) return Prefix + "Bài nhiều câu cần câu hỏi con.";
        if (card?.Groups is { Length: > 0 } groups)
        {
            if (!multi || groups.Any(g => g == null || string.IsNullOrWhiteSpace(g.Label) ||
                g.Label.Length > 100 || g.Label.Trim() != g.Label || g.Count < 1) ||
                groups.Select(g => g.Label).Distinct(StringComparer.OrdinalIgnoreCase).Count() != groups.Length)
                return Prefix + "Kiểm tra loại bài, tên nhóm và số câu trong từng nhóm.";
            var total = groups.Sum(g => (long)g.Count);
            if (total > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion || rows.Length > total ||
                complete && rows.Length != total)
                return Prefix + "Tổng số câu trong các nhóm không khớp số câu con.";
        }
        if (role)
        {
            if (card?.StudentRole?.Length > 150 || card?.ExaminerRole?.Length > 150 ||
                card?.Cues?.Length > 10 || card?.Cues?.Any(c => string.IsNullOrWhiteSpace(c) || c.Length > 300) == true)
                return Prefix + "Mỗi vai tối đa 150 ký tự, tối đa 10 gợi ý có nội dung, mỗi gợi ý tối đa 300 ký tự.";
            if (complete && (string.IsNullOrWhiteSpace(card?.StudentRole) || string.IsNullOrWhiteSpace(card.ExaminerRole)))
                return Prefix + "Cần điền cả vai sinh viên và vai giám khảo.";
        }
        else if (card?.StudentRole != null || card?.ExaminerRole != null || card?.Cues is { Length: > 0 })
            return Prefix + "Chỉ bài đóng vai mới dùng vai và gợi ý hội thoại.";

        return cloze ? CheckCloze(q.Content, rows, complete) : null;
    }

    private static string? CheckCloze(string content, ExamQuestionItem[] rows, bool complete)
    {
        var hints = SlotPresentationRules.ReadClozeHints(content);
        if (hints.Count > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion ||
            content.Count(c => c == '[') != hints.Count || content.Count(c => c == ']') != hints.Count ||
            hints.Where((h, i) => h.Index != i + 1).Any())
            return Prefix + "Marker Cloze phải có dạng [1:h____] và đánh số liên tiếp từ 1.";
        if (complete && (hints.Count == 0 || hints.Count != rows.Length ||
            Regex.Split(content.Trim(), @"\r?\n[ \t]*\r?\n").Any(p => SlotPresentationRules.ReadClozeHints(p).Count == 0)))
            return Prefix + "Mỗi đoạn cần chỗ khuyết và mỗi marker cần đúng một đáp án.";
        for (int i = 0; i < rows.Length; i++)
        {
            var row = rows[i];
            var word = row.PromptText.Trim();
            if (!Regex.IsMatch(word, @"^[A-Za-z'-]+$") || row.InternalWeight != 1 ||
                !string.IsNullOrWhiteSpace(row.PromptTtsAudioKey) ||
                ((complete || !string.IsNullOrWhiteSpace(row.ExpectedAnswer)) &&
                    !word.Equals(row.ExpectedAnswer?.Trim(), StringComparison.OrdinalIgnoreCase)) ||
                (i < hints.Count && (word.Length != hints[i].Hint.Length ||
                    !word.StartsWith(hints[i].Hint.TrimEnd('_'), StringComparison.OrdinalIgnoreCase))))
                return Prefix + $"Kiểm tra từ khuyết thứ {i + 1}.";
        }
        return null;
    }

    private static string? CheckSlot(ExamQuestion q, ExamStructureSlot slot, bool complete)
    {
        var course = slot.Structure.Course;
        var english = SpeechCourseLanguage.IsEnglishAcademicCourse(course.AcademicProgram?.Code, course.Code);
        var error = Prefix + $"Vị trí #{slot.GlobalOrderIndex}. ";
        if ((slot.CloId.HasValue && slot.CloId != q.CloId) || (!english &&
            (!string.Equals(q.Difficulty, slot.Difficulty, StringComparison.OrdinalIgnoreCase) ||
             !string.IsNullOrWhiteSpace(slot.BloomLevel) && !string.Equals(q.BloomLevel, slot.BloomLevel, StringComparison.OrdinalIgnoreCase))))
            return error + "CLO, độ khó hoặc Bloom không khớp.";
        var prep = KioskQuestionPresentation.ValidateAuthoringPrepSeconds(q.AuthoringConfigJson, slot.DurationSeconds,
            slot.GlobalOrderIndex, slot.QuestionType.ArchetypeCode == QuestionArchetype.TextWriting || slot.GradingMode == SlotGradingMode.TextRubric);
        if (prep != null) return prep;
        if (complete)
        {
            var mismatch = SlotPresentationRules.CheckQuestion(slot, q.AuthoringConfigJson, q.Items, q.Content);
            if (mismatch != null) return mismatch;
            var result = ExamSetStructureValidator.ValidateSlotCompatibility(slot, q.Items.Count, q.AudioObjectKey,
                q.Items.Select(i => i.PromptTtsAudioKey).ToArray());
            return result.IsSuccess ? null : result.Error;
        }

        var card = KioskQuestionPresentation.Read(q.AuthoringConfigJson);
        var roles = SlotPresentationRules.ReadRoleplay(slot.RoleplayRulesJson);
        if (roles != null && card?.Cues?.Length > roles.MaxCues)
            return error + $"Tối đa {roles.MaxCues} gợi ý.";
        var declared = card?.Groups?.Sum(g => g.Count) ?? 0;
        if (slot.QuestionType.ArchetypeCode == QuestionArchetype.OralClozeReadAloud || slot.QuestionType.Code == "READ_ALOUD_CLOZE")
            declared = SlotPresentationRules.ReadClozeHints(q.Content).Count;
        if (!ExamSetStructureValidator.IsUnconfiguredLegacyClozeSlot(slot) && Math.Max(q.Items.Count, declared) > slot.MaxSubItems)
            return error + $"Tối đa {slot.MaxSubItems} câu con.";
        if (SlotPresentationRules.ReadGroups(slot.ItemGroupsJson) is not { Count: > 0 } groups) return null;
        if (groups[0].PassageCount is int passages &&
            (SlotPresentationRules.ReadClozeHints(q.Content).Count > groups[0].Count ||
             Regex.Split(q.Content.Trim(), @"\r?\n[ \t]*\r?\n").Length > passages))
            return error + "Quá số đoạn hoặc số từ khuyết.";
        if (card?.Groups is { Length: > 0 } supplied &&
            !supplied.SequenceEqual(groups.Select(g => new KioskQuestionPresentation.Group(g.Label, g.Count))))
            return error + "Nhóm câu hỏi không khớp.";
        var weights = groups.SelectMany(g => Enumerable.Repeat(g.Weight, g.Count));
        return q.Items.OrderBy(i => i.OrderIndex).Zip(weights).Any(x => x.First.InternalWeight != x.Second)
            ? error + "Trọng số câu con không khớp." : null;
    }
}
