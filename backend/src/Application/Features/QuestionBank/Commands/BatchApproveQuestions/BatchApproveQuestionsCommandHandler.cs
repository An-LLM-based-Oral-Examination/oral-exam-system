using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.BatchApproveQuestions;

public sealed class BatchApproveQuestionsCommandHandler
    : IRequestHandler<BatchApproveQuestionsCommand, Result<BatchApproveQuestionsResponseDto>>
{
    private readonly IApplicationDbContext _context;

    public BatchApproveQuestionsCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<BatchApproveQuestionsResponseDto>> Handle(
        BatchApproveQuestionsCommand request,
        CancellationToken cancellationToken)
    {
        var approver = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.ApproverUserId && u.IsActive, cancellationToken);

        if (approver == null || approver.Role != UserRole.DepartmentHead)
        {
            return Result<BatchApproveQuestionsResponseDto>.Failure(
                "FORBIDDEN: Chỉ Trưởng Bộ Môn ('department_head') mới có quyền phê duyệt lưu hàng loạt câu hỏi.");
        }

        var course = await _context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);

        if (course is null)
        {
            return Result<BatchApproveQuestionsResponseDto>.Failure(
                "NOT_FOUND: Môn học không tồn tại trong hệ thống.");
        }

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(
            course.AcademicProgram?.Code,
            course.Code);
        if (!await QuestionCourseAccess.AllowedCourseIds(_context, approver.Role, approver.Id)
                .ContainsAsync(request.CourseId, cancellationToken))
            return Result<BatchApproveQuestionsResponseDto>.Failure("FORBIDDEN: Người duyệt không phụ trách môn học này.");

        if (request.Questions == null || request.Questions.Count == 0)
        {
            return Result<BatchApproveQuestionsResponseDto>.Failure(
                "BAD_REQUEST: Danh sách câu hỏi phê duyệt không được rỗng.");
        }

        if (request.Questions.Any(question =>
                question != null &&
                !string.Equals(question.UsageScope?.Trim(), "practice", StringComparison.OrdinalIgnoreCase)))
        {
            return Result<BatchApproveQuestionsResponseDto>.Failure(
                "FORBIDDEN: Câu hỏi thi thật do giảng viên soạn và gửi duyệt; Trưởng bộ môn không được tạo trực tiếp qua phê duyệt hàng loạt.");
        }

        var requestedCloIds = request.Questions
            .Where(q => q != null && q.CloId.HasValue && q.CloId.Value != Guid.Empty)
            .Select(q => q.CloId!.Value)
            .Distinct()
            .ToList();

        var validCloIds = requestedCloIds.Count > 0
            ? (await _context.CourseClos
                .AsNoTracking()
                .Where(c => requestedCloIds.Contains(c.Id) && c.CourseId == request.CourseId && c.IsActive)
                .Select(c => c.Id)
                .ToListAsync(cancellationToken))
                .ToHashSet()
            : new HashSet<Guid>();

        var requestedStructureIds = request.Questions
            .Where(q => q != null && q.StructureId.HasValue && q.StructureId.Value != Guid.Empty)
            .Select(q => q.StructureId!.Value)
            .Distinct()
            .ToList();

        var validStructureIds = requestedStructureIds.Count > 0
            ? (await _context.ExamStructures
                .AsNoTracking()
                .Where(s => requestedStructureIds.Contains(s.Id) && s.CourseId == request.CourseId && s.IsActive)
                .Select(s => s.Id)
                .ToListAsync(cancellationToken))
                .ToHashSet()
            : new HashSet<Guid>();

        var activeQuestionTypes = await _context.CourseQuestionTypes
            .AsNoTracking()
            .Where(qt => qt.CourseId == request.CourseId && qt.IsActive)
            .OrderBy(qt => qt.DisplayOrder)
            .ThenBy(qt => qt.CreatedAt)
            .ToListAsync(cancellationToken);
        var questionTypesById = activeQuestionTypes.ToDictionary(qt => qt.Id);
        var validQuestionTypeIds = questionTypesById.Keys.ToHashSet();
        var defaultQuestionTypeId = activeQuestionTypes
            .FirstOrDefault(qt => string.Equals(qt.ArchetypeCode, QuestionArchetype.OralStandard, StringComparison.Ordinal))?.Id
            ?? (activeQuestionTypes.Count > 0 ? activeQuestionTypes[0].Id : (Guid?)null);
        var defaultPracticeQuestionTypeId = activeQuestionTypes
            .FirstOrDefault(qt => string.Equals(qt.ArchetypeCode, QuestionArchetype.OralStandard, StringComparison.Ordinal))?.Id
            ?? activeQuestionTypes.FirstOrDefault(qt => !PracticeQuestionAuthoringHelper.IsPart4Archetype(qt.ArchetypeCode))?.Id;
        var resolvedQuestionTypeIds = new Guid?[request.Questions.Count];
        var resolvedCloIds = new Guid?[request.Questions.Count];

        var canonicalTitles = new string[request.Questions.Count];
        var canonicalContents = new string[request.Questions.Count];
        var canonicalDifficulties = new string[request.Questions.Count];
        var canonicalSources = new string[request.Questions.Count];
        var canonicalQuestionBlooms = new string[request.Questions.Count];
        var canonicalCriterionBlooms = new string?[request.Questions.Count][];
        var canonicalAudioKeys = new string?[request.Questions.Count];
        var canonicalAuthoringConfigs = new string?[request.Questions.Count];
        var canonicalSampleAnswers = new string?[request.Questions.Count];
        var builtPracticeItemsByIndex = new List<PracticeQuestionItem>[request.Questions.Count];
        var generatedQuestionIds = new Guid[request.Questions.Count];

        var canonicalBands = new string?[request.Questions.Count][];
        var errors = new List<string>();
        for (int i = 0; i < request.Questions.Count; i++)
        {
            var item = request.Questions[i];
            if (item is null)
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] không được để trống (null).");
                continue;
            }

            if (string.IsNullOrWhiteSpace(item.Title) || item.Title.Trim().Length > 300)
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] có tiêu đề (Title) trống hoặc vượt quá 300 ký tự.");
            }

            var trimmedTitle = item.Title?.Trim() ?? string.Empty;

            if (string.IsNullOrWhiteSpace(item.Content))
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có nội dung câu hỏi (Content) không được để trống.");
            }

            var trimmedContent = item.Content?.Trim() ?? string.Empty;

            var normalizedSource = string.IsNullOrWhiteSpace(item.Source)
                ? QuestionSource.FlmApi
                : item.Source.Trim();
            if (normalizedSource.Length > 50)
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có nguồn câu hỏi (Source) vượt quá 50 ký tự.");
            }

            if (!string.IsNullOrWhiteSpace(item.ImageUrl) &&
                !string.Equals(normalizedSource, QuestionSource.Manual, StringComparison.OrdinalIgnoreCase))
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có đính kèm hình ảnh nhưng không phải câu hỏi tạo thủ công (manual).");
            }

            if (!string.IsNullOrWhiteSpace(item.ImageUrl))
            {
                var trimmedImageUrl = item.ImageUrl.Trim();
                if (trimmedImageUrl.Length > 1000 || !QuestionImageUrlValidator.IsSafeImageUrl(trimmedImageUrl))
                {
                    errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có đường dẫn hình ảnh không hợp lệ hoặc vượt quá 1000 ký tự. Chỉ chấp nhận đường dẫn /uploads/questions/... hoặc HTTPS công khai an toàn.");
                }
            }

            var normalizedItemScope = (item.UsageScope ?? "exam").Trim().ToLowerInvariant();
            if (normalizedItemScope is not ("practice" or "exam" or "official_exam"))
            {
                errors.Add($"Câu hỏi '{trimmedTitle}' có phạm vi sử dụng '{item.UsageScope}' không hợp lệ. Chỉ chấp nhận 'practice' hoặc 'exam' tách biệt.");
            }

            if (!item.CloId.HasValue || item.CloId.Value == Guid.Empty)
            {
                if (!isEnglishCourse && (normalizedItemScope != "practice" || ((!item.QuestionTypeId.HasValue || item.QuestionTypeId.Value == Guid.Empty) && !defaultPracticeQuestionTypeId.HasValue)))
                {
                    errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') bắt buộc phải gắn với một CLO đang hoạt động của môn học.");
                }

                resolvedCloIds[i] = null;
            }
            else
            {
                if (!validCloIds.Contains(item.CloId.Value))
                {
                    errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') tham chiếu CLO không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
                }

                resolvedCloIds[i] = item.CloId.Value;
            }

            if (item.StructureId == Guid.Empty)
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có StructureId không hợp lệ (Guid.Empty).");
            }
            else if (item.StructureId.HasValue && !validStructureIds.Contains(item.StructureId.Value))
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') tham chiếu cấu trúc đề (StructureId) không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }

            if (normalizedItemScope is "exam" or "official_exam")
            {
                if (item.QuestionTypeId.HasValue && item.QuestionTypeId.Value != Guid.Empty)
                {
                    if (!validQuestionTypeIds.Contains(item.QuestionTypeId.Value))
                    {
                        errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') tham chiếu Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
                    }

                    resolvedQuestionTypeIds[i] = item.QuestionTypeId.Value;
                }
                else if (defaultQuestionTypeId.HasValue)
                {
                    resolvedQuestionTypeIds[i] = defaultQuestionTypeId.Value;
                }
                else
                {
                    errors.Add($"QUESTION_TYPE_REQUIRED: Câu hỏi thi thật tại vị trí index [{i}] ('{trimmedTitle}') yêu cầu môn học phải có ít nhất một Loại câu hỏi đang hoạt động.");
                }
            }
            else if (normalizedItemScope == "practice")
            {
                if (item.QuestionTypeId == Guid.Empty)
                {
                    errors.Add($"index [{i}]: INVALID_QUESTION_TYPE: QuestionTypeId không được là Guid.Empty.");
                }
                else if (item.QuestionTypeId.HasValue)
                {
                    if (!questionTypesById.TryGetValue(item.QuestionTypeId.Value, out var practiceType))
                    {
                        errors.Add($"index [{i}]: INVALID_QUESTION_TYPE: Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
                    }
                    else if (PracticeQuestionAuthoringHelper.IsPart4Archetype(practiceType.ArchetypeCode))
                    {
                        return Result<BatchApproveQuestionsResponseDto>.Failure(
                            "UNPROCESSABLE: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 (ORAL_REPRODUCTION, AI_ROLEPLAY, AUDIO_PROMPT_ORAL) không được phép sử dụng trong Kho Luyện tập.");
                    }
                    else
                    {
                        resolvedQuestionTypeIds[i] = practiceType.Id;
                    }
                }
                else if (isEnglishCourse)
                {
                    errors.Add($"index [{i}]: QUESTION_TYPE_REQUIRED: Môn Tiếng Anh bắt buộc chọn Loại câu hỏi (Part 1–2–3) cho câu hỏi luyện tập.");
                }
                else if (defaultPracticeQuestionTypeId.HasValue)
                {
                    resolvedQuestionTypeIds[i] = defaultPracticeQuestionTypeId.Value;
                }
            }

            var canonicalDifficulty = string.IsNullOrWhiteSpace(item.Difficulty)
                ? QuestionDifficulty.Medium
                : item.Difficulty.Trim().ToLowerInvariant();
            if (canonicalDifficulty is not (QuestionDifficulty.Easy or QuestionDifficulty.Medium or QuestionDifficulty.Hard))
            {
                errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có độ khó '{item.Difficulty}' không hợp lệ. Chỉ chấp nhận: {QuestionDifficulty.Easy}, {QuestionDifficulty.Medium}, {QuestionDifficulty.Hard}.");
            }

            if (string.IsNullOrWhiteSpace(item.BloomLevel))
            {
                canonicalQuestionBlooms[i] = BloomLevel.Understand;
            }
            else
            {
                var trimmedQuestionBloom = item.BloomLevel.Trim();
                var matchedQuestionBloom = BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, trimmedQuestionBloom, StringComparison.OrdinalIgnoreCase));
                if (matchedQuestionBloom is null || trimmedQuestionBloom.Length > 20)
                {
                    errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có mức độ nhận thức Bloom '{trimmedQuestionBloom}' không hợp lệ. Chỉ chấp nhận: {string.Join(", ", BloomLevel.All)}.");
                }
                else
                {
                    canonicalQuestionBlooms[i] = matchedQuestionBloom;
                }
            }

            if (string.IsNullOrWhiteSpace(item.ModelAnswer) || item.ModelAnswer.Trim().Length < 50)
            {
                errors.Add($"Câu hỏi index [{i}], Model Answer phải có ít nhất 50 ký tự.");
            }

            var questionIdForItem = Guid.NewGuid();
            generatedQuestionIds[i] = questionIdForItem;
            canonicalSampleAnswers[i] = item.ModelAnswer?.Trim();

            var rubricCriteria = item.Rubric?.Criteria;
            if (rubricCriteria is not { Count: >= 2 })
            {
                errors.Add($"Câu hỏi index [{i}], Rubric phải có ít nhất 2 tiêu chí.");
                if (rubricCriteria is null)
                    continue;
            }

            if (rubricCriteria.All(c => c != null && c.MaxScore is > 0 and <= 10) &&
                rubricCriteria.Sum(c => c.MaxScore) != 10m)
            {
                errors.Add($"Câu hỏi index [{i}], tổng điểm các tiêu chí Rubric phải bằng 10.00.");
            }

            canonicalBands[i] = new string?[rubricCriteria.Count];
            var critBlooms = new string?[rubricCriteria.Count];
            for (int cIdx = 0; cIdx < rubricCriteria.Count; cIdx++)
            {
                var criterion = rubricCriteria[cIdx];
                if (criterion is null)
                {
                    errors.Add($"Câu hỏi index [{i}], Rubric.Criteria[{cIdx}] không được để trống.");
                    continue;
                }

                if (string.IsNullOrWhiteSpace(criterion.CriterionName) ||
                    criterion.CriterionName.Trim().Length > RubricNormalization.MaxNameLength)
                {
                    errors.Add($"Câu hỏi index [{i}], Rubric.Criteria[{cIdx}].CriterionName phải có từ 1 đến {RubricNormalization.MaxNameLength} ký tự.");
                }

                if (criterion.MaxScore is <= 0 or > 10 || !RubricNormalization.HasValidScorePrecision(criterion.MaxScore))
                {
                    errors.Add($"Câu hỏi index [{i}], Rubric.Criteria[{cIdx}].MaxScore phải lớn hơn 0, tối đa 10 điểm và có tối đa 2 chữ số thập phân.");
                }

                var (bands, bandError) = RubricBandDescriptorHelper.NormalizeRawJson(criterion.BandDescriptorsJson);
                if (bandError is not null)
                {
                    errors.Add($"Câu hỏi index [{i}], Rubric.Criteria[{cIdx}].BandDescriptorsJson: {bandError}");
                }

                canonicalBands[i][cIdx] = bands;
                var rawCritBloom = criterion.BloomLevel;
                if (string.IsNullOrWhiteSpace(rawCritBloom))
                {
                    critBlooms[cIdx] = null;
                    continue;
                }

                var trimmedCritBloom = rawCritBloom.Trim();
                var matchedCritBloom = BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, trimmedCritBloom, StringComparison.OrdinalIgnoreCase));
                if (matchedCritBloom is null || trimmedCritBloom.Length > 20)
                {
                    errors.Add($"Câu hỏi tại vị trí index [{i}] ('{trimmedTitle}') có tiêu chí rubric '{rubricCriteria[cIdx].CriterionName}' với mức độ nhận thức Bloom '{trimmedCritBloom}' không hợp lệ. Chỉ chấp nhận: {string.Join(", ", BloomLevel.All)}.");
                }

                critBlooms[cIdx] = matchedCritBloom;
            }

            if (normalizedItemScope is "exam" or "official_exam")
            {
                var (audioKey, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(item.AudioObjectKey, request.CourseId);
                if (audioErrCode is not null)
                {
                    errors.Add($"index [{i}]: {audioErrCode}: {audioErrMsg}");
                }

                var (configJson, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(item.AuthoringConfigJson);
                if (configErrCode is not null)
                {
                    errors.Add($"index [{i}]: {configErrCode}: {configErrMsg}");
                }

                var (_, itemsErrCode, itemsErrMsg) = QuestionAuthoringV4Validator.ValidateAndBuildItems(Guid.Empty, request.CourseId, item.Items);
                if (itemsErrCode is not null)
                {
                    errors.Add($"index [{i}]: {itemsErrCode}: {itemsErrMsg}");
                }

                canonicalAudioKeys[i] = audioKey;
                canonicalAuthoringConfigs[i] = configJson;
            }
            else if (normalizedItemScope == "practice")
            {
                var practiceType = resolvedQuestionTypeIds[i].HasValue && questionTypesById.TryGetValue(resolvedQuestionTypeIds[i]!.Value, out var pt)
                    ? pt
                    : null;

                var (practiceAudioKey, practiceConfigJson, practiceAudioErr) = PracticeQuestionAuthoringHelper.ValidateAudioAndConfig(
                    practiceType,
                    request.CourseId,
                    item.AudioObjectKey,
                    item.AuthoringConfigJson);
                if (practiceAudioErr is not null)
                {
                    errors.Add($"index [{i}]: {practiceAudioErr}");
                }

                var (practiceItems, _, practiceItemsErr) = PracticeQuestionAuthoringHelper.ValidateAndBuildPracticeItems(
                    generatedQuestionIds[i],
                    practiceType,
                    item.ModelAnswer,
                    item.HasFollowUp,
                    item.Items,
                    requireCompleteSampleAnswer: true);
                if (practiceItemsErr is not null)
                {
                    errors.Add($"index [{i}]: {practiceItemsErr}");
                }

                canonicalAudioKeys[i] = practiceAudioKey;
                canonicalAuthoringConfigs[i] = practiceConfigJson;
                builtPracticeItemsByIndex[i] = practiceItems;
            }

            canonicalTitles[i] = trimmedTitle;
            canonicalContents[i] = trimmedContent;
            canonicalDifficulties[i] = canonicalDifficulty;
            canonicalSources[i] = normalizedSource;
            canonicalCriterionBlooms[i] = critBlooms;
        }

        if (errors.Count > 0)
        {
            return Result<BatchApproveQuestionsResponseDto>.Failure("INVARIANT: " + string.Join("\n", errors));
        }

        var approvedResults = new List<ApprovedQuestionResultDto>();
        var now = DateTime.UtcNow;

        for (int i = 0; i < request.Questions.Count; i++)
        {
            var item = request.Questions[i];
            var rawRubricName = string.IsNullOrWhiteSpace(item.Rubric.Name)
                ? $"Barem - {canonicalTitles[i]}"
                : item.Rubric.Name.Trim();
            var safeRubricName = rawRubricName.Length > RubricNormalization.MaxNameLength
                ? rawRubricName[..RubricNormalization.MaxNameLength]
                : rawRubricName;

            var rubric = new Rubric
            {
                CourseId = request.CourseId,
                Name = safeRubricName,
                Description = item.Rubric.Description,
                TotalMaxScore = 10.00m,
                IsActive = true,
                CreatedAt = now
            };

            for (int cIdx = 0; cIdx < item.Rubric.Criteria.Count; cIdx++)
            {
                var c = item.Rubric.Criteria[cIdx];
                var normalizedWeight = RubricNormalization.NormalizeWeight(c.Weight, c.MaxScore);

                rubric.Criteria.Add(new RubricCriterion
                {
                    CriterionName = c.CriterionName.Trim(),
                    Description = c.Description,
                    MaxScore = c.MaxScore,
                    Weight = normalizedWeight,
                    BloomLevel = canonicalCriterionBlooms[i][cIdx],
                    BandDescriptorsJson = canonicalBands[i][cIdx],
                    OrderIndex = c.OrderIndex > 0 ? c.OrderIndex : cIdx + 1,
                    CreatedAt = now
                });
            }

            _context.Rubrics.Add(rubric);

            var keyPointsJson = JsonSerializer.Deserialize<List<string>>(
                JsonSerializer.Serialize(item.KeyPoints ?? new List<string>())) is var kpList
                ? JsonSerializer.Serialize(kpList)
                : "[]";
            var normalizedScope = (item.UsageScope ?? "exam").Trim().ToLowerInvariant();
            var normalizedSource = canonicalSources[i];
            var imageUrl = string.IsNullOrWhiteSpace(item.ImageUrl) ? null : item.ImageUrl.Trim();
            var imageDescription = string.IsNullOrWhiteSpace(item.ImageDescription) ? null : item.ImageDescription.Trim();
            var questionId = generatedQuestionIds[i] != Guid.Empty ? generatedQuestionIds[i] : Guid.NewGuid();
            Guid primaryQuestionId = questionId;
            var savedQuestionIds = new List<Guid>();
            bool shouldSaveToPractice = normalizedScope == "practice";
            bool shouldSaveToExam = !shouldSaveToPractice;

            if (shouldSaveToExam)
            {
                var (builtItems, _, _) = QuestionAuthoringV4Validator.ValidateAndBuildItems(questionId, request.CourseId, item.Items);
                var eq = new ExamQuestion
                {
                    Id = questionId,
                    CourseId = request.CourseId,
                    CloId = resolvedCloIds[i],
                    QuestionTypeId = resolvedQuestionTypeIds[i]!.Value,
                    StructureId = item.StructureId,
                    RubricId = rubric.Id,
                    Rubric = rubric,
                    Title = canonicalTitles[i],
                    Content = canonicalContents[i],
                    SampleAnswer = item.ModelAnswer.Trim(),
                    KeyPoints = keyPointsJson,
                    Difficulty = canonicalDifficulties[i],
                    BloomLevel = canonicalQuestionBlooms[i],
                    Source = normalizedSource,
                    ApprovalStatus = ApprovalStatus.Approved,
                    ApprovedBy = request.ApproverUserId,
                    ApprovedAt = now,
                    SubmittedBy = request.ApproverUserId,
                    ImageUrl = imageUrl,
                    ImageDescription = imageDescription,
                    AudioObjectKey = canonicalAudioKeys[i],
                    AuthoringConfigJson = canonicalAuthoringConfigs[i],
                    Items = builtItems,
                    BankCurationStatus = item.IsPaperPrivate
                        ? BankCurationStatus.PendingCuration
                        : BankCurationStatus.BankReady,
                    IsActive = !item.IsPaperPrivate,
                    CreatedAt = now
                };
                _context.ExamQuestions.Add(eq);
                savedQuestionIds.Add(eq.Id);
            }

            if (shouldSaveToPractice)
            {
                var practiceQuestion = new PracticeQuestion
                {
                    Id = questionId,
                    CourseId = request.CourseId,
                    CloId = resolvedCloIds[i],
                    QuestionTypeId = resolvedQuestionTypeIds[i],
                    RubricId = rubric.Id,
                    Rubric = rubric,
                    Title = canonicalTitles[i],
                    Content = canonicalContents[i],
                    SampleAnswer = item.ModelAnswer.Trim(),
                    KeyPoints = keyPointsJson,
                    Difficulty = canonicalDifficulties[i],
                    BloomLevel = canonicalQuestionBlooms[i],
                    HasFollowUp = item.HasFollowUp,
                    FollowUpPrompt = item.FollowUpPrompt,
                    ImageUrl = imageUrl,
                    ImageDescription = imageDescription,
                    AudioObjectKey = canonicalAudioKeys[i],
                    AuthoringConfigJson = canonicalAuthoringConfigs[i],
                    Items = builtPracticeItemsByIndex[i] ?? [],
                    Source = normalizedSource,
                    ApprovalStatus = ApprovalStatus.Approved,
                    ApprovedBy = request.ApproverUserId,
                    ApprovedAt = now,
                    SubmittedBy = request.ApproverUserId,
                    IsActive = true,
                    CreatedAt = now
                };
                _context.PracticeQuestions.Add(practiceQuestion);
                if (!shouldSaveToExam)
                {
                    savedQuestionIds.Add(practiceQuestion.Id);
                }
            }

            primaryQuestionId = savedQuestionIds.FirstOrDefault(questionId);

            approvedResults.Add(new ApprovedQuestionResultDto(
                primaryQuestionId,
                rubric.Id,
                canonicalTitles[i],
                normalizedScope,
                normalizedSource,
                ApprovalStatus.Approved,
                request.ApproverUserId,
                now
            ));
        }

        await _context.SaveChangesAsync(cancellationToken);

        return Result<BatchApproveQuestionsResponseDto>.Success(new BatchApproveQuestionsResponseDto(
            request.CourseId,
            approvedResults.Count,
            approvedResults
        ));
    }
}
