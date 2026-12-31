using System.Text.Json;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.MutateQuestion;

public enum QuestionMutationKind { Update, SetActive, SoftDelete }

public sealed record UpdateQuestionDraftDto(
    string Title, string Content, string SampleAnswer, List<string> KeyPoints,
    string Difficulty, string BloomLevel, RubricDraftDto? Rubric, Guid? CloId,
    string? ImageUrl = null, string? ImageDescription = null,
    Guid? StructureId = null, bool? HasFollowUp = null,
    string? FollowUpPrompt = null, Guid? RubricId = null,
    bool ClearImage = false,
    Guid? QuestionTypeId = null,
    string? AudioObjectKey = null,
    string? AuthoringConfigJson = null,
    List<ExamQuestionItemInput>? Items = null,
    bool ClearAudio = false,
    bool ClearAuthoringConfig = false);

public sealed record MutateQuestionCommand(
    Guid QuestionId, Guid ActorId, string ActorRole, QuestionMutationKind Kind,
    UpdateQuestionDraftDto? Draft = null, bool? Active = null) : IRequest<Result<Guid>>;

public sealed class MutateQuestionCommandHandler : IRequestHandler<MutateQuestionCommand, Result<Guid>>
{
    private readonly IApplicationDbContext _context;

    public MutateQuestionCommandHandler(IApplicationDbContext context) => _context = context;

    public async Task<Result<Guid>> Handle(MutateQuestionCommand request, CancellationToken cancellationToken)
    {
        if (request.QuestionId == Guid.Empty || request.ActorId == Guid.Empty)
            return Result<Guid>.Failure("FORBIDDEN: Thiếu định danh hợp lệ.");

        if (request.Kind != QuestionMutationKind.Update)
        {
            return await HandleCoreAsync(request, cancellationToken);
        }

        // Bọc cập nhật câu hỏi (đặc biệt thay thế danh sách ExamQuestionItems theo 2 pha SaveChanges)
        // trong transaction nguyên tử trên CSDL quan hệ (PG16) để rollback sạch nếu pha 2 thất bại.
        var courseId = await _context.ExamQuestions.AsNoTracking()
            .Where(q => q.Id == request.QuestionId && !q.IsDeleted && !q.IsPaperCopy)
            .Select(q => (Guid?)q.CourseId)
            .FirstOrDefaultAsync(cancellationToken)
            ?? await _context.PracticeQuestions.AsNoTracking()
                .Where(q => q.Id == request.QuestionId && !q.IsDeleted)
                .Select(q => (Guid?)q.CourseId)
                .FirstOrDefaultAsync(cancellationToken);

        if (!courseId.HasValue)
        {
            return await HandleCoreAsync(request, cancellationToken);
        }

        return await _context.ExecuteCourseBlueprintLockAsync(
            courseId.Value,
            ct => HandleCoreAsync(request, ct),
            cancellationToken);
    }

