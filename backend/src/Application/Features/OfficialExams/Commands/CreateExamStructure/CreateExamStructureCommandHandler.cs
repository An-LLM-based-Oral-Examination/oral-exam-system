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
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Commands.CreateExamStructure;

/// <summary>
/// Handler xử lý tạo mới cấu trúc đề thi của Trưởng Bộ Môn phụ trách môn.
/// </summary>
public sealed class CreateExamStructureCommandHandler(IApplicationDbContext context)
    : IRequestHandler<CreateExamStructureCommand, Result<ExamStructureDto>>
{
    private readonly IApplicationDbContext _context = context;

    public async Task<Result<ExamStructureDto>> Handle(
        CreateExamStructureCommand request,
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

        var course = await _context.Courses.Include(course => course.AcademicProgram).FirstOrDefaultAsync(
            c => c.Id == request.CourseId && c.IsActive,
            cancellationToken);
        if (course is null)
        {
            return Result<ExamStructureDto>.Failure("NOT_FOUND: Không tìm thấy môn học.");
        }

        if (!AcademicCourseOwnership.IsOwnedBy(course, actor.Id))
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

        if (isTwoTierMock)
        {
            var (plan, planError) = await MockStructureBlueprintHelper.ValidateAndPrepareAsync(
                _context,
                course,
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

            if (!string.IsNullOrWhiteSpace(request.SlotDefinitions))
            {
                try
                {
                    using var doc = JsonDocument.Parse(request.SlotDefinitions.Trim());
                    if (doc.RootElement.ValueKind != JsonValueKind.Array)
                    {
                        return Result<ExamStructureDto>.Failure(
                            "VALIDATION: SlotDefinitions phải là mảng JSON hợp lệ.");
                    }
                }
                catch (JsonException)
                {
                    return Result<ExamStructureDto>.Failure(
                        "VALIDATION: SlotDefinitions phải là mảng JSON hợp lệ.");
                }
            }

            if (!string.IsNullOrWhiteSpace(request.BloomDistribution) &&
                request.BloomDistribution.Trim() != "{}")
            {
                Dictionary<string, int>? bloomMap;
                try
                {
                    bloomMap = JsonSerializer.Deserialize<Dictionary<string, int>>(request.BloomDistribution.Trim());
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
            }
        }

        var now = DateTime.UtcNow;
        if (request.IsActive)
        {
            var otherActiveMockStructures = await _context.ExamStructures
                .Where(s => s.CourseId == course.Id && s.IsActive)
                .WhereMockOnly(_context)
                .ToListAsync(cancellationToken);

            foreach (var other in otherActiveMockStructures)
            {
                other.IsActive = false;
            }
        }

        var structure = new ExamStructure
        {
            Id = Guid.NewGuid(),
            BlueprintGroupId = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = actor.Id,
            Name = request.Name.Trim(),
            StructureKind = ExamStructureKind.Mock,
            Version = 1,
            EasyCount = preparedPlan?.EasyCount ?? 0,
            MediumCount = preparedPlan?.MediumCount ?? 0,
            HardCount = preparedPlan?.HardCount ?? 0,
            TotalQuestions = preparedPlan?.TotalSlots ?? request.TotalQuestions,
            DurationMinutes = preparedPlan?.TotalDurationMinutes ?? request.DurationMinutes,
            BloomDistribution = string.IsNullOrWhiteSpace(request.BloomDistribution)
                ? "{}"
                : request.BloomDistribution.Trim(),
            RequiredSetCount = request.RequiredSetCount,
            IsActive = request.IsActive,
            CreatedAt = now
        };

        _context.ExamStructures.Add(structure);
        if (preparedPlan is not null)
        {
            var (builtSections, builtSlots) = MockStructureBlueprintHelper.BuildEntities(structure.Id, preparedPlan);
            _context.ExamStructureSections.AddRange(builtSections);
            _context.ExamStructureSlots.AddRange(builtSlots);
            if (structure.IsActive)
                MockStructureBlueprintHelper.SyncCourse(course, preparedPlan);
        }

        _context.AuditLogs.Add(new AuditLog
        {
            Id = Guid.NewGuid(),
            UserId = actor.Id,
            Action = "CREATE_EXAM_STRUCTURE",
            EntityName = "exam_structures",
            EntityId = structure.Id,
            NewValues = $"name={structure.Name};totalQuestions={structure.TotalQuestions};durationMinutes={structure.DurationMinutes};requiredSetCount={structure.RequiredSetCount};isActive={structure.IsActive};sections={preparedPlan?.Sections.Count ?? 0}",
            CreatedAt = now
        });

        await _context.SaveChangesAsync(cancellationToken);

        IReadOnlyList<MockStructureSectionDto> sectionDtos = [];
        if (preparedPlan is not null)
        {
            var loadedMap = await MockStructureBlueprintHelper.LoadSectionsMapAsync(
                _context,
                [structure.Id],
                cancellationToken);
            sectionDtos = loadedMap.GetValueOrDefault(structure.Id) ?? [];
        }

        return Result<ExamStructureDto>.Success(new ExamStructureDto(
            structure.Id,
            structure.CourseId,
            course.Code,
            structure.CreatedBy,
            structure.Name,
            structure.TotalQuestions,
            structure.DurationMinutes,
            structure.BloomDistribution,
            structure.IsActive,
            structure.CreatedAt,
            structure.RequiredSetCount,
            "[]")
        {
            EasyCount = structure.EasyCount,
            MediumCount = structure.MediumCount,
            HardCount = structure.HardCount,
            CloIds = preparedPlan?.DistinctCloIds ?? [],
            StructureKind = structure.StructureKind,
            Version = structure.Version,
            Sections = sectionDtos
        });
    }
}
