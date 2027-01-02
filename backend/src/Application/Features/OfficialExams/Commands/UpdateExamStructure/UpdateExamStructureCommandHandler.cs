using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.UpdateExamStructure;

/// <summary>
/// Handler cập nhật cấu trúc đề thi của Trưởng Bộ Môn phụ trách môn.
/// </summary>
public sealed class UpdateExamStructureCommandHandler(IApplicationDbContext context)
    : IRequestHandler<UpdateExamStructureCommand, Result<ExamStructureDto>>
{
    private readonly IApplicationDbContext _context = context;

    public async Task<Result<ExamStructureDto>> Handle(
        UpdateExamStructureCommand request,
        CancellationToken cancellationToken)
    {
        if (request.ActorUserId == Guid.Empty)
        {
            return Result<ExamStructureDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người thực hiện thao tác.");
        }

        var actor = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(
                u => u.Id == request.ActorUserId && u.IsActive,
                cancellationToken);

        if (actor is null)
        {
            return Result<ExamStructureDto>.Failure(
                "FORBIDDEN: Không xác định được danh tính người thực hiện thao tác.");
        }

        if (actor.Role != UserRole.DepartmentHead)
        {
            return Result<ExamStructureDto>.Failure(
                "FORBIDDEN: Chỉ Trưởng Bộ Môn phụ trách môn mới có quyền cấu hình đề thi.");
        }

        var structureCourseId = await _context.ExamStructures
            .AsNoTracking()
            .Where(e => e.Id == request.StructureId)
            .Select(e => (Guid?)e.CourseId)
            .FirstOrDefaultAsync(cancellationToken);

        if (!structureCourseId.HasValue)
        {
            return Result<ExamStructureDto>.Failure("NOT_FOUND: Không tìm thấy cấu trúc đề thi.");
        }

        return await _context.ExecuteCourseBlueprintLockAsync(
            structureCourseId.Value,
            ct => HandleLockedAsync(request, actor, ct),
            cancellationToken);
    }

    private async Task<Result<ExamStructureDto>> HandleLockedAsync(
        UpdateExamStructureCommand request,
        User actor,
        CancellationToken cancellationToken)
    {
        var structure = await _context.ExamStructures
            .Include(e => e.Course)
                .ThenInclude(course => course.AcademicProgram)
            .FirstOrDefaultAsync(e => e.Id == request.StructureId, cancellationToken);

        if (structure is null)
        {
            return Result<ExamStructureDto>.Failure("NOT_FOUND: Không tìm thấy cấu trúc đề thi.");
        }

        if (structure.Course is null || !AcademicCourseOwnership.IsOwnedBy(structure.Course, actor.Id))
        {
            return Result<ExamStructureDto>.Failure("FORBIDDEN: Môn học không thuộc phạm vi phụ trách.");
        }

        if (string.IsNullOrWhiteSpace(request.Name) ||
            request.Name.Trim().Length > ExamStructureBounds.MaxNameLength)
        {
            return Result<ExamStructureDto>.Failure(
                $"VALIDATION: Tên cấu trúc đề phải có từ 1 đến {ExamStructureBounds.MaxNameLength} ký tự.");
        }

        if (request.RequiredSetCount is < ExamStructureBounds.MinRequiredSetCount or > ExamStructureBounds.MaxRequiredSetCount)
        {
            return Result<ExamStructureDto>.Failure(
                $"VALIDATION: Số lượng bộ đề cần soạn (RequiredSetCount) phải nằm trong khoảng từ {ExamStructureBounds.MinRequiredSetCount} đến {ExamStructureBounds.MaxRequiredSetCount}.");
        }

        var isTwoTierMock = request.Sections is { Count: > 0 };
        MockStructureBlueprintHelper.PreparedBlueprint? preparedPlan = null;

        var effectiveBloomDistribution = !string.IsNullOrWhiteSpace(request.BloomDistribution)
            ? request.BloomDistribution.Trim()
            : (structure.BloomDistribution ?? "{}").Trim();

        Dictionary<string, int>? parsedEffectiveBloom = null;

        if (isTwoTierMock)
        {
            var (plan, planError) = await MockStructureBlueprintHelper.ValidateAndPrepareAsync(
                _context,
                structure.Course,
                request.Sections!,
                cancellationToken);
            if (planError is not null || plan is null)
            {
                return Result<ExamStructureDto>.Failure(planError ?? "VALIDATION: Cấu trúc đề MOCK 2 tầng không hợp lệ.");
            }

            preparedPlan = plan;
        }
        else
        {
            if (request.TotalQuestions is < ExamStructureBounds.MockMinTotalQuestions or > ExamStructureBounds.MockMaxTotalQuestions ||
                request.DurationMinutes is < ExamStructureBounds.MockMinDurationMinutes or > ExamStructureBounds.MockMaxDurationMinutes)
            {
                return Result<ExamStructureDto>.Failure(
                    $"VALIDATION: Tên cấu trúc đề (1-{ExamStructureBounds.MaxNameLength} ký tự), số lượng câu hỏi ({ExamStructureBounds.MockMinTotalQuestions}-{ExamStructureBounds.MockMaxTotalQuestions}) hoặc thời lượng ({ExamStructureBounds.MockMinDurationMinutes}-{ExamStructureBounds.MockMaxDurationMinutes} phút) không hợp lệ.");
            }

            if (!string.IsNullOrWhiteSpace(effectiveBloomDistribution) &&
                effectiveBloomDistribution != "{}")
            {
                Dictionary<string, int>? bloomMap;
                try
                {
                    bloomMap = JsonSerializer.Deserialize<Dictionary<string, int>>(effectiveBloomDistribution);
                }
                catch
                {
                    bloomMap = null;
                }

                if (bloomMap is null)
                {
                    return Result<ExamStructureDto>.Failure(
                        "VALIDATION: Phân bổ mức độ nhận thức Bloom (BloomDistribution) phải là chuỗi JSON hợp lệ.");
                }

                var seenBloomKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var key in bloomMap.Keys)
                {
                    var trimmedKey = key?.Trim() ?? string.Empty;
                    if (string.IsNullOrWhiteSpace(trimmedKey) ||
                        !BloomLevel.All.Contains(trimmedKey, StringComparer.OrdinalIgnoreCase))
                    {
                        return Result<ExamStructureDto>.Failure(
                            $"VALIDATION: Mức độ nhận thức Bloom '{key}' không hợp lệ. Chỉ chấp nhận: {string.Join(", ", BloomLevel.All)}.");
                    }

                    if (!seenBloomKeys.Add(trimmedKey))
                    {
                        return Result<ExamStructureDto>.Failure(
                            $"VALIDATION: Mức độ nhận thức Bloom '{trimmedKey}' bị khai báo trùng lặp trong BloomDistribution.");
                    }
                }

                if (bloomMap.Values.Any(v => v < 0))
                {
                    return Result<ExamStructureDto>.Failure(
                        "VALIDATION: Số lượng câu hỏi của từng mức độ Bloom không được là số âm.");
                }

                if (bloomMap.Count > 0 && bloomMap.Values.Sum() <= 0)
                {
                    return Result<ExamStructureDto>.Failure(
                        "VALIDATION: Tổng số câu hỏi trong phân bổ Bloom (BloomDistribution) phải lớn hơn 0.");
                }

                if (bloomMap.Count > 0 && bloomMap.Values.Sum() > request.TotalQuestions)
                {
                    return Result<ExamStructureDto>.Failure(
                        $"VALIDATION: Tổng số câu hỏi trong phân bổ Bloom ({bloomMap.Values.Sum()}) không được vượt quá tổng số câu hỏi của đề ({request.TotalQuestions}).");
                }

                parsedEffectiveBloom = bloomMap;
            }
        }

        if (structure.StructureKind == ExamStructureKind.Official ||
            await _context.ExamAuthoringAssignments.AsNoTracking().AnyAsync(x => x.StructureId == structure.Id, cancellationToken))
            return Result<ExamStructureDto>.Failure("CONFLICT: Khung đề thi thật (OFFICIAL) phải cập nhật qua API Official Blueprint để quản lý phiên bản v1 -> v2.");

        if (!isTwoTierMock)
        {

            var isChangingTotalQuestions = request.TotalQuestions != structure.TotalQuestions;
            var isChangingBloomDistribution = !AreBloomDistributionsEquivalent(
                structure.BloomDistribution,
                effectiveBloomDistribution,
                parsedEffectiveBloom);

            if (isChangingTotalQuestions || isChangingBloomDistribution)
            {
                var hasLockedExamSet = await _context.ExamSets
                    .AsNoTracking()
                    .AnyAsync(es =>
                        es.StructureId == structure.Id
                        && es.IsActive
                        && es.Status == ExamSetStatus.Official,
                        cancellationToken);

                if (hasLockedExamSet)
                {
                    return Result<ExamStructureDto>.Failure(
                        "CONFLICT: Không thể thay đổi tổng số câu hỏi (TotalQuestions) hoặc phân bổ Bloom (BloomDistribution) vì cấu trúc đề đã có bộ đề chính thức (OFFICIAL) đang hoạt động.");
                }
            }
        }

        if (request.IsActive)
        {
            var isOfficial = await ExamStructureClassification.IsOfficialStructureAsync(
                _context,
                structure.Id,
                cancellationToken);

            if (!isOfficial)
            {
                var otherActiveMockStructures = await _context.ExamStructures
                    .Where(s => s.CourseId == structure.CourseId
                        && s.Id != structure.Id
                        && s.IsActive)
                    .WhereMockOnly(_context)
                    .ToListAsync(cancellationToken);

                foreach (var other in otherActiveMockStructures)
                {
                    other.IsActive = false;
                }
            }
        }

        var now = DateTime.UtcNow;
        var oldValues = $"name={structure.Name};totalQuestions={structure.TotalQuestions};durationMinutes={structure.DurationMinutes};requiredSetCount={structure.RequiredSetCount};isActive={structure.IsActive}";
        ExamStructure targetStructure = structure;

        if (preparedPlan is not null)
        {
            var existingSectionIds = await _context.ExamStructureSections
                .AsNoTracking()
                .Where(sec => sec.StructureId == structure.Id)
                .Select(sec => sec.Id)
                .ToListAsync(cancellationToken);

            var isReferencedByMockSession = false;
            if (existingSectionIds.Count > 0)
            {
                var sessionResultJsons = await _context.MockExamSessions
                    .AsNoTracking()
                    .Where(m => m.CourseId == structure.CourseId && m.ResultSectionsJson != null)
                    .Select(m => m.ResultSectionsJson!)
                    .ToListAsync(cancellationToken);

                isReferencedByMockSession = sessionResultJsons.Any(json =>
                    existingSectionIds.Any(secId => json.Contains(secId.ToString("D"), StringComparison.OrdinalIgnoreCase)));
            }

            if (isReferencedByMockSession)
            {
                Guid parentId;
                int nextVersion;
                Guid targetBlueprintGroupId;
                if (structure.BlueprintGroupId == Guid.Empty)
                {
                    targetBlueprintGroupId = Guid.NewGuid();
                    structure.BlueprintGroupId = targetBlueprintGroupId;
                    parentId = structure.Id;
                    nextVersion = structure.Version + 1;
                }
                else
                {
                    var latestInLineage = await _context.ExamStructures
                        .AsNoTracking()
                        .Where(s => s.CourseId == structure.CourseId
                            && s.StructureKind == ExamStructureKind.Mock
                            && s.BlueprintGroupId == structure.BlueprintGroupId)
                        .OrderByDescending(s => s.Version)
                        .Select(s => new { s.Id, s.Version })
                        .FirstOrDefaultAsync(cancellationToken);

                    targetBlueprintGroupId = structure.BlueprintGroupId;
                    parentId = latestInLineage?.Id ?? structure.Id;
                    nextVersion = (latestInLineage?.Version ?? structure.Version) + 1;
                }

                if (request.IsActive)
                {
                    structure.IsActive = false;
                }

                targetStructure = new ExamStructure
                {
                    Id = Guid.NewGuid(),
                    BlueprintGroupId = targetBlueprintGroupId,
                    CourseId = structure.CourseId,
                    CreatedBy = actor.Id,
                    Name = request.Name.Trim(),
                    StructureKind = ExamStructureKind.Mock,
                    Version = nextVersion,
                    ParentStructureId = parentId,
                    EasyCount = preparedPlan.EasyCount,
                    MediumCount = preparedPlan.MediumCount,
                    HardCount = preparedPlan.HardCount,
                    TotalQuestions = preparedPlan.TotalSlots,
                    DurationMinutes = preparedPlan.TotalDurationMinutes,
                    BloomDistribution = !string.IsNullOrWhiteSpace(request.BloomDistribution)
                        ? request.BloomDistribution.Trim()
                        : (string.IsNullOrWhiteSpace(structure.BloomDistribution) ? "{}" : structure.BloomDistribution),
                    RequiredSetCount = request.RequiredSetCount,
                    IsActive = request.IsActive,
                    CreatedAt = now
                };
                _context.ExamStructures.Add(targetStructure);
            }
            else
            {
                var oldSlots = await _context.ExamStructureSlots
                    .Where(sl => sl.StructureId == structure.Id)
                    .ToListAsync(cancellationToken);
                if (oldSlots.Count > 0)
                {
                    _context.ExamStructureSlots.RemoveRange(oldSlots);
                    await _context.SaveChangesAsync(cancellationToken);
                }

                var oldSections = await _context.ExamStructureSections
                    .Where(sec => sec.StructureId == structure.Id)
                    .ToListAsync(cancellationToken);
                if (oldSections.Count > 0)
                {
                    _context.ExamStructureSections.RemoveRange(oldSections);
                    await _context.SaveChangesAsync(cancellationToken);
                }

                structure.Name = request.Name.Trim();
                structure.EasyCount = preparedPlan.EasyCount;
                structure.MediumCount = preparedPlan.MediumCount;
                structure.HardCount = preparedPlan.HardCount;
                structure.TotalQuestions = preparedPlan.TotalSlots;
                structure.DurationMinutes = preparedPlan.TotalDurationMinutes;
                if (!string.IsNullOrWhiteSpace(request.BloomDistribution))
                {
                    structure.BloomDistribution = request.BloomDistribution.Trim();
                }
                else if (string.IsNullOrWhiteSpace(structure.BloomDistribution))
                {
                    structure.BloomDistribution = "{}";
                }
                structure.RequiredSetCount = request.RequiredSetCount;
                structure.IsActive = request.IsActive;
            }

            var (builtSections, builtSlots) = MockStructureBlueprintHelper.BuildEntities(targetStructure.Id, preparedPlan);
            _context.ExamStructureSections.AddRange(builtSections);
            _context.ExamStructureSlots.AddRange(builtSlots);
            if (targetStructure.IsActive)
                MockStructureBlueprintHelper.SyncCourse(structure.Course, preparedPlan);
        }
        else
        {
            structure.Name = request.Name.Trim();
            structure.TotalQuestions = request.TotalQuestions;
            structure.DurationMinutes = request.DurationMinutes;
            if (!string.IsNullOrWhiteSpace(request.BloomDistribution))
            {
                structure.BloomDistribution = request.BloomDistribution.Trim();
            }
            else if (string.IsNullOrWhiteSpace(structure.BloomDistribution))
            {
                structure.BloomDistribution = "{}";
            }
            structure.RequiredSetCount = request.RequiredSetCount;
            structure.IsActive = request.IsActive;
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor.Id,
            Action = "UPDATE_EXAM_STRUCTURE",
            EntityName = "exam_structures",
            EntityId = targetStructure.Id,
            OldValues = oldValues,
            NewValues = $"name={targetStructure.Name};totalQuestions={targetStructure.TotalQuestions};durationMinutes={targetStructure.DurationMinutes};requiredSetCount={targetStructure.RequiredSetCount};isActive={targetStructure.IsActive};version={targetStructure.Version}",
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        var sectionsMap = await MockStructureBlueprintHelper.LoadSectionsMapAsync(
            _context,
            [targetStructure.Id],
            cancellationToken);
        var loadedSections = sectionsMap.GetValueOrDefault(targetStructure.Id) ?? [];

        return Result<ExamStructureDto>.Success(new ExamStructureDto(
            targetStructure.Id,
            targetStructure.CourseId,
            structure.Course?.Code ?? string.Empty,
            targetStructure.CreatedBy,
            targetStructure.Name,
            targetStructure.TotalQuestions,
            targetStructure.DurationMinutes,
            targetStructure.BloomDistribution ?? "{}",
            targetStructure.IsActive,
            targetStructure.CreatedAt,
            targetStructure.RequiredSetCount,
            "[]")
        {
            EasyCount = targetStructure.EasyCount,
            MediumCount = targetStructure.MediumCount,
            HardCount = targetStructure.HardCount,
            CloIds = preparedPlan?.DistinctCloIds ?? [],
            StructureKind = targetStructure.StructureKind,
            Version = targetStructure.Version,
            Sections = loadedSections
        });
    }

    private static bool AreBloomDistributionsEquivalent(
        string? existingJson,
        string requestedNormalizedJson,
        Dictionary<string, int>? parsedRequestedMap)
    {
        var currentNormalized = string.IsNullOrWhiteSpace(existingJson) ? "{}" : existingJson.Trim();
        if (string.Equals(currentNormalized, requestedNormalizedJson, StringComparison.Ordinal))
        {
            return true;
        }

        Dictionary<string, int>? currentMap;
        if (currentNormalized == "{}")
        {
            currentMap = [];
        }
        else
        {
            try
            {
                currentMap = JsonSerializer.Deserialize<Dictionary<string, int>>(currentNormalized);
            }
            catch
            {
                return false;
            }
        }

        var requestedMap = requestedNormalizedJson == "{}" ? [] : parsedRequestedMap;
        if (currentMap is null || requestedMap is null)
        {
            return false;
        }

        var canonicalCurrent = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in currentMap)
        {
            if (kv.Value == 0) continue;
            if (!canonicalCurrent.TryAdd(kv.Key.Trim(), kv.Value))
            {
                return false;
            }
        }

        var canonicalRequested = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in requestedMap)
        {
            if (kv.Value == 0) continue;
            if (!canonicalRequested.TryAdd(kv.Key.Trim(), kv.Value))
            {
                return false;
            }
        }

        if (canonicalCurrent.Count != canonicalRequested.Count)
        {
            return false;
        }

        foreach (var (key, value) in canonicalCurrent)
        {
            if (!canonicalRequested.TryGetValue(key, out var requestedValue) || requestedValue != value)
            {
                return false;
            }
        }

        return true;
    }
}