    private async Task<Result<Guid>> HandleCoreAsync(MutateQuestionCommand request, CancellationToken cancellationToken)
    {
        if (request.QuestionId == Guid.Empty || request.ActorId == Guid.Empty)
            return Result<Guid>.Failure("FORBIDDEN: Thiếu định danh hợp lệ.");

        var actor = await _context.Users.AsNoTracking().FirstOrDefaultAsync(
            u => u.Id == request.ActorId && u.IsActive, cancellationToken);
        if (actor is null || actor.Role != request.ActorRole ||
            actor.Role is not (UserRole.Lecturer or UserRole.DepartmentHead))
            return Result<Guid>.Failure("FORBIDDEN: Không có quyền sửa câu hỏi.");

        var exam = await _context.ExamQuestions
            .Include(q => q.Items)
            .FirstOrDefaultAsync(
                q => q.Id == request.QuestionId && !q.IsDeleted && !q.IsPaperCopy, cancellationToken);
        var practice = exam is null
            ? await _context.PracticeQuestions
                .Include(q => q.Items)
                .FirstOrDefaultAsync(
                    q => q.Id == request.QuestionId && !q.IsDeleted, cancellationToken)
            : null;
        if (exam is null && practice is null)
            return Result<Guid>.Failure("NOT_FOUND: Không tìm thấy câu hỏi.");

        var courseId = exam is not null ? exam.CourseId : practice!.CourseId;
        var ownerId = exam is not null ? exam.SubmittedBy : practice!.SubmittedBy;
        var status = exam is not null ? exam.ApprovalStatus : practice!.ApprovalStatus;
        var canAccess = await QuestionCourseAccess.AllowedCourseIds(_context, actor.Role, actor.Id)
            .ContainsAsync(courseId, cancellationToken);
        if (!canAccess && actor.Role == UserRole.Lecturer)
            canAccess = await _context.Classes.AnyAsync(c => c.CourseId == courseId &&
                c.LecturerId == actor.Id && c.IsActive, cancellationToken);
        if (!canAccess || (actor.Role == UserRole.Lecturer && ownerId != actor.Id))
            return Result<Guid>.Failure("FORBIDDEN: Câu hỏi không thuộc quyền quản lý của người dùng.");

        if (actor.Role == UserRole.DepartmentHead
            && exam is not null
            && exam.SubmittedBy.HasValue
            && exam.SubmittedBy.Value != actor.Id
            && request.Kind is QuestionMutationKind.Update or QuestionMutationKind.SoftDelete)
            return Result<Guid>.Failure("FORBIDDEN: Trưởng bộ môn không được chỉnh sửa hoặc thu hồi bản nháp câu hỏi thi thật do giảng viên soạn.");

        switch (request.Kind)
        {
            case QuestionMutationKind.Update:
                if (status is not (ApprovalStatus.Draft or ApprovalStatus.NeedsRevision))
                    return Result<Guid>.Failure("CONFLICT: Chỉ sửa câu hỏi nháp hoặc cần chỉnh sửa.");
                if (await HasQuestionUsageAsync(request.QuestionId, exam is not null, cancellationToken))
                    return Result<Guid>.Failure("CONFLICT: Câu hỏi đã được sử dụng nên không thể sửa.");
                var questionSource = exam is not null ? exam.Source : practice!.Source;
                var validation = await ValidateDraftAsync(
                    request.Draft,
                    courseId,
                    questionSource,
                    exam is not null,
                    exam?.QuestionTypeId ?? practice?.QuestionTypeId,
                    exam?.Items,
                    practice?.Items,
                    practice?.HasFollowUp ?? false,
                    exam?.RubricId,
                    practice?.AudioObjectKey,
                    practice?.AuthoringConfigJson,
                    cancellationToken);
                if (validation.Error is not null)
                {
                    var err = validation.Error;
                    if (err.StartsWith("VALIDATION:", StringComparison.OrdinalIgnoreCase)
                        || err.StartsWith("UNPROCESSABLE:", StringComparison.OrdinalIgnoreCase)
                        || err.StartsWith("CONFLICT:", StringComparison.OrdinalIgnoreCase)
                        || err.StartsWith("FORBIDDEN:", StringComparison.OrdinalIgnoreCase)
                        || err.StartsWith("NOT_FOUND:", StringComparison.OrdinalIgnoreCase))
                    {
                        return Result<Guid>.Failure(err);
                    }
                    return Result<Guid>.Failure($"VALIDATION: {err}");
                }
                var draft = request.Draft!;
                if (exam is not null)
                {
                    var candidate = new ExamQuestion
                    {
                        Id = exam.Id, CourseId = courseId, Content = draft.Content.Trim(),
                        Difficulty = validation.Difficulty, BloomLevel = validation.BloomLevel, CloId = validation.CloId,
                        QuestionTypeId = draft.QuestionTypeId ?? exam.QuestionTypeId,
                        StructureId = draft.StructureId == Guid.Empty ? null : draft.StructureId ?? exam.StructureId,
                        AuthoringConfigJson = draft.ClearAuthoringConfig ? null : draft.AuthoringConfigJson ?? exam.AuthoringConfigJson,
                        Items = draft.Items is null ? exam.Items :
                            QuestionAuthoringV4Validator.ValidateAndBuildItems(exam.Id, courseId, draft.Items).Items
                    };
                    var errors = await QuestionPresentationValidator.CheckAsync(_context, [candidate], false, cancellationToken);
                    if (errors.TryGetValue(exam.Id, out var error)) return Result<Guid>.Failure($"VALIDATION: {error}");
                }
                Rubric rubric;
                if (validation.ExistingRubric is not null)
                {
                    if (QuestionPresentationValidator.CheckBands(validation.ExistingRubric) is { } bandError)
                        return Result<Guid>.Failure($"VALIDATION: {bandError}");
                    rubric = validation.ExistingRubric;
                }
                else if (validation.AutoSynthesizedRubric is not null)
                {
                    rubric = validation.AutoSynthesizedRubric;
                    _context.Rubrics.Add(rubric);
                }
                else
                {
                    rubric = BuildRubric(draft.Rubric!, courseId);
                    _context.Rubrics.Add(rubric);
                }

                if (exam is not null)
                {
                    exam.Title = draft.Title.Trim();
                    exam.Content = draft.Content.Trim();
                    exam.SampleAnswer = validation.SampleAnswer;
                    exam.KeyPoints = JsonSerializer.Serialize(draft.KeyPoints);
                    exam.Difficulty = validation.Difficulty;
                    exam.BloomLevel = validation.BloomLevel;
                    exam.CloId = validation.CloId;
                    if (draft.QuestionTypeId.HasValue && draft.QuestionTypeId.Value != Guid.Empty)
                    {
                        exam.QuestionTypeId = draft.QuestionTypeId.Value;
                    }
                    if (draft.StructureId.HasValue)
                    {
                        exam.StructureId = draft.StructureId.Value == Guid.Empty ? null : draft.StructureId.Value;
                    }
                    ApplyImageUpdates(
                        draft,
                        v => exam.ImageUrl = v,
                        v => exam.ImageDescription = v);
                    if (draft.ClearAudio)
                    {
                        exam.AudioObjectKey = null;
                    }
                    else if (draft.AudioObjectKey is not null)
                    {
                        exam.AudioObjectKey = string.IsNullOrWhiteSpace(draft.AudioObjectKey)
                            ? null
                            : draft.AudioObjectKey.Trim();
                    }
                    if (draft.ClearAuthoringConfig)
                    {
                        exam.AuthoringConfigJson = null;
                    }
                    else if (draft.AuthoringConfigJson is not null)
                    {
                        exam.AuthoringConfigJson = string.IsNullOrWhiteSpace(draft.AuthoringConfigJson)
                            ? null
                            : draft.AuthoringConfigJson.Trim();
                    }
                    if (draft.Items is not null)
                    {
                        if (exam.Items.Count > 0)
                        {
                            var oldItems = exam.Items.ToList();
                            exam.Items.Clear();
                            _context.ExamQuestionItems.RemoveRange(oldItems);
                            await _context.SaveChangesAsync(cancellationToken);
                        }

                        var (builtItems, _, _) = QuestionAuthoringV4Validator.ValidateAndBuildItems(exam.Id, courseId, draft.Items);
                        foreach (var builtItem in builtItems)
                        {
                            exam.Items.Add(builtItem);
                            _context.ExamQuestionItems.Add(builtItem);
                        }
                    }
                    exam.RubricId = rubric.Id;
                    exam.Rubric = rubric;
                    exam.ApprovalStatus = ApprovalStatus.Draft;
                    exam.IsActive = false;
                }
                else
                {
                    if (draft.Items is not null && practice!.Items.Count > 0)
                    {
                        var existingItemIds = practice.Items.Select(i => i.Id).ToList();
                        var itemUsed = await _context.PracticeAnswers.AsNoTracking()
                                .AnyAsync(a => a.QuestionItemId.HasValue && existingItemIds.Contains(a.QuestionItemId.Value), cancellationToken)
                            || await _context.MockExamAnswers.AsNoTracking()
                                .AnyAsync(a => a.QuestionItemId.HasValue && existingItemIds.Contains(a.QuestionItemId.Value), cancellationToken)
                            || await _context.InClassExamSubmissions.AsNoTracking()
                                .AnyAsync(s => s.QuestionItemId.HasValue && existingItemIds.Contains(s.QuestionItemId.Value), cancellationToken);
                        if (itemUsed)
                        {
                            return Result<Guid>.Failure("CONFLICT: Câu hỏi con đã có dữ liệu bài làm nên không thể thay thế hoặc xóa.");
                        }

                        var oldPracticeItems = practice.Items.ToList();
                        practice.Items.Clear();
                        _context.PracticeQuestionItems.RemoveRange(oldPracticeItems);
                        await _context.SaveChangesAsync(cancellationToken);
                    }

                    practice!.Title = draft.Title.Trim();
                    practice.Content = draft.Content.Trim();
                    practice.SampleAnswer = validation.SampleAnswer;
                    practice.KeyPoints = JsonSerializer.Serialize(draft.KeyPoints);
                    practice.Difficulty = validation.Difficulty;
                    practice.BloomLevel = validation.BloomLevel;
                    practice.CloId = validation.CloId;
                    practice.QuestionTypeId = validation.ResolvedPracticeQuestionTypeId;
                    if (draft.HasFollowUp.HasValue)
                    {
                        practice.HasFollowUp = draft.HasFollowUp.Value;
                    }
                    if (draft.FollowUpPrompt is not null)
                    {
                        practice.FollowUpPrompt = string.IsNullOrWhiteSpace(draft.FollowUpPrompt)
                            ? null
                            : draft.FollowUpPrompt.Trim();
                    }
                    ApplyImageUpdates(
                        draft,
                        v => practice.ImageUrl = v,
                        v => practice.ImageDescription = v);
                    practice.AudioObjectKey = validation.NormalizedPracticeAudioKey;
                    practice.AuthoringConfigJson = validation.NormalizedPracticeConfigJson;
                    if (validation.BuiltPracticeItems is not null)
                    {
                        foreach (var builtItem in validation.BuiltPracticeItems)
                        {
                            builtItem.PracticeQuestionId = practice.Id;
                            practice.Items.Add(builtItem);
                            _context.PracticeQuestionItems.Add(builtItem);
                        }
                    }
                    practice.RubricId = rubric.Id;
                    practice.Rubric = rubric;
                    practice.ApprovalStatus = ApprovalStatus.Draft;
                    practice.IsActive = false;
                }
                break;

            case QuestionMutationKind.SetActive:
                if (actor.Role == UserRole.Lecturer)
                    return Result<Guid>.Failure("FORBIDDEN: Chỉ Trưởng bộ môn được bật/tắt câu hỏi.");
                if (status != ApprovalStatus.Approved || request.Active is null)
                    return Result<Guid>.Failure("CONFLICT: Chỉ câu hỏi đã duyệt được bật/tắt.");
                if (exam is not null)
                {
                    if (request.Active.Value &&
                        exam.BankCurationStatus is BankCurationStatus.PendingCuration or BankCurationStatus.ExcludedFromBank)
                    {
                        return Result<Guid>.Failure(
                            "CONFLICT: Câu hỏi đang chờ tổng hợp lọc kho hoặc đã bị loại khỏi ngân hàng đề nên không thể kích hoạt trực tiếp.");
                    }
                    if (request.Active.Value && await _context.ExamQuestions.AsNoTracking().AnyAsync(
                        promoted => !promoted.IsDeleted && !promoted.IsPaperCopy && promoted.OriginQuestionId == exam.Id,
                        cancellationToken))
                    {
                        return Result<Guid>.Failure(
                            "CONFLICT: Câu hỏi gốc này đã được nạp thành bản chính thức trong ngân hàng đề; hãy thao tác trực tiếp trên bản ngân hàng.");
                    }
                    exam.IsActive = request.Active.Value;
                }
                else practice!.IsActive = request.Active.Value;
                break;

            case QuestionMutationKind.SoftDelete:
                if (status is not (ApprovalStatus.Draft or ApprovalStatus.NeedsRevision or ApprovalStatus.Rejected))
                    return Result<Guid>.Failure("CONFLICT: Chỉ có thể thu hồi câu hỏi nháp, cần chỉnh sửa hoặc bị từ chối.");
                var hasUsage = await HasQuestionUsageAsync(request.QuestionId, exam is not null, cancellationToken, forDeletion: true);
                if (hasUsage)
                    return Result<Guid>.Failure("CONFLICT: Câu hỏi đã được sử dụng nên không thể thu hồi.");
                if (exam is not null) { exam.IsDeleted = true; exam.IsActive = false; }
                else { practice!.IsDeleted = true; practice.IsActive = false; }
                break;

            default:
                return Result<Guid>.Failure("VALIDATION: Thao tác không hợp lệ.");
        }

        await _context.SaveChangesAsync(cancellationToken);
        return Result<Guid>.Success(request.QuestionId);
    }

