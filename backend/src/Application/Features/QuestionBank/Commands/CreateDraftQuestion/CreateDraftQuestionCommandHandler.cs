using System;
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
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.CreateDraftQuestion;

public sealed class CreateDraftQuestionCommandHandler : IRequestHandler<CreateDraftQuestionCommand, Result<Guid>>
{
    private readonly IApplicationDbContext _context;

    public CreateDraftQuestionCommandHandler(IApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<Result<Guid>> Handle(CreateDraftQuestionCommand request, CancellationToken cancellationToken)
    {
        var course = await _context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId, cancellationToken);
        if (course == null)
            return Result<Guid>.Failure("Môn học không tồn tại.");
        if (!course.IsActive)
            return Result<Guid>.Failure("Môn học đã ngừng hoạt động hoặc chưa kích hoạt.");

        var normalizedScope = (request.UsageScope ?? "exam").Trim().ToLowerInvariant();
        if (normalizedScope is not ("practice" or "exam" or "official_exam"))
        {
            return Result<Guid>.Failure("Phạm vi sử dụng câu hỏi không hợp lệ. Chỉ chấp nhận 'practice' (Luyện tập & Thi thử) hoặc 'exam' (Thi thật) tách biệt.");
        }

        var actorUserId = request.ActorUserId.HasValue && request.ActorUserId.Value != Guid.Empty
            ? request.ActorUserId.Value
            : request.LecturerId;

        var actor = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, cancellationToken);
        if (actor == null || !actor.IsActive || (actor.Role != UserRole.Lecturer && actor.Role != UserRole.DepartmentHead))
            return Result<Guid>.Failure("Người dùng không có quyền biên soạn câu hỏi.");

        if (actor.Role == UserRole.DepartmentHead && normalizedScope != "practice")
        {
            return Result<Guid>.Failure("FORBIDDEN: Câu hỏi thi thật do giảng viên soạn; Trưởng bộ môn chỉ tạo Khung đề và duyệt câu hỏi.");
        }

