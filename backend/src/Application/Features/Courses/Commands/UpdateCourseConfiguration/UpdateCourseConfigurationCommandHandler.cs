using System;
using System.Threading;
using System.Threading.Tasks;
using System.Text.Json;
using System.Collections.Generic;
using System.Linq;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Authorization;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.Courses.DTOs;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.Courses.Commands.UpdateCourseConfiguration;

public sealed class UpdateCourseConfigurationCommandHandler : IRequestHandler<UpdateCourseConfigurationCommand, Result<CourseConfigurationDto>>
{
    private readonly IApplicationDbContext _context;

    public UpdateCourseConfigurationCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<CourseConfigurationDto>> Handle(UpdateCourseConfigurationCommand request, CancellationToken cancellationToken)
    {
        var (actorRole, actorUserId) = AcademicCourseOwnership.ParseActor(request.ActorRole);
        if (!string.Equals(actorRole, UserRole.Admin, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(actorRole, UserRole.DepartmentHead, StringComparison.OrdinalIgnoreCase))
        {
            return Result<CourseConfigurationDto>.Failure("FORBIDDEN: Chỉ Quản trị viên hoặc Trưởng bộ môn phụ trách mới được cấu hình môn học.");
        }

        var course = await _context.Courses
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId, cancellationToken);
        if (course == null)
        {
            return Result<CourseConfigurationDto>.Failure("NOT_FOUND: Môn học không tồn tại trong hệ thống.");
        }

        if (!AcademicCourseOwnership.CanManage(course, actorRole, actorUserId))
        {
            return Result<CourseConfigurationDto>.Failure("FORBIDDEN: Chỉ Quản trị viên hoặc Trưởng bộ môn phụ trách mới được cấu hình môn học.");
        }

        var mutatesAdminQuota =
            request.MaxMockExamsPerDay.HasValue ||
            request.MaxLivePracticePerDay.HasValue ||
            request.ClearMaxLivePracticePerDay;

        if (mutatesAdminQuota &&
            !string.Equals(actorRole, UserRole.Admin, StringComparison.OrdinalIgnoreCase))
        {
            return Result<CourseConfigurationDto>.Failure("FORBIDDEN: Chỉ Quản trị viên mới được cấu hình hạn ngạch thi thử hoặc luyện phỏng vấn trực tiếp mỗi ngày.");
        }

        if (string.Equals(actorRole, UserRole.Admin, StringComparison.OrdinalIgnoreCase))
        {
            if (!mutatesAdminQuota)
            {
                return Result<CourseConfigurationDto>.Failure(
                    "FORBIDDEN: Quản trị viên chỉ được cập nhật hạn ngạch thi thử hoặc hạn ngạch luyện phỏng vấn trực tiếp trên cấu hình môn học.");
            }

            if (request.MaxLivePracticePerDay.HasValue &&
                (request.MaxLivePracticePerDay.Value < 0 || request.MaxLivePracticePerDay.Value > 20))
            {
                return Result<CourseConfigurationDto>.Failure(
                    "VALIDATION: Hạn ngạch luyện phỏng vấn trực tiếp mỗi ngày phải từ 0 đến 20 lượt.");
            }

            var mutatesAcademicFields =
                (request.TranscriptBufferSeconds != 0 && request.TranscriptBufferSeconds != course.TranscriptBufferSeconds) ||
                (request.MaxFollowUpQuestions != 0 && request.MaxFollowUpQuestions != course.MaxFollowUpQuestions) ||
                (request.HasFollowUp.HasValue && request.HasFollowUp.Value != course.HasFollowUp) ||
                (!string.IsNullOrWhiteSpace(request.ExamInputMode) &&
                 !string.Equals(request.ExamInputMode.Trim(), course.ExamInputMode, StringComparison.Ordinal)) ||
                (request.MockExamDurationMinutes.HasValue && request.MockExamDurationMinutes.Value != course.MockExamDurationMinutes) ||
                (request.MockExamTotalQuestions.HasValue && request.MockExamTotalQuestions.Value != course.MockExamTotalQuestions) ||
                !AreCourseConfigJsonEquivalent(request.MockExamDifficultyDistribution, course.MockExamDifficultyDistribution) ||
                !AreCourseConfigJsonEquivalent(request.MockExamBloomDistribution, course.MockExamBloomDistribution);

            if (mutatesAcademicFields)
            {
                return Result<CourseConfigurationDto>.Failure(
                    "FORBIDDEN: Quản trị viên không được phép thay đổi các tham số học thuật trên cấu hình môn học.");
            }

            if (request.MaxMockExamsPerDay.HasValue)
            {
                course.MaxMockExamsPerDay = request.MaxMockExamsPerDay.Value;
            }

            if (request.ClearMaxLivePracticePerDay)
            {
                course.MaxLivePracticePerDay = null;
            }
            else if (request.MaxLivePracticePerDay.HasValue)
            {
                course.MaxLivePracticePerDay = request.MaxLivePracticePerDay.Value;
            }
        }
        else
        {
            if (request.MockExamDurationMinutes.HasValue &&
                (request.MockExamDurationMinutes.Value < ExamStructureBounds.MockMinDurationMinutes ||
                 request.MockExamDurationMinutes.Value > ExamStructureBounds.MockMaxDurationMinutes))
            {
                return Result<CourseConfigurationDto>.Failure(
                    $"VALIDATION: Thời lượng thi thử phải từ {ExamStructureBounds.MockMinDurationMinutes} đến {ExamStructureBounds.MockMaxDurationMinutes} phút.");
            }

            if (request.MockExamTotalQuestions.HasValue &&
                (request.MockExamTotalQuestions.Value < ExamStructureBounds.MockMinTotalQuestions ||
                 request.MockExamTotalQuestions.Value > ExamStructureBounds.MockMaxTotalQuestions))
            {
                return Result<CourseConfigurationDto>.Failure(
                    $"VALIDATION: Tổng số câu hỏi thi thử phải từ {ExamStructureBounds.MockMinTotalQuestions} đến {ExamStructureBounds.MockMaxTotalQuestions} câu.");
            }

            string? validatedDifficultyJson = null;
            int? validatedDifficultyTotal = null;
            if (request.MockExamDifficultyDistribution is not null)
            {
                Dictionary<string, int>? distribution;
                try
                {
                    distribution = JsonSerializer.Deserialize<Dictionary<string, int>>(request.MockExamDifficultyDistribution);
                }
                catch (JsonException)
                {
                    return Result<CourseConfigurationDto>.Failure("VALIDATION: Phân bổ độ khó không hợp lệ.");
                }
                var levels = new[] { "easy", "medium", "hard" };
                if (distribution is null || distribution.Count != 3 ||
                    levels.Any(level => !distribution.ContainsKey(level)) ||
                    distribution.Values.Any(count => count < 0 || count > ExamStructureBounds.MockMaxTotalQuestions) ||
                    distribution.Values.Sum() is < ExamStructureBounds.MockMinTotalQuestions or > ExamStructureBounds.MockMaxTotalQuestions)
                    return Result<CourseConfigurationDto>.Failure(
                        $"VALIDATION: Phân bổ độ khó phải có từ {ExamStructureBounds.MockMinTotalQuestions} đến {ExamStructureBounds.MockMaxTotalQuestions} câu.");

                validatedDifficultyTotal = distribution.Values.Sum();
                if (request.MockExamTotalQuestions.HasValue &&
                    request.MockExamTotalQuestions.Value != validatedDifficultyTotal.Value)
                {
                    return Result<CourseConfigurationDto>.Failure(
                        $"VALIDATION: Tổng số câu hỏi thi thử ({request.MockExamTotalQuestions.Value}) phải bằng tổng phân bổ độ khó ({validatedDifficultyTotal.Value}).");
                }

                validatedDifficultyJson = JsonSerializer.Serialize(distribution);
            }

            string? validatedBloomJson = null;
            if (!string.IsNullOrWhiteSpace(request.MockExamBloomDistribution))
            {
                var trimmedBloom = request.MockExamBloomDistribution.Trim();
                try
                {
                    using var bloomDoc = JsonDocument.Parse(trimmedBloom);
                    if (bloomDoc.RootElement.ValueKind != JsonValueKind.Object)
                    {
                        return Result<CourseConfigurationDto>.Failure(
                            "VALIDATION: Phân bổ mức độ nhận thức không đúng định dạng hợp lệ.");
                    }

                    var seenBloomLevels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    decimal totalBloomValue = 0m;
                    int propertyCount = 0;
                    foreach (var prop in bloomDoc.RootElement.EnumerateObject())
                    {
                        propertyCount++;
                        var trimmedKey = prop.Name.Trim();
                        var matchedBloom = BloomLevel.All.FirstOrDefault(b =>
                            string.Equals(b, trimmedKey, StringComparison.OrdinalIgnoreCase));
                        if (matchedBloom is null)
                        {
                            return Result<CourseConfigurationDto>.Failure(
                                $"VALIDATION: Mức độ nhận thức '{prop.Name}' không hợp lệ.");
                        }

                        if (!seenBloomLevels.Add(matchedBloom))
                        {
                            return Result<CourseConfigurationDto>.Failure(
                                $"VALIDATION: Mức độ nhận thức '{matchedBloom}' bị trùng lặp trong bảng phân bổ.");
                        }

                        if (prop.Value.ValueKind != JsonValueKind.Number ||
                            !prop.Value.TryGetDecimal(out var numericValue) ||
                            numericValue < 0m)
                        {
                            return Result<CourseConfigurationDto>.Failure(
                                "VALIDATION: Phân bổ mức độ nhận thức phải chứa các giá trị số không âm hợp lệ.");
                        }

                        totalBloomValue += numericValue;
                    }

                    if (propertyCount == 0 || totalBloomValue <= 0m)
                    {
                        return Result<CourseConfigurationDto>.Failure(
                            "VALIDATION: Phân bổ mức độ nhận thức phải có ít nhất một mức độ với tổng giá trị lớn hơn 0.");
                    }

                    validatedBloomJson = trimmedBloom;
                }
                catch (JsonException)
                {
                    return Result<CourseConfigurationDto>.Failure(
                        "VALIDATION: Phân bổ mức độ nhận thức không đúng định dạng hợp lệ.");
                }
            }

            if (validatedDifficultyJson is not null && validatedDifficultyTotal.HasValue)
            {
                course.MockExamDifficultyDistribution = validatedDifficultyJson;
                course.MockExamTotalQuestions = validatedDifficultyTotal.Value;
            }

            course.TranscriptBufferSeconds = request.TranscriptBufferSeconds;
            course.MaxFollowUpQuestions = request.MaxFollowUpQuestions;

            if (request.HasFollowUp.HasValue)
            {
                course.HasFollowUp = request.HasFollowUp.Value;
            }

            if (!string.IsNullOrWhiteSpace(request.ExamInputMode))
            {
                course.ExamInputMode = request.ExamInputMode;
            }

            if (request.MockExamDurationMinutes.HasValue)
            {
                course.MockExamDurationMinutes = request.MockExamDurationMinutes.Value;
            }

            var resetDifficultyCountsOnMockStructure = false;
            if (request.MockExamDifficultyDistribution is null && request.MockExamTotalQuestions.HasValue)
            {
                course.MockExamTotalQuestions = request.MockExamTotalQuestions.Value;
                if (!string.IsNullOrWhiteSpace(course.MockExamDifficultyDistribution) &&
                    !TryParseDifficultyCounts(course.MockExamDifficultyDistribution, course.MockExamTotalQuestions, out _, out _, out _))
                {
                    course.MockExamDifficultyDistribution = null;
                    resetDifficultyCountsOnMockStructure = true;
                }
            }

            if (validatedBloomJson is not null)
            {
                course.MockExamBloomDistribution = validatedBloomJson;
            }

            if ((request.MockExamDurationMinutes.HasValue || request.MockExamTotalQuestions.HasValue ||
                 request.MockExamDifficultyDistribution != null || validatedBloomJson != null) &&
                !await _context.ExamStructures.Where(s => s.CourseId == course.Id && s.IsActive)
                    .WhereMockOnly(_context).AnyAsync(s => s.Sections.Any(), cancellationToken))
                await UpsertActiveMockExamStructureAsync(
                course,
                actorUserId!.Value,
                validatedBloomJson,
                resetDifficultyCountsOnMockStructure,
                cancellationToken);
        }

        await _context.SaveChangesAsync(cancellationToken);

        var dto = new CourseConfigurationDto
        {
            CourseId = course.Id,
            CourseCode = course.Code,
            AcademicProgramCode = course.AcademicProgram?.Code,
            CourseName = course.Name,
            TranscriptBufferSeconds = course.TranscriptBufferSeconds,
            MaxFollowUpQuestions = course.MaxFollowUpQuestions,
            MaxMockExamsPerDay = course.MaxMockExamsPerDay,
            MaxLivePracticePerDay = course.MaxLivePracticePerDay,
            MockExamDurationMinutes = course.MockExamDurationMinutes,
            MockExamTotalQuestions = course.MockExamTotalQuestions,
            MockExamDifficultyDistribution = course.MockExamDifficultyDistribution,
            MockExamBloomDistribution = course.MockExamBloomDistribution,
            HasFollowUp = course.HasFollowUp,
            ExamInputMode = course.ExamInputMode,
            IsActive = course.IsActive
        };

        return Result<CourseConfigurationDto>.Success(dto);
    }

