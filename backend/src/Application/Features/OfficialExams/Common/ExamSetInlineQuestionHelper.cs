using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Commands;
using OralExamination.Application.Features.OfficialExams.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.OfficialExams.Common;

internal static class ExamSetInlineQuestionHelper
{
    private static readonly string[] AllowedDifficulties =
    [
        QuestionDifficulty.Easy,
        QuestionDifficulty.Medium,
        QuestionDifficulty.Hard
    ];

    public sealed record BuiltInlineQuestions(
        List<ExamQuestion> Questions,
        List<Rubric> Rubrics);

    public static Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)> MergeInlineSlotAssignments(
        IEnumerable<ExamStructureSlot> structureSlots,
        IReadOnlyList<ExamSetSlotAssignmentInput>? currentSlotAssignments,
        IReadOnlyList<Guid> currentQuestionIds,
        IReadOnlyList<CreateInlineExamQuestionDto> inlineInputs,
        IReadOnlyList<ExamQuestion> builtInlineQuestions)
    {
        if (builtInlineQuestions.Count == 0)
        {
            return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Success((
                currentSlotAssignments?.ToList(),
                currentQuestionIds.ToList()));
        }

        var slotList = structureSlots as IReadOnlyList<ExamStructureSlot> ?? structureSlots.ToList();
        var validSlotIds = slotList.Select(s => s.Id).ToHashSet();
        var seenInlineSlotIds = new HashSet<Guid>();
        var paired = new List<(ExamQuestion Question, Guid? TargetSlotId)>(builtInlineQuestions.Count);
        var hasExplicitInlineSlot = false;

        for (var i = 0; i < builtInlineQuestions.Count; i++)
        {
            var targetSlotId = i < inlineInputs.Count ? inlineInputs[i].StructureSlotId : null;
            if (targetSlotId.HasValue)
            {
                hasExplicitInlineSlot = true;
                if (targetSlotId.Value == Guid.Empty || !validSlotIds.Contains(targetSlotId.Value))
                {
                    return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Failure(
                        "VALIDATION: Một hoặc nhiều StructureSlotId trên câu hỏi tạo tay (inlineManualQuestions) không thuộc Khung đề của bộ đề này.");
                }

                if (!seenInlineSlotIds.Add(targetSlotId.Value))
                {
                    return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Failure(
                        "VALIDATION: Không được gán trùng StructureSlotId giữa các câu hỏi tạo tay (inlineManualQuestions).");
                }
            }

            paired.Add((builtInlineQuestions[i], targetSlotId));
        }

        var hasBaseSlotAssignments = currentSlotAssignments is { Count: > 0 };
        if (hasBaseSlotAssignments || hasExplicitInlineSlot)
        {
            var merged = hasBaseSlotAssignments
                ? new List<ExamSetSlotAssignmentInput>(currentSlotAssignments!)
                : [];
            var usedSlotIds = merged.Select(s => s.StructureSlotId).ToHashSet();

            var untargetedInline = new List<ExamQuestion>();
            foreach (var (question, targetSlotId) in paired)
            {
                if (targetSlotId.HasValue)
                {
                    if (!usedSlotIds.Add(targetSlotId.Value))
                    {
                        return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Failure(
                            "VALIDATION: Không được gán trùng StructureSlotId giữa slotAssignments và câu hỏi tạo tay (inlineManualQuestions).");
                    }

                    merged.Add(new ExamSetSlotAssignmentInput(targetSlotId.Value, question.Id));
                }
                else
                {
                    untargetedInline.Add(question);
                }
            }

            var remainingSlots = slotList
                .OrderBy(sl => sl.GlobalOrderIndex)
                .Where(sl => !usedSlotIds.Contains(sl.Id))
                .ToList();

            var pendingIds = hasBaseSlotAssignments
                ? untargetedInline.Select(q => q.Id).ToList()
                : currentQuestionIds.Concat(untargetedInline.Select(q => q.Id)).ToList();

            if (pendingIds.Count > remainingSlots.Count)
            {
                return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Failure(
                    $"UNPROCESSABLE: Số lượng câu hỏi tạo tay ({pendingIds.Count}) vượt quá số Slot còn trống của Khung đề ({remainingSlots.Count}).");
            }

            for (var i = 0; i < pendingIds.Count; i++)
            {
                merged.Add(new ExamSetSlotAssignmentInput(remainingSlots[i].Id, pendingIds[i]));
            }

            return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Success((
                merged,
                currentQuestionIds.ToList()));
        }

        return Result<(List<ExamSetSlotAssignmentInput>? SlotAssignments, List<Guid> QuestionIds)>.Success((
            null,
            currentQuestionIds.Concat(builtInlineQuestions.Select(q => q.Id)).ToList()));
    }

    public static async Task<Result<BuiltInlineQuestions>> BuildAsync(
        IApplicationDbContext context,
        Guid courseId,
        Guid structureId,
        Guid actorId,
        IReadOnlyList<CreateInlineExamQuestionDto> inlineQuestions,
        DateTime now,
        CancellationToken cancellationToken)
    {
        List<ExamQuestion> createdInlineQuestions = [];
        List<Rubric> createdInlineRubrics = [];

        if (inlineQuestions is null || inlineQuestions.Count == 0)
        {
            return Result<BuiltInlineQuestions>.Success(new BuiltInlineQuestions(createdInlineQuestions, createdInlineRubrics));
        }

        var courseInfo = await context.Courses
            .AsNoTracking()
            .Where(c => c.Id == courseId)
            .Select(c => new
            {
                c.Code,
                AcademicProgramCode = c.AcademicProgram != null ? c.AcademicProgram.Code : null
            })
            .FirstOrDefaultAsync(cancellationToken);

        var isEnglishCourse = SpeechCourseLanguage.UsesEnglishStt(courseInfo?.AcademicProgramCode)
            || (!string.IsNullOrWhiteSpace(courseInfo?.Code)
                && (courseInfo.Code.StartsWith("ENT", StringComparison.OrdinalIgnoreCase)
                    || courseInfo.Code.StartsWith("ENG", StringComparison.OrdinalIgnoreCase)
                    || courseInfo.Code.StartsWith("PEN", StringComparison.OrdinalIgnoreCase)));

        var allowMissingClo = isEnglishCourse;

        var inlineCloIds = inlineQuestions
            .Where(q => q is not null && q.CloId.HasValue && q.CloId.Value != Guid.Empty)
            .Select(q => q.CloId!.Value)
            .Distinct()
            .ToList();

        var validCloIds = inlineCloIds.Count > 0
            ? (await context.CourseClos
                .AsNoTracking()
                .Where(c => inlineCloIds.Contains(c.Id) && c.CourseId == courseId && c.IsActive)
                .Select(c => c.Id)
                .ToListAsync(cancellationToken))
                .ToHashSet()
            : new HashSet<Guid>();

        var inlineTypeIds = inlineQuestions
            .Where(q => q is not null && q.QuestionTypeId.HasValue && q.QuestionTypeId.Value != Guid.Empty)
            .Select(q => q.QuestionTypeId!.Value)
            .Distinct()
            .ToList();

        var validTypesById = inlineTypeIds.Count > 0
            ? await context.CourseQuestionTypes
                .AsNoTracking()
                .Where(qt => inlineTypeIds.Contains(qt.Id) && qt.CourseId == courseId && qt.IsActive)
                .ToDictionaryAsync(qt => qt.Id, qt => qt.ArchetypeCode, cancellationToken)
            : new Dictionary<Guid, string>();

        var structureSlotRubricsById = structureId != Guid.Empty
            ? await context.ExamStructureSlots
                .AsNoTracking()
                .AsSplitQuery()
                .Include(sl => sl.QuestionType)
                .Include(sl => sl.Rubric)
                    .ThenInclude(r => r!.Criteria)
                .Include(sl => sl.Section)
                    .ThenInclude(sec => sec!.Rubric)
                        .ThenInclude(r => r!.Criteria)
                .Where(sl => sl.StructureId == structureId)
                .ToDictionaryAsync(sl => sl.Id, cancellationToken)
            : new Dictionary<Guid, ExamStructureSlot>();

        var referencedRubricIds = inlineQuestions
            .Where(q => q is not null && q.Rubric is null && q.RubricId.HasValue && q.RubricId.Value != Guid.Empty)
            .Select(q => q.RubricId!.Value)
            .Distinct()
            .ToList();

        var existingRubricsById = referencedRubricIds.Count > 0
            ? await context.Rubrics
                .AsNoTracking()
                .Include(r => r.Criteria)
                .Where(r => referencedRubricIds.Contains(r.Id)
                    && r.CourseId == courseId
                    && r.IsActive
                    && !context.ExamQuestions.Any(q => q.IsPaperCopy && q.RubricId == r.Id))
                .ToDictionaryAsync(r => r.Id, cancellationToken)
            : new Dictionary<Guid, Rubric>();

        foreach (var item in inlineQuestions)
        {
            if (item is null)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Danh sách câu hỏi tạo tay không được chứa phần tử null.");
            }
            if (string.IsNullOrWhiteSpace(item.Title) || item.Title.Trim().Length > 300)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Tiêu đề câu hỏi tạo tay không được để trống và tối đa 300 ký tự.");
            }

            if (string.IsNullOrWhiteSpace(item.Content))
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Nội dung câu hỏi tạo tay không được để trống.");
            }

            if (!item.QuestionTypeId.HasValue || item.QuestionTypeId.Value == Guid.Empty)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: QUESTION_TYPE_REQUIRED: Câu hỏi tạo tay bắt buộc phải chọn Loại câu hỏi thuộc môn học.");
            }

            if (!validTypesById.TryGetValue(item.QuestionTypeId.Value, out var inlineArchetypeCode))
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Loại câu hỏi của câu hỏi tạo tay không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }
            var resolvedQuestionTypeId = item.QuestionTypeId.Value;
            var isClozeInline = string.Equals(inlineArchetypeCode, QuestionArchetype.OralClozeReadAloud, StringComparison.OrdinalIgnoreCase);

            var effectiveSampleAnswer = isClozeInline
                ? ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
                    item.SampleAnswer,
                    item.Items?.Select(sub => !string.IsNullOrWhiteSpace(sub.ExpectedAnswer) ? sub.ExpectedAnswer : sub.PromptText))
                : item.SampleAnswer;

            if (string.IsNullOrWhiteSpace(effectiveSampleAnswer) || effectiveSampleAnswer.Trim().Length < 50)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Câu trả lời mẫu (Model Answer) của câu hỏi tạo tay bắt buộc phải cung cấp và từ 50 ký tự trở lên.");
            }

            var normalizedDifficulty = string.IsNullOrWhiteSpace(item.Difficulty)
                ? QuestionDifficulty.Medium
                : item.Difficulty.Trim().ToLowerInvariant();
            if (!AllowedDifficulties.Contains(normalizedDifficulty, StringComparer.Ordinal))
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Độ khó câu hỏi tạo tay chỉ chấp nhận 'easy', 'medium' hoặc 'hard'.");
            }

            var canonicalBloom = BloomLevel.All.FirstOrDefault(b =>
                string.Equals(b, (item.BloomLevel ?? BloomLevel.Understand).Trim(), StringComparison.OrdinalIgnoreCase));
            if (canonicalBloom is null)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Mức độ nhận thức Bloom của câu hỏi tạo tay không hợp lệ.");
            }

            if (!string.IsNullOrWhiteSpace(item.ImageUrl) &&
                !QuestionImageUrlValidator.IsSafeImageUrl(item.ImageUrl.Trim()))
            {
                return Result<BuiltInlineQuestions>.Failure(
                    $"UNPROCESSABLE: {QuestionImageUrlValidator.InvalidImageUrlError}");
            }

            if (item.ImageDescription is not null && item.ImageDescription.Trim().Length > 2000)
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Mô tả hình ảnh câu hỏi tạo tay không được vượt quá 2000 ký tự.");
            }

            Guid? resolvedCloId = null;
            if (!item.CloId.HasValue || item.CloId.Value == Guid.Empty)
            {
                if (!allowMissingClo)
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Câu hỏi tạo tay bắt buộc phải gắn với một CLO đang hoạt động của môn học.");
                }
            }
            else
            {
                if (!validCloIds.Contains(item.CloId.Value))
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: CLO của câu hỏi tạo tay không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
                }

                resolvedCloId = item.CloId.Value;
            }

            Guid resolvedRubricId;
            ExamStructureSlot? targetBlueprintSlot = item.StructureSlotId.HasValue
                && structureSlotRubricsById.TryGetValue(item.StructureSlotId.Value, out var matchedBlueprintSlot)
                ? matchedBlueprintSlot
                : null;
            var inheritedBlueprintRubric = !isClozeInline
                ? (targetBlueprintSlot?.Rubric ?? targetBlueprintSlot?.Section?.Rubric)
                : null;

            if (inheritedBlueprintRubric is { Criteria.Count: >= 2 })
            {
                var clonedBpRubric = new Rubric
                {
                    Id = Guid.NewGuid(),
                    CourseId = courseId,
                    Name = inheritedBlueprintRubric.Name,
                    Description = inheritedBlueprintRubric.Description,
                    TotalMaxScore = inheritedBlueprintRubric.TotalMaxScore,
                    IsActive = true,
                    CreatedAt = now
                };
                foreach (var c in inheritedBlueprintRubric.Criteria.OrderBy(x => x.OrderIndex))
                {
                    clonedBpRubric.Criteria.Add(new RubricCriterion
                    {
                        Id = Guid.NewGuid(),
                        RubricId = clonedBpRubric.Id,
                        CriterionName = c.CriterionName,
                        Description = c.Description,
                        MaxScore = c.MaxScore,
                        Weight = c.Weight,
                        BloomLevel = c.BloomLevel,
                        OrderIndex = c.OrderIndex,
                        BandDescriptorsJson = c.BandDescriptorsJson,
                        CreatedAt = now
                    });
                }

                createdInlineRubrics.Add(clonedBpRubric);
                resolvedRubricId = clonedBpRubric.Id;
            }
            else if (item.Rubric is not null)
            {
                if (item.Rubric.Criteria is null || item.Rubric.Criteria.Count < 2)
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Barem Rubric của câu hỏi tạo tay phải có tối thiểu 2 tiêu chí đánh giá con.");
                }

                if (item.Rubric.Criteria.Any(c =>
                    c is null
                    || string.IsNullOrWhiteSpace(c.CriterionName)
                    || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength
                    || c.MaxScore <= 0m))
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Mỗi tiêu chí trong Barem Rubric phải có tên hợp lệ (tối đa 200 ký tự) và điểm tối đa lớn hơn 0.");
                }

                if (item.Rubric.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore)))
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Điểm tối đa của từng tiêu chí trong Barem Rubric chỉ chấp nhận tối đa 2 chữ số thập phân (numeric(4,2)).");
                }

                var canonicalCriterionBlooms = new string?[item.Rubric.Criteria.Count];
                for (var i = 0; i < item.Rubric.Criteria.Count; i++)
                {
                    var rawCriterionBloom = item.Rubric.Criteria[i].BloomLevel;
                    if (string.IsNullOrWhiteSpace(rawCriterionBloom))
                    {
                        canonicalCriterionBlooms[i] = null;
                        continue;
                    }

                    var trimmedCriterionBloom = rawCriterionBloom.Trim();
                    var matchedCriterionBloom = BloomLevel.All.FirstOrDefault(b =>
                        string.Equals(b, trimmedCriterionBloom, StringComparison.OrdinalIgnoreCase));
                    if (matchedCriterionBloom is null || trimmedCriterionBloom.Length > 20)
                    {
                        return Result<BuiltInlineQuestions>.Failure(
                            $"UNPROCESSABLE: Mức độ Bloom '{trimmedCriterionBloom}' trên tiêu chí Rubric không hợp lệ.");
                    }

                    canonicalCriterionBlooms[i] = matchedCriterionBloom;
                }

                if (item.Rubric.Criteria.Sum(c => c.MaxScore) != 10.00m)
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Tổng điểm các tiêu chí con trong Barem Rubric bắt buộc phải bằng chính xác 10.00 điểm.");
                }

                var rawRubricName = string.IsNullOrWhiteSpace(item.Rubric.Name)
                    ? $"Rubric - {item.Title.Trim()}"
                    : item.Rubric.Name.Trim();
                var safeRubricName = rawRubricName.Length > RubricNormalization.MaxNameLength
                    ? rawRubricName[..RubricNormalization.MaxNameLength]
                    : rawRubricName;

                var newRubric = new Rubric
                {
                    Id = Guid.NewGuid(),
                    CourseId = courseId,
                    Name = safeRubricName,
                    Description = item.Rubric.Description,
                    TotalMaxScore = 10.00m,
                    IsActive = true,
                    CreatedAt = now
                };

                for (var idx = 0; idx < item.Rubric.Criteria.Count; idx++)
                {
                    var c = item.Rubric.Criteria[idx];
                    var normalizedWeight = RubricNormalization.NormalizeWeight(c.Weight, c.MaxScore);
                    var (normalizedBandsJson, bandErr) = RubricBandDescriptorHelper.NormalizeRawJson(c.BandDescriptorsJson);
                    if (bandErr is not null)
                    {
                        return Result<BuiltInlineQuestions>.Failure($"UNPROCESSABLE: {bandErr}");
                    }

                    newRubric.Criteria.Add(new RubricCriterion
                    {
                        Id = Guid.NewGuid(),
                        RubricId = newRubric.Id,
                        CriterionName = c.CriterionName.Trim(),
                        Description = c.Description,
                        MaxScore = c.MaxScore,
                        Weight = normalizedWeight,
                        BloomLevel = canonicalCriterionBlooms[idx],
                        OrderIndex = c.OrderIndex > 0 ? c.OrderIndex : idx + 1,
                        BandDescriptorsJson = normalizedBandsJson,
                        CreatedAt = now
                    });
                }

                createdInlineRubrics.Add(newRubric);
                resolvedRubricId = newRubric.Id;
            }
            else if (item.RubricId.HasValue && item.RubricId.Value != Guid.Empty)
            {
                if (!existingRubricsById.TryGetValue(item.RubricId.Value, out var existingRubric))
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Barem Rubric của câu hỏi tạo tay không tồn tại hoặc không thuộc môn học này.");
                }

                if (existingRubric.Criteria is null
                    || existingRubric.Criteria.Count < 2
                    || existingRubric.Criteria.Any(c =>
                        c is null
                        || string.IsNullOrWhiteSpace(c.CriterionName)
                        || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength
                        || c.MaxScore <= 0m
                        || !RubricNormalization.HasValidScorePrecision(c.MaxScore))
                    || existingRubric.Criteria.Sum(c => c.MaxScore) != 10.00m)
                {
                    return Result<BuiltInlineQuestions>.Failure(
                        "UNPROCESSABLE: Barem Rubric tham chiếu phải có tối thiểu 2 tiêu chí hợp lệ và tổng điểm bằng chính xác 10.00 điểm.");
                }

                resolvedRubricId = existingRubric.Id;
            }
            else if (isClozeInline)
            {
                // Part 1 Cloze chấm trực tiếp theo từ khuyết + phát âm Azure/GV nên tự sinh rubric chuẩn hệ thống nếu GV không cần tự nhập
                var autoClozeRubric = new Rubric
                {
                    Id = Guid.NewGuid(),
                    CourseId = courseId,
                    Name = $"Cloze Pronunciation - {item.Title.Trim()}".Length > RubricNormalization.MaxNameLength
                        ? $"Cloze Pronunciation - {item.Title.Trim()}"[..RubricNormalization.MaxNameLength]
                        : $"Cloze Pronunciation - {item.Title.Trim()}",
                    Description = "Rubric mặc định cho Part 1 đọc từ điền khuyết (chấm theo từng từ mục tiêu).",
                    TotalMaxScore = 10.00m,
                    IsActive = true,
                    CreatedAt = now
                };
                autoClozeRubric.Criteria.Add(new RubricCriterion
                {
                    Id = Guid.NewGuid(),
                    RubricId = autoClozeRubric.Id,
                    CriterionName = "Target Word Accuracy",
                    Description = "Đọc đúng từ mục tiêu theo chỗ trống.",
                    MaxScore = 6.00m,
                    Weight = 0.60m,
                    OrderIndex = 1,
                    CreatedAt = now
                });
                autoClozeRubric.Criteria.Add(new RubricCriterion
                {
                    Id = Guid.NewGuid(),
                    RubricId = autoClozeRubric.Id,
                    CriterionName = "Pronunciation & Final Endings",
                    Description = "Phát âm rõ ràng và đầy đủ âm cuối (-s/-es/-ed).",
                    MaxScore = 4.00m,
                    Weight = 0.40m,
                    OrderIndex = 2,
                    CreatedAt = now
                });
                createdInlineRubrics.Add(autoClozeRubric);
                resolvedRubricId = autoClozeRubric.Id;
            }
            else
            {
                return Result<BuiltInlineQuestions>.Failure(
                    "UNPROCESSABLE: Câu hỏi tạo tay phải cung cấp Barem Rubric hợp lệ (Rubric) hoặc mã RubricId sẵn có.");
            }

            var (normalizedAudioKey, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(item.AudioObjectKey, courseId);
            if (audioErrCode is not null)
            {
                return Result<BuiltInlineQuestions>.Failure($"UNPROCESSABLE:{audioErrCode}: {audioErrMsg}");
            }

            var (normalizedConfigJson, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(item.AuthoringConfigJson);
            if (configErrCode is not null)
            {
                return Result<BuiltInlineQuestions>.Failure($"UNPROCESSABLE:{configErrCode}: {configErrMsg}");
            }

            var newQuestionId = Guid.NewGuid();
            var (builtItems, itemsErrCode, itemsErrMsg) = QuestionAuthoringV4Validator.ValidateAndBuildItems(newQuestionId, courseId, item.Items);
            if (itemsErrCode is not null)
            {
                return Result<BuiltInlineQuestions>.Failure($"UNPROCESSABLE:{itemsErrCode}: {itemsErrMsg}");
            }

            var newQuestion = new ExamQuestion
            {
                Id = newQuestionId,
                CourseId = courseId,
                CloId = resolvedCloId,
                QuestionTypeId = resolvedQuestionTypeId,
                StructureId = structureId,
                RubricId = resolvedRubricId,
                Title = item.Title.Trim(),
                Content = item.Content.Trim(),
                SampleAnswer = effectiveSampleAnswer.Trim(),
                KeyPoints = JsonSerializer.Serialize(item.KeyPoints ?? []),
                Difficulty = normalizedDifficulty,
                BloomLevel = canonicalBloom,
                Source = QuestionSource.Manual,
                ApprovalStatus = ApprovalStatus.Draft,
                SubmittedBy = actorId,
                ImageUrl = string.IsNullOrWhiteSpace(item.ImageUrl) ? null : item.ImageUrl.Trim(),
                ImageDescription = string.IsNullOrWhiteSpace(item.ImageDescription) ? null : item.ImageDescription.Trim(),
                AudioObjectKey = normalizedAudioKey,
                AuthoringConfigJson = normalizedConfigJson,
                Items = builtItems,
                BankCurationStatus = BankCurationStatus.PendingCuration,
                IsActive = false,
                IsDeleted = false,
                CreatedAt = now
            };

            createdInlineQuestions.Add(newQuestion);
        }

        return Result<BuiltInlineQuestions>.Success(new BuiltInlineQuestions(createdInlineQuestions, createdInlineRubrics));
    }
}