    private async Task<bool> HasQuestionUsageAsync(
        Guid questionId,
        bool isExam,
        CancellationToken cancellationToken,
        bool forDeletion = false) =>
        isExam
            ? (forDeletion
                ? await _context.ExamSetQuestions.AnyAsync(
                    esq => (esq.ExamQuestionId == questionId || esq.SourceQuestionId == questionId)
                        && esq.ExamSet.IsActive,
                    cancellationToken)
                : await _context.ExamSetQuestions.AnyAsync(
                    esq => (esq.ExamQuestionId == questionId || esq.SourceQuestionId == questionId)
                        && esq.ExamSet.IsActive
                        && esq.ExamSet.Status != ExamSetStatus.Draft
                        && esq.ExamSet.Status != ExamSetStatus.NeedsRevision
                        && esq.ExamSet.Status != ExamSetStatus.Rejected,
                    cancellationToken))
              || await _context.ExamQuestionSubmissions.AnyAsync(q => q.ExamQuestionId == questionId, cancellationToken)
            : await _context.PracticeAnswers.AnyAsync(q => q.QuestionId == questionId, cancellationToken)
              || await _context.MockExamAnswers.AnyAsync(q => q.QuestionId == questionId, cancellationToken)
              || await _context.InClassExamSubmissions.AnyAsync(s => s.QuestionId == questionId, cancellationToken);

