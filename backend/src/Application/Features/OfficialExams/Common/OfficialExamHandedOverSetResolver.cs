using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

public sealed record ResolvedSlotRuntimeConfig(
    Guid? StructureSlotId,
    Guid? SectionId,
    int SectionOrderIndex,
    int SlotOrderInSection,
    string? QuestionTypeName,
    decimal MaxPoints,
    string InputMode,
    int? TranscriptBufferSeconds,
    bool HasFollowUp,
    int MaxFollowUpQuestions,
    string ArchetypeCode = QuestionArchetype.OralStandard,
    string GradingMode = SlotGradingMode.TranscriptRubric,
    int? DurationSeconds = null,
    int? PrepSeconds = null,
    int MinSubItems = 0,
    int MaxSubItems = 0,
    Guid? ContextSourceSlotId = null,
    int? MaxAudioPlays = null,
    bool AllowNotepad = false,
    bool KeepStimulusVisible = true,
    bool HasStrictSlotTimers = false,
    bool AllowSlotCarryOver = false,
    int MaxReRecordings = 0,
    bool AllowRecordingPlayback = true,
    string? RoleplayResponseMode = null);

/// <summary>
/// Nguồn sự thật duy nhất để truy vấn các Bộ đề đã bàn giao vào Kỳ thi (official_exam_session_sets),
/// tự đồng bộ danh sách thí sinh (official_exam_candidates) và đọc cấu hình per-slot cho Kiosk/Grading.
/// </summary>
public static class OfficialExamHandedOverSetResolver
{
    public static IQueryable<OfficialExamSessionSet> QueryActiveSessionSets(
        IApplicationDbContext db,
        Guid sessionId) =>
        db.OfficialExamSessionSets
            .Where(ss => ss.SessionId == sessionId
                && ss.RevokedAt == null
                && ss.ExamSet.IsActive
                && ss.ExamSet.Status == ExamSetStatus.Official);

    public static Task<List<OfficialExamSessionSet>> GetActiveSessionSetsAsync(
        IApplicationDbContext db,
        Guid sessionId,
        CancellationToken ct) =>
        QueryActiveSessionSets(db, sessionId)
            .AsNoTracking()
            .Include(ss => ss.ExamSet)
            .OrderBy(ss => ss.HandedOverAt)
            .ThenBy(ss => ss.ExamSet.SetCode)
            .ToListAsync(ct);

    public static async Task<OfficialExamCandidate> EnsureCandidateAsync(
        IApplicationDbContext db,
        Guid sessionId,
        Guid studentId,
        Guid? actorUserId,
        CancellationToken ct)
    {
        var existing = await db.OfficialExamCandidates
            .FirstOrDefaultAsync(c => c.SessionId == sessionId && c.StudentId == studentId, ct);
        if (existing is not null)
        {
            return existing;
        }

        var candidate = new OfficialExamCandidate
        {
            Id = Guid.NewGuid(),
            SessionId = sessionId,
            StudentId = studentId,
            ImportedBy = actorUserId,
            ImportedAt = DateTime.UtcNow
        };
        db.OfficialExamCandidates.Add(candidate);
        return candidate;
    }

