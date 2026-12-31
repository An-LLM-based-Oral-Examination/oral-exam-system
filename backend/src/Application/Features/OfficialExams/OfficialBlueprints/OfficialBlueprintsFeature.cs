using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.OfficialBlueprints;

public sealed record BlueprintRubricCriterionDto(
    Guid? Id,
    string CriterionName,
    string? Description,
    decimal MaxScore,
    decimal Weight,
    string? BloomLevel,
    int OrderIndex,
    IReadOnlyList<RubricBandDescriptorDto>? BandDescriptors = null);

public sealed record BlueprintRubricDto(
    Guid? Id,
    string Name,
    string? Description,
    decimal TotalMaxScore,
    List<BlueprintRubricCriterionDto> Criteria);

public sealed record OfficialBlueprintSlotDto(
    Guid Id,
    Guid SectionId,
    int SlotOrderInSection,
    int GlobalOrderIndex,
    Guid QuestionTypeId,
    string QuestionTypeName,
    Guid? CloId,
    string? CloCode,
    string Difficulty,
    string? BloomLevel,
    decimal MaxPoints,
    string InputMode,
    int? TranscriptBufferSeconds,
    bool HasFollowUp,
    int MaxFollowUpQuestions,
    string ArchetypeCode = QuestionArchetype.OralStandard,
    int? DurationSeconds = null,
    int? PrepSeconds = null,
    int MinSubItems = 0,
    int MaxSubItems = 0,
    Guid? ContextSourceSlotId = null,
    int? ContextSourceGlobalOrderIndex = null,
    string GradingMode = SlotGradingMode.TranscriptRubric,
    int? MaxAudioPlays = null,
    bool AllowNotepad = false,
    bool KeepStimulusVisible = true,
    string? QuestionTypeCode = null,
    IReadOnlyList<ItemGroupRule>? ItemGroups = null,
    RoleplayRules? RoleplayRules = null,
    string? ScoringRuleNotes = null,
    string? AuthoringGuidelineNotes = null,
    int MaxReRecordings = 1,
    bool AllowRecordingPlayback = true,
    BlueprintRubricDto? Rubric = null);

public sealed record OfficialBlueprintSectionDto(
    Guid Id,
    int OrderIndex,
    string Title,
    string? Description,
    int DurationMinutes,
    List<OfficialBlueprintSlotDto> Slots,
    bool HasStrictSlotTimers = false,
    bool AllowSlotCarryOver = false,
    string? ScoringRuleNotes = null,
    string? AuthoringGuidelineNotes = null,
    BlueprintRubricDto? Rubric = null);

public sealed record OfficialBlueprintDto(
    Guid Id,
    Guid CourseId,
    string CourseCode,
    string Name,
    string StructureKind,
    int Version,
    Guid? ParentStructureId,
    int TotalQuestions,
    int EasyCount,
    int MediumCount,
    int HardCount,
    int DurationMinutes,
    int RequiredSetCount,
    bool IsActive,
    bool IsReferenced,
    Guid CreatedBy,
    DateTime CreatedAt,
    List<OfficialBlueprintSectionDto> Sections,
    string? AcademicProgramCode = null);

public sealed record ActiveOfficialBlueprintResponse(
    bool HasBlueprint,
    OfficialBlueprintDto? Blueprint);

public sealed record SaveOfficialBlueprintResponse(
    OfficialBlueprintDto Blueprint,
    bool CreatedNewVersion,
    Guid? PreviousStructureId);

public sealed record OfficialBlueprintVersionSummaryDto(
    Guid Id,
    Guid CourseId,
    string Name,
    int Version,
    Guid? ParentStructureId,
    int TotalQuestions,
    int DurationMinutes,
    int SectionCount,
    int RequiredSetCount,
    bool IsActive,
    bool IsReferenced,
    DateTime CreatedAt,
    Guid BlueprintGroupId = default);

public sealed class SaveOfficialBlueprintSlotInput
{
    public Guid? Id { get; set; }
    public int SlotOrderInSection { get; set; }
    public Guid QuestionTypeId { get; set; }
    public Guid? CloId { get; set; }
    public string Difficulty { get; set; } = QuestionDifficulty.Medium;
    public string? BloomLevel { get; set; }
    public decimal MaxPoints { get; set; }
    public string? InputMode { get; set; }
    public int? TranscriptBufferSeconds { get; set; }
    public bool HasFollowUp { get; set; }
    public int MaxFollowUpQuestions { get; set; }
    public int? DurationSeconds { get; set; }
    public int? PrepSeconds { get; set; }
    public IReadOnlyList<ItemGroupRule>? ItemGroups { get; set; }
    public RoleplayRules? RoleplayRules { get; set; }
    public int MinSubItems { get; set; }
    public int MaxSubItems { get; set; }
    public Guid? ContextSourceSlotId { get; set; }
    public int? ContextSourceGlobalOrderIndex { get; set; }
    public string? GradingMode { get; set; }
    public int? MaxReRecordings { get; set; }
    public bool AllowRecordingPlayback { get; set; } = true;
    public int? MaxAudioPlays { get; set; }
    public bool AllowNotepad { get; set; }
    public bool KeepStimulusVisible { get; set; } = true;
    public string? ScoringRuleNotes { get; set; }
    public string? AuthoringGuidelineNotes { get; set; }
    public SaveBlueprintRubricInput? Rubric { get; set; }
}

public sealed class SaveBlueprintRubricCriterionInput
{
    public string CriterionName { get; set; } = string.Empty;
    public string? Description { get; set; }
    public decimal MaxScore { get; set; }
    public decimal Weight { get; set; }
    public string? BloomLevel { get; set; }
    public int OrderIndex { get; set; }
    public List<RubricBandDescriptorDto>? BandDescriptors { get; set; }
}

public sealed class SaveBlueprintRubricInput
{
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public List<SaveBlueprintRubricCriterionInput> Criteria { get; set; } = [];
}