    private async Task UpsertActiveMockExamStructureAsync(
        Course course,
        Guid actorUserId,
        string? validatedBloomJson,
        bool resetDifficultyCountsOnMockStructure,
        CancellationToken cancellationToken)
    {
        var totalQuestions = course.MockExamTotalQuestions > 0 ? course.MockExamTotalQuestions : 5;
        var durationMinutes = course.MockExamDurationMinutes > 0 ? course.MockExamDurationMinutes : 30;
        var hasDifficultyCounts = TryParseDifficultyCounts(
            course.MockExamDifficultyDistribution,
            totalQuestions,
            out var easyCount,
            out var mediumCount,
            out var hardCount);

        var activeMockStructures = await _context.ExamStructures
            .Where(s => s.CourseId == course.Id && s.IsActive)
            .WhereMockOnly(_context)
            .OrderByDescending(s => s.CreatedAt)
            .ToListAsync(cancellationToken);

        if (activeMockStructures.Count > 0)
        {
            var primary = activeMockStructures[0];
            primary.TotalQuestions = totalQuestions;
            primary.DurationMinutes = durationMinutes;
            if (hasDifficultyCounts)
            {
                primary.EasyCount = easyCount;
                primary.MediumCount = mediumCount;
                primary.HardCount = hardCount;
            }
            else if (resetDifficultyCountsOnMockStructure)
            {
                primary.EasyCount = 0;
                primary.MediumCount = 0;
                primary.HardCount = 0;
            }
            if (validatedBloomJson is not null)
            {
                primary.BloomDistribution = validatedBloomJson;
            }

            for (var i = 1; i < activeMockStructures.Count; i++)
            {
                activeMockStructures[i].IsActive = false;
            }

            return;
        }

        var mockName = $"Cấu trúc Thi thử {course.Code}";
        if (mockName.Length > ExamStructureBounds.MaxNameLength)
        {
            mockName = mockName[..ExamStructureBounds.MaxNameLength];
        }

        var effectiveBloomJson = validatedBloomJson
            ?? (!string.IsNullOrWhiteSpace(course.MockExamBloomDistribution)
                ? course.MockExamBloomDistribution.Trim()
                : "{}");

        _context.ExamStructures.Add(new ExamStructure
        {
            Id = Guid.NewGuid(),
            CourseId = course.Id,
            CreatedBy = actorUserId,
            Name = mockName,
            StructureKind = ExamStructureKind.Mock,
            Version = 1,
            TotalQuestions = totalQuestions,
            DurationMinutes = durationMinutes,
            EasyCount = hasDifficultyCounts ? easyCount : 0,
            MediumCount = hasDifficultyCounts ? mediumCount : 0,
            HardCount = hasDifficultyCounts ? hardCount : 0,
            BloomDistribution = effectiveBloomJson,
            RequiredSetCount = 1,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        });
    }