        if (actor.Role == UserRole.Lecturer)
        {
            if (request.LecturerId != actor.Id)
            {
                return Result<Guid>.Failure("FORBIDDEN: Giảng viên không được phép biên soạn câu hỏi mạo danh người dùng khác.");
            }

            if (!await IsLecturerAssignedToCourseAsync(request.CourseId, actor.Id, cancellationToken))
            {
                return Result<Guid>.Failure("FORBIDDEN: Giảng viên chưa được phân công phụ trách môn học này nên không có quyền biên soạn câu hỏi.");
            }
        }
        else if (actor.Role == UserRole.DepartmentHead)
        {
            if (!AcademicCourseOwnership.IsOwnedBy(course, actor.Id))
            {
                return Result<Guid>.Failure("FORBIDDEN: Trưởng bộ môn không phụ trách môn học này nên không có quyền biên soạn câu hỏi.");
            }

            if (request.LecturerId != actor.Id)
            {
                var targetAuthor = await _context.Users
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.Id == request.LecturerId && u.IsActive && u.Role == UserRole.Lecturer, cancellationToken);
                if (targetAuthor == null || !await IsLecturerAssignedToCourseAsync(request.CourseId, targetAuthor.Id, cancellationToken))
                {
                    return Result<Guid>.Failure("FORBIDDEN: Giảng viên được chỉ định không hoạt động hoặc chưa được phân công phụ trách môn học này.");
                }
            }
        }

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(
            course.AcademicProgram?.Code,
            course.Code);

        Guid? resolvedCloId = null;
        if (request.CloId == Guid.Empty)
        {
            return Result<Guid>.Failure("VALIDATION: CloId không được là Guid.Empty.");
        }

        if (!request.CloId.HasValue)
        {
            if (!isEnglishCourse && (normalizedScope != "practice" || !request.QuestionTypeId.HasValue || request.QuestionTypeId.Value == Guid.Empty))
            {
                return Result<Guid>.Failure("VALIDATION: Câu hỏi bắt buộc phải gắn với một CLO đang hoạt động của môn học.");
            }
        }
        else
        {
            if (!await _context.CourseClos.AsNoTracking()
                .AnyAsync(c => c.Id == request.CloId.Value && c.CourseId == request.CourseId && c.IsActive, cancellationToken))
            {
                return Result<Guid>.Failure("VALIDATION: CLO không tồn tại, không hoạt động hoặc không thuộc môn học của câu hỏi.");
            }

            resolvedCloId = request.CloId.Value;
        }

        if (request.StructureId == Guid.Empty)
            return Result<Guid>.Failure("VALIDATION: StructureId không được là Guid.Empty.");

        if (request.StructureId.HasValue)
        {
            var isExamScope = normalizedScope != "practice";
            var hasValidStructure = await _context.ExamStructures.AsNoTracking()
                .AnyAsync(s =>
                    s.Id == request.StructureId.Value
                    && s.CourseId == request.CourseId
                    && s.IsActive
                    && (!isExamScope || s.StructureKind == ExamStructureKind.Official),
                    cancellationToken);
            if (!hasValidStructure)
            {
                return Result<Guid>.Failure(isExamScope
                    ? "VALIDATION: Cấu trúc đề (ExamStructure) gắn cho câu hỏi thi thật phải là Khung đề thi thật (OFFICIAL) đang hoạt động và thuộc môn học của câu hỏi."
                    : "VALIDATION: Cấu trúc đề (ExamStructure) không tồn tại, không hoạt động hoặc không thuộc môn học của câu hỏi.");
            }
        }

        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Trim().Length > 300)
        {
            return Result<Guid>.Failure("VALIDATION: Tiêu đề không được để trống và <= 300 ký tự.");
        }
        var trimmedTitle = request.Title.Trim();

        if (string.IsNullOrWhiteSpace(request.Content))
        {
            return Result<Guid>.Failure("VALIDATION: Nội dung câu hỏi không được để trống.");
        }
        var trimmedContent = request.Content.Trim();

        var canonicalDifficulty = string.IsNullOrWhiteSpace(request.Difficulty)
            ? (isEnglishCourse ? QuestionDifficulty.Medium : string.Empty)
            : request.Difficulty.Trim().ToLowerInvariant();
        if (canonicalDifficulty is not (QuestionDifficulty.Easy or QuestionDifficulty.Medium or QuestionDifficulty.Hard))
        {
            return Result<Guid>.Failure("VALIDATION: Độ khó phải là 'easy', 'medium', hoặc 'hard'.");
        }

        var rawQuestionBloom = string.IsNullOrWhiteSpace(request.BloomLevel)
            ? (isEnglishCourse ? BloomLevel.Understand : string.Empty)
            : request.BloomLevel.Trim();
        var canonicalBloom = BloomLevel.All.FirstOrDefault(b =>
            string.Equals(b, rawQuestionBloom, StringComparison.OrdinalIgnoreCase));
        if (canonicalBloom is null)
        {
            return Result<Guid>.Failure("VALIDATION: Bậc Bloom không hợp lệ.");
        }

        var normalizedSource = string.IsNullOrWhiteSpace(request.Source)
            ? QuestionSource.Manual
            : request.Source.Trim();
        if (normalizedSource.Length > 50)
        {
            return Result<Guid>.Failure("VALIDATION: Nguồn câu hỏi (Source) không được vượt quá 50 ký tự.");
        }

        if (!string.IsNullOrWhiteSpace(request.ImageUrl) &&
            !string.Equals(normalizedSource, QuestionSource.Manual, StringComparison.OrdinalIgnoreCase))
        {
            return Result<Guid>.Failure("Chỉ câu hỏi do giảng viên tạo thủ công (manual) mới được phép đính kèm hình ảnh.");
        }

        if (!string.IsNullOrWhiteSpace(request.ImageUrl))
        {
            var trimmedUrl = request.ImageUrl.Trim();
            if (trimmedUrl.Length > 1000 || !QuestionImageUrlValidator.IsSafeImageUrl(trimmedUrl))
            {
                return Result<Guid>.Failure($"VALIDATION: {QuestionImageUrlValidator.InvalidImageUrlError}");
            }
        }

        var effectiveSampleAnswer = request.SampleAnswer;
        var isExamDraft = normalizedScope != "practice";
        var isClozeDraft = false;
        if (isExamDraft && request.QuestionTypeId.HasValue && request.QuestionTypeId.Value != Guid.Empty)
        {
            isClozeDraft = await _context.CourseQuestionTypes.AsNoTracking()
                .AnyAsync(qt => qt.Id == request.QuestionTypeId.Value
                    && qt.CourseId == request.CourseId
                    && qt.IsActive
                    && qt.ArchetypeCode == QuestionArchetype.OralClozeReadAloud, cancellationToken);
            if (isClozeDraft && request.Items is { Count: > 0 })
            {
                effectiveSampleAnswer = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(
                    request.SampleAnswer,
                    request.Items.Select(sub => !string.IsNullOrWhiteSpace(sub.ExpectedAnswer) ? sub.ExpectedAnswer : sub.PromptText));
            }
        }

        // Kiểm tra SampleAnswer >= 50 nếu có
        if (!string.IsNullOrEmpty(effectiveSampleAnswer) && effectiveSampleAnswer.Trim().Length < 50)
            return Result<Guid>.Failure("Câu trả lời mẫu (Model Answer) khi cung cấp bắt buộc phải từ 50 ký tự trở lên.");

        Rubric rubric;

        if (request.RubricId.HasValue && request.RubricId.Value != Guid.Empty && request.Rubric == null)
        {
            var existingRubric = await _context.Rubrics
                .Include(r => r.Criteria)
                .FirstOrDefaultAsync(r => r.Id == request.RubricId.Value && r.CourseId == request.CourseId && r.IsActive && !_context.ExamQuestions.Any(q => q.IsPaperCopy && q.RubricId == r.Id), cancellationToken);

            if (existingRubric == null)
                return Result<Guid>.Failure("Barem Rubric không tồn tại hoặc không thuộc môn học này.");

            if (existingRubric.Criteria == null || existingRubric.Criteria.Count < 2)
                return Result<Guid>.Failure("Barem Rubric phải có tối thiểu 2 tiêu chí đánh giá con.");

            if (existingRubric.Criteria.Any(c => c is null || string.IsNullOrWhiteSpace(c.CriterionName) || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength))
                return Result<Guid>.Failure("Tên từng tiêu chí con trong Barem Rubric không được để trống và tối đa 200 ký tự.");

            if (existingRubric.Criteria.Any(c => c.MaxScore <= 0))
                return Result<Guid>.Failure("Điểm tối đa của từng tiêu chí con trong Barem Rubric bắt buộc phải lớn hơn 0.");

            if (existingRubric.Criteria.Sum(c => c.MaxScore) != 10.00m)
                return Result<Guid>.Failure("Tổng điểm các tiêu chí con trong Barem Rubric bắt buộc phải bằng chính xác 10.00 điểm.");

            if (existingRubric.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore)))
                return Result<Guid>.Failure("Điểm tối đa của từng tiêu chí con trong Barem Rubric chỉ chấp nhận tối đa 2 chữ số thập phân (numeric(4,2)).");

            if (QuestionPresentationValidator.CheckBands(existingRubric) is { } bandError)
                return Result<Guid>.Failure($"VALIDATION: {bandError}");
            rubric = existingRubric;
        }
        else if (isClozeDraft && request.Rubric == null)
        {
            var now = DateTime.UtcNow;
            var autoClozeName = $"Cloze Pronunciation - {trimmedTitle}";
            rubric = new Rubric
            {
                Id = Guid.NewGuid(),
                CourseId = request.CourseId,
                Name = autoClozeName.Length > RubricNormalization.MaxNameLength
                    ? autoClozeName[..RubricNormalization.MaxNameLength]
                    : autoClozeName,
                Description = "Rubric mặc định cho Part 1 đọc từ điền khuyết (chấm theo từng từ mục tiêu).",
                TotalMaxScore = 10.00m,
                IsActive = true,
                CreatedAt = now
            };
            rubric.Criteria.Add(new RubricCriterion
            {
                Id = Guid.NewGuid(),
                RubricId = rubric.Id,
                CriterionName = "Target Word Accuracy",
                Description = "Đọc đúng từ mục tiêu theo chỗ trống.",
                MaxScore = 6.00m,
                Weight = 0.60m,
                OrderIndex = 1,
                CreatedAt = now
            });
            rubric.Criteria.Add(new RubricCriterion
            {
                Id = Guid.NewGuid(),
                RubricId = rubric.Id,
                CriterionName = "Pronunciation & Final Endings",
                Description = "Phát âm rõ ràng và đầy đủ âm cuối (-s/-es/-ed).",
                MaxScore = 4.00m,
                Weight = 0.40m,
                OrderIndex = 2,
                CreatedAt = now
            });
        }
        else
        {
            // Kiểm tra Barem 10.00
            if (request.Rubric?.Criteria == null || request.Rubric.Criteria.Count < 2)
                return Result<Guid>.Failure("Barem Rubric phải có tối thiểu 2 tiêu chí đánh giá con.");

            if (string.IsNullOrWhiteSpace(request.Rubric.Name) || request.Rubric.Name.Trim().Length > RubricNormalization.MaxNameLength)
                return Result<Guid>.Failure("Tên Barem Rubric không được để trống và tối đa 200 ký tự.");

            if (request.Rubric.Criteria.Any(c => c is null || string.IsNullOrWhiteSpace(c.CriterionName) || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength))
                return Result<Guid>.Failure("Tên từng tiêu chí con trong Barem Rubric không được để trống và tối đa 200 ký tự.");

            if (request.Rubric.Criteria.Any(c => c.MaxScore <= 0))
                return Result<Guid>.Failure("Điểm tối đa của từng tiêu chí con trong Barem Rubric bắt buộc phải lớn hơn 0.");

            if (request.Rubric.Criteria.Sum(c => c.MaxScore) != 10.00m)
                return Result<Guid>.Failure("Tổng điểm các tiêu chí con trong Barem Rubric bắt buộc phải bằng chính xác 10.00 điểm.");

            if (request.Rubric.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore)))
                return Result<Guid>.Failure("Điểm tối đa của từng tiêu chí con trong Barem Rubric chỉ chấp nhận tối đa 2 chữ số thập phân (numeric(4,2)).");

            var canonicalCriterionBlooms = new string?[request.Rubric.Criteria.Count];
            for (var i = 0; i < request.Rubric.Criteria.Count; i++)
            {
                var rawBloom = request.Rubric.Criteria[i].BloomLevel;
                if (string.IsNullOrWhiteSpace(rawBloom))
                {
                    canonicalCriterionBlooms[i] = null;
                    continue;
                }

                var trimmedBloom = rawBloom.Trim();
                var matchedBloom = BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, trimmedBloom, StringComparison.OrdinalIgnoreCase));
                if (matchedBloom is null || trimmedBloom.Length > 20)
                {
                    return Result<Guid>.Failure(
                        $"VALIDATION: Mức độ nhận thức Bloom '{trimmedBloom}' của tiêu chí không hợp lệ. Chỉ chấp nhận: {string.Join(", ", BloomLevel.All)}.");
                }

                canonicalCriterionBlooms[i] = matchedBloom;
            }

            // 1. Tạo Rubric mới
            rubric = new Rubric
            {
                CourseId = request.CourseId,
                Name = request.Rubric.Name.Trim(),
                Description = request.Rubric.Description,
                TotalMaxScore = 10.00m,
                IsActive = true,
                CreatedAt = DateTime.UtcNow
            };

            for (var idx = 0; idx < request.Rubric.Criteria.Count; idx++)
            {
                var c = request.Rubric.Criteria[idx];
                var normalizedWeight = RubricNormalization.NormalizeWeight(c.Weight, c.MaxScore);
                var (normalizedBandsJson, bandErr) = RubricBandDescriptorHelper.NormalizeRawJson(c.BandDescriptorsJson);
                if (bandErr is not null)
                {
                    return Result<Guid>.Failure($"VALIDATION: {bandErr}");
                }

                rubric.Criteria.Add(new RubricCriterion
                {
                    CriterionName = c.CriterionName.Trim(),
                    Description = c.Description,
                    MaxScore = c.MaxScore,
                    Weight = normalizedWeight,
                    BloomLevel = canonicalCriterionBlooms[idx],
                    OrderIndex = idx + 1,
                    BandDescriptorsJson = normalizedBandsJson,
                    CreatedAt = DateTime.UtcNow
                });
            }

        }

        // 2. Tạo Question tách biệt độc lập hoàn toàn giữa 2 kho: practice_questions và exam_questions (R8)
        // Bất biến MF-03: Mọi câu hỏi do Giảng viên tạo đều phải ở trạng thái DRAFT chờ Trưởng Bộ môn duyệt;
        // PracticeQuestion chỉ được kích hoạt sau khi ReviewQuestionDecision phê duyệt.
        var keyPointsJson = JsonSerializer.Serialize(request.KeyPoints ?? new());
        var imageUrl = string.IsNullOrWhiteSpace(request.ImageUrl) ? null : request.ImageUrl.Trim();
        var imageDescription = string.IsNullOrWhiteSpace(request.ImageDescription) ? null : request.ImageDescription.Trim();

        // A draft is always reviewed in a separate action; request.ApprovedBy is untrusted input.
        var approvalStatus = ApprovalStatus.Draft;
        Guid? approvedBy = null;
        DateTime? approvedAt = null;

        bool createPractice = normalizedScope == "practice";
        bool createExam = !createPractice;

        Guid? resolvedQuestionTypeId = null;
        CourseQuestionType? resolvedPracticeQuestionType = null;
        if (createExam)
        {
            if (!request.QuestionTypeId.HasValue || request.QuestionTypeId.Value == Guid.Empty)
            {
                return Result<Guid>.Failure(
                    "VALIDATION: QUESTION_TYPE_REQUIRED: Câu hỏi thuộc kho thi thật bắt buộc phải chọn Loại câu hỏi của môn học.");
            }

            var validType = await _context.CourseQuestionTypes
                .AsNoTracking()
                .AnyAsync(qt => qt.Id == request.QuestionTypeId.Value && qt.CourseId == request.CourseId && qt.IsActive, cancellationToken);
            if (!validType)
            {
                return Result<Guid>.Failure(
                    "VALIDATION: Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
            }

            resolvedQuestionTypeId = request.QuestionTypeId.Value;
        }
        else
        {
            var (practiceType, practiceTypeErr) = await PracticeQuestionAuthoringHelper.ValidateAndResolvePracticeTypeAsync(
                _context,
                request.CourseId,
                isEnglishCourse,
                request.QuestionTypeId,
                resolvedCloId,
                cancellationToken);
            if (practiceTypeErr is not null)
            {
                return Result<Guid>.Failure(practiceTypeErr);
            }

            resolvedPracticeQuestionType = practiceType;
            resolvedQuestionTypeId = practiceType?.Id;
        }

        var questionId = Guid.NewGuid();

        string? normalizedAudioObjectKey = null;
        string? normalizedAuthoringConfigJson = null;
        List<ExamQuestionItem> builtItems = [];
        List<PracticeQuestionItem> builtPracticeItems = [];
        if (createExam)
        {
            var (audioKey, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(request.AudioObjectKey, request.CourseId);
            if (audioErrCode is not null)
            {
                return Result<Guid>.Failure($"VALIDATION: {audioErrCode}: {audioErrMsg}");
            }

            var (configJson, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(request.AuthoringConfigJson);
            if (configErrCode is not null)
            {
                return Result<Guid>.Failure($"VALIDATION: {configErrCode}: {configErrMsg}");
            }

            var (items, itemsErrCode, itemsErrMsg) = QuestionAuthoringV4Validator.ValidateAndBuildItems(questionId, request.CourseId, request.Items);
            if (itemsErrCode is not null)
            {
                return Result<Guid>.Failure($"VALIDATION: {itemsErrCode}: {itemsErrMsg}");
            }

            normalizedAudioObjectKey = audioKey;
            normalizedAuthoringConfigJson = configJson;
            builtItems = items;
        }
        else
        {
            var (practiceAudioKey, practiceConfigJson, practiceAudioErr) = PracticeQuestionAuthoringHelper.ValidateAudioAndConfig(
                resolvedPracticeQuestionType,
                request.CourseId,
                request.AudioObjectKey,
                request.AuthoringConfigJson);
            if (practiceAudioErr is not null)
            {
                return Result<Guid>.Failure(practiceAudioErr);
            }

            var (practiceItems, practiceSampleAnswer, practiceItemsErr) = PracticeQuestionAuthoringHelper.ValidateAndBuildPracticeItems(
                questionId,
                resolvedPracticeQuestionType,
                effectiveSampleAnswer,
                request.HasFollowUp,
                request.Items,
                requireCompleteSampleAnswer: false);
            if (practiceItemsErr is not null)
            {
                return Result<Guid>.Failure(practiceItemsErr);
            }

            normalizedAudioObjectKey = practiceAudioKey;
            normalizedAuthoringConfigJson = practiceConfigJson;
            builtPracticeItems = practiceItems;
            effectiveSampleAnswer = practiceSampleAnswer;
        }

        if (createExam)
        {
            var eq = new ExamQuestion
            {
                Id = questionId,
                CourseId = request.CourseId,
                CloId = resolvedCloId,
                QuestionTypeId = resolvedQuestionTypeId!.Value,
                StructureId = request.StructureId,
                RubricId = rubric.Id,
                Rubric = rubric,
                Title = trimmedTitle,
                Content = trimmedContent,
                SampleAnswer = effectiveSampleAnswer,
                KeyPoints = keyPointsJson,
                Difficulty = canonicalDifficulty,
                BloomLevel = canonicalBloom,
                Source = normalizedSource,
                ApprovalStatus = approvalStatus,
                ApprovedBy = approvedBy,
                ApprovedAt = approvedAt,
                SubmittedBy = request.LecturerId,
                ImageUrl = imageUrl,
                ImageDescription = imageDescription,
                AudioObjectKey = normalizedAudioObjectKey,
                AuthoringConfigJson = normalizedAuthoringConfigJson,
                Items = builtItems,
                BankCurationStatus = request.IsPaperPrivate
                    ? BankCurationStatus.PendingCuration
                    : BankCurationStatus.BankReady,
                IsActive = false,
                CreatedAt = DateTime.UtcNow
            };
            var errors = await QuestionPresentationValidator.CheckAsync(_context, [eq], false, cancellationToken);
            if (errors.TryGetValue(eq.Id, out var error)) return Result<Guid>.Failure($"VALIDATION: {error}");
            _context.ExamQuestions.Add(eq);
        }

        if (createPractice)
        {
            var pq = new PracticeQuestion
            {
                Id = questionId,
                CourseId = request.CourseId,
                CloId = resolvedCloId,
                QuestionTypeId = resolvedQuestionTypeId,
                RubricId = rubric.Id,
                Rubric = rubric,
                Title = trimmedTitle,
                Content = trimmedContent,
                SampleAnswer = effectiveSampleAnswer,
                KeyPoints = keyPointsJson,
                Difficulty = canonicalDifficulty,
                BloomLevel = canonicalBloom,
                HasFollowUp = request.HasFollowUp,
                FollowUpPrompt = request.FollowUpPrompt,
                ImageUrl = imageUrl,
                ImageDescription = imageDescription,
                AudioObjectKey = normalizedAudioObjectKey,
                AuthoringConfigJson = normalizedAuthoringConfigJson,
                Items = builtPracticeItems,
                Source = normalizedSource,
                ApprovalStatus = approvalStatus,
                ApprovedBy = approvedBy,
                ApprovedAt = approvedAt,
                SubmittedBy = request.LecturerId,
                IsActive = false,
                CreatedAt = DateTime.UtcNow
            };
            _context.PracticeQuestions.Add(pq);
        }

        await _context.SaveChangesAsync(cancellationToken);
        return Result<Guid>.Success(questionId);
    }

    private async Task<bool> IsLecturerAssignedToCourseAsync(Guid courseId, Guid lecturerUserId, CancellationToken cancellationToken)
    {
        return await _context.CourseLecturers
            .AsNoTracking()
            .AnyAsync(cl => cl.CourseId == courseId &&
                            cl.LecturerUserId == lecturerUserId &&
                            cl.IsActive &&
                            (cl.CourseOffering == null || cl.CourseOffering.IsEnabled), cancellationToken)
            || await _context.Classes
                .AsNoTracking()
                .AnyAsync(c => c.CourseId == courseId &&
                               c.LecturerId == lecturerUserId &&
                               c.IsActive &&
                               (c.CourseOffering == null || c.CourseOffering.IsEnabled), cancellationToken);
    }
}