public sealed class SaveOfficialBlueprintSectionInput
{
    public int OrderIndex { get; set; }
    public string Title { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int DurationMinutes { get; set; }
    public bool HasStrictSlotTimers { get; set; }
    public bool AllowSlotCarryOver { get; set; }
    public string? ScoringRuleNotes { get; set; }
    public string? AuthoringGuidelineNotes { get; set; }
    public SaveBlueprintRubricInput? Rubric { get; set; }
    public List<SaveOfficialBlueprintSlotInput> Slots { get; set; } = [];
}

public sealed class SaveOfficialBlueprintRequest
{
    public Guid? StructureId { get; set; }
    public bool CreateIndependent { get; set; }
    public string Name { get; set; } = string.Empty;
    // Accepted for legacy clients only. The examination officer owns the session quantity.
    public int RequiredSetCount { get; set; } = 1;
    public List<SaveOfficialBlueprintSectionInput> Sections { get; set; } = [];
}

public sealed record GetActiveOfficialBlueprintQuery(
    Guid CourseId,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<ActiveOfficialBlueprintResponse>>;

public sealed record GetOfficialBlueprintVersionsQuery(
    Guid CourseId,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<List<OfficialBlueprintVersionSummaryDto>>>;

public sealed record GetOfficialBlueprintVersionByIdQuery(
    Guid CourseId,
    Guid StructureId,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<OfficialBlueprintDto>>;

public sealed record SaveOfficialBlueprintCommand(
    Guid CourseId,
    SaveOfficialBlueprintRequest Request,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<SaveOfficialBlueprintResponse>>;

public sealed record ActivateOfficialBlueprintVersionCommand(
    Guid CourseId,
    Guid StructureId,
    Guid ActorUserId,
    string? ActorRole, bool Disable = false) : IRequest<Result<OfficialBlueprintDto>>;

public sealed record ParseOfficialBlueprintRubricXlsxCommand(
    Guid CourseId,
    string FileName,
    byte[] FileBytes,
    Guid ActorUserId,
    string? ActorRole) : IRequest<Result<BlueprintRubricDto>>;

internal static class OfficialBlueprintHelpers
{
    private static readonly string[] ReadRoles =
    [
        UserRole.Admin,
        UserRole.DepartmentHead,
        UserRole.Lecturer,
        UserRole.ExaminationOfficer
    ];

    public static async Task<Result<Course>> AuthorizeReadCourseAsync(
        IApplicationDbContext db,
        Guid courseId,
        Guid actorId,
        string? actorRole,
        CancellationToken ct)
    {
        if (actorId == Guid.Empty || string.IsNullOrWhiteSpace(actorRole)
            || !ReadRoles.Contains(actorRole.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            return Result<Course>.Failure(OfficialExamErrors.Forbidden);
        }

        var actor = await db.Users.AsNoTracking()
            .Where(u => u.Id == actorId && u.IsActive)
            .Select(u => new { u.Id, u.Role })
            .FirstOrDefaultAsync(ct);
        if (actor is null || !string.Equals(actor.Role, actorRole.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return Result<Course>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == courseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<Course>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        var allowed = actor.Role switch
        {
            UserRole.Admin or UserRole.ExaminationOfficer => true,
            UserRole.DepartmentHead => AcademicCourseOwnership.IsOwnedBy(course, actor.Id),
            UserRole.Lecturer => await OfficialExamAuthorization.CanLecturerAccessCourseAsync(db, course.Id, actor.Id, ct),
            _ => false
        };
        return allowed ? Result<Course>.Success(course) : Result<Course>.Failure(OfficialExamErrors.Forbidden);
    }

    public static async Task<bool> IsReferencedAsync(IApplicationDbContext db, Guid structureId, CancellationToken ct) =>
        await db.ExamSets.AsNoTracking().AnyAsync(s => s.StructureId == structureId && (s.IsActive || s.SessionSets.Any()), ct)
        || await db.ExamAuthoringAssignments.AsNoTracking().AnyAsync(a => a.StructureId == structureId, ct)
        || await db.OfficialExamSessionSets.AsNoTracking().AnyAsync(ss => ss.StructureId == structureId, ct)
        || await db.OfficialExamSessions.AsNoTracking().AnyAsync(o => o.ExamStructureId == structureId, ct)
        || await db.ExamSetQuestions.AsNoTracking().AnyAsync(
            esq => esq.StructureSlotId.HasValue
                && esq.StructureSlot != null
                && esq.StructureSlot.StructureId == structureId, ct)
        || await db.TicketSectionStates.AsNoTracking().AnyAsync(
            tss => tss.Section != null && tss.Section.StructureId == structureId, ct)
        || await db.TicketSlotStates.AsNoTracking().AnyAsync(
            tss => tss.Slot != null && tss.Slot.StructureId == structureId, ct);

    public static async Task<HashSet<Guid>> GetReferencedStructureIdsAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Guid> structureIds,
        CancellationToken ct)
    {
        if (structureIds.Count == 0)
        {
            return [];
        }

        var referenced = new HashSet<Guid>();

        var fromSets = await db.ExamSets.AsNoTracking()
            .Where(s => structureIds.Contains(s.StructureId) && (s.IsActive || s.SessionSets.Any()))
            .Select(s => s.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromSets);

        var fromAssignments = await db.ExamAuthoringAssignments.AsNoTracking()
            .Where(a => structureIds.Contains(a.StructureId))
            .Select(a => a.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromAssignments);

        var fromSessionSets = await db.OfficialExamSessionSets.AsNoTracking()
            .Where(ss => structureIds.Contains(ss.StructureId))
            .Select(ss => ss.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromSessionSets);

        var fromSessions = await db.OfficialExamSessions.AsNoTracking()
            .Where(o => o.ExamStructureId.HasValue && structureIds.Contains(o.ExamStructureId.Value))
            .Select(o => o.ExamStructureId!.Value)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromSessions);

        var fromSlotLinks = await db.ExamSetQuestions.AsNoTracking()
            .Where(esq => esq.StructureSlotId.HasValue
                && esq.StructureSlot != null
                && structureIds.Contains(esq.StructureSlot.StructureId))
            .Select(esq => esq.StructureSlot!.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromSlotLinks);

        var fromTicketSectionStates = await db.TicketSectionStates.AsNoTracking()
            .Where(tss => tss.Section != null && structureIds.Contains(tss.Section.StructureId))
            .Select(tss => tss.Section.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromTicketSectionStates);

        var fromTicketSlotStates = await db.TicketSlotStates.AsNoTracking()
            .Where(tss => tss.Slot != null && structureIds.Contains(tss.Slot.StructureId))
            .Select(tss => tss.Slot.StructureId)
            .Distinct()
            .ToListAsync(ct);
        referenced.UnionWith(fromTicketSlotStates);

        return referenced;
    }

    public static async Task<OfficialBlueprintDto> LoadBlueprintDtoAsync(
        IApplicationDbContext db,
        ExamStructure structure,
        string courseCode,
        CancellationToken ct,
        string? academicProgramCode = null)
    {
        var sections = await db.ExamStructureSections.AsNoTracking()
            .Include(s => s.Rubric)
                .ThenInclude(r => r!.Criteria)
            .Where(s => s.StructureId == structure.Id)
            .OrderBy(s => s.OrderIndex)
            .ToListAsync(ct);

        var slots = await db.ExamStructureSlots.AsNoTracking()
            .Include(sl => sl.QuestionType)
            .Include(sl => sl.Clo)
            .Include(sl => sl.Rubric)
                .ThenInclude(r => r!.Criteria)
            .Where(sl => sl.StructureId == structure.Id)
            .OrderBy(sl => sl.GlobalOrderIndex)
            .ToListAsync(ct);

        var slotGlobalOrderById = slots.ToDictionary(sl => sl.Id, sl => sl.GlobalOrderIndex);
        var isReferenced = await IsReferencedAsync(db, structure.Id, ct);

        return new OfficialBlueprintDto(
            structure.Id,
            structure.CourseId,
            courseCode,
            structure.Name,
            structure.StructureKind,
            structure.Version,
            structure.ParentStructureId,
            structure.TotalQuestions,
            structure.EasyCount,
            structure.MediumCount,
            structure.HardCount,
            structure.DurationMinutes,
            structure.RequiredSetCount,
            structure.IsActive,
            isReferenced,
            structure.CreatedBy,
            structure.CreatedAt,
            sections.Select(sec => new OfficialBlueprintSectionDto(
                sec.Id,
                sec.OrderIndex,
                sec.Title,
                sec.Description,
                sec.DurationMinutes,
                slots.Where(sl => sl.SectionId == sec.Id)
                    .OrderBy(sl => sl.SlotOrderInSection)
                    .Select(sl => new OfficialBlueprintSlotDto(
                        sl.Id,
                        sl.SectionId,
                        sl.SlotOrderInSection,
                        sl.GlobalOrderIndex,
                        sl.QuestionTypeId,
                        sl.QuestionType?.Name ?? string.Empty,
                        sl.CloId,
                        sl.Clo?.CloCode,
                        sl.Difficulty,
                        sl.BloomLevel,
                        sl.MaxPoints,
                        sl.InputMode,
                        sl.TranscriptBufferSeconds,
                        sl.HasFollowUp,
                        sl.MaxFollowUpQuestions,
                        ArchetypeCode: sl.QuestionType?.ArchetypeCode ?? QuestionArchetype.OralStandard,
                        DurationSeconds: sl.DurationSeconds,
                        PrepSeconds: sl.PrepSeconds,
                        MinSubItems: sl.MinSubItems,
                        MaxSubItems: sl.MaxSubItems,
                        ContextSourceSlotId: sl.ContextSourceSlotId,
                        ContextSourceGlobalOrderIndex: sl.ContextSourceSlotId.HasValue
                            && slotGlobalOrderById.TryGetValue(sl.ContextSourceSlotId.Value, out var srcOrder)
                            ? srcOrder
                            : null,
                        GradingMode: sl.GradingMode,
                        MaxAudioPlays: sl.MaxAudioPlays,
                        MaxReRecordings: sl.MaxReRecordings,
                        AllowRecordingPlayback: sl.AllowRecordingPlayback,
                        AllowNotepad: sl.AllowNotepad,
                        KeepStimulusVisible: sl.KeepStimulusVisible,
                        QuestionTypeCode: sl.QuestionType?.Code,
                        ItemGroups: SlotPresentationRules.ReadGroups(sl.ItemGroupsJson),
                        RoleplayRules: SlotPresentationRules.ReadRoleplay(sl.RoleplayRulesJson),
                        ScoringRuleNotes: sl.ScoringRuleNotes,
                        AuthoringGuidelineNotes: sl.AuthoringGuidelineNotes,
                        Rubric: MapBlueprintRubric(sl.Rubric)))
                    .ToList(),
                HasStrictSlotTimers: sec.HasStrictSlotTimers,
                AllowSlotCarryOver: sec.AllowSlotCarryOver,
                ScoringRuleNotes: sec.ScoringRuleNotes,
                AuthoringGuidelineNotes: sec.AuthoringGuidelineNotes,
                Rubric: MapBlueprintRubric(sec.Rubric))).ToList(),
            AcademicProgramCode: academicProgramCode);
    }

    public static BlueprintRubricDto? MapBlueprintRubric(Rubric? rubric)
    {
        if (rubric is null)
        {
            return null;
        }

        var criteria = (rubric.Criteria ?? [])
            .OrderBy(c => c.OrderIndex)
            .ThenBy(c => c.CriterionName, StringComparer.Ordinal)
            .Select(c => new BlueprintRubricCriterionDto(
                c.Id,
                c.CriterionName,
                c.Description,
                c.MaxScore,
                c.Weight,
                c.BloomLevel,
                c.OrderIndex,
                RubricBandDescriptorHelper.Parse(c.BandDescriptorsJson)))
            .ToList();

        return new BlueprintRubricDto(
            rubric.Id,
            rubric.Name,
            rubric.Description,
            rubric.TotalMaxScore,
            criteria);
    }

    public static (Rubric? Entity, string? Error) ValidateAndBuildBlueprintRubric(
        SaveBlueprintRubricInput? input,
        Guid courseId,
        string scopeLabel,
        DateTime now)
    {
        if (input is null)
        {
            return (null, null);
        }

        if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Trim().Length > RubricNormalization.MaxNameLength)
        {
            return (null, $"UNPROCESSABLE: Tên Barem Rubric của {scopeLabel} không được trống và tối đa {RubricNormalization.MaxNameLength} ký tự.");
        }

        if (!string.IsNullOrWhiteSpace(input.Description) && input.Description.Trim().Length > 500)
        {
            return (null, $"UNPROCESSABLE: Mô tả Barem Rubric của {scopeLabel} tối đa 500 ký tự.");
        }

        if (input.Criteria is null || input.Criteria.Count < 2)
        {
            return (null, $"UNPROCESSABLE: Barem Rubric của {scopeLabel} phải có tối thiểu 2 tiêu chí đánh giá.");
        }

        if (input.Criteria.Count > 10)
        {
            return (null, $"UNPROCESSABLE: Barem Rubric của {scopeLabel} tối đa 10 tiêu chí đánh giá.");
        }

        if (input.Criteria.Any(c =>
                c is null
                || string.IsNullOrWhiteSpace(c.CriterionName)
                || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength
                || (!string.IsNullOrWhiteSpace(c.Description) && c.Description.Trim().Length > 500)
                || c.MaxScore <= 0m))
        {
            return (null, $"UNPROCESSABLE: Mỗi tiêu chí trong Barem Rubric của {scopeLabel} phải có tên hợp lệ (<= 200 ký tự), mô tả <= 500 ký tự và điểm tối đa > 0.");
        }

        if (input.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore)))
        {
            return (null, $"UNPROCESSABLE: Điểm tối đa từng tiêu chí của {scopeLabel} chỉ chấp nhận tối đa 2 chữ số thập phân.");
        }

        var sum = Math.Round(input.Criteria.Sum(c => c.MaxScore), 2, MidpointRounding.AwayFromZero);
        if (sum != 10.00m)
        {
            return (null, $"UNPROCESSABLE: Tổng điểm các tiêu chí Rubric của {scopeLabel} hiện là {sum:0.00}, bắt buộc phải bằng chính xác 10.00 điểm.");
        }

        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            Name = input.Name.Trim(),
            Description = string.IsNullOrWhiteSpace(input.Description) ? null : input.Description.Trim(),
            TotalMaxScore = 10.00m,
            IsActive = true,
            CreatedAt = now
        };

        for (var i = 0; i < input.Criteria.Count; i++)
        {
            var c = input.Criteria[i];
            string? canonicalBloom = null;
            if (!string.IsNullOrWhiteSpace(c.BloomLevel))
            {
                var trimmedBloom = c.BloomLevel.Trim();
                canonicalBloom = BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, trimmedBloom, StringComparison.OrdinalIgnoreCase));
                if (canonicalBloom is null || trimmedBloom.Length > 20)
                {
                    return (null, $"UNPROCESSABLE: Mức Bloom '{trimmedBloom}' trên tiêu chí Rubric của {scopeLabel} không hợp lệ.");
                }
            }

            var (bandsJson, bandErr) = RubricBandDescriptorHelper.ValidateAndNormalize(c.BandDescriptors);
            if (bandErr is not null)
            {
                return (null, $"UNPROCESSABLE: {scopeLabel}: {bandErr}");
            }

            rubric.Criteria.Add(new RubricCriterion
            {
                Id = Guid.NewGuid(),
                RubricId = rubric.Id,
                CriterionName = c.CriterionName.Trim(),
                Description = string.IsNullOrWhiteSpace(c.Description) ? null : c.Description.Trim(),
                MaxScore = Math.Round(c.MaxScore, 2, MidpointRounding.AwayFromZero),
                Weight = RubricNormalization.NormalizeWeight(c.Weight, c.MaxScore),
                BloomLevel = canonicalBloom,
                OrderIndex = c.OrderIndex > 0 ? c.OrderIndex : i + 1,
                BandDescriptorsJson = bandsJson,
                CreatedAt = now
            });
        }

        return (rubric, null);
    }
}

public sealed class GetActiveOfficialBlueprintQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetActiveOfficialBlueprintQuery, Result<ActiveOfficialBlueprintResponse>>
{
    public async Task<Result<ActiveOfficialBlueprintResponse>> Handle(GetActiveOfficialBlueprintQuery request, CancellationToken ct)
    {
        var auth = await OfficialBlueprintHelpers.AuthorizeReadCourseAsync(db, request.CourseId, request.ActorUserId, request.ActorRole, ct);
        if (!auth.IsSuccess) return Result<ActiveOfficialBlueprintResponse>.Failure(auth.Error);

        var active = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == auth.Value!.Id && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .OrderByDescending(s => s.Version)
            .FirstOrDefaultAsync(ct);

        if (active is null)
        {
            return Result<ActiveOfficialBlueprintResponse>.Success(new ActiveOfficialBlueprintResponse(false, null));
        }

        var dto = await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, active, auth.Value!.Code, ct, auth.Value.AcademicProgram?.Code);
        return Result<ActiveOfficialBlueprintResponse>.Success(new ActiveOfficialBlueprintResponse(true, dto));
    }
}

public sealed class GetOfficialBlueprintVersionsQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetOfficialBlueprintVersionsQuery, Result<List<OfficialBlueprintVersionSummaryDto>>>
{
    public async Task<Result<List<OfficialBlueprintVersionSummaryDto>>> Handle(GetOfficialBlueprintVersionsQuery request, CancellationToken ct)
    {
        var auth = await OfficialBlueprintHelpers.AuthorizeReadCourseAsync(db, request.CourseId, request.ActorUserId, request.ActorRole, ct);
        if (!auth.IsSuccess) return Result<List<OfficialBlueprintVersionSummaryDto>>.Failure(auth.Error);

        var structures = await db.ExamStructures.AsNoTracking()
            .Where(s => s.CourseId == auth.Value!.Id && s.StructureKind == ExamStructureKind.Official)
            .OrderByDescending(s => s.Version)
            .ToListAsync(ct);

        var ids = structures.Select(s => s.Id).ToList();
        var sectionCounts = ids.Count == 0
            ? new Dictionary<Guid, int>()
            : await db.ExamStructureSections.AsNoTracking()
                .Where(sec => ids.Contains(sec.StructureId))
                .GroupBy(sec => sec.StructureId)
                .Select(g => new { g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        var referencedIds = await OfficialBlueprintHelpers.GetReferencedStructureIdsAsync(db, ids, ct);
        var result = new List<OfficialBlueprintVersionSummaryDto>(structures.Count);
        foreach (var s in structures)
        {
            result.Add(new OfficialBlueprintVersionSummaryDto(
                s.Id,
                s.CourseId,
                s.Name,
                s.Version,
                s.ParentStructureId,
                s.TotalQuestions,
                s.DurationMinutes,
                sectionCounts.GetValueOrDefault(s.Id),
                s.RequiredSetCount,
                s.IsActive,
                referencedIds.Contains(s.Id),
                s.CreatedAt, s.BlueprintGroupId));
        }

        return Result<List<OfficialBlueprintVersionSummaryDto>>.Success(result);
    }
}

public sealed class GetOfficialBlueprintVersionByIdQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetOfficialBlueprintVersionByIdQuery, Result<OfficialBlueprintDto>>
{
    public async Task<Result<OfficialBlueprintDto>> Handle(GetOfficialBlueprintVersionByIdQuery request, CancellationToken ct)
    {
        var auth = await OfficialBlueprintHelpers.AuthorizeReadCourseAsync(db, request.CourseId, request.ActorUserId, request.ActorRole, ct);
        if (!auth.IsSuccess) return Result<OfficialBlueprintDto>.Failure(auth.Error);

        var structure = await db.ExamStructures.AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == request.StructureId && s.CourseId == auth.Value!.Id && s.StructureKind == ExamStructureKind.Official, ct);
        if (structure is null)
        {
            return Result<OfficialBlueprintDto>.Failure("NOT_FOUND: Không tìm thấy phiên bản Khung đề thi thật.");
        }

        var dto = await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, structure, auth.Value!.Code, ct, auth.Value.AcademicProgram?.Code);
        return Result<OfficialBlueprintDto>.Success(dto);
    }
}