    private static bool TryParseDifficultyCounts(
        string? json,
        int expectedTotal,
        out int easy,
        out int medium,
        out int hard)
    {
        easy = medium = hard = 0;
        if (string.IsNullOrWhiteSpace(json))
        {
            return false;
        }

        try
        {
            var raw = JsonSerializer.Deserialize<Dictionary<string, int>>(json);
            if (raw is null)
            {
                return false;
            }

            var map = new Dictionary<string, int>(raw, StringComparer.OrdinalIgnoreCase);
            if (!map.TryGetValue("easy", out easy) ||
                !map.TryGetValue("medium", out medium) ||
                !map.TryGetValue("hard", out hard))
            {
                return false;
            }

            if (easy < 0 || medium < 0 || hard < 0)
            {
                return false;
            }

            return (long)easy + medium + hard == expectedTotal;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static bool AreCourseConfigJsonEquivalent(string? requested, string? persisted)
    {
        var reqBlank = string.IsNullOrWhiteSpace(requested);
        var dbBlank = string.IsNullOrWhiteSpace(persisted);
        if (reqBlank)
        {
            return true;
        }

        if (dbBlank)
        {
            return false;
        }

        var trimmedReq = requested!.Trim();
        var trimmedDb = persisted!.Trim();
        if (string.Equals(trimmedReq, trimmedDb, StringComparison.Ordinal))
        {
            return true;
        }

        try
        {
            using var reqDoc = JsonDocument.Parse(trimmedReq);
            using var dbDoc = JsonDocument.Parse(trimmedDb);
            return AreJsonElementsEquivalent(reqDoc.RootElement, dbDoc.RootElement);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static bool AreJsonElementsEquivalent(JsonElement left, JsonElement right)
    {
        if (left.ValueKind != right.ValueKind)
        {
            return false;
        }

        switch (left.ValueKind)
        {
            case JsonValueKind.Object:
            {
                var leftProps = left.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal).ToList();
                var rightProps = right.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal).ToList();
                if (leftProps.Count != rightProps.Count)
                {
                    return false;
                }

                for (var i = 0; i < leftProps.Count; i++)
                {
                    if (!string.Equals(leftProps[i].Name, rightProps[i].Name, StringComparison.Ordinal) ||
                        !AreJsonElementsEquivalent(leftProps[i].Value, rightProps[i].Value))
                    {
                        return false;
                    }
                }

                return true;
            }
            case JsonValueKind.Array:
            {
                var leftLen = left.GetArrayLength();
                var rightLen = right.GetArrayLength();
                if (leftLen != rightLen)
                {
                    return false;
                }

                for (var i = 0; i < leftLen; i++)
                {
                    if (!AreJsonElementsEquivalent(left[i], right[i]))
                    {
                        return false;
                    }
                }

                return true;
            }
            case JsonValueKind.String:
                return string.Equals(left.GetString(), right.GetString(), StringComparison.Ordinal);
            case JsonValueKind.Number:
                if (left.TryGetDecimal(out var lDec) && right.TryGetDecimal(out var rDec))
                {
                    return lDec == rDec;
                }

                return string.Equals(left.GetRawText(), right.GetRawText(), StringComparison.Ordinal);
            case JsonValueKind.True:
            case JsonValueKind.False:
            case JsonValueKind.Null:
                return true;
            default:
                return string.Equals(left.GetRawText(), right.GetRawText(), StringComparison.Ordinal);
        }
    }
}