    private static void ApplyImageUpdates(
        UpdateQuestionDraftDto draft,
        Action<string?> setImageUrl,
        Action<string?> setImageDescription)
    {
        if (draft.ClearImage)
        {
            setImageUrl(null);
            setImageDescription(null);
            return;
        }

        if (draft.ImageUrl is not null)
        {
            var trimmedUrl = draft.ImageUrl.Trim();
            if (trimmedUrl.Length == 0)
            {
                setImageUrl(null);
                setImageDescription(null);
                return;
            }

            setImageUrl(trimmedUrl);
        }

        if (draft.ImageDescription is not null)
        {
            setImageDescription(string.IsNullOrWhiteSpace(draft.ImageDescription)
                ? null
                : draft.ImageDescription.Trim());
        }
    }

    private sealed record ValidatedDraftResult(
        string? Error,
        Rubric? ExistingRubric,
        string Difficulty = "",
        string BloomLevel = "",
        Guid? CloId = null,
        string SampleAnswer = "",
        Rubric? AutoSynthesizedRubric = null,
        Guid? ResolvedPracticeQuestionTypeId = null,
        string? NormalizedPracticeAudioKey = null,
        string? NormalizedPracticeConfigJson = null,
        List<PracticeQuestionItem>? BuiltPracticeItems = null);