public sealed class SaveOfficialBlueprintCommandHandler(IApplicationDbContext db)
    : IRequestHandler<SaveOfficialBlueprintCommand, Result<SaveOfficialBlueprintResponse>>
{
    public Task<Result<SaveOfficialBlueprintResponse>> Handle(SaveOfficialBlueprintCommand command, CancellationToken ct) =>
        command.CourseId == Guid.Empty
            ? SaveAsync(command, ct)
            : db.ExecuteCourseBlueprintLockAsync(command.CourseId, token => SaveAsync(command, token), ct);

    private async Task<Result<SaveOfficialBlueprintResponse>> SaveAsync(SaveOfficialBlueprintCommand command, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, command.ActorUserId, command.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<SaveOfficialBlueprintResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == command.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, command.ActorUserId))
        {
            return Result<SaveOfficialBlueprintResponse>.Failure(OfficialExamErrors.Forbidden);
        }

        var req = command.Request;
        if (req is null || string.IsNullOrWhiteSpace(req.Name) || req.Name.Trim().Length > ExamStructureBounds.MaxNameLength)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure(
                $"UNPROCESSABLE: Tên Khung đề không được trống và tối đa {ExamStructureBounds.MaxNameLength} ký tự.");
        }

        if (req.Sections is null || req.Sections.Count == 0)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Khung đề phải có ít nhất 1 Phần (Section).");
        }

        if (req.Sections.Any(s => s is null))
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Danh sách Phần thi không được chứa phần tử null.");
        }

        var orderedSections = req.Sections.OrderBy(s => s.OrderIndex).ToList();
        var requestedTypeIds = new HashSet<Guid>();
        var requestedCloIds = new HashSet<Guid>();

        for (var sIdx = 0; sIdx < orderedSections.Count; sIdx++)
        {
            var sec = orderedSections[sIdx];
            if (string.IsNullOrWhiteSpace(sec.Title) || sec.Title.Trim().Length > 150)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Tiêu đề Phần #{sIdx + 1} không hợp lệ (1–150 ký tự).");
            }

            if (!string.IsNullOrWhiteSpace(sec.Description) && sec.Description.Trim().Length > 1000)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Mô tả Phần \"{sec.Title.Trim()}\" tối đa 1000 ký tự.");
            }

            if (!string.IsNullOrWhiteSpace(sec.ScoringRuleNotes) && sec.ScoringRuleNotes.Trim().Length > 2000)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Quy chế chấm điểm chung của Phần \"{sec.Title.Trim()}\" tối đa 2000 ký tự.");
            }

            if (!string.IsNullOrWhiteSpace(sec.AuthoringGuidelineNotes) && sec.AuthoringGuidelineNotes.Trim().Length > 2000)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Quy chuẩn soạn đề của Phần \"{sec.Title.Trim()}\" tối đa 2000 ký tự.");
            }

            if (sec.DurationMinutes is < 1 or > 180)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Thời lượng Phần \"{sec.Title.Trim()}\" phải nằm trong khoảng 1–180 phút.");
            }

            if (!sec.HasStrictSlotTimers && sec.AllowSlotCarryOver)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure(
                    "UNPROCESSABLE: SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS: Chỉ được bật chuyển giờ dư giữa các Slot (allowSlotCarryOver) khi Phần thi bật đồng hồ cứng cho từng Slot (hasStrictSlotTimers).");
            }

            if (sec.Slots is null || sec.Slots.Count == 0)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Phần \"{sec.Title.Trim()}\" phải có ít nhất 1 câu hỏi (Slot).");
            }

            if (sec.Slots.Any(x => x is null))
            {
                return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Danh sách Slot không được chứa phần tử null.");
            }

            foreach (var slot in sec.Slots)
            {
                if (slot.QuestionTypeId == Guid.Empty)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Mỗi Slot bắt buộc phải chọn Loại câu hỏi (questionTypeId).");
                }

                if (!string.IsNullOrWhiteSpace(slot.ScoringRuleNotes) && slot.ScoringRuleNotes.Trim().Length > 2000)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Ghi chú quy chế chấm riêng cho vị trí trong Phần \"{sec.Title.Trim()}\" tối đa 2000 ký tự.");
                }

                if (!string.IsNullOrWhiteSpace(slot.AuthoringGuidelineNotes) && slot.AuthoringGuidelineNotes.Trim().Length > 2000)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Ghi chú quy chuẩn soạn đề riêng cho vị trí trong Phần \"{sec.Title.Trim()}\" tối đa 2000 ký tự.");
                }

                requestedTypeIds.Add(slot.QuestionTypeId);
                if (slot.CloId.HasValue && slot.CloId.Value != Guid.Empty)
                {
                    requestedCloIds.Add(slot.CloId.Value);
                }
            }
        }

        var activeTypesById = await db.CourseQuestionTypes.AsNoTracking()
            .Where(qt => requestedTypeIds.Contains(qt.Id) && qt.CourseId == course.Id && qt.IsActive)
            .ToDictionaryAsync(qt => qt.Id, ct);
        if (activeTypesById.Count != requestedTypeIds.Count)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Một hoặc nhiều Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
        }

        var existingActiveOfficials = await db.ExamStructures
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .OrderByDescending(s => s.Version)
            .ToListAsync(ct);
        if (!req.CreateIndependent && req.StructureId.HasValue && !existingActiveOfficials.Any(s => s.Id == req.StructureId.Value))
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("CONFLICT: Vui lòng chọn lại khung đề đang sử dụng.");
        }

        var currentActive = req.CreateIndependent
            ? null
            : (req.StructureId.HasValue
                ? existingActiveOfficials.First(s => s.Id == req.StructureId.Value)
                : existingActiveOfficials.FirstOrDefault());
        var existingSlotById = currentActive is null
            ? new Dictionary<Guid, (int GlobalOrderIndex, Guid QuestionTypeId)>()
            : await db.ExamStructureSlots.AsNoTracking()
                .Where(sl => sl.StructureId == currentActive.Id)
                .Select(sl => new { sl.Id, sl.GlobalOrderIndex, sl.QuestionTypeId })
                .ToDictionaryAsync(sl => sl.Id, sl => (sl.GlobalOrderIndex, sl.QuestionTypeId), ct);

        // Tiền ánh xạ vị trí GlobalOrderIndex mới của mọi Slot (theo thứ tự Section -> SlotOrderInSection)
        // để giải mã chính xác contextSourceSlotId khi đổi thứ tự, chèn hoặc xóa Slot.
        var plannedSlotByGlobalOrder = new Dictionary<int, SaveOfficialBlueprintSlotInput>();
        var sectionIdxByGlobalOrder = new Dictionary<int, int>();
        var newGlobalOrderByInputSlotId = new Dictionary<Guid, int>();
        var preOrderCursor = 1;
        for (var sIdx = 0; sIdx < orderedSections.Count; sIdx++)
        {
            var preOrderedSlots = orderedSections[sIdx].Slots.OrderBy(x => x.SlotOrderInSection).ToList();
            for (var slIdx = 0; slIdx < preOrderedSlots.Count; slIdx++)
            {
                var preSlot = preOrderedSlots[slIdx];
                var preOrder = preOrderCursor++;
                plannedSlotByGlobalOrder[preOrder] = preSlot;
                sectionIdxByGlobalOrder[preOrder] = sIdx;

                if (preSlot.Id.HasValue && preSlot.Id.Value != Guid.Empty)
                {
                    if (!newGlobalOrderByInputSlotId.TryAdd(preSlot.Id.Value, preOrder))
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            "UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Mã định danh Slot (id) bị trùng lặp trong yêu cầu lưu Khung đề.");
                    }
                }
            }
        }

        var hasAnyInputSlotIds = newGlobalOrderByInputSlotId.Count > 0;
        bool TryResolveContextSourceSlotId(Guid sourceSlotId, int currentGlobalOrder, out int mappedOrder)
        {
            mappedOrder = 0;
            if (sourceSlotId == Guid.Empty)
            {
                return false;
            }

            if (hasAnyInputSlotIds)
            {
                return newGlobalOrderByInputSlotId.TryGetValue(sourceSlotId, out mappedOrder)
                    && mappedOrder >= 1;
            }

            if (!existingSlotById.TryGetValue(sourceSlotId, out var existingSource))
            {
                return false;
            }

            // Nếu client không gửi slot.id, chỉ chấp nhận ánh xạ theo vị trí cũ khi cấu trúc tổng số Slot không xê dịch
            // và Loại câu hỏi tại vị trí đích vẫn khớp Slot nguồn cũ để chống trỏ nhầm sau khi chèn/xóa Slot.
            if (existingSource.GlobalOrderIndex < 1
                || existingSlotById.Count != plannedSlotByGlobalOrder.Count
                || !plannedSlotByGlobalOrder.TryGetValue(existingSource.GlobalOrderIndex, out var plannedAtOldPos)
                || plannedAtOldPos.QuestionTypeId != existingSource.QuestionTypeId)
            {
                return false;
            }

            mappedOrder = existingSource.GlobalOrderIndex;
            return true;
        }

        var totalDuration = 0;
        var totalSlots = 0;
        var easyCount = 0;
        var mediumCount = 0;
        var hardCount = 0;
        var sumPoints = 0m;
        var preparedSections = new List<(SaveOfficialBlueprintSectionInput Section, List<(SaveOfficialBlueprintSlotInput Input, int SlotOrderInSection, int GlobalOrderIndex, string CanonicalInputMode, string? CanonicalBloom, string ResolvedGradingMode, int? ContextSourceGlobalOrderIndex)> Slots)>(orderedSections.Count);

        var globalOrderCursor = 1;
        for (var sIdx = 0; sIdx < orderedSections.Count; sIdx++)
        {
            var sec = orderedSections[sIdx];
            totalDuration += sec.DurationMinutes;

            var orderedSlots = sec.Slots.OrderBy(x => x.SlotOrderInSection).ToList();
            var preparedSlots = new List<(SaveOfficialBlueprintSlotInput Input, int SlotOrderInSection, int GlobalOrderIndex, string CanonicalInputMode, string? CanonicalBloom, string ResolvedGradingMode, int? ContextSourceGlobalOrderIndex)>(orderedSlots.Count);
            long sectionSlotDurationSum = 0;

            for (var slIdx = 0; slIdx < orderedSlots.Count; slIdx++)
            {
                var slot = orderedSlots[slIdx];
                var currentGlobalOrder = globalOrderCursor++;
                var archetypeCode = activeTypesById[slot.QuestionTypeId].ArchetypeCode;

                var diff = (slot.Difficulty ?? string.Empty).Trim().ToLowerInvariant();
                if (diff == QuestionDifficulty.Easy) easyCount++;
                else if (diff == QuestionDifficulty.Medium) mediumCount++;
                else if (diff == QuestionDifficulty.Hard) hardCount++;
                else
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Độ khó của Slot chỉ chấp nhận 'easy', 'medium' hoặc 'hard'.");
                }

                string? canonicalBloom = null;
                if (!string.IsNullOrWhiteSpace(slot.BloomLevel))
                {
                    canonicalBloom = BloomLevel.All.FirstOrDefault(b =>
                        string.Equals(b, slot.BloomLevel.Trim(), StringComparison.OrdinalIgnoreCase));
                    if (canonicalBloom is null)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure($"UNPROCESSABLE: Mức Bloom '{slot.BloomLevel}' không hợp lệ.");
                    }
                }

                if (slot.MaxPoints <= 0m || slot.MaxPoints > 10.00m || !RubricNormalization.HasValidScorePrecision(slot.MaxPoints))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Trọng số điểm của mỗi Slot phải > 0, <= 10.00 và tối đa 2 chữ số thập phân.");
                }

                sumPoints += slot.MaxPoints;

                var isEnglishProgram = SpeechCourseLanguage.UsesEnglishStt(course.AcademicProgram?.Code, course.Code);
                var questionTypeCode = activeTypesById[slot.QuestionTypeId].Code;
                var resolvedGradingMode = string.IsNullOrWhiteSpace(slot.GradingMode)
                    ? QuestionArchetype.GetDefaultGradingMode(archetypeCode, isEnglishProgram, questionTypeCode)
                    : slot.GradingMode.Trim().ToUpperInvariant();
                if (!SlotGradingMode.IsValid(resolvedGradingMode)
                    || !QuestionArchetype.IsCompatibleWithGradingMode(archetypeCode, resolvedGradingMode))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: ARCHETYPE_GRADING_MODE_MISMATCH: Chế độ chấm '{resolvedGradingMode}' không tương thích với kiểu bài '{archetypeCode}' tại vị trí #{currentGlobalOrder}.");
                }

                var requiresVoiceOnly = QuestionArchetype.RequiresVoiceOnly(archetypeCode, resolvedGradingMode);
                var inputMode = (slot.InputMode ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(inputMode))
                {
                    inputMode = !requiresVoiceOnly && slot.TranscriptBufferSeconds.HasValue
                        ? ExamInputMode.VoiceWithTranscriptEdit
                        : ExamInputMode.VoiceOnly;
                }

                string canonicalInputMode;
                if (string.Equals(inputMode, ExamInputMode.VoiceOnly, StringComparison.OrdinalIgnoreCase))
                {
                    if (slot.TranscriptBufferSeconds.HasValue)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Slot ở chế độ VoiceOnly không được cấu hình transcriptBufferSeconds (phải là null).");
                    }
                    canonicalInputMode = ExamInputMode.VoiceOnly;
                }
                else if (string.Equals(inputMode, ExamInputMode.VoiceWithTranscriptEdit, StringComparison.OrdinalIgnoreCase))
                {
                    if (requiresVoiceOnly)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: VOICE_ONLY_REQUIRED_FOR_ARCHETYPE: Vị trí #{currentGlobalOrder} ({archetypeCode}/{resolvedGradingMode}) bắt buộc chế độ ghi âm trực tiếp (VoiceOnly), không cho phép sửa văn bản nhận diện.");
                    }
                    if (!slot.TranscriptBufferSeconds.HasValue || slot.TranscriptBufferSeconds.Value is < 10 or > 300)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Slot ở chế độ VoiceWithTranscriptEdit yêu cầu transcriptBufferSeconds từ 10 đến 300 giây.");
                    }
                    canonicalInputMode = ExamInputMode.VoiceWithTranscriptEdit;
                }
                else
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: InputMode chỉ chấp nhận 'VoiceOnly' hoặc 'VoiceWithTranscriptEdit'.");
                }

                if (archetypeCode == QuestionArchetype.TextWriting && (slot.HasFollowUp || slot.MaxFollowUpQuestions != 0))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: ARCHETYPE_GRADING_MODE_MISMATCH: Kiểu bài TEXT_WRITING tại vị trí #{currentGlobalOrder} không hỗ trợ câu hỏi phụ (bắt buộc hasFollowUp = false, maxFollowUpQuestions = 0).");
                }

                if (QuestionArchetype.ForbidsFollowUp(archetypeCode) && (slot.HasFollowUp || slot.MaxFollowUpQuestions != 0))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: ARCHETYPE_FOLLOW_UP_FORBIDDEN: Kiểu bài {archetypeCode} tại vị trí #{currentGlobalOrder} không hỗ trợ câu hỏi phụ (bắt buộc hasFollowUp = false, maxFollowUpQuestions = 0).");
                }

                // Free dialogue is explicitly enabled in RoleplayRulesJson. Keep the legacy
                // scalar pair valid for the slot schema without using it as a turn budget.
                if (archetypeCode == QuestionArchetype.AiRoleplay && slot.RoleplayRules?.ResponseMode != null)
                {
                    slot.HasFollowUp = true;
                    slot.MaxFollowUpQuestions = OfficialExamRules.DefaultFollowUpQuestions;
                    slot.MaxReRecordings = 0;
                    slot.AllowRecordingPlayback = false;
                }
                if (!slot.HasFollowUp)
                {
                    if (slot.MaxFollowUpQuestions != 0)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Khi hasFollowUp = false thì maxFollowUpQuestions phải bằng 0.");
                    }
                }
                else if (slot.MaxFollowUpQuestions is < 1 or > 5)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Khi hasFollowUp = true thì maxFollowUpQuestions phải từ 1 đến 5.");
                }

                if (sec.HasStrictSlotTimers)
                {
                    if (!slot.DurationSeconds.HasValue || slot.DurationSeconds.Value < 15)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_TIMER_REQUIRED: Vị trí #{currentGlobalOrder} trong Phần \"{sec.Title.Trim()}\" bắt buộc có durationSeconds >= 15 giây khi bật đồng hồ cứng từng Slot.");
                    }

                    sectionSlotDurationSum += slot.DurationSeconds.Value;
                }
                else if (slot.DurationSeconds.HasValue)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED: Phần \"{sec.Title.Trim()}\" chưa bật đồng hồ cứng từng Slot nên vị trí #{currentGlobalOrder} không được truyền durationSeconds.");
                }

                if (slot.PrepSeconds.HasValue && (slot.PrepSeconds.Value < 0 || slot.PrepSeconds.Value > 600))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: INVALID_PREP_SECONDS: Thời gian chuẩn bị (prepSeconds) tại vị trí #{currentGlobalOrder} phải nằm trong khoảng 0 đến 600 giây.");
                }

                if (sec.HasStrictSlotTimers
                    && slot.DurationSeconds.HasValue
                    && slot.PrepSeconds.HasValue
                    && slot.PrepSeconds.Value > slot.DurationSeconds.Value - 15)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: INVALID_PREP_SECONDS: Thời gian chuẩn bị ({slot.PrepSeconds.Value}s) tại vị trí #{currentGlobalOrder} phải chừa ít nhất 15 giây trả lời trong tổng {slot.DurationSeconds.Value}s của vị trí.");
                }

                var ruleError = SlotPresentationRules.Validate(activeTypesById[slot.QuestionTypeId].Code,
                    slot.MinSubItems, slot.MaxSubItems, slot.ItemGroups, slot.RoleplayRules,
                    activeTypesById[slot.QuestionTypeId].ArchetypeCode);
                if (ruleError != null)
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: INVALID_SLOT_PRESENTATION: Vị trí #{currentGlobalOrder}. {ruleError}");

                if (slot.MinSubItems < 0
                    || slot.MaxSubItems < slot.MinSubItems
                    || slot.MaxSubItems > 20
                    || (archetypeCode is QuestionArchetype.StimulusMultiOral or QuestionArchetype.AudioPromptOral && slot.MinSubItems < 1))
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: INVALID_SUB_ITEMS_CORRIDOR: Hành lang số câu hỏi con [{slot.MinSubItems}..{slot.MaxSubItems}] tại vị trí #{currentGlobalOrder} không hợp lệ cho kiểu bài '{archetypeCode}'.");
                }

                if (slot.MaxReRecordings is < 0 or > 2)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: INVALID_MAX_RE_RECORDINGS: Số lần ghi âm lại tại vị trí #{currentGlobalOrder} phải nằm trong khoảng 0 đến 2.");
                }

                if (slot.MaxAudioPlays.HasValue)
                {
                    if (archetypeCode is QuestionArchetype.TextWriting or QuestionArchetype.OralReproduction)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: INVALID_MAX_AUDIO_PLAYS: Kiểu bài '{archetypeCode}' tại vị trí #{currentGlobalOrder} không hỗ trợ cấu hình giới hạn lượt nghe Audio (maxAudioPlays).");
                    }

                    if (slot.MaxAudioPlays.Value < 1 || slot.MaxAudioPlays.Value > 5)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: INVALID_MAX_AUDIO_PLAYS: Số lượt nghe Audio tối đa (maxAudioPlays) tại vị trí #{currentGlobalOrder} phải nằm trong khoảng 1 đến 5.");
                    }
                }

                int? resolvedContextGlobalOrder = null;
                var requiresContextSource = archetypeCode == QuestionArchetype.OralReproduction
                    || resolvedGradingMode == SlotGradingMode.CrossBlockCheck;

                if (slot.ContextSourceGlobalOrderIndex.HasValue)
                {
                    var srcIdx = slot.ContextSourceGlobalOrderIndex.Value;
                    if (srcIdx < 1 || srcIdx >= currentGlobalOrder || srcIdx > plannedSlotByGlobalOrder.Count)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Vị trí nguồn đối chiếu (#{srcIdx}) phải nhỏ hơn vị trí hiện tại (#{currentGlobalOrder}) và lớn hơn hoặc bằng 1.");
                    }

                    if (slot.ContextSourceSlotId.HasValue
                        && (!TryResolveContextSourceSlotId(slot.ContextSourceSlotId.Value, currentGlobalOrder, out var mappedFromId)
                            || mappedFromId != srcIdx))
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Vị trí nguồn đối chiếu (#{srcIdx}) và mã vị trí nguồn không khớp nhau hoặc không hợp lệ tại vị trí #{currentGlobalOrder}.");
                    }

                    if (!sectionIdxByGlobalOrder.TryGetValue(srcIdx, out var srcSectionIdx) || srcSectionIdx >= sIdx)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Câu hỏi nguồn đối chiếu (#{srcIdx}) tại vị trí #{currentGlobalOrder} bắt buộc phải nằm ở một Phần thi đứng trước Phần hiện tại.");
                    }

                    resolvedContextGlobalOrder = srcIdx;
                }
                else if (slot.ContextSourceSlotId.HasValue)
                {
                    if (slot.ContextSourceSlotId.Value == Guid.Empty)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            requiresContextSource
                                ? $"UNPROCESSABLE: CONTEXT_SOURCE_SLOT_REQUIRED: Vị trí #{currentGlobalOrder} ({archetypeCode}/{resolvedGradingMode}) bắt buộc chỉ định vị trí nguồn đối chiếu hợp lệ."
                                : $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Mã contextSourceSlotId tại vị trí #{currentGlobalOrder} không hợp lệ.");
                    }

                    if (!TryResolveContextSourceSlotId(slot.ContextSourceSlotId.Value, currentGlobalOrder, out var mappedOrder))
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Vị trí nguồn đối chiếu (contextSourceSlotId) tại vị trí #{currentGlobalOrder} không còn tồn tại, đã bị dịch chuyển hoặc không đứng trước vị trí hiện tại. Hãy truyền kèm id trên các Slot hoặc dùng contextSourceGlobalOrderIndex.");
                    }

                    if (mappedOrder >= currentGlobalOrder)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Vị trí nguồn đối chiếu tại vị trí #{currentGlobalOrder} phải đứng trước vị trí hiện tại.");
                    }

                    if (!sectionIdxByGlobalOrder.TryGetValue(mappedOrder, out var srcSectionIdx) || srcSectionIdx >= sIdx)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(
                            $"UNPROCESSABLE: SLOT_DAG_CYCLE_OR_BACKWARD_REF: Câu hỏi nguồn đối chiếu (#{mappedOrder}) tại vị trí #{currentGlobalOrder} bắt buộc phải nằm ở một Phần thi đứng trước Phần hiện tại.");
                    }

                    resolvedContextGlobalOrder = mappedOrder;
                }
                else if (requiresContextSource)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(
                        $"UNPROCESSABLE: CONTEXT_SOURCE_SLOT_REQUIRED: Vị trí #{currentGlobalOrder} ({archetypeCode}/{resolvedGradingMode}) bắt buộc chỉ định vị trí nguồn đối chiếu (contextSourceGlobalOrderIndex hoặc contextSourceSlotId).");
                }

                preparedSlots.Add((slot, slIdx + 1, currentGlobalOrder, canonicalInputMode, canonicalBloom, resolvedGradingMode, resolvedContextGlobalOrder));
                totalSlots++;
            }

            if (sec.HasStrictSlotTimers && sectionSlotDurationSum > (long)sec.DurationMinutes * 60)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure(
                    $"UNPROCESSABLE: SLOT_TIMER_EXCEEDS_SECTION_DURATION: Tổng thời lượng các Slot trong Phần \"{sec.Title.Trim()}\" ({sectionSlotDurationSum}s) vượt quá thời lượng Phần ({sec.DurationMinutes * 60}s).");
            }

            preparedSections.Add((sec, preparedSlots));
        }

        if (totalSlots is < ExamStructureBounds.OfficialMinTotalQuestions or > ExamStructureBounds.OfficialMaxTotalQuestions)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure(
                $"UNPROCESSABLE: Tổng số câu hỏi của Khung đề phải từ {ExamStructureBounds.OfficialMinTotalQuestions} đến {ExamStructureBounds.OfficialMaxTotalQuestions}.");
        }

        if (totalDuration is < 1 or > 180)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Tổng thời lượng các Phần phải từ 1 đến 180 phút.");
        }

        if (Math.Round(sumPoints, 2, MidpointRounding.AwayFromZero) != 10.00m)
        {
            return Result<SaveOfficialBlueprintResponse>.Failure(
                $"UNPROCESSABLE: BLUEPRINT_POINTS_SUM_INVALID: Tổng trọng số điểm toàn đề hiện tại là {sumPoints:0.00}, bắt buộc phải bằng chính xác 10.00 điểm.");
        }

        if (requestedCloIds.Count > 0)
        {
            var activeCloIds = (await db.CourseClos.AsNoTracking()
                .Where(c => requestedCloIds.Contains(c.Id) && c.CourseId == course.Id && c.IsActive)
                .Select(c => c.Id)
                .ToListAsync(ct))
                .ToHashSet();
            if (activeCloIds.Count != requestedCloIds.Count)
            {
                return Result<SaveOfficialBlueprintResponse>.Failure("UNPROCESSABLE: Một hoặc nhiều CLO không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }
        }

        var isReferenced = currentActive is not null && await OfficialBlueprintHelpers.IsReferencedAsync(db, currentActive.Id, ct);
        var now = DateTime.UtcNow;

        // Xác thực & chuẩn bị toàn bộ Rubric cấp Phần / cấp Slot trước khi chạm CSDL
        var preparedSectionRubrics = new Dictionary<int, Rubric>();
        var preparedSlotRubrics = new Dictionary<int, Rubric>();
        for (var sIdx = 0; sIdx < preparedSections.Count; sIdx++)
        {
            var (secIn, preparedSlots) = preparedSections[sIdx];
            if (secIn.Rubric is not null)
            {
                var (secRubric, secRubricErr) = OfficialBlueprintHelpers.ValidateAndBuildBlueprintRubric(
                    secIn.Rubric, course.Id, $"Phần \"{secIn.Title.Trim()}\"", now);
                if (secRubricErr is not null)
                {
                    return Result<SaveOfficialBlueprintResponse>.Failure(secRubricErr);
                }

                if (secRubric is not null)
                {
                    preparedSectionRubrics[sIdx] = secRubric;
                }
            }

            foreach (var slotPlan in preparedSlots)
            {
                var slIn = slotPlan.Input;
                var slotArchetype = activeTypesById[slIn.QuestionTypeId].ArchetypeCode;
                // Part 1 Cloze đọc từ điền khuyết chấm theo từ mục tiêu, bỏ qua Rubric cấp Slot nếu client có gửi kèm
                if (slIn.Rubric is not null && !string.Equals(slotArchetype, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase))
                {
                    var (slotRubric, slotRubricErr) = OfficialBlueprintHelpers.ValidateAndBuildBlueprintRubric(
                        slIn.Rubric, course.Id, $"Vị trí #{slotPlan.GlobalOrderIndex}", now);
                    if (slotRubricErr is not null)
                    {
                        return Result<SaveOfficialBlueprintResponse>.Failure(slotRubricErr);
                    }

                    if (slotRubric is not null)
                    {
                        preparedSlotRubrics[slotPlan.GlobalOrderIndex] = slotRubric;
                    }
                }
            }
        }

        ExamStructure targetStructure;
        bool createdNewVersion = false;
        Guid? previousStructureId = null;
        var useTwoPhaseActivation = false;

        if (currentActive is not null && !isReferenced)
        {
            targetStructure = currentActive;

            var oldBlueprintRubricIds = new HashSet<Guid>();

            var oldSlots = await db.ExamStructureSlots
                .Where(sl => sl.StructureId == targetStructure.Id)
                .OrderByDescending(sl => sl.GlobalOrderIndex)
                .ToListAsync(ct);
            foreach (var sl in oldSlots)
            {
                if (sl.RubricId.HasValue)
                {
                    oldBlueprintRubricIds.Add(sl.RubricId.Value);
                }
            }
            if (oldSlots.Count > 0)
            {
                db.ExamStructureSlots.RemoveRange(oldSlots);
                await db.SaveChangesAsync(ct);
            }

            var oldSections = await db.ExamStructureSections
                .Where(sec => sec.StructureId == targetStructure.Id)
                .ToListAsync(ct);
            foreach (var sec in oldSections)
            {
                if (sec.RubricId.HasValue)
                {
                    oldBlueprintRubricIds.Add(sec.RubricId.Value);
                }
            }
            if (oldSections.Count > 0)
            {
                foreach (var sec in oldSections)
                {
                    sec.Slots.Clear();
                }
                db.ExamStructureSections.RemoveRange(oldSections);
                await db.SaveChangesAsync(ct);
            }

            if (oldBlueprintRubricIds.Count > 0)
            {
                var orphanRubrics = await db.Rubrics
                    .Include(r => r.Criteria)
                    .Where(r => oldBlueprintRubricIds.Contains(r.Id)
                        && r.CourseId == course.Id
                        && !db.ExamQuestions.Any(q => q.RubricId == r.Id)
                        && !db.PracticeQuestions.Any(q => q.RubricId == r.Id)
                        && !db.ExamStructureSections.Any(sec => sec.RubricId == r.Id)
                        && !db.ExamStructureSlots.Any(sl => sl.RubricId == r.Id))
                    .ToListAsync(ct);
                if (orphanRubrics.Count > 0)
                {
                    var orphanCriteria = orphanRubrics.SelectMany(r => r.Criteria).ToList();
                    if (orphanCriteria.Count > 0)
                    {
                        db.RubricCriteria.RemoveRange(orphanCriteria);
                    }
                    db.Rubrics.RemoveRange(orphanRubrics);
                    await db.SaveChangesAsync(ct);
                }
            }

            targetStructure.Slots.Clear();
            targetStructure.Sections.Clear();

            targetStructure.Name = req.Name.Trim();
            targetStructure.TotalQuestions = totalSlots;
            targetStructure.EasyCount = easyCount;
            targetStructure.MediumCount = mediumCount;
            targetStructure.HardCount = hardCount;
            targetStructure.DurationMinutes = totalDuration;
        }
        else
        {
            var groupId = currentActive?.BlueprintGroupId ?? Guid.NewGuid();
            var latestExisting = await db.ExamStructures.AsNoTracking().Where(s => s.BlueprintGroupId == groupId)
                .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official)
                .OrderByDescending(s => s.Version)
                .Select(s => new { s.Id, s.Version })
                .FirstOrDefaultAsync(ct);

            if (currentActive is not null)
            {
                previousStructureId = latestExisting?.Id ?? currentActive.Id;
                createdNewVersion = true;
                useTwoPhaseActivation = (previousStructureId.HasValue && currentActive.Id != previousStructureId.Value)
                    || existingActiveOfficials.Any(s => s.Id != currentActive.Id);
                if (!useTwoPhaseActivation)
                {
                    currentActive.IsActive = false;
                }
            }
            else
            {
                if (latestExisting is not null)
                {
                    // Giữ nguyên chuỗi tuyến tính version > 1 -> parent_structure_id IS NOT NULL (ck_exam_struct_version_chain)
                    previousStructureId = latestExisting.Id;
                    createdNewVersion = true;
                }

                // Khi tạo khung đề độc lập mới (CreateIndependent) mà môn đã có khung đề OFFICIAL đang hoạt động,
                // lưu bản mới ở trạng thái tắt rồi chuyển hoạt động nguyên tử qua SwitchActiveOfficialBlueprintVersionAsync
                // để không vi phạm partial unique index uq_exam_structures_active_official_course.
                useTwoPhaseActivation = existingActiveOfficials.Count > 0;
            }

            targetStructure = new ExamStructure
            {
                BlueprintGroupId = groupId,
                Id = Guid.NewGuid(),
                CourseId = course.Id,
                CreatedBy = command.ActorUserId,
                Name = req.Name.Trim(),
                StructureKind = ExamStructureKind.Official,
                Version = (latestExisting?.Version ?? currentActive?.Version ?? 0) + 1,
                ParentStructureId = previousStructureId,
                TotalQuestions = totalSlots,
                EasyCount = easyCount,
                MediumCount = mediumCount,
                HardCount = hardCount,
                DurationMinutes = totalDuration,
                IsActive = !useTwoPhaseActivation,
                CreatedAt = now
            };
            db.ExamStructures.Add(targetStructure);
        }

        var createdSlotByGlobalOrder = new Dictionary<int, ExamStructureSlot>(totalSlots);
        for (var sIdx = 0; sIdx < preparedSections.Count; sIdx++)
        {
            var (secIn, preparedSlots) = preparedSections[sIdx];
            preparedSectionRubrics.TryGetValue(sIdx, out var secRubricEntity);
            if (secRubricEntity is not null)
            {
                db.Rubrics.Add(secRubricEntity);
            }

            var secEntity = new ExamStructureSection
            {
                Id = Guid.NewGuid(),
                StructureId = targetStructure.Id,
                OrderIndex = sIdx + 1,
                Title = secIn.Title.Trim(),
                Description = string.IsNullOrWhiteSpace(secIn.Description) ? null : secIn.Description.Trim(),
                DurationMinutes = secIn.DurationMinutes,
                HasStrictSlotTimers = secIn.HasStrictSlotTimers,
                AllowSlotCarryOver = secIn.HasStrictSlotTimers && secIn.AllowSlotCarryOver,
                ScoringRuleNotes = string.IsNullOrWhiteSpace(secIn.ScoringRuleNotes) ? null : secIn.ScoringRuleNotes.Trim(),
                AuthoringGuidelineNotes = string.IsNullOrWhiteSpace(secIn.AuthoringGuidelineNotes) ? null : secIn.AuthoringGuidelineNotes.Trim(),
                RubricId = secRubricEntity?.Id,
                Rubric = secRubricEntity
            };
            db.ExamStructureSections.Add(secEntity);

            foreach (var slotPlan in preparedSlots)
            {
                var slIn = slotPlan.Input;
                ExamStructureSlot? contextSourceEntity = null;
                if (slotPlan.ContextSourceGlobalOrderIndex.HasValue
                    && createdSlotByGlobalOrder.TryGetValue(slotPlan.ContextSourceGlobalOrderIndex.Value, out var resolvedSource))
                {
                    contextSourceEntity = resolvedSource;
                }

                preparedSlotRubrics.TryGetValue(slotPlan.GlobalOrderIndex, out var slotRubricEntity);
                if (slotRubricEntity is not null)
                {
                    db.Rubrics.Add(slotRubricEntity);
                }

                var slotArchetypeCode = activeTypesById[slIn.QuestionTypeId].ArchetypeCode;
                var isTextWritingSlot = string.Equals(slotArchetypeCode, QuestionArchetype.TextWriting, StringComparison.OrdinalIgnoreCase);
                var isAiRoleplaySlot = string.Equals(slotArchetypeCode, QuestionArchetype.AiRoleplay, StringComparison.OrdinalIgnoreCase);
                var resolvedMaxReRecordings = isTextWritingSlot
                    ? 0
                    : (slIn.MaxReRecordings ?? (isAiRoleplaySlot ? 0 : 1));

                var slotEntity = new ExamStructureSlot
                {
                    Id = Guid.NewGuid(),
                    SectionId = secEntity.Id,
                    StructureId = targetStructure.Id,
                    SlotOrderInSection = slotPlan.SlotOrderInSection,
                    GlobalOrderIndex = slotPlan.GlobalOrderIndex,
                    QuestionTypeId = slIn.QuestionTypeId,
                    CloId = slIn.CloId.HasValue && slIn.CloId.Value != Guid.Empty ? slIn.CloId.Value : null,
                    Difficulty = slIn.Difficulty.Trim().ToLowerInvariant(),
                    BloomLevel = slotPlan.CanonicalBloom,
                    MaxPoints = Math.Round(slIn.MaxPoints, 2, MidpointRounding.AwayFromZero),
                    InputMode = slotPlan.CanonicalInputMode,
                    TranscriptBufferSeconds = slotPlan.CanonicalInputMode == ExamInputMode.VoiceOnly ? null : slIn.TranscriptBufferSeconds,
                    HasFollowUp = slIn.HasFollowUp,
                    MaxFollowUpQuestions = slIn.HasFollowUp ? slIn.MaxFollowUpQuestions : 0,
                    DurationSeconds = secIn.HasStrictSlotTimers ? slIn.DurationSeconds : null,
                    PrepSeconds = null,
                    ItemGroupsJson = SlotPresentationRules.Serialize(slIn.ItemGroups is { Count: > 0 } ? slIn.ItemGroups : null),
                    RoleplayRulesJson = SlotPresentationRules.Serialize(slIn.RoleplayRules),
                    MinSubItems = slIn.MinSubItems,
                    MaxSubItems = slIn.MaxSubItems,
                    ContextSourceSlotId = contextSourceEntity?.Id,
                    ContextSourceSlot = contextSourceEntity,
                    GradingMode = slotPlan.ResolvedGradingMode,
                    MaxAudioPlays = slIn.MaxAudioPlays,
                    MaxReRecordings = resolvedMaxReRecordings,
                    AllowRecordingPlayback = !isTextWritingSlot && slIn.AllowRecordingPlayback,
                    AllowNotepad = slIn.AllowNotepad,
                    KeepStimulusVisible = slIn.KeepStimulusVisible,
                    ScoringRuleNotes = string.IsNullOrWhiteSpace(slIn.ScoringRuleNotes) ? null : slIn.ScoringRuleNotes.Trim(),
                    AuthoringGuidelineNotes = string.IsNullOrWhiteSpace(slIn.AuthoringGuidelineNotes) ? null : slIn.AuthoringGuidelineNotes.Trim(),
                    RubricId = slotRubricEntity?.Id,
                    Rubric = slotRubricEntity
                };
                createdSlotByGlobalOrder[slotEntity.GlobalOrderIndex] = slotEntity;
                db.ExamStructureSlots.Add(slotEntity);
            }
        }

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = command.ActorUserId,
            Action = createdNewVersion ? "UPGRADE_OFFICIAL_BLUEPRINT_VERSION" : "SAVE_OFFICIAL_BLUEPRINT",
            EntityName = "exam_structures",
            EntityId = targetStructure.Id,
            NewValues = JsonSerializer.Serialize(new
            {
                targetStructure.CourseId,
                targetStructure.Version,
                targetStructure.ParentStructureId,
                targetStructure.TotalQuestions,
                targetStructure.DurationMinutes,
                SectionCount = orderedSections.Count
            }),
            CreatedAt = now
        });

        await db.SaveChangesAsync(ct);

        if (useTwoPhaseActivation)
        {
            await db.SwitchActiveOfficialBlueprintVersionAsync(course.Id, targetStructure.Id, ct);
            targetStructure.IsActive = true;
        }

        var dto = await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, targetStructure, course.Code, ct, course.AcademicProgram?.Code);
        return Result<SaveOfficialBlueprintResponse>.Success(new SaveOfficialBlueprintResponse(
            dto,
            createdNewVersion,
            previousStructureId));
    }
}

