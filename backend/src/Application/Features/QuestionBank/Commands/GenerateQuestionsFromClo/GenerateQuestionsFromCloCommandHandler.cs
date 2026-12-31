using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediatR;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Application.Features.QuestionBank;
using OralExamination.Application.Features.QuestionBank.Commands.TranscribeStimulusAudio;
using OralExamination.Application.Features.QuestionBank.DTOs;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Application.Features.QuestionBank.Commands.GenerateQuestionsFromClo;

public sealed class GenerateQuestionsFromCloCommandHandler
    : IRequestHandler<GenerateQuestionsFromCloCommand, Result<GenerateQuestionsFromCloResponseDto>>
{
    public const int MaxSourcePassageChars = 15_000;
    public const int MaxVerifiedTranscriptChars = 20_000;
    public const int MaxTopicsCount = 20;
    public const int MaxTopicLength = 300;
    private const long MaxImageBytes = 5 * 1024 * 1024;
    private const string QuestionAudioPrefix = "exam-media/questions/";

    private static readonly Regex SafeRelativeQuestionImageRegex = new(
        @"^questions/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

    private static readonly Regex CourseScopedQuestionImageFileRegex = new(
        @"^[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp)$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled);

    private readonly IApplicationDbContext _context;
    private readonly IAiQuestionGenerationService _aiService;
    private readonly IQuestionGenerationGuidanceProvider _guidanceProvider;
    private readonly IStorageService? _storageService;

    public GenerateQuestionsFromCloCommandHandler(
        IApplicationDbContext context,
        IAiQuestionGenerationService aiService,
        IQuestionGenerationGuidanceProvider guidanceProvider,
        IStorageService? storageService = null)
    {
        _context = context;
        _aiService = aiService;
        _guidanceProvider = guidanceProvider;
        _storageService = storageService;
    }

    public async Task<Result<GenerateQuestionsFromCloResponseDto>> Handle(
        GenerateQuestionsFromCloCommand request,
        CancellationToken cancellationToken)
    {
        var (resolvedScope, scopeError) = ResolveScope(request.UsageScope, request.TargetBank);
        if (scopeError is not null || resolvedScope is null)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(scopeError!);
        }

        // 1. Kiểm tra Môn học
        var course = await _context.Courses
            .AsNoTracking()
            .Include(c => c.AcademicProgram)
            .FirstOrDefaultAsync(c => c.Id == request.CourseId && c.IsActive, cancellationToken);

        if (course == null)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure("Không tìm thấy môn học tương ứng hoặc môn học đã bị khóa.");
        }

        // 2. Kiểm tra quyền người dùng (Phải là lecturer hoặc department_head)
        var user = await _context.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == request.RequesterUserId && u.IsActive, cancellationToken);

        if (user == null || (user.Role != UserRole.Lecturer && user.Role != UserRole.DepartmentHead))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "FORBIDDEN: Chỉ Giảng viên ('lecturer') hoặc Trưởng Bộ Môn ('department_head') mới được kích hoạt AI sinh câu hỏi.");
        }

        if (user.Role == UserRole.DepartmentHead && resolvedScope == UsageScope.Exam)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "FORBIDDEN: Câu hỏi thi thật do giảng viên soạn; Trưởng bộ môn chỉ quản lý khung đề và duyệt câu hỏi.");
        }

        // Kiểm tra phạm vi phụ trách môn học fail-closed (hỗ trợ cả AcademicProgram.DepartmentHeadUserId và Course.DepartmentHeadUserId)
        var hasCourseAccess = await QuestionCourseAccess
            .AllowedCourseIds(_context, user.Role, user.Id)
            .ContainsAsync(course.Id, cancellationToken);

        if (!hasCourseAccess)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                user.Role == UserRole.DepartmentHead
                    ? "FORBIDDEN: Trưởng bộ môn không phụ trách môn học này nên không được phép sinh câu hỏi."
                    : "FORBIDDEN: Giảng viên chưa được phân công phụ trách môn học này nên không được phép sinh câu hỏi.");
        }

        if (request.NumberOfQuestions is < 1 or > 10)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: INVALID_NUMBER_OF_QUESTIONS: Số lượng câu hỏi sinh trong 1 đợt phải từ 1 đến 10.");
        }

        if (request.Topics is not null &&
            (request.Topics.Count > MaxTopicsCount || request.Topics.Any(t => t is not null && t.Trim().Length > MaxTopicLength)))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                $"VALIDATION: TOPICS_LIMIT_EXCEEDED: Tối đa {MaxTopicsCount} chủ đề và mỗi chủ đề không vượt quá {MaxTopicLength} ký tự.");
        }

        if (request.SourcePassage is not null && request.SourcePassage.Length > MaxSourcePassageChars)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                $"VALIDATION: SOURCE_PASSAGE_TOO_LARGE: Học liệu đoạn văn gốc không được vượt quá {MaxSourcePassageChars:N0} ký tự.");
        }

        if (request.VerifiedTranscript is not null && request.VerifiedTranscript.Length > MaxVerifiedTranscriptChars)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                $"VALIDATION: VERIFIED_TRANSCRIPT_TOO_LARGE: Bản gỡ băng học liệu nghe không được vượt quá {MaxVerifiedTranscriptChars:N0} ký tự.");
        }

        // Xác thực & đọc hình ảnh đính kèm nếu có (dùng chung cho cả SE và ENT/PEN)
        var (normalizedImageKey, imageMimeType, imageBase64Data, imageError) =
            await ValidateAndResolveImageAsync(request.ImageObjectKey, course.Id, cancellationToken);
        if (imageError is not null)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(imageError);
        }

        var isEnglishCourse = SpeechCourseLanguage.IsEnglishAcademicCourse(course.AcademicProgram?.Code, course.Code);
        var useSourceFirstPath = isEnglishCourse || GenerateQuestionsFromCloCommandValidator.HasSourceFirstFields(request);

        if (!useSourceFirstPath)
        {
            return await HandleLegacySePathAsync(
                request,
                course,
                resolvedScope,
                normalizedImageKey,
                imageMimeType,
                imageBase64Data,
                cancellationToken);
        }

        return await HandleSourceFirstEnglishPathAsync(
            request,
            course,
            resolvedScope,
            normalizedImageKey,
            imageMimeType,
            imageBase64Data,
            cancellationToken);
    }

    private async Task<Result<GenerateQuestionsFromCloResponseDto>> HandleLegacySePathAsync(
        GenerateQuestionsFromCloCommand request,
        Course course,
        string resolvedScope,
        string? normalizedImageKey,
        string? imageMimeType,
        string? imageBase64Data,
        CancellationToken cancellationToken)
    {
        var rawClos = request.SelectedCloCodes ?? [];
        var closInDb = await _context.CourseClos
            .AsNoTracking()
            .Where(c => c.CourseId == request.CourseId && c.IsActive)
            .OrderBy(c => c.OrderIndex)
            .ToListAsync(cancellationToken);

        var requestedCodes = rawClos
            .Where(code => !string.IsNullOrWhiteSpace(code))
            .Select(code => code.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var selectedClos = closInDb
            .Where(c => requestedCodes.Contains(c.CloCode.Trim()))
            .ToList();

        if (selectedClos.Count == 0)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                $"Không tìm thấy Chuẩn đầu ra (CLO) hợp lệ nào trong cơ sở dữ liệu cho môn học {course.Code}. Vui lòng cấu hình CLO trước.");
        }

        if (requestedCodes.Count != selectedClos.Count ||
            rawClos.Any(string.IsNullOrWhiteSpace) ||
            selectedClos.Any(c => string.IsNullOrWhiteSpace(c.Description)))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "CLO được chọn không tồn tại, đã bị khóa hoặc chưa có mô tả. Vui lòng kiểm tra lại CLO của môn học.");
        }

        var targetBlooms = request.TargetBloomLevels ?? [];
        if (targetBlooms.Count == 0 || targetBlooms.Any(l => !BloomLevel.All.Contains(l)))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "Bậc nhận thức Bloom không hợp lệ.");
        }

        var dist = request.DifficultyDistribution;
        if (dist is null || dist.Easy < 0 || dist.Medium < 0 || dist.Hard < 0 ||
            dist.Easy + dist.Medium + dist.Hard != request.NumberOfQuestions)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "Tổng phân bổ độ khó (easy + medium + hard) phải bằng chính xác số lượng câu hỏi yêu cầu.");
        }

        var aiParams = new AiQuestionGenerationParams(
            course.Code,
            course.Name,
            selectedClos.Select(c => c.CloCode).ToList(),
            request.Topics ?? [],
            request.NumberOfQuestions,
            resolvedScope,
            targetBlooms,
            dist.Easy,
            dist.Medium,
            dist.Hard,
            selectedClos.Select(c => new AiQuestionCloContext(c.CloCode.Trim(), c.Description, c.BloomLevel)).ToList(),
            _guidanceProvider.Get(course.Code, selectedClos.Select(c => c.CloCode)),
            ImageObjectKey: normalizedImageKey,
            ImageMimeType: imageMimeType,
            ImageBase64Data: imageBase64Data
        );

        var generatedQuestions = await _aiService.GenerateQuestionsAsync(aiParams, cancellationToken);
        if (generatedQuestions == null || generatedQuestions.Count == 0)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "SERVICE_UNAVAILABLE: AI_GENERATION_EMPTY: Dịch vụ AI không thể sinh câu hỏi theo yêu cầu. Vui lòng thử lại.");
        }

        if (generatedQuestions.Any(q => string.IsNullOrWhiteSpace(q.CloCode) ||
            !requestedCodes.Contains(q.CloCode.Trim())))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "Dịch vụ AI trả về câu hỏi không thuộc CLO đã chọn. Vui lòng sinh lại câu hỏi.");
        }

        var existingTitles = await LoadExistingCourseQuestionTitlesAsync(course.Id, cancellationToken);
        var enrichedQuestions = FlagDuplicates(generatedQuestions, existingTitles, resolvedScope);

        return Result<GenerateQuestionsFromCloResponseDto>.Success(new GenerateQuestionsFromCloResponseDto(
            course.Id,
            course.Code,
            enrichedQuestions.Count,
            QuestionSource.AiGenerated,
            enrichedQuestions));
    }

    private async Task<Result<GenerateQuestionsFromCloResponseDto>> HandleSourceFirstEnglishPathAsync(
        GenerateQuestionsFromCloCommand request,
        Course course,
        string resolvedScope,
        string? normalizedImageKey,
        string? imageMimeType,
        string? imageBase64Data,
        CancellationToken cancellationToken)
    {
        if (!request.QuestionTypeId.HasValue || request.QuestionTypeId.Value == Guid.Empty)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: QUESTION_TYPE_REQUIRED: Bắt buộc chọn Loại câu hỏi (questionTypeId) khi sinh câu hỏi từ học liệu nguồn.");
        }

        var questionType = await _context.CourseQuestionTypes
            .AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == request.QuestionTypeId.Value && t.CourseId == course.Id && t.IsActive, cancellationToken);
        if (questionType is null)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: INVALID_QUESTION_TYPE: Loại câu hỏi không tồn tại, đã ngừng hoạt động hoặc không thuộc môn học này.");
        }

        // Practice Bank Part 4 Gate: khóa cứng 3 archetype Part 4 khỏi kho Luyện tập (trước khi gọi AI)
        if (resolvedScope == UsageScope.Practice &&
            questionType.ArchetypeCode is QuestionArchetype.OralReproduction
                or QuestionArchetype.AiRoleplay
                or QuestionArchetype.AudioPromptOral)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK: Các dạng câu hỏi Part 4 không được phép sinh cho Kho Luyện tập.");
        }

        // Validate / Infer CEFR level
        var (resolvedCefrLevel, cefrError) = ResolveCefrLevel(request.CefrLevel, course.Code);
        if (cefrError is not null || resolvedCefrLevel is null)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(cefrError!);
        }

        // Tự động nạp hướng dẫn Khung đề Official đang hoạt động của Trưởng Bộ Môn cho loại câu hỏi này
        var activeOfficialStructureId = await _context.ExamStructures
            .AsNoTracking()
            .Where(s => s.CourseId == course.Id && s.StructureKind == ExamStructureKind.Official && s.IsActive)
            .OrderByDescending(s => s.Version)
            .ThenByDescending(s => s.CreatedAt)
            .Select(s => (Guid?)s.Id)
            .FirstOrDefaultAsync(cancellationToken);

        var matchingSlots = activeOfficialStructureId.HasValue
            ? await _context.ExamStructureSlots
                .AsNoTracking()
                .Where(sl => sl.StructureId == activeOfficialStructureId.Value && sl.QuestionTypeId == questionType.Id)
                .OrderBy(sl => sl.GlobalOrderIndex)
                .ToListAsync(cancellationToken)
            : [];

        var blueprintGuidelines = matchingSlots
            .Select(sl => sl.AuthoringGuidelineNotes?.Trim())
            .Where(note => !string.IsNullOrWhiteSpace(note))
            .Select(note => note!)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var blueprintScoringNotes = matchingSlots
            .Select(sl => sl.ScoringRuleNotes?.Trim())
            .Where(note => !string.IsNullOrWhiteSpace(note))
            .Select(note => note!)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var blueprintSlotRules = BuildBlueprintSlotRulesSummary(matchingSlots);

        // Kiểm tra SubItemCount theo archetype & khung đề
        if (request.SubItemCount.HasValue)
        {
            if (request.SubItemCount.Value is < 1 or > QuestionAuthoringV4Validator.MaxSubItemsPerQuestion)
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                    $"VALIDATION: INVALID_SUB_ITEM_COUNT: Số lượng câu hỏi con phải từ 1 đến {QuestionAuthoringV4Validator.MaxSubItemsPerQuestion}.");
            }

            if (questionType.ArchetypeCode is QuestionArchetype.OralStandard
                or QuestionArchetype.TextWriting
                or QuestionArchetype.OralReproduction
                or QuestionArchetype.AiRoleplay)
            {
                if (request.SubItemCount.Value > 1)
                {
                    return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                        "VALIDATION: INVALID_SUB_ITEM_COUNT: Loại câu hỏi đơn này không hỗ trợ nhiều câu hỏi con.");
                }
            }
            else if (matchingSlots.Count > 0)
            {
                var configuredSlots = matchingSlots
                    .Where(sl => sl.MaxSubItems > 0 && !ExamSetStructureValidator.IsUnconfiguredLegacyClozeSlot(sl))
                    .ToList();

                if (configuredSlots.Count > 0)
                {
                    var minAllowed = configuredSlots.Min(sl => sl.MinSubItems);
                    var maxAllowed = configuredSlots.Max(sl => sl.MaxSubItems);
                    if (request.SubItemCount.Value < minAllowed || request.SubItemCount.Value > maxAllowed)
                    {
                        return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                            $"VALIDATION: INVALID_SUB_ITEM_COUNT: Số câu hỏi con ({request.SubItemCount.Value}) nằm ngoài phạm vi cho phép [{minAllowed}..{maxAllowed}] của khung đề.");
                    }
                }
                else if (questionType.ArchetypeCode == QuestionArchetype.AudioPromptOral &&
                         request.SubItemCount.Value > 1 &&
                         matchingSlots.Any(sl => sl.MaxSubItems == 1))
                {
                    return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                        "VALIDATION: INVALID_SUB_ITEM_COUNT: Vị trí khung đề chỉ cho phép tối đa 1 câu hỏi con.");
                }
            }
        }

        // Listening Source Gate (Part 2.2 / Part 4C)
        string? normalizedAudioKey = null;
        string? normalizedVerifiedTranscript = string.IsNullOrWhiteSpace(request.VerifiedTranscript)
            ? null
            : request.VerifiedTranscript.Trim();

        var hasBlueprintAudioPlays = matchingSlots.Any(sl => sl.MaxAudioPlays is > 0);
        var isListeningType = questionType.ArchetypeCode == QuestionArchetype.AudioPromptOral ||
            (questionType.ArchetypeCode == QuestionArchetype.StimulusMultiOral &&
             (IsListeningQuestionType(questionType)
              || hasBlueprintAudioPlays
              || !string.IsNullOrWhiteSpace(request.AudioObjectKey)
              || !string.IsNullOrWhiteSpace(normalizedVerifiedTranscript)));

        if (isListeningType)
        {
            if (string.IsNullOrWhiteSpace(request.AudioObjectKey) || string.IsNullOrWhiteSpace(normalizedVerifiedTranscript))
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                    "VALIDATION: AUDIO_SOURCE_REQUIRED: Bài nghe bắt buộc phải tải tệp âm thanh ngữ liệu (audioObjectKey) và xác nhận bản gỡ băng (verifiedTranscript) trước khi sinh câu hỏi AI.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(normalizedVerifiedTranscript) && string.IsNullOrWhiteSpace(request.AudioObjectKey))
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: AUDIO_SOURCE_REQUIRED: Không được truyền bản gỡ băng (verifiedTranscript) khi chưa đính kèm tệp âm thanh ngữ liệu (audioObjectKey).");
        }

        if (!string.IsNullOrWhiteSpace(request.AudioObjectKey))
        {
            var (validatedAudioKey, audioError) = TranscribeStimulusAudioCommandHandler.ValidateCourseAudioKey(request.AudioObjectKey, course.Id);
            if (audioError is not null || validatedAudioKey is null)
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(audioError!);
            }

            normalizedAudioKey = validatedAudioKey;
        }

        // Resolve CLOs (tùy chọn cho ENT/PEN nếu không truyền SelectedCloCodes)
        var closInDb = await _context.CourseClos
            .AsNoTracking()
            .Where(c => c.CourseId == request.CourseId && c.IsActive)
            .OrderBy(c => c.OrderIndex)
            .ToListAsync(cancellationToken);

        var requestedCodes = (request.SelectedCloCodes ?? [])
            .Where(code => !string.IsNullOrWhiteSpace(code))
            .Select(code => code.Trim())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        bool hasExplicitClos = requestedCodes.Count > 0;
        List<CourseClo> selectedClos;
        if (hasExplicitClos)
        {
            if (request.SelectedCloCodes!.Any(string.IsNullOrWhiteSpace))
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                    "VALIDATION: INVALID_CLO: Danh sách mã CLO không được chứa phần tử rỗng.");
            }

            selectedClos = closInDb.Where(c => requestedCodes.Contains(c.CloCode.Trim())).ToList();
            if (selectedClos.Count != requestedCodes.Count || selectedClos.Any(c => string.IsNullOrWhiteSpace(c.Description)))
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                    "VALIDATION: INVALID_CLO: CLO được chọn không tồn tại, đã bị khóa hoặc chưa có mô tả.");
            }
        }
        else
        {
            var slotCloIds = matchingSlots
                .Where(sl => sl.CloId.HasValue)
                .Select(sl => sl.CloId!.Value)
                .ToHashSet();

            var fromSlots = slotCloIds.Count > 0
                ? closInDb.Where(c => slotCloIds.Contains(c.Id) && !string.IsNullOrWhiteSpace(c.Description)).ToList()
                : [];

            selectedClos = fromSlots.Count > 0
                ? fromSlots
                : closInDb.Where(c => !string.IsNullOrWhiteSpace(c.Description)).ToList();
        }

        // Resolve TargetBloomLevels (mặc định nếu bỏ trống)
        List<string> resolvedBlooms;
        if (request.TargetBloomLevels is { Count: > 0 })
        {
            resolvedBlooms = [];
            foreach (var rawBloom in request.TargetBloomLevels)
            {
                var matched = BloomLevel.All.FirstOrDefault(b =>
                    string.Equals(b, rawBloom?.Trim(), StringComparison.OrdinalIgnoreCase));
                if (matched is null)
                {
                    return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                        $"VALIDATION: INVALID_BLOOM_LEVEL: Bậc nhận thức Bloom '{rawBloom}' không hợp lệ.");
                }

                if (!resolvedBlooms.Contains(matched, StringComparer.Ordinal))
                {
                    resolvedBlooms.Add(matched);
                }
            }
        }
        else
        {
            resolvedBlooms = [BloomLevel.Understand, BloomLevel.Apply];
        }

        // Resolve DifficultyDistribution (mặc định tất cả Medium nếu bỏ trống)
        var dist = request.DifficultyDistribution ?? new DifficultyDistributionDto(0, request.NumberOfQuestions, 0);
        if (dist.Easy < 0 || dist.Medium < 0 || dist.Hard < 0 ||
            dist.Easy + dist.Medium + dist.Hard != request.NumberOfQuestions)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "VALIDATION: INVALID_DIFFICULTY_DISTRIBUTION: Tổng phân bổ độ khó (easy + medium + hard) phải bằng chính xác số lượng câu hỏi yêu cầu.");
        }

        var normalizedSourcePassage = string.IsNullOrWhiteSpace(request.SourcePassage)
            ? null
            : request.SourcePassage.Trim();

        var aiParams = new AiQuestionGenerationParams(
            course.Code,
            course.Name,
            selectedClos.Select(c => c.CloCode.Trim()).ToList(),
            request.Topics ?? [],
            request.NumberOfQuestions,
            resolvedScope,
            resolvedBlooms,
            dist.Easy,
            dist.Medium,
            dist.Hard,
            selectedClos.Select(c => new AiQuestionCloContext(c.CloCode.Trim(), c.Description, c.BloomLevel)).ToList(),
            _guidanceProvider.Get(course.Code, selectedClos.Select(c => c.CloCode)),
            QuestionTypeId: questionType.Id,
            QuestionTypeCode: questionType.Code,
            QuestionTypeName: questionType.Name,
            ArchetypeCode: questionType.ArchetypeCode,
            CefrLevel: resolvedCefrLevel,
            SubItemCount: request.SubItemCount,
            SourcePassage: normalizedSourcePassage,
            AudioObjectKey: normalizedAudioKey,
            VerifiedTranscript: normalizedVerifiedTranscript,
            ImageObjectKey: normalizedImageKey,
            ImageMimeType: imageMimeType,
            ImageBase64Data: imageBase64Data,
            BlueprintGuidelines: blueprintGuidelines,
            BlueprintScoringNotes: blueprintScoringNotes,
            BlueprintSlotRules: blueprintSlotRules
        );

        var generatedQuestions = await _aiService.GenerateQuestionsAsync(aiParams, cancellationToken);
        if (generatedQuestions == null || generatedQuestions.Count == 0)
        {
            return Result<GenerateQuestionsFromCloResponseDto>.Failure(
                "SERVICE_UNAVAILABLE: AI_GENERATION_EMPTY: Dịch vụ AI không thể sinh câu hỏi theo yêu cầu. Vui lòng thử lại.");
        }

        var selectedCloSet = selectedClos.Select(c => c.CloCode.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var normalizedDrafts = new List<GeneratedQuestionDraftDto>(generatedQuestions.Count);

        foreach (var rawDraft in generatedQuestions)
        {
            var (normalizedDraft, draftError) = NormalizeAndValidateEnglishDraft(
                rawDraft,
                course.Id,
                questionType,
                resolvedScope,
                resolvedCefrLevel,
                normalizedAudioKey,
                selectedClos,
                selectedCloSet,
                hasExplicitClos,
                request.SubItemCount);

            if (draftError is not null || normalizedDraft is null)
            {
                return Result<GenerateQuestionsFromCloResponseDto>.Failure(draftError!);
            }

            normalizedDrafts.Add(normalizedDraft);
        }

        var existingTitles = await LoadExistingCourseQuestionTitlesAsync(course.Id, cancellationToken);
        var enrichedQuestions = FlagDuplicates(normalizedDrafts, existingTitles, resolvedScope);

        return Result<GenerateQuestionsFromCloResponseDto>.Success(new GenerateQuestionsFromCloResponseDto(
            course.Id,
            course.Code,
            enrichedQuestions.Count,
            QuestionSource.AiGenerated,
            enrichedQuestions));
    }

    private static (GeneratedQuestionDraftDto? Draft, string? Error) NormalizeAndValidateEnglishDraft(
        GeneratedQuestionDraftDto rawDraft,
        Guid courseId,
        CourseQuestionType questionType,
        string resolvedScope,
        string resolvedCefrLevel,
        string? normalizedAudioKey,
        List<CourseClo> selectedClos,
        HashSet<string> selectedCloSet,
        bool hasExplicitClos,
        int? requestedSubItemCount)
    {
        if (rawDraft is null)
        {
            return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Dịch vụ AI trả về phần tử câu hỏi rỗng.");
        }

        var draftClo = rawDraft.CloCode?.Trim() ?? string.Empty;
        if (hasExplicitClos)
        {
            if (string.IsNullOrWhiteSpace(draftClo) || !selectedCloSet.Contains(draftClo))
            {
                return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Dịch vụ AI trả về câu hỏi không thuộc CLO đã chọn.");
            }
        }
        else if (selectedClos.Count > 0)
        {
            if (string.IsNullOrWhiteSpace(draftClo))
            {
                draftClo = selectedClos[0].CloCode.Trim();
            }
            else if (!selectedCloSet.Contains(draftClo))
            {
                return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Dịch vụ AI trả về mã CLO không hợp lệ.");
            }
        }
        else
        {
            draftClo = string.Empty;
        }

        var trimmedTitle = rawDraft.Title?.Trim() ?? string.Empty;
        var trimmedContent = rawDraft.Content?.Trim() ?? string.Empty;
        var trimmedModelAnswer = rawDraft.ModelAnswer?.Trim() ?? string.Empty;

        if (string.IsNullOrWhiteSpace(trimmedTitle) || trimmedTitle.Length > 300)
        {
            return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Tiêu đề câu hỏi AI sinh ra bị trống hoặc vượt quá 300 ký tự.");
        }

        if (string.IsNullOrWhiteSpace(trimmedContent))
        {
            return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Nội dung câu hỏi AI sinh ra không được để trống.");
        }

        if (trimmedModelAnswer.Length < 50)
        {
            return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Đáp án mẫu (ModelAnswer) phải có ít nhất 50 ký tự.");
        }

        // Kiểm định Barem Rubric 10.0đ + BandDescriptorsJson
        var rubric = rawDraft.Rubric;
        if (rubric is null || string.IsNullOrWhiteSpace(rubric.Name) || rubric.Name.Trim().Length > RubricNormalization.MaxNameLength ||
            rubric.TotalMaxScore != 10.00m || rubric.Criteria is null || rubric.Criteria.Count < 2 ||
            rubric.Criteria.Sum(c => c?.MaxScore ?? 0m) != 10.00m)
        {
            return (null, "UNPROCESSABLE: AI_DRAFT_INVALID: Barem Rubric phải có ít nhất 2 tiêu chí và tổng điểm đúng bằng 10.00.");
        }

        var normalizedCriteria = new List<RubricCriterionDraftDto>(rubric.Criteria.Count);
        for (int i = 0; i < rubric.Criteria.Count; i++)
        {
            var c = rubric.Criteria[i];
            if (c is null || string.IsNullOrWhiteSpace(c.CriterionName) ||
                c.CriterionName.Trim().Length > RubricNormalization.MaxNameLength ||
                string.IsNullOrWhiteSpace(c.Description) ||
                c.MaxScore <= 0m || c.MaxScore > 10m || !RubricNormalization.HasValidScorePrecision(c.MaxScore))
            {
                return (null, $"UNPROCESSABLE: AI_DRAFT_INVALID: Tiêu chí Rubric [{i}] không hợp lệ.");
            }

            var matchedBloom = BloomLevel.All.FirstOrDefault(b =>
                string.Equals(b, c.BloomLevel?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? BloomLevel.Understand;
            var (normalizedBands, bandErr) = RubricBandDescriptorHelper.NormalizeRawJson(c.BandDescriptorsJson);
            if (bandErr is not null)
            {
                return (null, $"UNPROCESSABLE: AI_DRAFT_INVALID: Tiêu chí Rubric [{i}] có BandDescriptorsJson không hợp lệ: {bandErr}");
            }

            normalizedCriteria.Add(new RubricCriterionDraftDto(
                c.CriterionName.Trim(),
                c.MaxScore,
                RubricNormalization.NormalizeWeight(c.Weight, c.MaxScore),
                matchedBloom,
                c.Description.Trim(),
                c.OrderIndex > 0 ? c.OrderIndex : i + 1,
                normalizedBands));
        }

        var normalizedRubric = new RubricDraftDto(
            rubric.Name.Trim(),
            rubric.Description?.Trim(),
            10.00m,
            normalizedCriteria);

        var (normalizedConfigJson, configErrCode, configErrMsg) =
            QuestionAuthoringV4Validator.ValidateAuthoringConfigJson(rawDraft.AuthoringConfigJson);
        if (configErrCode is not null)
        {
            return (null, $"UNPROCESSABLE: AI_DRAFT_INVALID: {configErrMsg}");
        }

        var (builtItems, itemsErrCode, itemsErrMsg) =
            QuestionAuthoringV4Validator.ValidateAndBuildItems(Guid.Empty, courseId, rawDraft.Items);
        if (itemsErrCode is not null)
        {
            return (null, $"UNPROCESSABLE: AI_DRAFT_INVALID: {itemsErrMsg}");
        }

        if (requestedSubItemCount.HasValue &&
            questionType.ArchetypeCode is QuestionArchetype.StimulusMultiOral
                or QuestionArchetype.OralClozeReadAloud
                or QuestionArchetype.AudioPromptOral &&
            builtItems.Count != requestedSubItemCount.Value)
        {
            return (null,
                $"UNPROCESSABLE: AI_DRAFT_INVALID: Số câu hỏi con AI sinh ra ({builtItems.Count}) không khớp số lượng yêu cầu ({requestedSubItemCount.Value}).");
        }

        var ephemeralEntity = new ExamQuestion
        {
            Id = Guid.NewGuid(),
            CourseId = courseId,
            QuestionTypeId = questionType.Id,
            Title = trimmedTitle,
            Content = trimmedContent,
            SampleAnswer = trimmedModelAnswer,
            AudioObjectKey = normalizedAudioKey ?? rawDraft.AudioObjectKey,
            AuthoringConfigJson = normalizedConfigJson,
            Items = builtItems
        };

        var presentationError = QuestionPresentationValidator.Check(ephemeralEntity, questionType, complete: true);
        if (presentationError is not null)
        {
            return (null, $"UNPROCESSABLE: AI_DRAFT_INVALID: {presentationError}");
        }

        var normalizedItems = builtItems.Select(item => new ExamQuestionItemInput(
            item.OrderIndex,
            item.PromptText,
            item.ExpectedAnswer,
            item.ScoringNotes,
            item.InternalWeight,
            item.PromptTtsAudioKey)).ToList();

        var normalizedDraft = rawDraft with
        {
            CloCode = draftClo,
            Title = trimmedTitle,
            Content = trimmedContent,
            ModelAnswer = trimmedModelAnswer,
            KeyPoints = rawDraft.KeyPoints?.Where(kp => !string.IsNullOrWhiteSpace(kp)).Select(kp => kp.Trim()).ToList() ?? [],
            HasFollowUp = false,
            FollowUpPrompt = null,
            Rubric = normalizedRubric,
            Source = QuestionSource.AiGenerated,
            UsageScope = resolvedScope,
            QuestionTypeId = questionType.Id,
            ArchetypeCode = questionType.ArchetypeCode,
            CefrLevel = resolvedCefrLevel,
            AudioObjectKey = normalizedAudioKey ?? rawDraft.AudioObjectKey,
            AuthoringConfigJson = normalizedConfigJson,
            Items = normalizedItems
        };

        return (normalizedDraft, null);
    }

    private async Task<List<string>> LoadExistingCourseQuestionTitlesAsync(Guid courseId, CancellationToken cancellationToken)
    {
        return await _context.ExamQuestions
            .AsNoTracking()
            .Where(q => q.CourseId == courseId && q.IsActive && !q.IsDeleted && !q.IsPaperCopy)
            .Select(q => q.Title)
            .Union(_context.PracticeQuestions
                .AsNoTracking()
                .Where(q => q.CourseId == courseId && q.IsActive && !q.IsDeleted)
                .Select(q => q.Title))
            .ToListAsync(cancellationToken);
    }

    private static List<GeneratedQuestionDraftDto> FlagDuplicates(
        List<GeneratedQuestionDraftDto> generatedQuestions,
        List<string> existingTitles,
        string resolvedScope)
    {
        var enrichedQuestions = new List<GeneratedQuestionDraftDto>(generatedQuestions.Count);
        foreach (var q in generatedQuestions)
        {
            bool isFlagged = false;
            string? flagReason = null;

            var duplicate = existingTitles.FirstOrDefault(t =>
                string.Equals(t.Trim(), q.Title.Trim(), StringComparison.OrdinalIgnoreCase) ||
                (t.Length > 15 && q.Title.Length > 15 &&
                 (t.Contains(q.Title, StringComparison.OrdinalIgnoreCase) ||
                  q.Title.Contains(t, StringComparison.OrdinalIgnoreCase))));

            if (duplicate != null)
            {
                isFlagged = true;
                flagReason = $"Phát hiện câu hỏi có nội dung tương đồng cao với câu hỏi đã có trong ngân hàng: '{duplicate}'.";
            }

            enrichedQuestions.Add(q with
            {
                Source = QuestionSource.AiGenerated,
                UsageScope = resolvedScope,
                IsFlagged = isFlagged,
                FlagReason = flagReason
            });
        }

        return enrichedQuestions;
    }

    internal static (string? ResolvedScope, string? Error) ResolveScope(string? usageScope, string? targetBank)
    {
        string? normalizedUsage = NormalizeScopeToken(usageScope);
        string? normalizedTarget = NormalizeScopeToken(targetBank);

        if (!string.IsNullOrWhiteSpace(usageScope) && normalizedUsage is null)
        {
            return (null, "VALIDATION: INVALID_USAGE_SCOPE: Phạm vi sử dụng (usageScope) phải là 'practice' hoặc 'exam'.");
        }

        if (!string.IsNullOrWhiteSpace(targetBank) && normalizedTarget is null)
        {
            return (null, "VALIDATION: INVALID_USAGE_SCOPE: Ngân hàng đích (targetBank) phải là 'PRACTICE' hoặc 'OFFICIAL'/'EXAM'.");
        }

        if (normalizedUsage is not null && normalizedTarget is not null &&
            !string.Equals(normalizedUsage, normalizedTarget, StringComparison.Ordinal))
        {
            return (null, "VALIDATION: TARGET_BANK_SCOPE_MISMATCH: Giá trị usageScope và targetBank không khớp nhau.");
        }

        var resolved = normalizedUsage ?? normalizedTarget;
        if (resolved is null)
        {
            return (null, "VALIDATION: USAGE_SCOPE_REQUIRED: Cần cung cấp phạm vi sử dụng (usageScope hoặc targetBank).");
        }

        return (resolved, null);
    }

    private static string? NormalizeScopeToken(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Trim().ToLowerInvariant() switch
        {
            "practice" => UsageScope.Practice,
            "exam" or "official" or "official_exam" => UsageScope.Exam,
            _ => null
        };
    }

    internal static (string? CefrLevel, string? Error) ResolveCefrLevel(string? rawCefrLevel, string? courseCode)
    {
        if (!string.IsNullOrWhiteSpace(rawCefrLevel))
        {
            var normalized = rawCefrLevel.Trim().ToUpperInvariant();
            if (normalized is not ("A1" or "A2" or "B1" or "B2"))
            {
                return (null, "VALIDATION: INVALID_CEFR_LEVEL: Trình độ CEFR không hợp lệ. Chỉ chấp nhận A1, A2, B1 hoặc B2.");
            }

            return (normalized, null);
        }

        var code = courseCode?.Trim().ToUpperInvariant() ?? string.Empty;
        if (code.StartsWith("ENT1", StringComparison.Ordinal))
        {
            return ("A2", null);
        }

        if (code.StartsWith("ENT2", StringComparison.Ordinal))
        {
            return ("B1", null);
        }

        if (code.StartsWith("ENT3", StringComparison.Ordinal)
            || code.StartsWith("ENT4", StringComparison.Ordinal)
            || code.StartsWith("ENT5", StringComparison.Ordinal)
            || code.StartsWith("PEN", StringComparison.Ordinal))
        {
            return ("B2", null);
        }

        return ("B1", null);
    }

    internal static bool IsListeningQuestionType(CourseQuestionType questionType)
    {
        if (!string.IsNullOrWhiteSpace(questionType.Code) &&
            (questionType.Code.Contains("LISTENING", StringComparison.OrdinalIgnoreCase) ||
             questionType.Code.Contains("AUDIO", StringComparison.OrdinalIgnoreCase)))
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(questionType.Name) &&
            (questionType.Name.Contains("Listening", StringComparison.OrdinalIgnoreCase) ||
             questionType.Name.Contains("Nghe", StringComparison.OrdinalIgnoreCase));
    }

    private static string? BuildBlueprintSlotRulesSummary(List<ExamStructureSlot> slots)
    {
        if (slots.Count == 0)
        {
            return null;
        }

        var slotSummaries = slots.Select(sl => new
        {
            sl.GlobalOrderIndex,
            sl.MinSubItems,
            sl.MaxSubItems,
            sl.DurationSeconds,
            sl.GradingMode,
            sl.ItemGroupsJson,
            sl.RoleplayRulesJson
        }).ToList();

        return JsonSerializer.Serialize(slotSummaries);
    }

    private async Task<(string? NormalizedKey, string? MimeType, string? Base64Data, string? Error)> ValidateAndResolveImageAsync(
        string? rawImageKey,
        Guid courseId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(rawImageKey))
        {
            return (null, null, null, null);
        }

        var trimmed = rawImageKey.Trim();
        if (trimmed.Length > 500 || trimmed.Any(char.IsControl) ||
            trimmed.Contains("..", StringComparison.Ordinal) || trimmed.Contains('\\'))
        {
            return (null, null, null,
                "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Đường dẫn hoặc khóa hình ảnh (imageObjectKey) không hợp lệ.");
        }

        bool isCourseScopedR2Key = false;
        bool isRelativeQuestionsKey = false;
        bool isLocalUploadPath = false;
        bool isHttpsUrl = false;

        if (trimmed.StartsWith(QuestionAudioPrefix, StringComparison.OrdinalIgnoreCase))
        {
            var remainder = trimmed[QuestionAudioPrefix.Length..];
            var slashIndex = remainder.IndexOf('/');
            if (slashIndex <= 0)
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Khóa hình ảnh không đúng định dạng exam-media/questions/{courseId}/{file}.");
            }

            var courseSegment = remainder[..slashIndex];
            var fileSegment = remainder[(slashIndex + 1)..];
            if (!Guid.TryParse(courseSegment, out var parsedCourseId))
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Khóa hình ảnh chứa mã môn học không hợp lệ.");
            }

            if (parsedCourseId != courseId)
            {
                return (null, null, null,
                    "FORBIDDEN: INVALID_IMAGE_OBJECT_KEY: Khóa hình ảnh thuộc môn học khác; bạn không có quyền truy cập.");
            }

            if (!CourseScopedQuestionImageFileRegex.IsMatch(fileSegment))
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Tên tệp hình ảnh không hợp lệ (chỉ hỗ trợ .png, .jpg, .jpeg, .webp).");
            }

            isCourseScopedR2Key = true;
        }
        else if (trimmed.StartsWith("questions/", StringComparison.OrdinalIgnoreCase))
        {
            if (!SafeRelativeQuestionImageRegex.IsMatch(trimmed))
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Khóa hình ảnh không hợp lệ (chỉ hỗ trợ questions/{folder}/{file}.{png|jpg|jpeg|webp}).");
            }

            isRelativeQuestionsKey = true;
        }
        else if (trimmed.StartsWith("/uploads/questions/", StringComparison.OrdinalIgnoreCase))
        {
            if (!QuestionImageUrlValidator.IsSafeImageUrl(trimmed))
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Đường dẫn hình ảnh cục bộ không hợp lệ.");
            }

            isLocalUploadPath = true;
        }
        else if (trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            if (!QuestionImageUrlValidator.IsSafeImageUrl(trimmed))
            {
                return (null, null, null,
                    "VALIDATION: INVALID_IMAGE_OBJECT_KEY: URL hình ảnh không an toàn hoặc không hợp lệ.");
            }

            isHttpsUrl = true;
        }
        else
        {
            return (null, null, null,
                "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Khóa hình ảnh (imageObjectKey) không hợp lệ.");
        }

        if (isHttpsUrl)
        {
            return (trimmed, null, null, null);
        }

        // Thử đọc tệp cục bộ dưới wwwroot/uploads/questions/ nếu có
        if (isRelativeQuestionsKey || isLocalUploadPath)
        {
            var relativeUnderUploads = isLocalUploadPath
                ? trimmed["/uploads/".Length..]
                : trimmed;

            var uploadsQuestionsRoot = Path.GetFullPath(
                Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "uploads", "questions"));
            var candidatePath = Path.GetFullPath(
                Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "uploads",
                    relativeUnderUploads.Replace('/', Path.DirectorySeparatorChar)));

            if (candidatePath.StartsWith(uploadsQuestionsRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                && File.Exists(candidatePath))
            {
                var fileInfo = new FileInfo(candidatePath);
                if (fileInfo.Length > MaxImageBytes)
                {
                    return (null, null, null,
                        "PAYLOAD_TOO_LARGE: Dung lượng hình ảnh câu hỏi vượt quá giới hạn tối đa 5MB.");
                }

                var localBytes = await File.ReadAllBytesAsync(candidatePath, cancellationToken);
                var localMime = DetectImageMimeType(localBytes);
                if (localMime is null)
                {
                    return (null, null, null,
                        "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Tệp hình ảnh không hợp lệ (chỉ chấp nhận PNG, JPG/JPEG hoặc WEBP).");
                }

                return (trimmed, localMime, Convert.ToBase64String(localBytes), null);
            }
        }

        // Nếu có IStorageService, thử đọc từ R2
        if (_storageService is not null)
        {
            var r2Key = isLocalUploadPath ? trimmed["/uploads/".Length..] : trimmed;
            try
            {
                var metadata = await _storageService.GetObjectMetadataAsync(r2Key, cancellationToken);
                if (metadata is null)
                {
                    if (isCourseScopedR2Key || isRelativeQuestionsKey)
                    {
                        return (null, null, null,
                            "NOT_FOUND: QUESTION_IMAGE_NOT_FOUND: Không tìm thấy tệp hình ảnh câu hỏi trên kho lưu trữ R2.");
                    }

                    return (trimmed, null, null, null);
                }

                if (metadata.ContentLength > MaxImageBytes)
                {
                    return (null, null, null,
                        "PAYLOAD_TOO_LARGE: Dung lượng hình ảnh câu hỏi vượt quá giới hạn tối đa 5MB.");
                }

                await using var stream = await _storageService.OpenReadStreamAsync(r2Key, cancellationToken);
                if (stream is null)
                {
                    return (null, null, null,
                        "NOT_FOUND: QUESTION_IMAGE_NOT_FOUND: Không tìm thấy tệp hình ảnh câu hỏi trên kho lưu trữ R2.");
                }

                using var ms = new MemoryStream();
                var buffer = new byte[81920];
                long totalRead = 0;
                var maxToRead = MaxImageBytes + 1;
                while (totalRead < maxToRead)
                {
                    var remaining = (int)Math.Min(buffer.Length, maxToRead - totalRead);
                    var read = await stream.ReadAsync(buffer.AsMemory(0, remaining), cancellationToken);
                    if (read == 0)
                    {
                        break;
                    }

                    ms.Write(buffer, 0, read);
                    totalRead += read;
                }

                if (totalRead > MaxImageBytes)
                {
                    return (null, null, null,
                        "PAYLOAD_TOO_LARGE: Dung lượng hình ảnh câu hỏi vượt quá giới hạn tối đa 5MB.");
                }

                var r2Bytes = ms.ToArray();
                var r2Mime = DetectImageMimeType(r2Bytes);
                if (r2Mime is null)
                {
                    return (null, null, null,
                        "VALIDATION: INVALID_IMAGE_OBJECT_KEY: Định dạng hình ảnh không hợp lệ (chỉ chấp nhận PNG, JPG/JPEG hoặc WEBP).");
                }

                return (trimmed, r2Mime, Convert.ToBase64String(r2Bytes), null);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex) when (TranscribeStimulusAudioCommandHandler.IsNotFoundStorageException(ex))
            {
                return (null, null, null,
                    "NOT_FOUND: QUESTION_IMAGE_NOT_FOUND: Không tìm thấy tệp hình ảnh câu hỏi trên kho lưu trữ R2.");
            }
            catch (Exception ex) when (TranscribeStimulusAudioCommandHandler.IsStorageUnavailableException(ex))
            {
                return (null, null, null,
                    "STORAGE_UNAVAILABLE: Dịch vụ lưu trữ R2 hiện không khả dụng khi đọc hình ảnh câu hỏi.");
            }
        }

        // Unit test hoặc môi trường không cấu hình R2: truyền ImageObjectKey làm ngữ cảnh cho AI service
        return (trimmed, null, null, null);
    }

    private static string? DetectImageMimeType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 8 &&
            bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 &&
            bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
        {
            return "image/png";
        }

        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
        {
            return "image/jpeg";
        }

        if (bytes.Length >= 12 &&
            bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
            bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50)
        {
            return "image/webp";
        }

        return null;
    }
}