    private async Task<ValidatedDraftResult> ValidateDraftAsync(
        UpdateQuestionDraftDto? draft,
        Guid courseId,
        string? questionSource,
        bool isExamQuestion,
        Guid? currentQuestionTypeId,
        ICollection<ExamQuestionItem>? currentItems,
        ICollection<PracticeQuestionItem>? currentPracticeItems,
        bool currentPracticeHasFollowUp,
        Guid? currentRubricId,
        string? currentPracticeAudioKey,
        string? currentPracticeConfigJson,
        CancellationToken cancellationToken)
    {
        if (draft is null) return new("Thiếu nội dung câu hỏi.", null);
        if (string.IsNullOrWhiteSpace(draft.Title) || draft.Title.Trim().Length > 300 ||
            string.IsNullOrWhiteSpace(draft.Content)) return new("Tiêu đề hoặc nội dung câu hỏi không hợp lệ.", null);

        var resolvedSampleAnswer = draft.SampleAnswer?.Trim() ?? string.Empty;
        var isClozeType = false;
        var wasAlreadyClozeType = false;
        if (isExamQuestion)
        {
            var effectiveTypeId = draft.QuestionTypeId.HasValue && draft.QuestionTypeId.Value != Guid.Empty
                ? draft.QuestionTypeId.Value
                : currentQuestionTypeId;
            if (effectiveTypeId.HasValue && effectiveTypeId.Value != Guid.Empty)
            {
                isClozeType = await _context.CourseQuestionTypes.AsNoTracking()
                    .AnyAsync(qt => qt.Id == effectiveTypeId.Value
                        && qt.CourseId == courseId
                        && qt.IsActive
                        && qt.ArchetypeCode == QuestionArchetype.OralClozeReadAloud, cancellationToken);
                if (isClozeType)
                {
                    wasAlreadyClozeType = currentQuestionTypeId.HasValue
                        && currentQuestionTypeId.Value != Guid.Empty
                        && (currentQuestionTypeId.Value == effectiveTypeId.Value
                            || await _context.CourseQuestionTypes.AsNoTracking()
                                .AnyAsync(qt => qt.Id == currentQuestionTypeId.Value
                                    && qt.CourseId == courseId
                                    && qt.ArchetypeCode == QuestionArchetype.OralClozeReadAloud, cancellationToken));
                    var itemWords = draft.Items is not null
                        ? draft.Items.Where(sub => sub is not null).Select(sub => !string.IsNullOrWhiteSpace(sub.ExpectedAnswer) ? sub.ExpectedAnswer : sub.PromptText)
                        : currentItems?.OrderBy(i => i.OrderIndex).Select(sub => !string.IsNullOrWhiteSpace(sub.ExpectedAnswer) ? sub.ExpectedAnswer : sub.PromptText);
                    resolvedSampleAnswer = ClozeSampleAnswerHelper.EnsureValidClozeSampleAnswer(draft.SampleAnswer, itemWords)?.Trim() ?? string.Empty;
                }
            }
        }

        if (string.IsNullOrWhiteSpace(resolvedSampleAnswer))
            return new("Câu trả lời mẫu không được để trống.", null);

        var courseInfo = await _context.Courses
            .AsNoTracking()
            .Where(c => c.Id == courseId)
            .Select(c => new
            {
                c.Code,
                AcademicProgramCode = c.AcademicProgram != null ? c.AcademicProgram.Code : null
            })
            .FirstOrDefaultAsync(cancellationToken);

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(
            courseInfo?.AcademicProgramCode,
            courseInfo?.Code);

        var normalizedDifficulty = string.IsNullOrWhiteSpace(draft.Difficulty)
            ? (isEnglishCourse ? QuestionDifficulty.Medium : string.Empty)
            : draft.Difficulty.Trim().ToLowerInvariant();
        if (normalizedDifficulty is not (QuestionDifficulty.Easy or QuestionDifficulty.Medium or QuestionDifficulty.Hard))
            return new("Độ khó không hợp lệ.", null);

        var rawBloom = string.IsNullOrWhiteSpace(draft.BloomLevel)
            ? (isEnglishCourse ? BloomLevel.Understand : string.Empty)
            : draft.BloomLevel.Trim();
        var normalizedBloom = BloomLevel.All.FirstOrDefault(b =>
            string.Equals(b, rawBloom, StringComparison.OrdinalIgnoreCase));
        if (normalizedBloom is null)
            return new("Mức Bloom không hợp lệ.", null);

        if (draft.KeyPoints is null)
            return new("Danh sách ý chính (KeyPoints) không được để trống.", null);

        var normalizedSource = (questionSource ?? QuestionSource.Manual).Trim().ToLowerInvariant();
        if (!draft.ClearImage && (!string.IsNullOrWhiteSpace(draft.ImageUrl) || !string.IsNullOrWhiteSpace(draft.ImageDescription)))
        {
            if (normalizedSource != QuestionSource.Manual)
            {
                return new("Chỉ câu hỏi do giảng viên tạo thủ công (manual) mới được phép đính kèm hình ảnh hoặc mô tả hình ảnh.", null);
            }
        }

        if (!draft.ClearImage && !string.IsNullOrWhiteSpace(draft.ImageUrl))
        {
            if (!QuestionImageUrlValidator.IsSafeImageUrl(draft.ImageUrl.Trim()))
            {
                return new(QuestionImageUrlValidator.InvalidImageUrlError, null);
            }
        }

        if (draft.ImageDescription is not null && draft.ImageDescription.Trim().Length > 2000)
            return new("Mô tả hình ảnh câu hỏi không được vượt quá 2000 ký tự.", null);

        if (draft.StructureId == Guid.Empty)
        {
            return new("StructureId không được là Guid.Empty.", null);
        }

        if (isExamQuestion && draft.StructureId.HasValue &&
            !await _context.ExamStructures.AsNoTracking().AnyAsync(
                s => s.Id == draft.StructureId.Value
                    && s.CourseId == courseId
                    && s.IsActive
                    && s.StructureKind == ExamStructureKind.Official,
                cancellationToken))
        {
            return new("Cấu trúc đề (ExamStructure) gắn cho câu hỏi thi thật phải là Khung đề thi thật (OFFICIAL) đang hoạt động và thuộc môn học của câu hỏi.", null);
        }

        Guid? resolvedCloId = null;
        if (draft.CloId == Guid.Empty)
        {
            return new("CloId không được là Guid.Empty.", null);
        }

        if (!draft.CloId.HasValue)
        {
            if (!isEnglishCourse && (isExamQuestion || (!draft.QuestionTypeId.HasValue && !currentQuestionTypeId.HasValue)))
                return new("Câu hỏi bắt buộc phải gắn với một CLO đang hoạt động của môn học.", null);
        }
        else
        {
            if (!await _context.CourseClos.AsNoTracking().AnyAsync(
                    c => c.Id == draft.CloId.Value && c.CourseId == courseId && c.IsActive, cancellationToken))
                return new("CLO không hoạt động hoặc không thuộc môn học.", null);

            resolvedCloId = draft.CloId.Value;
        }

        Guid? resolvedPracticeTypeId = null;
        string? normalizedPracticeAudioKey = null;
        string? normalizedPracticeConfigJson = null;
        List<PracticeQuestionItem>? builtPracticeItems = null;

        if (!isExamQuestion)
        {
            var effectivePracticeTypeId = draft.QuestionTypeId ?? currentQuestionTypeId;
            var (practiceType, practiceTypeErr) = await PracticeQuestionAuthoringHelper.ValidateAndResolvePracticeTypeAsync(
                _context,
                courseId,
                isEnglishCourse,
                effectivePracticeTypeId,
                resolvedCloId,
                cancellationToken);
            if (practiceTypeErr is not null)
            {
                return new(practiceTypeErr, null);
            }

            resolvedPracticeTypeId = practiceType?.Id;
            var effectiveAudioKey = draft.ClearAudio
                ? null
                : draft.AudioObjectKey is not null
                    ? draft.AudioObjectKey
                    : currentPracticeAudioKey;
            var effectiveConfigJson = draft.ClearAuthoringConfig
                ? null
                : draft.AuthoringConfigJson is not null
                    ? draft.AuthoringConfigJson
                    : currentPracticeConfigJson;

            var (audioKey, configJson, audioConfigErr) = PracticeQuestionAuthoringHelper.ValidateAudioAndConfig(
                practiceType,
                courseId,
                effectiveAudioKey,
                effectiveConfigJson);
            if (audioConfigErr is not null)
            {
                return new(audioConfigErr, null);
            }

            normalizedPracticeAudioKey = audioKey;
            normalizedPracticeConfigJson = configJson;

            var effectiveHasFollowUp = draft.HasFollowUp ?? currentPracticeHasFollowUp;
            var effectiveItemInputs = draft.Items is not null
                ? draft.Items
                : (currentPracticeItems ?? [])
                    .OrderBy(i => i.OrderIndex)
                    .Select(i => new ExamQuestionItemInput(
                        i.OrderIndex,
                        i.PromptText,
                        i.ExpectedAnswer,
                        i.ScoringNotes,
                        i.InternalWeight))
                    .ToList();

            var (validatedItems, syncedSampleAnswer, itemsErr) = PracticeQuestionAuthoringHelper.ValidateAndBuildPracticeItems(
                Guid.Empty,
                practiceType,
                resolvedSampleAnswer,
                effectiveHasFollowUp,
                effectiveItemInputs,
                requireCompleteSampleAnswer: true);
            if (itemsErr is not null)
            {
                return new(itemsErr, null);
            }

            if (syncedSampleAnswer is not null)
            {
                resolvedSampleAnswer = syncedSampleAnswer.Trim();
            }

            if (draft.Items is not null)
            {
                builtPracticeItems = validatedItems;
            }
        }

        if (isExamQuestion)
        {
            if (draft.QuestionTypeId == Guid.Empty)
                return new("QUESTION_TYPE_REQUIRED: QuestionTypeId không được là Guid.Empty.", null);
            if (draft.QuestionTypeId.HasValue && !await _context.CourseQuestionTypes.AsNoTracking().AnyAsync(
                    qt => qt.Id == draft.QuestionTypeId.Value && qt.CourseId == courseId && qt.IsActive, cancellationToken))
                return new("Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học.", null);

            if (!draft.ClearAudio && !string.IsNullOrWhiteSpace(draft.AudioObjectKey))
            {
                var (_, audioErrCode, audioErrMsg) = QuestionAuthoringV4Validator.ValidateAudioObjectKey(draft.AudioObjectKey, courseId);
                if (audioErrCode is not null)
                {
                    return new($"{audioErrCode}: {audioErrMsg}", null);
                }
            }

            if (!draft.ClearAuthoringConfig && !string.IsNullOrWhiteSpace(draft.AuthoringConfigJson))
            {
                var (_, configErrCode, configErrMsg) = QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(draft.AuthoringConfigJson);
                if (configErrCode is not null)
                {
                    return new($"{configErrCode}: {configErrMsg}", null);
                }
            }

            if (draft.Items is not null)
            {
                var (_, itemsErrCode, itemsErrMsg) = QuestionAuthoringV4Validator.ValidateAndBuildItems(Guid.Empty, courseId, draft.Items);
                if (itemsErrCode is not null)
                {
                    return new($"{itemsErrCode}: {itemsErrMsg}", null);
                }
            }
        }

        var shouldReplaceStaleNonClozeRubric =
            isClozeType && !wasAlreadyClozeType && currentRubricId.HasValue && draft.RubricId == currentRubricId;
        if (!shouldReplaceStaleNonClozeRubric && draft.Rubric is null && draft.RubricId.HasValue && draft.RubricId.Value != Guid.Empty)
        {
            var existingRubric = await _context.Rubrics
                .Include(r => r.Criteria)
                .FirstOrDefaultAsync(
                    r => r.Id == draft.RubricId.Value
                        && r.CourseId == courseId
                        && r.IsActive
                        && !_context.ExamQuestions.Any(q => q.IsPaperCopy && q.RubricId == r.Id),
                    cancellationToken);

            if (existingRubric is null)
                return new("Barem Rubric không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.", null);

            if (!IsValidExistingRubric(existingRubric))
            {
                return new("Barem Rubric được chọn không đạt chuẩn 10.00 điểm (tối thiểu 2 tiêu chí dương, tối đa 2 chữ số thập phân).", null);
            }

            return new(null, existingRubric, normalizedDifficulty, normalizedBloom, resolvedCloId, resolvedSampleAnswer,
                ResolvedPracticeQuestionTypeId: resolvedPracticeTypeId,
                NormalizedPracticeAudioKey: normalizedPracticeAudioKey,
                NormalizedPracticeConfigJson: normalizedPracticeConfigJson,
                BuiltPracticeItems: builtPracticeItems);
        }

        if (isClozeType && draft.Rubric is null)
        {
            if (wasAlreadyClozeType && currentRubricId.HasValue && currentRubricId.Value != Guid.Empty)
            {
                var currentRubric = await _context.Rubrics
                    .Include(r => r.Criteria)
                    .FirstOrDefaultAsync(
                        r => r.Id == currentRubricId.Value
                            && r.CourseId == courseId
                            && r.IsActive
                            && !_context.ExamQuestions.Any(q => q.IsPaperCopy && q.RubricId == r.Id),
                        cancellationToken);

                if (currentRubric is not null && IsValidExistingRubric(currentRubric))
                {
                    return new(null, currentRubric, normalizedDifficulty, normalizedBloom, resolvedCloId, resolvedSampleAnswer,
                        ResolvedPracticeQuestionTypeId: resolvedPracticeTypeId,
                        NormalizedPracticeAudioKey: normalizedPracticeAudioKey,
                        NormalizedPracticeConfigJson: normalizedPracticeConfigJson,
                        BuiltPracticeItems: builtPracticeItems);
                }
            }

            var autoClozeRubric = BuildAutoClozeRubric(draft.Title.Trim(), courseId);
            return new(null, null, normalizedDifficulty, normalizedBloom, resolvedCloId, resolvedSampleAnswer, autoClozeRubric,
                ResolvedPracticeQuestionTypeId: resolvedPracticeTypeId,
                NormalizedPracticeAudioKey: normalizedPracticeAudioKey,
                NormalizedPracticeConfigJson: normalizedPracticeConfigJson,
                BuiltPracticeItems: builtPracticeItems);
        }

        if (draft.Rubric?.Criteria is null || draft.Rubric.Criteria.Count < 2 ||
            string.IsNullOrWhiteSpace(draft.Rubric.Name) ||
            draft.Rubric.Name.Trim().Length > RubricNormalization.MaxNameLength ||
            draft.Rubric.TotalMaxScore != 10.00m ||
            draft.Rubric.Criteria.Any(c => c is null || string.IsNullOrWhiteSpace(c.CriterionName) || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength) ||
            draft.Rubric.Criteria.Any(c => c.MaxScore <= 0) ||
            draft.Rubric.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore)) ||
            draft.Rubric.Criteria.Sum(c => c.MaxScore) != 10.00m)
            return new("Barem phải có ít nhất 2 tiêu chí dương (tên <= 200 ký tự, tối đa 2 chữ số thập phân) và tổng đúng 10.00 điểm.", null);

        foreach (var criterion in draft.Rubric.Criteria)
        {
            var (_, bandErr) = RubricBandDescriptorHelper.NormalizeRawJson(criterion.BandDescriptorsJson);
            if (bandErr is not null)
            {
                return new(bandErr, null);
            }

            if (string.IsNullOrWhiteSpace(criterion.BloomLevel))
            {
                continue;
            }

            var trimmedBloom = criterion.BloomLevel.Trim();
            if (trimmedBloom.Length > 20 ||
                !BloomLevel.All.Any(b => string.Equals(b, trimmedBloom, StringComparison.OrdinalIgnoreCase)))
            {
                return new($"Mức độ nhận thức Bloom '{trimmedBloom}' của tiêu chí không hợp lệ. Chỉ chấp nhận: {string.Join(", ", BloomLevel.All)}.", null);
            }
        }

        return new(null, null, normalizedDifficulty, normalizedBloom, resolvedCloId, resolvedSampleAnswer,
            ResolvedPracticeQuestionTypeId: resolvedPracticeTypeId,
            NormalizedPracticeAudioKey: normalizedPracticeAudioKey,
            NormalizedPracticeConfigJson: normalizedPracticeConfigJson,
            BuiltPracticeItems: builtPracticeItems);
    }

    private static Rubric BuildRubric(RubricDraftDto draft, Guid courseId)
    {
        var rubric = new Rubric
        {
            CourseId = courseId, Name = draft.Name.Trim(), Description = draft.Description,
            TotalMaxScore = 10.00m, IsActive = true, CreatedAt = DateTime.UtcNow
        };
        var order = 1;
        foreach (var criterion in draft.Criteria)
        {
            var normalizedWeight = RubricNormalization.NormalizeWeight(criterion.Weight, criterion.MaxScore);
            var normalizedBloom = string.IsNullOrWhiteSpace(criterion.BloomLevel)
                ? null
                : BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, criterion.BloomLevel.Trim(), StringComparison.OrdinalIgnoreCase));
            var (normalizedBandsJson, _) = RubricBandDescriptorHelper.NormalizeRawJson(criterion.BandDescriptorsJson);
            rubric.Criteria.Add(new RubricCriterion
            {
                CriterionName = criterion.CriterionName.Trim(), Description = criterion.Description,
                MaxScore = criterion.MaxScore, Weight = normalizedWeight,
                BloomLevel = normalizedBloom, OrderIndex = order++,
                BandDescriptorsJson = normalizedBandsJson, CreatedAt = DateTime.UtcNow
            });
        }
        return rubric;
    }

    private static bool IsValidExistingRubric(Rubric rubric) =>
        rubric.Criteria is { Count: >= 2 }
        && !rubric.Criteria.Any(c => c is null || string.IsNullOrWhiteSpace(c.CriterionName) || c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength)
        && !rubric.Criteria.Any(c => c.MaxScore <= 0)
        && !rubric.Criteria.Any(c => !RubricNormalization.HasValidScorePrecision(c.MaxScore))
        && rubric.Criteria.Sum(c => c.MaxScore) == 10.00m;

    private static Rubric BuildAutoClozeRubric(string trimmedTitle, Guid courseId)
    {
        var now = DateTime.UtcNow;
        var autoClozeName = $"Cloze Pronunciation - {trimmedTitle}";
        var rubric = new Rubric
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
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
        return rubric;
    }
}