public sealed class ActivateOfficialBlueprintVersionCommandHandler(IApplicationDbContext db)
    : IRequestHandler<ActivateOfficialBlueprintVersionCommand, Result<OfficialBlueprintDto>>
{
    public Task<Result<OfficialBlueprintDto>> Handle(ActivateOfficialBlueprintVersionCommand command, CancellationToken ct) =>
        command.CourseId == Guid.Empty
            ? ActivateAsync(command, ct)
            : db.ExecuteCourseBlueprintLockAsync(command.CourseId, token => ActivateAsync(command, token), ct);

    private async Task<Result<OfficialBlueprintDto>> ActivateAsync(ActivateOfficialBlueprintVersionCommand command, CancellationToken ct)
    {
        if (!await OfficialExamAuthorization.IsActiveClaimedActorAsync(db, command.ActorUserId, command.ActorRole, UserRole.DepartmentHead, ct))
        {
            return Result<OfficialBlueprintDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var course = await db.Courses.AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == command.CourseId && c.IsActive, ct);
        if (course is null)
        {
            return Result<OfficialBlueprintDto>.Failure("NOT_FOUND: COURSE_NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, command.ActorUserId))
        {
            return Result<OfficialBlueprintDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var target = await db.ExamStructures
            .FirstOrDefaultAsync(
                s => s.Id == command.StructureId
                    && s.CourseId == course.Id
                    && s.StructureKind == ExamStructureKind.Official,
                ct);
        if (target is null)
        {
            return Result<OfficialBlueprintDto>.Failure("NOT_FOUND: BLUEPRINT_NOT_FOUND: Không tìm thấy phiên bản Khung đề thi thật.");
        }

        if (command.Disable)
        {
            if (!target.IsActive)
            {
                return Result<OfficialBlueprintDto>.Success(
                    await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, target, course.Code, ct, course.AcademicProgram?.Code));
            }

            var hasActiveSession = await db.OfficialExamSessions.AsNoTracking()
                .AnyAsync(
                    s => s.ExamStructureId == target.Id
                        && s.Status.ToLower() != "cancelled"
                        && s.Status.ToLower() != "completed"
                        && s.Status.ToLower() != "concluded",
                    ct);
            if (hasActiveSession)
            {
                return Result<OfficialBlueprintDto>.Failure(
                    "CONFLICT: BLUEPRINT_IN_USE_BY_ACTIVE_SESSION: Không thể ngừng sử dụng Khung đề đang được gắn cho đợt thi chưa hoàn tất.");
            }

            var activeAssignments = await db.ExamAuthoringAssignments.AsNoTracking()
                .Where(a => a.StructureId == target.Id
                    && (a.Session == null
                        || (a.Session.Status.ToLower() != "cancelled"
                            && a.Session.Status.ToLower() != "completed"
                            && a.Session.Status.ToLower() != "concluded")))
                .Select(a => new { a.Id, a.SetCount })
                .ToListAsync(ct);

            if (activeAssignments.Count > 0)
            {
                var activeAssignmentIds = activeAssignments.Select(a => a.Id).ToList();
                var assignmentSets = await db.ExamSets.AsNoTracking()
                    .Where(e => e.AssignmentId.HasValue
                        && activeAssignmentIds.Contains(e.AssignmentId.Value)
                        && e.IsActive)
                    .Select(e => new { AssignmentId = e.AssignmentId!.Value, e.Status })
                    .ToListAsync(ct);

                var setsByAssignment = assignmentSets
                    .GroupBy(x => x.AssignmentId)
                    .ToDictionary(g => g.Key, g => g.ToList());

                var hasOpenAssignment = activeAssignments.Any(a =>
                {
                    var sets = setsByAssignment.GetValueOrDefault(a.Id) ?? [];
                    var approvedCount = sets.Count(s => s.Status == ExamSetStatus.Official);
                    var hasInFlightSet = sets.Any(s =>
                        s.Status is ExamSetStatus.Draft or ExamSetStatus.SubmittedForReview or ExamSetStatus.NeedsRevision);
                    return approvedCount < a.SetCount || hasInFlightSet;
                });

                if (hasOpenAssignment)
                {
                    return Result<OfficialBlueprintDto>.Failure(
                        "CONFLICT: BLUEPRINT_IN_USE_BY_ACTIVE_ASSIGNMENT: Không thể ngừng sử dụng Khung đề đang có phân công soạn đề chưa hoàn tất hoặc còn bộ đề chờ duyệt.");
                }
            }

            await db.DisableOfficialBlueprintAsync(target.Id, ct);
            return Result<OfficialBlueprintDto>.Success(
                await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, target, course.Code, ct, course.AcademicProgram?.Code));
        }

        if (target.IsActive)
        {
            var currentDto = await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, target, course.Code, ct, course.AcademicProgram?.Code);
            return Result<OfficialBlueprintDto>.Success(currentDto);
        }

        var targetSlotRefs = await db.ExamStructureSlots.AsNoTracking()
            .Where(s => s.StructureId == target.Id)
            .Select(s => new
            {
                s.GlobalOrderIndex,
                s.QuestionTypeId,
                QuestionTypeName = s.QuestionType != null ? s.QuestionType.Name : null,
                QuestionTypeIsActive = s.QuestionType != null && s.QuestionType.IsActive,
                s.CloId,
                CloCode = s.Clo != null ? s.Clo.CloCode : null,
                CloIsActive = s.Clo == null || s.Clo.IsActive
            })
            .OrderBy(s => s.GlobalOrderIndex)
            .ToListAsync(ct);

        var inactiveQuestionTypeSlot = targetSlotRefs.FirstOrDefault(s => !s.QuestionTypeIsActive);
        if (inactiveQuestionTypeSlot is not null)
        {
            var typeLabel = string.IsNullOrWhiteSpace(inactiveQuestionTypeSlot.QuestionTypeName)
                ? inactiveQuestionTypeSlot.QuestionTypeId.ToString()
                : inactiveQuestionTypeSlot.QuestionTypeName;
            return Result<OfficialBlueprintDto>.Failure(
                $"CONFLICT: BLUEPRINT_INACTIVE_QUESTION_TYPE: Không thể kích hoạt lại phiên bản Khung đề v{target.Version} vì vị trí #{inactiveQuestionTypeSlot.GlobalOrderIndex} đang tham chiếu loại câu hỏi '{typeLabel}' đã bị tắt. Hãy bật lại loại câu hỏi hoặc tạo phiên bản Khung đề mới.");
        }

        var inactiveCloSlot = targetSlotRefs.FirstOrDefault(s => s.CloId.HasValue && !s.CloIsActive);
        if (inactiveCloSlot is not null)
        {
            var cloLabel = string.IsNullOrWhiteSpace(inactiveCloSlot.CloCode)
                ? inactiveCloSlot.CloId!.Value.ToString()
                : inactiveCloSlot.CloCode;
            return Result<OfficialBlueprintDto>.Failure(
                $"CONFLICT: BLUEPRINT_INACTIVE_CLO: Không thể kích hoạt lại phiên bản Khung đề v{target.Version} vì vị trí #{inactiveCloSlot.GlobalOrderIndex} đang tham chiếu CLO '{cloLabel}' đã bị tắt. Hãy bật lại CLO hoặc tạo phiên bản Khung đề mới.");
        }

        var previousIds = await db.SwitchActiveOfficialBlueprintVersionAsync(course.Id, target.Id, ct);

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = command.ActorUserId,
            Action = "ACTIVATE_OFFICIAL_BLUEPRINT_VERSION",
            EntityName = "exam_structures",
            EntityId = target.Id,
            OldValues = previousIds.Count > 0
                ? JsonSerializer.Serialize(new { PreviousActiveIds = previousIds })
                : null,
            NewValues = JsonSerializer.Serialize(new
            {
                target.CourseId,
                target.Id,
                target.Version,
                target.Name
            }),
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync(ct);

        var reloadedTarget = await db.ExamStructures.AsNoTracking()
            .FirstAsync(s => s.Id == target.Id, ct);
        var dto = await OfficialBlueprintHelpers.LoadBlueprintDtoAsync(db, reloadedTarget, course.Code, ct, course.AcademicProgram?.Code);
        return Result<OfficialBlueprintDto>.Success(dto);
    }
}

public sealed class ParseOfficialBlueprintRubricXlsxCommandHandler(IApplicationDbContext db)
    : IRequestHandler<ParseOfficialBlueprintRubricXlsxCommand, Result<BlueprintRubricDto>>
{
    public async Task<Result<BlueprintRubricDto>> Handle(ParseOfficialBlueprintRubricXlsxCommand command, CancellationToken ct)
    {
        if (command.ActorUserId == Guid.Empty
            || string.IsNullOrWhiteSpace(command.ActorRole)
            || !command.ActorRole.Trim().Equals(UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase)
            && !command.ActorRole.Trim().Equals(UserRole.Admin, StringComparison.OrdinalIgnoreCase))
        {
            return Result<BlueprintRubricDto>.Failure(OfficialExamErrors.Forbidden);
        }

        var auth = await OfficialBlueprintHelpers.AuthorizeReadCourseAsync(
            db, command.CourseId, command.ActorUserId, command.ActorRole, ct);
        if (!auth.IsSuccess)
        {
            return Result<BlueprintRubricDto>.Failure(auth.Error);
        }

        return SpeakingRubricExcelParser.Parse(command.FileBytes, command.FileName);
    }
}