    public static ResolvedSlotRuntimeConfig ResolveSlotConfig(ExamSetQuestion? examSetQuestion, int totalQuestionsFallback = 1)
    {
        var slot = examSetQuestion?.StructureSlot;
        if (slot is null)
        {
            var equalWeight = totalQuestionsFallback > 0
                ? Math.Round(10.00m / totalQuestionsFallback, 2, MidpointRounding.AwayFromZero)
                : 10.00m;
            var fallbackArchetype = examSetQuestion?.ExamQuestion?.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard;
            var fallbackGradingMode = QuestionArchetype.GetDefaultGradingMode(fallbackArchetype);
            return new ResolvedSlotRuntimeConfig(
                StructureSlotId: examSetQuestion?.StructureSlotId,
                SectionId: null,
                SectionOrderIndex: 1,
                SlotOrderInSection: examSetQuestion?.OrderIndex ?? 1,
                QuestionTypeName: examSetQuestion?.ExamQuestion?.QuestionType?.Name,
                MaxPoints: equalWeight,
                InputMode: ExamInputMode.VoiceWithTranscriptEdit,
                TranscriptBufferSeconds: 60,
                HasFollowUp: false,
                MaxFollowUpQuestions: 0,
                ArchetypeCode: fallbackArchetype,
                GradingMode: fallbackGradingMode);
        }

        var archetypeCode = slot.QuestionType?.ArchetypeCode
            ?? examSetQuestion?.ExamQuestion?.QuestionType?.ArchetypeCode
            ?? QuestionArchetype.OralStandard;
        var gradingMode = SlotGradingMode.IsValid(slot.GradingMode)
            ? slot.GradingMode
            : QuestionArchetype.GetDefaultGradingMode(archetypeCode);
        var isTextWriting = string.Equals(archetypeCode, QuestionArchetype.TextWriting, StringComparison.Ordinal)
            || string.Equals(gradingMode, SlotGradingMode.TextRubric, StringComparison.Ordinal);

        var mode = string.Equals(slot.InputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase)
            ? ExamInputMode.VoiceOnly
            : ExamInputMode.VoiceWithTranscriptEdit;
        var buffer = mode == ExamInputMode.VoiceOnly
            ? (int?)null
            : Math.Clamp(slot.TranscriptBufferSeconds ?? 60, 10, 300);
        // Missing responseMode preserves the published blueprint's original turn limit.
        var responseMode = archetypeCode == QuestionArchetype.AiRoleplay && slot.HasFollowUp
            ? SlotPresentationRules.ReadRoleplay(slot.RoleplayRulesJson)?.ResponseMode
            : null;
        if (!RoleplayRules.IsConversationMode(responseMode)) responseMode = null;
        var maxFollowUps = responseMode is not null ? int.MaxValue : (!isTextWriting && slot.HasFollowUp)
            ? Math.Clamp(slot.MaxFollowUpQuestions <= 0 ? 2 : slot.MaxFollowUpQuestions, 1, 5)
            : 0;

        return new ResolvedSlotRuntimeConfig(
            StructureSlotId: slot.Id,
            SectionId: slot.SectionId,
            SectionOrderIndex: slot.Section?.OrderIndex ?? 1,
            SlotOrderInSection: slot.SlotOrderInSection,
            QuestionTypeName: slot.QuestionType?.Name ?? examSetQuestion?.ExamQuestion?.QuestionType?.Name,
            MaxPoints: slot.MaxPoints,
            InputMode: responseMode is null ? mode : ExamInputMode.VoiceOnly,
            TranscriptBufferSeconds: responseMode is null ? buffer : null,
            HasFollowUp: !isTextWriting && slot.HasFollowUp && maxFollowUps > 0,
            MaxFollowUpQuestions: maxFollowUps,
            ArchetypeCode: archetypeCode,
            GradingMode: gradingMode,
            DurationSeconds: slot.DurationSeconds,
            PrepSeconds: null,
            MinSubItems: slot.MinSubItems,
            MaxSubItems: slot.MaxSubItems,
            ContextSourceSlotId: slot.ContextSourceSlotId,
            MaxAudioPlays: slot.MaxAudioPlays,
            MaxReRecordings: responseMode is null ? slot.MaxReRecordings : 0,
            AllowRecordingPlayback: responseMode is null && slot.AllowRecordingPlayback,
            AllowNotepad: slot.AllowNotepad,
            KeepStimulusVisible: slot.KeepStimulusVisible,
            HasStrictSlotTimers: slot.Section?.HasStrictSlotTimers ?? false,
            AllowSlotCarryOver: slot.Section?.AllowSlotCarryOver ?? false,
            RoleplayResponseMode: responseMode);
    }

    public static ResolvedSlotRuntimeConfig ResolveTicketAggregateFallback(IReadOnlyCollection<ExamSetQuestion>? examSetQuestions)
    {
        if (examSetQuestions is null || examSetQuestions.Count == 0)
        {
            return new ResolvedSlotRuntimeConfig(
                null, null, 1, 1, null, 10.00m, ExamInputMode.VoiceWithTranscriptEdit, 60, false, 0);
        }

        var configs = examSetQuestions
            .OrderBy(q => q.OrderIndex)
            .Select(q => ResolveSlotConfig(q, examSetQuestions.Count))
            .ToList();
        var anyTranscriptEdit = configs.Any(c => c.InputMode == ExamInputMode.VoiceWithTranscriptEdit);
        var firstBuffer = configs.FirstOrDefault(c => c.TranscriptBufferSeconds.HasValue)?.TranscriptBufferSeconds ?? 60;
        var anyFollowUp = configs.Any(c => c.HasFollowUp);
        var maxFollowUps = configs.Max(c => c.MaxFollowUpQuestions);
        return new ResolvedSlotRuntimeConfig(
            configs[0].StructureSlotId,
            configs[0].SectionId,
            1,
            1,
            configs[0].QuestionTypeName,
            10.00m,
            anyTranscriptEdit ? ExamInputMode.VoiceWithTranscriptEdit : ExamInputMode.VoiceOnly,
            anyTranscriptEdit ? firstBuffer : null,
            anyFollowUp,
            maxFollowUps);
    }
}
